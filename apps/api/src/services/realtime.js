import { Server } from 'socket.io';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { hashSessionToken } from './session.js';

let io;

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

export function attachRealtime(server) {
  io = new Server(server, {
    cors: { origin: env.WEB_ORIGIN, credentials: true },
    transports: ['websocket', 'polling'],
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000, skipMiddlewares: false }
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie || '');
      const token = cookies[env.SESSION_COOKIE_NAME];
      if (!token) return next(new Error('UNAUTHENTICATED'));
      const session = await prisma.session.findUnique({
        where: { tokenHash: hashSessionToken(token) },
        select: { id: true, userId: true, expiresAt: true, user: { select: { status: true } } }
      });
      if (!session || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') {
        return next(new Error('SESSION_INVALID'));
      }
      socket.data.userId = session.userId;
      socket.data.sessionId = session.id;
      next();
    } catch (error) { next(error); }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.data.userId}`);
    socket.emit('realtime:ready', { connected: true });
    const sessionCheck = setInterval(async () => {
      try {
        const session = await prisma.session.findUnique({
          where: { id: socket.data.sessionId },
          select: { expiresAt: true, user: { select: { status: true } } }
        });
        if (!session || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') socket.disconnect(true);
      } catch { socket.disconnect(true); }
    }, 60_000);
    sessionCheck.unref?.();
    socket.on('disconnect', () => clearInterval(sessionCheck));
  });
  return io;
}

export function emitToUser(userId, event, payload) {
  if (io && userId) io.to(`user:${userId}`).emit(event, payload);
}

export function getRealtimeServer() { return io; }

export function closeRealtime() {
  return new Promise((resolve) => {
    if (!io) return resolve();
    const current = io;
    io = null;
    current.close(() => resolve());
  });
}
