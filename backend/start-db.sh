#!/usr/bin/env bash
set -euo pipefail
# Starts the local user-level MariaDB instance (port 3307, no sudo needed).
# Data lives in ~/finance-db. Safe to run repeatedly — exits if already up.
# No password ever appears in a process's arguments: liveness is a passwordless ping, and the authenticated check reads
# the password from an option file handed over on a private file descriptor.

DB_DIR="$HOME/finance-db"
SOCK="$DB_DIR/mariadb.sock"
PID_FILE="$DB_DIR/mariadb.pid"

# Credentials come from backend/.env — never hard-coded here, since this file is
# committed. DATABASE_URL is the single source (mysql://user:password@host:port/db).
ENV_FILE="$(dirname "$0")/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "backend/.env not found — copy .env.example and set DATABASE_URL" >&2
  exit 1
fi
DB_URL="$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"')"
DB_USER="$(printf '%s' "$DB_URL" | sed -E 's|^mysql://([^:]+):.*|\1|')"
DB_PASS="$(printf '%s' "$DB_URL" | sed -E 's|^mysql://[^:]+:([^@]*)@.*|\1|')"
DB_NAME="$(printf '%s' "$DB_URL" | sed -E 's|.*/([^/?]+)(\?.*)?$|\1|')"

# Process availability: the server answers at all. mysqladmin ping succeeds even when access is denied, so it needs
# no credentials.
alive() {
  mysqladmin --no-defaults --connect-timeout=2 --protocol=socket -S "$SOCK" ping >/dev/null 2>&1 \
    || mysqladmin --no-defaults --connect-timeout=2 --protocol=tcp -h 127.0.0.1 -P 3307 ping >/dev/null 2>&1
}
# Application readiness: the app's own account can log in and use its database. printf is a shell builtin, so the
# password reaches mysql through a pipe, never through argv or the environment.
app_ready() {
  local p=${DB_PASS//\\/\\\\}; p=${p//\"/\\\"}   # quoted option value: '#' and spaces stay part of the password
  mysql --defaults-extra-file=<(printf '[client]\nuser=%s\npassword="%s"\n' "$DB_USER" "$p") \
    --protocol=tcp -h 127.0.0.1 -P 3307 --connect-timeout=2 -e "SELECT 1" "$DB_NAME" >/dev/null 2>&1
}

if alive; then
  if app_ready; then echo "MariaDB (3307) already running ✔ (application login OK)"; exit 0; fi
  echo "MariaDB (3307) is running, but the application login from backend/.env fails — check DATABASE_URL" >&2
  exit 2
fi
# Never start a second server on the same data directory.
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "A MariaDB process (pid $(cat "$PID_FILE")) owns $DB_DIR/data but does not answer — not starting another" >&2
  exit 1
fi

/usr/sbin/mariadbd \
  --datadir="$DB_DIR/data" \
  --port=3307 \
  --socket="$SOCK" \
  --pid-file="$PID_FILE" \
  --bind-address=127.0.0.1 \
  >> "$DB_DIR/mariadb.log" 2>&1 &

for i in $(seq 1 30); do
  if alive; then
    if app_ready; then echo "MariaDB (3307) started ✔ (application login OK)"; exit 0; fi
    echo "MariaDB (3307) started, but the application login from backend/.env fails — check DATABASE_URL" >&2
    exit 2
  fi
  sleep 1
done

echo "MariaDB failed to start — check $DB_DIR/mariadb.log"
exit 1
