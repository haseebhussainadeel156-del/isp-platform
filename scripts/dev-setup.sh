#!/usr/bin/env bash
# Linux-first local development setup (no Docker).
# Idempotent: safe to re-run at any time.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PG_HOST="${PGHOST:-127.0.0.1}"
PG_PORT="${PGPORT:-5432}"
PG_ADMIN_USER="${PGUSER:-postgres}"
DEV_DB="${DEV_DB:-isp_dev}"
TEST_DB="${TEST_DB:-isp_test}"
SKIP_INSTALL=false

for arg in "$@"; do
  case "$arg" in
    --skip-install) SKIP_INSTALL=true ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "==> Checking prerequisites (Node >= 20.11, psql, redis-cli)"
command -v node >/dev/null 2>&1 || { echo "ERROR: node is not installed." >&2; exit 1; }
command -v psql >/dev/null 2>&1 || { echo "ERROR: psql is not installed (install postgresql-client / postgresql)." >&2; exit 1; }

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
NODE_MINOR="$(node -p "process.versions.node.split('.')[1]")"
if (( NODE_MAJOR < 20 || (NODE_MAJOR == 20 && NODE_MINOR < 11) )); then
  echo "ERROR: Node >= 20.11 required (found $(node -v))." >&2
  exit 1
fi

if [[ ! -f .env.development ]]; then
  echo "==> Creating .env.development from template (port ${PG_PORT})"
  sed "s/localhost:5433/localhost:${PG_PORT}/g" .env.development.example > .env.development
fi

echo "==> Ensuring isp_app role and databases (${DEV_DB}, ${TEST_DB}) exist"
psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -v ON_ERROR_STOP=1 -f scripts/init-role.sql

for db in "$DEV_DB" "$TEST_DB"; do
  if ! psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'" | grep -q 1; then
    createdb -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" "$db"
    echo "    created database: $db"
  else
    echo "    database already exists: $db"
  fi
done

if [[ "$SKIP_INSTALL" == "false" ]]; then
  echo "==> Installing npm workspace dependencies"
  npm ci
fi

echo "==> Generating Prisma client and applying migrations"
set -a
# shellcheck disable=SC1091
source .env.development
set +a

npm run db:generate
DATABASE_URL="$ADMIN_DATABASE_URL" npm run db:migrate

echo "==> Building workspace packages before seeding"
npm run build

echo "==> Seeding global reference data and dev Platform Owner"
npm run db:seed

echo ""
echo "Setup complete (no Docker)."
echo "  Dev Platform Owner: ${DEV_OWNER_EMAIL:-dev@local.dev}"
echo "  Password:           from .env.development (DEV_OWNER_PASSWORD)"
echo "  Next:               bash scripts/redis-start.sh && npm run build && npm run test"
