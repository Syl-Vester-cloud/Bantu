import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';
import { createNotification } from '../services/notifications.js';
import { emitToUser } from '../services/realtime.js';

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

const recipientSchema = z.object({ recipientUsername: z.string().trim().min(3).max(30), firstMessage: z.string().trim().min(1).max(5000) });
const messageSchema = z.object({ body: z.string().trim().min(1).max(5000) });

messagesRouter.get('/conversations', async (req, res, next) => {
  try {
    const conversations = await prisma.conversation.findMany({
      where: { members: { some: { userId: req.auth.user.id } } },
      include: {
        members: { include: { user: { select: { id: true, username: true, displayName: true } } } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, body: true, senderId: true, createdAt: true, readAt: true } }
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }], take: 100
    });
    res.json({ data: { conversations: conversations.map((conversation) => ({
      id: conversation.id, status: conversation.status, createdAt: conversation.createdAt, lastMessageAt: conversation.lastMessageAt,
      members: conversation.members.map(({ user, acceptedAt, declinedAt, blockedAt }) => ({ ...user, accepted: Boolean(acceptedAt), declined: Boolean(declinedAt), blocked: Boolean(blockedAt) })),
      lastMessage: conversation.messages[0] || null
    })) } });
  } catch (error) { next(error); }
});

messagesRouter.post('/conversations', async (req, res, next) => {
  try {
    const parsed = recipientSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_RECIPIENT', message: 'Enter a valid recipient username.' } });
    const recipient = await prisma.user.findFirst({ where: { username: parsed.data.recipientUsername.toLowerCase(), status: 'ACTIVE' }, select: { id: true, username: true, displayName: true } });
    if (!recipient) return res.status(404).json({ error: { code: 'RECIPIENT_NOT_FOUND', message: 'That member could not be found.' } });
    if (recipient.id === req.auth.user.id) return res.status(400).json({ error: { code: 'SELF_MESSAGE', message: 'You cannot start a conversation with yourself.' } });

    const existing = await prisma.conversation.findFirst({
      where: { members: { some: { userId: req.auth.user.id } }, AND: [{ members: { some: { userId: recipient.id } } }] },
      include: { members: { include: { user: { select: { id: true, username: true, displayName: true } } } } }
    });
    if (existing) return res.json({ data: { conversation: { id: existing.id, status: existing.status, members: existing.members.map((m) => ({ ...m.user, accepted: Boolean(m.acceptedAt) })) } } });

    const conversation = await prisma.$transaction(async (tx) => {
      const created = await tx.conversation.create({ data: {
        initiatedById: req.auth.user.id,
        status: 'PENDING',
        lastMessageAt: new Date(),
        members: { create: [{ userId: req.auth.user.id, acceptedAt: new Date() }, { userId: recipient.id }] }
      }, include: { members: { include: { user: { select: { id: true, username: true, displayName: true } } } } } });
      await tx.message.create({ data: { conversationId: created.id, senderId: req.auth.user.id, body: parsed.data.firstMessage } });
      return created;
    });
    await createNotification({ userId: recipient.id, type: 'MESSAGE_REQUEST', payload: { title: 'New message request', body: `${req.auth.user.displayName || req.auth.user.username}: ${parsed.data.firstMessage.slice(0, 120)}`, conversationId: conversation.id, url: '/messages' } });
    emitToUser(recipient.id, 'message:request', { conversationId: conversation.id });
    res.status(201).json({ data: { conversation: { id: conversation.id, status: conversation.status, members: conversation.members.map((m) => ({ ...m.user, accepted: Boolean(m.acceptedAt) })) } } });
  } catch (error) { next(error); }
});

messagesRouter.post('/conversations/:conversationId/accept', async (req, res, next) => {
  try {
    const conversation = await prisma.conversation.findFirst({ where: { id: req.params.conversationId, status: 'PENDING', initiatedById: { not: req.auth.user.id }, members: { some: { userId: req.auth.user.id, acceptedAt: null, declinedAt: null, blockedAt: null } } } });
    if (!conversation) return res.status(404).json({ error: { code: 'REQUEST_NOT_FOUND', message: 'Message request not found.' } });
    await prisma.$transaction([
      prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'ACCEPTED', acceptedAt: new Date() } }),
      prisma.conversationMember.updateMany({ where: { conversationId: conversation.id, userId: req.auth.user.id }, data: { acceptedAt: new Date() } })
    ]);
    emitToUser(conversation.initiatedById, 'message:accepted', { conversationId: conversation.id });
    res.json({ data: { accepted: true } });
  } catch (error) { next(error); }
});

messagesRouter.post('/conversations/:conversationId/decline', async (req, res, next) => {
  try {
    const conversation = await prisma.conversation.findFirst({ where: { id: req.params.conversationId, status: 'PENDING', initiatedById: { not: req.auth.user.id }, members: { some: { userId: req.auth.user.id } } } });
    if (!conversation) return res.status(404).json({ error: { code: 'REQUEST_NOT_FOUND', message: 'Message request not found.' } });
    await prisma.$transaction([
      prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'DECLINED', declinedAt: new Date() } }),
      prisma.conversationMember.updateMany({ where: { conversationId: conversation.id, userId: req.auth.user.id }, data: { declinedAt: new Date() } })
    ]);
    res.json({ data: { declined: true } });
  } catch (error) { next(error); }
});

messagesRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: req.params.conversationId, userId: req.auth.user.id } }, include: { conversation: { select: { status: true, initiatedById: true } } } });
    if (!member || member.blockedAt || member.declinedAt || (member.conversation.status !== 'ACCEPTED' && member.conversation.initiatedById !== req.auth.user.id)) return res.status(404).json({ error: { code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found.' } });
    const messages = await prisma.message.findMany({ where: { conversationId: req.params.conversationId }, orderBy: { createdAt: 'asc' }, take: 200, include: { sender: { select: { id: true, username: true, displayName: true } } } });
    await prisma.message.updateMany({ where: { conversationId: req.params.conversationId, senderId: { not: req.auth.user.id }, readAt: null }, data: { readAt: new Date() } });
    res.json({ data: { messages } });
  } catch (error) { next(error); }
});

messagesRouter.post('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_MESSAGE', message: 'Messages must contain 1–5,000 characters.' } });
    const conversation = await prisma.conversation.findFirst({ where: { id: req.params.conversationId, status: 'ACCEPTED', members: { some: { userId: req.auth.user.id, acceptedAt: { not: null }, blockedAt: null, declinedAt: null } } }, include: { members: { select: { userId: true } } } });
    if (!conversation) return res.status(404).json({ error: { code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found or not accepted.' } });
    const recipientIds = conversation.members.map((member) => member.userId).filter((id) => id !== req.auth.user.id);
    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({ data: { conversationId: conversation.id, senderId: req.auth.user.id, body: parsed.data.body }, include: { sender: { select: { id: true, username: true, displayName: true } } } });
      await tx.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: created.createdAt } });
      return created;
    });
    for (const userId of recipientIds) {
      await createNotification({ userId, type: 'NEW_MESSAGE', payload: { title: 'New message', body: `${req.auth.user.displayName || req.auth.user.username}: ${parsed.data.body.slice(0, 120)}`, conversationId: conversation.id, messageId: message.id, url: '/messages' } });
    }
    emitToUser(req.auth.user.id, 'message:new', { conversationId: conversation.id, message });
    for (const userId of recipientIds) emitToUser(userId, 'message:new', { conversationId: conversation.id, message });
    res.status(201).json({ data: { message } });
  } catch (error) { next(error); }
});
