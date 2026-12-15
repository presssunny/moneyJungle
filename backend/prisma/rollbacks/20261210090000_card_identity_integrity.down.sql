-- Reverses 20261210090000_card_identity_integrity. Run only through the .rollback.sh next to this file,
-- which first proves no card and no identifier holds a NULL (restoring NOT NULL must never invent a value).
ALTER TABLE `card_identifiers` DROP FOREIGN KEY `card_identifiers_card_id_fkey`;
ALTER TABLE `card_identifiers` MODIFY `card_id` INTEGER NOT NULL;
ALTER TABLE `card_identifiers` ADD CONSTRAINT `card_identifiers_card_id_fkey` FOREIGN KEY (`card_id`) REFERENCES `credit_cards`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_cards` MODIFY `last_four` VARCHAR(4) NOT NULL;
DELETE FROM `_prisma_migrations` WHERE `migration_name` = '20261210090000_card_identity_integrity';
