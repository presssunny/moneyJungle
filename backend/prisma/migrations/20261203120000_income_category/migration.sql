-- Her own category on an income (M6). Additive and nullable: no backfill, existing incomes and their types unchanged.
ALTER TABLE `incomes` ADD COLUMN `category_id` INTEGER NULL;

CREATE INDEX `incomes_category_id_idx` ON `incomes`(`category_id`);

ALTER TABLE `incomes` ADD CONSTRAINT `incomes_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
