#!/usr/bin/env bash
# Restores one backup into a private, throwaway MariaDB instance and a private document folder, and proves it.
# Never touches the live database: the instance has its own datadir, socket and loopback port, and its identity is
# checked before every step.
#   mj-restore-drill.sh --backup DIR --gnupghome DIR --port PORT [--app-dir BACKEND_DIR] [--migrate] [--work-parent DIR]
# --app-dir also runs `prisma migrate status` and the money-integrity check (verifyMoney) against the drill database;
# --migrate applies pending migrations to the drill database only.
# Exit: 0 = recovered and every check passed · 1 = a check failed (the drill is still cleaned up).
set -Eeuo pipefail
umask 077
MJ_TOOL=mj-restore-drill
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
BK=""; KEYHOME=""; PORT=""; APP=""; MIGRATE=0; WPARENT=/tmp
while [ $# -gt 0 ]; do case "$1" in
  --backup) BK=$2; shift 2;; --gnupghome) KEYHOME=$2; shift 2;; --port) PORT=$2; shift 2;;
  --app-dir) APP=$2; shift 2;; --migrate) MIGRATE=1; shift;; --work-parent) WPARENT=$2; shift 2;;
  *) mj_die "unknown argument $1";; esac; done
[ -n "$BK" ] && [ -n "$KEYHOME" ] && [[ "$PORT" =~ ^[0-9]{4,5}$ ]] || mj_die "--backup, --gnupghome and --port are required"
[ "$PORT" != 3306 ] && [ "$PORT" != 3307 ] || mj_die "port $PORT is reserved for a real database"
mj_gpg_home_ok "$KEYHOME" || mj_die "--gnupghome must be a canonical private GnuPG home (mode 700, not the real ~/.gnupg)"
MARIADBD=${MARIADBD:-/usr/sbin/mariadbd}; MARIADB_INSTALL_DB=${MARIADB_INSTALL_DB:-mariadb-install-db}
mj_require mysql mysqladmin "$MARIADBD" "$MARIADB_INSTALL_DB" gpg gpgconf gpg-connect-agent tar gzip sha256sum ss realpath
BK=$(realpath "$BK"); ID=${BK##*/}; WPARENT=$(realpath "$WPARENT")
if ss -ltnH "sport = :$PORT" | grep -q .; then mj_die "port $PORT is in use"; fi

FAILS=0
check() { if [ "$1" = ok ]; then echo "  ✓ $2"; else echo "  ✗ $2"; FAILS=$((FAILS + 1)); fi; }
WORK=""; MJ_EPH_PW=""
cleanup() {
  local rc=$?
  trap - EXIT
  mj_eph_stop || true
  [ -z "$WORK" ] || mj_gpg_stop_home "$KEYHOME" "$WORK/keyhome.home" || { echo "ERROR: GnuPG isolation check failed"; rc=1; }
  mj_gpg_check_real "end of drill" || rc=1
  [ -z "$WORK" ] || mj_safe_rm "$WORK" "^$WPARENT/mj-restore-drill\.[A-Za-z0-9]{6}$" || echo "WARNING: could not remove $WORK"
  if ss -ltnH "sport = :$PORT" | grep -q .; then echo "WARNING: port $PORT still open"; else echo "cleanup: drill instance stopped, files removed, port $PORT closed"; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
T0=$(date +%s.%N)

echo "== 1. backup structure and encryption"
VRC=0; "$HERE/mj-backup-verify.sh" --backup "$BK" --gnupghome "$KEYHOME" || VRC=$?
case "$VRC" in 0) check ok "backup valid, status FULL";; 2) check ok "backup valid, status PARTIAL (documents incomplete)";; *) mj_die "backup is invalid — no restore";; esac

