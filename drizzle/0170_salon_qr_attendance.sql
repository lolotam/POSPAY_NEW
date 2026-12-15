CREATE TABLE "attendance_qr_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"rotation_seconds" smallint,
	"current_window_start" timestamp with time zone,
	"current_window_seconds" smallint,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_settings_rotation" CHECK (rotation_seconds IS NULL OR rotation_seconds IN (30, 45, 60)),
	CONSTRAINT "attendance_settings_default" CHECK (branch_id IS NOT NULL OR rotation_seconds IS NOT NULL),
	CONSTRAINT "attendance_settings_duration" CHECK (current_window_seconds IS NULL OR current_window_seconds IN (30, 45, 60)),
	CONSTRAINT "attendance_settings_pair" CHECK ((current_window_start IS NULL) = (current_window_seconds IS NULL)),
	CONSTRAINT "attendance_settings_branch_window" CHECK (branch_id IS NOT NULL OR current_window_start IS NULL),
	CONSTRAINT "attendance_settings_whole_second" CHECK (current_window_start IS NULL OR current_window_start = date_trunc('second', current_window_start))
);
--> statement-breakpoint
CREATE TABLE "attendance_rate_limits" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"category" text NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "attendance_rate_limits_pkey" PRIMARY KEY("tenant_id","user_id","category"),
	CONSTRAINT "attendance_limits_attempts" CHECK (attempts >= 1),
	CONSTRAINT "attendance_limits_category" CHECK (category IN ('attendance-issue', 'attendance-scan', 'attendance-settings', 'attendance-correction'))
);
--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"clock_in_at" timestamp with time zone NOT NULL,
	"clock_in_timezone" text NOT NULL,
	"clock_in_local_date" date NOT NULL,
	"clock_in_local_time" time NOT NULL,
	"clock_in_offset_minutes" smallint NOT NULL,
	"clock_out_at" timestamp with time zone,
	"clock_out_timezone" text,
	"clock_out_local_date" date,
	"clock_out_local_time" time,
	"clock_out_offset_minutes" smallint,
	CONSTRAINT "attendance_records_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_records_identity" UNIQUE("tenant_id","id","user_id","branch_id"),
	CONSTRAINT "attendance_records_chronology" CHECK (clock_out_at IS NULL OR clock_out_at >= clock_in_at),
	CONSTRAINT "attendance_records_closure" CHECK (num_nonnulls(clock_out_at, clock_out_timezone,
    clock_out_local_date, clock_out_local_time, clock_out_offset_minutes) IN (0, 5)),
	CONSTRAINT "attendance_records_zones" CHECK (clock_in_timezone ~ '[^[:space:]]'
    AND (clock_out_timezone IS NULL OR clock_out_timezone ~ '[^[:space:]]')),
	CONSTRAINT "attendance_records_offsets" CHECK (clock_in_offset_minutes BETWEEN -720 AND 840
    AND (clock_out_offset_minutes IS NULL OR clock_out_offset_minutes BETWEEN -720 AND 840))
);
--> statement-breakpoint
CREATE TABLE "attendance_window_consumptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"attendance_id" uuid NOT NULL,
	"action" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"reason" text,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"window_seconds" smallint NOT NULL,
	"signing_key_id" varchar(64),
	"token_version" smallint,
	CONSTRAINT "attendance_consumptions_action" CHECK (action IN ('clock_in', 'clock_out')),
	CONSTRAINT "attendance_consumptions_source" CHECK (source IN ('qr', 'manual')),
	CONSTRAINT "attendance_consumptions_duration" CHECK (window_seconds IN (30, 45, 60)),
	CONSTRAINT "attendance_consumptions_end" CHECK (window_end = window_start + window_seconds * interval '1 second'),
	CONSTRAINT "attendance_consumptions_recording" CHECK (window_start <= recorded_at AND recorded_at < window_end),
	CONSTRAINT "attendance_consumptions_start_second" CHECK (window_start = date_trunc('second', window_start)),
	CONSTRAINT "attendance_consumptions_end_second" CHECK (window_end = date_trunc('second', window_end)),
	CONSTRAINT "attendance_consumptions_effective" CHECK (occurred_at <= recorded_at),
	CONSTRAINT "attendance_consumptions_evidence" CHECK ((
    source = 'qr' AND recorded_by = user_id AND reason IS NULL AND occurred_at = recorded_at
    AND signing_key_id IS NOT NULL AND char_length(signing_key_id) BETWEEN 1 AND 64
    AND char_length(btrim(signing_key_id)) > 0 AND token_version IS NOT NULL AND token_version = 1
  ) OR (
    source = 'manual' AND recorded_by <> user_id AND reason IS NOT NULL
    AND char_length(reason) BETWEEN 1 AND 500
    AND reason = btrim(reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    AND signing_key_id IS NULL AND token_version IS NULL
  ))
);
--> statement-breakpoint
ALTER TABLE "attendance_qr_settings" ADD CONSTRAINT "attendance_qr_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_qr_settings" ADD CONSTRAINT "attendance_settings_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_qr_settings" ADD CONSTRAINT "attendance_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_rate_limits" ADD CONSTRAINT "attendance_rate_limits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_rate_limits" ADD CONSTRAINT "attendance_limits_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD CONSTRAINT "attendance_window_consumptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD CONSTRAINT "attendance_consumptions_user_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD CONSTRAINT "attendance_consumptions_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD CONSTRAINT "attendance_consumptions_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ADD CONSTRAINT "attendance_consumptions_interval_fk" FOREIGN KEY ("tenant_id","attendance_id","user_id","branch_id") REFERENCES "public"."attendance_records"("tenant_id","id","user_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_qr_settings_tenant" ON "attendance_qr_settings" USING btree ("tenant_id") WHERE branch_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_qr_settings_branch" ON "attendance_qr_settings" USING btree ("tenant_id","branch_id") WHERE branch_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "attendance_qr_settings_actor" ON "attendance_qr_settings" USING btree ("tenant_id","updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_records_one_open" ON "attendance_records" USING btree ("tenant_id","user_id") WHERE clock_out_at IS NULL;--> statement-breakpoint
CREATE INDEX "attendance_records_person_history" ON "attendance_records" USING btree ("tenant_id","user_id","clock_in_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "attendance_records_branch" ON "attendance_records" USING btree ("tenant_id","branch_id","clock_in_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_consumptions_once" ON "attendance_window_consumptions" USING btree ("tenant_id","user_id","branch_id","window_start");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_consumptions_endpoint" ON "attendance_window_consumptions" USING btree ("tenant_id","attendance_id","action");--> statement-breakpoint
CREATE INDEX "attendance_consumptions_latest" ON "attendance_window_consumptions" USING btree ("tenant_id","user_id","occurred_at" DESC NULLS LAST,"recorded_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "attendance_consumptions_branch" ON "attendance_window_consumptions" USING btree ("tenant_id","branch_id","window_start" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "attendance_consumptions_recorder" ON "attendance_window_consumptions" USING btree ("tenant_id","recorded_by","recorded_at" DESC NULLS LAST);
--> statement-breakpoint
ALTER TABLE "attendance_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_records" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_records" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_window_consumptions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_window_consumptions" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "attendance_qr_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_qr_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_qr_settings" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "attendance_rate_limits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendance_rate_limits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "attendance_rate_limits" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON attendance_records, attendance_window_consumptions, attendance_qr_settings, attendance_rate_limits FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON attendance_records, attendance_window_consumptions TO app_user;
--> statement-breakpoint
GRANT UPDATE (clock_out_at, clock_out_timezone, clock_out_local_date, clock_out_local_time, clock_out_offset_minutes)
  ON attendance_records TO app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON attendance_qr_settings, attendance_rate_limits TO app_user;
