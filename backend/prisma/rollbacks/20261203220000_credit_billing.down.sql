-- Rollback of 20261203220000_credit_billing. The three tables are new; nothing else changed.
-- 1) GUARD — run first. If any count is > 0 the tables hold her data: export them (mysqldump of the three tables) and
--    get explicit approval before continuing. Never drop populated tables blindly.
SELECT (SELECT COUNT(*) FROM `credit_card_terms`) AS terms, (SELECT COUNT(*) FROM `credit_statements`) AS statements, (SELECT COUNT(*) FROM `credit_statement_payments`) AS payments;
--    mysqldump <db> credit_card_terms credit_statements credit_statement_payments > m71-credit-billing-data.sql
-- 2) Revert schema.prisma (models CreditCardTerms, CreditStatement, CreditStatementPayment and their back-relations on
--    User, CreditCard, BankTransaction) and run `prisma generate`.
-- 3) Drop in dependency order:
DROP TABLE IF EXISTS `credit_statement_payments`;
DROP TABLE IF EXISTS `credit_statements`;
DROP TABLE IF EXISTS `credit_card_terms`;
DELETE FROM `_prisma_migrations` WHERE `migration_name` = '20261203220000_credit_billing';
