#!/usr/bin/env bash
# Starts a native local Redis server on Linux (no Docker).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REDIS_HOST="${REDIS_HOST:-127.0.0.1}"
REDIS_PORT="${REDIS_PORT:-6379}"
DATA_DIR="${ROOT_DIR}/data/redis"
FOREGROUND=false

for arg in "$@"; do
  case "$arg" in
    --foreground) FOREGROUND=true ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

command -v redis-server >/dev/null 2>&1 || {
  echo "ERROR: redis-server is not installed (e.g. sudo apt install redis-server)." >&2
  exit 1
}

if command -v redis-cli >/dev/null 2>&1 && redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" ping >/dev/null 2>&1; then
  echo "Redis is already running at ${REDIS_HOST}:${REDIS_PORT}"
  exit 0
fi

mkdir -p "$DATA_DIR"

if [[ "$FOREGROUND" == "true" ]]; then
  exec redis-server \
    --bind "$REDIS_HOST" \
    --port "$REDIS_PORT" \
    --dir "$DATA_DIR" \
    --appendonly no \
    --save ""
fi

redis-server \
  --bind "$REDIS_HOST" \
  --port "$REDIS_PORT" \
  --dir "$DATA_DIR" \
  --pidfile "${DATA_DIR}/redis-${REDIS_PORT}.pid" \
  --logfile "${DATA_DIR}/redis-${REDIS_PORT}.log" \
  --daemonize yes \
  --appendonly no \
  --save ""

echo "Started redis-server at ${REDIS_HOST}:${REDIS_PORT} (log: ${DATA_DIR}/redis-${REDIS_PORT}.log)"
