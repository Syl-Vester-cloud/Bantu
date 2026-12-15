import express from 'express';

import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';

export const cartRouter = express.Router();

cartRouter.use(requireAuth);

const MAX_QUANTITY = 99;

function errorResponse(res, status, code, message) {
  return res.status(status).json({
    error: { code, message }
  });
}

function getAvailableStock(variant) {
  return (variant.inventoryLevels || []).reduce(
    (total, level) =>
      total + Math.max(0, level.onHand - level.reserved),
    0
  );
}

function getCartItemStatus(item) {
  const product = item.product;
  const variant = item.variant;
  const listing = item.resellerListing;

  const productActive =
    product.status === 'ACTIVE' &&
    product.business.status === 'ACTIVE';

  const variantActive =
    variant.isActive &&
    variant.productId === product.id;

  let listingValid = true;

  if (listing) {
    listingValid =
      listing.status === 'ACTIVE' &&
      (!listing.businessId || listing.business?.status === 'ACTIVE') &&
      listing.productId === product.id &&
      listing.variantId === variant.id &&
      product.allowReselling &&
      listing.currency === product.currency;
  }

  const availableStock = getAvailableStock(variant);

  const stockAvailable =
    !variant.manageStock ||
    variant.allowBackorder ||
    availableStock >= item.quantity;

  const available =
    productActive &&
    variantActive &&
    listingValid &&
    stockAvailable;

  return {
    available,
    availableStock,
    availableQuantity:
      variant.manageStock && !variant.allowBackorder
        ? availableStock
        : null,
    unavailableReason: !productActive
      ? 'PRODUCT_UNAVAILABLE'
      : !variantActive
        ? 'VARIANT_UNAVAILABLE'
        : !listingValid
          ? 'RESELLER_LISTING_UNAVAILABLE'
          : !stockAvailable
            ? 'INSUFFICIENT_STOCK'
            : null
  };
}

const cartItemInclude = {
  product: {
    select: {
      id: true,
      title: true,
      slug: true,
      currency: true,
      status: true,
      kind: true,
      requiresShipping: true,
      allowReselling: true,
      business: {
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          owner: {
            select: {
              id: true,
              username: true,
              displayName: true
            }
          }
        }
      },
      images: {
        orderBy: [
          { isPrimary: 'desc' },
          { position: 'asc' }
        ],
        take: 1,
        select: {
          id: true,
          url: true,
          altText: true
        }
      }
    }
  },
  variant: {
    select: {
      id: true,
      productId: true,
      title: true,
      price: true,
      isActive: true,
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
      }
    }
  },
  resellerListing: {
    select: {
      id: true,
      productId: true,
      variantId: true,
      resellerId: true,
      retailPrice: true,
      currency: true,
      description: true,
      status: true,
      business: { select: { id: true, name: true, slug: true, logoUrl: true, status: true } },
      reseller: {
        select: {
          id: true,
          username: true,
          displayName: true
        }
      }
    }
  }
};

function serializeCartItem(item) {
  const listing = item.resellerListing;
  const status = getCartItemStatus(item);

  const price = listing
    ? listing.retailPrice
    : item.variant.price;

  const currency = listing
    ? listing.currency
    : item.product.currency;

  return {
    id: item.id,
    lineKey: item.lineKey,
    quantity: item.quantity,

    product: {
      id: item.product.id,
      title: item.product.title,
      slug: item.product.slug,
      kind: item.product.kind,
      requiresShipping: item.product.requiresShipping,
      image: item.product.images[0] || null,
      originalSeller: {
        businessId: item.product.business.id,
        businessName: item.product.business.name,
        businessSlug: item.product.business.slug,
        owner: item.product.business.owner
      }
    },

    variant: {
      id: item.variant.id,
      title: item.variant.title
    },

    reseller: listing
      ? {
          listingId: listing.id,
          user: listing.reseller,
          description: listing.description,
          business: listing.business || null
        }
      : null,

    pricing: {
      unitPrice: price.toString(),
      lineTotal: (price.mul(item.quantity)).toString(),
      currency,
      priceType: listing ? 'RESELLER' : 'ORIGINAL_SELLER'
    },

    availability: status
  };
}

