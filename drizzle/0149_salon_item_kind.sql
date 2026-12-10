-- Salon station 4.2: the catalog of a company holds products and services.
--
-- A service is something the company performs, not a good it keeps: it has a
-- duration in minutes and it is never stock-tracked. Every existing row stays
-- a product, so no backfill is needed.
CREATE TYPE "public"."item_kind" AS ENUM('product', 'service');
--> statement-breakpoint
ALTER TABLE "public"."items" ADD COLUMN "kind" "item_kind" DEFAULT 'product' NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."items" ADD COLUMN "duration_minutes" integer;
--> statement-breakpoint
-- The three rules below are the backstop of the service rules of the API.
-- They are added NOT VALID first, so the table keeps a short lock, and are
-- validated right after.
ALTER TABLE "public"."items" ADD CONSTRAINT "items_service_duration" CHECK ("items"."kind" <> 'service' OR ("items"."duration_minutes" IS NOT NULL AND "items"."duration_minutes" > 0)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "public"."items" VALIDATE CONSTRAINT "items_service_duration";
--> statement-breakpoint
ALTER TABLE "public"."items" ADD CONSTRAINT "items_product_no_duration" CHECK ("items"."kind" = 'service' OR "items"."duration_minutes" IS NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "public"."items" VALIDATE CONSTRAINT "items_product_no_duration";
--> statement-breakpoint
ALTER TABLE "public"."items" ADD CONSTRAINT "items_service_no_stock" CHECK ("items"."kind" <> 'service' OR ("items"."track_stock" = false AND "items"."track_batches" = false AND "items"."track_serial_numbers" = false)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "public"."items" VALIDATE CONSTRAINT "items_service_no_stock";
