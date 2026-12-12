
import express from 'express';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';

export const kingdomsRouter = express.Router();

const MAX_LIMIT = 50;

function parseLimit(value) {
  const parsed = Number.parseInt(value ?? '30', 10);

  if (!Number.isFinite(parsed)) return 30;

  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

// Search verified tribes.
// A verified tribe may not yet have a verified kingdom mapping.
kingdomsRouter.get('/tribes', async (req, res, next) => {
  try {
    const search = String(req.query.search ?? '').trim().slice(0, 100);
    const countryCode = String(req.query.countryCode ?? '')
      .trim()
      .toUpperCase();

    const tribes = await prisma.tribe.findMany({
      where: {
        status: 'VERIFIED',
        ...(search
          ? { name: { contains: search, mode: 'insensitive' } }
          : {}),
        ...(countryCode ? { countryCode } : {})
      },
      orderBy: { name: 'asc' },
      take: parseLimit(req.query.limit),
      select: {
        id: true,
        name: true,
        slug: true,
        countryCode: true,
        kingdom: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true
          }
        }
      }
    });

    res.json({
      data: tribes.map((tribe) => ({
        id: tribe.id,
        name: tribe.name,
        slug: tribe.slug,
        countryCode: tribe.countryCode,
        kingdom:
          tribe.kingdom?.status === 'VERIFIED'
            ? {
                id: tribe.kingdom.id,
                name: tribe.kingdom.name,
                slug: tribe.kingdom.slug
              }
            : null
      }))
    });
  } catch (error) {
    next(error);
  }
});

// Browse verified kingdoms.
kingdomsRouter.get('/', async (_req, res, next) => {
  try {
    const kingdoms = await prisma.kingdom.findMany({
      where: { status: 'VERIFIED' },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        imageUrl: true,
        countryCode: true,
        _count: {
          select: {
            tribes: {
              where: { status: 'VERIFIED' }
            }
          }
        }
      }
    });

    res.json({
      data: kingdoms.map((kingdom) => ({
        ...kingdom,
        verifiedTribeCount: kingdom._count.tribes,
        _count: undefined
      }))
    });
  } catch (error) {
    next(error);
  }
});

// View one verified kingdom and its verified leadership.
// View a kingdom, including self-reported kingdoms not yet in the registry.
kingdomsRouter.get('/:slug', async (req, res, next) => {
  try {
    const identifier = decodeURIComponent(req.params.slug);

    const registeredKingdom = await prisma.kingdom.findFirst({
      where: {
        OR: [
          { slug: identifier },
          {
            name: {
              equals: identifier,
              mode: 'insensitive'
            }
          }
        ]
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        imageUrl: true,
        countryCode: true,
        leadership: {
          where: {
            OR: [
              { endDate: null },
              { endDate: { gt: new Date() } }
            ]
          },
          orderBy: [
            { title: 'asc' },
            { startDate: 'desc' }
          ],
          select: {
            id: true,
            title: true,
            leaderName: true,
            description: true,
            imageUrl: true,
            startDate: true
          }
        }
      }
    });

    const kingdom = registeredKingdom || {
      id: null,
      name: identifier,
      slug: null,
      description: null,
      imageUrl: null,
      countryCode: null,
      leadership: []
    };

    res.json({ data: { kingdom } });
  } catch (error) {
    next(error);
  }
});


// Public kingdom subject directory.
// Only active members who explicitly opted in are discoverable.
// Each member appears in their primary kingdom only.
kingdomsRouter.get('/:slug/subjects', async (req, res, next) => {
  try {
    const identifier = decodeURIComponent(req.params.slug);

    // First try to resolve a registered kingdom.
    const registeredKingdom = await prisma.kingdom.findFirst({
      where: {
        OR: [
          { slug: identifier },
          {
            name: {
              equals: identifier,
              mode: 'insensitive'
            }
          }
        ]
      },
      select: {
        id: true,
        name: true,
        slug: true
      }
    });

    // Self-reported kingdoms do not need registry records.
    const kingdomName = registeredKingdom?.name || identifier;

    const subjects = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        showInKingdomDirectory: true,
        primaryKingdomName: {
          equals: kingdomName,
          mode: 'insensitive'
        }
      },
      orderBy: { displayName: 'asc' },
      take: parseLimit(req.query.limit),
      select: {
        id: true,
        username: true,
        displayName: true
      }
    });

    res.json({
      data: {
        kingdom: {
          id: registeredKingdom?.id || null,
          name: kingdomName,
          slug: registeredKingdom?.slug || null
        },
        subjects
      }
    });
  } catch (error) {
    next(error);
  }
});
