ALTER TABLE "chart_of_accounts" ADD CONSTRAINT "chart_of_accounts_tenant_id_id_key" UNIQUE ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "accounting_settings" ADD COLUMN "delivery_revenue_account_id" uuid;
--> statement-breakpoint
ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_delivery_revenue_account_fk"
  FOREIGN KEY ("tenant_id", "delivery_revenue_account_id") REFERENCES "public"."chart_of_accounts" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "restaurant_bill_parts" ADD COLUMN "delivery_fee" numeric(14,3) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "restaurant_bill_parts" ADD CONSTRAINT "restaurant_bill_parts_delivery_fee_check"
  CHECK (delivery_fee >= 0 AND delivery_fee <= total);
--> statement-breakpoint
ALTER TABLE "restaurant_orders"
  DROP CONSTRAINT "restaurant_orders_check",
  ADD CONSTRAINT "restaurant_orders_check" CHECK (
  CASE WHEN split_mode IS NULL THEN num_nonnulls(split_currency,split_allocation_digest,split_automatic_batch_id)=0
  ELSE split_mode IN ('item','equal','remaining') AND ((order_type='dine_in' AND table_id IS NOT NULL) OR (order_type='delivery' AND table_id IS NULL)) AND sale_id IS NULL AND split_currency IS NOT NULL AND split_currency IN ('KWD','BHD','OMR','AED','SAR','QAR')
    AND split_allocation_digest IS NOT NULL AND split_allocation_digest ~ '^[0-9a-f]{64}$'
  END
);
--> statement-breakpoint
ALTER TABLE "sales"
  DROP CONSTRAINT "sales_check",
  ADD CONSTRAINT "sales_check" CHECK (
  CASE WHEN restaurant_bill_part_id IS NULL THEN num_nonnulls(restaurant_part_no,restaurant_part_count,restaurant_part_mode,restaurant_allocated_total, restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence)=0 ELSE restaurant_order_id IS NOT NULL AND (status<>'void' OR (NOT is_return AND restaurant_order_type IS NOT DISTINCT FROM 'delivery')) AND is_return=(return_against IS NOT NULL) AND (is_return OR (num_nonnulls(restaurant_part_no,restaurant_part_count,restaurant_part_mode, restaurant_allocated_total,restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence)=8 AND restaurant_part_no>0 AND restaurant_part_count>0 AND restaurant_part_mode IN ('item','equal','remaining'))) END
);
