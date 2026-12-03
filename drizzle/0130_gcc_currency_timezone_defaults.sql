-- Gulf defaults: the product is built for Kuwait and the other GCC states, so a company,
-- account or tenant that does not state a country, currency or time zone now starts from
-- Kuwait rather than from Sri Lanka.
--
-- Only the defaults change; no row is rewritten and no stored amount is converted. The
-- four platform-billing tables (pricing_tiers, payment_deposits, credit_transactions,
-- payhere_transactions) keep the LKR default of the schema, because the platform still
-- prices and charges in LKR until the billing rework.
--
-- The database defaults did not always match schema.ts: 0013 created accounts, tenants and
-- credit_transactions with currency 'USD', country 'US' and timezone 'UTC', 0032 added
-- tenants.timezone with 'Asia/Colombo', and 0045/0049 created the accounting tables with
-- 'LKR'. Every changed default is therefore set explicitly here.
--
-- The last statement is not a Gulf default but an alignment: credit_transactions holds the
-- wallet ledger and its rows are written without a currency, so the column default decides
-- what a wallet credit or debit is denominated in. schema.ts says 'LKR' and the platform
-- bills in LKR (owner decision 1.1), while the database default was still the 'USD' of
-- 0013. Owner decision 1.4 puts the wallet in the platform billing currency, so the
-- database default has to match the schema.
ALTER TABLE "accounts" ALTER COLUMN "currency" SET DEFAULT 'KWD';
--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kuwait';
--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "country" SET DEFAULT 'KW';
--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "currency" SET DEFAULT 'KWD';
--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kuwait';
--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "country" SET DEFAULT 'KW';
--> statement-breakpoint
ALTER TABLE "chart_of_accounts" ALTER COLUMN "currency" SET DEFAULT 'KWD';
--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "currency" SET DEFAULT 'KWD';
--> statement-breakpoint
ALTER TABLE "credit_transactions" ALTER COLUMN "currency" SET DEFAULT 'LKR';