async function getCart(userId) {
  const cart = await prisma.cart.findUnique({
    where: { userId },
    include: {
      items: {
        orderBy: { createdAt: 'asc' },
        include: cartItemInclude
      }
    }
  });

  if (!cart) {
    return {
      id: null,
      items: [],
      itemCount: 0
    };
  }

  const items = cart.items.map(serializeCartItem);

  return {
    id: cart.id,
    updatedAt: cart.updatedAt,
    items,
    itemCount: items.reduce(
      (total, item) => total + item.quantity,
      0
    )
  };
}

async function validateProductSelection({
  productId,
  variantId,
  resellerListingId,
  quantity
}) {
  const product = await prisma.product.findFirst({
    where: {
      id: productId,
      status: 'ACTIVE',
      business: {
        is: { status: 'ACTIVE' }
      }
    },
    select: {
      id: true,
      currency: true,
      allowReselling: true,
      variants: {
        where: {
          id: variantId,
          isActive: true
        },
        select: {
          id: true,
          productId: true,
          price: true,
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
          }
        }
      }
    }
  });

  if (!product || !product.variants.length) {
    return {
      error: {
        status: 404,
        code: 'PRODUCT_UNAVAILABLE',
        message: 'This product or variant is unavailable.'
      }
    };
  }

  const variant = product.variants[0];

  let listing = null;

  if (resellerListingId) {
    listing = await prisma.resellerListing.findUnique({
      where: { id: resellerListingId },
      select: {
        id: true,
        productId: true,
        variantId: true,
        resellerId: true,
        retailPrice: true,
        currency: true,
        status: true
      }
    });

    if (
      !listing ||
      listing.status !== 'ACTIVE' ||
      listing.productId !== product.id ||
      listing.variantId !== variant.id ||
      !product.allowReselling
    ) {
      return {
        error: {
          status: 409,
          code: 'RESELLER_LISTING_UNAVAILABLE',
          message: 'This reseller listing is no longer available.'
        }
      };
    }

    if (
      listing.currency !== product.currency ||
      listing.retailPrice.lt(variant.price)
    ) {
      return {
        error: {
          status: 409,
          code: 'INVALID_RESELLER_PRICE',
          message: 'This reseller listing has an invalid price or currency.'
        }
      };
    }
  }

  const availableStock = getAvailableStock(variant);

  if (
    variant.manageStock &&
    !variant.allowBackorder &&
    availableStock < quantity
  ) {
    return {
      error: {
        status: 409,
        code: 'INSUFFICIENT_STOCK',
        message: 'There is not enough stock available for this quantity.'
      }
    };
  }

  return {
    product,
    variant,
    listing,
    availableStock
  };
}

// GET /api/v1/cart
cartRouter.get('/', async (req, res, next) => {
  try {
    const data = await getCart(req.auth.user.id);
    return res.json({ data });
  } catch (error) {
    next(error);
  }
});

