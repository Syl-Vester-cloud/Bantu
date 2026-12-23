import express from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from '../config/database.js';
import { createNotification } from '../services/notifications.js';
import { emitToUser } from '../services/realtime.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/require-auth.js';

export const commerceRouter = express.Router();
export const lencoWebhookRouter = express.Router();

const PLATFORM_COMMISSION_BPS = 1000n; // 10.00%, recorded in architecture-decisions.md
const RESERVATION_MINUTES = 20;
const MAX_QUANTITY = 99;

function fail(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function sendError(res, error) {
  return res.status(error.status || 500).json({
    error: {
      code: error.code || 'INTERNAL_ERROR',
      message: error.status ? error.message : 'An unexpected error occurred.'
    }
  });
}

function toCents(value) {
  const text = String(value ?? '0');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw fail(400, 'INVALID_AMOUNT', 'A valid monetary amount is required.');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
}

function fromCents(value) {
  const cents = BigInt(value);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function makeOrderNumber() {
  return `BB-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function lencoReference(orderNumber) {
  return `BB-${orderNumber.replace(/[^A-Za-z0-9]/g, '').slice(-24)}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function isPrismaUnique(error) {
  return error?.code === 'P2002';
}

function lencoCountryConfig(country, operator) {
  const normalizedCountry = String(country || '').toLowerCase();
  const normalizedOperator = String(operator || '').toLowerCase();
  const allowed = {
    zm: ['airtel', 'mtn', 'zamtel'],
    mw: ['airtel', 'tnm']
  };
  if (!allowed[normalizedCountry] || !allowed[normalizedCountry].includes(normalizedOperator)) {
    throw fail(400, 'INVALID_MOBILE_MONEY_PROVIDER', 'Choose a supported mobile-money operator for Zambia or Malawi.');
  }
  return {
    country: normalizedCountry,
    operator: normalizedOperator,
    currency: normalizedCountry === 'zm' ? 'ZMW' : 'MWK'
  };
}

async function callLencoCollection({ amount, reference, phone, operator, country }) {
  if (!env.LENCO_API_TOKEN) {
    throw fail(503, 'PAYMENTS_NOT_CONFIGURED', 'Lenco payments are not configured yet. Add LENCO_API_TOKEN to the API environment.');
  }
  let response;
  try {
    response = await fetch(`${env.LENCO_BASE_URL}/collections/mobile-money`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.LENCO_API_TOKEN}`,
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ amount: Number(amount), reference, phone, operator, country, bearer: env.LENCO_FEE_BEARER }),
      signal: AbortSignal.timeout(20000)
    });
  } catch {
    throw fail(502, 'LENCO_UNAVAILABLE', 'Lenco could not be reached. Your order is saved as awaiting payment confirmation; check its payment status before trying again.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.status || !result?.data) {
    const error = fail(502, 'LENCO_COLLECTION_FAILED', result?.message || 'Lenco could not start this payment.');
    error.providerResponse = result;
    throw error;
  }
  return result;
}


async function callLipilaCollection({ amount, phone, operator, email, orderNumber ,reference}) {
  if (!env.LIPILA_API_KEY || !env.LIPILA_WALLET_ID) {
    throw fail(
      503,
      'PAYMENTS_NOT_CONFIGURED',
      'Lipila payments require LIPILA_API_KEY and LIPILA_WALLET_ID.'
    );
  }

  const providers = {
    airtel: 'AIRTEL_OAPI_ZMB',
    mtn: 'MTN_MOMO_ZMB',
    zamtel: 'ZAMTEL_ZMB'
  };

  const provider = providers[String(operator || '').toLowerCase()];

  if (!provider) {
    throw fail(
      400,
      'INVALID_LIPILA_PROVIDER',
      'Choose Airtel, MTN or Zamtel for Lipila payments.'
    );
  }

  let response;

  try {
    response = await fetch(
      `${env.LIPILA_BASE_URL}/api/v1/payments/mobile-money/${encodeURIComponent(env.LIPILA_WALLET_ID)}/`,
      {
        method: 'POST',
        headers: {
          'x-api-key': env.LIPILA_API_KEY,
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          amount: String(amount),
          reference,
          payer: phone,
          provider,
          ...(email ? { payer_email: email } : {}),
          payer_message: `Payment for Bebantu order ${orderNumber}`
        }),
        signal: AbortSignal.timeout(20000)
      }
    );
  } catch {
    throw fail(
      502,
      'LIPILA_UNAVAILABLE',
      'Lipila could not be reached. Check the payment status before attempting another payment.'
    );
  }

  const responseText = await response.text();
  let result = null;

  try {
    result = responseText ? JSON.parse(responseText) : null;
  } catch {
    result = null;
  }

  if (
  !response.ok ||
  !result ||
  result.status !== 'ACCEPTED' ||
  !result.data?.reference
) {
  const error = fail(
    502,
    'LIPILA_COLLECTION_FAILED',
    result?.message ||
      `Lipila rejected the collection request (HTTP ${response.status}).`
  );

  error.providerResponse = result
    ? result
    : {
        httpStatus: response.status,
        responseReceived: Boolean(responseText)
      };

  throw error;
}

return {
  ...result,
  transaction_id: result.data.reference
};
}


async function reserveInventory(tx, variant, orderItemId, quantity, orderId) {
  if (!variant.manageStock) return { reserved: 0, backordered: 0 };
  const levels = await tx.inventoryLevel.findMany({
    where: { variantId: variant.id, location: { isActive: true } },
    include: { location: { select: { isDefault: true } } },
    orderBy: { createdAt: 'asc' }
  });
  levels.sort((a, b) => Number(b.location.isDefault) - Number(a.location.isDefault));
  let remaining = quantity;
  for (const level of levels) {
    if (remaining <= 0) break;
    const available = Math.max(0, level.onHand - level.reserved);
    const reserveQty = Math.min(available, remaining);
    if (reserveQty <= 0) continue;
    const changed = await tx.$executeRaw`
      UPDATE "InventoryLevel"
      SET "reserved" = "reserved" + ${reserveQty}, "updatedAt" = NOW()
      WHERE "id" = ${level.id} AND "onHand" - "reserved" >= ${reserveQty}
    `;
    if (changed !== 1) continue;
    const reservation = await tx.stockReservation.create({
      data: {
        variantId: variant.id,
        inventoryLevelId: level.id,
        orderItemId,
        quantity: reserveQty,
        expiresAt: new Date(Date.now() + RESERVATION_MINUTES * 60_000)
      }
    });
    await tx.inventoryMovement.create({
      data: {
        variantId: variant.id,
        inventoryLevelId: level.id,
        type: 'STOCK_RESERVED',
        quantity: reserveQty,
        referenceType: 'ORDER',
        referenceId: orderId,
        note: `Stock reserved for order ${orderId}.`
      }
    });
    remaining -= reservation.quantity;
  }
  if (remaining > 0 && !variant.allowBackorder) {
    throw fail(409, 'INSUFFICIENT_STOCK', 'Stock changed while checkout was being prepared. Please review your cart and try again.');
  }
  return { reserved: quantity - remaining, backordered: remaining };
}

async function releaseOrderReservations(tx, orderId, status = 'RELEASED') {
  const reservations = await tx.stockReservation.findMany({
    where: { orderItem: { orderId }, status: 'ACTIVE' }
  });
  for (const reservation of reservations) {
    await tx.inventoryLevel.update({
      where: { id: reservation.inventoryLevelId },
      data: { reserved: { decrement: reservation.quantity } }
    });
    await tx.inventoryMovement.create({
      data: {
        variantId: reservation.variantId,
        inventoryLevelId: reservation.inventoryLevelId,
        type: 'STOCK_RELEASED',
        quantity: -reservation.quantity,
        referenceType: 'ORDER',
        referenceId: orderId,
        note: `Stock reservation released for order ${orderId}.`
      }
    });
    await tx.stockReservation.update({
      where: { id: reservation.id },
      data: { status, releasedAt: new Date() }
    });
  }
}

async function notifyPaidOrderSellers(orderId) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
  id: true,
  orderNumber: true,
  buyerId: true,
  sellerOrders: {
    select: {
      sellerId: true,
      business: { select: { name: true } }
    }
  }
}  });
  if (!order) return;
  for (const sellerOrder of order.sellerOrders) {
    const existing = await prisma.notification.findFirst({
      where: { userId: sellerOrder.sellerId, type: 'NEW_ORDER', payload: { path: ['orderId'], equals: order.id } },
      select: { id: true }
    });
    if (!existing) {
      await createNotification({
        userId: sellerOrder.sellerId,
        type: 'NEW_ORDER',
        payload: { title: 'New customer order', body: `Order ${order.orderNumber} was paid for ${sellerOrder.business.name}.`, orderId: order.id, orderNumber: order.orderNumber, url: '/business' }
      });
      emitToUser(sellerOrder.sellerId, 'order:new', { orderId: order.id, orderNumber: order.orderNumber });
    }
    emitToUser(order.buyerId, 'order:updated', {
  orderId: order.id,
  orderNumber: order.orderNumber,
  status: 'PAID',
  paymentStatus: 'SUCCEEDED'
});
  }
}

async function finalizeSuccessfulPayment(tx, payment, providerData) {
  console.log("webook called and paymet sucessfull..")
  const freshPayment = await tx.payment.findUnique({
    where: { id: payment.id },
    include: {
      order: {
        include: {
          items: { include: { resellerListing: true, originalBusiness: true, sellerOrder: true } },
          sellerOrders: true
        }
      }
    }
  });
  if (!freshPayment || freshPayment.status === 'SUCCEEDED') return;
  if (!['CREATED', 'PENDING'].includes(freshPayment.status)) return;
  if (toCents(providerData.amount) !== toCents(freshPayment.amount) || String(providerData.currency).toUpperCase() !== freshPayment.currency) {
    throw fail(409, 'PAYMENT_AMOUNT_MISMATCH', 'The payment amount or currency did not match the order.');
  }

  await tx.payment.update({
    where: { id: freshPayment.id },
    data: { status: 'SUCCEEDED', providerPayload: providerData }
  });
  await tx.order.update({
    where: { id: freshPayment.orderId },
    data: { status: 'PAID' }
  });

  const reservations = await tx.stockReservation.findMany({
    where: { orderItem: { orderId: freshPayment.orderId }, status: 'ACTIVE' }
  });
  for (const reservation of reservations) {
    await tx.inventoryLevel.update({
      where: { id: reservation.inventoryLevelId },
      data: {
        onHand: { decrement: reservation.quantity },
        reserved: { decrement: reservation.quantity }
      }
    });
    await tx.inventoryMovement.create({
      data: {
        variantId: reservation.variantId,
        inventoryLevelId: reservation.inventoryLevelId,
        type: 'STOCK_SOLD',
        quantity: -reservation.quantity,
        referenceType: 'ORDER',
        referenceId: freshPayment.orderId,
        note: `Stock sold for order ${freshPayment.order.orderNumber}.`
      }
    });
    await tx.stockReservation.update({
      where: { id: reservation.id },
      data: { status: 'CONSUMED', consumedAt: new Date() }
    });
  }

  for (const item of freshPayment.order.items) {
    if (item.sourceCartItemId) {
      await tx.cartItem.deleteMany({
        where: {
          id: item.sourceCartItemId,
          cart: { userId: freshPayment.order.buyerId },
          quantity: item.quantity
        }
      });
    }
    const commissionCents = toCents(item.commissionAmount);
    const sellerCents = toCents(item.originalSellerAmount);
    const resellerCents = toCents(item.resellerAmount);
    if (commissionCents > 0n) {
      await tx.ledgerEntry.create({
        data: {
          orderId: freshPayment.orderId,
          sellerOrderId: item.sellerOrderId,
          type: 'PLATFORM_COMMISSION',
          status: 'PENDING',
          amount: fromCents(commissionCents),
          currency: item.currency,
          description: `Bebantu commission for ${item.productTitleSnapshot}.`
        }
      });
    }
    if (sellerCents > 0n) {
      await tx.ledgerEntry.create({
        data: {
          orderId: freshPayment.orderId,
          sellerOrderId: item.sellerOrderId,
          beneficiaryId: item.sellerOrder.sellerId,
          type: 'ORIGINAL_SELLER_EARNING',
          status: 'PENDING',
          amount: fromCents(sellerCents),
          currency: item.currency,
          description: `Original seller earnings for ${item.productTitleSnapshot}.`
        }
      });
    }
    if (resellerCents > 0n && item.resellerListing) {
      await tx.ledgerEntry.create({
        data: {
          orderId: freshPayment.orderId,
          sellerOrderId: item.sellerOrderId,
          beneficiaryId: item.resellerListing.resellerId,
          type: 'RESELLER_EARNING',
          status: 'PENDING',
          amount: fromCents(resellerCents),
          currency: item.currency,
          description: `Reseller earnings for ${item.productTitleSnapshot}.`
        }
      });
    }
  }
}

async function processLencoEvent(event, payload) {
  const data = payload?.data || {};
  const reference = data.reference;
  if (!reference) return { ignored: true };
  const payment = await prisma.payment.findFirst({
    where: { provider: 'LENCO', providerRef: reference }
  });
  if (!payment) return { ignored: true };

  const eventId = `${event}:${data.id || data.lencoReference || reference}`.slice(0, 180);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.paymentWebhookEvent.create({
        data: {
          paymentId: payment.id,
          provider: 'LENCO',
          providerEventId: eventId,
          eventType: String(event || 'unknown').slice(0, 100),
          payload,
          status: 'RECEIVED'
        }
      });

      if (event === 'collection.successful' && data.status === 'successful') {
        await finalizeSuccessfulPayment(tx, payment, data);
      } else if (event === 'collection.failed' && data.status === 'failed') {
        const current = await tx.payment.findUnique({ where: { id: payment.id } });
        if (current && ['CREATED', 'PENDING'].includes(current.status)) {
          await tx.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', providerPayload: payload } });
          await tx.order.update({ where: { id: payment.orderId }, data: { status: 'CANCELLED' } });
          await releaseOrderReservations(tx, payment.orderId);
        }
      } else if (data.status === 'pending' || data.status === 'pay-offline') {
        await tx.payment.updateMany({
          where: { id: payment.id, status: { in: ['CREATED', 'PENDING'] } },
          data: { status: 'PENDING', providerPayload: payload }
        });
        await tx.stockReservation.updateMany({
          where: { orderItem: { orderId: payment.orderId }, status: 'ACTIVE' },
          data: { expiresAt: new Date(Date.now() + RESERVATION_MINUTES * 60_000) }
        });
      }

      await tx.paymentWebhookEvent.update({
        where: { provider_providerEventId: { provider: 'LENCO', providerEventId: eventId } },
        data: { status: 'PROCESSED', processedAt: new Date() }
      });
    }, { isolationLevel: 'Serializable' });
    if (event === 'collection.successful' && data.status === 'successful') await notifyPaidOrderSellers(payment.orderId);
  } catch (error) {
    if (isPrismaUnique(error)) return { duplicate: true };
    throw error;
  }
  return { processed: true };
}

async function processLipilaWebhook(payload, webhookId) {
  const event = String(payload?.event || '').toLowerCase();
  const data = payload?.data;

  const supportedEvents = [
    'deposit.initiated',
    'deposit.accepted',
    'deposit.callback_received',
    'deposit.completed',
    'deposit.failed'
  ];

  if (!supportedEvents.includes(event)) {
    return { ignored: true };
  }

  const reference = data?.reference;
  if (!reference) return { ignored: true };

  const payment = await prisma.payment.findFirst({
    where: {
      provider: 'LIPILA',
      providerRef: String(reference)
    }
  });

  if (!payment) return { ignored: true };

  const eventId = String(webhookId).slice(0, 180);
  if (!eventId) return { ignored: true };

  const providerData = {
    ...data,
    event,
    reference: String(reference),
    amount: String(data.amount),
    currency: String(data.currency || '').toUpperCase()
  };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.paymentWebhookEvent.create({
        data: {
          paymentId: payment.id,
          provider: 'LIPILA',
          providerEventId: eventId,
          eventType: event,
          payload,
          status: 'RECEIVED'
        }
      });

      if (event === 'deposit.completed') {
        await finalizeSuccessfulPayment(tx, payment, providerData);
      } else if (event === 'deposit.failed') {
        const changed = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: { in: ['CREATED', 'PENDING'] }
          },
          data: {
            status: 'FAILED',
            providerPayload: payload
          }
        });

        if (changed.count) {
          await tx.order.updateMany({
            where: {
              id: payment.orderId,
              status: 'PENDING_PAYMENT'
            },
            data: { status: 'CANCELLED' }
          });

          await releaseOrderReservations(tx, payment.orderId);
        }
      } else {
        await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: { in: ['CREATED', 'PENDING'] }
          },
          data: {
            status: 'PENDING',
            providerPayload: payload
          }
        });

        await tx.stockReservation.updateMany({
          where: {
            orderItem: { orderId: payment.orderId },
            status: 'ACTIVE'
          },
          data: {
            expiresAt: new Date(Date.now() + RESERVATION_MINUTES * 60_000)
          }
        });
      }

      await tx.paymentWebhookEvent.update({
        where: {
          provider_providerEventId: {
            provider: 'LIPILA',
            providerEventId: eventId
          }
        },
        data: {
          status: 'PROCESSED',
          processedAt: new Date()
        }
      });
    }, { isolationLevel: 'Serializable' });

    if (event === 'deposit.completed') {
      await notifyPaidOrderSellers(payment.orderId);
    }
  } catch (error) {
    if (isPrismaUnique(error)) return { duplicate: true };
    throw error;
  }

  return { processed: true };
}
commerceRouter.use(requireAuth);

// Create an order, reserve stock, and start a Lenco mobile-money collection.
commerceRouter.post('/checkout', async (req, res) => {
  try {
    const body = req.body || {};
    const idempotencyKey = String(req.get('Idempotency-Key') || body.idempotencyKey || '').trim();
    if (idempotencyKey.length < 12 || idempotencyKey.length > 180 || !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)) {
      throw fail(400, 'INVALID_IDEMPOTENCY_KEY', 'A unique checkout key is required. Please refresh checkout and try again.');
    }

    const existingPayment = await prisma.payment.findUnique({
      where: { idempotencyKey },
      include: { order: true }
    });
    if (existingPayment) {
      return res.json({
        data: {
          orderId: existingPayment.orderId,
          orderNumber: existingPayment.order.orderNumber,
          status: existingPayment.order.status,
          payment: { status: existingPayment.status, provider: existingPayment.provider, reference: existingPayment.providerRef }
        },
        message: 'This checkout has already been submitted.'
      });
    }

    const name = typeof body.customer?.name === 'string' ? body.customer.name.trim() : '';
    const phone = typeof body.payment?.phone === 'string' ? body.payment.phone.trim() : '';
    const email = typeof body.customer?.email === 'string' ? body.customer.email.trim() : '';
    const country = String(body.payment?.country || '').toLowerCase();
    const operator = String(body.payment?.operator || '').toLowerCase();
    const requestedProvider = String(
  body.payment?.provider || env.PAYMENT_MODE
).toLowerCase();

if (!['mock', 'lenco', 'lipila'].includes(requestedProvider)) {
  throw fail(400, 'INVALID_PAYMENT_PROVIDER', 'Choose MOCK, Lenco or Lipila.');
}

if (requestedProvider === 'mock' && env.NODE_ENV === 'production') {
  throw fail(400, 'MOCK_PAYMENTS_DISABLED', 'Simulated payments are not available in production.');
}

const paymentProvider = requestedProvider.toUpperCase();
    const address = body.customer?.shippingAddress && typeof body.customer.shippingAddress === 'object' ? body.customer.shippingAddress : null;
    if (!name || name.length > 120 || !phone || phone.length > 40) {
      throw fail(400, 'INVALID_CUSTOMER_DETAILS', 'Enter the customer name and mobile-money phone number.');
    }
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      throw fail(400, 'INVALID_EMAIL', 'Enter a valid email address.');
    }
const paymentConfig = paymentProvider === 'LENCO'
  ? lencoCountryConfig(country, operator)
  : null;

    const fulfilmentByBusiness = new Map();
    for (const choice of Array.isArray(body.fulfilment) ? body.fulfilment : []) {
      if (choice?.businessId) fulfilmentByBusiness.set(choice.businessId, choice);
    }

    const orderNumber = makeOrderNumber();
    const reference = lencoReference(orderNumber);
    const checkoutResult = await prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({ where: { idempotencyKey }, include: { order: true } });
      if (existing) return { existing, order: existing.order };

      // Read the cart and all prices inside the serializable checkout transaction.
      const cart = await tx.cart.findUnique({
        where: { userId: req.auth.user.id },
        include: {
          items: {
            orderBy: { createdAt: 'asc' },
            include: {
              product: { include: { business: true } },
              variant: { include: { inventoryLevels: { where: { location: { isActive: true } } } } },
              resellerListing: { include: { business: true } }
            }
          }
        }
      });
      if (!cart?.items?.length) throw fail(400, 'CART_EMPTY', 'Your cart is empty.');
      const currencies = new Set(cart.items.map(item => item.resellerListing?.currency || item.product.currency));
      if (currencies.size !== 1) throw fail(409, 'MIXED_CURRENCIES', 'Your cart contains multiple currencies. Complete checkout separately for each currency.');
      const currency = [...currencies][0].toUpperCase();
      if (paymentConfig && currency !== paymentConfig.currency) {
        throw fail(400, 'PAYMENT_CURRENCY_MISMATCH', `This Lenco mobile-money account requires ${paymentConfig.currency} for the selected country. Your cart is in ${currency}.`);
      }

      const grouped = new Map();
      let productSubtotalCents = 0n;
      const preparedItems = [];

      for (const cartItem of cart.items) {
        const product = cartItem.product;
        const variant = cartItem.variant;
        const listing = cartItem.resellerListing;
        if (product.status !== 'ACTIVE' || product.business.status !== 'ACTIVE' || !variant.isActive || variant.productId !== product.id) {
          throw fail(409, 'PRODUCT_UNAVAILABLE', `${product.title} is no longer available.`);
        }
        if (!Number.isInteger(cartItem.quantity) || cartItem.quantity < 1 || cartItem.quantity > MAX_QUANTITY) {
          throw fail(409, 'INVALID_CART_QUANTITY', 'A cart quantity is invalid. Review your cart.');
        }
        if (listing && (listing.status !== 'ACTIVE' || (listing.businessId && listing.business?.status !== 'ACTIVE') || !product.allowReselling || listing.productId !== product.id || listing.variantId !== variant.id || listing.currency !== product.currency || listing.retailPrice.lt(variant.price))) {
          throw fail(409, 'RESELLER_LISTING_UNAVAILABLE', `${product.title} reseller listing is no longer valid.`);
        }
        const unitPrice = listing ? listing.retailPrice : variant.price;
        const unitCents = toCents(unitPrice);
        const lineCents = unitCents * BigInt(cartItem.quantity);
        productSubtotalCents += lineCents;
        const business = product.business;
        if (!grouped.has(business.id)) {
          grouped.set(business.id, { business, choice: fulfilmentByBusiness.get(business.id), items: [], subtotalCents: 0n });
        }
        const group = grouped.get(business.id);
        group.subtotalCents += lineCents;
        preparedItems.push({ cartItem, product, variant, listing, unitCents, lineCents, group });
      }
      if (productSubtotalCents <= 0n) throw fail(400, 'INVALID_ORDER_TOTAL', 'The order total must be greater than zero.');

      for (const group of grouped.values()) {
        const requiresShipping = preparedItems.some(item => item.group === group && item.product.kind === 'PHYSICAL' && item.product.requiresShipping);
        if (requiresShipping) {
          const method = group.choice?.method || 'SELLER_DELIVERY';
          if (!['STORE_PICKUP', 'SELLER_DELIVERY'].includes(method)) throw fail(400, 'INVALID_FULFILMENT_METHOD', `Choose delivery or pickup for ${group.business.name}.`);
          group.fulfilment = method;
          if (method === 'STORE_PICKUP') {
            if (typeof group.choice?.pickupLocationId !== 'string' || !group.choice.pickupLocationId) throw fail(400, 'FULFILMENT_SELECTION_REQUIRED', `Choose a pickup location for ${group.business.name}.`);
            const location = await tx.businessLocation.findFirst({ where: { id: group.choice.pickupLocationId, businessId: group.business.id, pickupEnabled: true } });
            if (!location) throw fail(400, 'INVALID_PICKUP_LOCATION', `The selected pickup location for ${group.business.name} is unavailable.`);
            group.pickupLocation = location;
          }
        }
      }

      const hasDelivery = [...grouped.values()].some(group => group.fulfilment === 'SELLER_DELIVERY');
      if (hasDelivery) {
        const addressLine1 = typeof address?.addressLine1 === 'string' ? address.addressLine1.trim() : '';
        const city = typeof address?.city === 'string' ? address.city.trim() : '';
        const countryCode = typeof address?.countryCode === 'string' ? address.countryCode.trim() : '';
        if (!addressLine1 || addressLine1.length > 180 || !city || city.length > 100 || !/^[A-Za-z]{2,10}$/.test(countryCode)) {
          throw fail(400, 'INVALID_DELIVERY_ADDRESS', 'Enter a valid delivery address, city and country.');
        }
      }

      const order = await tx.order.create({
        data: {
          orderNumber,
          buyerId: req.auth.user.id,
          status: 'PENDING_PAYMENT',
          currency,
          productSubtotal: fromCents(productSubtotalCents),
          shippingTotal: '0.00',
          taxTotal: '0.00',
          discountTotal: '0.00',
          grandTotal: fromCents(productSubtotalCents),
          customerName: name,
          customerPhone: phone,
          customerEmail: email || null,
          customerNote: typeof body.customer?.note === 'string' ? body.customer.note.trim().slice(0, 1000) || null : null,
          shippingAddressLine1: address?.addressLine1?.trim()?.slice(0, 180) || null,
          shippingAddressLine2: address?.addressLine2?.trim()?.slice(0, 180) || null,
          shippingCity: address?.city?.trim()?.slice(0, 100) || null,
          shippingRegion: address?.region?.trim()?.slice(0, 100) || null,
          shippingPostalCode: address?.postalCode?.trim()?.slice(0, 30) || null,
          shippingCountryCode: address?.countryCode?.trim()?.slice(0, 10).toUpperCase() || null,
          checkoutKey: idempotencyKey
        }
      });

      for (const group of grouped.values()) {
        const sellerOrder = await tx.sellerOrder.create({
          data: {
            orderId: order.id,
            businessId: group.business.id,
            sellerId: group.business.ownerId,
            status: 'PENDING',
            fulfilment: group.fulfilment || null,
            currency,
            productSubtotal: fromCents(group.subtotalCents),
            shippingTotal: '0.00',
            taxTotal: '0.00',
            discountTotal: '0.00',
            total: fromCents(group.subtotalCents)
          }
        });
        group.sellerOrder = sellerOrder;
        if (group.fulfilment) {
          await tx.shipment.create({
            data: {
              sellerOrderId: sellerOrder.id,
              fulfilment: group.fulfilment,
              status: 'PENDING',
              pickupLocationId: group.pickupLocation?.id || null,
              shippingAmount: '0.00',
              currency
            }
          });
        }
      }

      for (const prepared of preparedItems) {
        const { cartItem, product, variant, listing, unitCents, lineCents, group } = prepared;
        const commissionCents = (lineCents * PLATFORM_COMMISSION_BPS + 5000n) / 10000n;
        let sellerCents = lineCents - commissionCents;
        let resellerCents = 0n;
        if (listing) {
          const baseCents = toCents(variant.price) * BigInt(cartItem.quantity);
          sellerCents = baseCents < (lineCents - commissionCents) ? baseCents : (lineCents - commissionCents);
          resellerCents = lineCents - commissionCents - sellerCents;
        }
        const orderItem = await tx.orderItem.create({
          data: {
            orderId: order.id,
            sellerOrderId: group.sellerOrder.id,
            productId: product.id,
            variantId: variant.id,
            resellerListingId: listing?.id || null,
            sourceCartItemId: cartItem.id,
            originalBusinessId: product.businessId,
            quantity: cartItem.quantity,
            backorderedQuantity: 0,
            productTitleSnapshot: product.title,
            variantTitleSnapshot: variant.title,
            variantSkuSnapshot: variant.sku,
            baseUnitPriceSnapshot: variant.price,
            baseCurrencySnapshot: product.currency,
            customerUnitPriceSnapshot: fromCents(unitCents),
            customerPriceCurrencySnapshot: currency,
            baseExchangeRateToOrder: '1.0000000000',
            customerExchangeRateToOrder: '1.0000000000',
            customerUnitPrice: fromCents(unitCents),
            customerLineTotal: fromCents(lineCents),
            discountAmount: '0.00',
            taxAmount: '0.00',
            commissionRate: '10.00',
            commissionAmount: fromCents(commissionCents),
            originalSellerAmount: fromCents(sellerCents),
            resellerAmount: fromCents(resellerCents),
            currency
          }
        });
        const stockResult = await reserveInventory(tx, variant, orderItem.id, cartItem.quantity, order.id);
        if (stockResult.backordered > 0) {
          await tx.orderItem.update({ where: { id: orderItem.id }, data: { backorderedQuantity: stockResult.backordered } });
        }
      }

      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          provider: paymentProvider,
          providerRef: reference,
          status: 'CREATED',
          amount: order.grandTotal,
          currency,
          idempotencyKey
        }
      });
      return { order, payment, currency };
    }, { isolationLevel: 'Serializable' });

    if (checkoutResult.existing) {
      return res.json({ data: { orderId: checkoutResult.order.id, orderNumber: checkoutResult.order.orderNumber, status: checkoutResult.order.status, payment: { status: checkoutResult.existing.status, reference: checkoutResult.existing.providerRef } } });
    }

    if (paymentProvider === 'MOCK') {
      return res.status(201).json({
        data: {
          orderId: checkoutResult.order.id,
          orderNumber: checkoutResult.order.orderNumber,
          status: 'PENDING_PAYMENT',
          payment: {
            provider: 'MOCK',
            status: 'CREATED',
            reference,
            message: 'Test payment created. Choose a simulated result on the order confirmation page.'
          }
        }
      });
    }

    let providerResult;
    let providerData;
    let providerStatus;
    let providerPayload;

    try {
      if (paymentProvider === 'LENCO') {
        providerResult = await callLencoCollection({
          amount: checkoutResult.payment.amount.toString(),
          reference,
          phone,
          operator: paymentConfig.operator,
          country: paymentConfig.country
        });
        providerData = providerResult.data;
        providerStatus = String(providerData.status || '').toLowerCase();
        providerPayload = providerResult;
      } else if (paymentProvider === 'LIPILA') {
       providerResult = await callLipilaCollection({
  amount: checkoutResult.payment.amount.toString(),
  reference,
  phone,
  operator,
  email,
  orderNumber
});
        providerData = {
          ...providerResult,
          ...(providerResult.data && typeof providerResult.data === 'object' ? providerResult.data : {})
        };
        providerStatus = String(providerData.status || '').toLowerCase();
        providerPayload = providerResult;
      } else {
        throw fail(400, 'UNSUPPORTED_PAYMENT_PROVIDER', 'This payment provider is not supported.');
      }
    } catch (providerError) {
      const definiteFailureCodes = paymentProvider === 'LIPILA'
        ? ['PAYMENTS_NOT_CONFIGURED', 'LIPILA_COLLECTION_FAILED']
        : ['PAYMENTS_NOT_CONFIGURED', 'LENCO_COLLECTION_FAILED'];

      if (definiteFailureCodes.includes(providerError.code)) {
        await prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: checkoutResult.payment.id },
            data: {
              status: 'FAILED',
              providerPayload: providerError.providerResponse || undefined
            }
          });
          await tx.order.update({
            where: { id: checkoutResult.order.id },
            data: { status: 'CANCELLED' }
          });
          await releaseOrderReservations(tx, checkoutResult.order.id);
        });
      }

      const unavailableCode = paymentProvider === 'LIPILA'
        ? 'LIPILA_UNAVAILABLE'
        : 'LENCO_UNAVAILABLE';

      if (providerError.code === unavailableCode) {
        return res.status(202).json({
          data: {
            orderId: checkoutResult.order.id,
            orderNumber: checkoutResult.order.orderNumber,
            status: 'PENDING_PAYMENT',
            payment: {
              provider: paymentProvider,
              status: 'CREATED',
              reference,
              message: 'The payment provider response was interrupted. Refresh this order’s payment status before attempting another payment.'
            }
          }
        });
      }
      throw providerError;
    }

    const successfulStatuses = paymentProvider === 'LIPILA'
  ? []
  : ['successful'];

const pendingStatuses = ['pending', 'pay-offline', 'accepted'];

    if (successfulStatuses.includes(providerStatus)) {
      const normalizedProviderData = {
        ...providerData,
        amount: providerData.amount ?? checkoutResult.payment.amount.toString(),
        currency: String(providerData.currency || checkoutResult.currency).toUpperCase()
      };
      await prisma.$transaction(async (tx) => {
        await finalizeSuccessfulPayment(tx, checkoutResult.payment, normalizedProviderData);
      }, { isolationLevel: 'Serializable' });
      await notifyPaidOrderSellers(checkoutResult.order.id);
    } else if (providerStatus === 'failed') {
      await prisma.$transaction(async (tx) => {
        const changed = await tx.payment.updateMany({
          where: { id: checkoutResult.payment.id, status: { in: ['CREATED', 'PENDING'] } },
          data: { status: 'FAILED', providerPayload }
        });
        if (changed.count) {
          await tx.order.updateMany({
            where: { id: checkoutResult.order.id, status: 'PENDING_PAYMENT' },
            data: { status: 'CANCELLED' }
          });
          await releaseOrderReservations(tx, checkoutResult.order.id);
        }
      });
    } else if (pendingStatuses.includes(providerStatus) || !providerStatus) {
      await prisma.payment.updateMany({
        where: { id: checkoutResult.payment.id, status: { in: ['CREATED', 'PENDING'] } },
        data: { status: 'PENDING', providerPayload }
      });
      await prisma.stockReservation.updateMany({
        where: { orderItem: { orderId: checkoutResult.order.id }, status: 'ACTIVE' },
        data: { expiresAt: new Date(Date.now() + RESERVATION_MINUTES * 60_000) }
      });
    } else {
      throw fail(502, 'UNKNOWN_PAYMENT_STATUS', 'The payment provider returned an unrecognized payment status. Refresh payment status before trying again.');
    }

    const persistedState = await prisma.order.findUnique({
      where: { id: checkoutResult.order.id },
      select: { status: true, payments: { where: { id: checkoutResult.payment.id }, select: { status: true }, take: 1 } }
    });
    const persistedPaymentStatus = persistedState?.payments?.[0]?.status || 'PENDING';
    return res.status(201).json({
      data: {
        orderId: checkoutResult.order.id,
        orderNumber: checkoutResult.order.orderNumber,
        status: persistedState?.status || 'PENDING_PAYMENT',
        payment: {
          provider: paymentProvider,
          status: persistedPaymentStatus,
          reference,
          providerStatus,
          message: persistedPaymentStatus === 'SUCCEEDED'
            ? 'Payment confirmed. Your order is now paid.'
            : providerStatus === 'pay-offline'
              ? 'Approve the payment request on your mobile phone to complete your order.'
              : `Your payment request has been sent to ${paymentProvider === 'LIPILA' ? 'Lipila' : 'Lenco'}.`
        }
      }
    });
  } catch (error) {
    console.error('Checkout failed:', error);
    return sendError(res, error);
  }
});

// Customer order history.
commerceRouter.get('/orders', async (req, res, next) => {
  try {
    const orders = await prisma.order.findMany({
      where: { buyerId: req.auth.user.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        items: { select: { id: true, productTitleSnapshot: true, variantTitleSnapshot: true, quantity: true, customerLineTotal: true, currency: true } },
        sellerOrders: { select: { id: true, status: true, fulfilment: true, business: { select: { name: true } } } },
        payments: { select: { status: true, provider: true, providerRef: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 }
      }
    });
    return res.json({ data: orders });
  } catch (error) { next(error); }
});

commerceRouter.get('/orders/:orderId', async (req, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: { id: req.params.orderId, buyerId: req.auth.user.id },
      include: {
        items: true,
        sellerOrders: {
          include: {
            business: { select: { id: true, name: true } },
            shipments: { include: { pickupLocation: true, events: { orderBy: { occurredAt: 'asc' } } } }
          }
        },
        payments: { select: { status: true, provider: true, providerRef: true, amount: true, currency: true, createdAt: true }, orderBy: { createdAt: 'desc' } }
      }
    });
    if (!order) throw fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
    return res.json({ data: order });
  } catch (error) { return sendError(res, error); }
});

// Development-only payment simulator. It cannot be enabled in production.

// Payment status refresh: verify directly with the selected payment provider.
commerceRouter.get('/orders/:orderId/payment-status', async (req, res) => {
  try {
    const order = await prisma.order.findFirst({
      where: { id: req.params.orderId, buyerId: req.auth.user.id },
      include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 } }
    });

    if (!order) throw fail(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const payment = order.payments[0];
    if (!payment) throw fail(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');

    if (
      payment.provider === 'MOCK' ||
      payment.status === 'SUCCEEDED' ||
      ['FAILED', 'CANCELLED'].includes(payment.status)
    ) {
      return res.json({
        data: {
          orderStatus: order.status,
          paymentStatus: payment.status
        }
      });
    }

    let result;
    let providerData;

    if (payment.provider === 'LENCO') {
      if (!env.LENCO_API_TOKEN) {
        throw fail(503, 'PAYMENTS_NOT_CONFIGURED', 'Lenco payments are not configured.');
      }

      const response = await fetch(
        `${env.LENCO_BASE_URL}/collections/status/${encodeURIComponent(payment.providerRef)}`,
        {
          headers: {
            Authorization: `Bearer ${env.LENCO_API_TOKEN}`,
            Accept: 'application/json'
          },
          signal: AbortSignal.timeout(15000)
        }
      );

      result = await response.json().catch(() => null);

      if (!response.ok || !result?.status || !result?.data) {
        throw fail(502, 'PAYMENT_STATUS_UNAVAILABLE', 'Lenco payment status is temporarily unavailable.');
      }

      providerData = result.data;
    } else if (payment.provider === 'LIPILA') {
      if (!env.LIPILA_API_KEY) {
        throw fail(503, 'PAYMENTS_NOT_CONFIGURED', 'Lipila payments are not configured.');
      }

      const response = await fetch(
        `${env.LIPILA_BASE_URL}/api/v1/payments/${encodeURIComponent(payment.providerRef)}/`,
        {
          headers: {
            'x-api-key': env.LIPILA_API_KEY,
            Accept: 'application/json'
          },
          signal: AbortSignal.timeout(15000)
        }
      );

      result = await response.json().catch(() => null);

      if (!response.ok || !result) {
        throw fail(502, 'PAYMENT_STATUS_UNAVAILABLE', 'Lipila payment status is temporarily unavailable.');
      }

      providerData = {
        ...result,
        ...(result.data && typeof result.data === 'object' ? result.data : {})
      };
     providerData.currency = String(providerData.currency || payment.currency).toUpperCase();
    } else {
      throw fail(400, 'UNSUPPORTED_PAYMENT_PROVIDER', 'This payment provider is not supported.');
    }

    const providerStatus = String(providerData.status || '').toLowerCase();

   if ( payment.provider === 'LIPILA' ? (   providerStatus === 'completed' ||
        String(result?.event || '').toLowerCase() === 'deposit.completed'
      )
    : ['successful', 'success'].includes(providerStatus)
) {
      await prisma.$transaction(
        async (tx) => finalizeSuccessfulPayment(tx, payment, providerData),
        { isolationLevel: 'Serializable' }
      );

      await notifyPaidOrderSellers(order.id);
    }  else if (
  payment.provider === 'LIPILA'
    ? (
        ['initiated', 'accepted', 'callback_received', 'pending'].includes(providerStatus) ||
        [
          'deposit.initiated',
          'deposit.accepted',
          'deposit.callback_received'
        ].includes(String(result?.event || '').toLowerCase())
      )
    : ['pending', 'pay-offline'].includes(providerStatus)
) {
      await prisma.stockReservation.updateMany({
        where: {
          orderItem: { orderId: order.id },
          status: 'ACTIVE'
        },
        data: {
          expiresAt: new Date(Date.now() + RESERVATION_MINUTES * 60_000)
        }
      });

      await prisma.payment.updateMany({
        where: {
          id: payment.id,
          status: { in: ['CREATED', 'PENDING'] }
        },
        data: {
          status: 'PENDING',
          providerPayload: result
        }
      });
    }  else if (
  payment.provider === 'LIPILA'
    ? (
        providerStatus === 'failed' ||
        String(result?.event || '').toLowerCase() === 'deposit.failed'
      )
    : providerStatus === 'failed'
) {
      await prisma.$transaction(async (tx) => {
        const changed = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: { in: ['CREATED', 'PENDING'] }
          },
          data: {
            status: 'FAILED',
            providerPayload: result
          }
        });

        if (changed.count) {
          await tx.order.updateMany({
            where: {
              id: order.id,
              status: 'PENDING_PAYMENT'
            },
            data: { status: 'CANCELLED' }
          });

          await releaseOrderReservations(tx, order.id);
        }
      });
    }

    const refreshed = await prisma.payment.findUnique({
      where: { id: payment.id },
      select: { status: true }
    });

    const refreshedOrder = await prisma.order.findUnique({
      where: { id: order.id },
      select: { status: true }
    });

    return res.json({
      data: {
        orderStatus: refreshedOrder.status,
        paymentStatus: refreshed.status,
        providerStatus: providerData.status
      }
    });
  } catch (error) {
    return sendError(res, error);
  }
});


// Seller allocates newly received inventory to an existing backordered order line.
commerceRouter.post('/businesses/:businessId/orders/:sellerOrderId/items/:orderItemId/fulfil-backorder', async (req, res) => {
  try {
    const business = await prisma.business.findFirst({ where: { id: req.params.businessId, ownerId: req.auth.user.id }, select: { id: true } });
    if (!business) throw fail(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    const orderItem = await prisma.orderItem.findFirst({
      where: { id: req.params.orderItemId, sellerOrderId: req.params.sellerOrderId, originalBusinessId: business.id, backorderedQuantity: { gt: 0 }, sellerOrder: { businessId: business.id, order: { status: { notIn: ['PENDING_PAYMENT', 'CANCELLED'] } } } },
      select: { id: true, variantId: true, backorderedQuantity: true, orderId: true, productTitleSnapshot: true }
    });
    if (!orderItem) throw fail(404, 'BACKORDER_NOT_FOUND', 'No outstanding backorder was found for this item.');

    const updated = await prisma.$transaction(async (tx) => {
      const currentItem = await tx.orderItem.findUnique({ where: { id: orderItem.id } });
      if (!currentItem || currentItem.backorderedQuantity <= 0) throw fail(409, 'BACKORDER_ALREADY_FULFILLED', 'This backorder has already been fulfilled.');
      const levels = await tx.inventoryLevel.findMany({
        where: { variantId: orderItem.variantId, location: { isActive: true } },
        include: { location: { select: { isDefault: true } } },
        orderBy: { createdAt: 'asc' }
      });
      levels.sort((a, b) => Number(b.location.isDefault) - Number(a.location.isDefault));
      let remaining = currentItem.backorderedQuantity;
      let fulfilled = 0;
      for (const level of levels) {
        if (remaining <= 0) break;
        const available = Math.max(0, level.onHand - level.reserved);
        const quantity = Math.min(available, remaining);
        if (quantity <= 0) continue;
        const changed = await tx.$executeRaw`
          UPDATE "InventoryLevel"
          SET "onHand" = "onHand" - ${quantity}, "updatedAt" = NOW()
          WHERE "id" = ${level.id} AND "onHand" - "reserved" >= ${quantity}
        `;
        if (changed !== 1) continue;
        await tx.inventoryMovement.create({
          data: {
            variantId: orderItem.variantId,
            inventoryLevelId: level.id,
            type: 'STOCK_SOLD',
            quantity: -quantity,
            referenceType: 'ORDER',
            referenceId: orderItem.orderId,
            note: `Backorder fulfilled for ${orderItem.productTitleSnapshot}.`
          }
        });
        remaining -= quantity;
        fulfilled += quantity;
      }
      if (!fulfilled) throw fail(409, 'BACKORDER_STOCK_UNAVAILABLE', 'There is not enough unreserved stock to fulfil this backorder. Receive stock first.');
      await tx.orderItem.update({ where: { id: orderItem.id }, data: { backorderedQuantity: { decrement: fulfilled } } });
      return tx.orderItem.findUnique({ where: { id: orderItem.id }, select: { id: true, quantity: true, backorderedQuantity: true } });
    }, { isolationLevel: 'Serializable' });
    return res.json({ data: updated, message: 'Backorder quantity allocated from available stock.' });
  } catch (error) { return sendError(res, error); }
});

// Seller order queue and fulfilment operations.
commerceRouter.get('/businesses/:businessId/orders', async (req, res, next) => {
  try {
    const business = await prisma.business.findFirst({ where: { id: req.params.businessId, ownerId: req.auth.user.id }, select: { id: true } });
    if (!business) throw fail(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    const orders = await prisma.sellerOrder.findMany({
      where: { businessId: business.id, order: { status: { not: 'CANCELLED' } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        order: { select: { id: true, orderNumber: true, status: true, customerName: true, customerPhone: true, customerEmail: true, customerNote: true, shippingAddressLine1: true, shippingAddressLine2: true, shippingCity: true, shippingRegion: true, shippingPostalCode: true, shippingCountryCode: true, createdAt: true, payments: { select: { provider: true, status: true }, orderBy: { createdAt: 'desc' }, take: 1 } } },
        items: { select: { id: true, productTitleSnapshot: true, variantTitleSnapshot: true, quantity: true, backorderedQuantity: true, customerLineTotal: true, currency: true, resellerListingId: true } },
        shipments: { include: { pickupLocation: true, events: { orderBy: { occurredAt: 'desc' }, take: 10 } } }
      }
    });
    return res.json({ data: orders });
  } catch (error) { return sendError(res, error); }
});

commerceRouter.patch('/businesses/:businessId/orders/:sellerOrderId', async (req, res) => {
  try {
    const business = await prisma.business.findFirst({ where: { id: req.params.businessId, ownerId: req.auth.user.id }, select: { id: true } });
    if (!business) throw fail(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    const sellerOrder = await prisma.sellerOrder.findFirst({
      where: { id: req.params.sellerOrderId, businessId: business.id, order: { status: { notIn: ['PENDING_PAYMENT', 'CANCELLED'] } } },
      include: { shipments: true, items: { select: { backorderedQuantity: true } }, order: { select: { id: true, status: true } } }
    });
    if (!sellerOrder) throw fail(404, 'SELLER_ORDER_NOT_FOUND', 'Order not found.');
    const nextStatus = String(req.body?.status || '').toUpperCase();
    const transitions = {
      PENDING: ['ACCEPTED'],
      ACCEPTED: ['PROCESSING'],
      PROCESSING: sellerOrder.fulfilment === null ? ['COMPLETED'] : ['READY_FOR_COLLECTION', 'SHIPPED'],
      READY_FOR_COLLECTION: ['COMPLETED'],
      SHIPPED: ['DELIVERED'],
      DELIVERED: ['COMPLETED'],
      COMPLETED: [],
      CANCELLED: []
    };
    if (!transitions[sellerOrder.status]?.includes(nextStatus)) {
      throw fail(409, 'INVALID_ORDER_TRANSITION', `Cannot change an order from ${sellerOrder.status} to ${nextStatus}.`);
    }
    if (['READY_FOR_COLLECTION', 'COMPLETED'].includes(nextStatus) && sellerOrder.items.some(item => item.backorderedQuantity > 0)) {
      throw fail(409, 'BACKORDER_STILL_OPEN', 'Allocate all backordered quantities before completing fulfilment.');
    }
    if (nextStatus === 'SHIPPED' && !['COURIER_DELIVERY', 'PICKUP_POINT', 'SELLER_DELIVERY'].includes(sellerOrder.fulfilment)) {
      throw fail(409, 'INVALID_FULFILMENT_TRANSITION', 'This order is not configured for delivery shipment.');
    }
    if (nextStatus === 'READY_FOR_COLLECTION' && sellerOrder.fulfilment !== 'STORE_PICKUP') {
      throw fail(409, 'INVALID_FULFILMENT_TRANSITION', 'Only store-pickup orders can be marked ready for collection.');
    }
    if (nextStatus === 'SHIPPED' && !String(req.body?.trackingNumber || '').trim()) {
      throw fail(400, 'TRACKING_NUMBER_REQUIRED', 'Enter a tracking number before marking this order as shipped.');
    }
    const shipment = sellerOrder.shipments[0];
    const shipmentStatus = {
      PROCESSING: 'PREPARING',
      READY_FOR_COLLECTION: 'READY_FOR_COLLECTION',
      SHIPPED: 'IN_TRANSIT',
      DELIVERED: 'DELIVERED',
      COMPLETED: shipment?.fulfilment === 'STORE_PICKUP' ? 'COLLECTED' : 'DELIVERED'
    }[nextStatus];

    const updated = await prisma.$transaction(async (tx) => {
      const data = { status: nextStatus };
      if (nextStatus === 'ACCEPTED') data.acceptedAt = new Date();
      if (nextStatus === 'COMPLETED') data.completedAt = new Date();
      const result = await tx.sellerOrder.update({ where: { id: sellerOrder.id }, data });
      if (shipment && shipmentStatus) {
        await tx.shipment.update({
          where: { id: shipment.id },
          data: {
            status: shipmentStatus,
            ...(req.body?.trackingNumber ? { trackingNumber: String(req.body.trackingNumber).trim().slice(0, 120) } : {}),
            ...(req.body?.carrierCode ? { carrierCode: String(req.body.carrierCode).trim().slice(0, 80) } : {})
          }
        });
        await tx.shipmentEvent.create({
          data: {
            shipmentId: shipment.id,
            status: shipmentStatus,
            description: String(req.body?.note || '').trim().slice(0, 500) || `Seller updated order to ${nextStatus}.`
          }
        });
      }
      const siblings = await tx.sellerOrder.findMany({ where: { orderId: sellerOrder.orderId }, select: { status: true } });
      const all = siblings.every(item => item.status === 'COMPLETED');
      const allDelivered = siblings.every(item => ['DELIVERED', 'COMPLETED'].includes(item.status));
      const anyShipped = siblings.some(item => ['SHIPPED', 'DELIVERED'].includes(item.status));
      const anyProcessing = siblings.some(item => ['ACCEPTED', 'PROCESSING', 'READY_FOR_COLLECTION', 'COMPLETED'].includes(item.status));
      const orderStatus = all ? 'COMPLETED' : allDelivered ? 'DELIVERED' : anyShipped ? 'SHIPPED' : anyProcessing ? 'PROCESSING' : 'PAID';
      await tx.order.update({ where: { id: sellerOrder.orderId }, data: { status: orderStatus } });
      return result;
    });
    return res.json({ data: updated, message: 'Order fulfilment status updated.' });
  } catch (error) { return sendError(res, error); }
});


// Periodic server-side reconciliation prevents abandoned pending payments from holding stock forever.
export async function reconcilePendingLencoPayments() {
  const cutoff = new Date(Date.now() - 20 * 60_000);
  const providers = [];
  if (env.LENCO_API_TOKEN) providers.push('LENCO');
  if (env.LIPILA_API_KEY) providers.push('LIPILA');
  if (!providers.length) return;

  const pending = await prisma.payment.findMany({
    where: {
      provider: { in: providers },
      status: { in: ['CREATED', 'PENDING'] },
      updatedAt: { lte: cutoff }
    },
    orderBy: { updatedAt: 'asc' },
    take: 100
  });

  for (const payment of pending) {
    try {
      let response;
      if (payment.provider === 'LENCO') {
        response = await fetch(
          `${env.LENCO_BASE_URL}/collections/status/${encodeURIComponent(payment.providerRef)}`,
          {
            headers: {
              Authorization: `Bearer ${env.LENCO_API_TOKEN}`,
              Accept: 'application/json'
            },
            signal: AbortSignal.timeout(15000)
          }
        );
      } else {
        response = await fetch(
          `${env.LIPILA_BASE_URL}/api/v1/payments/${encodeURIComponent(payment.providerRef)}/`,
          {
            headers: {
              'x-api-key': env.LIPILA_API_KEY,
              Accept: 'application/json'
            },
            signal: AbortSignal.timeout(15000)
          }
        );
      }

      const result = await response.json().catch(() => null);
      if (!response.ok || !result) continue;
      if (payment.provider === 'LENCO' && (!result.status || !result.data)) continue;

      const providerData = payment.provider === 'LENCO'
        ? result.data
        : {
            ...result,
            ...(result.data && typeof result.data === 'object' ? result.data : {})
          };
      const status = String(providerData.status || '').toLowerCase();
      const normalizedData = {
  ...providerData,
  currency: String(
    providerData.currency || payment.currency
  ).toUpperCase()
};

     if (
  payment.provider === 'LIPILA'
    ? status === 'completed'
    : ['successful', 'success'].includes(status)
) {
        await prisma.$transaction(
          async (tx) => finalizeSuccessfulPayment(tx, payment, normalizedData),
          { isolationLevel: 'Serializable' }
        );
        await notifyPaidOrderSellers(payment.orderId);
      } else if (status === 'failed') {
        await prisma.$transaction(async (tx) => {
          const changed = await tx.payment.updateMany({
            where: {
              id: payment.id,
              status: { in: ['CREATED', 'PENDING'] }
            },
            data: { status: 'FAILED', providerPayload: result }
          });
          if (changed.count) {
            await tx.order.updateMany({
              where: { id: payment.orderId, status: 'PENDING_PAYMENT' },
              data: { status: 'CANCELLED' }
            });
            await releaseOrderReservations(tx, payment.orderId);
          }
        });
      } else {
        await prisma.$transaction(async (tx) => {
          await tx.payment.updateMany({
            where: {
              id: payment.id,
              status: { in: ['CREATED', 'PENDING'] }
            },
            data: { status: 'PENDING', providerPayload: result }
          });
          await tx.stockReservation.updateMany({
            where: {
              orderItem: { orderId: payment.orderId },
              status: 'ACTIVE'
            },
            data: { expiresAt: new Date(Date.now() + RESERVATION_MINUTES * 60_000) }
          });
        });
      }
    } catch (error) {
      console.error(`Unable to reconcile ${payment.provider} payment ${payment.id}:`, error.message);
    }
  }
}

// Lenco calls this public endpoint. Signature is checked against the exact raw body.
lencoWebhookRouter.post('/lenco', async (req, res) => {
  try {
    if (!env.LENCO_API_TOKEN || !req.rawBody) return res.status(401).json({ error: 'Webhook verification unavailable.' });
    const supplied = String(req.get('X-Lenco-Signature') || '').toLowerCase();
    const webhookKey = createHash('sha256').update(env.LENCO_API_TOKEN).digest('hex');
    const expected = createHmac('sha512', webhookKey).update(req.rawBody).digest('hex');
    const suppliedBuffer = Buffer.from(supplied, 'hex');
    const expectedBuffer = Buffer.from(expected, 'hex');
    if (suppliedBuffer.length !== expectedBuffer.length || !timingSafeEqual(suppliedBuffer, expectedBuffer)) {
      return res.status(401).json({ error: 'Invalid webhook signature.' });
    }
    const payload = req.body;
    const event = payload?.event;
    if (!['collection.successful', 'collection.failed'].includes(event)) return res.sendStatus(200);
    await processLencoEvent(event, payload);
    return res.sendStatus(200);
  } catch (error) {
    console.error('Lenco webhook processing failed:', error);
    return res.sendStatus(500);
  }
});

// Lipila signs {webhook-id}.{webhook-timestamp}.{raw request body} with HMAC-SHA256.
lencoWebhookRouter.post('/lipila', async (req, res) => {
  console.log("isnide Lipila ...")
  try {
    if (!env.LIPILA_WEBHOOK_SECRET || !req.rawBody) {
      return res.status(401).json({ error: 'Webhook verification unavailable.' });
    }

    const webhookId = String(req.get('webhook-id') || '').trim();
    const timestamp = String(req.get('webhook-timestamp') || '').trim();
    const signatureHeader = String(req.get('webhook-signature') || '').trim();

    if (!webhookId || !timestamp || !signatureHeader || !/^\d+$/.test(timestamp)) {
      return res.status(401).json({ error: 'Missing or invalid webhook signature headers.' });
    }

    const timestampMs = Number(timestamp) * 1000;
    if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > 5 * 60_000) {
      return res.status(401).json({ error: 'Webhook timestamp is outside the allowed window.' });
    }

    const secret = Buffer.from(env.LIPILA_WEBHOOK_SECRET, 'base64');
    if (secret.length !== 32) {
      console.error('Lipila webhook secret must decode to 32 bytes.');
      return res.status(401).json({ error: 'Webhook verification unavailable.' });
    }

    const signedPayload = `${webhookId}.${timestamp}.${req.rawBody.toString('utf8')}`;
    const expected = createHmac('sha256', secret).update(signedPayload).digest();
    const signatures = signatureHeader.split(/\s+/).flatMap((part) => {
      const match = part.match(/^v1,([A-Za-z0-9+/=]+)$/);
      return match ? [match[1]] : [];
    });

    const valid = signatures.some((signature) => {
      try {
        const supplied = Buffer.from(signature, 'base64');
        return supplied.length === expected.length && timingSafeEqual(supplied, expected);
      } catch {
        return false;
      }
    });

    if (!valid) return res.status(401).json({ error: 'Invalid webhook signature.' });

    const payload = req.body;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ error: 'Invalid webhook payload.' });
    }

  const event = String(payload.event || '').toLowerCase();

if (!event.startsWith('deposit.')) {
  return res.sendStatus(200);
}

await processLipilaWebhook(payload, webhookId);
    return res.sendStatus(200);
  } catch (error) {
    console.error('Lipila webhook processing failed:', error);
    return res.sendStatus(500);
  }
});