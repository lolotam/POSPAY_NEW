ALTER TABLE "chart_of_accounts" ADD COLUMN "system_key" text;--> statement-breakpoint
ALTER TABLE "layaway_payments" ADD COLUMN "auto_post_sales" boolean;--> statement-breakpoint
ALTER TABLE "layaway_payments" ADD COLUMN "tender_account_id" uuid;--> statement-breakpoint
ALTER TABLE "layaway_payments" ADD COLUMN "advance_account_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "layaway_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "layaway_completion_evidence" jsonb;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_layaway_id_layaways_id_fk" FOREIGN KEY ("layaway_id") REFERENCES "public"."layaways"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chart_of_accounts_tenant_system_key_key" ON "chart_of_accounts" USING btree ("tenant_id","system_key") WHERE "chart_of_accounts"."system_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_layaway_payments_tenant_layaway" ON "layaway_payments" USING btree ("tenant_id","layaway_id");--> statement-breakpoint
CREATE UNIQUE INDEX "layaways_tenant_id_id_key" ON "layaways" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_tenant_layaway_key" ON "payments" USING btree ("tenant_id","layaway_id") WHERE "payments"."layaway_id" IS NOT NULL;
