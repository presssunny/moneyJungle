#!/usr/bin/env bash
# Failure notification hook, run by systemd OnFailure= (moneyjungle-backup-notify@.service).
#   mj-backup-notify.sh --config FILE EVENT
# Always writes to the system journal; with NOTIFY_COMMAND set in the config it also runs that program with
# two arguments: the event and a one-line message. The message names the unit and host only — never data.
set -Euo pipefail
MJ_TOOL=mj-backup-notify
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
[ "${1:-}" = --config ] && [ -n "${3:-}" ] || mj_die "usage: mj-backup-notify.sh --config FILE EVENT"
mj_load_config "$2"
EVENT=$3
[[ "$EVENT" =~ ^[A-Za-z0-9@._:-]{1,120}$ ]] || EVENT=unknown
MSG="Money Jungle backup alert on $(hostname -s): $EVENT failed at $(date -u +%Y-%m-%dT%H:%M:%SZ) — see: journalctl -u $EVENT"
command -v logger >/dev/null 2>&1 && logger -t moneyjungle-backup -p user.err -- "$MSG"
if [ -n "$NOTIFY_COMMAND" ]; then
  [ -x "$NOTIFY_COMMAND" ] || mj_die "NOTIFY_COMMAND is not an executable file"
  timeout 60 "$NOTIFY_COMMAND" "$EVENT" "$MSG" || mj_die "notification command failed"
fi
mj_log "notified: $EVENT"
