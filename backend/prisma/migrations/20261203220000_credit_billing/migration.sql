-- M7.1 credit-card billing (additive only): card terms by date, statements as printed, and confirmed allocations of
-- bank repayments to statements. No existing table or column changes, no backfill, no inferred terms.

-- CreateTable
CREATE TABLE `credit_card_terms` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `card_id` INTEGER NOT NULL,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `billing_model` VARCHAR(20) NOT NULL DEFAULT 'unknown',
    `credit_limit` DECIMAL(12, 2) NULL,
    `fixed_repayment` DECIMAL(12, 2) NULL,
    `billing_day` INTEGER NULL,
    `annual_rate` DECIMAL(5, 2) NULL,
    `monthly_fee` DECIMAL(12, 2) NULL,
    `source` VARCHAR(20) NOT NULL,
    `evidence` VARCHAR(255) NULL,
    `verified_at` DATE NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `credit_card_terms_user_id_idx`(`user_id`),
    UNIQUE INDEX `credit_card_terms_card_id_effective_from_key`(`card_id`, `effective_from`),
    PRIMARY KEY (`id`),
    CONSTRAINT `credit_card_terms_range_chk` CHECK (`effective_to` IS NULL OR `effective_to` >= `effective_from`),
    CONSTRAINT `credit_card_terms_model_chk` CHECK (`billing_model` IN ('unknown', 'full_monthly', 'fixed_repayment', 'revolving')),
    CONSTRAINT `credit_card_terms_source_chk` CHECK (`source` IN ('statement', 'site', 'user', 'contract')),
    CONSTRAINT `credit_card_terms_money_chk` CHECK ((`credit_limit` IS NULL OR `credit_limit` >= 0) AND (`fixed_repayment` IS NULL OR `fixed_repayment` > 0) AND (`monthly_fee` IS NULL OR `monthly_fee` >= 0) AND (`annual_rate` IS NULL OR (`annual_rate` >= 0 AND `annual_rate` <= 100))),
    CONSTRAINT `credit_card_terms_day_chk` CHECK (`billing_day` IS NULL OR (`billing_day` BETWEEN 1 AND 31))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `credit_statements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `card_id` INTEGER NOT NULL,
    `closing_date` DATE NOT NULL,
    `due_date` DATE NULL,
    `previous_balance` DECIMAL(12, 2) NULL,
    `statement_balance` DECIMAL(12, 2) NULL,
    `minimum_due` DECIMAL(12, 2) NULL,
    `scheduled_debit` DECIMAL(12, 2) NULL,
    `financing_charges` DECIMAL(12, 2) NULL,
    `fees` DECIMAL(12, 2) NULL,
    `credit_limit` DECIMAL(12, 2) NULL,
    `available_credit` DECIMAL(12, 2) NULL,
    `source` VARCHAR(20) NOT NULL,
    `evidence` VARCHAR(255) NULL,
    `verified_at` DATE NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `credit_statements_user_id_idx`(`user_id`),
    UNIQUE INDEX `credit_statements_card_id_closing_date_key`(`card_id`, `closing_date`),
    PRIMARY KEY (`id`),
    CONSTRAINT `credit_statements_due_chk` CHECK (`due_date` IS NULL OR `due_date` >= `closing_date`),
    CONSTRAINT `credit_statements_source_chk` CHECK (`source` IN ('statement', 'site', 'user')),
    CONSTRAINT `credit_statements_money_chk` CHECK ((`minimum_due` IS NULL OR `minimum_due` >= 0) AND (`scheduled_debit` IS NULL OR `scheduled_debit` >= 0) AND (`financing_charges` IS NULL OR `financing_charges` >= 0) AND (`fees` IS NULL OR `fees` >= 0) AND (`credit_limit` IS NULL OR `credit_limit` >= 0) AND (`available_credit` IS NULL OR `available_credit` >= 0))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `credit_statement_payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `statement_id` INTEGER NOT NULL,
    `bank_transaction_id` INTEGER NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `history` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `credit_statement_payments_bank_transaction_id_idx`(`bank_transaction_id`),
    INDEX `credit_statement_payments_user_id_idx`(`user_id`),
    UNIQUE INDEX `credit_statement_payments_statement_id_bank_transaction_id_key`(`statement_id`, `bank_transaction_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `credit_statement_payments_amount_chk` CHECK (`amount` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `credit_card_terms` ADD CONSTRAINT `credit_card_terms_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_card_terms` ADD CONSTRAINT `credit_card_terms_card_id_fkey` FOREIGN KEY (`card_id`) REFERENCES `credit_cards`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_statements` ADD CONSTRAINT `credit_statements_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_statements` ADD CONSTRAINT `credit_statements_card_id_fkey` FOREIGN KEY (`card_id`) REFERENCES `credit_cards`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_statement_payments` ADD CONSTRAINT `credit_statement_payments_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_statement_payments` ADD CONSTRAINT `credit_statement_payments_statement_id_fkey` FOREIGN KEY (`statement_id`) REFERENCES `credit_statements`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `credit_statement_payments` ADD CONSTRAINT `credit_statement_payments_bank_transaction_id_fkey` FOREIGN KEY (`bank_transaction_id`) REFERENCES `bank_transactions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
