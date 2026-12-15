-- C2: card identity and data integrity. Schema only; no row is written or changed.
--  * credit_cards.last_four may be NULL: a card whose digits she does not know (last_four_status = 'unknown').
--    Existing values stay exactly as they are; nothing is filled in or corrected.
--  * card_identifiers.card_id may be NULL (an identifier no known card owns yet), and deleting a card now keeps
--    its identifiers and their history (ON DELETE SET NULL instead of CASCADE).
-- Rollback: rollbacks/20261210090000_card_identity_integrity.rollback.sh (refuses while any NULL exists — it never invents digits).
-- DropForeignKey
ALTER TABLE `card_identifiers` DROP FOREIGN KEY `card_identifiers_card_id_fkey`;

-- AlterTable
ALTER TABLE `credit_cards` MODIFY `last_four` VARCHAR(4) NULL;

-- AlterTable
ALTER TABLE `card_identifiers` MODIFY `card_id` INTEGER NULL;

-- AddForeignKey
ALTER TABLE `card_identifiers` ADD CONSTRAINT `card_identifiers_card_id_fkey` FOREIGN KEY (`card_id`) REFERENCES `credit_cards`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

