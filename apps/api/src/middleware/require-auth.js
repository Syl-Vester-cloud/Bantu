import { hashSessionToken } from '../services/session.js';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[env.SESSION_COOKIE_NAME];
    if (!token) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });
    const session = await prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      include: { user: { select: { id: true, email: true, username: true, displayName: true, status: true } } }
    });
    if (!session || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') {
      res.clearCookie(env.SESSION_COOKIE_NAME, cookieOptions());
      return res.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Please sign in again.' } });
    }
    req.auth = { user: session.user, sessionId: session.id };
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    next();
  } catch (error) { next(error); }
}

export async function optionalAuth(req, res, next) {
  try {
    const token = req.cookies?.[env.SESSION_COOKIE_NAME];

    // No session cookie: continue as a visitor.
    if (!token) {
      return next();
    }

    const session = await prisma.session.findUnique({
      where: {
        tokenHash: hashSessionToken(token)
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            displayName: true,
            status: true
          }
        }
      }
    });

    // Invalid or expired session: continue as a visitor.
    if (
      !session ||
      session.expiresAt <= new Date() ||
      session.user.status !== 'ACTIVE'
    ) {
      res.clearCookie(env.SESSION_COOKIE_NAME, cookieOptions());
      return next();
    }

    req.auth = {
      user: session.user,
      sessionId: session.id
    };

    await prisma.session.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date() }
    });

    return next();
  } catch (error) {
    next(error);
  }
}

export function cookieOptions() {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'none',
    path: '/',
    maxAge: env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
  };
}
