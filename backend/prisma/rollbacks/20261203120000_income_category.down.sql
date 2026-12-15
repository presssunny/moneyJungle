-- Rollback of 20261203120000_income_category. Export assignments first if any were made:
--   SELECT id, user_id, category_id FROM incomes WHERE category_id IS NOT NULL;
-- Then revert schema.prisma (Income.categoryId, Income.category, Category.incomes, @@index([categoryId])) and run `prisma generate`.
ALTER TABLE `incomes` DROP FOREIGN KEY `incomes_category_id_fkey`;
DROP INDEX `incomes_category_id_idx` ON `incomes`;
ALTER TABLE `incomes` DROP COLUMN `category_id`;
DELETE FROM `_prisma_migrations` WHERE `migration_name` = '20261203120000_income_category';
