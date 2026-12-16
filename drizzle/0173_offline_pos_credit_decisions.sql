CREATE TABLE "pos_offline_credit_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"decision_id" text NOT NULL,
	"outcome" text NOT NULL,
	"amount" numeric(14, 3) NOT NULL,
	"actor_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offline_credit_decision_shape" CHECK (outcome IN ('assigned','consumed','released') AND amount >= 0 AND amount < 'NaN'::numeric AND length(trim(decision_id)) > 0)
);
--> statement-breakpoint
ALTER TABLE "pos_offline_credit_decisions" ADD CONSTRAINT "offline_credit_decision_actor_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_offline_credit_decisions" ADD CONSTRAINT "offline_credit_decision_allocation_fk" FOREIGN KEY ("tenant_id","branch_id","device_id","allocation_id") REFERENCES "public"."pos_offline_credit_allocations"("tenant_id","branch_id","device_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "offline_credit_decision_identity" ON "pos_offline_credit_decisions" USING btree ("tenant_id","decision_id");--> statement-breakpoint
CREATE INDEX "offline_credit_decision_owner" ON "pos_offline_credit_decisions" USING btree ("tenant_id","branch_id","device_id","allocation_id");
--> statement-breakpoint
ALTER TABLE pos_offline_credit_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_credit_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_credit_decisions FOR ALL TO app_user USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_credit_decisions AS RESTRICTIVE FOR ALL TO app_user USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids())) WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_credit_decisions FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON pos_offline_credit_decisions TO app_user;
