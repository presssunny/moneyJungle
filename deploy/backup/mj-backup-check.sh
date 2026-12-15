#!/usr/bin/env bash
# Stale-backup monitor: the newest published backup must be younger than MAX_AGE_HOURS, structurally valid, FULL,
# and no staging directory may be left behind by a crashed run. Exit 1 on any problem (systemd then notifies).
#   mj-backup-check.sh --config FILE
set -Eeuo pipefail
MJ_TOOL=mj-backup-check
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
[ "${1:-}" = --config ] || mj_die "usage: mj-backup-check.sh --config FILE"
mj_load_config "$2"
ROOT=$(realpath "$BACKUP_ROOT")
PROBLEMS=()
LATEST=$(mj_published "$ROOT" | sed -n 1p)
if [ -z "$LATEST" ]; then PROBLEMS+=("no published backup")
else
  T=$(date -u -d "${LATEST:0:4}-${LATEST:4:2}-${LATEST:6:2}T${LATEST:9:2}:${LATEST:11:2}:${LATEST:13:2}Z" +%s)
  AGE=$(( ($(date -u +%s) - T) / 3600 ))
  [ "$AGE" -lt "$MAX_AGE_HOURS" ] || PROBLEMS+=("newest backup $LATEST is ${AGE} h old (limit ${MAX_AGE_HOURS} h)")
  RC=0; "$HERE/mj-backup-verify.sh" --backup "$ROOT/$LATEST" --config "$2" 2>/dev/null || RC=$?
  case "$RC" in 0) ;; 2) PROBLEMS+=("newest backup $LATEST is PARTIAL — documents not fully recoverable");; *) PROBLEMS+=("newest backup $LATEST failed verification");; esac
fi
for d in "$ROOT"/.inprogress-*; do
  [ -d "$d" ] || continue
  [ $(( $(date +%s) - $(stat -c %Y "$d") )) -lt 21600 ] || PROBLEMS+=("stale staging directory ${d##*/} (a crashed run?)")
done
if [ ${#PROBLEMS[@]} = 0 ]; then mj_log "OK: newest backup $LATEST, FULL, ${AGE} h old"; exit 0; fi
for p in "${PROBLEMS[@]}"; do mj_log "PROBLEM: $p"; done
exit 1
