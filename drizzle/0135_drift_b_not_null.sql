-- Schema drift stage B: backfill NULLs with column defaults and enforce NOT NULL
-- on the 47 columns declared .notNull() in schema.ts across 11 tables.

-- email_settings
UPDATE "email_settings" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "email_settings" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint
UPDATE "email_settings" SET "updated_at" = now() WHERE "updated_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "email_settings" ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- loyalty_programs
UPDATE "loyalty_programs" SET "collection_factor" = 1 WHERE "collection_factor" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "collection_factor" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "conversion_factor" = 0.01 WHERE "conversion_factor" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "conversion_factor" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "min_redemption_points" = 100 WHERE "min_redemption_points" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "min_redemption_points" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "points_expire" = false WHERE "points_expire" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "points_expire" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "expiry_days" = 365 WHERE "expiry_days" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "expiry_days" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "status" = 'active' WHERE "status" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "status" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint
UPDATE "loyalty_programs" SET "updated_at" = now() WHERE "updated_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- notification_logs
UPDATE "notification_logs" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "notification_logs" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- notification_templates
UPDATE "notification_templates" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "notification_templates" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint
UPDATE "notification_templates" SET "updated_at" = now() WHERE "updated_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "notification_templates" ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- pos_closing_entries
UPDATE "pos_closing_entries" SET "total_sales" = 0 WHERE "total_sales" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "total_sales" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_closing_entries" SET "total_returns" = 0 WHERE "total_returns" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "total_returns" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_closing_entries" SET "net_sales" = 0 WHERE "net_sales" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "net_sales" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_closing_entries" SET "total_transactions" = 0 WHERE "total_transactions" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "total_transactions" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_closing_entries" SET "status" = 'draft' WHERE "status" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "status" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_closing_entries" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- pos_opening_entries
UPDATE "pos_opening_entries" SET "status" = 'open' WHERE "status" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_opening_entries" ALTER COLUMN "status" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_opening_entries" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_opening_entries" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- pos_profile_payment_methods
UPDATE "pos_profile_payment_methods" SET "is_default" = false WHERE "is_default" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profile_payment_methods" ALTER COLUMN "is_default" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profile_payment_methods" SET "allow_in_returns" = true WHERE "allow_in_returns" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profile_payment_methods" ALTER COLUMN "allow_in_returns" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profile_payment_methods" SET "sort_order" = 0 WHERE "sort_order" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profile_payment_methods" ALTER COLUMN "sort_order" SET NOT NULL;
--> statement-breakpoint

-- pos_profile_users
UPDATE "pos_profile_users" SET "is_default" = false WHERE "is_default" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profile_users" ALTER COLUMN "is_default" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profile_users" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profile_users" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint

-- pos_profiles
UPDATE "pos_profiles" SET "is_default" = false WHERE "is_default" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "is_default" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "apply_discount_on" = 'grand_total' WHERE "apply_discount_on" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "apply_discount_on" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "allow_rate_change" = true WHERE "allow_rate_change" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "allow_rate_change" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "allow_discount_change" = true WHERE "allow_discount_change" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "allow_discount_change" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "max_discount_percent" = 100 WHERE "max_discount_percent" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "max_discount_percent" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "allow_negative_stock" = false WHERE "allow_negative_stock" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "allow_negative_stock" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "validate_stock_on_save" = true WHERE "validate_stock_on_save" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "validate_stock_on_save" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "hide_unavailable_items" = true WHERE "hide_unavailable_items" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "hide_unavailable_items" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "auto_add_item_to_cart" = false WHERE "auto_add_item_to_cart" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "auto_add_item_to_cart" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "print_receipt_on_complete" = false WHERE "print_receipt_on_complete" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "print_receipt_on_complete" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "receipt_print_format" = '80mm' WHERE "receipt_print_format" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "receipt_print_format" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "show_logo_on_receipt" = true WHERE "show_logo_on_receipt" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "show_logo_on_receipt" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "default_payment_method" = 'cash' WHERE "default_payment_method" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "default_payment_method" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "allow_credit_sale" = true WHERE "allow_credit_sale" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "allow_credit_sale" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "status" = 'active' WHERE "status" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "status" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint
UPDATE "pos_profiles" SET "updated_at" = now() WHERE "updated_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "updated_at" SET NOT NULL;
--> statement-breakpoint

-- sale_items
UPDATE "sale_items" SET "tax_amount" = 0 WHERE "tax_amount" IS NULL;
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "tax_amount" SET NOT NULL;
--> statement-breakpoint
UPDATE "sale_items" SET "tax_rate" = 0 WHERE "tax_rate" IS NULL;
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "tax_rate" SET NOT NULL;
--> statement-breakpoint

-- sms_settings
UPDATE "sms_settings" SET "created_at" = now() WHERE "created_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "sms_settings" ALTER COLUMN "created_at" SET NOT NULL;
--> statement-breakpoint
UPDATE "sms_settings" SET "updated_at" = now() WHERE "updated_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "sms_settings" ALTER COLUMN "updated_at" SET NOT NULL;
