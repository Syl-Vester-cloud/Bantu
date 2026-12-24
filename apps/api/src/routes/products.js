import express from 'express';
import { randomBytes } from 'node:crypto';

import { prisma } from '../config/database.js';
import { optionalAuth, requireAuth } from '../middleware/require-auth.js';

export const productsRouter = express.Router();

function getVariantAvailability(variant) {
  const availableStock = (variant.inventoryLevels || []).reduce(
    (total, level) =>
      total + Math.max(0, level.onHand - level.reserved),
    0
  );

  return {
    available:
      !variant.manageStock ||
      variant.allowBackorder ||
      availableStock > 0
  };
}



// Reseller's own listings for Business Center.
productsRouter.get('/reseller-listings/mine', requireAuth, async (req, res, next) => {
  try {
    const listings = await prisma.resellerListing.findMany({
      where: { resellerId: req.auth.user.id },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true, productId: true, variantId: true, retailPrice: true,
        currency: true, description: true, publicSlug: true, status: true,
        businessId: true, updatedAt: true,
        business: { select: { id: true, name: true, status: true, slug: true, logoUrl: true } },
        product: { select: { id: true, title: true, status: true, images: { orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }], take: 1, select: { url: true, altText: true } }, business: { select: { name: true, status: true } } } },
        variant: { select: { id: true, title: true, price: true, isActive: true } },
        statusPosts: { where: { type: 'POST', status: 'PUBLISHED' }, select: { id: true }, take: 1 }
      }
    });
    return res.json({ data: listings.map(item => ({
      ...item,
      retailPrice: item.retailPrice.toString(),
      variant: { ...item.variant, price: item.variant.price.toString() },
      isSharedToFeed: item.statusPosts.length > 0,
      feedPostId: item.statusPosts[0]?.id || null,
      statusPosts: undefined
    })) });
  } catch (error) { next(error); }
});

productsRouter.patch('/reseller-listings/:listingId', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { retailPrice, description } = req.body || {};
    if (retailPrice === undefined || !/^\d{1,12}(?:\.\d{1,2})?$/.test(String(retailPrice)) || !Number.isFinite(Number(retailPrice)) || Number(retailPrice) <= 0 || (description !== undefined && description !== null && (typeof description !== 'string' || description.trim().length > 5000))) {
      return res.status(400).json({ error: { code: 'INVALID_RESELLER_LISTING', message: 'Enter a valid price and a description of no more than 5,000 characters.' } });
    }
    const listing = await prisma.resellerListing.findFirst({
      where: { id: req.params.listingId, resellerId: userId },
      include: { variant: { select: { price: true } }, business: { select: { status: true } } }
    });
    if (!listing || !listing.business || listing.business.status !== 'ACTIVE') return res.status(404).json({ error: { code: 'LISTING_NOT_FOUND', message: 'This listing or its active business could not be found.' } });
    const minor = value => { const [whole, fraction = ''] = String(value).split('.'); return BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2)); };
    if (minor(retailPrice) < minor(listing.variant.price.toString())) return res.status(400).json({ error: { code: 'RESELL_PRICE_TOO_LOW', message: `Your selling price cannot be lower than the original price (${listing.variant.price.toString()}).` } });
    const updated = await prisma.resellerListing.update({
      where: { id: listing.id },
      data: { retailPrice: String(retailPrice), ...(description !== undefined ? { description: description?.trim() || null } : {}) },
      select: { id: true, retailPrice: true, description: true, currency: true, publicSlug: true, updatedAt: true }
    });
    return res.json({ data: { listing: { ...updated, retailPrice: updated.retailPrice.toString() } } });
  } catch (error) { next(error); }
});

