import express from 'express';
import { randomBytes } from 'node:crypto';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';

export const businessesRouter = express.Router();

function createBusinessSlug(name) {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 125) || 'business';

  return `${base}-${randomBytes(4).toString('hex')}`;
}

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: { code, message }
  });
}

function cleanOptionalString(value) {
  if (typeof value !== 'string') return null;
  return value.trim() || null;
}

function validCoordinate(value, min, max) {
  if (value === null || value === undefined || value === '') return true;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max;
}

async function findOwnedBusiness(businessId, ownerId) {
  return prisma.business.findFirst({
    where: { id: businessId, ownerId },
    select: { id: true, status: true }
  });
}

// Register a business. New businesses are activated immediately.
businessesRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.auth.user.id;
    const name = typeof req.body?.name === 'string'
      ? req.body.name.trim()
      : '';

    const description = typeof req.body?.description === 'string'
      ? req.body.description.trim()
      : '';

    if (!name || name.length > 120) {
      return sendError(res, 400, 'INVALID_BUSINESS_NAME',
        'Business name is required and cannot exceed 120 characters.');
    }

    if (description.length > 2000) {
      return sendError(res, 400, 'DESCRIPTION_TOO_LONG',
        'Business description cannot exceed 2000 characters.');
    }

    const business = await prisma.business.create({
      data: {
        ownerId,
        name,
        description: description || null,
        slug: createBusinessSlug(name),
        status: 'ACTIVE'
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        logoUrl: true,
        coverUrl: true,
        status: true,
        createdAt: true
      }
    });

    return res.status(201).json({
      data: {
        business,
        message: 'Your business is active. You can now add products and manage your store.'
      }
    });
  } catch (error) {
    next(error);
  }
});

// Public business discovery. Only active businesses are discoverable.
businessesRouter.get('/discover', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const take = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 24, 1), 50);
    const businesses = await prisma.business.findMany({
      where: {
        status: 'ACTIVE',
        ...(search ? { name: { contains: search, mode: 'insensitive' } } : {})
      },
      orderBy: [{ createdAt: 'desc' }],
      take,
      select: {
        id: true, name: true, slug: true, description: true,
        logoUrl: true, coverUrl: true, createdAt: true,
        owner: { select: { username: true, displayName: true } },
        _count: { select: { products: { where: { status: 'ACTIVE' } } } }
      }
    });

    return res.json({ data: businesses.map(({ owner, _count, ...business }) => ({
      ...business, ownerUsername: owner?.username || null,
      ownerDisplayName: owner?.displayName || null, productCount: _count.products
    })) });
  } catch (error) {
    next(error);
  }
});

// List the signed-in member's businesses.
businessesRouter.get('/mine', requireAuth, async (req, res, next) => {
  try {
    const businesses = await prisma.business.findMany({
      where: { ownerId: req.auth.user.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        logoUrl: true,
        coverUrl: true,
        status: true,
        createdAt: true
      }
    });

    return res.json({ data: businesses });
  } catch (error) {
    next(error);
  }
});

// Public storefront: exposes only active business details and currently sellable catalogue items.
businessesRouter.get('/store/:slug', async (req, res, next) => {
  try {
    const business = await prisma.business.findFirst({
      where: { slug: req.params.slug, status: 'ACTIVE' },
      select: {
        id: true, name: true, slug: true, description: true,
        logoUrl: true, coverUrl: true,
        products: {
          where: { status: 'ACTIVE' },
          orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true, title: true, shortDescription: true,
            currency: true, images: {
              orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }], take: 1,
              select: { url: true, altText: true }
            },
            variants: {
              where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
              select: {
                id: true, title: true, price: true, manageStock: true, allowBackorder: true,
                inventoryLevels: { where: { location: { isActive: true } }, select: { onHand: true, reserved: true } }
              }
            }
          }
        },
        resellerListings: {
          where: {
            status: 'ACTIVE',
            product: { is: { status: 'ACTIVE', business: { is: { status: 'ACTIVE' } } } },
            variant: { is: { isActive: true } }
          },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true, publicSlug: true, retailPrice: true, currency: true,
            description: true,
            product: {
              select: {
                id: true, title: true, shortDescription: true,
                images: { orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }], take: 1, select: { url: true, altText: true } },
                business: { select: { name: true, slug: true } }
              }
            },
            variant: { select: { id: true, title: true, manageStock: true, allowBackorder: true, inventoryLevels: { where: { location: { isActive: true } }, select: { onHand: true, reserved: true } } } }
          }
        }
      }
    });

    if (!business) return sendError(res, 404, 'STORE_NOT_FOUND', 'This business storefront is unavailable.');

    return res.json({ data: {
      business: {
        id: business.id, name: business.name, slug: business.slug,
        description: business.description, logoUrl: business.logoUrl,
        coverUrl: business.coverUrl
      },
      products: business.products
        .map(product => {
          const variant = product.variants.find(item => {
            const stock = item.inventoryLevels.reduce((sum, level) => sum + Math.max(0, level.onHand - level.reserved), 0);
            return !item.manageStock || item.allowBackorder || stock > 0;
          });
          if (!variant) return null;
          return {
            id: product.id, title: product.title,
            shortDescription: product.shortDescription,
            currency: product.currency, image: product.images[0] || null,
            variant: { id: variant.id, title: variant.title, price: variant.price.toString() },
            kind: 'ORIGINAL'
          };
        })
        .filter(Boolean),
      resellerListings: business.resellerListings
        .filter(listing => {
          const stock = listing.variant.inventoryLevels.reduce((sum, level) => sum + Math.max(0, level.onHand - level.reserved), 0);
          return !listing.variant.manageStock || listing.variant.allowBackorder || stock > 0;
        })
        .map(listing => ({
          id: listing.id, publicSlug: listing.publicSlug,
          retailPrice: listing.retailPrice.toString(), currency: listing.currency,
          description: listing.description, product: listing.product,
          variant: { id: listing.variant.id, title: listing.variant.title }, kind: 'RESELLER'
        }))
    } });
  } catch (error) { next(error); }
});

