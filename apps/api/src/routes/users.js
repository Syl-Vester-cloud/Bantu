
import { Router } from 'express';
import { prisma } from '../config/database.js';
import {
  requireAuth,
  optionalAuth
} from '../middleware/require-auth.js';

export const usersRouter = Router();

const visibilityOptions = [
  'PRIVATE',
  'CONNECTIONS',
  'PUBLIC'
];

const identityInclude = {
  fatherTribe: {
    select: {
      id: true,
      name: true,
      slug: true,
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
  },
  motherTribe: {
    select: {
      id: true,
      name: true,
      slug: true,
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
  }
};

function formatParentalIdentity(tribe, selfReported) {
  const verifiedTribe =
    tribe?.status === 'VERIFIED'
      ? {
          id: tribe.id,
          name: tribe.name,
          slug: tribe.slug
        }
      : null;

  return {
    tribe: selfReported.tribeName
      ? {
          name: selfReported.tribeName,
          verificationStatus: 'SELF_REPORTED'
        }
      : verifiedTribe,
    country: selfReported.country || null
  };
}

function formatTribalIdentity(user) {
  const father = formatParentalIdentity(user.fatherTribe, {
    tribeName: user.fatherTribeName,
    kingdomName: user.fatherKingdomName,
    country: user.fatherCountry
  });

  const mother = formatParentalIdentity(user.motherTribe, {
    tribeName: user.motherTribeName,
    kingdomName: user.motherKingdomName,
    country: user.motherCountry
  });

  const nationalCountryName = user.nationalKingdomLeader?.countryName || user.citizenshipCountryCode || null;
  const selectedKingdom = nationalCountryName
    ? [{ id: null, name: `${nationalCountryName} Kingdom`, slug: user.citizenshipCountryCode, verificationStatus: user.nationalKingdomLeader?.status === 'VERIFIED' ? 'VERIFIED' : 'PENDING' }]
    : user.primaryKingdomName?.trim() ? [{ id: null, name: user.primaryKingdomName.trim(), slug: null, verificationStatus: 'COMMUNITY_REPORTED' }] : [];

  return {
    father,
    mother,
    kingdomAffiliations: selectedKingdom,
    primaryKingdomName: nationalCountryName ? `${nationalCountryName} Kingdom` : (user.primaryKingdomName || null),
    citizenshipCountryCode: user.citizenshipCountryCode || null,
    nationalKingdom: user.citizenshipCountryCode ? {
      countryName: user.nationalKingdomLeader?.countryName || user.citizenshipCountryCode,
      countryCode: user.citizenshipCountryCode,
      leaderName: user.nationalKingdomLeader?.leaderName || null,
      officeTitle: user.nationalKingdomLeader?.officeTitle || null,
      verified: user.nationalKingdomLeader?.status === 'VERIFIED'
    } : null,
    tribalIdentityVisibility: user.tribalIdentityVisibility,
    showInKingdomDirectory: user.showInKingdomDirectory
  };
}


async function formatTribalIdentityWithLeader(user) {
  const nationalKingdomLeader = user.citizenshipCountryCode
    ? await prisma.nationalLeader.findUnique({ where: { countryCode: user.citizenshipCountryCode }, select: { countryName: true, countryCode: true, leaderName: true, officeTitle: true, status: true } })
    : null;
  return formatTribalIdentity({ ...user, nationalKingdomLeader });
}


// Get the signed-in member's own profile.
usersRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.auth.user.id },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        status: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'Your account could not be found.'
        }
      });
    }

    res.json({ data: { user } });
  } catch (error) {
    next(error);
  }
});

// Get the signed-in member's complete parental tribal identity.


