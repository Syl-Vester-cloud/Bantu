
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import argon2 from 'argon2';
import { z } from 'zod';

import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import {
  createSessionToken,
  createAuthToken,
  hashSessionToken
} from '../services/session.js';
import {
  sendVerificationEmail,
  sendPasswordResetEmail
} from '../services/email.js';
import { cookieOptions } from '../middleware/require-auth.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});

const resendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});

authRouter.use(authLimiter);

const registerSchema = z.object({
  email: z.string().trim().email().max(254).transform(v => v.toLowerCase()),
  username: z.string().trim().min(3).max(30)
    .regex(/^[a-zA-Z0-9_]+$/)
    .transform(v => v.toLowerCase()),
  displayName: z.string().trim().min(1).max(80),
  password: z.string().min(12).max(128)
});

const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(128)
});

const verifySchema = z.object({
  token: z.string().min(20).max(200)
});

const emailSchema = z.object({
  email: z.string().trim().email().max(254).transform(v => v.toLowerCase())
});

const TOKEN_TTL_MS = 30 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;

const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: z.string().min(12).max(128)
});

async function issueSession(user, res) {
  const { token, tokenHash } = createSessionToken();

  const expiresAt = new Date(
    Date.now() + env.SESSION_TTL_DAYS * 86400000
  );

  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt
    }
  });

  res.cookie(env.SESSION_COOKIE_NAME, token, cookieOptions());
}

async function createVerificationToken(userId) {
  const { token, tokenHash } = createAuthToken();
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

  await prisma.$transaction(async tx => {
    await tx.authToken.updateMany({
      where: {
        userId,
        purpose: 'EMAIL_VERIFICATION',
        consumedAt: null
      },
      data: { consumedAt: new Date() }
    });

    await tx.authToken.create({
      data: {
        userId,
        tokenHash,
        purpose: 'EMAIL_VERIFICATION',
        expiresAt
      }
    });
  });

  return token;
}

async function deliverVerificationEmail(user, token) {
  try {
    await sendVerificationEmail({
      email: user.email,
      token
    });

    return true;
  } catch (error) {
    console.error('Verification email delivery failed:', error.message);
    return false;
  }
}

const publicUser = user => ({
  id: user.id,
  email: user.email,
  username: user.username,
  displayName: user.displayName,
  status: user.status
});

// REGISTER
authRouter.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          details: parsed.error.flatten()
        }
      });
    }

    const data = parsed.data;

    const passwordHash = await argon2.hash(data.password, {
      type: argon2.argon2id
    });

    const { user, token } = await prisma.$transaction(async tx => {
      const user = await tx.user.create({
        data: {
          email: data.email,
          username: data.username,
          displayName: data.displayName,
          passwordHash
        }
      });

      const { token, tokenHash } = createAuthToken();

      await tx.authToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: 'EMAIL_VERIFICATION',
          expiresAt: new Date(Date.now() + TOKEN_TTL_MS)
        }
      });

      return { user, token };
    });

    const emailSent = await deliverVerificationEmail(user, token);

    if (!emailSent) {
      return res.status(503).json({
        error: {
          code: 'VERIFICATION_EMAIL_UNAVAILABLE',
          message: 'Your account was created, but the verification email could not be sent. Please try again later.'
        }
      });
    }

    return res.status(201).json({
      data: {
        message: 'Account created. Please check your email to verify your account.',
        user: publicUser(user)
      }
    });
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({
        error: {
          code: 'ACCOUNT_EXISTS',
          message: 'That email or username is already in use.'
        }
      });
    }

    next(error);
  }
});

// VERIFY EMAIL
authRouter.post('/verify-email', async (req, res, next) => {
  try {
    const parsed = verifySchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid verification token is required.'
        }
      });
    }

    const tokenHash = hashSessionToken(parsed.data.token);
    const now = new Date();

    const verified = await prisma.$transaction(async tx => {
      const record = await tx.authToken.findUnique({
        where: { tokenHash },
        include: { user: true }
      });

      if (
        !record ||
        record.purpose !== 'EMAIL_VERIFICATION' ||
        record.consumedAt ||
        record.expiresAt <= now ||
        record.user.status !== 'PENDING_VERIFICATION'
      ) {
        return false;
      }

      const consumed = await tx.authToken.updateMany({
        where: {
          id: record.id,
          consumedAt: null,
          expiresAt: { gt: now }
        },
        data: { consumedAt: now }
      });

      if (consumed.count !== 1) {
        return false;
      }

      const activated = await tx.user.updateMany({
        where: {
          id: record.userId,
          status: 'PENDING_VERIFICATION',
          emailVerifiedAt: null
        },
        data: {
          status: 'ACTIVE',
          emailVerifiedAt: now
        }
      });

      if (activated.count !== 1) {
        throw new Error('Account verification state changed unexpectedly.');
      }

      return true;
    });

    if (!verified) {
      return res.status(400).json({
        error: {
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'This verification link is invalid, expired, or already used.'
        }
      });
    }

    return res.json({
      data: {
        message: 'Your email has been verified. You can now sign in.'
      }
    });
  } catch (error) {
    next(error);
  }
});