// Publicly readable pickup options for an active business. Customer checkout cannot use the owner-only business endpoint.
businessesRouter.get('/:businessId/pickup-locations', requireAuth, async (req, res, next) => {
  try {
    const business = await prisma.business.findFirst({
      where: { id: req.params.businessId, status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        locations: {
          where: { pickupEnabled: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true, label: true, addressLine: true, city: true, region: true, countryCode: true, phone: true, openingHours: true }
        }
      }
    });
    if (!business) return sendError(res, 404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    return res.json({ data: business });
  } catch (error) { next(error); }
});

// Retrieve one business and its store locations.
businessesRouter.get('/:businessId', requireAuth, async (req, res, next) => {
  try {
    const business = await prisma.business.findFirst({
      where: {
        id: req.params.businessId,
        ownerId: req.auth.user.id
      },
      include: {
        locations: {
          orderBy: { createdAt: 'asc' }
        }
      }
    });

    if (!business) {
      return sendError(res, 404, 'BUSINESS_NOT_FOUND',
        'Business not found.');
    }

    return res.json({ data: business });
  } catch (error) {
    next(error);
  }
});

// Update store profile details.
businessesRouter.patch('/:businessId', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.auth.user.id;
    const business = await findOwnedBusiness(req.params.businessId, ownerId);

    if (!business) {
      return sendError(res, 404, 'BUSINESS_NOT_FOUND',
        'Business not found.');
    }

    const data = {};
    const body = req.body || {};

    if (Object.hasOwn(body, 'name')) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 120) {
        return sendError(res, 400, 'INVALID_BUSINESS_NAME',
          'Business name is required and cannot exceed 120 characters.');
      }
      data.name = body.name.trim();
    }

    if (Object.hasOwn(body, 'description')) {
      if (body.description !== null && typeof body.description !== 'string') {
        return sendError(res, 400, 'INVALID_DESCRIPTION',
          'Description must be text.');
      }
      if ((body.description || '').length > 2000) {
        return sendError(res, 400, 'DESCRIPTION_TOO_LONG',
          'Description cannot exceed 2000 characters.');
      }
      data.description = cleanOptionalString(body.description);
    }

    for (const field of ['logoUrl', 'coverUrl']) {
      if (Object.hasOwn(body, field)) {
        if (body[field] !== null && typeof body[field] !== 'string') {
          return sendError(res, 400, 'INVALID_IMAGE_URL',
            `${field} must be a URL or null.`);
        }

        const value = cleanOptionalString(body[field]);

        if (value && value.length > 2048) {
          return sendError(res, 400, 'IMAGE_URL_TOO_LONG',
            `${field} is too long.`);
        }

        data[field] = value;
      }
    }

    if (Object.keys(data).length === 0) {
      return sendError(res, 400, 'NO_CHANGES',
        'No valid business profile changes were provided.');
    }

    const updated = await prisma.business.update({
      where: { id: business.id },
      data,
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        logoUrl: true,
        coverUrl: true,
        status: true,
        updatedAt: true
      }
    });

    return res.json({ data: updated });
  } catch (error) {
    next(error);
  }
});