// Create or update the signed-in member's reseller listing for a product variant.
// POST /api/v1/products/:productId/resell
productsRouter.post('/:productId/resell', requireAuth, async (req, res, next) => {
  try {
    const resellerId = req.auth.user.id;
    const { variantId, businessId, retailPrice, description = null } = req.body || {};

    if (
      typeof variantId !== 'string' || !variantId.trim() ||
      typeof businessId !== 'string' || !businessId.trim() ||
      retailPrice === undefined || retailPrice === null ||
      !/^\d{1,12}(?:\.\d{1,2})?$/.test(String(retailPrice)) ||
      !Number.isFinite(Number(retailPrice)) || Number(retailPrice) <= 0 ||
      (description !== null && typeof description !== 'string') ||
      (typeof description === 'string' && description.trim().length > 5000)
    ) {
      return res.status(400).json({ error: { code: 'INVALID_RESELLER_LISTING', message: 'Choose a business, product option, valid selling price, and a description of no more than 5,000 characters.' } });
    }

    const [product, business] = await Promise.all([
      prisma.product.findFirst({
        where: {
          id: req.params.productId,
          status: 'ACTIVE',
          allowReselling: true,
          business: { is: { status: 'ACTIVE' } }
        },
        select: {
          id: true,
          currency: true,
          businessId: true,
          business: { select: { ownerId: true } },
          variants: {
            where: { id: variantId, isActive: true },
            select: { id: true, price: true }
          }
        }
      }),
      prisma.business.findFirst({
        where: { id: businessId, ownerId: resellerId, status: 'ACTIVE' },
        select: { id: true, name: true, slug: true, logoUrl: true }
      })
    ]);

    if (!product) {
      return res.status(404).json({ error: { code: 'PRODUCT_NOT_RESELLABLE', message: 'This product is unavailable or the original seller has not enabled reselling.' } });
    }
    if (product.business.ownerId === resellerId) {
      return res.status(400).json({ error: { code: 'CANNOT_RESELL_OWN_PRODUCT', message: 'You cannot resell a product owned by one of your businesses.' } });
    }
    if (!business) {
      return res.status(403).json({ error: { code: 'ACTIVE_BUSINESS_REQUIRED', message: 'Choose one of your active businesses to sell this product.' } });
    }
    if (!product.variants.length) {
      return res.status(400).json({ error: { code: 'INVALID_PRODUCT_VARIANT', message: 'Choose an active option belonging to this product.' } });
    }

    const variant = product.variants[0];
    const price = String(retailPrice);
    const toMinorUnits = (value) => {
      const [whole, fraction = ''] = String(value).split('.');
      return BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
    };
    if (toMinorUnits(retailPrice) < toMinorUnits(variant.price.toString())) {
      return res.status(400).json({ error: { code: 'RESELL_PRICE_TOO_LOW', message: `Your selling price cannot be lower than the original price (${variant.price.toString()}).` } });
    }

    const publicSlug = `resale-${randomBytes(12).toString('hex')}`;
    const listing = await prisma.resellerListing.upsert({
      where: { variantId_resellerId: { variantId: variant.id, resellerId } },
      create: {
        productId: product.id,
        variantId: variant.id,
        resellerId,
        businessId: business.id,
        retailPrice: price,
        currency: product.currency,
        description: typeof description === 'string' ? description.trim() || null : null,
        publicSlug
      },
      update: {
        businessId: business.id,
        retailPrice: price,
        currency: product.currency,
        description: typeof description === 'string' ? description.trim() || null : null,
        status: 'ACTIVE'
      },
      select: {
        id: true,
        productId: true,
        variantId: true,
        retailPrice: true,
        currency: true,
        description: true,
        publicSlug: true,
        status: true,
        business: { select: { id: true, name: true, slug: true, logoUrl: true } }
      }
    });

    return res.status(201).json({ data: { listing: { ...listing, retailPrice: listing.retailPrice.toString() }, message: 'Your reseller listing has been saved in Business Center. Share it to your feed when you are ready.' } });
  } catch (error) {
    next(error);
  }
});

