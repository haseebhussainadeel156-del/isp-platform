#!/usr/bin/env bash
# Restores the latest (or specified) pg_dump backup into an isolated DB
# (`isp_restore_check`), verifies row counts and RLS posture, and reports timing.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./data/backups}"
CHECK_DB="${CHECK_DB:-isp_restore_check}"
PG_HOST="${PGHOST:-127.0.0.1}"
PG_PORT="${PGPORT:-5432}"
PG_ADMIN_USER="${PGUSER:-postgres}"
SOURCE_DB_URL="${ADMIN_DATABASE_URL:-}"
DUMP_FILE="${1:-}"

if [[ -z "$DUMP_FILE" ]]; then
  DUMP_FILE="$(find "$BACKUP_DIR" -maxdepth 1 -name '*.dump' -type f -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -n1 | cut -d' ' -f2- || true)"
fi
if [[ -z "$DUMP_FILE" || ! -f "$DUMP_FILE" ]]; then
  echo "ERROR: No backup dump file found. Pass path as first argument or run scripts/backup.sh first." >&2
  exit 1
fi

command -v pg_restore >/dev/null 2>&1 || { echo "ERROR: pg_restore not installed." >&2; exit 1; }
command -v psql >/dev/null 2>&1 || { echo "ERROR: psql not installed." >&2; exit 1; }

if [[ -f "${DUMP_FILE}.sha256" ]]; then
  echo "==> Verifying SHA-256 checksum"
  sha256sum -c "${DUMP_FILE}.sha256"
fi

start_ts="$(date +%s)"
echo "==> Recreating isolated restore-check DB: ${CHECK_DB}"
psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${CHECK_DB}\";"
psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${CHECK_DB}\";"

echo "==> Restoring ${DUMP_FILE}"
pg_restore --no-owner --no-privileges --exit-on-error -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -d "$CHECK_DB" "$DUMP_FILE"

echo "==> Checking core row counts & RLS status"
TABLES=(tenants users branches permissions role_templates user_memberships audit_events outbox_events settings file_objects)
for tbl in "${TABLES[@]}"; do
  restored_count="$(psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -d "$CHECK_DB" -tAc "SELECT count(*) FROM \"${tbl}\"")"
  if [[ -n "$SOURCE_DB_URL" ]]; then
    source_count="$(psql "$SOURCE_DB_URL" -tAc "SELECT count(*) FROM \"${tbl}\"")"
    if [[ "$restored_count" != "$source_count" ]]; then
      echo "FAIL: Row-count mismatch on ${tbl} (restored=${restored_count}, source=${source_count})" >&2
      exit 1
    fi
    echo "    OK ${tbl}: ${restored_count} (matches source)"
  else
    echo "    OK ${tbl}: ${restored_count}"
  fi
done

rls_missing="$(psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_ADMIN_USER" -d "$CHECK_DB" -tAc \
  "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('tenants','branches','user_memberships','membership_permissions','invitations','sessions','settings','audit_events','outbox_events','file_objects') AND NOT c.relrowsecurity")"
if [[ "$rls_missing" != "0" ]]; then
  echo "FAIL: ${rls_missing} tenant-scoped table(s) missing RLS after restore!" >&2
  exit 1
fi

end_ts="$(date +%s)"
echo "Restore drill PASSED in $(( end_ts - start_ts ))s (RLS verified on all 10 tenant-scoped tables)."
