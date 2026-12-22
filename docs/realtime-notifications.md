# Real-time messaging and notifications

## Architecture

- PostgreSQL/Prisma remains the source of truth for messages and notifications.
- REST endpoints load conversation history and notification history after login or reconnect.
- Socket.IO authenticates using the existing `bebantu_session` HttpOnly cookie and emits only to the authenticated user's private room.
- Socket sessions are periodically revalidated so revoked or expired sessions are disconnected.
- Web Push uses browser Push API subscriptions stored per user and VAPID keys held in server environment variables.
- The service worker displays push alerts and opens the relevant in-app route when clicked.

## API

- `GET /api/v1/messages/conversations`
- `POST /api/v1/messages/conversations` with `recipientUsername` and `firstMessage`
- `POST /api/v1/messages/conversations/:conversationId/accept`
- `POST /api/v1/messages/conversations/:conversationId/decline`
- `GET /api/v1/messages/conversations/:conversationId/messages`
- `POST /api/v1/messages/conversations/:conversationId/messages`
- `GET /api/v1/notifications`
- `PATCH /api/v1/notifications/:notificationId/read`
- `POST /api/v1/notifications/read-all`
- `GET /api/v1/notifications/push/public-key`
- `POST /api/v1/notifications/push/subscribe`
- `DELETE /api/v1/notifications/push/subscribe`

## Events

- `notification:new`
- `message:request`
- `message:accepted`
- `message:new`
- `order:new`

Private events are sent to `user:<userId>` rooms only. Do not broadcast message bodies, private order data, or restricted social content to all connected clients.

## Push setup

1. Run `npm install` at the repository root. This resolves the new Socket.IO and Web Push dependencies and refreshes the lockfile.
2. Copy `.env.example` to `.env` only if a local environment file does not already exist. Preserve existing secrets and database settings.
3. Run `npx web-push generate-vapid-keys` and place the generated public/private values in `.env` as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
4. Configure `VAPID_SUBJECT` with a monitored `mailto:` address or an HTTPS contact URL.
5. Run `npm run db:deploy` and `npm run db:generate`.
6. Serve the production web app over HTTPS. Users must grant notification permission. On iPhone/iPad, web push generally requires adding the PWA to the Home Screen first.

## Current implementation boundary

This is the first real-time foundation increment: authenticated user sockets, direct message requests and conversations, persistent notification history, push subscriptions, a push service worker, and paid-order/new-message alerts. It does not yet complete every planned Bebantu area. More event types (order status changes, moderation, social engagement), richer message controls (attachments, blocking/reporting, read receipts), push preference controls, and full end-to-end production testing remain follow-on work.

## Durable notification delivery (December 2026)

Notifications are persisted together with a `NotificationDelivery` outbox row. The API worker claims due rows with PostgreSQL `FOR UPDATE SKIP LOCKED`, emits the authenticated Socket.IO event, and attempts Web Push delivery. Transient provider errors are retried with exponential backoff; expired push endpoints (HTTP 404/410) are removed. Delivery is retried up to 12 times before the row is marked failed for operational review. The worker is started and stopped with the API process.

Apply the new migration before starting the updated API:

```bash
npm run db:deploy
npm run db:generate
```

For local development, `npm run db:migrate` may be used instead of `npm run db:deploy`. Configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` to enable browser push. Real-time in-app notifications continue to work without VAPID keys. OS-level push payloads deliberately do not include message text.
