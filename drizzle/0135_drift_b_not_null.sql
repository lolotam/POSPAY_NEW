-- Schema drift stage B: backfill NULLs and enforce NOT NULL on the 47 columns
-- declared .notNull() in schema.ts across 11 tables (owner decision A).
--
-- Ordering: all UPDATE backfills first (merged per table via COALESCE),
-- then all ALTER TABLE constraints/SET NOT NULL statements.
--
-- Behaviour preservation for pre-existing NULL rows:
-- - loyalty_programs.collection_factor NULL -> 0 (sale route uses parseFloat || 0 -> 0 earned pts)
-- - loyalty_programs.min_redemption_points NULL -> 0 (POSPaymentModal compares >= null -> >= 0)
-- - loyalty_programs.status NULL -> 'inactive' (active lookups filter status = 'active')
-- - pos_closing_entries.status NULL -> 'cancelled' (latest-closing lookup filters status != 'cancelled', which excludes NULL)
-- - pos_opening_entries.status NULL -> 'cancelled' (open-shift and closed-snapshot lookups exclude NULL)
-- - pos_profile_payment_methods.allow_in_returns NULL -> false (POS returns filter truthy allowInReturns, hiding NULL)
-- - pos_profiles.status NULL -> 'inactive' (delete guard counts status = 'active', excluding NULL)
-- - pos_closing_entries shift totals (total_sales, total_returns, net_sales, total_transactions):
--   keep 0 (production starts empty, owner decision D7).

-- ==================== 1. BACKFILLS (ALL UPDATES FIRST) ====================

-- email_settings
UPDATE "email_settings"
SET
  "created_at" = COALESCE("created_at", now()),
  "updated_at" = COALESCE("updated_at", now())
WHERE "created_at" IS NULL OR "updated_at" IS NULL;
--> statement-breakpoint

-- loyalty_programs
UPDATE "loyalty_programs"
SET
  "collection_factor" = COALESCE("collection_factor", 0),
  "conversion_factor" = COALESCE("conversion_factor", 0.01),
  "min_redemption_points" = COALESCE("min_redemption_points", 0),
  "points_expire" = COALESCE("points_expire", false),
  "expiry_days" = COALESCE("expiry_days", 365),
  "status" = COALESCE("status", 'inactive'),
  "created_at" = COALESCE("created_at", now()),
  "updated_at" = COALESCE("updated_at", now())
WHERE "collection_factor" IS NULL
   OR "conversion_factor" IS NULL
   OR "min_redemption_points" IS NULL
   OR "points_expire" IS NULL
   OR "expiry_days" IS NULL
   OR "status" IS NULL
   OR "created_at" IS NULL
   OR "updated_at" IS NULL;
--> statement-breakpoint

-- notification_logs
UPDATE "notification_logs"
SET "created_at" = now()
WHERE "created_at" IS NULL;
--> statement-breakpoint

-- notification_templates
UPDATE "notification_templates"
SET
  "created_at" = COALESCE("created_at", now()),
  "updated_at" = COALESCE("updated_at", now())
WHERE "created_at" IS NULL OR "updated_at" IS NULL;
--> statement-breakpoint

-- pos_closing_entries (shift totals keep 0: production starts empty, owner decision D7)
UPDATE "pos_closing_entries"
SET
  "total_sales" = COALESCE("total_sales", 0),
  "total_returns" = COALESCE("total_returns", 0),
  "net_sales" = COALESCE("net_sales", 0),
  "total_transactions" = COALESCE("total_transactions", 0),
  "status" = COALESCE("status", 'cancelled'),
  "created_at" = COALESCE("created_at", now())
WHERE "total_sales" IS NULL
   OR "total_returns" IS NULL
   OR "net_sales" IS NULL
   OR "total_transactions" IS NULL
   OR "status" IS NULL
   OR "created_at" IS NULL;
--> statement-breakpoint

-- pos_opening_entries
UPDATE "pos_opening_entries"
SET
  "status" = COALESCE("status", 'cancelled'),
  "created_at" = COALESCE("created_at", now())
WHERE "status" IS NULL OR "created_at" IS NULL;
--> statement-breakpoint

-- pos_profile_payment_methods
UPDATE "pos_profile_payment_methods"
SET
  "is_default" = COALESCE("is_default", false),
  "allow_in_returns" = COALESCE("allow_in_returns", false),
  "sort_order" = COALESCE("sort_order", 0)
WHERE "is_default" IS NULL
   OR "allow_in_returns" IS NULL
   OR "sort_order" IS NULL;
--> statement-breakpoint

-- pos_profile_users
UPDATE "pos_profile_users"
SET
  "is_default" = COALESCE("is_default", false),
  "created_at" = COALESCE("created_at", now())
WHERE "is_default" IS NULL OR "created_at" IS NULL;
--> statement-breakpoint

-- pos_profiles
UPDATE "pos_profiles"
SET
  "is_default" = COALESCE("is_default", false),
  "apply_discount_on" = COALESCE("apply_discount_on", 'grand_total'),
  "allow_rate_change" = COALESCE("allow_rate_change", true),
  "allow_discount_change" = COALESCE("allow_discount_change", true),
  "max_discount_percent" = COALESCE("max_discount_percent", 100),
  "allow_negative_stock" = COALESCE("allow_negative_stock", false),
  "validate_stock_on_save" = COALESCE("validate_stock_on_save", true),
  "hide_unavailable_items" = COALESCE("hide_unavailable_items", true),
  "auto_add_item_to_cart" = COALESCE("auto_add_item_to_cart", false),
  "print_receipt_on_complete" = COALESCE("print_receipt_on_complete", false),
  "receipt_print_format" = COALESCE("receipt_print_format", '80mm'),
  "show_logo_on_receipt" = COALESCE("show_logo_on_receipt", true),
  "default_payment_method" = COALESCE("default_payment_method", 'cash'),
  "allow_credit_sale" = COALESCE("allow_credit_sale", true),
  "status" = COALESCE("status", 'inactive'),
  "created_at" = COALESCE("created_at", now()),
  "updated_at" = COALESCE("updated_at", now())
