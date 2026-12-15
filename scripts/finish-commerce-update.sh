#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  echo "Missing .env file. Create it from .env.example, add your existing DATABASE_URL, then run this command again."
  exit 1
fi

if ! grep -q '^DATABASE_URL=.' .env; then
  echo "DATABASE_URL is missing from .env. Add your local PostgreSQL connection string and run again."
  exit 1
fi

echo "[1/5] Installing the exact locked dependencies..."
npm ci

echo "[2/5] Generating the Prisma client..."
npm run db:generate

echo "[3/5] Applying pending database migrations..."
npm run db:deploy

echo "[4/5] Checking API JavaScript syntax..."
npm run check:api

echo "[5/5] Building the web app and running API tests..."
npm run build:web
npm test

echo ""
echo "Bebantu checkout/fulfilment update installed and checks passed."
echo "Lenco still requires LENCO_API_TOKEN in .env and the webhook URL configured in your Lenco dashboard."
