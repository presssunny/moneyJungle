-- Rollback for 20261205090000_category_rule_match_type. Run manually.
-- Exact rules would silently become "contains" (broader) after the drop, so export and review them first:
SELECT id, user_id, keyword, category_id FROM `category_rules` WHERE `match_type` = 'exact';
-- Only after review (and deleting or keeping those rules on purpose):
ALTER TABLE `category_rules` DROP COLUMN `match_type`;
DELETE FROM `_prisma_migrations` WHERE `migration_name` = '20261205090000_category_rule_match_type';