productsRouter.get('/:productId', optionalAuth, async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({
      where: {
        id: req.params.productId,
        status: 'ACTIVE',
        business: {
          is: {
            status: 'ACTIVE'
          }
        }
      },
      select: {
        id: true,
        title: true,
        shortDescription: true,
        slug: true,
        description: true,
        type: true,
        kind: true,
        currency: true,
        allowReselling: true,
        requiresShipping: true,
        requiresDownload: true,

        business: {
          select: {
            id: true,
            ownerId: true,
            name: true,
            slug: true,
            logoUrl: true
          }
        },

        images: {
          orderBy: [
            { isPrimary: 'desc' },
            { position: 'asc' }
          ],
          select: {
            id: true,
            mediaType: true,
            url: true,
            altText: true,
            width: true,
            height: true,
            position: true,
            isPrimary: true
          }
        },

        options: {
          orderBy: {
            position: 'asc'
          },
          select: {
            id: true,
            name: true,
            displayType: true,
            values: {
              orderBy: {
                position: 'asc'
              },
              select: {
                id: true,
                value: true,
                label: true,
                colorHex: true,
                imageUrl: true
              }
            }
          }
        },

        variants: {
          where: {
            isActive: true
          },
          orderBy: [
            { isDefault: 'desc' },
            { createdAt: 'asc' }
          ],
          select: {
            id: true,
            title: true,
            price: true,
            compareAtPrice: true,
            isDefault: true,
            manageStock: true,
            allowBackorder: true,

            inventoryLevels: {
              where: {
                location: {
                  isActive: true
                }
              },
              select: {
                onHand: true,
                reserved: true
              }
            },

            optionValues: {
              select: {
                optionValue: {
                  select: {
                    id: true,
                    value: true,
                    label: true,
                    option: {
                      select: {
                        id: true,
                        name: true
                      }
                    }
                  }
                }
              }
            },

            images: {
              orderBy: {
                position: 'asc'
              },
              select: {
                image: {
                  select: {
                    id: true,
                    mediaType: true,
                    url: true,
                    altText: true
                  }
                }
              }
            }
          }
        }
      }
    });

    if (!product) {
      return res.status(404).json({
        error: {
          code: 'PRODUCT_NOT_FOUND',
          message: 'This product is unavailable.'
        }
      });
    }

    let resellerListing = null;
    const resellerListingId = typeof req.query.resellerListingId === 'string'
      ? req.query.resellerListingId.trim() : '';
    if (resellerListingId) {
      const listing = await prisma.resellerListing.findFirst({
        where: {
          id: resellerListingId,
          productId: product.id,
          status: 'ACTIVE',
          business: { is: { status: 'ACTIVE' } },
          product: { is: { status: 'ACTIVE', business: { is: { status: 'ACTIVE' } } } },
          variant: { is: { isActive: true } }
        },
        select: {
          id: true, retailPrice: true, currency: true, description: true,
          business: { select: { id: true, name: true, slug: true, logoUrl: true } },
          variantId: true
        }
      });
      if (!listing) {
        return res.status(404).json({ error: { code: 'RESELLER_LISTING_NOT_FOUND', message: 'This reseller listing is unavailable.' } });
      }
      resellerListing = {
        ...listing,
        retailPrice: listing.retailPrice.toString()
      };
    }

    const data = {
      id: product.id,
      title: product.title,
      shortDescription: resellerListing ? null : product.shortDescription,
      slug: product.slug,
      description: resellerListing ? null : product.description,
      type: product.type,
      kind: product.kind,
      currency: product.currency,
      allowReselling: resellerListing ? false : product.allowReselling,
      requiresShipping: product.requiresShipping,
      requiresDownload: product.requiresDownload,

      business: resellerListing ? null : product.business,
      resellerListing,

      images: product.images,

      options: product.options,

      variants: product.variants
        .filter((variant) => !resellerListing || variant.id === resellerListing.variantId)
        .map((variant) => ({
        id: variant.id,
        title: variant.title,
        price: resellerListing ? resellerListing.retailPrice : variant.price.toString(),
        compareAtPrice: !resellerListing && variant.compareAtPrice
          ? variant.compareAtPrice.toString()
          : null,
        isDefault: variant.isDefault,

        ...getVariantAvailability(variant),

        optionValues: variant.optionValues.map(({ optionValue }) => ({
          id: optionValue.id,
          value: optionValue.value,
          label: optionValue.label,
          option: optionValue.option
        })),

        images: variant.images.map(({ image }) => image)
      }))
    };

    return res.json({ data });
  } catch (error) {
    next(error);
  }
});
