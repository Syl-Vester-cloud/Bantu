
import express from 'express';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';

export const kingdomsRouter = express.Router();

const MAX_LIMIT = 200;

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
        status: { in: ['VERIFIED', 'PENDING'] },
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
        status: true,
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
        registryStatus: tribe.status,
        kingdom: tribe.kingdom ? {
          id: tribe.kingdom.id,
          name: tribe.kingdom.name,
          slug: tribe.kingdom.slug,
          registryStatus: tribe.kingdom.status
        } : null
      }))
    });
  } catch (error) {
    next(error);
  }
});

// Public directory of source-verified national leaders. A crown icon is a
// visual recognition mark; the office title remains the leader's actual title.
kingdomsRouter.get('/national-leaders', async (req, res, next) => {
  try {
    const search = String(req.query.search ?? '').trim().slice(0, 100);
    const leaders = await prisma.nationalLeader.findMany({
      where: {
        status: 'VERIFIED',
        ...(search ? {
          OR: [
            { countryName: { contains: search, mode: 'insensitive' } },
            { leaderName: { contains: search, mode: 'insensitive' } }
          ]
        } : {})
      },
      orderBy: { countryName: 'asc' },
      take: parseLimit(req.query.limit),
      select: {
        id: true,
        countryName: true,
        countryCode: true,
        leaderName: true,
        officeTitle: true,
        sourceUrl: true,
        verifiedAt: true
      }
    });
    res.json({ data: leaders });
  } catch (error) {
    next(error);
  }
});

// Browse the kingdom directory. Registry entries and member-reported kingdoms
// are both discoverable; member-reported entries appear only when at least one
// active member has opted into the public kingdom directory.
kingdomsRouter.get('/', async (req, res, next) => {
  try {
    const search = String(req.query.search ?? '').trim().slice(0, 100);
    const [registeredKingdoms, directoryMembers] = await Promise.all([
      prisma.kingdom.findMany({
        where: {
          status: { in: ['VERIFIED', 'PENDING'] },
          ...(search ? { name: { contains: search, mode: 'insensitive' } } : {})
        },
        orderBy: { name: 'asc' },
        take: MAX_LIMIT,
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          imageUrl: true,
          countryCode: true,
          status: true,
          _count: { select: { tribes: { where: { status: 'VERIFIED' } } } }
        }
      }),
      prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          showInKingdomDirectory: true,
          ...(search ? {
            primaryKingdomName: { contains: search, mode: 'insensitive' }
          } : {})
        },
        select: { primaryKingdomName: true },
        take: 5000
      })
    ]);

    const entries = new Map();
    for (const kingdom of registeredKingdoms) {
      entries.set(kingdom.name.trim().toLocaleLowerCase(), {
        id: kingdom.id,
        name: kingdom.name,
        slug: kingdom.slug,
        description: kingdom.description,
        imageUrl: kingdom.imageUrl,
        countryCode: kingdom.countryCode,
        registryStatus: kingdom.status,
        verifiedTribeCount: kingdom._count.tribes,
        subjectCount: 0,
        memberReported: false
      });
    }

    for (const member of directoryMembers) {
      const memberKingdoms = new Map();
      const name = member.primaryKingdomName?.trim();
      if (name) memberKingdoms.set(name.toLocaleLowerCase(), name);
      for (const [key, name] of memberKingdoms) {
        const existing = entries.get(key);
        if (existing) {
          existing.subjectCount = (existing.subjectCount || 0) + 1;
          continue;
        }
        entries.set(key, {
          id: null,
          name,
          slug: null,
          description: null,
          imageUrl: null,
          countryCode: null,
          verifiedTribeCount: 0,
          subjectCount: 1,
          memberReported: true,
          registryStatus: 'PENDING'
        });
      }
    }

    const kingdoms = [...entries.values()]
      .filter((kingdom) => !search || kingdom.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, parseLimit(req.query.limit));

    res.json({ data: kingdoms });
  } catch (error) {
    next(error);
  }
});

// View a kingdom, including member-reported kingdoms not yet in the registry.
kingdomsRouter.get('/:slug', async (req, res, next) => {
  try {
    const identifier = String(req.params.slug || '');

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
            sourceUrl: true,
            status: true,
            verifiedAt: true,
            startDate: true
          }
        }
      }
    });

    const nationalLeader = registeredKingdom ? null : await prisma.nationalLeader.findFirst({
      where: { OR: [
        { countryCode: identifier.toUpperCase() },
        { countryName: { equals: identifier.replace(/-kingdom$/i, '').replace(/ kingdom$/i, ''), mode: 'insensitive' } },
        { countryName: { equals: identifier.replace(/-kingdom$/i, '').replace(/-/g, ' '), mode: 'insensitive' } }
      ] },
      select: { countryName: true, countryCode: true, leaderName: true, officeTitle: true, sourceUrl: true, status: true, verifiedAt: true }
    });

    const kingdom = registeredKingdom || (nationalLeader ? {
      id: null,
      name: `${nationalLeader.countryName} Kingdom`,
      slug: nationalLeader.countryCode,
      description: `The national kingdom of ${nationalLeader.countryName} in the Bebantu network. Citizenship in this country determines national kingdom membership.`,
      imageUrl: null,
      countryCode: nationalLeader.countryCode,
      leadership: [{ id: `national-${nationalLeader.countryCode}`, title: 'KING', leaderName: nationalLeader.leaderName, description: nationalLeader.officeTitle, sourceUrl: nationalLeader.sourceUrl, status: nationalLeader.status, verifiedAt: nationalLeader.verifiedAt }]
    } : {
      id: null, name: identifier, slug: null, description: null, imageUrl: null, countryCode: null, leadership: []
    });

    res.json({ data: { kingdom } });
  } catch (error) {
    next(error);
  }
});


// Public kingdom subject directory.
// Only active members who explicitly opted in are discoverable.
// Each member appears only in their one selected primary kingdom.
kingdomsRouter.get('/:slug/subjects', async (req, res, next) => {
  try {
    const identifier = String(req.params.slug || '');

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

    const nationalLeader = registeredKingdom ? null : await prisma.nationalLeader.findFirst({
      where: { OR: [
        { countryCode: identifier.toUpperCase() },
        { countryName: { equals: identifier.replace(/-kingdom$/i, '').replace(/ kingdom$/i, '').replace(/-/g, ' '), mode: 'insensitive' } }
      ] }, select: { countryName: true, countryCode: true }
    });
    const kingdomName = registeredKingdom?.name || (nationalLeader ? `${nationalLeader.countryName} Kingdom` : identifier);

    const subjects = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        showInKingdomDirectory: true,
        ...(nationalLeader ? { citizenshipCountryCode: nationalLeader.countryCode } : { primaryKingdomName: { equals: kingdomName, mode: 'insensitive' } })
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
          slug: registeredKingdom?.slug || nationalLeader?.countryCode || null,
          countryCode: nationalLeader?.countryCode || null
        },
        subjects
      }
    });
  } catch (error) {
    next(error);
  }
});
