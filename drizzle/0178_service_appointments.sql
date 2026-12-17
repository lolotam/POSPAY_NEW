CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
CREATE TABLE "service_appointment_events" (
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"status" "appointment_status" NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	CONSTRAINT "service_appointment_events_tenant_id_appointment_id_version_pk" PRIMARY KEY("tenant_id","appointment_id","version"),
	CONSTRAINT "service_appointment_events_version" CHECK (version > 0),
	CONSTRAINT "service_appointment_events_interval" CHECK (isfinite(starts_at) AND isfinite(blocked_until) AND blocked_until > starts_at),
	CONSTRAINT "service_appointment_events_kind" CHECK ((kind = 'created' AND status = 'scheduled')
    OR (kind = 'moved' AND status IN ('scheduled', 'confirmed'))
    OR (kind IN ('confirmed', 'arrived', 'completed', 'cancelled') AND kind = status::text)),
	CONSTRAINT "service_appointment_events_reason" CHECK ((kind = 'cancelled' AND reason IS NOT NULL
    AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
    OR (kind <> 'cancelled' AND reason IS NULL))
);
--> statement-breakpoint
CREATE TABLE "service_appointment_lines" (
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"service_name" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"buffer_minutes" integer NOT NULL,
	CONSTRAINT "service_appointment_lines_tenant_id_appointment_id_position_pk" PRIMARY KEY("tenant_id","appointment_id","position"),
	CONSTRAINT "service_appointment_lines_position" CHECK (position > 0),
	CONSTRAINT "service_appointment_lines_duration" CHECK (duration_minutes > 0),
	CONSTRAINT "service_appointment_lines_buffer" CHECK (buffer_minutes BETWEEN 0 AND 1440)
);
--> statement-breakpoint
CREATE TABLE "service_appointments" (
	"tenant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "appointment_status" DEFAULT 'scheduled' NOT NULL,
	"scheduled_date" date NOT NULL,
	"scheduled_time" time NOT NULL,
	"time_zone" text NOT NULL,
	"offset_minutes" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_minutes" integer NOT NULL,
	"buffer_minutes" integer NOT NULL,
	"blocked_until" timestamp with time zone NOT NULL,
	CONSTRAINT "service_appointments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_appointments_version" CHECK (version > 0),
	CONSTRAINT "service_appointments_clock" CHECK (isfinite(scheduled_date) AND scheduled_time < time '24:00' AND extract(second FROM scheduled_time) = 0),
	CONSTRAINT "service_appointments_zone" CHECK (btrim(time_zone, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''),
	CONSTRAINT "service_appointments_offset" CHECK (offset_minutes BETWEEN -720 AND 840),
	CONSTRAINT "service_appointments_wall" CHECK (CASE WHEN isfinite(scheduled_date) AND isfinite(starts_at)
    THEN (starts_at AT TIME ZONE 'UTC') = scheduled_date + scheduled_time - offset_minutes * interval '1 minute'
    ELSE false END),
	CONSTRAINT "service_appointments_minutes" CHECK (duration_minutes > 0 AND buffer_minutes >= 0),
	CONSTRAINT "service_appointments_interval" CHECK (CASE WHEN isfinite(starts_at) AND isfinite(blocked_until)
    THEN blocked_until > starts_at
      AND blocked_until - starts_at = (duration_minutes::bigint + buffer_minutes) * interval '1 minute'
    ELSE false END)
);
--> statement-breakpoint
CREATE TABLE "service_booking_buffers" (
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"buffer_minutes" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "service_booking_buffers_tenant_id_item_id_pk" PRIMARY KEY("tenant_id","item_id"),
	CONSTRAINT "service_booking_buffers_version" CHECK (version > 0),
	CONSTRAINT "service_booking_buffers_minutes" CHECK (buffer_minutes BETWEEN 0 AND 1440)
);
--> statement-breakpoint
ALTER TABLE "service_appointment_events" ADD CONSTRAINT "service_appointment_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_events" ADD CONSTRAINT "service_appointment_events_appointment_fk" FOREIGN KEY ("tenant_id","appointment_id") REFERENCES "public"."service_appointments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_events" ADD CONSTRAINT "service_appointment_events_actor_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_events" ADD CONSTRAINT "service_appointment_events_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_events" ADD CONSTRAINT "service_appointment_events_staff_fk" FOREIGN KEY ("tenant_id","staff_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_lines" ADD CONSTRAINT "service_appointment_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_lines" ADD CONSTRAINT "service_appointment_lines_appointment_fk" FOREIGN KEY ("tenant_id","appointment_id") REFERENCES "public"."service_appointments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointment_lines" ADD CONSTRAINT "service_appointment_lines_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointments" ADD CONSTRAINT "service_appointments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointments" ADD CONSTRAINT "service_appointments_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointments" ADD CONSTRAINT "service_appointments_staff_fk" FOREIGN KEY ("tenant_id","staff_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointments" ADD CONSTRAINT "service_appointments_customer_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_appointments" ADD CONSTRAINT "service_appointments_actor_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_booking_buffers" ADD CONSTRAINT "service_booking_buffers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_booking_buffers" ADD CONSTRAINT "service_booking_buffers_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_booking_buffers" ADD CONSTRAINT "service_booking_buffers_actor_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_appointments_agenda_idx" ON "service_appointments" USING btree ("tenant_id","branch_id","starts_at","id");--> statement-breakpoint
CREATE INDEX "service_appointments_staff_idx" ON "service_appointments" USING btree ("tenant_id","staff_user_id","starts_at","id");
--> statement-breakpoint
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.service_appointments
    WHERE tenant_id IS NULL OR staff_user_id IS NULL OR status IS NULL
       OR starts_at IS NULL OR blocked_until IS NULL
       OR duration_minutes IS NULL OR duration_minutes <= 0
       OR buffer_minutes IS NULL OR buffer_minutes < 0
       OR blocked_until <= starts_at
       OR scheduled_time IS NULL OR scheduled_time >= time '24:00'
       OR extract(second FROM scheduled_time) <> 0
       OR offset_minutes IS NULL OR offset_minutes NOT BETWEEN -720 AND 840
       OR NOT CASE WHEN isfinite(scheduled_date) AND isfinite(starts_at)
                   THEN (starts_at AT TIME ZONE 'UTC') =
                        scheduled_date + scheduled_time - offset_minutes * interval '1 minute'
                   ELSE false END
       OR NOT CASE WHEN isfinite(starts_at) AND isfinite(blocked_until)
                   THEN blocked_until - starts_at =
                        (duration_minutes::bigint + buffer_minutes) * interval '1 minute'
                   ELSE false END
  ) THEN
    RAISE EXCEPTION 'Invalid service appointment candidates';
  END IF;

  IF EXISTS (
    WITH blocking AS (
      SELECT tenant_id, staff_user_id, id, tstzrange(starts_at, blocked_until, '[)') AS occupied
      FROM public.service_appointments
      WHERE status NOT IN ('cancelled', 'no_show')
    )
    SELECT 1 FROM blocking a JOIN blocking b
      ON a.tenant_id = b.tenant_id AND a.staff_user_id = b.staff_user_id
     AND a.id < b.id AND a.occupied && b.occupied
  ) THEN
    RAISE EXCEPTION 'Overlapping service appointment candidates';
  END IF;
END;
$preflight$;
--> statement-breakpoint
ALTER TABLE public.service_appointments
  ADD CONSTRAINT service_appointments_staff_excl
  EXCLUDE USING gist (tenant_id WITH =, staff_user_id WITH =, tstzrange(starts_at, blocked_until, '[)') WITH &&)
  WHERE (status NOT IN ('cancelled', 'no_show'));
--> statement-breakpoint
ALTER TABLE public.service_appointments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_appointments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_appointments FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_appointments FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (branch_id, staff_user_id, scheduled_date, scheduled_time, time_zone, offset_minutes, starts_at, blocked_until, status, version, updated_at) ON TABLE public.service_appointments TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_booking_buffers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_booking_buffers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_booking_buffers FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_booking_buffers FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (buffer_minutes, version, updated_by, updated_at) ON TABLE public.service_booking_buffers TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_appointment_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_appointment_lines FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_appointment_lines FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_appointment_lines FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.service_appointment_lines TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_appointment_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_appointment_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_appointment_events FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_appointment_events FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.service_appointment_events TO app_user;
