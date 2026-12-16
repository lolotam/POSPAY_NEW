CREATE TABLE "leave_approval_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"enabled" boolean NOT NULL,
	"version" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_approval_grants_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_approval_grants_user" UNIQUE("tenant_id","user_id"),
	CONSTRAINT "leave_approval_grants_version" CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"paid" boolean NOT NULL,
	"retired" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_types_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_types_name_key" UNIQUE("tenant_id","name"),
	CONSTRAINT "leave_types_name" CHECK (name <> '' AND name = btrim(name) AND name = btrim(name, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
);
--> statement-breakpoint
CREATE TABLE "leave_allowances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"calendar_year" integer NOT NULL,
	"opening_days" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_allowances_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_allowances_annual" UNIQUE("tenant_id","user_id","type_id","calendar_year"),
	CONSTRAINT "leave_allowances_subject" UNIQUE("tenant_id","id","user_id","type_id","calendar_year"),
	CONSTRAINT "leave_allowances_year" CHECK (calendar_year BETWEEN 1 AND 9999),
	CONSTRAINT "leave_allowances_opening" CHECK (opening_days >= 0)
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"type_name" text NOT NULL,
	"paid" boolean NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"time_zone" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"request_reason" text,
	"state" text NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "leave_requests_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_requests_subject" UNIQUE("tenant_id","id","user_id","type_id"),
	CONSTRAINT "leave_requests_coverage" UNIQUE("tenant_id","id","user_id","branch_id"),
	CONSTRAINT "leave_requests_name" CHECK (btrim(type_name, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''),
	CONSTRAINT "leave_requests_zone" CHECK (btrim(time_zone, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''),
	CONSTRAINT "leave_requests_dates" CHECK (end_date - start_date BETWEEN 0 AND 365),
	CONSTRAINT "leave_requests_reason" CHECK (request_reason IS NULL OR (request_reason IS NOT NULL AND char_length(request_reason) BETWEEN 1 AND 500 AND request_reason = btrim(request_reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))),
	CONSTRAINT "leave_requests_state" CHECK ((state = 'pending' AND version = 1)
    OR (state IN ('approved','rejected','withdrawn') AND version = 2)
    OR (state = 'cancelled' AND version = 3))
);
--> statement-breakpoint
CREATE TABLE "leave_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"allowance_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"calendar_year" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"delta_days" integer NOT NULL,
	"request_id" uuid,
	"reason" text,
	CONSTRAINT "leave_movements_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_movements_actor" CHECK (actor_id <> user_id),
	CONSTRAINT "leave_movements_kind" CHECK ((kind = 'adjust' AND delta_days <> 0 AND request_id IS NULL AND reason IS NOT NULL AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
    OR (kind = 'debit' AND delta_days < 0 AND request_id IS NOT NULL AND reason IS NULL)
    OR (kind = 'credit' AND delta_days > 0 AND request_id IS NOT NULL AND reason IS NULL))
);
--> statement-breakpoint
CREATE TABLE "leave_dates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"day" date NOT NULL,
	"occurrence_id" uuid,
	"binding_revision" text NOT NULL,
	"active" boolean NOT NULL,
	CONSTRAINT "leave_dates_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_dates_day" UNIQUE("tenant_id","request_id","day"),
	CONSTRAINT "leave_dates_binding" CHECK (btrim(binding_revision, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> '')
);
--> statement-breakpoint
CREATE TABLE "leave_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"state" text NOT NULL,
	"request_version" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text,
	CONSTRAINT "leave_events_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_events_version" UNIQUE("tenant_id","request_id","request_version"),
	CONSTRAINT "leave_events_subject" UNIQUE("tenant_id","id","user_id"),
	CONSTRAINT "leave_events_state" CHECK ((state = 'pending' AND request_version = 1)
    OR (state IN ('approved','rejected','withdrawn') AND request_version = 2)
    OR (state = 'cancelled' AND request_version = 3)),
	CONSTRAINT "leave_events_actor" CHECK ((state IN ('pending','withdrawn')) = (actor_id = user_id)),
	CONSTRAINT "leave_events_reason" CHECK ((state IN ('rejected','cancelled') AND reason IS NOT NULL AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
    OR (state NOT IN ('rejected','cancelled') AND reason IS NULL))
);
--> statement-breakpoint
CREATE TABLE "leave_decision_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"recipient_account_id" uuid NOT NULL,
	"notification_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_decision_notices_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_decision_notices_event" UNIQUE("tenant_id","event_id"),
	CONSTRAINT "leave_decision_notices_inbox" UNIQUE("notification_id")
);
--> statement-breakpoint
CREATE TABLE "overtime_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"source_revision" text NOT NULL,
	"proposed_minutes" integer NOT NULL,
	"approved_minutes" integer NOT NULL,
	"decision" text NOT NULL,
	"reason" text,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"supersedes_id" uuid,
	"replacement_reason" text,
	CONSTRAINT "overtime_decisions_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "overtime_decisions_source" UNIQUE("tenant_id","id","occurrence_id","source_revision"),
	CONSTRAINT "overtime_decisions_actor" CHECK (decided_by <> user_id),
	CONSTRAINT "overtime_decisions_digest" CHECK (source_revision ~ '^ot:v1:[0-9a-f]{64}$'),
	CONSTRAINT "overtime_decisions_minutes" CHECK (proposed_minutes > 0 AND approved_minutes BETWEEN 0 AND proposed_minutes),
	CONSTRAINT "overtime_decisions_decision" CHECK ((decision = 'approved' AND approved_minutes = proposed_minutes AND reason IS NULL)
    OR (((decision = 'partial' AND approved_minutes > 0 AND approved_minutes < proposed_minutes)
      OR (decision = 'rejected' AND approved_minutes = 0)) AND reason IS NOT NULL AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))),
	CONSTRAINT "overtime_decisions_replacement" CHECK ((supersedes_id IS NULL AND replacement_reason IS NULL)
    OR (supersedes_id IS NOT NULL AND supersedes_id <> id AND replacement_reason IS NOT NULL AND char_length(replacement_reason) BETWEEN 1 AND 500 AND replacement_reason = btrim(replacement_reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')))
);
--> statement-breakpoint
ALTER TABLE "leave_approval_grants" ADD CONSTRAINT "leave_approval_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_approval_grants" ADD CONSTRAINT "leave_approval_grants_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_approval_grants" ADD CONSTRAINT "leave_approval_grants_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_allowances" ADD CONSTRAINT "leave_allowances_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_allowances" ADD CONSTRAINT "leave_allowances_type_id_fk" FOREIGN KEY ("tenant_id","type_id") REFERENCES "public"."leave_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_allowances" ADD CONSTRAINT "leave_allowances_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_allowances" ADD CONSTRAINT "leave_allowances_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_type_id_fk" FOREIGN KEY ("tenant_id","type_id") REFERENCES "public"."leave_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_movements" ADD CONSTRAINT "leave_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_movements" ADD CONSTRAINT "leave_movements_allowance_id_fk" FOREIGN KEY ("tenant_id","allowance_id","user_id","type_id","calendar_year") REFERENCES "public"."leave_allowances"("tenant_id","id","user_id","type_id","calendar_year") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_movements" ADD CONSTRAINT "leave_movements_request_id_fk" FOREIGN KEY ("tenant_id","request_id","user_id","type_id") REFERENCES "public"."leave_requests"("tenant_id","id","user_id","type_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_movements" ADD CONSTRAINT "leave_movements_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_movements" ADD CONSTRAINT "leave_movements_actor_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_dates" ADD CONSTRAINT "leave_dates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_dates" ADD CONSTRAINT "leave_dates_request_id_fk" FOREIGN KEY ("tenant_id","request_id","user_id","branch_id") REFERENCES "public"."leave_requests"("tenant_id","id","user_id","branch_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_dates" ADD CONSTRAINT "leave_dates_occurrence_id_fk" FOREIGN KEY ("tenant_id","occurrence_id","user_id","branch_id") REFERENCES "public"."attendance_occurrences"("tenant_id","id","user_id","branch_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_dates" ADD CONSTRAINT "leave_dates_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_dates" ADD CONSTRAINT "leave_dates_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_events" ADD CONSTRAINT "leave_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_events" ADD CONSTRAINT "leave_events_request_id_fk" FOREIGN KEY ("tenant_id","request_id","user_id","branch_id") REFERENCES "public"."leave_requests"("tenant_id","id","user_id","branch_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_events" ADD CONSTRAINT "leave_events_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_events" ADD CONSTRAINT "leave_events_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_events" ADD CONSTRAINT "leave_events_actor_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_decision_notices" ADD CONSTRAINT "leave_decision_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_decision_notices" ADD CONSTRAINT "leave_decision_notices_event_id_fk" FOREIGN KEY ("tenant_id","event_id","user_id") REFERENCES "public"."leave_events"("tenant_id","id","user_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "leave_decision_notices" ADD CONSTRAINT "leave_decision_notices_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ADD CONSTRAINT "overtime_decisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ADD CONSTRAINT "overtime_decisions_occurrence_id_fk" FOREIGN KEY ("tenant_id","occurrence_id","user_id","branch_id") REFERENCES "public"."attendance_occurrences"("tenant_id","id","user_id","branch_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ADD CONSTRAINT "overtime_decisions_supersedes_id_fk" FOREIGN KEY ("tenant_id","supersedes_id","occurrence_id","source_revision") REFERENCES "public"."overtime_decisions"("tenant_id","id","occurrence_id","source_revision") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ADD CONSTRAINT "overtime_decisions_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ADD CONSTRAINT "overtime_decisions_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ADD CONSTRAINT "overtime_decisions_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "leave_requests_queue" ON "leave_requests" USING btree ("tenant_id","branch_id","state","start_date","id");
--> statement-breakpoint
CREATE INDEX "leave_requests_history" ON "leave_requests" USING btree ("tenant_id","user_id","submitted_at","id");
--> statement-breakpoint
CREATE INDEX "leave_requests_pending" ON "leave_requests" USING btree ("tenant_id","user_id","state","start_date","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "leave_movements_once" ON "leave_movements" USING btree ("tenant_id","allowance_id","request_id","kind") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "leave_movements_history" ON "leave_movements" USING btree ("tenant_id","allowance_id","recorded_at","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "leave_dates_active" ON "leave_dates" USING btree ("tenant_id","user_id","day") WHERE active;
--> statement-breakpoint
CREATE INDEX "leave_dates_branch" ON "leave_dates" USING btree ("tenant_id","branch_id","day","user_id");
--> statement-breakpoint
CREATE INDEX "leave_dates_occurrence" ON "leave_dates" USING btree ("tenant_id","occurrence_id");
--> statement-breakpoint
CREATE INDEX "leave_events_history" ON "leave_events" USING btree ("tenant_id","user_id","recorded_at","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "overtime_decisions_initial" ON "overtime_decisions" USING btree ("tenant_id","occurrence_id","source_revision") WHERE supersedes_id IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "overtime_decisions_successor" ON "overtime_decisions" USING btree ("tenant_id","supersedes_id") WHERE supersedes_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "overtime_decisions_history" ON "overtime_decisions" USING btree ("tenant_id","branch_id","user_id","decided_at","id");
--> statement-breakpoint
ALTER TABLE "leave_approval_grants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_approval_grants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_approval_grants" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_approval_grants FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_approval_grants TO app_user;
--> statement-breakpoint
GRANT UPDATE (enabled, version, updated_by, updated_at) ON leave_approval_grants TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_types" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_types" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_types FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_types TO app_user;
--> statement-breakpoint
GRANT UPDATE (retired) ON leave_types TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_allowances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_allowances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_allowances" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_allowances FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_allowances TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_requests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_requests" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_requests FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_requests TO app_user;
--> statement-breakpoint
GRANT UPDATE (state, version) ON leave_requests TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_movements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_movements" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_movements" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_movements FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_movements TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_dates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_dates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_dates" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_dates FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_dates TO app_user;
--> statement-breakpoint
GRANT UPDATE (occurrence_id, binding_revision, active) ON leave_dates TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_events" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_events FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_events TO app_user;
--> statement-breakpoint
ALTER TABLE "leave_decision_notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leave_decision_notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "leave_decision_notices" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON leave_decision_notices FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON leave_decision_notices TO app_user;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "overtime_decisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "overtime_decisions" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON overtime_decisions FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON overtime_decisions TO app_user;
--> statement-breakpoint
CREATE FUNCTION public.publish_leave_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $body$
DECLARE company_slug text;
BEGIN
  IF TG_OP <> 'INSERT' OR TG_WHEN <> 'AFTER' OR TG_RELID <> 'public.leave_decision_notices'::regclass
     OR NEW.tenant_id IS DISTINCT FROM current_setting('app.tenant_id', true)::uuid THEN
    RAISE EXCEPTION 'Invalid publication context' USING ERRCODE = '42501';
  END IF;

  SELECT t.slug INTO company_slug
    FROM public.leave_events e
    JOIN public.leave_requests r ON r.tenant_id = e.tenant_id AND r.id = e.request_id
      AND r.user_id = e.user_id AND r.branch_id = e.branch_id AND r.state = e.state AND r.version = e.request_version
    JOIN public.tenants t ON t.id = e.tenant_id AND t.status = 'active'
    JOIN public.users u ON u.tenant_id = e.tenant_id AND u.id = e.user_id AND u.is_active
    JOIN public.accounts a ON a.id = u.account_id AND a.is_active
    JOIN public.employee_profiles p ON p.tenant_id = u.tenant_id AND p.user_id = u.id AND p.employment_status = 'active'
   WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.event_id AND e.user_id = NEW.user_id
     AND e.state IN ('approved','rejected','cancelled') AND u.account_id = NEW.recipient_account_id
     AND (SELECT count(*) FROM public.users l WHERE l.tenant_id = u.tenant_id AND l.account_id = u.account_id) = 1
     AND (SELECT count(*) = 1 AND bool_and(m.is_active) FROM public.account_tenants m
           WHERE m.tenant_id = u.tenant_id AND m.account_id = u.account_id);

  IF company_slug IS NULL THEN
    RAISE EXCEPTION 'Invalid leave decision recipient or event' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.account_notifications (id, account_id, type, title, message, link, metadata)
  VALUES (NEW.notification_id, NEW.recipient_account_id, 'salon_leave_decision',
          'staff.leave.decisionNotice.title', 'staff.leave.decisionNotice.message',
          '/c/' || company_slug || '/leave', jsonb_build_object('tenantId', NEW.tenant_id));
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.publish_leave_decision() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE TRIGGER leave_decision_publish AFTER INSERT ON public.leave_decision_notices
  FOR EACH ROW EXECUTE FUNCTION public.publish_leave_decision();
