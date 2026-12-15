#!/usr/bin/env bash
# Retention: keeps the newest backup of each of the last KEEP_DAILY days, KEEP_WEEKLY ISO weeks and KEEP_MONTHLY
# months, and always the newest FULL backup. Only published backups (a backup-id name with COMPLETE) are ever
# considered; staging directories, unknown names and anything incomplete are left for a person to look at.
#   mj-backup-prune.sh --config FILE            dry run: prints what it would keep and delete
#   mj-backup-prune.sh --config FILE --apply    deletes the backups the dry run lists
set -Eeuo pipefail
MJ_TOOL=mj-backup-prune
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
CONF=""; APPLY=0
while [ $# -gt 0 ]; do case "$1" in --config) CONF=$2; shift 2;; --apply) APPLY=1; shift;; *) mj_die "unknown argument $1";; esac; done
mj_load_config "$CONF"
# Deleting is allowed only once a verified off-site copy exists; until the config says so, --apply is refused.
if [ "$APPLY" = 1 ] && [ "${ALLOW_DESTRUCTIVE_RETENTION:-no}" != yes ]; then
  mj_die "refusing to delete: ALLOW_DESTRUCTIVE_RETENTION is not 'yes' (set it only after the off-site copy is verified)"
fi
[[ "$KEEP_DAILY$KEEP_WEEKLY$KEEP_MONTHLY" =~ ^[0-9]+$ ]] && [ "$KEEP_DAILY" -ge 1 ] || mj_die "retention counts must be whole numbers, KEEP_DAILY at least 1"
ROOT=$(realpath "$BACKUP_ROOT")
exec 9>>"$ROOT/.lock"
flock -n 9 || { mj_log "a backup is running — not pruning now"; exit 75; }

IDS=$(mj_published "$ROOT")
[ -n "$IDS" ] || { mj_log "no published backups"; exit 0; }
declare -A KEEP=() SEEN_D=() SEEN_W=() SEEN_M=()
nd=0; nw=0; nm=0; newest_full=""
for id in $IDS; do
  day=${id:0:8}; ymd="${day:0:4}-${day:4:2}-${day:6:2}"
  week=$(date -u -d "$ymd" +%G-W%V); month=${day:0:6}
  if [ -z "${SEEN_D[$day]:-}" ]; then SEEN_D[$day]=1; nd=$((nd + 1)); if [ "$nd" -le "$KEEP_DAILY" ]; then KEEP[$id]+="daily "; fi; fi
  if [ -z "${SEEN_W[$week]:-}" ]; then SEEN_W[$week]=1; nw=$((nw + 1)); if [ "$nw" -le "$KEEP_WEEKLY" ]; then KEEP[$id]+="weekly "; fi; fi
  if [ -z "${SEEN_M[$month]:-}" ]; then SEEN_M[$month]=1; nm=$((nm + 1)); if [ "$nm" -le "$KEEP_MONTHLY" ]; then KEEP[$id]+="monthly "; fi; fi
  if [ -z "$newest_full" ] && grep -qx 'status=FULL' "$ROOT/$id/STATUS" 2>/dev/null; then newest_full=$id; KEEP[$id]+="newest-full "; fi
done
del=0; kept=0
for id in $IDS; do
  if [ -n "${KEEP[$id]:-}" ]; then kept=$((kept + 1)); echo "keep   $id (${KEEP[$id]% })"; continue; fi
  del=$((del + 1))
  if [ "$APPLY" = 1 ]; then mj_safe_rm "$ROOT/$id" "^$ROOT/[0-9]{8}T[0-9]{6}Z$" && echo "delete $id (deleted)"
  else echo "delete $id (dry run — nothing deleted)"; fi
done
for d in "$ROOT"/.inprogress-* "$ROOT"/*; do
  [ -e "$d" ] || continue; n=${d##*/}
  if ! [[ "$n" =~ $MJ_ID_RE ]] || [ ! -f "$d/COMPLETE" ]; then echo "skip   $n (not a published backup — left for review)"; fi
done
mj_log "kept=$kept $([ "$APPLY" = 1 ] && echo deleted || echo would-delete)=$del"
