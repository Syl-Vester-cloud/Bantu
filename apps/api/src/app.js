
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import {kingdomsRouter} from './routes/kingdoms.js';
import { businessesRouter } from './routes/businesses.js';
import { cartRouter } from './routes/cart.js';
import { commerceRouter, lencoWebhookRouter } from './routes/commerce.js';


import { env } from './config/env.js';
import { prisma } from './config/database.js';
import { productsRouter } from './routes/products.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { postsRouter } from './routes/posts.js';
import { mediaRouter } from './routes/media.js';
import { messagesRouter } from './routes/messages.js';
import { notificationsRouter } from './routes/notifications.js';
import { connectionsRouter } from './routes/connections.js';

import { sameOriginGuard } from './middleware/same-origin.js';

export const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet());

app.use(cors({
  origin: env.WEB_ORIGIN,
  credentials: true
}));

app.use(express.json({
  limit: '1mb',
  verify(req, _res, buffer) { req.rawBody = Buffer.from(buffer); }
}));
app.use(cookieParser());

app.use(sameOriginGuard);

app.use(rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false
}));

// API liveness check
app.get('/api/v1/health', (_req, res) => {
  res.json({
    data: {
      status: 'ok',
      service: 'bebantu-api',
      version: '2.0.0-alpha.1'
    }
  });
});

// Database readiness check
app.get('/api/v1/health/db', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.json({
      data: {
        status: 'ok',
        database: 'connected'
      }
    });
  } catch (error) {
    console.error('Database health check failed:', error);

    res.status(503).json({
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database is unavailable.'
      }
    });
  }
});

// Application routes
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/users', usersRouter);
app.use('/api/v1/posts', postsRouter);
app.use('/api/v1/media', mediaRouter);
app.use('/api/v1/messages', messagesRouter);
app.use('/api/v1/notifications', notificationsRouter);
app.use('/api/v1/connections', connectionsRouter);
app.use('/api/v1/kingdoms', kingdomsRouter);
app.use('/api/v1/businesses', businessesRouter);
app.use('/api/v1/products', productsRouter);
app.use('/api/v1/cart', cartRouter);
app.use('/api/v1/commerce', commerceRouter);
app.use('/api/v1/webhooks', lencoWebhookRouter);

// Not found handler
app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Resource not found.'
    }
  });
});

// Global error handler
app.use((error, _req, res, _next) => {
  console.error(error);

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.'
    }
  });
});
