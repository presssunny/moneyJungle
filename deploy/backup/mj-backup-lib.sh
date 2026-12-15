# Shared helpers for the Money Jungle backup tools. Sourced, never executed.
# Every helper fails closed: a SQL error, an empty answer or an unexpected path stops the caller.

MJ_FORMAT=1
MJ_ID_RE='^[0-9]{8}T[0-9]{6}Z$'

mj_log() { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${MJ_TOOL:-mj-backup}" "$*" >&2; }
mj_die() { mj_log "ERROR: $*"; exit "${2:-1}"; }

# The config is shell syntax, so it must not be writable by anyone but its owner.
mj_load_config() {
  local f=$1
  [ -n "$f" ] && [ -f "$f" ] || mj_die "config file not found: ${f:-<none>}"
  local mode; mode=$(stat -c '%a' "$f")
  case "$mode" in *[2367]?|*?[2367]) mj_die "config $f is group/world writable ($mode)";; esac
  # shellcheck disable=SC1090
  . "$f"
  : "${BACKUP_ROOT:?}" "${DB_DEFAULTS_FILE:?}" "${DB_NAME:?}" "${DOCUMENT_STORAGE_DIR:?}" "${GPG_RECIPIENT_FILE:?}" "${GPG_RECIPIENT_FINGERPRINT:?}"
  MARIADBD=${MARIADBD:-/usr/sbin/mariadbd}
  MARIADB_INSTALL_DB=${MARIADB_INSTALL_DB:-mariadb-install-db}
  WORK_PARENT=${WORK_PARENT:-/var/tmp}
  KEEP_DAILY=${KEEP_DAILY:-14}; KEEP_WEEKLY=${KEEP_WEEKLY:-8}; KEEP_MONTHLY=${KEEP_MONTHLY:-12}
  MAX_AGE_HOURS=${MAX_AGE_HOURS:-26}
  NOTIFY_COMMAND=${NOTIFY_COMMAND:-}
  case "$BACKUP_ROOT$DOCUMENT_STORAGE_DIR$WORK_PARENT" in *..*) mj_die "paths must not contain '..'";; esac
  case "$BACKUP_ROOT" in /*) ;; *) mj_die "BACKUP_ROOT must be absolute";; esac
  case "$DOCUMENT_STORAGE_DIR" in /*) ;; *) mj_die "DOCUMENT_STORAGE_DIR must be absolute";; esac
  [[ "$DB_NAME" =~ ^[A-Za-z0-9_]+$ ]] || mj_die "DB_NAME has unexpected characters"
}

mj_require() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || mj_die "missing tool: $c"; done; }

# A private directory under a parent, by exact name pattern; returns its canonical path.
mj_mktemp_dir() {
  local parent=$1 prefix=$2 d
  d=$(mktemp -d "$parent/$prefix.XXXXXX") || mj_die "mktemp failed under $parent"
  chmod 700 "$d"; realpath "$d"
}
# Removes a directory only if its canonical path still matches the expected pattern.
mj_safe_rm() {
  local d=$1 re=$2 real
  [ -e "$d" ] || return 0
  real=$(realpath "$d") || return 1
  [[ "$real" =~ $re ]] || { mj_log "refusing to remove unexpected path $real"; return 1; }
  rm -rf -- "$real"
}

# ---- an ephemeral MariaDB instance: own datadir, socket, pid; no TCP unless a port is given ----
MJ_EPH_PID=""; MJ_EPH_DIR=""
mj_eph_start() { # dir [port]
  MJ_EPH_DIR=$1; local port=${2:-}
  mkdir -p "$MJ_EPH_DIR/data" "$MJ_EPH_DIR/tmp"
  "$MARIADB_INSTALL_DB" --no-defaults --basedir=/usr --datadir="$MJ_EPH_DIR/data" --auth-root-authentication-method=normal \
    --skip-test-db >"$MJ_EPH_DIR/install.log" 2>&1 || mj_die "mariadb-install-db failed"
  local net=(--skip-networking)
  [ -n "$port" ] && net=(--port="$port" --bind-address=127.0.0.1)
  "$MARIADBD" --no-defaults --datadir="$MJ_EPH_DIR/data" --socket="$MJ_EPH_DIR/s.sock" "${net[@]}" \
    --pid-file="$MJ_EPH_DIR/s.pid" --tmpdir="$MJ_EPH_DIR/tmp" --log-error="$MJ_EPH_DIR/error.log" --skip-log-bin \
    --innodb-buffer-pool-size=64M >/dev/null 2>&1 &
  MJ_EPH_PID=$!
  local i; for i in $(seq 1 60); do
    MYSQL_PWD="${MJ_EPH_PW:-}" mysqladmin --no-defaults -S "$MJ_EPH_DIR/s.sock" -uroot ping >/dev/null 2>&1 && return 0
    kill -0 "$MJ_EPH_PID" 2>/dev/null || break; sleep 1; done
  mj_die "ephemeral MariaDB did not start"
}
mj_eph_owned() { [ -n "$MJ_EPH_PID" ] && kill -0 "$MJ_EPH_PID" 2>/dev/null && tr '\0' ' ' <"/proc/$MJ_EPH_PID/cmdline" | grep -q -- "--datadir=$MJ_EPH_DIR/data"; }
mj_eph_stop() {
  mj_eph_owned || { MJ_EPH_PID=""; return 0; }
  MYSQL_PWD="${MJ_EPH_PW:-}" mysqladmin --no-defaults -S "$MJ_EPH_DIR/s.sock" -uroot shutdown >/dev/null 2>&1 || true
  local i; for i in $(seq 1 30); do kill -0 "$MJ_EPH_PID" 2>/dev/null || break; sleep 1; done
  mj_eph_owned && kill -TERM "$MJ_EPH_PID" && sleep 3
  MJ_EPH_PID=""
}
# SQL against the ephemeral instance's database $MJ_SQL_DB. Fails on error or an empty answer.
mj_sql() {
  local out
  out=$(MYSQL_PWD="${MJ_EPH_PW:-}" mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot -N -B "$MJ_SQL_DB" -e "$1" 2>&1) \
    || mj_die "SQL failed: $(printf '%s' "$out" | head -1 | cut -c1-120)"
  [ -n "$out" ] || mj_die "SQL returned nothing"
  printf '%s\n' "$out"
}
mj_has_table() { [ "$(mj_sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='$1';")" = 1 ]; }

# The database half of the manifest, computed from a loaded snapshot. Deterministic for identical data:
# every table's full contents are hashed (sorted, byte-exact client output); amounts, cards and orphans are spelled out.
mj_manifest_db() {
  local tables t rows h sums fks line ct cc pt pc n
  tables=$(mj_sql "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name;")
  printf 'tables %s\n' "$(printf '%s\n' "$tables" | wc -l)"
  if mj_has_table _prisma_migrations; then
    mj_sql "SELECT CONCAT('migrations applied=',COUNT(*),' unfinished=',SUM(finished_at IS NULL),' rolled_back=',SUM(rolled_back_at IS NOT NULL),' last=',IFNULL(MAX(migration_name),'-')) FROM _prisma_migrations;"
  fi
  for t in $tables; do
    rows=$(mj_sql "SELECT COUNT(*) FROM \`$t\`;")
    h=$(MYSQL_PWD="${MJ_EPH_PW:-}" mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot -N -B --quick "$MJ_SQL_DB" -e "SELECT * FROM \`$t\`;" | LC_ALL=C sort | sha256sum | cut -d' ' -f1)
    [ ${#h} = 64 ] || mj_die "hash failed for $t"
    printf 'table %s rows=%s sha256=%s\n' "$t" "$rows" "$h"
  done
  sums=$(mj_sql "SELECT CONCAT_WS('|',table_name,column_name) FROM information_schema.columns WHERE table_schema=DATABASE() AND column_name IN ('amount','current_balance') ORDER BY table_name,column_name;")
  for line in $sums; do
    mj_sql "SELECT CONCAT('sum ${line%%|*}.${line##*|}=',IFNULL(SUM(\`${line##*|}\`),0)) FROM \`${line%%|*}\`;"
  done
  if mj_has_table credit_cards && mj_has_table credit_transactions; then
    n=$(mj_sql "SELECT COUNT(*) FROM credit_cards;")
    [ "$n" = 0 ] || mj_sql "SELECT CONCAT('card id=',c.id,' user=',c.user_id,' tx=',(SELECT COUNT(*) FROM credit_transactions t WHERE t.card_id=c.id)) FROM credit_cards c ORDER BY c.id;"
  fi
  fks=$(mj_sql "SELECT CONCAT_WS('|',table_name,column_name,referenced_table_name,referenced_column_name) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND referenced_table_name IS NOT NULL UNION ALL SELECT 'none' ORDER BY 1;")
  for line in $fks; do
    [ "$line" = none ] && continue
    IFS='|' read -r ct cc pt pc <<<"$line"
    mj_sql "SELECT CONCAT('orphans $ct.$cc->$pt=',COUNT(*)) FROM \`$ct\` c LEFT JOIN \`$pt\` p ON p.\`$pc\`=c.\`$cc\` WHERE c.\`$cc\` IS NOT NULL AND p.\`$pc\` IS NULL;"
  done
}

# Document references in the loaded snapshot: "<relative path>\t<sha256>", unique, sorted.
mj_doc_refs() {
  # Two columns: the client separates them with a real tab (a tab inside a value would be escaped, never split).
  local parts=()
  if mj_has_table documents; then parts+=("SELECT storage_path, file_hash FROM documents WHERE storage_path IS NOT NULL"); fi
  if mj_has_table import_sessions; then parts+=("SELECT storage_path, file_hash FROM import_sessions"); fi
  [ ${#parts[@]} -gt 0 ] || return 0
  local q=${parts[0]}
  if [ ${#parts[@]} -gt 1 ]; then q="$q UNION ${parts[1]}"; fi
  MYSQL_PWD="${MJ_EPH_PW:-}" mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot -N -B "$MJ_SQL_DB" -e "$q;" | LC_ALL=C sort -u
}
# A stored path is safe when it is relative and has no '..' segment that could climb out of the storage root.
mj_safe_rel() { case "$1" in ''|/*|..|../*|*/..|*/../*|*$'\n'*) return 1;; esac; return 0; }

# ---- GnuPG isolation ----
# On a systemd host, keyboxd/gpg-agent/dirmngr listen on DEFAULT sockets (/run/user/<uid>/gnupg/S.*). Anything that
# reaches one of them makes systemd start the daemon with the user manager's environment — the real home — whatever
# HOME or GNUPGHOME this process sets (M9.4 R1). So every GnuPG call here:
#   - runs through mj_gpg_exec, which passes --homedir and GNUPGHOME with the SAME canonical private path, refuses
#     the default home, and refuses a home whose agent socket would be a default socket;
#   - for public-key work (show-keys, encrypt, list-packets) uses --no-keyring --no-autostart, so no daemon starts;
#   - starts at most one gpg-agent (decryption), in the private home, and stops only that agent, found by its
#     own --homedir, through its own socket (KILLAGENT). Never gpgconf --kill, never keyboxd/dirmngr, never "all".
# The real GnuPG home(s) and the set of default-home daemons are checked after every call; any change is a hard failure.
MJ_UID=$(id -u)
MJ_PROTECTED_GNUPG=()
for _h in "$(getent passwd "$MJ_UID" | cut -d: -f6)" "${HOME:-}"; do [ -z "$_h" ] || MJ_PROTECTED_GNUPG+=("$_h/.gnupg"); done
[ -z "${GNUPGHOME:-}" ] || MJ_PROTECTED_GNUPG+=("$GNUPGHOME")
unset _h GNUPGHOME GPG_AGENT_INFO
MJ_DEFAULT_SOCKDIR=/run/user/$MJ_UID/gnupg
MJ_REAL_GNUPG=${MJ_PROTECTED_GNUPG[0]:-/nonexistent/.gnupg}
mj_gnupg_state() { # metadata only (names, inodes, sizes, times) — never key contents
  local h
  for h in "${MJ_PROTECTED_GNUPG[@]}"; do
    if [ -e "$h" ] || [ -L "$h" ]; then printf '%s present %s\n' "$h" "$( { stat -c '%i %Y %h' "$h"; find "$h" -mindepth 1 -printf '%P %i %s %T@\n' 2>/dev/null | LC_ALL=C sort; } | sha256sum | cut -c1-16)"
    else printf '%s absent\n' "$h"; fi
  done
}
mj_default_gpg_daemons() { # gpg-agent/keyboxd/dirmngr of this user started WITHOUT --homedir, i.e. on the default home
  local p c
  for p in $(pgrep -u "$MJ_UID" -x 'gpg-agent|keyboxd|dirmngr' || true); do
    c=$(tr '\0' '\n' <"/proc/$p/cmdline" 2>/dev/null) || continue
    [ -n "$c" ] || continue
    grep -qx -- '--homedir' <<<"$c" || echo "$p"
  done | LC_ALL=C sort
  return 0
}
MJ_GNUPG_STATE_AT_START=$(mj_gnupg_state)
MJ_DEFAULT_DAEMONS_AT_START=$(mj_default_gpg_daemons)
MJ_GPG_BREACH=0
mj_gpg_check_real() { # where — 0 when the real home(s) and default daemons are exactly as at start
  local now new
  now=$(mj_gnupg_state); new=$(comm -13 <(printf '%s\n' "$MJ_DEFAULT_DAEMONS_AT_START") <(printf '%s\n' "$(mj_default_gpg_daemons)") | grep . || true)
  [ "$now" = "$MJ_GNUPG_STATE_AT_START" ] && [ -z "$new" ] && return 0
  MJ_GPG_BREACH=1
  [ "$now" = "$MJ_GNUPG_STATE_AT_START" ] || mj_log "ERROR: the real GnuPG home changed after: $1"
  [ -z "$new" ] || mj_log "ERROR: a default-home GnuPG daemon appeared after: $1 (pid $(tr '\n' ' ' <<<"$new"))"
  return 1
}
# A private temporary home: non-empty, absolute, canonical (no symlink anywhere), ours, mode 700, outside and not
# containing any protected home, and not configured for keyboxd (only gpg-agent may ever start).
mj_gpg_home_ok() {
  local d=${1:-} real p pr
  [ -n "$d" ] || { mj_log "GnuPG home is empty"; return 1; }
  case "$d" in /*) ;; *) mj_log "GnuPG home must be absolute: $d"; return 1;; esac
  [ -d "$d" ] && [ ! -L "$d" ] || { mj_log "GnuPG home is not a directory: $d"; return 1; }
  real=$(realpath -e -- "$d") && [ "$real" = "$d" ] || { mj_log "GnuPG home is not canonical: $d (pass ${real:-?})"; return 1; }
  [ "$(stat -c '%u %a' -- "$d")" = "$MJ_UID 700" ] || { mj_log "GnuPG home must be owned by uid $MJ_UID with mode 700: $d"; return 1; }
  for p in "${MJ_PROTECTED_GNUPG[@]}" "$MJ_DEFAULT_SOCKDIR"; do
    pr=$(realpath -m -- "$p")
    case "$real/" in "$pr/"*) mj_log "refusing a GnuPG home inside the real home or default socket dir: $d"; return 1;; esac
    case "$pr/" in "$real/"*) mj_log "refusing a GnuPG home that contains the real home: $d"; return 1;; esac
  done
  if [ -e "$d/common.conf" ] && grep -qE '^[[:space:]]*use-keyboxd' "$d/common.conf"; then mj_log "GnuPG home $d is set up for keyboxd — refused"; return 1; fi
  [ ! -e "$d/public-keys.d" ] || { mj_log "GnuPG home $d holds a keyboxd database — refused"; return 1; }
  return 0
}
declare -A MJ_GPG_SOCKDIR=()
# The agent socket of a home must be private: in the home itself or in a per-home d.* folder — never a default socket.
mj_gpg_sock_ok() { # home fakehome
  local s
  [ -n "${MJ_GPG_SOCKDIR[$1]:-}" ] && return 0
  s=$(env -u GPG_AGENT_INFO HOME="$2" GNUPGHOME="$1" gpgconf --homedir "$1" --list-dirs agent-socket 2>/dev/null) || { mj_log "cannot resolve the agent socket of $1"; return 1; }
  case "$s" in
    "$1"/S.gpg-agent|"$MJ_DEFAULT_SOCKDIR"/d.*/S.gpg-agent) MJ_GPG_SOCKDIR[$1]=${s%/S.gpg-agent}; return 0;;
    *) mj_log "refusing: the agent socket of $1 would be $s"; return 1;;
  esac
}
mj_gpg_exec() { # home fakehome tool args... — never exits; returns 1 on refusal, tool failure or isolation breach
  local gh=$1 fh=$2 tool=$3 rc=0; shift 3
  case "$tool" in gpg|gpg-connect-agent) ;; *) mj_log "unexpected GnuPG tool: $tool"; return 1;; esac
  mj_gpg_home_ok "$gh" || return 1
  mkdir -p -m 700 -- "$fh" || return 1
  mj_gpg_sock_ok "$gh" "$fh" || { mj_gpg_check_real "socket lookup for $gh" || true; return 1; }
  env -u GPG_AGENT_INFO HOME="$fh" GNUPGHOME="$gh" "$tool" --homedir "$gh" "$@" || rc=$?
  mj_gpg_check_real "$tool ${1:-}" || rc=1
  return "$rc"
}
mj_gpg_breach_stop() { [ "$MJ_GPG_BREACH" = 0 ] || mj_die "GnuPG isolation breached — stopping"; }
# Public-key work only: no keyring, no daemon.
mj_gpg() { local rc=0; mj_gpg_exec "$MJ_GNUPGHOME" "$MJ_GNUPGHOME.home" gpg --batch --no-tty --quiet --no-keyring --no-autostart "$@" || rc=$?; mj_gpg_breach_stop; return "$rc"; }
# Decryption with the operator-supplied private home (starts that home's gpg-agent; mj_gpg_stop_home stops it).
mj_gpg_decrypt() { # keyhome fakehome in out
  local rc=0
  if [ -t 0 ]; then mj_gpg_exec "$1" "$2" gpg --quiet --output "$4" --decrypt "$3" || rc=$?
  else mj_gpg_exec "$1" "$2" gpg --batch --no-tty --quiet --pinentry-mode loopback --passphrase-fd 3 --output "$4" --decrypt "$3" 3</dev/null || rc=$?; fi
  mj_gpg_breach_stop; return "$rc"
}
mj_gpg_home_daemons() { # home names... -> pids of those daemons whose command line has "--homedir <home>"
  local h=$1 p; shift
  for p in $(pgrep -u "$MJ_UID" -x "$(IFS='|'; echo "$*")" || true); do
    tr '\0' '\n' <"/proc/$p/cmdline" 2>/dev/null | awk -v h="$h" 'prev=="--homedir" && $0==h {f=1} {prev=$0} END {exit !f}' && echo "$p"
  done
  return 0
}
# Stops only THIS home's gpg-agent, then removes this home's socket folder with rmdir if it is empty.
# Returns 1 if anything is left behind or the real home changed; never kills another home's processes.
mj_gpg_stop_home() { # home fakehome
  local gh=${1:-} fh=${2:-} rc=0 pids i other sd
  [ -n "$gh" ] && [ -d "$gh" ] || return 0
  mj_gpg_home_ok "$gh" || return 1
  mj_gpg_sock_ok "$gh" "$fh" || true; sd=${MJ_GPG_SOCKDIR[$gh]:-}
  pids=$(mj_gpg_home_daemons "$gh" gpg-agent)
  if [ -n "$pids" ]; then
    mj_gpg_exec "$gh" "$fh" gpg-connect-agent --no-autostart KILLAGENT /bye >/dev/null 2>&1 || true
    for i in $(seq 1 50); do [ -z "$(mj_gpg_home_daemons "$gh" gpg-agent)" ] && break; sleep 0.1; done
    for i in $(mj_gpg_home_daemons "$gh" gpg-agent); do kill -TERM "$i" 2>/dev/null || true; done   # re-verified pids only
    sleep 0.5
    [ -z "$(mj_gpg_home_daemons "$gh" gpg-agent)" ] || { mj_log "WARNING: gpg-agent of $gh is still running"; rc=1; }
  fi
  other=$(mj_gpg_home_daemons "$gh" keyboxd dirmngr scdaemon)
  [ -z "$other" ] || { mj_log "ERROR: unexpected GnuPG daemons for $gh: $(tr '\n' ' ' <<<"$other") (left running)"; rc=1; }
  if [ -n "$sd" ] && [ "$sd" != "$gh" ] && [[ "$sd" == "$MJ_DEFAULT_SOCKDIR"/d.* ]] && [ -d "$sd" ] && [ ! -L "$sd" ]; then
    if [ -z "$(find "$sd" -mindepth 1 -print -quit)" ]; then rmdir -- "$sd" || rc=1
    else mj_log "WARNING: socket folder $sd is not empty — left in place"; rc=1; fi
  fi
  mj_gpg_check_real "stopping $gh" || rc=1
  return "$rc"
}
mj_gpg_kill() { # end of run: stop the public-key home and confirm the real home is untouched
  local rc=0
  [ -z "${MJ_GNUPGHOME:-}" ] || mj_gpg_stop_home "$MJ_GNUPGHOME" "$MJ_GNUPGHOME.home" || rc=1
  mj_gpg_check_real "end of run" || rc=1
  return "$rc"
}
# Key ids a file is encrypted to, read from its packets — needs no private key.
mj_gpg_recipients() { { mj_gpg --list-only --list-packets "$1" 2>&1 || true; } | grep -oE 'keyid [0-9A-F]{16}' | cut -d' ' -f2 | sort -u; }

# A published backup: its name is a backup id, COMPLETE exists, and it is not a staging directory.
mj_published() { # root -> ids, newest first
  local d
  for d in "$1"/*/; do
    d=${d%/}; d=${d##*/}
    if [[ "$d" =~ $MJ_ID_RE ]] && [ -f "$1/$d/COMPLETE" ]; then printf '%s\n' "$d"; fi
  done | sort -r
}