// Add a location to an owned business.
businessesRouter.post('/:businessId/locations', requireAuth, async (req, res, next) => {
  try {
    const business = await findOwnedBusiness(
      req.params.businessId,
      req.auth.user.id
    );

    if (!business) {
      return sendError(res, 404, 'BUSINESS_NOT_FOUND',
        'Business not found.');
    }

    const body = req.body || {};
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const countryCode = typeof body.countryCode === 'string'
      ? body.countryCode.trim().toUpperCase()
      : '';

    if (!label || label.length > 80) {
      return sendError(res, 400, 'INVALID_LOCATION_LABEL',
        'Location name is required and cannot exceed 80 characters.');
    }

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      return sendError(res, 400, 'INVALID_COUNTRY_CODE',
        'Enter a valid two-letter country code, such as ZM or US.');
    }

    if (!validCoordinate(body.latitude, -90, 90) ||
        !validCoordinate(body.longitude, -180, 180)) {
      return sendError(res, 400, 'INVALID_COORDINATES',
        'Enter valid latitude and longitude coordinates.');
    }

    if (body.pickupEnabled !== undefined && typeof body.pickupEnabled !== 'boolean') {
      return sendError(res, 400, 'INVALID_PICKUP_SETTING',
        'Pickup availability must be true or false.');
    }

    if (body.openingHours !== undefined &&
        (body.openingHours === null || typeof body.openingHours !== 'object')) {
      return sendError(res, 400, 'INVALID_OPENING_HOURS',
        'Opening hours must be a JSON object or array.');
    }

    const location = await prisma.businessLocation.create({
      data: {
        businessId: business.id,
        label,
        addressLine: cleanOptionalString(body.addressLine),
        city: cleanOptionalString(body.city),
        region: cleanOptionalString(body.region),
        countryCode,
        latitude: body.latitude === undefined || body.latitude === '' ? null : body.latitude,
        longitude: body.longitude === undefined || body.longitude === '' ? null : body.longitude,
        phone: cleanOptionalString(body.phone),
        pickupEnabled: body.pickupEnabled ?? false,
        ...(body.openingHours !== undefined
          ? { openingHours: body.openingHours }
          : {})
      }
    });

    return res.status(201).json({ data: location });
  } catch (error) {
    next(error);
  }
});

// Update a location belonging to an owned business.
businessesRouter.patch('/:businessId/locations/:locationId', requireAuth, async (req, res, next) => {
  try {
    const business = await findOwnedBusiness(
      req.params.businessId,
      req.auth.user.id
    );

    if (!business) {
      return sendError(res, 404, 'BUSINESS_NOT_FOUND',
        'Business not found.');
    }

    const existing = await prisma.businessLocation.findFirst({
      where: {
        id: req.params.locationId,
        businessId: business.id
      },
      select: { id: true }
    });

    if (!existing) {
      return sendError(res, 404, 'LOCATION_NOT_FOUND',
        'Business location not found.');
    }

    const body = req.body || {};
    const data = {};

    const stringFields = [
      'label',
      'addressLine',
      'city',
      'region',
      'phone'
    ];

    for (const field of stringFields) {
      if (Object.hasOwn(body, field)) {
        if (field === 'label') {
          if (typeof body.label !== 'string' || !body.label.trim() || body.label.trim().length > 80) {
            return sendError(res, 400, 'INVALID_LOCATION_LABEL',
              'Location name is required and cannot exceed 80 characters.');
          }
          data.label = body.label.trim();
        } else if (body[field] !== null && typeof body[field] !== 'string') {
          return sendError(res, 400, 'INVALID_LOCATION_FIELD',
            `${field} must be text or null.`);
        } else {
          data[field] = cleanOptionalString(body[field]);
        }
      }
    }

    if (Object.hasOwn(body, 'countryCode')) {
      const code = typeof body.countryCode === 'string'
        ? body.countryCode.trim().toUpperCase()
        : '';

      if (!/^[A-Z]{2}$/.test(code)) {
        return sendError(res, 400, 'INVALID_COUNTRY_CODE',
          'Enter a valid two-letter country code.');
      }
      data.countryCode = code;
    }

    for (const [field, min, max] of [
      ['latitude', -90, 90],
      ['longitude', -180, 180]
    ]) {
      if (Object.hasOwn(body, field)) {
        if (!validCoordinate(body[field], min, max)) {
          return sendError(res, 400, 'INVALID_COORDINATES',
            `Invalid ${field}.`);
        }
        data[field] = body[field] === '' ? null : body[field];
      }
    }

    if (Object.hasOwn(body, 'pickupEnabled')) {
      if (typeof body.pickupEnabled !== 'boolean') {
        return sendError(res, 400, 'INVALID_PICKUP_SETTING',
          'Pickup availability must be true or false.');
      }
      data.pickupEnabled = body.pickupEnabled;
    }

    if (Object.hasOwn(body, 'openingHours')) {
      if (body.openingHours === null || typeof body.openingHours !== 'object') {
        return sendError(res, 400, 'INVALID_OPENING_HOURS',
          'Opening hours must be a JSON object or array.');
      }
      data.openingHours = body.openingHours;
    }

    if (Object.keys(data).length === 0) {
      return sendError(res, 400, 'NO_CHANGES',
        'No location changes were provided.');
    }

    const updated = await prisma.businessLocation.update({
      where: { id: existing.id },
      data
    });

    return res.json({ data: updated });
  } catch (error) {
    next(error);
  }
});

// List all products belonging to an owned business.
businessesRouter.get('/:businessId/products', requireAuth, async (req, res, next) => {
  try {
    const business = await findOwnedBusiness(
      req.params.businessId,
      req.auth.user.id
    );

    if (!business) {
      return sendError(res, 404, 'BUSINESS_NOT_FOUND',
        'Business not found.');
    }

    const products = await prisma.product.findMany({
      where: { businessId: business.id },
      orderBy: { updatedAt: 'desc' },
      include: {
        images: {
          orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }]
        },
        variants: {
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          include: {
            inventoryLevels: {
              include: {
                location: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    isActive: true
                  }
                }
              }
            }
          }
        },
        _count: {
          select: {
            resellerListings: true,
            orderItems: true
          }
        }
      }
    });

    const data = products.map(product => ({
      ...product,
      images: product.images.map(image => ({
        ...image,
        fileSize: image.fileSize === null ? null : image.fileSize.toString()
      })),
      variants: product.variants.map(variant => {
        const onHand = variant.inventoryLevels.reduce(
          (total, level) => total + level.onHand, 0
        );
        const reserved = variant.inventoryLevels.reduce(
          (total, level) => total + level.reserved, 0
        );

        return {
          ...variant,
          inventory: {
            onHand,
            reserved,
            available: onHand - reserved,
            locations: variant.inventoryLevels
          }
        };
      })
    }));

    return res.json({ data });
  } catch (error) {
    next(error);
  }
});


