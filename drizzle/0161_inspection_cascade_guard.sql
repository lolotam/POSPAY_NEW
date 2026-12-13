-- Use a bounded SECURITY DEFINER check, as in pospay_salon_rule_posted.
-- The route locks the work order first. Lock every inspection in the
-- cascade so its foreign keys serialize new children against the delete.
--
-- Review round 2 (CB-R2-01, CX-R2-03):
--   - the work order of the CALLER is locked first, in the tenant and in the
--     branch scope of the caller. A work order of another company, or one
--     outside the scope of the caller, is not the caller's: the guard
--     answers false and discloses nothing.
--   - the inspections that are locked are the inspections of the CALLER
--     only. The guard never blocks a company that is not the caller.
--   - a foreign inspection that hangs on the work order of the caller is
--     seen as well: the delete of the work order would take it away.
--   - a foreign photo that points at a response or at a damage mark of the
--     caller is seen as well: the cascade of that row would erase the link
--     of a row of the other company. Those rows are locked before the
--     check, so a link cannot be added while the delete runs.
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
  response_ids uuid[];
  damage_mark_ids uuid[];
BEGIN
  -- The work order of the caller, locked before anything else. The lock is
  -- taken on the row of the caller only, so the guard never blocks the work
  -- of another company.
  PERFORM w.id
  FROM public.work_orders w
  WHERE w.id = target_order_id
    AND w.tenant_id = caller_tenant
    AND (public.pospay_branch_scope_all() OR w.branch_id = ANY(public.pospay_branch_scope_ids()))
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Not the work order of the caller: the guard has nothing to say about
    -- it, and it says nothing at all about the rows it read.
    RETURN false;
  END IF;

  -- The inspections of the caller, locked in id order. The tenant of the
  -- inspection is a condition of EVERY branch of the selection: the guard
  -- never locks a row of another company.
  SELECT ARRAY(
    SELECT i.id
    FROM public.vehicle_inspections i
    WHERE i.work_order_id = target_order_id
      AND i.tenant_id = caller_tenant
      AND (target_inspection_id IS NULL OR i.id = target_inspection_id)
    ORDER BY i.id
    FOR UPDATE
  ) INTO inspection_ids;

  -- The responses and the damage marks of the caller, locked before the
  -- check: a photo of another company may not be linked to them while the
  -- delete of the inspection runs.
  SELECT ARRAY(
    SELECT r.id
    FROM public.inspection_responses r
    WHERE r.inspection_id = ANY(inspection_ids)
      AND r.tenant_id = caller_tenant
    ORDER BY r.id
    FOR UPDATE
  ) INTO response_ids;

  SELECT ARRAY(
    SELECT d.id
    FROM public.inspection_damage_marks d
    WHERE d.inspection_id = ANY(inspection_ids)
      AND d.tenant_id = caller_tenant
    ORDER BY d.id
    FOR UPDATE
  ) INTO damage_mark_ids;

  -- The whole work order goes: an inspection of another company hangs on it
  -- and the delete would take it away. The foreign key of the inspection is
  -- NO ACTION, so the delete would fail with a database error instead.
  IF target_inspection_id IS NULL AND EXISTS (
    SELECT 1
    FROM public.vehicle_inspections fi
    WHERE fi.work_order_id = target_order_id
      AND fi.tenant_id <> caller_tenant
  ) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.inspection_responses
      WHERE inspection_id = ANY(inspection_ids) AND tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.inspection_damage_marks
      WHERE inspection_id = ANY(inspection_ids) AND tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.inspection_photos
      WHERE inspection_id = ANY(inspection_ids) AND tenant_id <> caller_tenant
    UNION ALL
    -- A photo of another company points at a response of the caller: the
    -- cascade of the delete of the response erases the link of that photo.
    SELECT 1 FROM public.inspection_photos p
      WHERE p.tenant_id <> caller_tenant AND p.response_id = ANY(response_ids)
    UNION ALL
    -- A photo of another company points at a damage mark of the caller.
    SELECT 1 FROM public.inspection_photos p
      WHERE p.tenant_id <> caller_tenant AND p.damage_mark_id = ANY(damage_mark_ids)
  );
