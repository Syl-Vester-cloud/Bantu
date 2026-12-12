import express from 'express';

import { prisma } from '../config/database.js';
import { optionalAuth } from '../middleware/require-auth.js';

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

    const data = {
      id: product.id,
      title: product.title,
      shortDescription: product.shortDescription,
      slug: product.slug,
      description: product.description,
      type: product.type,
      kind: product.kind,
      currency: product.currency,
      allowReselling: product.allowReselling,
      requiresShipping: product.requiresShipping,
      requiresDownload: product.requiresDownload,

      business: product.business,

      images: product.images,

      options: product.options,

      variants: product.variants.map((variant) => ({
        id: variant.id,
        title: variant.title,
        price: variant.price.toString(),
        compareAtPrice: variant.compareAtPrice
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
