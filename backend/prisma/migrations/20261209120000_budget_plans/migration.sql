-- Smart historical budget (B2), additive only: every existing budget stays "manual" (she set it), no plan is linked,
-- no row is changed. budget_plans is an audit record of approved plans, never a source of spending figures.

-- CreateTable
CREATE TABLE `budget_plans` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `basis_months` INTEGER NOT NULL,
    `basis_from` VARCHAR(7) NOT NULL,
    `basis_to` VARCHAR(7) NOT NULL,
    `target_from` VARCHAR(7) NOT NULL,
    `target_to` VARCHAR(7) NOT NULL,
    `provisional` BOOLEAN NOT NULL,
    `total` DECIMAL(12, 2) NOT NULL,
    `snapshot` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `budget_plans_user_id_created_at_idx`(`user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `budgets`
  ADD COLUMN `source` ENUM('manual', 'generated') NOT NULL DEFAULT 'manual',
  ADD COLUMN `plan_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `budgets_plan_id_idx` ON `budgets`(`plan_id`);

-- AddForeignKey
ALTER TABLE `budget_plans` ADD CONSTRAINT `budget_plans_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `budgets` ADD CONSTRAINT `budgets_plan_id_fkey` FOREIGN KEY (`plan_id`) REFERENCES `budget_plans`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
