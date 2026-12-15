#!/usr/bin/env bash
# Rollback of 20261209150000_card_settlement_foundation (C1) with the audit history preserved first.
#
#   ARCHIVE_DIR=/path/outside/the/app DB_NAME=... bash 20261209150000_card_settlement_foundation.rollback.sh [mysql connection args]
#
# Connection args go straight to mysql/mysqldump (e.g. -h127.0.0.1 -P3307 -uUSER with MYSQL_PWD in the env, or
# -S /path/socket -uroot). Steps: (1) archive the three C1 tables in full plus every non-default value of the C1
# columns, mode 600; (2) verify the archive holds exactly as many rows as the database; (3) only then run the
# .down.sql next to this file. Any failure stops before anything is dropped.
set -u -o pipefail
umask 077
HERE=$(cd "$(dirname "$0")" && pwd)
: "${ARCHIVE_DIR:?ARCHIVE_DIR is required}" "${DB_NAME:?DB_NAME is required}"
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="$ARCHIVE_DIR/c1-card-settlement-archive-$STAMP"
mkdir -p "$OUT" || { echo "STOP: cannot create $OUT"; exit 3; }
q() { mysql --no-defaults --default-character-set=utf8mb4 -N -B "$@" "$DB_NAME"; }
TABLES="card_identifiers card_settlement_matches card_settlement_explanations"

mysqldump --no-defaults --default-character-set=utf8mb4 --single-transaction --skip-triggers --skip-extended-insert --no-tablespaces --hex-blob "$@" "$DB_NAME" $TABLES >"$OUT/tables.sql" \
  || { echo "STOP: archive dump failed — nothing dropped"; exit 3; }
q "$@" -e "SELECT id, settlement_match_id FROM expenses WHERE settlement_match_id IS NOT NULL ORDER BY id" >"$OUT/expense-exclusions.tsv" || { echo "STOP: archive failed"; exit 3; }
q "$@" -e "SELECT id, last_four_status FROM credit_cards WHERE last_four_status <> 'unverified' ORDER BY id" >"$OUT/card-status.tsv" || { echo "STOP: archive failed"; exit 3; }
q "$@" -e "SELECT id, statement_meta FROM credit_imports WHERE statement_meta IS NOT NULL ORDER BY id" >"$OUT/statement-meta.tsv" || { echo "STOP: archive failed"; exit 3; }

# The archive must hold every row: one INSERT line per row (--skip-extended-insert) against the live counts.
for t in $TABLES; do
  db=$(q "$@" -e "SELECT COUNT(*) FROM $t") || exit 3
  dumped=$(grep -c "^INSERT INTO \`$t\` VALUES" "$OUT/tables.sql")
  [ "$dumped" = "$db" ] || { echo "STOP: archive of $t holds $dumped rows, database $db — nothing dropped"; exit 3; }
done
[ "$(wc -l <"$OUT/expense-exclusions.tsv")" = "$(q "$@" -e "SELECT COUNT(*) FROM expenses WHERE settlement_match_id IS NOT NULL")" ] \
  || { echo "STOP: exclusion archive incomplete — nothing dropped"; exit 3; }
( cd "$OUT" && sha256sum tables.sql expense-exclusions.tsv card-status.tsv statement-meta.tsv >SHA256SUMS )
echo "archive: $OUT ($(wc -c <"$OUT/tables.sql") bytes of tables, $(wc -l <"$OUT/expense-exclusions.tsv") exclusions)"

q "$@" <"$HERE/20261209150000_card_settlement_foundation.down.sql" || { echo "STOP: down SQL failed — archive kept at $OUT"; exit 3; }
echo "rolled back: C1 tables and columns removed; archive kept at $OUT"