// View a member's public profile with server-enforced tribal identity privacy.
usersRouter.get('/:username', optionalAuth, async (req, res, next) => {
  try {
    const profile = await prisma.user.findFirst({
      where: {
        username: req.params.username,
        status: 'ACTIVE'
      },
      select: {
  id: true,
  username: true,
  displayName: true,
  createdAt: true,
  tribalIdentityVisibility: true,
  showInKingdomDirectory: true,
  primaryKingdomName: true,
  citizenshipCountryCode: true,

  fatherTribeName: true,
  fatherKingdomName: true,
  fatherCountry: true,
  motherTribeName: true,
  motherKingdomName: true,
  motherCountry: true,

  ...identityInclude
}
    });

    if (!profile) {
      return res.status(404).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'This member could not be found.'
        }
      });
    }

    const viewerId = req.auth?.user?.id;
    const isOwner = viewerId === profile.id;

    let canSeeTribalIdentity = isOwner;

    if (!canSeeTribalIdentity) {
      if (profile.tribalIdentityVisibility === 'PUBLIC') {
        canSeeTribalIdentity = true;
      }

      if (
        viewerId &&
        profile.tribalIdentityVisibility === 'CONNECTIONS'
      ) {
        const connection = await prisma.connection.findFirst({
          where: {
            acceptedAt: { not: null },
            OR: [
              { userAId: viewerId, userBId: profile.id },
              { userAId: profile.id, userBId: viewerId }
            ]
          },
          select: { id: true }
        });

        canSeeTribalIdentity = Boolean(connection);
      }
    }

    let tribalIdentity = null;

    if (canSeeTribalIdentity) {
      const formatted = await formatTribalIdentityWithLeader(profile);

      tribalIdentity = {
        father: formatted.father,
        mother: formatted.mother,
        kingdomAffiliations: formatted.kingdomAffiliations,
        primaryKingdomName: formatted.primaryKingdomName,
        citizenshipCountryCode: formatted.citizenshipCountryCode,
        nationalKingdom: formatted.nationalKingdom
      };
    }

    res.json({
      data: {
        user: {
          id: profile.id,
          username: profile.username,
          displayName: profile.displayName,
          createdAt: profile.createdAt
        },
        tribalIdentity,
        tribalIdentityVisible: canSeeTribalIdentity,
        ...(isOwner
  ? { showInKingdomDirectory: profile.showInKingdomDirectory }
  : {})
      }
    });
  } catch (error) {
    next(error);
  }
});

// Get the signed-in member's complete parental tribal identity.
usersRouter.get(
  '/me/tribal-identity',
  requireAuth,
  async (req, res, next) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.auth.user.id },
        include: identityInclude
      });

      if (!user) {
        return res.status(404).json({
          error: {
            code: 'USER_NOT_FOUND',
            message: 'Your account could not be found.'
          }
        });
      }

      res.json({
        data: {
          tribalIdentity: await formatTribalIdentityWithLeader(user)
        }
      });
    } catch (error) {
      next(error);
    }
  }
);

