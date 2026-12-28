#!/usr/bin/env bash
# Complete Stage A verification script for Linux (no Docker).
# Runs install, format/lint/typecheck, idempotent migrate+seed, unit + real DB RLS tests, and build.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

NO_INSTALL=false
for arg in "$@"; do
  case "$arg" in
    --no-install) NO_INSTALL=true ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

export NODE_ENV=test
if [[ -f .env.test ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env.test
  set +a
fi

if [[ "$NO_INSTALL" == "false" ]]; then
  echo "==> [1/8] npm ci"
  npm ci
fi

echo "==> [2/8] Format check"
npm run format:check

echo "==> [3/8] Lint"
npm run lint

echo "==> [4/8] Typecheck & build"
npm run typecheck

echo "==> [5/8] Migrations (run twice to verify idempotency)"
DATABASE_URL="$ADMIN_DATABASE_URL" npm run db:migrate
DATABASE_URL="$ADMIN_DATABASE_URL" npm run db:migrate

echo "==> [6/8] Seed (run twice to verify idempotency)"
npm run db:seed
npm run db:seed

echo "==> [7/8] Tests (unit + real PostgreSQL migration, RLS, Stage B & C suites)"
RUN_DB_TESTS=true npm test

echo "==> [8/8] Export OpenAPI & regenerate api-client"
npm run openapi
npm run api-client:generate

echo ""
echo "All Phase 1 Linux checks PASSED."
