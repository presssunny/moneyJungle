#!/usr/bin/env bash
# Checks one published backup without restoring it.
#   mj-backup-verify.sh --backup DIR [--config FILE] [--gnupghome DIR]
# Without a key: completeness marker, checksums, file set, permissions and the key the files are encrypted to
# (with --config: must be the configured recipient). With --gnupghome (a private home holding the recovery key):
# also decrypts into a private temporary directory and checks the archive, the manifest copy and the dump checksum.
# Exit: 0 = valid FULL backup · 2 = valid but PARTIAL (documents not fully recoverable) · 1 = invalid.
set -Eeuo pipefail
umask 077
MJ_TOOL=mj-backup-verify
HERE=$(dirname "$(realpath "$0")")
# shellcheck source=mj-backup-lib.sh
. "$HERE/mj-backup-lib.sh"
BK=""; CONF=""; KEYHOME=""
while [ $# -gt 0 ]; do case "$1" in
  --backup) BK=$2; shift 2;; --config) CONF=$2; shift 2;; --gnupghome) KEYHOME=$2; shift 2;;
  *) mj_die "unknown argument $1";; esac; done
[ -n "$BK" ] && [ -d "$BK" ] || mj_die "--backup DIR is required"
[ -z "$CONF" ] || mj_load_config "$CONF"
mj_require gpg gpgconf gpg-connect-agent sha256sum realpath tar gzip
[ -z "$KEYHOME" ] || mj_gpg_home_ok "$KEYHOME" || mj_die "--gnupghome must be a canonical private GnuPG home (mode 700, not the real ~/.gnupg)"
BK=$(realpath "$BK"); ID=${BK##*/}
TMP=""; MJ_GNUPGHOME=""
cleanup() { local rc=$?; trap - EXIT; [ -z "$KEYHOME" ] || [ -z "$TMP" ] || mj_gpg_stop_home "$KEYHOME" "$TMP/keyhome.home" || rc=1; mj_gpg_kill || rc=1; [ -z "$TMP" ] || mj_safe_rm "$TMP" '^/tmp/mj-verify\.[A-Za-z0-9]{6}$' || true; exit "$rc"; }
trap cleanup EXIT
bad() { mj_log "INVALID $ID: $*"; exit 1; }

[[ "$ID" =~ $MJ_ID_RE ]] || bad "directory name is not a backup id"
[ -f "$BK/COMPLETE" ] || bad "no COMPLETE marker (unfinished or failed backup)"
FILES=$(cd "$BK" && find . -mindepth 1 -printf '%P\n' | LC_ALL=C sort | tr '\n' ' ')
[ "$FILES" = "COMPLETE SHA256SUMS STATUS manifest.txt.gpg payload.tar.gz.gpg " ] || bad "unexpected file set"
[ "$(stat -c %a "$BK")" = 700 ] || bad "directory permissions are not 700"
for f in COMPLETE SHA256SUMS STATUS manifest.txt.gpg payload.tar.gz.gpg; do
  [ "$(stat -c %a "$BK/$f")" = 600 ] || bad "$f permissions are not 600"; done
(cd "$BK" && sha256sum --quiet -c COMPLETE >/dev/null 2>&1) || bad "COMPLETE does not match SHA256SUMS/STATUS"
(cd "$BK" && sha256sum --quiet -c SHA256SUMS >/dev/null 2>&1) || bad "encrypted files do not match SHA256SUMS (corrupted or altered)"
STATUS=$(sed -n 's/^status=//p' "$BK/STATUS"); RECIPIENT=$(sed -n 's/^recipient=//p' "$BK/STATUS")
[ "$(sed -n 's/^backup=//p' "$BK/STATUS")" = "$ID" ] || bad "STATUS names another backup"
case "$STATUS" in FULL|PARTIAL) ;; *) bad "unknown status";; esac

TMP=$(mj_mktemp_dir /tmp mj-verify)
MJ_GNUPGHOME=$TMP/gnupg; mkdir -m 700 "$MJ_GNUPGHOME"
for f in payload.tar.gz.gpg manifest.txt.gpg; do
  R=$(mj_gpg_recipients "$BK/$f") || R=""
  [ -n "$R" ] || bad "$f is not an OpenPGP public-key encrypted file"
  if [ -n "$CONF" ]; then
    KEYINFO=$(mj_gpg --with-colons --show-keys "$GPG_RECIPIENT_FILE" 2>/dev/null) || bad "configured recipient key unreadable"
    KEYIDS=$(awk -F: '$1=="fpr"{print substr($10,length($10)-15)}' <<<"$KEYINFO")
    while read -r k; do grep -qx "$k" <<<"$KEYIDS" || bad "$f is encrypted to a key other than the configured recipient"; done <<<"$R"
  fi
done
mj_log "structure OK: $ID status=$STATUS recipient=$RECIPIENT"

if [ -n "$KEYHOME" ]; then
  # Decryption uses the given private home; this script never imports or exports keys.
  dec() { mj_gpg_decrypt "$KEYHOME" "$TMP/keyhome.home" "$1" "$2"; }
  dec "$BK/manifest.txt.gpg" "$TMP/manifest.txt" 2>/dev/null || bad "manifest does not decrypt with this key"
  dec "$BK/payload.tar.gz.gpg" "$TMP/payload.tar.gz" 2>/dev/null || bad "archive does not decrypt with this key"
  gzip -t "$TMP/payload.tar.gz" 2>/dev/null || bad "archive is not a valid gzip stream"
  LIST=$(tar -tzf "$TMP/payload.tar.gz") || bad "archive cannot be listed"
  if grep -qE '^/|(^|/)\.\.(/|$)' <<<"$LIST"; then bad "archive has unsafe member paths"; fi
  mkdir -m 700 "$TMP/x"
  tar -C "$TMP/x" -xzf "$TMP/payload.tar.gz" --no-same-owner --no-same-permissions manifest.txt db.sql || bad "archive cannot be extracted"
  cmp -s "$TMP/x/manifest.txt" "$TMP/manifest.txt" || bad "manifest inside the archive differs from the separate manifest"
  [ "$(sed -n 's/^status //p' "$TMP/manifest.txt")" = "$STATUS" ] || bad "manifest status differs from STATUS"
  WANT=$(sed -n 's/^dump sha256=\([0-9a-f]\{64\}\) .*/\1/p' "$TMP/manifest.txt")
  [ "$(sha256sum "$TMP/x/db.sql" | cut -d' ' -f1)" = "$WANT" ] || bad "dump checksum differs from the manifest"
  NDOC=$(grep -c '^doc ok ' "$TMP/manifest.txt" || true); INTAR=$(grep -c '^documents/.*[^/]$' <<<"$LIST" || true)
  [ "$NDOC" = "$INTAR" ] || bad "archive holds $INTAR documents, manifest lists $NDOC"
  mj_log "decryption OK: archive intact, manifest copies identical, dump checksum matches, documents in archive=$INTAR"
fi
[ "$STATUS" = FULL ] && exit 0
mj_log "PARTIAL backup — database recoverable, documents NOT fully recoverable"
exit 2
