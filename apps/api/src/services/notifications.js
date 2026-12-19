import { prisma } from '../config/database.js';
import { emitToUser } from './realtime.js';
import { env } from '../config/env.js';

let webPushPromise;
async function getWebPush() {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  webPushPromise ||= import('web-push').then(({ default: webpush }) => {
    webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:notifications@bebantu.com', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    return webpush;
  });
  return webPushPromise;
}

export async function createNotification({ userId, type, payload }, tx = prisma) {
  if (!userId || !type) return null;
  const notification = await tx.notification.create({
    data: { userId, type, payload: payload || {} }
  });
  emitToUser(userId, 'notification:new', notification);
  deliverPush(userId, notification).catch((error) => console.error('Push delivery failed:', error.message));
  return notification;
}

async function deliverPush(userId, notification) {
  const webpush = await getWebPush();
  if (!webpush) return;
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } });
  const message = JSON.stringify({
    title: notification.payload?.title || 'Bebantu',
    body: notification.type?.includes('MESSAGE') ? 'You have a new message in Bebantu.' : (notification.payload?.body || 'You have a new notification.'),
    url: notification.payload?.url || '/notifications',
    notificationId: notification.id
  });
  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, message);
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await prisma.pushSubscription.deleteMany({ where: { id: subscription.id } });
      } else {
        console.error('Push provider error:', error.message);
      }
    }
  }));
}
