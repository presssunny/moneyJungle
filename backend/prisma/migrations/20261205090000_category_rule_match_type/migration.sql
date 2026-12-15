-- M7.5b: how a category rule matches. Additive only: every existing rule keeps "contains" (its behaviour so far);
-- new merchant rules made from an explicit assignment are "exact" (the normalized merchant name). No row is changed.
ALTER TABLE `category_rules`
  ADD COLUMN `match_type` ENUM('contains', 'exact') NOT NULL DEFAULT 'contains';
