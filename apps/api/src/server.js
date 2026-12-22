
import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';
import { reconcilePendingLencoPayments } from './routes/commerce.js';
import { attachRealtime, closeRealtime } from './services/realtime.js';
import { startNotificationDeliveryWorker, stopNotificationDeliveryWorker } from './services/notifications.js';

let server;
let shuttingDown = false;
let paymentReconciliationTimer;

async function startServer() {
  // Verify database connectivity before starting the API.
  await prisma.$connect();

  server = app.listen(env.API_PORT, () => {
    console.log(
      `Bebantu API listening on http://localhost:${env.API_PORT}`
    );
  });

  attachRealtime(server);
  startNotificationDeliveryWorker();

  paymentReconciliationTimer = setInterval(() => {
    reconcilePendingLencoPayments().catch(error => console.error('Payment reconciliation failed:', error));
  }, 30 * 60 * 1000);
  paymentReconciliationTimer.unref();

  server.on('error', (error) => {
    console.error('API server error:', error);
    process.exitCode = 1;
  });
}

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`${signal} received. Shutting down Bebantu API...`);

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out.');
    server?.closeAllConnections();
    process.exit(1);
  }, 10_000);

  forceTimer.unref();

  try {
    if (paymentReconciliationTimer) clearInterval(paymentReconciliationTimer);
    stopNotificationDeliveryWorker();
    if (server) await closeRealtime();

    await prisma.$disconnect();

    clearTimeout(forceTimer);

    console.log('Bebantu API shut down successfully.');
    process.exitCode = 0;
  } catch (error) {
    clearTimeout(forceTimer);

    console.error('Shutdown error:', error);
    process.exitCode = 1;
  }
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

startServer().catch(async (error) => {
  console.error('Failed to start Bebantu API:', error);

  await prisma.$disconnect().catch(() => {});
  process.exitCode = 1;
});
