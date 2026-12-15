#!/usr/bin/env bash
# Backup-before-migration: no migration runs unless a fresh backup was just published and verified.
#   mj-migrate-safe.sh --config FILE --app-dir /opt/moneyjungle/backend --env-file /etc/moneyjungle/backend.env [--apply] [--allow-partial]
# Without --apply it stops after the backup and shows the pending migrations (dry run).
# Stop the API first (systemctl stop moneyjungle) so nothing is written between the backup and the migration.
set -Eeuo pipefail
MJ_TOOL=mj-migrate-safe
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
CONF=""; APP=""; ENVF=""; APPLY=0; PARTIAL_OK=0
while [ $# -gt 0 ]; do case "$1" in
  --config) CONF=$2; shift 2;; --app-dir) APP=$2; shift 2;; --env-file) ENVF=$2; shift 2;;
  --apply) APPLY=1; shift;; --allow-partial) PARTIAL_OK=1; shift;; *) mj_die "unknown argument $1";; esac; done
mj_load_config "$CONF"
[ -d "$APP" ] && [ -r "$ENVF" ] || mj_die "--app-dir and a readable --env-file are required"

RC=0; "$HERE/mj-backup.sh" --config "$CONF" || RC=$?
case "$RC" in 0) ;; 2) [ "$PARTIAL_OK" = 1 ] || mj_die "backup is PARTIAL — not migrating (use --allow-partial to accept a database-only backup)";;
  *) mj_die "backup failed (exit $RC) — not migrating";; esac
LATEST=$(mj_published "$(realpath "$BACKUP_ROOT")" | sed -n 1p)
VRC=0; "$HERE/mj-backup-verify.sh" --backup "$BACKUP_ROOT/$LATEST" --config "$CONF" || VRC=$?
[ "$VRC" = 0 ] || { [ "$VRC" = 2 ] && [ "$PARTIAL_OK" = 1 ]; } || mj_die "backup $LATEST did not verify — not migrating"
mj_log "pre-migration backup $LATEST verified"

# The API's own environment, read as KEY=value lines (never executed as shell).
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in ''|'#'*) continue;; esac
  if [[ "$line" =~ ^[A-Z_][A-Z0-9_]*= ]]; then export "${line%%=*}=${line#*=}"; fi
done <"$ENVF"
cd "$APP"
npx prisma migrate status || true
if [ "$APPLY" != 1 ]; then mj_log "dry run — no migration applied (add --apply)"; exit 0; fi
npx prisma migrate deploy
npx prisma migrate status
mj_log "migrations applied after backup $LATEST; to undo, restore that backup (see docs/backup-and-recovery.md)"
