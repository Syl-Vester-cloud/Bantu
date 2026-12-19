import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';
import { env } from '../config/env.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const [items, unreadCount] = await Promise.all([
      prisma.notification.findMany({ where: { userId: req.auth.user.id }, orderBy: { createdAt: 'desc' }, take: limit, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) }),
      prisma.notification.count({ where: { userId: req.auth.user.id, readAt: null } })
    ]);
    res.json({ data: { notifications: items, unreadCount, nextCursor: items.length === limit ? items.at(-1)?.id || null : null } });
  } catch (error) { next(error); }
});

notificationsRouter.patch('/:notificationId/read', async (req, res, next) => {
  try {
    const result = await prisma.notification.updateMany({ where: { id: req.params.notificationId, userId: req.auth.user.id, readAt: null }, data: { readAt: new Date() } });
    if (!result.count) {
      const existing = await prisma.notification.findFirst({ where: { id: req.params.notificationId, userId: req.auth.user.id }, select: { id: true } });
      if (!existing) return res.status(404).json({ error: { code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' } });
    }
    res.json({ data: { updated: result.count > 0 } });
  } catch (error) { next(error); }
});

notificationsRouter.post('/read-all', async (req, res, next) => {
  try {
    const result = await prisma.notification.updateMany({ where: { userId: req.auth.user.id, readAt: null }, data: { readAt: new Date() } });
    res.json({ data: { updatedCount: result.count } });
  } catch (error) { next(error); }
});

notificationsRouter.get('/push/public-key', (_req, res) => {
  res.json({ data: { publicKey: env.VAPID_PUBLIC_KEY || null, enabled: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) } });
});

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).refine((value) => {
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase();
      return url.protocol === 'https:' && (host === 'fcm.googleapis.com' || host.endsWith('.fcm.googleapis.com') || host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') || host === 'web.push.apple.com' || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com'));
    } catch { return false; }
  }, 'Unsupported push endpoint.'),
  keys: z.object({ p256dh: z.string().min(20).max(256), auth: z.string().min(8).max(128) })
});
notificationsRouter.post('/push/subscribe', async (req, res, next) => {
  try {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return res.status(503).json({ error: { code: 'PUSH_NOT_CONFIGURED', message: 'Push notifications are not configured yet.' } });
    const parsed = subscriptionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: 'INVALID_SUBSCRIPTION', message: 'A valid push subscription is required.' } });
    const { endpoint, keys } = parsed.data;
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      create: { userId: req.auth.user.id, endpoint, p256dh: keys.p256dh, auth: keys.auth },
      update: { userId: req.auth.user.id, p256dh: keys.p256dh, auth: keys.auth }
    });
    res.status(201).json({ data: { subscribed: true } });
  } catch (error) { next(error); }
});

notificationsRouter.delete('/push/subscribe', async (req, res, next) => {
  try {
    const endpoint = z.string().url().safeParse(req.body?.endpoint);
    if (!endpoint.success) return res.status(400).json({ error: { code: 'INVALID_ENDPOINT', message: 'A valid subscription endpoint is required.' } });
    await prisma.pushSubscription.deleteMany({ where: { endpoint: endpoint.data, userId: req.auth.user.id } });
    res.json({ data: { unsubscribed: true } });
  } catch (error) { next(error); }
});