WORK=$(mj_mktemp_dir "$WPARENT" mj-restore-drill)
dec() { mj_gpg_decrypt "$KEYHOME" "$WORK/keyhome.home" "$1" "$2"; }
dec "$BK/payload.tar.gz.gpg" "$WORK/payload.tar.gz" 2>/dev/null || mj_die "decryption failed"
dec "$BK/manifest.txt.gpg" "$WORK/manifest.gpg.txt" 2>/dev/null || mj_die "manifest decryption failed"
mkdir -m 700 "$WORK/restored"
tar -C "$WORK/restored" -xzf "$WORK/payload.tar.gz" --no-same-owner --no-same-permissions || mj_die "extraction failed"
rm -f -- "$WORK/payload.tar.gz"
M=$WORK/restored/manifest.txt
cmp -s "$M" "$WORK/manifest.gpg.txt" && check ok "manifest inside the archive = separately encrypted manifest" || check fail "manifest copies differ"
WANT=$(sed -n 's/^dump sha256=\([0-9a-f]\{64\}\) .*/\1/p' "$M")
[ "$(sha256sum "$WORK/restored/db.sql" | cut -d' ' -f1)" = "$WANT" ] && check ok "dump checksum matches the manifest" || check fail "dump checksum differs"
if grep -qE '^(USE |CREATE DATABASE|DROP DATABASE)' "$WORK/restored/db.sql"; then mj_die "dump switches database — refusing to load"; fi

echo "== 2. database into a private instance (127.0.0.1:$PORT)"
mj_eph_start "$WORK/eph" "$PORT"
MJ_EPH_PW=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'); APP_PW=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot -e "ALTER USER root@localhost IDENTIFIED BY '$MJ_EPH_PW'; CREATE DATABASE restored CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE USER drill@'127.0.0.1' IDENTIFIED BY '$APP_PW'; GRANT ALL ON restored.* TO drill@'127.0.0.1';" \
  || mj_die "drill bootstrap failed"
MJ_SQL_DB=restored
identity() {
  local id; id=$(mj_sql "SELECT CONCAT(@@port,'|',@@datadir,'|',@@socket,'|',@@bind_address);")
  [ "$id" = "$PORT|$MJ_EPH_DIR/data/|$MJ_EPH_DIR/s.sock|127.0.0.1" ] || mj_die "drill instance identity mismatch before $1 — stopping"
}
identity load
L0=$(date +%s.%N)
MYSQL_PWD=$MJ_EPH_PW mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot restored <"$WORK/restored/db.sql" 2>"$WORK/load.err" \
  || mj_die "load failed: $(head -1 "$WORK/load.err" | cut -c1-160)"
L1=$(date +%s.%N)
check ok "dump loaded in $(awk "BEGIN{printf \"%.2f\", $L1-$L0}") s"

echo "== 3. database = captured snapshot"
identity validation
sed -n '/^--- database$/,/^--- documents$/p' "$M" | sed '1d;$d' >"$WORK/expected-db.txt"
mj_manifest_db >"$WORK/restored-db.txt"
if cmp -s "$WORK/expected-db.txt" "$WORK/restored-db.txt"; then
  check ok "every table's rows and contents, amounts, cards and links identical to the backup manifest ($(wc -l <"$WORK/expected-db.txt") lines)"
else check fail "restored database differs from the manifest in $(diff "$WORK/expected-db.txt" "$WORK/restored-db.txt" | grep -c '^[<>]' || true) lines"; fi
ORPH=$(grep '^orphans ' "$WORK/restored-db.txt" | grep -vc '=0$' || true)
[ "$ORPH" = 0 ] && check ok "no orphan records across $(grep -c '^orphans ' "$WORK/restored-db.txt" || true) foreign keys" || check fail "$ORPH foreign keys have orphan records"
CARDS=$(grep -c '^card id=' "$WORK/restored-db.txt" || true); CIDS=$(grep '^card id=' "$WORK/restored-db.txt" | cut -d' ' -f2 | sort -u | wc -l)
[ "$CARDS" = "$CIDS" ] && check ok "cards kept separate: $CARDS cards, $CIDS distinct ids, each with its own transactions" || check fail "card ids collapsed"

echo "== 4. documents"
DOCS=$WORK/restored/documents
mj_doc_refs >"$WORK/refs.tsv"
NREF=$(grep -c . "$WORK/refs.tsv" || true)
DOK=0; DMISS=0; DBAD=0
while IFS=$'\t' read -r rel hash; do
  [ -n "$rel" ] || continue
  if ! mj_safe_rel "$rel"; then DBAD=$((DBAD + 1)); continue; fi
  if [ ! -f "$DOCS/$rel" ]; then DMISS=$((DMISS + 1))
  elif [ "$(sha256sum "$DOCS/$rel" | cut -d' ' -f1)" = "$hash" ]; then DOK=$((DOK + 1)); else DBAD=$((DBAD + 1)); fi
