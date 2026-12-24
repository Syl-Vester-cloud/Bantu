import express from 'express';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';
import { createNotification } from '../services/notifications.js';

export const connectionsRouter = express.Router();
connectionsRouter.use(requireAuth);

const error = (res, status, code, message) =>
  res.status(status).json({ error: { code, message } });

const pair = (a, b) => a < b
  ? { userAId: a, userBId: b }
  : { userAId: b, userBId: a };

const businessPair = (a, b) => a < b
  ? { businessAId: a, businessBId: b }
  : { businessAId: b, businessBId: a };

const memberSelect = { id: true, username: true, displayName: true };
const businessSelect = { id: true, name: true, slug: true, logoUrl: true, status: true };

connectionsRouter.get('/personal', async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const rows = await prisma.connection.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      include: { userA: { select: memberSelect }, userB: { select: memberSelect } },
      orderBy: { createdAt: 'desc' }
    });
    return res.json({ data: rows.map(row => ({
      id: row.id,
      status: row.acceptedAt ? 'ACCEPTED' : 'PENDING',
      direction: row.requestedById === userId ? 'OUTGOING' : 'INCOMING',
      createdAt: row.createdAt,
      acceptedAt: row.acceptedAt,
      member: row.userAId === userId ? row.userB : row.userA
    })) });
  } catch (err) { next(err); }
});

connectionsRouter.get('/personal/:username', async (req, res, next) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const target = await prisma.user.findFirst({
      where: { username, status: 'ACTIVE' },
      select: { id: true, username: true }
    });
    if (!target) return error(res, 404, 'MEMBER_NOT_FOUND', 'This member could not be found.');
    if (target.id === req.auth.user.id) return res.json({ data: { status: 'SELF', connectionId: null } });
    const existing = await prisma.connection.findFirst({
      where: { OR: [
        { userAId: req.auth.user.id, userBId: target.id },
        { userAId: target.id, userBId: req.auth.user.id }
      ] },
      select: { id: true, requestedById: true, acceptedAt: true }
    });
    return res.json({ data: {
      status: !existing ? 'NONE' : existing.acceptedAt ? 'ACCEPTED' : existing.requestedById === req.auth.user.id ? 'PENDING_OUTGOING' : 'PENDING_INCOMING',
      connectionId: existing?.id || null
    } });
  } catch (err) { next(err); }
});

connectionsRouter.post('/personal/request', async (req, res, next) => {
  try {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    if (!username) return error(res, 400, 'USERNAME_REQUIRED', 'Enter a member username.');
    const target = await prisma.user.findFirst({
      where: { username, status: 'ACTIVE' },
      select: { id: true, username: true, displayName: true }
    });
    if (!target) return error(res, 404, 'MEMBER_NOT_FOUND', 'This member could not be found.');
    const userId = req.auth.user.id;
    if (target.id === userId) return error(res, 400, 'CANNOT_CONNECT_SELF', 'You cannot connect with yourself.');
    const where = pair(userId, target.id);
    const existing = await prisma.connection.findUnique({ where: { userAId_userBId: where } });
    if (existing) return error(res, 409, 'CONNECTION_EXISTS', existing.acceptedAt ? 'You are already connected.' : existing.requestedById === userId ? 'A connection request is already pending.' : 'This member has already sent you a request. Accept it from your connections.');
    const connection = await prisma.connection.create({ data: { ...where, requestedById: userId } });
    await createNotification({
      userId: target.id,
      type: 'CONNECTION_REQUEST',
      payload: { title: 'New connection request', body: `${req.auth.user.displayName} wants to connect with you.`, url: '/connections', connectionId: connection.id }
    });
    return res.status(201).json({ data: { connectionId: connection.id, status: 'PENDING_OUTGOING' } });
  } catch (err) { next(err); }
});

connectionsRouter.patch('/personal/:connectionId', async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const action = String(req.body?.action || '').toUpperCase();
    const connection = await prisma.connection.findUnique({ where: { id: req.params.connectionId } });
    if (!connection || ![connection.userAId, connection.userBId].includes(userId)) return error(res, 404, 'CONNECTION_NOT_FOUND', 'Connection request not found.');
    if (action === 'ACCEPT' || action === 'DECLINE') {
      if (connection.requestedById === userId || connection.acceptedAt) return error(res, 403, 'INVALID_CONNECTION_ACTION', 'Only the recipient can respond to a pending request.');
      if (action === 'DECLINE') {
        await prisma.connection.delete({ where: { id: connection.id } });
        return res.json({ data: { status: 'DECLINED' } });
      }
      const updated = await prisma.connection.update({ where: { id: connection.id }, data: { acceptedAt: new Date() } });
      await createNotification({
        userId: connection.requestedById,
        type: 'CONNECTION_ACCEPTED',
        payload: { title: 'Connection accepted', body: `${req.auth.user.displayName} accepted your connection request.`, url: '/connections' }
      });
      return res.json({ data: { status: 'ACCEPTED', acceptedAt: updated.acceptedAt } });
    }
    if (action === 'REMOVE') {
      await prisma.connection.delete({ where: { id: connection.id } });
      return res.json({ data: { status: 'REMOVED' } });
    }
    return error(res, 400, 'INVALID_CONNECTION_ACTION', 'Choose ACCEPT, DECLINE, or REMOVE.');
  } catch (err) { next(err); }
});

