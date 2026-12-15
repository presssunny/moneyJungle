#!/usr/bin/env bash
# Money Jungle backup: one consistent database dump plus the documents it references, checked against the captured
# snapshot itself, encrypted to a public key and published atomically.
#   mj-backup.sh [--config /etc/moneyjungle/backup.conf]
# Exit: 0 = FULL backup published · 2 = PARTIAL published (database only is recoverable: documents missing or altered)
#       75 = another backup is running · anything else = failed, nothing published, temporary files removed.
set -Eeuo pipefail
umask 077
MJ_TOOL=mj-backup
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
CONF=${MJ_BACKUP_CONF:-/etc/moneyjungle/backup.conf}
[ "${1:-}" = --config ] && CONF=${2:?--config needs a file}
mj_load_config "$CONF"
mj_require mariadb-dump mysql mysqladmin "$MARIADBD" "$MARIADB_INSTALL_DB" gpg gpgconf tar gzip sha256sum flock realpath stat
[ -d "$BACKUP_ROOT" ] || mj_die "BACKUP_ROOT does not exist"
[ -d "$WORK_PARENT" ] || mj_die "WORK_PARENT does not exist"
[ -d "$DOCUMENT_STORAGE_DIR" ] || mj_die "DOCUMENT_STORAGE_DIR does not exist"
[ -r "$DB_DEFAULTS_FILE" ] || mj_die "DB_DEFAULTS_FILE is not readable"
case "$(stat -c %a "$DB_DEFAULTS_FILE")" in [4-7]00) ;; *) mj_die "DB_DEFAULTS_FILE must be readable by its owner only";; esac

# One backup at a time; a second run leaves at once instead of waiting.
exec 9>>"$BACKUP_ROOT/.lock"
flock -n 9 || { mj_log "another backup holds the lock — not starting"; exit 75; }

