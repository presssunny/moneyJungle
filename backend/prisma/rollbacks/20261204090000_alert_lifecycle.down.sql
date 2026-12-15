-- Rollback for 20261204090000_alert_lifecycle. Run manually, only after exporting the two columns if they hold data:
--   SELECT id, dismissed_at, snoozed_until FROM alerts WHERE dismissed_at IS NOT NULL OR snoozed_until IS NOT NULL;
SELECT COUNT(*) AS dismissed_or_snoozed FROM `alerts` WHERE `dismissed_at` IS NOT NULL OR `snoozed_until` IS NOT NULL;
DROP INDEX `alerts_user_id_evidence_key_key` ON `alerts`;
ALTER TABLE `alerts` DROP COLUMN `snoozed_until`, DROP COLUMN `dismissed_at`;
DELETE FROM `_prisma_migrations` WHERE `migration_name` = '20261204090000_alert_lifecycle';