// RESEND VERIFICATION EMAIL
authRouter.post('/resend-verification', resendLimiter, async (req, res, next) => {
  try {
    const parsed = emailSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid email address is required.'
        }
      });
    }

    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email }
    });

    // Always return the same response to avoid revealing account existence.
    if (!user || user.status !== 'PENDING_VERIFICATION') {
      return res.json({
        data: {
          message: 'If an unverified account exists for that email, a verification link will be sent.'
        }
      });
    }

    const token = await createVerificationToken(user.id);
    const emailSent = await deliverVerificationEmail(user, token);

    if (!emailSent) {
      return res.status(503).json({
        error: {
          code: 'VERIFICATION_EMAIL_UNAVAILABLE',
          message: 'The verification email could not be sent. Please try again later.'
        }
      });
    }

    return res.json({
      data: {
        message: 'If an unverified account exists for that email, a verification link will be sent.'
      }
    });
  } catch (error) {
    next(error);
  }
});
//resend

// REQUEST PASSWORD RESET
authRouter.post('/forgot-password', async (req, res, next) => {
  try {
    const parsed = emailSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid email address is required.'
        }
      });
    }

    const genericResponse = {
      data: {
        message: 'If an eligible account exists for that email, password reset instructions will be sent.'
      }
    };

    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email }
    });

    if (!user || user.status !== 'ACTIVE' || !user.emailVerifiedAt) {
      return res.json(genericResponse);
    }

    const { token, tokenHash } = createAuthToken();
    const now = new Date();

    await prisma.$transaction(async tx => {
      await tx.authToken.updateMany({
        where: {
          userId: user.id,
          purpose: 'PASSWORD_RESET',
          consumedAt: null
        },
        data: { consumedAt: now }
      });

      await tx.authToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: 'PASSWORD_RESET',
          expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS)
        }
      });
    });

    try {
      await sendPasswordResetEmail({
        email: user.email,
        token
      });
    } catch (error) {
      console.error('Password reset email delivery failed:', error.message);

      await prisma.authToken.updateMany({
        where: {
          tokenHash,
          consumedAt: null
        },
        data: { consumedAt: new Date() }
      });
    }

    return res.json(genericResponse);
  } catch (error) {
    next(error);
  }
});

// COMPLETE PASSWORD RESET
authRouter.post('/reset-password', async (req, res, next) => {
  console.log("resetting pass")
  try {
    const parsed = resetPasswordSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          details: parsed.error.flatten()
        }
      });
    }

    const newPasswordHash = await argon2.hash(parsed.data.newPassword, {
      type: argon2.argon2id
    });

    const tokenHash = hashSessionToken(parsed.data.token);
    const now = new Date();

    const reset = await prisma.$transaction(async tx => {
      const record = await tx.authToken.findUnique({
        where: { tokenHash }
      });

      if (
        !record ||
        record.purpose !== 'PASSWORD_RESET' ||
        record.consumedAt ||
        record.expiresAt <= now
      ) {
        return false;
      }

      const consumed = await tx.authToken.updateMany({
        where: {
          id: record.id,
          purpose: 'PASSWORD_RESET',
          consumedAt: null,
          expiresAt: { gt: now }
        },
        data: { consumedAt: now }
      });

      if (consumed.count !== 1) {
        return false;
      }

      const updated = await tx.user.updateMany({
        where: {
          id: record.userId,
          status: 'ACTIVE',
          emailVerifiedAt: { not: null }
        },
        data: {
          passwordHash: newPasswordHash
        }
      });

      if (updated.count !== 1) {
        throw new Error('Password reset account state changed unexpectedly.');
      }

      await tx.session.deleteMany({
        where: { userId: record.userId }
      });

      // Invalidate other outstanding password-reset links.
      await tx.authToken.updateMany({
        where: {
          userId: record.userId,
          purpose: 'PASSWORD_RESET',
          consumedAt: null
        },
        data: { consumedAt: now }
      });

      return true;
    });

    if (!reset) {
      return res.status(400).json({
        error: {
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'This password reset link is invalid, expired, or already used.'
        }
      });
    }

    res.clearCookie(env.SESSION_COOKIE_NAME, cookieOptions());

    return res.json({
      data: {
        message: 'Your password has been reset. Please sign in with your new password.'
      }
    });
  } catch (error) {
    next(error);
  }
});


// LOGIN
authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          details: parsed.error.flatten()
        }
      });
    }

    const identifier = parsed.data.identifier.toLowerCase();

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier },
          { username: identifier }
        ]
      }
    });

    const valid = user &&
      user.status === 'ACTIVE' &&
      user.emailVerifiedAt !== null &&
      await argon2.verify(user.passwordHash, parsed.data.password);

    if (!valid) {
      return res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Email/username or password is incorrect.'
        }
      });
    }

    await issueSession(user, res);

    return res.json({
      data: {
        user: publicUser(user)
      }
    });
  } catch (error) {
    next(error);
  }
});

// LOGOUT
authRouter.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[env.SESSION_COOKIE_NAME];

    if (token) {
      await prisma.session.deleteMany({
        where: {
          tokenHash: hashSessionToken(token)
        }
      });
    }

    res.clearCookie(env.SESSION_COOKIE_NAME, cookieOptions());
    return res.status(204).end();
  } catch (error) {
    next(error);
  }
});
