-- Offline credit reservations and standalone terminal evidence. No historical backfill.
ALTER TABLE customers ADD COLUMN archived_at timestamptz, ADD COLUMN archived_by uuid,
  ADD CONSTRAINT offline_customer_archive_pair CHECK ((archived_at IS NULL) = (archived_by IS NULL)),
  ADD CONSTRAINT offline_customer_archiver_fk FOREIGN KEY (tenant_id,archived_by) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
-- Keep contact history on archived buyers. Only active contacts participate
-- in tenant uniqueness, just as after a physical removal.
DROP INDEX customers_tenant_email_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX customers_tenant_email_unique ON customers(tenant_id,email)
  WHERE archived_at IS NULL AND email IS NOT NULL AND email != '';
--> statement-breakpoint
DROP INDEX customers_tenant_phone_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX customers_tenant_phone_unique ON customers(tenant_id,phone)
  WHERE archived_at IS NULL AND phone IS NOT NULL AND phone != '';
--> statement-breakpoint
ALTER TABLE pos_offline_grants ADD COLUMN revoked_by uuid,
  ADD CONSTRAINT offline_grant_revocation_pair CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)) NOT VALID,
  ADD CONSTRAINT offline_grant_revoker_fk FOREIGN KEY (tenant_id,revoked_by) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
-- 0171 recorded no revoking actor. Enforce the pair on all new writes
-- without inventing an actor for an already revoked historical grant.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pos_offline_grants WHERE revoked_at IS NOT NULL AND revoked_by IS NULL) THEN
    ALTER TABLE pos_offline_grants VALIDATE CONSTRAINT offline_grant_revocation_pair;
  END IF;
