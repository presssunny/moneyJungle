-- Rollback for 20261209150000_card_settlement_foundation (C1). Run ONLY through the wrapper
-- 20261209150000_card_settlement_foundation.rollback.sh, which first archives every decision, identifier,
-- explanation, exclusion link and statement_meta value to a file and verifies the archive — the audit history
-- leaves the database only after it exists elsewhere.
-- Every original column and every row id stays: only the C1 columns and tables go. `credit_cards.last_four` is
-- never touched, so no card number is invented or "restored". With the backend stopped; then deploy the previous
-- code and run `prisma generate` on it.

ALTER TABLE `expenses` DROP FOREIGN KEY `expenses_settlement_match_id_fkey`;
DROP INDEX `expenses_settlement_match_id_idx` ON `expenses`;
ALTER TABLE `expenses` DROP COLUMN `settlement_match_id`;
DROP TABLE `card_settlement_explanations`;
DROP TABLE `card_settlement_matches`;
DROP TABLE `card_identifiers`;
ALTER TABLE `credit_cards` DROP COLUMN `last_four_status`;
ALTER TABLE `credit_imports` DROP COLUMN `statement_meta`;
DELETE FROM `_prisma_migrations` WHERE `migration_name` = '20261209150000_card_settlement_foundation';
