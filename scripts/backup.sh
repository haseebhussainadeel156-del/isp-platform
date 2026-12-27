#!/usr/bin/env bash
# Creates a timestamped custom-format PostgreSQL backup, writes SHA-256 manifest,
# and prunes backups older than RETENTION_DAYS (Linux native, no Docker).
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./data/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
PG_URL="${ADMIN_DATABASE_URL:-${DATABASE_URL:-}}"
CHECK_AGE_HOURS="${CHECK_AGE_HOURS:-}"

if [[ -n "$CHECK_AGE_HOURS" ]]; then
  latest="$(find "$BACKUP_DIR" -maxdepth 1 -name '*.dump' -type f -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -n1 | cut -d' ' -f2- || true)"
  if [[ -z "$latest" ]]; then
    echo "CRITICAL: No backup (.dump) files found in ${BACKUP_DIR}" >&2
    exit 2
  fi
  now_s="$(date +%s)"
  mtime_s="$(stat -c %Y "$latest")"
  age_h="$(( (now_s - mtime_s) / 3600 ))"
  echo "Latest backup: ${latest} (age: ${age_h}h, threshold: ${CHECK_AGE_HOURS}h)"
  if (( age_h > CHECK_AGE_HOURS )); then
    echo "CRITICAL: Backup is older than ${CHECK_AGE_HOURS}h!" >&2
    exit 2
  fi
  exit 0
fi

if [[ -z "$PG_URL" ]]; then
  echo "ERROR: Set ADMIN_DATABASE_URL (or DATABASE_URL) before running backup.sh." >&2
  exit 1
fi

command -v pg_dump >/dev/null 2>&1 || { echo "ERROR: pg_dump not installed." >&2; exit 1; }

mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
dump_file="${BACKUP_DIR}/isp_${stamp}.dump"

echo "==> Creating backup: ${dump_file}"
pg_dump --format=custom --no-owner --no-privileges --file="$dump_file" "$PG_URL"
sha256sum "$dump_file" > "${dump_file}.sha256"

echo "==> Pruning backups older than ${RETENTION_DAYS} days"
find "$BACKUP_DIR" -maxdepth 1 \( -name '*.dump' -o -name '*.dump.sha256' \) -type f -mtime "+${RETENTION_DAYS}" -delete

echo "Backup complete: ${dump_file}"
