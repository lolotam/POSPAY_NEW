-- 037-E2: permit changing the selected services on an editable booking.
-- Keep 0178 tenant isolation and deny deletion of historical service lines.
GRANT UPDATE (duration_minutes, buffer_minutes) ON TABLE public.service_appointments TO app_user;
--> statement-breakpoint
CREATE POLICY editable_appointment_lines ON public.service_appointment_lines
  AS RESTRICTIVE FOR DELETE TO app_user
  USING (EXISTS (
    SELECT 1 FROM public.service_appointments AS booking
    WHERE booking.tenant_id = service_appointment_lines.tenant_id
      AND booking.id = service_appointment_lines.appointment_id
      AND booking.status IN ('scheduled', 'confirmed')
  ));
--> statement-breakpoint
GRANT DELETE ON TABLE public.service_appointment_lines TO app_user;