END $$;
--> statement-breakpoint
GRANT UPDATE (revoked_by) ON pos_offline_grants TO app_user;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_grant_device_owner ON pos_offline_grants(tenant_id,branch_id,device_id,id);
--> statement-breakpoint
CREATE TABLE "pos_offline_credit_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"generation_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"state" varchar(10) DEFAULT 'active' NOT NULL,
	"archived_at" timestamptz,
	"archived_by" uuid,
	"settings_revision" bigint NOT NULL,
	"customer_id" uuid NOT NULL,
	"currency" varchar(3) NOT NULL,
	"customer_cap" numeric(14, 3) NOT NULL,
	"device_cap" numeric(14, 3) NOT NULL,
	"assigned_amount" numeric(14, 3) NOT NULL,
	"consumed_amount" numeric(14, 3) DEFAULT '0' NOT NULL,
	"released_amount" numeric(14, 3) DEFAULT '0' NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reconciled_at" timestamp with time zone,
	CONSTRAINT "offline_credit_bounds" CHECK (settings_revision >= 0 AND currency IN ('KWD','BHD','OMR','SAR','AED','QAR')
    AND assigned_amount > 0 AND assigned_amount <= customer_cap AND assigned_amount <= device_cap
    AND customer_cap < 'NaN'::numeric AND device_cap < 'NaN'::numeric
    AND consumed_amount >= 0 AND released_amount >= 0 AND consumed_amount + released_amount <= assigned_amount
    AND ((state='active' AND reconciled_at IS NULL AND released_amount=0 AND archived_at IS NULL AND archived_by IS NULL)
      OR (state='released' AND reconciled_at IS NOT NULL AND reconciled_at>=assigned_at AND archived_at IS NOT NULL
          AND archived_at>=reconciled_at AND archived_by IS NOT NULL AND consumed_amount+released_amount=assigned_amount)))
);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" DROP CONSTRAINT "offline_action_money";
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" DROP CONSTRAINT "offline_action_invoice";
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" DROP CONSTRAINT "pos_offline_actions_rule_1";
--> statement-breakpoint
ALTER TABLE "pos_offline_reviews" DROP CONSTRAINT "pos_offline_reviews_rule_0";
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ALTER COLUMN "action_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD COLUMN "report_reference" varchar(255);
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD COLUMN "report_terminal_id" varchar(100);
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD COLUMN "report_business_date" date;
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD COLUMN "coverage_from" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD COLUMN "coverage_to" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD COLUMN "report_digest" varchar(64);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "allocation_id" uuid;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_id" varchar(100);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_business_date" date;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_reference" varchar(255);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_reference_normalized" varchar(255);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_method" varchar(8);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_match_state" varchar(32);
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_report_event_id" uuid;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_matched_by" uuid;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD COLUMN "terminal_matched_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "pos_offline_devices" ADD COLUMN "active_generation_id" uuid;
--> statement-breakpoint
ALTER TABLE "pos_offline_devices" ADD COLUMN "active_device_cap" numeric(14, 3);
--> statement-breakpoint
ALTER TABLE "pos_offline_reviews" ADD COLUMN "flagged_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_credit_active" ON "pos_offline_credit_allocations" USING btree ("tenant_id","customer_id","device_id") WHERE reconciled_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_credit_owner" ON "pos_offline_credit_allocations" USING btree ("tenant_id","branch_id","device_id","id");
--> statement-breakpoint
CREATE INDEX "offline_credit_generation" ON "pos_offline_credit_allocations" USING btree ("tenant_id","device_id","generation_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_customer_owner" ON "customers" USING btree ("tenant_id","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_report_identity" ON "pos_offline_action_events" USING btree ("tenant_id","report_terminal_id","report_business_date","report_reference");
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_report_owner" ON "pos_offline_action_events" USING btree ("tenant_id","branch_id","report_terminal_id","report_business_date","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_approved_once" ON "pos_offline_actions" USING btree ("tenant_id","terminal_id","terminal_business_date","terminal_reference_normalized") WHERE terminal_match_state='matched_approved';
--> statement-breakpoint
CREATE UNIQUE INDEX "offline_generation_owner" ON "pos_offline_devices" USING btree ("tenant_id","active_generation_id");
--> statement-breakpoint
CREATE INDEX "offline_terminal_flags" ON "pos_offline_reviews" USING btree ("tenant_id","branch_id","flagged_at") WHERE flagged_at IS NOT NULL AND resolved_at IS NULL;
--> statement-breakpoint
ALTER TABLE "pos_offline_action_events" ADD CONSTRAINT "offline_report_fields" CHECK ((event_type='terminal_report' AND action_id IS NULL AND review_id IS NULL AND actor_user_id IS NOT NULL AND decision_id IS NOT NULL
    AND num_nonnulls(report_reference,report_terminal_id,report_business_date,coverage_from,coverage_to,report_digest)=6
    AND btrim(report_reference)<>'' AND btrim(report_terminal_id)<>'' AND coverage_from < coverage_to AND report_digest ~ '^[a-f0-9]{64}$')
    OR (event_type<>'terminal_report' AND action_id IS NOT NULL AND num_nonnulls(report_reference,report_terminal_id,report_business_date,coverage_from,coverage_to,report_digest)=0));
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_credit_action" CHECK (allocation_id IS NULL OR (operation='sale.create' AND cash_retained=0 AND amount>0));
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_terminal_fields" CHECK ((operation<>'payment.verify' AND num_nonnulls(terminal_id,terminal_business_date,terminal_reference,terminal_reference_normalized,terminal_method,terminal_match_state,terminal_report_event_id,terminal_matched_by,terminal_matched_at)=0)
    OR (operation='payment.verify' AND amount>0 AND cash_retained=0 AND num_nonnulls(terminal_id,terminal_business_date,terminal_method,terminal_match_state)=4
      AND btrim(terminal_id)<>'' AND terminal_method IN ('card','knet')
      AND (terminal_reference IS NULL)=(terminal_reference_normalized IS NULL)
      AND (terminal_reference IS NULL OR (btrim(terminal_reference)<>'' AND btrim(terminal_reference_normalized)<>''))
      AND ((terminal_match_state='awaiting_report' AND num_nonnulls(terminal_report_event_id,terminal_matched_by,terminal_matched_at)=0)
        OR (terminal_match_state IN ('unmatched','inconsistent','matched_approved','matched_declined') AND terminal_report_event_id IS NOT NULL
          AND ((terminal_match_state IN ('unmatched','inconsistent') AND num_nonnulls(terminal_matched_by,terminal_matched_at)=0)
            OR (terminal_match_state IN ('matched_approved','matched_declined') AND terminal_reference IS NOT NULL AND terminal_matched_by IS NOT NULL AND terminal_matched_at IS NOT NULL))))
      AND (sale_id IS NULL OR terminal_match_state='matched_approved')));
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_action_money" CHECK ((operation NOT IN ('sale.create','payment.verify') AND amount IS NULL AND currency IS NULL AND cash_retained IS NULL AND offline_receipt_no IS NULL) OR (operation IN ('sale.create','payment.verify') AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND amount IS NOT NULL AND amount >= 0 AND cash_retained IS NOT NULL AND cash_retained BETWEEN 0 AND amount));
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_action_invoice" CHECK (sale_id IS NULL OR (restaurant_order_id IS NOT NULL AND operation IN ('sale.create','order.complete','payment.verify')));
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "pos_offline_actions_rule_1" CHECK (operation IN ('order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff','sale.create','order.complete','payment.verify'));
--> statement-breakpoint
ALTER TABLE "pos_offline_devices" ADD CONSTRAINT "offline_generation_pair" CHECK ((active_generation_id IS NULL) = (active_device_cap IS NULL) AND active_device_cap > 0 AND active_device_cap < 'NaN'::numeric);
--> statement-breakpoint
ALTER TABLE "pos_offline_reviews" ADD CONSTRAINT "offline_terminal_flag" CHECK (flagged_at IS NULL OR category='terminal');
--> statement-breakpoint
ALTER TABLE "pos_offline_reviews" ADD CONSTRAINT "pos_offline_reviews_rule_0" CHECK (category IN ('conflict','quarantine','stock','delivery','late_sale','terminal'));
--> statement-breakpoint
CREATE INDEX offline_credit_grant ON pos_offline_credit_allocations(tenant_id,branch_id,device_id,grant_id);
--> statement-breakpoint
CREATE INDEX offline_credit_customer ON pos_offline_credit_allocations(tenant_id,customer_id,device_id);
--> statement-breakpoint
ALTER TABLE pos_offline_credit_allocations ADD CONSTRAINT offline_credit_archiver_fk
  FOREIGN KEY (tenant_id,archived_by) REFERENCES users(tenant_id,id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE pos_offline_credit_allocations ADD CONSTRAINT offline_credit_grant_fk
  FOREIGN KEY (tenant_id,branch_id,device_id,grant_id) REFERENCES pos_offline_grants(tenant_id,branch_id,device_id,id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "pos_offline_credit_allocations" ADD CONSTRAINT "offline_credit_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "pos_offline_credit_allocations" ADD CONSTRAINT "offline_credit_device_fk" FOREIGN KEY ("tenant_id","branch_id","device_id") REFERENCES "public"."pos_offline_devices"("tenant_id","branch_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "pos_offline_credit_allocations" ADD CONSTRAINT "offline_credit_customer_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "pos_offline_credit_allocations" ADD CONSTRAINT "offline_credit_user_fk" FOREIGN KEY ("tenant_id","assigned_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_allocation_fk" FOREIGN KEY ("tenant_id","branch_id","device_id","allocation_id") REFERENCES "public"."pos_offline_credit_allocations"("tenant_id","branch_id","device_id","id") ON DELETE restrict ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_match_user_fk" FOREIGN KEY ("tenant_id","terminal_matched_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "offline_match_report_fk" FOREIGN KEY ("tenant_id","branch_id","terminal_id","terminal_business_date","terminal_report_event_id") REFERENCES "public"."pos_offline_action_events"("tenant_id","branch_id","report_terminal_id","report_business_date","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION offline_guard_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='pos_offline_actions' THEN
    IF (to_jsonb(OLD) - ARRAY['sale_id','kitchen_order_id','restaurant_order_id','confirmed_at','state','reason_code','result','updated_at','terminal_match_state','terminal_report_event_id','terminal_matched_at','terminal_matched_by','terminal_reference','terminal_reference_normalized'])
       = (to_jsonb(NEW) - ARRAY['sale_id','kitchen_order_id','restaurant_order_id','confirmed_at','state','reason_code','result','updated_at','terminal_match_state','terminal_report_event_id','terminal_matched_at','terminal_matched_by','terminal_reference','terminal_reference_normalized'])
       AND ((NEW.terminal_reference,NEW.terminal_reference_normalized) IS NOT DISTINCT FROM (OLD.terminal_reference,OLD.terminal_reference_normalized)
            OR (OLD.operation='payment.verify' AND OLD.terminal_reference IS NULL AND NEW.terminal_reference IS NOT NULL
                AND NEW.terminal_reference_normalized=upper(NEW.terminal_reference)))
       AND (OLD.terminal_match_state IS NULL OR OLD.terminal_match_state NOT IN ('matched_approved','matched_declined') OR (NEW.terminal_match_state,NEW.terminal_report_event_id,NEW.terminal_matched_at,NEW.terminal_matched_by) IS NOT DISTINCT FROM (OLD.terminal_match_state,OLD.terminal_report_event_id,OLD.terminal_matched_at,OLD.terminal_matched_by))
       AND OLD.state NOT IN ('confirmed','resolved') THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='pos_offline_reviews' THEN
    IF NEW.revision=OLD.revision+1 AND OLD.resolved_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Immutable offline evidence or stale revision' USING ERRCODE='23514';
END $$;

--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD CONSTRAINT offline_report_branch_fk
FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE pos_offline_credit_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_credit_allocations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_credit_allocations FOR ALL TO app_user USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_credit_allocations AS RESTRICTIVE FOR ALL TO app_user USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids())) WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_credit_allocations FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (consumed_amount,released_amount,reconciled_at,state,archived_at,archived_by) ON pos_offline_credit_allocations TO app_user;
--> statement-breakpoint
GRANT UPDATE (active_generation_id,active_device_cap) ON pos_offline_devices TO app_user;
--> statement-breakpoint
GRANT UPDATE (flagged_at) ON pos_offline_reviews TO app_user;
--> statement-breakpoint
GRANT UPDATE (terminal_reference,terminal_reference_normalized,terminal_match_state,terminal_report_event_id,terminal_matched_at,terminal_matched_by) ON pos_offline_actions TO app_user;
--> statement-breakpoint
-- The caller owns the enrollment before inserting a generation. Serialize
-- direct inserts too, so a second writer cannot exceed its aggregate cap.
CREATE FUNCTION offline_check_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Permanent allocation history' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.reconciled_at IS NOT NULL OR NEW.consumed_amount < OLD.consumed_amount OR
       (NEW.state='released' AND NEW.consumed_amount<>OLD.consumed_amount) OR
       (to_jsonb(NEW)-ARRAY['consumed_amount','released_amount','reconciled_at','state','archived_at','archived_by']) <>
       (to_jsonb(OLD)-ARRAY['consumed_amount','released_amount','reconciled_at','state','archived_at','archived_by']) THEN
      RAISE EXCEPTION 'Immutable allocation' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM pos_offline_devices WHERE tenant_id=NEW.tenant_id AND branch_id=NEW.branch_id
    AND id=NEW.device_id AND revoked_at IS NULL AND active_generation_id=NEW.generation_id AND active_device_cap=NEW.device_cap
    FOR NO KEY UPDATE;
  IF NOT FOUND OR NEW.reconciled_at IS NOT NULL OR NEW.consumed_amount<>0 OR EXISTS (
    SELECT 1 FROM pos_offline_credit_allocations WHERE tenant_id=NEW.tenant_id AND device_id=NEW.device_id
      AND generation_id=NEW.generation_id AND (settings_revision<>NEW.settings_revision OR currency<>NEW.currency OR reconciled_at IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Invalid generation' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM pos_offline_grants WHERE tenant_id=NEW.tenant_id AND branch_id=NEW.branch_id
    AND device_id=NEW.device_id AND id=NEW.grant_id AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive grant' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM customers WHERE tenant_id=NEW.tenant_id AND id=NEW.customer_id AND archived_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive customer' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER offline_assignment_guard BEFORE INSERT OR UPDATE OR DELETE ON pos_offline_credit_allocations
FOR EACH ROW EXECUTE FUNCTION offline_check_assignment();
--> statement-breakpoint
-- Evaluate final state after all assignments and the enrollment have changed.
CREATE FUNCTION offline_check_generation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  device uuid;
  generation uuid;
  ceiling numeric;
  reserved numeric;
  mismatched boolean;
BEGIN
  IF TG_TABLE_NAME='pos_offline_devices' THEN device:=NEW.id; ELSE device:=NEW.device_id; END IF;
  SELECT active_generation_id,active_device_cap INTO generation,ceiling FROM pos_offline_devices
    WHERE tenant_id=NEW.tenant_id AND branch_id=NEW.branch_id AND id=device;
  SELECT sum(assigned_amount),bool_or(generation_id IS DISTINCT FROM generation OR device_cap IS DISTINCT FROM ceiling)
    INTO reserved,mismatched FROM pos_offline_credit_allocations
    WHERE tenant_id=NEW.tenant_id AND branch_id=NEW.branch_id AND device_id=device AND reconciled_at IS NULL;
  IF (generation IS NULL)<>(reserved IS NULL) OR mismatched OR reserved>ceiling THEN
    RAISE EXCEPTION 'Incomplete or overallocated generation' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER offline_generation_device AFTER INSERT OR UPDATE OF active_generation_id,active_device_cap ON pos_offline_devices
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION offline_check_generation();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER offline_generation_allocation AFTER INSERT OR UPDATE OF reconciled_at ON pos_offline_credit_allocations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION offline_check_generation();
--> statement-breakpoint
-- Production callers take the issuing device locks first, in UUID order.
-- This invoker trigger runs in the same tenant transaction as the parent change.
CREATE FUNCTION offline_release_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor uuid;
  enrollment uuid;
  branch uuid;
  buyer uuid;
  issuing_grant uuid;
  target record;
  instant timestamptz;
BEGIN
  IF TG_TABLE_NAME='customers' THEN
    IF current_user='app_user' AND NOT pospay_branch_scope_all() THEN
      RAISE EXCEPTION 'Company scope required' USING ERRCODE='42501';
    END IF;
    buyer:=NEW.id;
    actor:=NEW.archived_by;
  ELSE
    actor:=NEW.revoked_by;
    branch:=NEW.branch_id;
    IF TG_TABLE_NAME='pos_offline_devices' THEN
      enrollment:=NEW.id;
      NEW.active_generation_id:=NULL;
      NEW.active_device_cap:=NULL;
    ELSE
      enrollment:=NEW.device_id;
      issuing_grant:=NEW.id;
    END IF;
  END IF;

  FOR target IN
    SELECT DISTINCT device_id,branch_id FROM pos_offline_credit_allocations
    WHERE tenant_id=NEW.tenant_id AND state='active'
      AND (enrollment IS NULL OR device_id=enrollment)
      AND (branch IS NULL OR branch_id=branch)
      AND (buyer IS NULL OR customer_id=buyer)
      AND (issuing_grant IS NULL OR grant_id=issuing_grant)
    ORDER BY device_id
  LOOP
    PERFORM 1 FROM pos_offline_devices WHERE tenant_id=NEW.tenant_id AND branch_id=target.branch_id
      AND id=target.device_id FOR NO KEY UPDATE;
    instant:=clock_timestamp();
    UPDATE pos_offline_credit_allocations
      SET state='released', released_amount=assigned_amount-consumed_amount,
          reconciled_at=greatest(instant,assigned_at), archived_at=greatest(instant,assigned_at), archived_by=actor
      WHERE tenant_id=NEW.tenant_id AND branch_id=target.branch_id AND device_id=target.device_id
        AND state='active' AND (buyer IS NULL OR customer_id=buyer)
        AND (issuing_grant IS NULL OR grant_id=issuing_grant);

    IF TG_TABLE_NAME<>'pos_offline_devices' AND NOT EXISTS (
      SELECT 1 FROM pos_offline_credit_allocations WHERE tenant_id=NEW.tenant_id
        AND branch_id=target.branch_id AND device_id=target.device_id AND state='active'
    ) THEN
      UPDATE pos_offline_devices SET active_generation_id=NULL,active_device_cap=NULL
        WHERE tenant_id=NEW.tenant_id AND branch_id=target.branch_id AND id=target.device_id;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER offline_release_device BEFORE UPDATE OF revoked_at ON pos_offline_devices
FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
EXECUTE FUNCTION offline_release_allocations();
--> statement-breakpoint
CREATE TRIGGER offline_release_grant BEFORE UPDATE OF revoked_at ON pos_offline_grants
FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
EXECUTE FUNCTION offline_release_allocations();
--> statement-breakpoint
CREATE TRIGGER offline_release_customer BEFORE UPDATE OF archived_at ON customers
FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
EXECUTE FUNCTION offline_release_allocations();
