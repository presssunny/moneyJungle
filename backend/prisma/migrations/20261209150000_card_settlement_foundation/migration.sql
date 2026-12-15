-- Credit card reconciliation foundation (C1), additive only. No existing row or value changes: every expense stays
-- counted (settlement_match_id NULL), every card is marked last_four_status='unverified' (its digits are untouched),
-- no import gets statement_meta. The three new tables start empty. Rollback: prisma/rollback/

-- AlterTable
ALTER TABLE `expenses` ADD COLUMN `settlement_match_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `credit_imports` ADD COLUMN `statement_meta` JSON NULL;

-- AlterTable
ALTER TABLE `credit_cards` ADD COLUMN `last_four_status` ENUM('unverified', 'confirmed', 'unknown') NOT NULL DEFAULT 'unverified';

-- CreateTable
CREATE TABLE `card_identifiers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `card_id` INTEGER NOT NULL,
    `kind` ENUM('physical_last4', 'bank_payment_ref', 'statement_title', 'wallet_token') NOT NULL,
    `value` VARCHAR(32) NOT NULL,
    `source` ENUM('file_title', 'file_column', 'bank_line', 'user') NOT NULL,
    `status` ENUM('suggested', 'confirmed', 'rejected') NOT NULL DEFAULT 'suggested',
    `evidence` JSON NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `history` JSON NULL,
    `decided_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `card_identifiers_user_id_kind_value_idx`(`user_id`, `kind`, `value`),
    INDEX `card_identifiers_card_id_idx`(`card_id`),
    UNIQUE INDEX `card_identifiers_user_id_card_id_kind_value_key`(`user_id`, `card_id`, `kind`, `value`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `card_settlement_matches` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `bank_transaction_id` INTEGER NULL,
    `card_id` INTEGER NULL,
    `charge_date` DATE NOT NULL,
    `cycle_total` DECIMAL(12, 2) NOT NULL,
    `bank_amount` DECIMAL(12, 2) NOT NULL,
    `difference` DECIMAL(12, 2) NOT NULL,
    `kind` ENUM('exact', 'explained') NOT NULL,
    `cycle_hash` CHAR(64) NOT NULL,
    `status` ENUM('approved', 'rejected', 'revoked', 'stale') NOT NULL,
    `active_bank_key` INTEGER NULL,
    `active_cycle_key` VARCHAR(32) NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `history` JSON NULL,
    `decided_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `card_settlement_matches_active_bank_key_key`(`active_bank_key`),
    UNIQUE INDEX `card_settlement_matches_active_cycle_key_key`(`active_cycle_key`),
    INDEX `card_settlement_matches_user_id_status_idx`(`user_id`, `status`),
    INDEX `card_settlement_matches_bank_transaction_id_idx`(`bank_transaction_id`),
    INDEX `card_settlement_matches_card_id_charge_date_idx`(`card_id`, `charge_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `card_settlement_explanations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `match_id` INTEGER NOT NULL,
    `credit_transaction_id` INTEGER NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `active_credit_key` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `card_settlement_explanations_active_credit_key_key`(`active_credit_key`),
    INDEX `card_settlement_explanations_match_id_idx`(`match_id`),
    INDEX `card_settlement_explanations_credit_transaction_id_idx`(`credit_transaction_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `expenses_settlement_match_id_idx` ON `expenses`(`settlement_match_id`);

-- AddForeignKey
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_settlement_match_id_fkey` FOREIGN KEY (`settlement_match_id`) REFERENCES `card_settlement_matches`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_identifiers` ADD CONSTRAINT `card_identifiers_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_identifiers` ADD CONSTRAINT `card_identifiers_card_id_fkey` FOREIGN KEY (`card_id`) REFERENCES `credit_cards`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_settlement_matches` ADD CONSTRAINT `card_settlement_matches_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_settlement_matches` ADD CONSTRAINT `card_settlement_matches_bank_transaction_id_fkey` FOREIGN KEY (`bank_transaction_id`) REFERENCES `bank_transactions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_settlement_matches` ADD CONSTRAINT `card_settlement_matches_card_id_fkey` FOREIGN KEY (`card_id`) REFERENCES `credit_cards`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_settlement_explanations` ADD CONSTRAINT `card_settlement_explanations_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_settlement_explanations` ADD CONSTRAINT `card_settlement_explanations_match_id_fkey` FOREIGN KEY (`match_id`) REFERENCES `card_settlement_matches`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `card_settlement_explanations` ADD CONSTRAINT `card_settlement_explanations_credit_transaction_id_fkey` FOREIGN KEY (`credit_transaction_id`) REFERENCES `credit_transactions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