// Set or update the signed-in member's parental identity and privacy.
usersRouter.put(
  '/me/tribal-identity',
  requireAuth,
  async (req, res, next) => {
    try {
      const body = req.body ?? {};

      const textLimits = {
        fatherTribeName: 120,
        fatherKingdomName: 140,
        fatherCountry: 80,
        motherTribeName: 120,
        motherKingdomName: 140,
        motherCountry: 80
      };

      const allowedFields = [
        ...Object.keys(textLimits),
        'fatherTribeId',
        'primaryKingdomName',
        'citizenshipCountryCode',
        'motherTribeId',
        'tribalIdentityVisibility',
        'showInKingdomDirectory'
      ];

      const unknownFields = Object.keys(body).filter(
        (field) => !allowedFields.includes(field)
      );

      if (unknownFields.length > 0) {
        return res.status(400).json({
          error: {
            code: 'INVALID_FIELDS',
            message: 'The request contains unsupported fields.'
          }
        });
      }

      const current = await prisma.user.findUnique({
        where: { id: req.auth.user.id },
        select: {
          fatherTribeId: true,
          motherTribeId: true,
          fatherTribeName: true,
          fatherKingdomName: true,
          fatherCountry: true,
          motherTribeName: true,
          motherKingdomName: true,
          motherCountry: true,
          primaryKingdomName: true,
          citizenshipCountryCode: true,
          tribalIdentityVisibility: true,
          showInKingdomDirectory: true
        }
      });

      if (!current) {
        return res.status(404).json({
          error: {
            code: 'USER_NOT_FOUND',
            message: 'Your account could not be found.'
          }
        });
      }

      const nextValues = { ...current };

      // A member's citizenship is their national kingdom. The code is stored
      // separately from parental heritage and is never inferred from residence.
      if (Object.hasOwn(body, 'citizenshipCountryCode')) {
        const code = body.citizenshipCountryCode;
        if (code !== null && (typeof code !== 'string' || !/^[A-Za-z]{2}$/.test(code.trim()))) {
          return res.status(400).json({ error: { code: 'INVALID_CITIZENSHIP_COUNTRY', message: 'Choose a valid two-letter country code.' } });
        }
        nextValues.citizenshipCountryCode = typeof code === 'string' ? code.trim().toUpperCase() : null;
      }

      // Validate and normalize self-reported information.
      for (const [field, maxLength] of Object.entries(textLimits)) {
        if (!Object.hasOwn(body, field)) continue;

        const value = body[field];

        if (value !== null && typeof value !== 'string') {
          return res.status(400).json({
            error: {
              code: 'INVALID_IDENTITY_FIELD',
              message: `${field} must be text or null.`
            }
          });
        }

        const normalized = typeof value === 'string'
          ? value.trim()
          : null;

        if (normalized && normalized.length > maxLength) {
          return res.status(400).json({
            error: {
              code: 'IDENTITY_FIELD_TOO_LONG',
              message: `${field} cannot exceed ${maxLength} characters.`
            }
          });
        }
        nextValues[field] = normalized || null;
      }

      // A member has exactly one kingdom affiliation. Parental tribes remain
      // ancestry details and never create additional kingdom memberships.
      if (Object.hasOwn(body, 'primaryKingdomName')) {
        const requestedKingdom = body.primaryKingdomName;
        if (requestedKingdom !== null && typeof requestedKingdom !== 'string') {
          return res.status(400).json({
            error: {
              code: 'INVALID_PRIMARY_KINGDOM',
              message: 'Choose one kingdom name or leave it blank.'
            }
          });
        }
        const normalizedKingdom = typeof requestedKingdom === 'string' ? requestedKingdom.trim() : '';
        if (normalizedKingdom.length > 140) {
          return res.status(400).json({
            error: {
              code: 'KINGDOM_NAME_TOO_LONG',
              message: 'Kingdom names cannot exceed 140 characters.'
            }
          });
        }
        nextValues.primaryKingdomName = normalizedKingdom || null;
      }

      // Keep verified registry references separate from self-reported names.
      for (const field of ['fatherTribeId', 'motherTribeId']) {
        if (!Object.hasOwn(body, field)) continue;

        const value = body[field];

        if (
          value !== null &&
          (typeof value !== 'string' || value.trim().length === 0)
        ) {
          return res.status(400).json({
            error: {
              code: 'INVALID_TRIBE_ID',
              message: `${field} must be a tribe ID or null.`
            }
          });
        }

        nextValues[field] = value;
      }

      if (Object.hasOwn(body, 'tribalIdentityVisibility')) {
        if (!visibilityOptions.includes(body.tribalIdentityVisibility)) {
          return res.status(400).json({
            error: {
              code: 'INVALID_IDENTITY_VISIBILITY',
              message: 'Choose PRIVATE, CONNECTIONS, or PUBLIC.'
            }
          });
        }

        nextValues.tribalIdentityVisibility =
          body.tribalIdentityVisibility;
      }

      if (Object.hasOwn(body, 'showInKingdomDirectory')) {
        if (typeof body.showInKingdomDirectory !== 'boolean') {
          return res.status(400).json({
            error: {
              code: 'INVALID_DIRECTORY_SETTING',
              message: 'showInKingdomDirectory must be true or false.'
            }
          });
        }

        nextValues.showInKingdomDirectory =
          body.showInKingdomDirectory;
      }

      // Registry references may only point to verified tribes.
      const tribeIds = [
        nextValues.fatherTribeId,
        nextValues.motherTribeId
      ].filter(Boolean);

      const uniqueTribeIds = [...new Set(tribeIds)];

      if (uniqueTribeIds.length > 0) {
        const verifiedTribes = await prisma.tribe.findMany({
          where: {
            id: { in: uniqueTribeIds },
            status: 'VERIFIED'
          },
          select: { id: true }
        });

        const verifiedIds = new Set(
          verifiedTribes.map((tribe) => tribe.id)
        );

        if (uniqueTribeIds.some((id) => !verifiedIds.has(id))) {
          return res.status(400).json({
            error: {
              code: 'TRIBE_NOT_VERIFIED',
              message: 'Only verified tribes can be selected.'
            }
          });
        }
      }

      await prisma.user.update({
        where: { id: req.auth.user.id },
        data: nextValues
      });

      const updated = await prisma.user.findUnique({
        where: { id: req.auth.user.id },
        include: identityInclude
      });

      return res.json({
        data: {
          tribalIdentity: await formatTribalIdentityWithLeader(updated)
        }
      });
    } catch (error) {
      next(error);
    }
  }
);
