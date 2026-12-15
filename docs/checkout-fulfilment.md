# Bebantu checkout and fulfilment

## Included workflow

- Authenticated customer checkout from the saved cart.
- One checkout currency per order; no implicit foreign-exchange conversion.
- Server-side order and seller-order creation in a serializable transaction.
- Stock reservations using conditional database updates to reduce overselling risk.
- Backorder quantities recorded on order items when the original product variant permits backorders.
- Lenco mobile-money collection initiation for Zambia (ZMW) and Malawi (MWK).
- Signed Lenco webhook verification and idempotent payment-event processing.
- Development-only simulated payment flow for success, failure and pending outcomes. The API refuses mock mode in production.
- Server-to-server payment status refresh and periodic reconciliation.
- Cart-line removal only after payment confirmation and only when the source cart line has not changed.
- Customer order history and order details.
- Business Center order queue and store-pickup fulfilment actions.
- Original-seller and reseller attribution preserved on each order item.
- 10% platform commission allocation based on the actual product amount, excluding shipping and tax, as specified in `architecture-decisions.md`.
- Pending seller/reseller/platform ledger entries after confirmed payment.

## Local installation

From the project root, run:

```bash
bash scripts/finish-commerce-update.sh
```

The script installs the locked dependencies, generates Prisma Client, applies pending migrations, checks API JavaScript syntax, builds the frontend and runs the existing API tests. It does not start the development servers.

Back up the local database before applying migrations. The migration adds checkout contact/idempotency fields and order-item source-cart/backorder fields.

## Lenco configuration

For real payments, use `PAYMENT_MODE=lenco` and add the API token to the project-root `.env` file:

```dotenv
LENCO_API_TOKEN=your_lenco_api_token
LENCO_BASE_URL=https://api.lenco.co/access/v2
LENCO_FEE_BEARER=merchant
```

Do not commit `.env` or share the token. The API uses Lenco's mobile-money collection endpoint. Supported checkout combinations in this implementation are:

- Zambia: ZMW with Airtel, MTN or Zamtel.
- Malawi: MWK with Airtel or TNM.

Configure the webhook destination in the Lenco dashboard as:

```text
https://YOUR_PUBLIC_API_HOST/api/v1/webhooks/lenco
```

The API verifies `X-Lenco-Signature` using HMAC-SHA512 and the SHA-256 hash of the API token. Only verified `collection.successful` and `collection.failed` events can change payment state. Browser navigation never marks an order paid.

The current default `LENCO_FEE_BEARER=merchant` means the Bebantu Lenco merchant account bears Lenco's collection fee. You can set `customer` if your approved pricing policy requires it; confirm this before going live. The provider fee is not yet posted as a separate ledger expense. Use Lenco sandbox credentials and a publicly reachable HTTPS webhook URL for payment testing before production.

## Local payment simulation

For local checkout testing without moving money, run `node scripts/set-payment-mode.js mock` from the project root. It sets `PAYMENT_MODE=mock`, `VITE_PAYMENT_MODE=mock` and `NODE_ENV=development` in `.env`. Restart both API and web servers after changing the environment. Return to real Lenco mode with `node scripts/set-payment-mode.js lenco`. Place a test order, open its order details, then choose success, failure or pending. A successful simulation runs the same server-side payment finalization path as a verified payment: it consumes stock reservations, clears unchanged cart lines and creates pending seller/platform/reseller ledger allocations. A failed simulation cancels the order and releases reservations. The API refuses to start if mock mode is selected with `NODE_ENV=production`; the simulator route also returns 404 outside development/test. Never deploy with mock mode enabled.

## Current fulfilment and pricing limits

- Store pickup is enabled when the original seller has at least one pickup-enabled business location. Seller dashboard order queues show unpaid orders as `Awaiting payment`; sellers cannot accept or fulfil them until the payment status is `SUCCEEDED`.
- Courier delivery, pickup-point delivery and seller-arranged delivery are not offered at checkout yet. City-based free-shipping thresholds (ZMW 100 and USD 100) and chargeable delivery rates still need to be implemented/configured before delivery checkout is enabled.
- Tax is not calculated or charged until jurisdiction-specific rules are configured.
- No currency conversion is performed. The cart and Lenco payment country must use the matching local currency.
- Backordered units must be allocated from newly received, unreserved stock before the seller can mark the order ready for collection or complete fulfilment.
- Refund execution, chargeback handling, marketplace split payouts and seller/reseller withdrawals are not implemented by this update. Ledger allocations are recorded as pending; no automatic payout is initiated.
- Lenco credentials, sandbox/live account activation, webhook registration and live payment testing remain external setup requirements.

## API routes

- `POST /api/v1/commerce/checkout`
- `GET /api/v1/commerce/orders`
- `GET /api/v1/commerce/orders/:orderId`
- `GET /api/v1/commerce/orders/:orderId/payment-status`
- `POST /api/v1/commerce/orders/:orderId/mock-payment` (development/test only)
- `GET /api/v1/commerce/businesses/:businessId/orders`
- `PATCH /api/v1/commerce/businesses/:businessId/orders/:sellerOrderId`
- `POST /api/v1/commerce/businesses/:businessId/orders/:sellerOrderId/items/:orderItemId/fulfil-backorder`
- `POST /api/v1/webhooks/lenco` (public endpoint; signed requests only)