connectionsRouter.get('/business/:businessId', async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const owned = await prisma.business.findFirst({ where: { id: req.params.businessId, ownerId: userId }, select: { id: true } });
    if (!owned) return error(res, 404, 'BUSINESS_NOT_FOUND', 'Choose one of your businesses.');
    const rows = await prisma.businessConnection.findMany({
      where: { OR: [{ businessAId: owned.id }, { businessBId: owned.id }] },
      include: { businessA: { select: businessSelect }, businessB: { select: businessSelect }, requestedBy: { select: memberSelect } },
      orderBy: { createdAt: 'desc' }
    });
    return res.json({ data: rows.map(row => ({
      id: row.id, status: row.status,
      direction: row.requestedByBusinessId === owned.id ? 'OUTGOING' : 'INCOMING',
      createdAt: row.createdAt, acceptedAt: row.acceptedAt,
      business: row.businessAId === owned.id ? row.businessB : row.businessA,
      requestedBy: row.requestedBy
    })) });
  } catch (err) { next(err); }
});

connectionsRouter.post('/business/request', async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { businessId, targetBusinessId } = req.body || {};
    if (typeof businessId !== 'string' || typeof targetBusinessId !== 'string' || businessId === targetBusinessId) return error(res, 400, 'INVALID_BUSINESS_PAIR', 'Choose two different businesses.');
    const [sender, target] = await Promise.all([
      prisma.business.findFirst({ where: { id: businessId, ownerId: userId, status: 'ACTIVE' }, select: businessSelect }),
      prisma.business.findFirst({ where: { id: targetBusinessId, status: 'ACTIVE' }, select: { ...businessSelect, ownerId: true, owner: { select: memberSelect } } })
    ]);
    if (!sender) return error(res, 403, 'ACTIVE_OWNED_BUSINESS_REQUIRED', 'Choose one of your active businesses.');
    if (!target) return error(res, 404, 'BUSINESS_NOT_FOUND', 'The requested business is unavailable.');
    if (target.ownerId === userId) return error(res, 400, 'CANNOT_CONNECT_OWN_BUSINESS', 'You cannot connect two businesses owned by the same member.');
    const where = businessPair(sender.id, target.id);
    const existing = await prisma.businessConnection.findUnique({ where: { businessAId_businessBId: where } });
    if (existing && existing.status !== 'DECLINED') return error(res, 409, 'BUSINESS_CONNECTION_EXISTS', `A business connection is already ${existing.status.toLowerCase()}.`);
    const connection = existing
      ? await prisma.businessConnection.update({ where: { id: existing.id }, data: { status: 'PENDING', requestedByBusinessId: sender.id, requestedById: userId, acceptedAt: null, declinedAt: null, blockedAt: null } })
      : await prisma.businessConnection.create({ data: { ...where, requestedByBusinessId: sender.id, requestedById: userId } });
    await createNotification({
      userId: target.ownerId,
      type: 'BUSINESS_CONNECTION_REQUEST',
      payload: { title: 'Business connection request', body: `${sender.name} wants to connect with ${target.name}.`, url: '/connections', connectionId: connection.id, businessId: target.id }
    });
    return res.status(201).json({ data: { connectionId: connection.id, status: 'PENDING' } });
  } catch (err) { next(err); }
});

connectionsRouter.patch('/business/:connectionId', async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const action = String(req.body?.action || '').toUpperCase();
    const row = await prisma.businessConnection.findUnique({
      where: { id: req.params.connectionId },
      include: { businessA: { select: { id: true, ownerId: true, name: true } }, businessB: { select: { id: true, ownerId: true, name: true } } }
    });
    if (!row || ![row.businessA.ownerId, row.businessB.ownerId].includes(userId)) return error(res, 404, 'BUSINESS_CONNECTION_NOT_FOUND', 'Business connection not found.');
    const ownsRequester = row.requestedById === userId;
    if (action === 'ACCEPT' || action === 'DECLINE') {
      if (ownsRequester || row.status !== 'PENDING') return error(res, 403, 'INVALID_BUSINESS_CONNECTION_ACTION', 'Only the recipient business owner can respond to a pending request.');
      const updated = await prisma.businessConnection.update({
        where: { id: row.id },
        data: action === 'ACCEPT' ? { status: 'ACCEPTED', acceptedAt: new Date(), declinedAt: null } : { status: 'DECLINED', declinedAt: new Date() }
      });
      if (action === 'ACCEPT') await createNotification({
        userId: row.requestedById,
        type: 'BUSINESS_CONNECTION_ACCEPTED',
        payload: { title: 'Business connection accepted', body: `${row.businessA.ownerId === userId ? row.businessA.name : row.businessB.name} accepted your business connection request.`, url: '/connections' }
      });
      return res.json({ data: { status: updated.status } });
    }
    if (action === 'BLOCK') {
      const updated = await prisma.businessConnection.update({ where: { id: row.id }, data: { status: 'BLOCKED', blockedAt: new Date() } });
      return res.json({ data: { status: updated.status } });
    }
    if (action === 'CANCEL' && row.status === 'PENDING' && ownsRequester) {
      await prisma.businessConnection.delete({ where: { id: row.id } });
      return res.json({ data: { status: 'CANCELLED' } });
    }
    if (action === 'REMOVE' && row.status === 'ACCEPTED') {
      await prisma.businessConnection.delete({ where: { id: row.id } });
      return res.json({ data: { status: 'REMOVED' } });
    }
    return error(res, 400, 'INVALID_BUSINESS_CONNECTION_ACTION', 'Choose ACCEPT, DECLINE, CANCEL, BLOCK, or REMOVE as appropriate for this connection.');
  } catch (err) { next(err); }
});
