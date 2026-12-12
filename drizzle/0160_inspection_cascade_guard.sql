-- Use a bounded SECURITY DEFINER check, as in pospay_salon_rule_posted.
-- The route locks the work order first. Lock every inspection in the
-- cascade so its foreign keys serialize new children against the delete.
CREATE FUNCTION public.pospay_inspection_cascade_has_foreign_children(
  target_order_id uuid,
  target_inspection_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $func$
DECLARE
  caller_tenant uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  inspection_ids uuid[];
BEGIN
  SELECT ARRAY(
    SELECT i.id
    FROM public.vehicle_inspections i
    JOIN public.work_orders w ON w.id = i.work_order_id
    WHERE w.id = target_order_id
      AND w.tenant_id = caller_tenant
      AND (public.pospay_branch_scope_all() OR w.branch_id = ANY(public.pospay_branch_scope_ids()))
      AND (target_inspection_id IS NULL OR (i.id = target_inspection_id AND i.tenant_id = caller_tenant))
    ORDER BY i.id
    FOR UPDATE OF i
  ) INTO inspection_ids;

  RETURN EXISTS (
    SELECT 1 FROM public.inspection_responses
      WHERE inspection_id = ANY(inspection_ids) AND tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.inspection_damage_marks
      WHERE inspection_id = ANY(inspection_ids) AND tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.inspection_photos
      WHERE inspection_id = ANY(inspection_ids) AND tenant_id <> caller_tenant
  );
END;
$func$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_inspection_cascade_has_foreign_children(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_inspection_cascade_has_foreign_children(uuid, uuid) TO app_user;