WHERE "is_default" IS NULL
   OR "apply_discount_on" IS NULL
   OR "allow_rate_change" IS NULL
   OR "allow_discount_change" IS NULL
   OR "max_discount_percent" IS NULL
   OR "allow_negative_stock" IS NULL
   OR "validate_stock_on_save" IS NULL
   OR "hide_unavailable_items" IS NULL
   OR "auto_add_item_to_cart" IS NULL
   OR "print_receipt_on_complete" IS NULL
   OR "receipt_print_format" IS NULL
   OR "show_logo_on_receipt" IS NULL
   OR "default_payment_method" IS NULL
   OR "allow_credit_sale" IS NULL
   OR "status" IS NULL
   OR "created_at" IS NULL
   OR "updated_at" IS NULL;
--> statement-breakpoint

-- sale_items
UPDATE "sale_items"
SET
  "tax_amount" = COALESCE("tax_amount", 0),
  "tax_rate" = COALESCE("tax_rate", 0)
WHERE "tax_amount" IS NULL OR "tax_rate" IS NULL;
--> statement-breakpoint

-- sms_settings
UPDATE "sms_settings"
SET
  "created_at" = COALESCE("created_at", now()),
  "updated_at" = COALESCE("updated_at", now())
WHERE "created_at" IS NULL OR "updated_at" IS NULL;
--> statement-breakpoint

-- ==================== 2. NOT NULL CONSTRAINTS (ALTERS) ====================

-- email_settings
ALTER TABLE "email_settings"
  ALTER COLUMN "created_at" SET NOT NULL,
  ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- loyalty_programs
ALTER TABLE "loyalty_programs"
  ALTER COLUMN "collection_factor" SET NOT NULL,
  ALTER COLUMN "conversion_factor" SET NOT NULL,
  ALTER COLUMN "min_redemption_points" SET NOT NULL,
  ALTER COLUMN "points_expire" SET NOT NULL,
  ALTER COLUMN "expiry_days" SET NOT NULL,
  ALTER COLUMN "status" SET NOT NULL,
  ALTER COLUMN "created_at" SET NOT NULL,
  ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- notification_logs
ALTER TABLE "notification_logs"
  ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- notification_templates
ALTER TABLE "notification_templates"
  ALTER COLUMN "created_at" SET NOT NULL,
  ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- pos_closing_entries
ALTER TABLE "pos_closing_entries"
  ALTER COLUMN "total_sales" SET NOT NULL,
  ALTER COLUMN "total_returns" SET NOT NULL,
  ALTER COLUMN "net_sales" SET NOT NULL,
  ALTER COLUMN "total_transactions" SET NOT NULL,
  ALTER COLUMN "status" SET NOT NULL,
  ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- pos_opening_entries
ALTER TABLE "pos_opening_entries"
  ALTER COLUMN "status" SET NOT NULL,
  ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- pos_profile_payment_methods
ALTER TABLE "pos_profile_payment_methods"
  ALTER COLUMN "is_default" SET NOT NULL,
  ALTER COLUMN "allow_in_returns" SET NOT NULL,
  ALTER COLUMN "sort_order" SET NOT NULL;
--> statement-breakpoint

-- pos_profile_users
ALTER TABLE "pos_profile_users"
  ALTER COLUMN "is_default" SET NOT NULL,
  ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- pos_profiles
ALTER TABLE "pos_profiles"
  ALTER COLUMN "is_default" SET NOT NULL,
  ALTER COLUMN "apply_discount_on" SET NOT NULL,
  ALTER COLUMN "allow_rate_change" SET NOT NULL,
  ALTER COLUMN "allow_discount_change" SET NOT NULL,
  ALTER COLUMN "max_discount_percent" SET NOT NULL,
  ALTER COLUMN "allow_negative_stock" SET NOT NULL,
  ALTER COLUMN "validate_stock_on_save" SET NOT NULL,
  ALTER COLUMN "hide_unavailable_items" SET NOT NULL,
  ALTER COLUMN "auto_add_item_to_cart" SET NOT NULL,
  ALTER COLUMN "print_receipt_on_complete" SET NOT NULL,
  ALTER COLUMN "receipt_print_format" SET NOT NULL,
  ALTER COLUMN "show_logo_on_receipt" SET NOT NULL,
  ALTER COLUMN "default_payment_method" SET NOT NULL,
  ALTER COLUMN "allow_credit_sale" SET NOT NULL,
  ALTER COLUMN "status" SET NOT NULL,
  ALTER COLUMN "created_at" SET NOT NULL,
  ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- sale_items (large table: NOT VALID check -> VALIDATE -> SET NOT NULL -> DROP CHECK)
ALTER TABLE "sale_items" ADD CONSTRAINT "chk_sale_items_tax_not_null" CHECK ("tax_amount" IS NOT NULL AND "tax_rate" IS NOT NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "sale_items" VALIDATE CONSTRAINT "chk_sale_items_tax_not_null";
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "tax_amount" SET NOT NULL, ALTER COLUMN "tax_rate" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "sale_items" DROP CONSTRAINT "chk_sale_items_tax_not_null";
--> statement-breakpoint

-- sms_settings
ALTER TABLE "sms_settings"
  ALTER COLUMN "created_at" SET NOT NULL,
  ALTER COLUMN "updated_at" SET NOT NULL;