// Adjust stock for a specific product variant without requiring a full product edit.
businessesRouter.patch('/:businessId/inventory/:variantId', requireAuth, async (req, res, next) => {
  try {
    const { businessId, variantId } = req.params;
    const ownerId = req.auth.user.id;
    const quantity = req.body?.quantity;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';

    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      return sendError(res, 400, 'INVALID_STOCK_QUANTITY', 'Enter a non-negative whole-number stock quantity.');
    }

    const result = await prisma.$transaction(async tx => {
      const business = await tx.business.findFirst({
        where: { id: businessId, ownerId, status: 'ACTIVE' },
        select: { id: true }
      });
      if (!business) {
        const error = new Error('An active business is required to adjust inventory.');
        error.status = 403;
        error.code = 'ACTIVE_BUSINESS_REQUIRED';
        throw error;
      }

      const variant = await tx.productVariant.findFirst({
        where: { id: variantId, product: { is: { businessId } } },
        include: {
          product: { select: { id: true, title: true, status: true } },
          inventoryLevels: {
            include: { location: { select: { id: true, name: true, code: true, isDefault: true, isActive: true } } },
            orderBy: { createdAt: 'asc' }
          }
        }
      });
      if (!variant) {
        const error = new Error('The product variant was not found in this business.');
        error.status = 404;
        error.code = 'INVENTORY_VARIANT_NOT_FOUND';
        throw error;
      }
      if (variant.product.status === 'ARCHIVED') {
        const error = new Error('Archived products cannot have their inventory adjusted.');
        error.status = 409;
        error.code = 'PRODUCT_ARCHIVED';
        throw error;
      }

      const levels = variant.inventoryLevels;
      const onHand = levels.reduce((sum, level) => sum + level.onHand, 0);
      const reserved = levels.reduce((sum, level) => sum + level.reserved, 0);
      if (quantity < reserved) {
        const error = new Error(`Stock cannot be lower than ${reserved} units already reserved for orders.`);
        error.status = 409;
        error.code = 'STOCK_BELOW_RESERVED';
        throw error;
      }

      let difference = quantity - onHand;
      if (difference > 0) {
        let target = levels.find(level => level.location.isDefault && level.location.isActive);
        if (!target) {
          let location = await tx.inventoryLocation.findFirst({
            where: { businessId, isActive: true, isDefault: true }
          });
          if (!location) {
            location = await tx.inventoryLocation.create({
              data: { businessId, name: 'Main Location', code: 'MAIN', isDefault: true, isActive: true }
            });
          }
          target = await tx.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId: location.id } } });
          if (!target) {
            target = await tx.inventoryLevel.create({ data: { variantId, locationId: location.id, onHand: 0, reserved: 0 } });
          }
        }
        const updated = await tx.inventoryLevel.update({ where: { id: target.id }, data: { onHand: { increment: difference } } });
        await tx.inventoryMovement.create({
          data: { variantId, inventoryLevelId: updated.id, type: 'STOCK_ADJUSTMENT', quantity: difference, referenceType: 'BUSINESS_CENTER', referenceId: businessId, note: note || 'Stock increased in Business Center.' }
        });
      } else if (difference < 0) {
        let remaining = Math.abs(difference);
        const ordered = [...levels].sort((a, b) => Number(b.location.isDefault) - Number(a.location.isDefault));
        for (const level of ordered) {
          if (!remaining) break;
          const reducible = Math.max(0, level.onHand - level.reserved);
          const reduction = Math.min(reducible, remaining);
          if (!reduction) continue;
          await tx.inventoryLevel.update({ where: { id: level.id }, data: { onHand: { decrement: reduction } } });
          await tx.inventoryMovement.create({
            data: { variantId, inventoryLevelId: level.id, type: 'STOCK_ADJUSTMENT', quantity: -reduction, referenceType: 'BUSINESS_CENTER', referenceId: businessId, note: note || 'Stock decreased in Business Center.' }
          });
          remaining -= reduction;
        }
        if (remaining) {
          const error = new Error('Stock cannot be reduced because some units are reserved for orders.');
          error.status = 409;
          error.code = 'STOCK_ADJUSTMENT_CONFLICT';
          throw error;
        }
      }

      const refreshed = await tx.productVariant.findUnique({
        where: { id: variantId },
        include: { inventoryLevels: { include: { location: { select: { id: true, name: true, code: true, isDefault: true, isActive: true } } }, orderBy: { createdAt: 'asc' } } }
      });
      const nextOnHand = refreshed.inventoryLevels.reduce((sum, level) => sum + level.onHand, 0);
      const nextReserved = refreshed.inventoryLevels.reduce((sum, level) => sum + level.reserved, 0);
      return { id: refreshed.id, productId: refreshed.productId, title: refreshed.title, sku: refreshed.sku, inventory: { onHand: nextOnHand, reserved: nextReserved, available: nextOnHand - nextReserved, locations: refreshed.inventoryLevels } };
    }, { isolationLevel: 'Serializable' });

    return res.json({ data: result });
  } catch (error) {
    if (error.status && error.code) return sendError(res, error.status, error.code, error.message);
    next(error);
  }
});



