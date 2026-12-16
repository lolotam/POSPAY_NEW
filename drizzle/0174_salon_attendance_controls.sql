CREATE TABLE "attendance_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"radius_m" double precision DEFAULT 100 NOT NULL,
	"version" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_areas_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_areas_branch" UNIQUE("tenant_id","branch_id"),
	CONSTRAINT "attendance_areas_version" CHECK (version > 0),
	CONSTRAINT "attendance_areas_latitude" CHECK (latitude BETWEEN -90 AND 90),
	CONSTRAINT "attendance_areas_longitude" CHECK (longitude BETWEEN -180 AND 180),
	CONSTRAINT "attendance_areas_radius" CHECK (radius_m BETWEEN 25 AND 500)
);
--> statement-breakpoint
CREATE TABLE "attendance_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"definition_id" uuid NOT NULL,
	"definition_version" integer NOT NULL,
	"branch_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"working_date" date NOT NULL,
	"end_date" date NOT NULL,
	"time_zone" text NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"start_offset_minutes" integer NOT NULL,
	"end_offset_minutes" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"grace_minutes" integer NOT NULL,
	"policy_version" integer NOT NULL,
	"published_by" uuid NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "attendance_occurrences_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_occurrences_subject" UNIQUE("tenant_id","id","user_id","branch_id"),
	CONSTRAINT "attendance_occurrences_name" CHECK (name <> '' AND name = btrim(name, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')),
	CONSTRAINT "attendance_occurrences_hours" CHECK (start_time < time '24:00' AND end_time < time '24:00' AND start_time <> end_time),
	CONSTRAINT "attendance_occurrences_zone" CHECK (btrim(time_zone, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''),
	CONSTRAINT "attendance_occurrences_versions" CHECK (definition_version > 0 AND policy_version > 0),
	CONSTRAINT "attendance_occurrences_grace" CHECK (grace_minutes >= 0),
	CONSTRAINT "attendance_occurrences_offsets" CHECK (start_offset_minutes BETWEEN -720 AND 840 AND end_offset_minutes BETWEEN -720 AND 840),
	CONSTRAINT "attendance_occurrences_dates" CHECK (end_date = working_date + CASE WHEN end_time < start_time THEN 1 ELSE 0 END),
	CONSTRAINT "attendance_occurrences_interval" CHECK (ends_at > starts_at),
	CONSTRAINT "attendance_occurrences_cancellation" CHECK ((cancelled_at IS NULL AND cancelled_by IS NULL)
    OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL AND cancelled_at >= published_at))
);
--> statement-breakpoint
CREATE TABLE "attendance_past_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"kind" text NOT NULL,
	"before_results" jsonb NOT NULL,
	"after_results" jsonb NOT NULL,
	"attendance_id" uuid,
	"start_at" timestamp with time zone,
	"start_timezone" text,
	"start_local_date" date,
	"start_local_time" time,
	"start_offset_minutes" integer,
	"end_at" timestamp with time zone,
	"end_timezone" text,
	"end_local_date" date,
	"end_local_time" time,
	"end_offset_minutes" integer,
	CONSTRAINT "attendance_corrections_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_corrections_kind" CHECK (kind IN ('clock_in', 'clock_out', 'visit')),
	CONSTRAINT "attendance_corrections_recorder" CHECK (recorded_by <> user_id),
	CONSTRAINT "attendance_corrections_reason" CHECK (char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')),
	CONSTRAINT "attendance_corrections_results" CHECK (jsonb_typeof(before_results) = 'array' AND jsonb_typeof(after_results) = 'array'),
	CONSTRAINT "attendance_corrections_variant" CHECK ((
    kind IN ('clock_in', 'clock_out') AND attendance_id IS NOT NULL AND
      start_at IS NULL AND
      start_timezone IS NULL AND
      start_local_date IS NULL AND
      start_local_time IS NULL AND
      start_offset_minutes IS NULL AND
      end_at IS NULL AND
      end_timezone IS NULL AND
      end_local_date IS NULL AND
      end_local_time IS NULL AND
      end_offset_minutes IS NULL
  ) OR (
    kind = 'visit' AND attendance_id IS NULL AND
      start_at IS NOT NULL AND
      start_timezone IS NOT NULL AND
      start_local_date IS NOT NULL AND
      start_local_time IS NOT NULL AND
      start_offset_minutes IS NOT NULL AND
      end_at IS NOT NULL AND
      end_timezone IS NOT NULL AND
      end_local_date IS NOT NULL AND
      end_local_time IS NOT NULL AND
      end_offset_minutes IS NOT NULL AND
      btrim(start_timezone, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> '' AND
      btrim(end_timezone, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> '' AND
      start_offset_minutes BETWEEN -720 AND 840 AND end_offset_minutes BETWEEN -720 AND 840 AND
      start_at < end_at AND end_at <= recorded_at
  ))
);
--> statement-breakpoint
CREATE TABLE "attendance_past_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"enabled" boolean NOT NULL,
	"version" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_grants_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_grants_user" UNIQUE("tenant_id","user_id"),
	CONSTRAINT "attendance_grants_version" CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE "attendance_policies" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"grace_minutes" integer,
	"lookback_days" integer,
	"version" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_policies_version" CHECK (version > 0),
	CONSTRAINT "attendance_policies_configured" CHECK (grace_minutes IS NOT NULL OR lookback_days IS NOT NULL),
	CONSTRAINT "attendance_policies_grace" CHECK (grace_minutes >= 0),
	CONSTRAINT "attendance_policies_lookback" CHECK (lookback_days >= 0)
);
--> statement-breakpoint
CREATE TABLE "attendance_shift_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"retired" boolean NOT NULL,
	"version" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_definitions_identity" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_definitions_branch" UNIQUE("tenant_id","id","branch_id"),
	CONSTRAINT "attendance_definitions_version" CHECK (version > 0),
	CONSTRAINT "attendance_definitions_name" CHECK (name <> '' AND name = btrim(name, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')),
	CONSTRAINT "attendance_definitions_hours" CHECK (start_time < time '24:00' AND end_time < time '24:00' AND start_time <> end_time)
);
--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD COLUMN "area_version" integer;--> statement-breakpoint
ALTER TABLE "attendance_areas" ADD CONSTRAINT "attendance_areas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_areas" ADD CONSTRAINT "attendance_areas_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_areas" ADD CONSTRAINT "attendance_areas_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ADD CONSTRAINT "attendance_occurrences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ADD CONSTRAINT "attendance_occurrences_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ADD CONSTRAINT "attendance_occurrences_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ADD CONSTRAINT "attendance_occurrences_published_by_fk" FOREIGN KEY ("tenant_id","published_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ADD CONSTRAINT "attendance_occurrences_cancelled_by_fk" FOREIGN KEY ("tenant_id","cancelled_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ADD CONSTRAINT "attendance_occurrences_definition_fk" FOREIGN KEY ("tenant_id","definition_id","branch_id") REFERENCES "public"."attendance_shift_definitions"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ADD CONSTRAINT "attendance_past_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ADD CONSTRAINT "attendance_corrections_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ADD CONSTRAINT "attendance_corrections_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ADD CONSTRAINT "attendance_corrections_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ADD CONSTRAINT "attendance_corrections_endpoint_fk" FOREIGN KEY ("tenant_id","attendance_id","kind") REFERENCES "public"."attendance_window_consumptions"("tenant_id","attendance_id","action") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ADD CONSTRAINT "attendance_corrections_interval_fk" FOREIGN KEY ("tenant_id","attendance_id","user_id","branch_id") REFERENCES "public"."attendance_records"("tenant_id","id","user_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_grants" ADD CONSTRAINT "attendance_past_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_grants" ADD CONSTRAINT "attendance_grants_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_past_grants" ADD CONSTRAINT "attendance_grants_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_shift_definitions" ADD CONSTRAINT "attendance_shift_definitions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_shift_definitions" ADD CONSTRAINT "attendance_definitions_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_shift_definitions" ADD CONSTRAINT "attendance_definitions_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_occurrences_day" ON "attendance_occurrences" USING btree ("tenant_id","user_id","working_date") WHERE cancelled_at IS NULL;--> statement-breakpoint
CREATE INDEX "attendance_occurrences_conflicts" ON "attendance_occurrences" USING btree ("tenant_id","user_id","starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "attendance_occurrences_report" ON "attendance_occurrences" USING btree ("tenant_id","branch_id","working_date","user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_corrections_endpoint" ON "attendance_past_corrections" USING btree ("tenant_id","attendance_id","kind") WHERE kind <> 'visit';--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_corrections_visit" ON "attendance_past_corrections" USING btree ("tenant_id","user_id","start_at","end_at") WHERE kind = 'visit';--> statement-breakpoint
CREATE INDEX "attendance_corrections_review" ON "attendance_past_corrections" USING btree ("tenant_id","branch_id","recorded_at","id");--> statement-breakpoint
CREATE INDEX "attendance_corrections_gaps" ON "attendance_past_corrections" USING btree ("tenant_id","user_id","start_at","end_at");--> statement-breakpoint
CREATE INDEX "attendance_definitions_list" ON "attendance_shift_definitions" USING btree ("tenant_id","branch_id","retired","name","id");--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD CONSTRAINT "attendance_consumptions_area" CHECK (area_version IS NULL OR (source = 'qr' AND area_version > 0));
--> statement-breakpoint
ALTER TABLE "attendance_policies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_policies" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_policies" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_policies FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_policies TO app_user;
--> statement-breakpoint
GRANT UPDATE (grace_minutes, lookback_days, version, updated_by, updated_at) ON attendance_policies TO app_user;
--> statement-breakpoint
ALTER TABLE "attendance_areas" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_areas" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_areas" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_areas FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_areas TO app_user;
--> statement-breakpoint
GRANT UPDATE (latitude, longitude, radius_m, version, updated_by, updated_at) ON attendance_areas TO app_user;
--> statement-breakpoint
ALTER TABLE "attendance_past_grants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_past_grants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_past_grants" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_past_grants FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_past_grants TO app_user;
--> statement-breakpoint
GRANT UPDATE (enabled, version, updated_by, updated_at) ON attendance_past_grants TO app_user;
--> statement-breakpoint
ALTER TABLE "attendance_shift_definitions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_shift_definitions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_shift_definitions" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_shift_definitions FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_shift_definitions TO app_user;
--> statement-breakpoint
GRANT UPDATE (name, start_time, end_time, retired, version, updated_by, updated_at) ON attendance_shift_definitions TO app_user;
--> statement-breakpoint
ALTER TABLE "attendance_occurrences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_occurrences" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_occurrences" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_occurrences FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_occurrences TO app_user;
--> statement-breakpoint
GRANT UPDATE (cancelled_by, cancelled_at) ON attendance_occurrences TO app_user;
--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_past_corrections" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_past_corrections" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_past_corrections FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_past_corrections TO app_user;
