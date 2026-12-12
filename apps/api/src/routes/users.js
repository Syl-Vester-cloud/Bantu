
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

  const verifiedKingdom =
    tribe?.status === 'VERIFIED' &&
    tribe.kingdom?.status === 'VERIFIED'
      ? {
          id: tribe.kingdom.id,
          name: tribe.kingdom.name,
          slug: tribe.kingdom.slug,
          verificationStatus: 'VERIFIED'
        }
      : null;

  return {
    tribe: selfReported.tribeName
      ? {
          name: selfReported.tribeName,
          verificationStatus: 'SELF_REPORTED'
        }
      : verifiedTribe,
    kingdom: selfReported.kingdomName
      ? {
          name: selfReported.kingdomName,
          verificationStatus: 'SELF_REPORTED'
        }
      : verifiedKingdom,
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

  const affiliations = new Map();

  for (const kingdom of [father.kingdom, mother.kingdom]) {
    if (kingdom?.name) {
      const key = kingdom.name.trim().toLocaleLowerCase();

      if (!affiliations.has(key)) {
        affiliations.set(key, kingdom);
      }
    }
  }

  return {
    father,
    mother,
    kingdomAffiliations: [...affiliations.values()],
    primaryKingdomName: user.primaryKingdomName || null,
    tribalIdentityVisibility: user.tribalIdentityVisibility,
    showInKingdomDirectory: user.showInKingdomDirectory
  };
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
      const formatted = formatTribalIdentity(profile);

      tribalIdentity = {
        father: formatted.father,
        mother: formatted.mother,
        kingdomAffiliations: formatted.kingdomAffiliations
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
          tribalIdentity: formatTribalIdentity(user)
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
      // Determine the member's primary kingdom from their parental identities.
      const fatherKingdom = nextValues.fatherKingdomName?.trim() || null;
      const motherKingdom = nextValues.motherKingdomName?.trim() || null;

      const sameKingdom =
        fatherKingdom &&
        motherKingdom &&
        fatherKingdom.toLocaleLowerCase() ===
          motherKingdom.toLocaleLowerCase();

      if (!fatherKingdom && !motherKingdom) {
        nextValues.primaryKingdomName = null;
      } else if (
        !fatherKingdom ||
        !motherKingdom ||
        sameKingdom
      ) {
        nextValues.primaryKingdomName =
          fatherKingdom || motherKingdom;
      } else {
        const requestedPrimary = Object.hasOwn(body, 'primaryKingdomName')
          ? body.primaryKingdomName
          : current.primaryKingdomName;

        if (
          requestedPrimary !== null &&
          typeof requestedPrimary !== 'string'
        ) {
          return res.status(400).json({
            error: {
              code: 'INVALID_PRIMARY_KINGDOM',
              message: 'The primary kingdom must be text or null.'
            }
          });
        }

        const normalizedPrimary =
          typeof requestedPrimary === 'string'
            ? requestedPrimary.trim()
            : '';

        const matchingKingdom = [fatherKingdom, motherKingdom].find(
          (name) =>
            name.toLocaleLowerCase() ===
            normalizedPrimary.toLocaleLowerCase()
        );

        if (!matchingKingdom) {
          return res.status(400).json({
            error: {
              code: 'PRIMARY_KINGDOM_REQUIRED',
              message: 'Choose either your father’s or mother’s kingdom as your primary kingdom.'
            }
          });
        }

        nextValues.primaryKingdomName = matchingKingdom;
      }
        nextValues[field] = normalized || null;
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
          tribalIdentity: formatTribalIdentity(updated)
        }
      });
    } catch (error) {
      next(error);
    }
  }
);