ID=$(date -u +%Y%m%dT%H%M%SZ)
[ ! -e "$BACKUP_ROOT/$ID" ] && [ ! -e "$BACKUP_ROOT/.inprogress-$ID" ] || mj_die "backup $ID already exists"
ROOT_REAL=$(realpath "$BACKUP_ROOT"); WORK_PARENT_REAL=$(realpath "$WORK_PARENT")
WORK=""; STAGE=""; PUBLISHED=0; MJ_GNUPGHOME=""; STATUS=""
cleanup() {
  local rc=$?
  trap - EXIT
  mj_eph_stop || true
  mj_gpg_kill || { mj_log "ERROR: GnuPG isolation check failed"; rc=1; }
  # Plain-text dump, snapshot instance and document copies live only in WORK.
  [ -z "$WORK" ] || mj_safe_rm "$WORK" "^$WORK_PARENT_REAL/mj-backup-work\.[A-Za-z0-9]{6}$" || mj_log "WARNING: could not remove $WORK"
  if [ "$PUBLISHED" != 1 ] && [ -n "$STAGE" ]; then
    mj_safe_rm "$STAGE" "^$ROOT_REAL/\.inprogress-[0-9]{8}T[0-9]{6}Z$" || mj_log "WARNING: could not remove $STAGE"
  fi
  if [ "$PUBLISHED" = 1 ]; then mj_log "published $ID status=$STATUS$([ "$rc" = 1 ] && echo " — but the run FAILED (exit 1)")"
  elif [ "$rc" != 75 ]; then mj_log "backup $ID FAILED (exit $rc) — nothing was published"; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

WORK=$(mj_mktemp_dir "$WORK_PARENT_REAL" mj-backup-work)
MJ_GNUPGHOME=$WORK/gnupg; mkdir -m 700 "$MJ_GNUPGHOME"

# 1. The recipient: a public key only, whose fingerprint is the one configured.
KEYINFO=$(mj_gpg --with-colons --show-keys "$GPG_RECIPIENT_FILE" 2>/dev/null) || mj_die "recipient key file is not a readable OpenPGP key"
grep -q '^sec' <<<"$KEYINFO" && mj_die "recipient file contains a PRIVATE key — only the public key may live on this host"
WANT=$(tr -d ' ' <<<"$GPG_RECIPIENT_FINGERPRINT" | tr 'a-f' 'A-F')
PRIMARY=$(awk -F: '$1=="fpr"{print $10; exit}' <<<"$KEYINFO")
[ -n "$PRIMARY" ] && [ "$PRIMARY" = "$WANT" ] || mj_die "recipient key fingerprint differs from GPG_RECIPIENT_FINGERPRINT"
KEYIDS=$(awk -F: '$1=="fpr"{print substr($10,length($10)-15)}' <<<"$KEYINFO" | sort -u)

# 2. A consistent dump: one InnoDB transaction, no locks, no database-switching statements.
mj_log "dumping database"
mariadb-dump --defaults-file="$DB_DEFAULTS_FILE" --single-transaction --skip-lock-tables --quick --hex-blob --no-tablespaces \
  --triggers --default-character-set=utf8mb4 "$DB_NAME" >"$WORK/db.sql" 2>"$WORK/dump.err" \
  || mj_die "mariadb-dump failed: $(head -1 "$WORK/dump.err" | cut -c1-160)"
HDR=$(head -c 400 "$WORK/db.sql"); FTR=$(tail -n 1 "$WORK/db.sql")
[[ "$HDR" == *"MariaDB dump"* ]] || mj_die "dump header missing"
[[ "$FTR" == *"Dump completed"* ]] || mj_die "dump is incomplete (no completion line)"
if grep -qE '^(USE |CREATE DATABASE|DROP DATABASE)' "$WORK/db.sql"; then mj_die "dump switches database — refusing"; fi
DUMP_SHA=$(sha256sum "$WORK/db.sql" | cut -d' ' -f1); DUMP_BYTES=$(stat -c %s "$WORK/db.sql")

# 3. Every count, checksum and document reference comes from the captured dump, loaded into a private throwaway
#    instance (no TCP) — never from the live database, which may have moved on since the snapshot.
mj_log "loading the dump into a private snapshot instance"
mj_eph_start "$WORK/eph"
mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot -e "CREATE DATABASE snapshot CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" \
  || mj_die "could not create the snapshot database"
mysql --no-defaults --default-character-set=utf8mb4 -S "$MJ_EPH_DIR/s.sock" -uroot snapshot <"$WORK/db.sql" 2>"$WORK/load.err" \
  || mj_die "the dump does not load: $(head -1 "$WORK/load.err" | cut -c1-160)"
MJ_SQL_DB=snapshot
SERVER_VERSION=$(mj_sql "SELECT VERSION();")
mj_manifest_db >"$WORK/manifest-db.txt"
mj_doc_refs >"$WORK/refs.tsv"
mj_eph_stop
mj_safe_rm "$WORK/eph" "^$WORK/eph$"

# 4. Documents. Stored files are content-addressed and write-once; each referenced file is copied and its copy is
#    hashed against the hash recorded IN THE SNAPSHOT, so the archive holds exactly the bytes the database names.
mkdir -m 700 "$WORK/payload" "$WORK/payload/documents"
mv "$WORK/db.sql" "$WORK/payload/db.sql"
REFS=0; OK=0; MISS=0; BAD=0; UNSAFE=0
: >"$WORK/manifest-docs.txt"
while IFS=$'\t' read -r rel hash; do
  [ -n "$rel" ] || continue
  REFS=$((REFS + 1))
  if ! mj_safe_rel "$rel" || ! [[ "$hash" =~ ^[0-9a-f]{64}$ ]]; then
    UNSAFE=$((UNSAFE + 1)); printf 'doc unsafe %s -\n' "${hash:0:64}" >>"$WORK/manifest-docs.txt"; continue
  fi
  src="$DOCUMENT_STORAGE_DIR/$rel"
  if [ ! -f "$src" ] || [ -L "$src" ]; then
    MISS=$((MISS + 1)); printf 'doc missing %s %s\n' "$hash" "$rel" >>"$WORK/manifest-docs.txt"; continue
  fi
  dst="$WORK/payload/documents/$rel"
  mkdir -p "$(dirname "$dst")"
  cp -- "$src" "$dst"
  got=$(sha256sum "$dst" | cut -d' ' -f1)
  if [ "$got" = "$hash" ]; then OK=$((OK + 1)); printf 'doc ok %s %s\n' "$hash" "$rel" >>"$WORK/manifest-docs.txt"
  else BAD=$((BAD + 1)); rm -f -- "$dst"; printf 'doc mismatch %s %s\n' "$hash" "$rel" >>"$WORK/manifest-docs.txt"; fi
done <"$WORK/refs.tsv"
STORED=$(find "$DOCUMENT_STORAGE_DIR" -type f | wc -l)
if [ "$MISS$BAD$UNSAFE" = 000 ]; then STATUS=FULL; else STATUS=PARTIAL; fi

# 5. The manifest travels inside the archive and, separately, as its own encrypted file.
{
  printf 'format %s\nbackup %s\ncreated %s\ndatabase %s\nserver %s\nstatus %s\n' \
    "$MJ_FORMAT" "$ID" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$DB_NAME" "$SERVER_VERSION" "$STATUS"
  printf 'dump sha256=%s bytes=%s\n' "$DUMP_SHA" "$DUMP_BYTES"
  printf 'documents refs=%s ok=%s missing=%s mismatch=%s unsafe=%s stored_files=%s\n' "$REFS" "$OK" "$MISS" "$BAD" "$UNSAFE" "$STORED"
  echo '--- database'; cat "$WORK/manifest-db.txt"
  echo '--- documents'; cat "$WORK/manifest-docs.txt"
} >"$WORK/payload/manifest.txt"

tar -C "$WORK/payload" -czf "$WORK/payload.tar.gz" manifest.txt db.sql documents
gzip -t "$WORK/payload.tar.gz" || mj_die "archive failed its gzip check"
INTAR=$(tar -tzf "$WORK/payload.tar.gz" | grep -cv '/$' || true)
[ "$INTAR" = $((OK + 2)) ] || mj_die "archive holds $INTAR files, expected $((OK + 2))"

# 6. Encrypt to the public key, then confirm from the packets that only the configured key can open it.
STAGE="$ROOT_REAL/.inprogress-$ID"
mkdir -m 700 "$STAGE"
for pair in "payload.tar.gz:$WORK/payload.tar.gz" "manifest.txt:$WORK/payload/manifest.txt"; do
  out="$STAGE/${pair%%:*}.gpg"
  mj_gpg --trust-model always --recipient-file "$GPG_RECIPIENT_FILE" --compress-algo none --output "$out" --encrypt "${pair#*:}" \
    || mj_die "encryption failed for ${pair%%:*}"
  [ -s "$out" ] || mj_die "encrypted ${pair%%:*} is empty"
  RCPT=$(mj_gpg_recipients "$out") || RCPT=""
  [ -n "$RCPT" ] || mj_die "cannot read the recipients of ${pair%%:*}"
  while read -r k; do grep -qx "$k" <<<"$KEYIDS" || mj_die "${pair%%:*} is encrypted to an unexpected key"; done <<<"$RCPT"
done

# 7. Checksums, a status without financial content, and COMPLETE last; then one atomic rename publishes it.
(cd "$STAGE" && sha256sum payload.tar.gz.gpg manifest.txt.gpg >SHA256SUMS)
printf 'format=%s\nbackup=%s\nstatus=%s\nrecipient=%s\npayload_bytes=%s\n' \
  "$MJ_FORMAT" "$ID" "$STATUS" "$WANT" "$(stat -c %s "$STAGE/payload.tar.gz.gpg")" >"$STAGE/STATUS"
(cd "$STAGE" && sha256sum SHA256SUMS STATUS >COMPLETE)
chmod 600 "$STAGE"/*
sync
mv -T "$STAGE" "$ROOT_REAL/$ID"
PUBLISHED=1; STAGE=""
[ "$STATUS" = FULL ] || { mj_log "PARTIAL: documents missing=$MISS mismatch=$BAD unsafe=$UNSAFE — database recoverable, documents not fully"; exit 2; }
exit 0
