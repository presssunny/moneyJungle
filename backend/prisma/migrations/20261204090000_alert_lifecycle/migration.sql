-- M7.2: alert lifecycle. Additive only: two nullable columns and one unique key; no existing row is changed.
-- MariaDB allows any number of NULL evidence keys under a UNIQUE index, so legacy (type|title) alerts are unaffected.
ALTER TABLE `alerts`
  ADD COLUMN `dismissed_at` DATETIME(3) NULL,
  ADD COLUMN `snoozed_until` DATETIME(3) NULL;
CREATE UNIQUE INDEX `alerts_user_id_evidence_key_key` ON `alerts`(`user_id`, `evidence_key`);
