import { randomUUID } from 'node:crypto';
import { prisma } from '../config/database.js';
import { emitToUser } from './realtime.js';
import { env } from '../config/env.js';

let webPushPromise;
let workerTimer;
let workerRunning = false;

async function getWebPush() {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  webPushPromise ||= import('web-push').then(({ default: webpush }) => {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    return webpush;
  });
  return webPushPromise;
}

// The notification and its outbox record are written using the same transaction
// client. Delivery therefore cannot be lost when the process stops after commit.
export async function createNotification({ userId, type, payload }, tx = prisma) {
  if (!userId || !type) return null;
  if (tx === prisma) {
    return prisma.$transaction((transaction) => createNotification({ userId, type, payload }, transaction));
  }
  const notification = await tx.notification.create({
    data: { userId, type, payload: payload || {} }
  });
  await tx.$executeRaw`
    INSERT INTO "NotificationDelivery" ("id", "notificationId", "availableAt", "createdAt")
    VALUES (${randomUUID()}, ${notification.id}, NOW(), NOW())
  `;
  return notification;
}

async function deliverPush(notification) {
  const webpush = await getWebPush();
  if (!webpush) return;
  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId: notification.userId },
    select: { id: true, endpoint: true, p256dh: true, auth: true }
  });
  if (!subscriptions.length) return;

  // Message contents are intentionally excluded from OS-level push payloads.
  const message = JSON.stringify({
    title: notification.payload?.title || 'Bebantu',
    body: notification.type?.includes('MESSAGE') ? 'You have a new message in Bebantu.' : (notification.payload?.body || 'You have a new notification.'),
    url: notification.payload?.url || '/notifications',
    notificationId: notification.id
  });

  const failures = [];
  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, message, { TTL: 60 * 60 });
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await prisma.pushSubscription.deleteMany({ where: { id: subscription.id } });
      } else {
        failures.push(error);
      }
    }
  }));
  if (failures.length) throw new Error(`Push delivery failed for ${failures.length} device(s): ${failures[0].message}`);
}

export async function processNotificationDeliveries(batchSize = 25) {
  if (workerRunning) return;
  workerRunning = true;
  try {
    const jobs = await prisma.$queryRaw`
      WITH candidates AS (
        SELECT "id" FROM "NotificationDelivery"
        WHERE "completedAt" IS NULL AND "failedAt" IS NULL
          AND "availableAt" <= NOW()
          AND ("lockedAt" IS NULL OR "lockedAt" < NOW() - INTERVAL '2 minutes')
        ORDER BY "availableAt" ASC, "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${Math.min(Math.max(batchSize, 1), 100)}
      )
      UPDATE "NotificationDelivery" AS delivery
      SET "lockedAt" = NOW()
      FROM candidates
      WHERE delivery."id" = candidates."id"
      RETURNING delivery."id", delivery."notificationId", delivery."attempts",
        delivery."realtimeDeliveredAt", delivery."pushDeliveredAt"
    `;

    for (const job of jobs) {
      try {
        const notification = await prisma.notification.findUnique({ where: { id: job.notificationId } });
        if (!notification) {
          await prisma.$executeRaw`UPDATE "NotificationDelivery" SET "completedAt" = NOW(), "lockedAt" = NULL WHERE "id" = ${job.id}`;
          continue;
        }

        if (!job.realtimeDeliveredAt) {
          emitToUser(notification.userId, 'notification:new', notification);
          if (notification.type === 'MESSAGE_REQUEST') emitToUser(notification.userId, 'message:request', { conversationId: notification.payload?.conversationId });
          if (notification.type === 'NEW_MESSAGE') emitToUser(notification.userId, 'message:new', { conversationId: notification.payload?.conversationId, messageId: notification.payload?.messageId });
          await prisma.$executeRaw`UPDATE "NotificationDelivery" SET "realtimeDeliveredAt" = NOW() WHERE "id" = ${job.id}`;
        }

        if (!job.pushDeliveredAt) {
          await deliverPush(notification);
          await prisma.$executeRaw`UPDATE "NotificationDelivery" SET "pushDeliveredAt" = NOW() WHERE "id" = ${job.id}`;
        }

        await prisma.$executeRaw`UPDATE "NotificationDelivery" SET "completedAt" = NOW(), "lockedAt" = NULL, "lastError" = NULL WHERE "id" = ${job.id}`;
      } catch (error) {
        const attempts = Number(job.attempts || 0) + 1;
        const delaySeconds = Math.min(3600, 5 * (2 ** Math.min(attempts - 1, 10)));
        const message = String(error?.message || 'Unknown notification delivery error').slice(0, 1000);
        if (attempts >= 12) {
          await prisma.$executeRaw`UPDATE "NotificationDelivery" SET "attempts" = ${attempts}, "failedAt" = NOW(), "lockedAt" = NULL, "lastError" = ${message} WHERE "id" = ${job.id}`;
        } else {
          await prisma.$executeRaw`UPDATE "NotificationDelivery" SET "attempts" = ${attempts}, "availableAt" = NOW() + (${delaySeconds} * INTERVAL '1 second'), "lockedAt" = NULL, "lastError" = ${message} WHERE "id" = ${job.id}`;
        }
        console.error('Notification delivery attempt failed:', message);
      }
    }
  } finally {
    workerRunning = false;
  }
}

export function startNotificationDeliveryWorker() {
  if (workerTimer) return;
  processNotificationDeliveries().catch((error) => console.error('Notification worker failed:', error));
  workerTimer = setInterval(() => {
    processNotificationDeliveries().catch((error) => console.error('Notification worker failed:', error));
  }, 2_000);
  workerTimer.unref?.();
}

export function stopNotificationDeliveryWorker() {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
}
