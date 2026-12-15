#!/usr/bin/env bash
# Rollback of 20261210090000_card_identity_integrity (C2).
#
#   DB_NAME=... bash 20261210090000_card_identity_integrity.rollback.sh [mysql connection args]
#
# Restoring NOT NULL needs a value in every row. A card with unknown digits, or an identifier no card owns, has
# none, and this script never invents one: while any exists it stops before changing anything. Resolve those
# rows by her own decision first (or roll back C1 as well, whose script archives every identifier).
set -u -o pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
: "${DB_NAME:?DB_NAME is required}"
q() { mysql --no-defaults --default-character-set=utf8mb4 -N -B "$@" "$DB_NAME"; }
cards=$(q "$@" -e "SELECT COUNT(*) FROM credit_cards WHERE last_four IS NULL") || { echo "STOP: cannot read credit_cards"; exit 3; }
orphans=$(q "$@" -e "SELECT COUNT(*) FROM card_identifiers WHERE card_id IS NULL") || { echo "STOP: cannot read card_identifiers"; exit 3; }
if [ "$cards" != 0 ] || [ "$orphans" != 0 ]; then
  echo "STOP: $cards card(s) with unknown digits and $orphans identifier(s) without a card — rolling back would have to invent values. Nothing changed."
  exit 4
fi
q "$@" <"$HERE/20261210090000_card_identity_integrity.down.sql" || { echo "STOP: down SQL failed"; exit 3; }
echo "rolled back: last_four NOT NULL and identifier card CASCADE restored; no row changed"