// Update an existing product and record stock changes in the inventory ledger.
businessesRouter.patch('/:businessId/products/:productId', requireAuth, async (req, res, next) => {
  console.log("updating a product..")
  try {
    const ownerId = req.auth.user.id;
    const { businessId, productId } = req.params;
    const body = req.body || {};
     console.log(body, "body from fronte",body.quantity)

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const shortDescription = typeof body.shortDescription === 'string'
      ? body.shortDescription.trim()
      : '';
    const description = typeof body.description === 'string'
      ? body.description.trim()
      : '';
    const priceText = typeof body.price === 'string' || typeof body.price === 'number'
      ? String(body.price).trim()
      : '';
    const currency = typeof body.currency === 'string'
      ? body.currency.trim().toUpperCase()
      : '';
    const quantity = body.quantity;
    const allowReselling = body.allowReselling;

const existingImageIds = body.existingImageIds === undefined
  ? null
  : body.existingImageIds;

const mediaAssetIds = body.mediaAssetIds === undefined
  ? []
  : body.mediaAssetIds;

if (
  existingImageIds !== null &&
  (
    !Array.isArray(existingImageIds) ||
    existingImageIds.length > 10 ||
    existingImageIds.some(id => typeof id !== 'string' || !id.trim()) ||
    new Set(existingImageIds).size !== existingImageIds.length
  )
) {
  return sendError(res, 400, 'INVALID_PRODUCT_IMAGES',
    'Choose up to 10 valid, unique existing images.');
}

if (
  !Array.isArray(mediaAssetIds) ||
  mediaAssetIds.length > 10 ||
  mediaAssetIds.some(id => typeof id !== 'string' || !id.trim()) ||
  new Set(mediaAssetIds).size !== mediaAssetIds.length
) {
  return sendError(res, 400, 'INVALID_MEDIA',
    'Choose up to 10 valid, unique new images.');
}

if (
  existingImageIds !== null &&
  existingImageIds.length + mediaAssetIds.length > 10
) {
  return sendError(res, 400, 'TOO_MANY_PRODUCT_IMAGES',
    'A product can have a maximum of 10 images.');
}


    if (!title || title.length > 180) {
      return sendError(res, 400, 'INVALID_PRODUCT_TITLE',
        'Product title is required and cannot exceed 180 characters.');
    }

    if (shortDescription.length > 500) {
      return sendError(res, 400, 'SHORT_DESCRIPTION_TOO_LONG',
        'Short description cannot exceed 500 characters.');
    }

    if (description.length > 20000) {
      return sendError(res, 400, 'DESCRIPTION_TOO_LONG',
        'Product description cannot exceed 20000 characters.');
    }

    if (!/^\d{1,12}(\.\d{1,2})?$/.test(priceText) ||
        !Number.isFinite(Number(priceText)) ||
        Number(priceText) < 0) {
      return sendError(res, 400, 'INVALID_PRODUCT_PRICE',
        'Enter a valid non-negative price with up to two decimal places.');
    }

    if (!/^[A-Z]{3}$/.test(currency)) {
      return sendError(res, 400, 'INVALID_CURRENCY',
        'Currency must be a valid three-letter code.');
    }

    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      return sendError(res, 400, 'INVALID_STOCK_QUANTITY',
        'Stock quantity must be a non-negative whole number.');
    }

    if (typeof allowReselling !== 'boolean') {
      return sendError(res, 400, 'INVALID_RESELLING_SETTING',
        'Reselling permission must be true or false.');
    }

    const updated = await prisma.$transaction(async tx => {
      const business = await tx.business.findFirst({
        where: { id: businessId, ownerId, status: 'ACTIVE' },
        select: { id: true }
      });

      if (!business) {
        const error = new Error('An active business is required to edit products.');
        error.status = 403;
        error.code = 'ACTIVE_BUSINESS_REQUIRED';
        throw error;
      }

      const product = await tx.product.findFirst({
        where: { id: productId, businessId },
        include: {
          variants: {
            where: { isDefault: true },
            take: 1,
            include: {
              inventoryLevels: {
                include: { location: true },
                orderBy: { createdAt: 'asc' }
              },
              resellerListings: {
                where: { status: 'ACTIVE' },
                select: { id: true, retailPrice: true }
              }
            }
          },
          _count: {
            select: { resellerListings: true }
          }
        }
      });

      if (!product) {
        const error = new Error('Product not found.');
        error.status = 404;
        error.code = 'PRODUCT_NOT_FOUND';
        throw error;
      }

      const variant = product.variants[0];

      if (!variant) {
        const error = new Error('This product has no default variant to update.');
        error.status = 409;
        error.code = 'DEFAULT_VARIANT_NOT_FOUND';
        throw error;
      }

      if (variant.resellerListings.some(
        listing => Number(listing.retailPrice) < Number(priceText)
      )) {
        const error = new Error(
          'The new price is higher than an active reseller price. Update or pause those reseller listings first.'
        );
        error.status = 409;
        error.code = 'RESELLER_PRICE_CONFLICT';
        throw error;
      }

      if (currency !== product.currency && product._count.resellerListings > 0) {
        const error = new Error(
          'Currency cannot be changed while reseller listings exist for this product.'
        );
        error.status = 409;
        error.code = 'RESELLER_CURRENCY_CONFLICT';
        throw error;
      }

      if (!allowReselling && product.allowReselling &&
          product._count.resellerListings > 0) {
        const error = new Error(
          'Pause or remove the existing reseller listings before disabling reselling.'
        );
        error.status = 409;
        error.code = 'ACTIVE_RESELLER_LISTINGS_EXIST';
        throw error;
      }

      // Validate and synchronize product images when the image list is supplied.
      if (existingImageIds !== null) {
        const currentImages = await tx.productImage.findMany({
          where: { productId: product.id },
          select: { id: true }
        });

        const currentImageIds = new Set(currentImages.map(image => image.id));

        if (existingImageIds.some(id => !currentImageIds.has(id))) {
          const error = new Error('One or more existing images do not belong to this product.');
          error.status = 400;
          error.code = 'INVALID_PRODUCT_IMAGES';
          throw error;
        }

        let assets = [];

        if (mediaAssetIds.length) {
          assets = await tx.mediaAsset.findMany({
            where: {
              id: { in: mediaAssetIds },
              ownerId,
              mediaType: 'IMAGE',
              status: 'READY'
            },
            include: {
              variants: {
                where: { variantKey: 'display' }
              }
            }
          });

          if (
            assets.length !== mediaAssetIds.length ||
            assets.some(asset => !asset.variants.length)
          ) {
            const error = new Error('One or more uploaded images are unavailable.');
            error.status = 400;
            error.code = 'INVALID_MEDIA';
            throw error;
          }
        }

        // Remove only product-image records, never the underlying media assets.
       if (existingImageIds.length > 0) {
  await tx.productImage.deleteMany({
    where: {
      productId: product.id,
      id: { notIn: existingImageIds }
    }
  });
} else {
  await tx.productImage.deleteMany({
    where: { productId: product.id }
  });
}

        // Reorder retained images and maintain exactly one primary image.
        for (let position = 0; position < existingImageIds.length; position += 1) {
          await tx.productImage.update({
            where: { id: existingImageIds[position] },
            data: {
              position,
              isPrimary: position === 0
            }
          });
        }

        // Append newly uploaded images after retained images.
        for (let index = 0; index < mediaAssetIds.length; index += 1) {
          const asset = assets.find(item => item.id === mediaAssetIds[index]);
          const display = asset.variants[0];
          const position = existingImageIds.length + index;

          await tx.productImage.create({
            data: {
              productId: product.id,
              mediaType: 'IMAGE',
              url: `/api/v1/media/assets/${asset.id}/variants/display`,
              storageKey: display.storageKey,
              mimeType: display.mimeType,
              fileSize: display.sizeBytes,
              width: display.width,
              height: display.height,
              isPrimary: position === 0,
              position
            }
          });
        }

     

      }


      const levels = variant.inventoryLevels;
      const currentOnHand = levels.reduce((sum, level) => sum + level.onHand, 0);
      const currentReserved = levels.reduce((sum, level) => sum + level.reserved, 0);

      if (quantity < currentReserved) {
        const error = new Error(
          `Stock cannot be lower than the ${currentReserved} units already reserved for orders.`
        );
        error.status = 409;
        error.code = 'STOCK_BELOW_RESERVED';
        throw error;
      }

      await tx.product.update({
        where: { id: product.id },
        data: {
          title,
          shortDescription: shortDescription || null,
          description: description || null,
          currency,
          allowReselling
        }
      });

      await tx.productVariant.update({
        where: { id: variant.id },
        data: { price: priceText }
      });

      const difference = quantity - currentOnHand;

      if (difference !== 0) {
        if (difference > 0) {
          let level = levels.find(item => item.location.isDefault) || levels[0];

          if (!level) {
            let location = await tx.inventoryLocation.findFirst({
              where: { businessId, isActive: true, isDefault: true }
            });

            if (!location) {
              location = await tx.inventoryLocation.create({
                data: {
                  businessId,
                  name: 'Main Location',
                  code: 'MAIN',
                  isDefault: true,
                  isActive: true
                }
              });
            }

            level = await tx.inventoryLevel.create({
              data: {
                variantId: variant.id,
                locationId: location.id,
                onHand: 0,
                reserved: 0
              },
              include: { location: true }
            });
          }

          const nextLevel = await tx.inventoryLevel.update({
            where: { id: level.id },
            data: { onHand: { increment: difference } }
          });

          await tx.inventoryMovement.create({
            data: {
              variantId: variant.id,
              inventoryLevelId: nextLevel.id,
              type: 'STOCK_ADJUSTMENT',
              quantity: difference,
              referenceType: 'PRODUCT_EDIT',
              referenceId: product.id,
              note: 'Stock increased from Business Center product edit.'
            }
          });
        } else {
          let remaining = Math.abs(difference);
          const orderedLevels = [...levels].sort(
            (a, b) => Number(b.location.isDefault) - Number(a.location.isDefault)
          );

          for (const level of orderedLevels) {
            if (remaining === 0) break;

            const available = level.onHand - level.reserved;
            const reduction = Math.min(available, remaining);

            if (reduction <= 0) continue;

            await tx.inventoryLevel.update({
              where: { id: level.id },
              data: { onHand: { decrement: reduction } }
            });

            await tx.inventoryMovement.create({
              data: {
                variantId: variant.id,
                inventoryLevelId: level.id,
                type: 'STOCK_ADJUSTMENT',
                quantity: -reduction,
                referenceType: 'PRODUCT_EDIT',
                referenceId: product.id,
                note: 'Stock decreased from Business Center product edit.'
              }
            });

            remaining -= reduction;
          }

          if (remaining > 0) {
            const error = new Error('Unable to reduce stock without affecting reserved inventory.');
            error.status = 409;
            error.code = 'STOCK_ADJUSTMENT_CONFLICT';
            throw error;
          }
        }
      }

      return tx.product.findUnique({
        where: { id: product.id },
        include: {
          images: {
            orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }]
          },
          variants: {
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
            include: {
              inventoryLevels: {
                include: {
                  location: {
                    select: {
                      id: true,
                      name: true,
                      code: true,
                      isActive: true
                    }
                  }
                }
              }
            }
          },
          _count: {
            select: { resellerListings: true, orderItems: true }
          }
        }
      });
    });

    const safeProduct = {
      ...updated,
      images: updated.images.map(image => ({
        ...image,
        fileSize: image.fileSize === null ? null : image.fileSize.toString()
      })),
      variants: updated.variants.map(item => {
        const onHand = item.inventoryLevels.reduce(
          (total, level) => total + level.onHand, 0
        );
        const reserved = item.inventoryLevels.reduce(
          (total, level) => total + level.reserved, 0
        );

        return {
          ...item,
          inventory: {
            onHand,
            reserved,
            available: onHand - reserved,
            locations: item.inventoryLevels
          }
        };
      })
    };

    return res.json({ data: safeProduct });
  } catch (error) {
    if (error.status && error.code) {
      return sendError(res, error.status, error.code, error.message);
    }
    next(error);
  }
});