END;
$func$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_inspection_cascade_has_foreign_children(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_inspection_cascade_has_foreign_children(uuid, uuid) TO app_user;

-- Review round 3 (CX-R3-01): a row of the files table is referenced by rows
-- of other tables, and the foreign keys of those references act as the owner
-- of the tables, not as the caller: a delete of a file row of one company can
-- erase the history of a file version of another company (ON DELETE CASCADE)
-- or clear the link of a photo of another company (ON DELETE SET NULL). The
-- tenant predicate of the delete does not bound those effects, and the row
-- level security of the tables does not either: the referential action runs
-- as the owner of the table.
--
-- The guard locks the file row of the caller and refuses the delete when a
-- row of ANOTHER company points at it. The lock is taken before the check, so
-- a reference cannot be added while the delete runs: the insert of a
-- reference takes a key-share lock on the row it points at, and that lock
-- waits for the lock of the guard.
CREATE FUNCTION public.pospay_file_row_has_foreign_dependencies(
  target_file_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $func$
DECLARE
  caller_tenant uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF caller_tenant IS NULL THEN
    -- Without a tenant context nothing is owned by the caller: the guard
    -- says nothing about the row.
    RETURN false;
  END IF;

  -- The file row of the caller, locked before the check.
  PERFORM f.id
  FROM public.files f
  WHERE f.id = target_file_id
    AND f.tenant_id = caller_tenant
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Not a file of the caller: the guard has nothing to say about it, and
    -- it says nothing at all about the rows it did not read.
    RETURN false;
  END IF;

  -- Every table that points at the file row, and what the delete of the row
  -- does to that row: the versions of the file (CASCADE), the collections it
  -- belongs to (CASCADE), the audit log of the file (SET NULL), the photos of
  -- the inspections (SET NULL) and the rows of the files table that name it
  -- as their version, as their original or as their folder (SET NULL).
  RETURN EXISTS (
    SELECT 1 FROM public.file_versions v
      WHERE v.file_id = target_file_id AND v.tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.file_audit_logs l
      WHERE l.file_id = target_file_id AND l.tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.inspection_photos p
      WHERE p.file_id = target_file_id AND p.tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.collection_files cf
      JOIN public.collections c ON c.id = cf.collection_id
      WHERE cf.file_id = target_file_id AND c.tenant_id <> caller_tenant
    UNION ALL
    SELECT 1 FROM public.files s
      WHERE s.tenant_id <> caller_tenant
        AND (s.latest_version_id = target_file_id
          OR s.original_file_id = target_file_id
          OR s.folder_id = target_file_id)
  );
END;
$func$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_file_row_has_foreign_dependencies(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_file_row_has_foreign_dependencies(uuid) TO app_user;
--> statement-breakpoint
-- Review round 3 (CB-R3-01): the delete of a damage mark sets the
-- damage_mark_id of the photos that point at it to NULL. That referential
-- action runs as the owner of the table, so it crosses the row level security
-- of the table and clears the link of a photo of ANOTHER company. The route
-- that deletes a damage mark calls this guard before the delete, and refuses
-- the delete with a conflict while a photo of another company points at the
-- mark.
CREATE FUNCTION public.pospay_damage_mark_has_foreign_photos(
  target_order_id uuid,
  target_inspection_id uuid,
  target_mark_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $func$
DECLARE
  caller_tenant uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF caller_tenant IS NULL THEN
    RETURN false;
  END IF;

  -- The work order of the caller, locked first.
  PERFORM w.id
  FROM public.work_orders w
  WHERE w.id = target_order_id
    AND w.tenant_id = caller_tenant
    AND (public.pospay_branch_scope_all() OR w.branch_id = ANY(public.pospay_branch_scope_ids()))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- The inspection of the caller, locked with it.
  PERFORM i.id
  FROM public.vehicle_inspections i
  WHERE i.id = target_inspection_id
    AND i.work_order_id = target_order_id
    AND i.tenant_id = caller_tenant
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- The damage mark of the caller, locked with it.
  PERFORM d.id
  FROM public.inspection_damage_marks d
  WHERE d.id = target_mark_id
    AND d.inspection_id = target_inspection_id
    AND d.tenant_id = caller_tenant
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- A photo of another company points at the mark: the delete of the mark
  -- would clear the link of that photo.
  RETURN EXISTS (
    SELECT 1
    FROM public.inspection_photos p
    WHERE p.damage_mark_id = target_mark_id
      AND p.tenant_id <> caller_tenant
  );
END;
$func$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_damage_mark_has_foreign_photos(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_damage_mark_has_foreign_photos(uuid, uuid, uuid) TO app_user;
