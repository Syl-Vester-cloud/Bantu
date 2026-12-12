# Bebantu 2.0 — standalone platform foundation

**Release:** 2.0.0-alpha.1  
**Status:** foundation scaffold; not production-ready and not connected to the live Bebantu site.

Bebantu 2.0 is a new independent application. WordPress, WooCommerce and Dokan remain online as the legacy system during development and migration; this repository does not modify them.

## Technology

- React 19 + Vite frontend
- Node.js 20+ + Express 5 API (JavaScript / ES modules)
- PostgreSQL 17 + Prisma 6 data layer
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

5. Generate the database client and create the first local migration:

   ```bash
   npm run db:generate
   npm run db:migrate -- --name foundation_init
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

This is an initial domain model, not a completed commerce engine. Before money movement is enabled, we must add and test transactional stock reservation, payment webhook signature verification, idempotent order/payment state transitions, refund reversals, seller/reseller settlement rules, audit events, and authorization tests.

## Important implementation notes

- No real payment provider, courier, flight provider, email/SMS provider, file storage, or production hosting is connected yet.
- Do not put real API keys in source control. Production secrets must be supplied through the deployment environment or a secrets manager.
- The local Docker credentials are not production credentials.
- Production deployment must use HTTPS, secure cookie settings, managed backups, monitoring, restore drills, and a documented incident process.
- The current React page is only a starter shell; the feature screens are not implemented yet.
- The included automated test checks session token hashing only. It is not a production security certification.

## Legacy migration principle

The live WordPress/WooCommerce site remains the source of truth until a separately tested migration and cutover. We will export data, map and reconcile records, test user identity and order history, and only then plan a controlled switch. Payment card data will not be copied from the legacy site.
