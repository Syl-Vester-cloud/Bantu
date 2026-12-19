# Bebantu 2.0 — standalone platform foundation

**Release:** 2.0.0-alpha.1  
**Status:** alpha implementation; checkout and store-pickup fulfilment code is included, but production validation and live-provider testing remain outstanding.

Bebantu 2.0 is a new independent application. WordPress, WooCommerce and Dokan remain online as the legacy system during development and migration; this repository does not modify them.

## Technology

- React 19 + Vite frontend
- Node.js 20+ + Express 5 API (JavaScript / ES modules)
- PostgreSQL 17 + Prisma 7.10.1 data layer
- Redis 7 reserved for background jobs, cache and rate-limit coordination
- Argon2id password hashing; opaque random session cookies with only SHA-256 token hashes stored in the database

## Repository layout

```text
apps/
  api/
    prisma/schema.prisma
    src/
      config/       environment and database clients
      middleware/  authentication and same-origin checks
      routes/       versioned HTTP routes
      services/     session token utilities
    test/
  web/
    src/            React application shell
    vite.config.js
 docs/
```

## Requirements

- Node.js 20 or newer
- npm 10 or newer
- Docker Desktop (recommended for local PostgreSQL 17 and Redis 7), or an existing PostgreSQL 17 service
- VS Code

## Local setup (Mac)

1. Extract this project and open the `bebantu-2.0` folder in VS Code.
2. In the VS Code terminal, create your environment file:

   ```bash
   cp .env.example .env
   ```

3. Start local infrastructure:

   ```bash
   docker compose up -d
   ```

   This creates a local-only development database. The sample password is for local development only.

4. Install packages:

   ```bash
   npm install
   ```

5. Generate the database client and apply the migrations included in this repository:

   ```bash
   npm run db:generate
   npm run db:deploy
   ```

6. Start the API in one terminal:

   ```bash
   npm run dev:api
   ```

7. Start the web app in a second terminal:

   ```bash
   npm run dev:web
   ```

8. Open `http://localhost:5173`. API health check: `http://localhost:4000/api/v1/health`.

## Foundation API currently present

- `GET /api/v1/health` — process health check
- `POST /api/v1/auth/register` — create an account and issue a session
- `POST /api/v1/auth/login` — authenticate by email or username
- `POST /api/v1/auth/logout` — revoke the current session
- `GET /api/v1/users/me` — return the authenticated account

Auth requests expect JSON. Browser requests use credentialed cookies. State-changing requests are restricted to the configured `WEB_ORIGIN`. Passwords are hashed with Argon2id. Session secrets are random, HTTP-only cookies; only hashes are stored in PostgreSQL.

## Initial data domains

The schema establishes identity and session records, businesses and locations, products and images, reseller listings, orders and immutable order-item price snapshots, payments, shipments and shipment events, community posts/media/comments/reactions/connections, conversations/messages, notifications and a financial ledger.

The domain model is now connected to an initial checkout workflow with transactional stock reservations, signed/idempotent Lenco collection webhooks, payment status reconciliation, order snapshots, seller orders, and pending ledger allocations. Refund reversals, chargebacks, seller/reseller payouts, comprehensive audit coverage, and full authorization/integration testing remain outstanding.

## Important implementation notes

- Lenco mobile-money integration code is present, but credentials, webhook registration, sandbox acceptance tests and live activation are not included in the source archive. Courier integrations, flight providers, email/SMS delivery and production hosting are not connected.
- Do not put real API keys in source control. Production secrets must be supplied through the deployment environment or a secrets manager.
- The local Docker credentials are not production credentials.
- Production deployment must use HTTPS, secure cookie settings, managed backups, monitoring, restore drills, and a documented incident process.
- The frontend includes initial community, business, product, cart, checkout, customer order and seller fulfilment screens. Inventory management, reseller administration, earnings, refunds and several other modules remain incomplete.
- The included automated test checks session token hashing only. It is not a production security certification.

## Legacy migration principle

The live WordPress/WooCommerce site remains the source of truth until a separately tested migration and cutover. We will export data, map and reconcile records, test user identity and order history, and only then plan a controlled switch. Payment card data will not be copied from the legacy site.

## Checkout and fulfilment implementation

The source now includes the first connected checkout and seller fulfilment workflow. See [`docs/checkout-fulfilment.md`](docs/checkout-fulfilment.md) for the route list, Lenco setup, installation command and current limitations.

To install the update in a local development copy, back up the database and run `bash scripts/finish-commerce-update.sh` from the project root. The command installs locked packages, generates Prisma Client, deploys pending migrations, checks API syntax, builds the web app and runs the API test suite.

This workflow is not yet production-certified. Delivery pricing, tax rules, refund execution, chargeback handling, split payouts, withdrawals and live Lenco verification still require configuration and testing.

## Real-time messaging and push notifications

The application now includes authenticated Socket.IO connections, REST messaging endpoints, persistent notification endpoints, Web Push subscription storage, and a service worker for notification clicks.

1. Install dependencies with `npm install` (this updates `package-lock.json` for Socket.IO and Web Push).
2. Copy `.env.example` to `.env` and retain your existing database credentials and payment configuration.
3. Generate VAPID keys with `npx web-push generate-vapid-keys`, then set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `.env`.
4. Set `VAPID_SUBJECT` to a monitored contact address.
5. Run `npm run db:deploy` to apply the push-subscription migration, then `npm run db:generate`.
6. Start the API and web workspaces. Users can enable push alerts from the Notifications page after signing in.

Push delivery requires HTTPS in production (localhost is allowed for development), user permission, and browser/device support. In-app real-time delivery uses the authenticated session cookie; REST endpoints remain the source of truth after reconnects.