// POST /api/v1/cart/items
cartRouter.post('/items', async (req, res, next) => {
  try {
    const {
      productId,
      variantId,
      resellerListingId = null,
      quantity = 1
    } = req.body || {};

    if (
      typeof productId !== 'string' ||
      !productId.trim() ||
      typeof variantId !== 'string' ||
      !variantId.trim() ||
      (
        resellerListingId !== null &&
        (
          typeof resellerListingId !== 'string' ||
          !resellerListingId.trim()
        )
      ) ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY
    ) {
      return errorResponse(
        res,
        400,
        'INVALID_CART_ITEM',
        'Provide a valid product, variant, optional reseller listing and quantity.'
      );
    }

    const lineKey = resellerListingId
      ? `reseller:${resellerListingId}`
      : `direct:${variantId}`;

    const result = await prisma.$transaction(async (tx) => {
      const cart = await tx.cart.upsert({
        where: {
          userId: req.auth.user.id
        },
        create: {
          userId: req.auth.user.id
        },
        update: {}
      });

      const existing = await tx.cartItem.findUnique({
        where: {
          cartId_lineKey: {
            cartId: cart.id,
            lineKey
          }
        },
        select: {
          id: true,
          productId: true,
          variantId: true,
          resellerListingId: true,
          quantity: true
        }
      });

      if (
        existing &&
        (
          existing.productId !== productId ||
          existing.variantId !== variantId ||
          existing.resellerListingId !== resellerListingId
        )
      ) {
        throw Object.assign(
          new Error('Cart line identity conflict.'),
          { cartConflict: true }
        );
      }

      const nextQuantity = (existing?.quantity || 0) + quantity;

      if (nextQuantity > MAX_QUANTITY) {
        throw Object.assign(
          new Error('The maximum quantity per cart item is 99.'),
          { cartQuantityError: true }
        );
      }

      const selection = await validateProductSelection({
        productId,
        variantId,
        resellerListingId,
        quantity: nextQuantity
      });

      if (selection.error) {
        throw Object.assign(
          new Error(selection.error.message),
          { cartValidationError: selection.error }
        );
      }

      await tx.cartItem.upsert({
        where: {
          cartId_lineKey: {
            cartId: cart.id,
            lineKey
          }
        },
        create: {
          cartId: cart.id,
          productId,
          variantId,
          resellerListingId,
          lineKey,
          quantity
        },
        update: {
          quantity: {
            increment: quantity
          }
        }
      });

      await tx.cart.update({
        where: { id: cart.id },
        data: { updatedAt: new Date() }
      });

      return cart.id;
    });

    const data = await getCart(req.auth.user.id);

    return res.status(200).json({
      data,
      message: 'Item added to cart.'
    });
  } catch (error) {
    if (error.cartValidationError) {
      const issue = error.cartValidationError;
      return errorResponse(
        res,
        issue.status,
        issue.code,
        issue.message
      );
    }

    if (error.cartQuantityError) {
      return errorResponse(
        res,
        400,
        'QUANTITY_LIMIT_EXCEEDED',
        error.message
      );
    }

    if (error.cartConflict) {
      return errorResponse(
        res,
        409,
        'CART_LINE_CONFLICT',
        error.message
      );
    }

    next(error);
  }
});

// PATCH /api/v1/cart/items/:itemId
cartRouter.patch('/items/:itemId', async (req, res, next) => {
  try {
    const { quantity } = req.body || {};

    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY
    ) {
      return errorResponse(
        res,
        400,
        'INVALID_QUANTITY',
        'Quantity must be a whole number between 1 and 99.'
      );
    }

    const item = await prisma.cartItem.findFirst({
      where: {
        id: req.params.itemId,
        cart: {
          userId: req.auth.user.id
        }
      },
      select: {
        id: true,
        productId: true,
        variantId: true,
        resellerListingId: true
      }
    });

    if (!item) {
      return errorResponse(
        res,
        404,
        'CART_ITEM_NOT_FOUND',
        'This cart item was not found.'
      );
    }

    const selection = await validateProductSelection({
      productId: item.productId,
      variantId: item.variantId,
      resellerListingId: item.resellerListingId,
      quantity
    });

    if (selection.error) {
      return errorResponse(
        res,
        selection.error.status,
        selection.error.code,
        selection.error.message
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.cartItem.update({
        where: { id: item.id },
        data: { quantity }
      });

      await tx.cart.updateMany({
        where: {
          userId: req.auth.user.id
        },
        data: {
          updatedAt: new Date()
        }
      });
    });

    return res.json({
      data: await getCart(req.auth.user.id),
      message: 'Cart quantity updated.'
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/v1/cart/items/:itemId
cartRouter.delete('/items/:itemId', async (req, res, next) => {
  try {
    const result = await prisma.cartItem.deleteMany({
      where: {
        id: req.params.itemId,
        cart: {
          userId: req.auth.user.id
        }
      }
    });

    if (!result.count) {
      return errorResponse(
        res,
        404,
        'CART_ITEM_NOT_FOUND',
        'This cart item was not found.'
      );
    }

    await prisma.cart.updateMany({
      where: {
        userId: req.auth.user.id
      },
      data: {
        updatedAt: new Date()
      }
    });

    return res.json({
      data: await getCart(req.auth.user.id),
      message: 'Item removed from cart.'
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/v1/cart
cartRouter.delete('/', async (req, res, next) => {
  try {
    const cart = await prisma.cart.findUnique({
      where: {
        userId: req.auth.user.id
      },
      select: { id: true }
    });

    if (cart) {
      await prisma.cartItem.deleteMany({
        where: { cartId: cart.id }
      });

      await prisma.cart.update({
        where: { id: cart.id },
        data: { updatedAt: new Date() }
      });
    }

    return res.json({
      data: await getCart(req.auth.user.id),
      message: 'Cart cleared.'
    });
  } catch (error) {
    next(error);
  }
});