done <"$WORK/refs.tsv"
EXP_MISS=$(grep -c '^doc \(missing\|unsafe\|mismatch\) ' "$M" || true)
[ "$(grep -c '^doc ' "$M" || true)" = "$NREF" ] && check ok "document references in the restored database = manifest ($NREF)" || check fail "reference count differs from manifest"
[ "$DBAD" = 0 ] && check ok "restored documents: $DOK present with matching SHA-256, $DMISS absent" || check fail "$DBAD restored documents have a wrong hash or unsafe path"
[ "$DMISS" = "$EXP_MISS" ] && check ok "absent documents are exactly those the manifest declared missing ($EXP_MISS)" || check fail "absent documents ($DMISS) differ from the manifest ($EXP_MISS)"
EXTRA=$(( $(find "$DOCS" -type f | wc -l) - DOK ))
[ "$EXTRA" = 0 ] && check ok "no unreferenced files in the archive" || check fail "$EXTRA unreferenced files in the archive"

if [ -n "$APP" ]; then
  echo "== 5. migrations and money integrity (application code, drill database only)"
  APP=$(realpath "$APP"); URL="mysql://drill:$APP_PW@127.0.0.1:$PORT/restored"
  url_identity() {
    local r; r=$(cd "$APP" && DATABASE_URL="$URL" npx ts-node -T -e 'const {prisma}=require("./src/config/database");prisma.$queryRawUnsafe("SELECT @@port AS p, @@datadir AS d, DATABASE() AS db").then(r=>{console.log(`${r[0].p}|${r[0].d}|${r[0].db}`);return prisma.$disconnect();}).catch(()=>{console.log("ERR");process.exit(1);});' 2>/dev/null | tail -1) || true
    [ "$r" = "$PORT|$MJ_EPH_DIR/data/|restored" ] || mj_die "application connection does not reach the drill database before $1 — stopping"
  }
  identity "migrate status"; url_identity "migrate status"
  ST=$(cd "$APP" && DATABASE_URL="$URL" npx prisma migrate status 2>&1) || true
  grep -q "127.0.0.1:$PORT" <<<"$ST" || mj_die "prisma does not report the drill datasource"
  PENDING=$(grep -oE '^[0-9]{14}_[A-Za-z0-9_]+' <<<"$ST" | tr '\n' ' ' || true)
  if grep -q 'up to date' <<<"$ST"; then check ok "migration state: schema up to date ($(grep '^migrations ' "$M" | sed 's/^migrations //'))"
  elif [ "$MIGRATE" = 1 ] && [ -n "$PENDING" ]; then
    identity "migrate deploy"; url_identity "migrate deploy"
    (cd "$APP" && DATABASE_URL="$URL" npx prisma migrate deploy >"$WORK/migrate.log" 2>&1) && check ok "applied pending migrations to the drill database: $PENDING" || check fail "migrate deploy failed on the drill database"
  else check fail "pending migrations not applied (use --migrate): ${PENDING:-unknown}"; fi
  identity verifyMoney; url_identity verifyMoney
  VM=0; (cd "$APP" && DATABASE_URL="$URL" npx ts-node -T src/database/verifyMoney.script.ts >"$WORK/vm.log" 2>&1) || VM=$?
  P=$(grep -c '✓' "$WORK/vm.log" || true); F=$(grep -c '✗' "$WORK/vm.log" || true)
  [ "$VM" = 0 ] && [ "$F" = 0 ] && [ "$P" -gt 0 ] && check ok "verifyMoney on the drill database: $P passed, 0 failed" || check fail "verifyMoney: $P passed, $F failed (exit $VM)"
fi

T1=$(date +%s.%N)
echo "== result: $([ "$FAILS" = 0 ] && echo PASS || echo "FAIL ($FAILS)") · backup $ID · recovery time $(awk "BEGIN{printf \"%.1f\", $T1-$T0}") s"
[ "$FAILS" = 0 ]
