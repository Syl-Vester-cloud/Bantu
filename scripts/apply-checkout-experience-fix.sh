#!/usr/bin/env bash
set -euo pipefail

# This script must live at <bebantu-2.0>/scripts/apply-checkout-experience-fix.sh.
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

echo "Bebantu checkout update"
echo "Project folder: $PROJECT_ROOT"

if [[ ! -f package.json ]] || [[ ! -d apps/api ]] || [[ ! -d apps/web ]]; then
  echo "ERROR: This does not look like the Bebantu 2.0 project root."
  echo "Extract the ZIP contents directly into your existing bebantu-2.0 folder,"
  echo "then run: bash scripts/apply-checkout-experience-fix.sh"
  exit 1
fi

if [[ ! -f .env ]] || ! grep -Eq '^DATABASE_URL=.+$' .env; then
  echo "ERROR: The existing project .env with DATABASE_URL was not found."
  echo "No environment file or database settings were changed."
  echo "Make sure you are running this from your existing bebantu-2.0 project."
  exit 1
fi

for required in apps/api/prisma/schema.prisma apps/api/prisma/migrations/20261214200000_add_checkout_shipping_address/migration.sql; do
  if [[ ! -f "$required" ]]; then
    echo "ERROR: Expected update file is missing: $required"
    echo "Re-extract the ZIP into the project root, replacing files when prompted."
    exit 1
  fi
done

for script_name in db:generate db:deploy check:api build:web; do
  if ! node -e 'const p=require("./package.json"); process.exit(p.scripts?.[process.argv[1]] ? 0 : 1)' "$script_name"; then
    echo "ERROR: package.json is missing the required '$script_name' script."
    echo "This update may not match the current project version. No migration was run."
    exit 1
  fi
done

echo "[1/5] Regenerating Prisma client..."
npm run db:generate
echo "[2/5] Applying the checkout address migration..."
npm run db:deploy
echo "[3/5] Checking API JavaScript syntax..."
npm run check:api
echo "[4/5] Building the web application..."
npm run build:web
echo "[5/5] Running API tests..."
npm test

echo "Checkout update installed and all listed checks passed."
echo "Restart the API and web development servers, then hard-refresh the browser."