// Create a product directly from Business Center, without publishing a social post.
businessesRouter.post('/:businessId/products', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.auth.user.id;
    const businessId = req.params.businessId;
    const body = req.body || {};

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const shortDescription = typeof body.shortDescription === 'string'
      ? body.shortDescription.trim()
      : '';
    const description = typeof body.description === 'string'
      ? body.description.trim()
      : '';
    const priceText = typeof body.price === 'string' || typeof body.price === 'number'
      ? String(body.price).trim()
      : '';
    const currency = typeof body.currency === 'string'
      ? body.currency.trim().toUpperCase()
      : 'USD';
    const quantity = body.quantity === undefined ? 1 : body.quantity;
    const allowReselling = body.allowReselling === undefined
      ? false
      : body.allowReselling;
    const mediaAssetIds = body.mediaAssetIds === undefined
      ? []
      : body.mediaAssetIds;

    if (!title || title.length > 180) {
      return sendError(res, 400, 'INVALID_PRODUCT_TITLE',
        'Product title is required and cannot exceed 180 characters.');
    }

    if (shortDescription.length > 500) {
      return sendError(res, 400, 'SHORT_DESCRIPTION_TOO_LONG',
        'Short description cannot exceed 500 characters.');
    }

    if (description.length > 20000) {
      return sendError(res, 400, 'DESCRIPTION_TOO_LONG',
        'Product description cannot exceed 20000 characters.');
    }

    if (!/^\d{1,12}(\.\d{1,2})?$/.test(priceText) ||
        !Number.isFinite(Number(priceText)) ||
        Number(priceText) < 0) {
      return sendError(res, 400, 'INVALID_PRODUCT_PRICE',
        'Enter a valid non-negative price with up to two decimal places.');
    }

    if (!/^[A-Z]{3}$/.test(currency)) {
      return sendError(res, 400, 'INVALID_CURRENCY',
        'Currency must be a valid three-letter code.');
    }

    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      return sendError(res, 400, 'INVALID_STOCK_QUANTITY',
        'Stock quantity must be a non-negative whole number.');
    }

    if (typeof allowReselling !== 'boolean') {
      return sendError(res, 400, 'INVALID_RESELLING_SETTING',
        'Reselling permission must be true or false.');
    }

    if (!Array.isArray(mediaAssetIds) ||
        mediaAssetIds.length > 10 ||
        mediaAssetIds.some(id => typeof id !== 'string' || !id.trim()) ||
        new Set(mediaAssetIds).size !== mediaAssetIds.length) {
      return sendError(res, 400, 'INVALID_MEDIA',
        'Choose up to 10 valid, unique images.');
    }

    const product = await prisma.$transaction(async tx => {
      const business = await tx.business.findFirst({
        where: {
          id: businessId,
          ownerId,
          status: 'ACTIVE'
        },
        select: { id: true }
      });

      if (!business) {
        const error = new Error('An active business is required to create products.');
        error.status = 403;
        error.code = 'ACTIVE_BUSINESS_REQUIRED';
        throw error;
      }

      let assets = [];
      if (mediaAssetIds.length) {
        assets = await tx.mediaAsset.findMany({
          where: {
            id: { in: mediaAssetIds },
            ownerId,
            mediaType: 'IMAGE',
            status: 'READY'
          },
          include: {
            variants: {
              where: { variantKey: 'display' }
            }
          }
        });

        if (assets.length !== mediaAssetIds.length ||
            assets.some(asset => !asset.variants.length)) {
          const error = new Error('One or more uploaded images are unavailable.');
          error.status = 400;
          error.code = 'INVALID_MEDIA';
          throw error;
        }
      }

      const baseSlug = title
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 170) || 'product';

      let slug = baseSlug;
      let uniqueSlugFound = false;

      for (let attempt = 0; attempt < 10; attempt++) {
        const existing = await tx.product.findUnique({
          where: { businessId_slug: { businessId, slug } },
          select: { id: true }
        });

        if (!existing) {
          uniqueSlugFound = true;
          break;
        }

        slug = `${baseSlug}-${randomBytes(4).toString('hex')}`;
      }

      if (!uniqueSlugFound) {
        const error = new Error('Unable to generate a unique product URL. Please try again.');
        error.status = 409;
        error.code = 'PRODUCT_SLUG_CONFLICT';
        throw error;
      }

      const now = new Date();

      const createdProduct = await tx.product.create({
        data: {
          businessId,
          title,
          shortDescription: shortDescription || null,
          description: description || null,
          slug,
          type: 'SIMPLE',
          kind: 'PHYSICAL',
          currency,
          status: 'ACTIVE',
          allowReselling,
          requiresShipping: true,
          publishedAt: now
        }
      });

      const variant = await tx.productVariant.create({
        data: {
          productId: createdProduct.id,
          title: 'Default',
          optionSignature: '{}',
          price: priceText,
          isDefault: true,
          isActive: true,
          manageStock: true,
          allowBackorder: false
        }
      });

      const existingLocation = await tx.inventoryLocation.findFirst({
        where: {
          businessId,
          isActive: true,
          isDefault: true
        }
      }) || await tx.inventoryLocation.findFirst({
        where: { businessId, code: 'MAIN' }
      });

      let inventoryLocation;

      if (existingLocation) {
        inventoryLocation = await tx.inventoryLocation.update({
          where: { id: existingLocation.id },
          data: { isActive: true, isDefault: true }
        });
      } else {
        inventoryLocation = await tx.inventoryLocation.create({
          data: {
            businessId,
            name: 'Main Location',
            code: 'MAIN',
            isDefault: true,
            isActive: true
          }
        });
      }

      const inventoryLevel = await tx.inventoryLevel.create({
        data: {
          variantId: variant.id,
          locationId: inventoryLocation.id,
          onHand: quantity,
          reserved: 0
        }
      });

      await tx.inventoryMovement.create({
        data: {
          variantId: variant.id,
          inventoryLevelId: inventoryLevel.id,
          type: 'OPENING_STOCK',
          quantity,
          referenceType: 'PRODUCT_CREATION',
          referenceId: createdProduct.id,
          note: 'Opening stock created with Business Center product.'
        }
      });

      for (let position = 0; position < mediaAssetIds.length; position++) {
        const asset = assets.find(item => item.id === mediaAssetIds[position]);
        const display = asset.variants[0];

        await tx.productImage.create({
          data: {
            productId: createdProduct.id,
            mediaType: 'IMAGE',
            url: `/api/v1/media/assets/${asset.id}/variants/display`,
            storageKey: display.storageKey,
            mimeType: display.mimeType,
            fileSize: display.sizeBytes,
            width: display.width,
            height: display.height,
            isPrimary: position === 0,
            position
          }
        });
      
      }

      // Automatically publish this product to the public social feed.
      await tx.post.create({
        data: {
          authorId: ownerId,
          type: 'POST',
          status: 'PUBLISHED',
          productId: createdProduct.id,
          audience: 'PUBLIC'
        }
      });

      return tx.product.findUnique({
        where: { id: createdProduct.id },
        include: {
          images: {
            orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }]
          },
          variants: {
            include: {
              inventoryLevels: true
            }
          }
        }
      });
    });

    const safeProduct = {
      ...product,
      images: product.images.map(image => ({
        ...image,
        fileSize: image.fileSize === null ? null : image.fileSize.toString()
      }))
    };

    return res.status(201).json({ data: safeProduct });
  } catch (error) {
    if (error.status && error.code) {
      return sendError(res, error.status, error.code, error.message);
    }
    next(error);
  }
});
