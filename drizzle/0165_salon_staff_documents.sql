-- Station 4.13 (specs/010-salon-staff-file/data-model.md sections 2, 3, 4, 5, 6 and 12): the staff file of a salon.
--
-- The file is the numbered migration of the station: drizzle-kit migrate applies it with the
-- journaled migrations, inside the ONE transaction it opens for the pending files. Everything
-- below therefore runs inside that single transaction, so the file carries no BEGIN, no COMMIT
-- and no SET LOCAL of its own. Every statement is rerun-safe.
--
-- The file carries the schema of the staff documents, the durable evidence of the reminders, the
-- transactional publication of the reminder into the inbox of the account, the accounting of the
-- bytes that the documents retain, and the minimal correction of the inherited defect of the
-- permanent erasure (T084). It carries no unrelated change.
--> statement-breakpoint
-- PLATFORM-WIDE CHANGE (station 4.13): the two reconciliation functions of the storage of the
-- companies, and the trigger that tracks the storage of a company.
--
-- WHY: the documents of the staff file of a salon retain their own bytes, and the counter of
-- the company has to carry them: without the change below, the two reconciliation functions
-- drop the bytes of the staff documents every time they run, and the total of the storage of
-- the company stops matching the files the company really keeps.
--
-- The block is ONE block, and it is at the top of this file on purpose: the change touches
-- functions of the platform, so it is read before the schema of the station.
--
-- The three bodies below are the bodies of main:
--   - update_tenant_storage and update_all_tenant_storage come from migration 0096,
--   - track_storage_bytes comes from migration 0097.
-- The only changes are the ones named here:
--   1. the two reconciliation functions add the bytes of the staff documents of the company
--      (one term each);
--   2. update_tenant_storage takes the lock of the counter of the company BEFORE it reads
--      the sum (station 4.13, P2-4): a filing that holds the counter waits there, and the sum
--      that is written is the sum of the state after that filing.
--      The global recount (update_all_tenant_storage) keeps the body of main and is NOT the
--      path of the station: the recount of the platform walks the companies one at a time,
--      each one in its own short transaction (src/lib/db/recount-storage.ts), so the recount
--      of one company never holds the counters of the others;
--   3. track_storage_bytes does not create the usage row of a company that no longer exists
--      (the erasure of a company deletes its usage row, and the trigger of that deletion used
--      to insert a new row for a company the erasure had already removed: the foreign key of
--      the usage refused the insert). The trigger stays enabled and keeps tracking every
--      company that exists (T083, T084, H04);
--   4. the three functions name their search path again, because CREATE OR REPLACE drops the
--      clauses that a function carries when they are not named again, and main pins them
--      through 0138 (SET search_path = public, pg_temp);
--   5. update_tenant_storage takes the advisory lock of the company, the lock that the
--      filing of the staff file takes as well (station 4.13, P2-4): the recount of the
--      platform and the filing of the station wait for each other, and the sum that one
--      of them writes is the sum of the state after the other one. The row of the counter
--      cannot be locked by the application itself (the role of the application has no
--      UPDATE privilege on tenant_usage, migration 0138), so the shared lock is the
--      advisory one;
--   6. the role that runs the storage job gets EXECUTE on update_tenant_storage(uuid)
--      again: the job of the platform recounts the companies one at a time and calls
--      that function for every company, and 0138 revoked EXECUTE on it from PUBLIC and
--      from app_user. The grant below is made to the role that runs the migrations (the
--      privileged login of the platform, which owns the functions): PUBLIC and app_user
--      stay without it, and the suite of the privileges stays green.
--
-- The global recount (update_all_tenant_storage) keeps the body of main and is NOT called
-- by any production path: the job of the platform walks the companies one at a time, each
-- one in its own short transaction (src/lib/db/recount-storage.ts), so the recount of one
-- company never holds the counters of the others. The function stays because the migrations
-- of main (0020, 0041, 0076, 0096, 0097, 0098) call it, and because the startup check of
-- the logins reads its privileges. A test asserts that no production path calls it
-- (src/lib/db/__tests__/recount-storage.pglite.test.ts).
--
-- SECURITY DEFINER, the pinned search path and the GRANT and the REVOKE of 0138 are the ones
-- of main: the ownership and the permissions of a function survive CREATE OR REPLACE, and the
-- clauses above restore the pinned search path of main. The suite of the privileges
-- (src/lib/db/__tests__/app-user-grants.pglite.test.ts) stays green and unchanged.
--> statement-breakpoint
-- Station 4.13, P2-4 (condition of the platform, round 2): the key of the lock of the counter of a
-- company is ONE helper, and the two paths that write the counter share it:
--   - the recount of the platform (update_tenant_storage, below);
--   - the filing of the staff file (lockCompanyStorage,
--     src/lib/staff-documents/documents.ts), which calls
--     SELECT pg_advisory_xact_lock(public.tenant_storage_lock_key($1)).
-- The ticket of the platform about /api/files reuses the SAME helper, so the
-- key of the lock of a company is written once and never twice.
--
-- WHY an advisory lock and not a lock of the row of the counter: migration 0138 revoked INSERT,
-- UPDATE and DELETE on public.tenant_usage from app_user, and EVERY lock of a row of that table
-- (FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE and FOR KEY SHARE) needs the UPDATE privilege on the
-- table. The role of the application cannot lock the row of the counter at all, so the lock that
-- the two paths share is the advisory one, and its key is derived here, once.
--
-- The function is IMMUTABLE and reads no table: it is the single source of the key.
CREATE OR REPLACE FUNCTION public.tenant_storage_lock_key(p_tenant_id UUID)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT hashtextextended(p_tenant_id::text, 0)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION update_tenant_storage(p_tenant_id UUID)
RETURNS void
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  file_bytes BIGINT := 0;
BEGIN
  -- Station 4.13, P2-4: the row of the counter is locked BEFORE the sum
  -- is read. A filing that holds the row waits here, and the sum that is
  -- written is the sum of the state after that filing: the recount never
  -- writes an old total over a new one.
  --
  -- The advisory lock of the company is taken as well, and it is the SAME
  -- lock that the filing of the staff file takes
  -- (pg_advisory_xact_lock over the identifier of the company): the recount
  -- of the platform and the filing of the station wait for each other, the
  -- sum that the filing reads is the sum of the state after the recount, and
  -- the sum that the recount writes is the sum of the state after the
  -- filing.
  --
  -- The row of the counter cannot be locked by the application itself: the
  -- role of the application has no UPDATE privilege on tenant_usage
  -- (migration 0138 revoked INSERT, UPDATE and DELETE on it), and every
  -- lock of a row of that table needs that privilege. The advisory lock is
  -- the lock the two paths share.
  -- Station 4.13, P2-4: the key of the lock comes from the ONE helper of the
  -- platform (public.tenant_storage_lock_key), so the recount of the platform
  -- and the filing of the staff file wait for each other.
  PERFORM pg_advisory_xact_lock(public.tenant_storage_lock_key(p_tenant_id));
  PERFORM 1 FROM tenant_usage WHERE tenant_id = p_tenant_id FOR UPDATE;

  -- Calculate file storage from:
  -- 1. files table (main file storage)
  -- 2. items.image_size (item images stored directly in R2)
  -- 3. tenants.logo_size (logos stored directly in R2)
  -- 4. staff_documents.file_size (the documents of the staff file, station 4.13)
  SELECT
    COALESCE((SELECT SUM(file_size) FROM files WHERE tenant_id = p_tenant_id), 0) +
    COALESCE((SELECT SUM(image_size) FROM items WHERE tenant_id = p_tenant_id), 0) +
    COALESCE((SELECT logo_size FROM tenants WHERE id = p_tenant_id), 0) +
    COALESCE((SELECT SUM(file_size) FROM staff_documents WHERE tenant_id = p_tenant_id), 0)
  INTO file_bytes;

  UPDATE tenant_usage
  SET
    storage_bytes = calculate_tenant_storage_bytes(p_tenant_id),
    file_storage_bytes = file_bytes,
    updated_at = NOW()
  WHERE tenant_id = p_tenant_id;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION update_all_tenant_storage()
RETURNS TABLE (tenant_id UUID, storage_bytes BIGINT)
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Update file_storage_bytes for all tenants (files + item images + logos)
  UPDATE tenant_usage tu
  SET file_storage_bytes = (
    COALESCE((SELECT SUM(f.file_size) FROM files f WHERE f.tenant_id = tu.tenant_id), 0) +
    COALESCE((SELECT SUM(i.image_size) FROM items i WHERE i.tenant_id = tu.tenant_id), 0) +
    COALESCE((SELECT t.logo_size FROM tenants t WHERE t.id = tu.tenant_id), 0) +
    COALESCE((SELECT SUM(sd.file_size) FROM staff_documents sd WHERE sd.tenant_id = tu.tenant_id), 0)
  );

  -- Recalculate storage_bytes from ALL tables and return results
  RETURN QUERY
  UPDATE tenant_usage tu
  SET
    storage_bytes = calculate_tenant_storage_bytes(tu.tenant_id),
    updated_at = NOW()
  RETURNING tu.tenant_id, tu.storage_bytes;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION track_storage_bytes()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_tenant_id UUID;
  delta INTEGER;
  bytes_per_row INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    target_tenant_id := NEW.tenant_id;
    delta := 1;
  ELSIF TG_OP = 'DELETE' THEN
    target_tenant_id := OLD.tenant_id;
    delta := -1;
  ELSE
    RETURN NULL;
  END IF;

  IF target_tenant_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Pre-multiplied byte estimates (base × 1.2 index overhead)
  -- Must match TABLE_MODULES values × 1.2
  bytes_per_row := CASE TG_TABLE_NAME

    -- === Core & Users ===
    WHEN 'customer_credit_transactions' THEN 240  -- 200 × 1.2

    -- === Inventory ===
    WHEN 'warehouse_stock' THEN 240          -- 200 × 1.2
    WHEN 'stock_movements' THEN 300          -- 250 × 1.2
    WHEN 'stock_transfer_items' THEN 240     -- 200 × 1.2
    WHEN 'stock_take_items' THEN 240         -- 200 × 1.2
    WHEN 'item_serial_numbers' THEN 300      -- 250 × 1.2
    WHEN 'serial_number_movements' THEN 240  -- 200 × 1.2
    WHEN 'item_batches' THEN 300             -- 250 × 1.2
    WHEN 'part_compatibility' THEN 180       -- 150 × 1.2

    -- === Sales & POS ===
    WHEN 'payments' THEN 360                 -- 300 × 1.2
    WHEN 'refunds' THEN 360                  -- 300 × 1.2
    WHEN 'held_sales' THEN 600               -- 500 × 1.2
    WHEN 'sales_orders' THEN 480             -- 400 × 1.2
    WHEN 'sales_order_items' THEN 300        -- 250 × 1.2
    WHEN 'layaways' THEN 480                 -- 400 × 1.2
    WHEN 'layaway_items' THEN 300            -- 250 × 1.2
    WHEN 'layaway_payments' THEN 240         -- 200 × 1.2
    WHEN 'gift_cards' THEN 360               -- 300 × 1.2
    WHEN 'gift_card_transactions' THEN 240   -- 200 × 1.2
    WHEN 'loyalty_programs' THEN 300         -- 250 × 1.2
    WHEN 'loyalty_tiers' THEN 240            -- 200 × 1.2
    WHEN 'loyalty_transactions' THEN 240     -- 200 × 1.2
    WHEN 'commission_rates' THEN 240         -- 200 × 1.2
    WHEN 'commissions' THEN 300              -- 250 × 1.2
    WHEN 'commission_payouts' THEN 300       -- 250 × 1.2

    -- === POS Configuration ===
    WHEN 'pos_profiles' THEN 240             -- 200 × 1.2
    WHEN 'pos_profile_payment_methods' THEN 120  -- 100 × 1.2
    WHEN 'pos_profile_users' THEN 120        -- 100 × 1.2
    WHEN 'pos_profile_item_groups' THEN 120  -- 100 × 1.2
    WHEN 'pos_opening_entries' THEN 300      -- 250 × 1.2
    WHEN 'pos_opening_balances' THEN 180     -- 150 × 1.2
    WHEN 'pos_closing_entries' THEN 420      -- 350 × 1.2
    WHEN 'pos_closing_reconciliation' THEN 240  -- 200 × 1.2
    WHEN 'pos_shifts' THEN 360               -- 300 × 1.2
    WHEN 'day_end_sessions' THEN 240         -- 200 × 1.2

    -- === Purchases ===
    WHEN 'purchase_items' THEN 300           -- 250 × 1.2
    WHEN 'purchase_order_items' THEN 300     -- 250 × 1.2
    WHEN 'purchase_payments' THEN 240        -- 200 × 1.2
    WHEN 'supplier_balance_audit' THEN 240   -- 200 × 1.2
    WHEN 'purchase_receipts' THEN 420        -- 350 × 1.2
    WHEN 'purchase_receipt_items' THEN 300   -- 250 × 1.2
    WHEN 'purchase_requisitions' THEN 480    -- 400 × 1.2
    WHEN 'purchase_requisition_items' THEN 300  -- 250 × 1.2
    WHEN 'supplier_quotations' THEN 480      -- 400 × 1.2
    WHEN 'supplier_quotation_items' THEN 300 -- 250 × 1.2

    -- === Accounting ===
    WHEN 'chart_of_accounts' THEN 360        -- 300 × 1.2
    WHEN 'gl_entries' THEN 300               -- 250 × 1.2
    WHEN 'journal_entries' THEN 480          -- 400 × 1.2
    WHEN 'journal_entry_items' THEN 300      -- 250 × 1.2
    WHEN 'recurring_journal_templates' THEN 540  -- 450 × 1.2
    WHEN 'fiscal_years' THEN 240             -- 200 × 1.2
    WHEN 'accounting_settings' THEN 240      -- 200 × 1.2
    WHEN 'cost_centers' THEN 240             -- 200 × 1.2
    WHEN 'bank_accounts' THEN 360            -- 300 × 1.2
    WHEN 'bank_transactions' THEN 360        -- 300 × 1.2
    WHEN 'budgets' THEN 360                  -- 300 × 1.2
    WHEN 'budget_items' THEN 240             -- 200 × 1.2
    WHEN 'tax_templates' THEN 300            -- 250 × 1.2
    WHEN 'tax_template_items' THEN 240       -- 200 × 1.2
    WHEN 'period_closing_vouchers' THEN 240  -- 200 × 1.2
    WHEN 'modes_of_payment' THEN 240         -- 200 × 1.2
    WHEN 'payment_terms' THEN 300            -- 250 × 1.2
    WHEN 'payment_terms_templates' THEN 240  -- 200 × 1.2
    WHEN 'payment_terms_template_items' THEN 240  -- 200 × 1.2
    WHEN 'payment_schedules' THEN 240        -- 200 × 1.2
    WHEN 'payment_entries' THEN 480          -- 400 × 1.2
    WHEN 'payment_entry_references' THEN 240 -- 200 × 1.2
    WHEN 'payment_entry_deductions' THEN 300 -- 250 × 1.2
    WHEN 'payment_allocations' THEN 240      -- 200 × 1.2
    WHEN 'payment_ledger' THEN 300           -- 250 × 1.2
    WHEN 'payment_requests' THEN 420         -- 350 × 1.2
    WHEN 'dunning_types' THEN 420            -- 350 × 1.2
    WHEN 'dunnings' THEN 300                 -- 250 × 1.2
    WHEN 'cancellation_reasons' THEN 240     -- 200 × 1.2

    -- === Work Orders ===
    WHEN 'service_type_groups' THEN 240      -- 200 × 1.2
    WHEN 'labor_guides' THEN 240             -- 200 × 1.2
    WHEN 'work_order_assignment_history' THEN 240  -- 200 × 1.2
    WHEN 'core_returns' THEN 360             -- 300 × 1.2
    WHEN 'insurance_companies' THEN 300      -- 250 × 1.2
    WHEN 'insurance_assessors' THEN 300      -- 250 × 1.2
    WHEN 'insurance_estimate_items' THEN 360 -- 300 × 1.2
    WHEN 'insurance_estimate_revisions' THEN 600  -- 500 × 1.2
    WHEN 'insurance_estimate_attachments' THEN 300  -- 250 × 1.2
    WHEN 'estimate_templates' THEN 480       -- 400 × 1.2
    WHEN 'activity_logs' THEN 360            -- 300 × 1.2

    -- === Inspections ===
    WHEN 'inspection_templates' THEN 300     -- 250 × 1.2
    WHEN 'inspection_categories' THEN 180    -- 150 × 1.2
    WHEN 'inspection_checklist_items' THEN 240  -- 200 × 1.2
    WHEN 'vehicle_inspections' THEN 360      -- 300 × 1.2
    WHEN 'inspection_responses' THEN 240     -- 200 × 1.2
    WHEN 'inspection_damage_marks' THEN 240  -- 200 × 1.2
    WHEN 'inspection_photos' THEN 240        -- 200 × 1.2

    -- === Restaurant ===
    WHEN 'table_groups' THEN 240             -- 200 × 1.2
    WHEN 'table_group_members' THEN 120      -- 100 × 1.2
    WHEN 'restaurant_tables' THEN 240        -- 200 × 1.2
    WHEN 'modifier_groups' THEN 300          -- 250 × 1.2
    WHEN 'modifiers' THEN 240               -- 200 × 1.2
    WHEN 'modifier_options' THEN 180         -- 150 × 1.2
    WHEN 'modifier_group_items' THEN 120     -- 100 × 1.2
    WHEN 'restaurant_orders' THEN 480        -- 400 × 1.2
    WHEN 'restaurant_order_items' THEN 300   -- 250 × 1.2
    WHEN 'kitchen_orders' THEN 300           -- 250 × 1.2
    WHEN 'kitchen_order_items' THEN 240      -- 200 × 1.2
    WHEN 'recipes' THEN 360                  -- 300 × 1.2
    WHEN 'recipe_ingredients' THEN 180       -- 150 × 1.2
    WHEN 'waste_log' THEN 240               -- 200 × 1.2
    WHEN 'reservations' THEN 360             -- 300 × 1.2

    -- === Vehicles & Dealership ===
    WHEN 'vehicle_types' THEN 300            -- 250 × 1.2
    WHEN 'vehicle_type_diagram_views' THEN 240  -- 200 × 1.2
    WHEN 'vehicle_ownership_history' THEN 300  -- 250 × 1.2
    WHEN 'vehicle_inventory' THEN 600        -- 500 × 1.2
    WHEN 'test_drives' THEN 360              -- 300 × 1.2
    WHEN 'trade_in_vehicles' THEN 360        -- 300 × 1.2
    WHEN 'financing_options' THEN 360        -- 300 × 1.2
    WHEN 'vehicle_sale_details' THEN 420     -- 350 × 1.2
    WHEN 'vehicle_warranties' THEN 360       -- 300 × 1.2
    WHEN 'dealers' THEN 360                  -- 300 × 1.2
    WHEN 'vehicle_imports' THEN 540          -- 450 × 1.2
    WHEN 'dealer_allocations' THEN 300       -- 250 × 1.2
    WHEN 'vehicle_expenses' THEN 300         -- 250 × 1.2
    WHEN 'dealership_inspections' THEN 480   -- 400 × 1.2
    WHEN 'dealer_payments' THEN 300          -- 250 × 1.2
    WHEN 'vehicle_documents' THEN 300        -- 250 × 1.2
    WHEN 'dealership_services' THEN 360      -- 300 × 1.2

    -- === HR & Payroll ===
    WHEN 'employee_profiles' THEN 480        -- 400 × 1.2
    WHEN 'salary_components' THEN 360        -- 300 × 1.2
    WHEN 'salary_structures' THEN 360        -- 300 × 1.2
    WHEN 'salary_structure_components' THEN 240  -- 200 × 1.2
    WHEN 'salary_slips' THEN 480             -- 400 × 1.2
    WHEN 'salary_slip_components' THEN 240   -- 200 × 1.2
    WHEN 'payroll_runs' THEN 360             -- 300 × 1.2
    WHEN 'employee_advances' THEN 300        -- 250 × 1.2
    WHEN 'advance_recovery_records' THEN 180 -- 150 × 1.2

    -- === Settings & System ===
    WHEN 'module_access' THEN 180            -- 150 × 1.2
    WHEN 'settings' THEN 240                 -- 200 × 1.2
    WHEN 'workspace_configs' THEN 420        -- 350 × 1.2
    WHEN 'setup_progress' THEN 300           -- 250 × 1.2
    WHEN 'subscriptions' THEN 300            -- 250 × 1.2
    WHEN 'lockout_events' THEN 300           -- 250 × 1.2
    WHEN 'storage_alerts' THEN 240           -- 200 × 1.2
    WHEN 'sms_settings' THEN 360             -- 300 × 1.2
    WHEN 'email_settings' THEN 240           -- 200 × 1.2
    WHEN 'notification_templates' THEN 360   -- 300 × 1.2
    WHEN 'notification_logs' THEN 360        -- 300 × 1.2
    WHEN 'notification_usage' THEN 180       -- 150 × 1.2
    WHEN 'letter_heads' THEN 480             -- 400 × 1.2
    WHEN 'print_templates' THEN 480          -- 400 × 1.2
    WHEN 'saved_reports' THEN 420            -- 350 × 1.2
    WHEN 'ai_error_logs' THEN 600            -- 500 × 1.2
    WHEN 'ai_alerts' THEN 360               -- 300 × 1.2
    WHEN 'ai_chat_messages' THEN 420         -- 350 × 1.2
    WHEN 'document_tags' THEN 180            -- 150 × 1.2
    WHEN 'staff_chat_conversations' THEN 300 -- 250 × 1.2
    WHEN 'staff_chat_participants' THEN 120  -- 100 × 1.2
    WHEN 'staff_chat_messages' THEN 360      -- 300 × 1.2

    -- === Files & Documents ===
    WHEN 'files' THEN 360                    -- 300 × 1.2
    WHEN 'file_versions' THEN 300            -- 250 × 1.2
    WHEN 'collections' THEN 240              -- 200 × 1.2
    WHEN 'collection_files' THEN 120         -- 100 × 1.2
    WHEN 'file_audit_logs' THEN 300          -- 250 × 1.2

    -- Default for future tables (250 × 1.2 = 300)
    ELSE 300
  END;

  IF bytes_per_row = 0 THEN
    RETURN NULL;
  END IF;

  -- Station 4.13 (T084, H04): the usage row of a company that no longer exists is not
  -- created again. The erasure of a company deletes the usage row of the company, and
  -- the trigger of that deletion used to insert a new row for a company the erasure had
  -- already removed: the foreign key of the usage refused the insert and the erasure
  -- failed. The trigger stays enabled and keeps tracking the storage of every company
  -- that exists.
  IF EXISTS (SELECT 1 FROM tenants WHERE id = target_tenant_id) THEN
    INSERT INTO tenant_usage (tenant_id)
    VALUES (target_tenant_id)
    ON CONFLICT (tenant_id) DO NOTHING;
  END IF;

  UPDATE tenant_usage
  SET storage_bytes = GREATEST(0, storage_bytes + delta * bytes_per_row),
      updated_at = NOW()
  WHERE tenant_id = target_tenant_id;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Station 4.13, P2-1: the storage job of the platform recounts every company on its own, and
-- it calls update_tenant_storage(uuid) for every company. Migration 0138 revoked EXECUTE on
-- that function from PUBLIC and from app_user, and the station keeps that REVOKE: neither
-- PUBLIC nor the role of the application may run the function of the job.
--
-- The grant of the function of the job is NOT written here, and NO login role is named in a
-- migration: the role that runs the migrations OWNS the function, and the owner of a
-- function keeps its own EXECUTE. The login of the platform is that owner, so the job runs.
-- The suite of the privileges of the platform
-- (src/lib/db/__tests__/storage-job-grants.pglite.test.ts) reads the ACL of the function
-- from the catalog and proves that PUBLIC and app_user keep no EXECUTE on it.
REVOKE EXECUTE ON FUNCTION public.update_tenant_storage(uuid) FROM PUBLIC, app_user;
--> statement-breakpoint
-- Station 4.13, P2-4: the application takes the SAME lock before it reads the counter of the company
-- (src/lib/staff-documents/documents.ts), so the role of the application needs the right to call
-- the helper of the key. The helper reads no table and is IMMUTABLE: it only derives the key of the
-- advisory lock of a company.
--
-- PostgreSQL gives EXECUTE on a new function to PUBLIC, so the REVOKE comes first: the
-- helper of the key is called by the application and by nobody else. The suite of the
-- privileges (src/lib/db/__tests__/storage-job-grants.pglite.test.ts) reads the ACL of the
-- helper from the catalog and proves that app_user may call it and PUBLIC may not.
REVOKE EXECUTE ON FUNCTION public.tenant_storage_lock_key(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tenant_storage_lock_key(uuid) TO app_user;

-- The types of document the staff file carries (data-model.md section 2): a residence permit and
-- a health certificate. The set is fixed by the owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'staff_document_type') THEN
    CREATE TYPE public.staff_document_type AS ENUM ('residence_permit', 'health_certificate');
  END IF;
END $$;
--> statement-breakpoint
-- The current revision of one document of one member of the staff of a company (section 3).
--
-- The content of the document is confidential: the row carries a private object key and never a
-- public URL, a signed URL or the name of the file. The key is generated by the server and the
-- constraint below ties it to the company, the revision and the extension of the row.
CREATE TABLE IF NOT EXISTS public.staff_documents (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  document_type public.staff_document_type NOT NULL,
  expires_on date NOT NULL,
  object_key text NOT NULL,
  mime_type varchar(32) NOT NULL,
  extension varchar(4) NOT NULL,
  file_size integer NOT NULL,
  uploaded_by uuid NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_documents_pkey PRIMARY KEY (id),
  CONSTRAINT staff_documents_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT staff_documents_current_key UNIQUE (tenant_id, user_id, document_type),
  CONSTRAINT staff_documents_object_key_key UNIQUE (object_key),
  CONSTRAINT staff_documents_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE NO ACTION,
  CONSTRAINT staff_documents_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE NO ACTION,
  CONSTRAINT staff_documents_uploader_fk FOREIGN KEY (tenant_id, uploaded_by) REFERENCES public.users(tenant_id, id) ON DELETE NO ACTION,
  CONSTRAINT staff_documents_size_check CHECK (file_size BETWEEN 1 AND 10485760),
  CONSTRAINT staff_documents_content_check CHECK (
    (mime_type = 'application/pdf' AND extension = 'pdf')
    OR (mime_type = 'image/jpeg' AND extension = 'jpg')
    OR (mime_type = 'image/png' AND extension = 'png')
  ),
  CONSTRAINT staff_documents_object_check CHECK (
    object_key = 'private/staff-documents/' || tenant_id::text || '/' || id::text || '.' || extension
  ),
  CONSTRAINT staff_documents_date_check CHECK (
    isfinite(expires_on) AND expires_on >= DATE '0001-01-01' AND expires_on <= DATE '9999-12-31'
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_staff_documents_expiry ON public.staff_documents (tenant_id, expires_on, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_staff_documents_uploader ON public.staff_documents (tenant_id, uploaded_by);
--> statement-breakpoint
-- The durable evidence of the reminders (data-model.md section 4): one row per company, revision,
-- account and threshold. The row survives the reading and the dismissal of the inbox record it
-- published, so the delivery is proved by the row and not by the notification.
CREATE TABLE IF NOT EXISTS public.staff_document_reminders (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  document_id uuid NOT NULL,
  recipient_user_id uuid NOT NULL,
  recipient_account_id uuid NOT NULL,
  threshold_days smallint NOT NULL,
  notification_id uuid NOT NULL DEFAULT gen_random_uuid(),
  message_key varchar(100) NOT NULL,
  message_params jsonb NOT NULL,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_document_reminders_pkey PRIMARY KEY (id),
  CONSTRAINT staff_document_reminders_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE NO ACTION,
  CONSTRAINT staff_document_reminders_document_fk FOREIGN KEY (tenant_id, document_id) REFERENCES public.staff_documents(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT staff_document_reminders_user_fk FOREIGN KEY (tenant_id, recipient_user_id) REFERENCES public.users(tenant_id, id) ON DELETE NO ACTION,
  CONSTRAINT staff_document_reminders_account_fk FOREIGN KEY (recipient_account_id) REFERENCES public.accounts(id) ON DELETE NO ACTION,
  CONSTRAINT staff_document_reminders_delivery_key UNIQUE (tenant_id, document_id, recipient_account_id, threshold_days),
  CONSTRAINT staff_document_reminders_notification_key UNIQUE (notification_id),
  CONSTRAINT staff_document_reminders_threshold_check CHECK (threshold_days IN (30, 7)),
  CONSTRAINT staff_document_reminders_message_key_check CHECK (message_key = 'staff.documents.expiryReminder'),
  CONSTRAINT staff_document_reminders_message_params_check CHECK (
    jsonb_typeof(message_params) = 'object'
    AND (message_params -> 'thresholdDays') IS NOT NULL
    AND jsonb_typeof(message_params -> 'thresholdDays') = 'string'
    AND char_length(message_params ->> 'thresholdDays') BETWEEN 1 AND 500
    AND message_params = jsonb_build_object('thresholdDays', threshold_days::text)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_staff_document_reminders_recipient ON public.staff_document_reminders (tenant_id, recipient_account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_staff_document_reminders_user ON public.staff_document_reminders (tenant_id, recipient_user_id);
--> statement-breakpoint
-- The tables are tenant data: a tenant session reads and writes its own rows only. The policy is
-- the standard one of the product: no restrictive policy and no exemption is added.
ALTER TABLE public.staff_documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.staff_documents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON public.staff_documents;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.staff_documents
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE public.staff_document_reminders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.staff_document_reminders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON public.staff_document_reminders;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.staff_document_reminders
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The application writes the rows of its own company and nothing else (data-model.md section 6).
REVOKE ALL ON public.staff_documents FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_documents TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.staff_documents FROM app_user;
--> statement-breakpoint
REVOKE ALL ON public.staff_document_reminders FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_document_reminders TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.staff_document_reminders FROM app_user;
--> statement-breakpoint
-- The publication of a reminder into the inbox of the account (data-model.md section 5).
--
-- The trigger runs inside the transaction of the claim: a failure of the publication rolls the
-- claim back with it, and the claim is the only thing that may publish. The rows of the inbox
-- carry the TRANSLATION KEY of the message and its validated parameters, never a rendered text:
-- the language of the recipient is read when the notification is read.
--
-- The function is privileged (the application may not write the inbox of the accounts, see 0138),
-- it is restricted to its triggering table and operation, it names every object with its schema
-- and it pins its search path.
CREATE OR REPLACE FUNCTION public.pospay_staff_document_reminder_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $func$
DECLARE
  v_current_tenant uuid;
  v_slug text;
  v_link text;
BEGIN
  v_current_tenant := nullif(current_setting('app.tenant_id', true), '')::uuid;

  IF v_current_tenant IS NULL OR NEW.tenant_id <> v_current_tenant THEN
    RAISE EXCEPTION 'The staff document reminder belongs to another company'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.staff_documents d
     WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.document_id
  ) THEN
    RAISE EXCEPTION 'The staff document reminder names a revision that does not exist'
      USING ERRCODE = '23503';
  END IF;

  -- Station 4.13, P2-7: the recipient is bound to the company AND to the account of the
  -- claim. The member of the staff has to be active, the account of the claim has to be the
  -- account of that member of the staff, and the membership of that account in the company has to
  -- be active. A claim that names an account of another company, or an account that the member of
  -- the staff does not hold, is refused BEFORE the inbox of that account is written: the trigger
  -- never publishes a reminder outside the company of the claim.
  IF NOT EXISTS (
    SELECT 1
      FROM public.users u
      JOIN public.account_tenants at
        ON at.account_id = u.account_id
       AND at.tenant_id = u.tenant_id
     WHERE u.tenant_id = NEW.tenant_id
       AND u.id = NEW.recipient_user_id
       AND u.is_active
       AND u.account_id = NEW.recipient_account_id
       AND at.is_active
  ) THEN
    RAISE EXCEPTION 'The staff document reminder names a recipient that is not an active member of the company'
      USING ERRCODE = '23514';
  END IF;

  SELECT t.slug INTO v_slug FROM public.tenants t WHERE t.id = NEW.tenant_id;
  IF v_slug IS NULL THEN
    RAISE EXCEPTION 'The staff document reminder names a company that does not exist'
      USING ERRCODE = '23503';
  END IF;

  -- The destination carries the routing of the company and nothing else: no member of the staff,
  -- no revision, no object key and no credential.
  v_link := '/c/' || v_slug || '/login?destination=staff-documents&company=' || NEW.tenant_id::text;

  INSERT INTO public.account_notifications (
    id, account_id, type, title, message, link, is_read, read_at, metadata, created_at
  ) VALUES (
    NEW.notification_id,
    NEW.recipient_account_id,
    'staff_document_expiry',
    'staff.documents.expiryReminder.title',
    'staff.documents.expiryReminder.message',
    v_link,
    false,
    NULL,
    NEW.message_params,
    now()
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$func$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_document_reminder_publish ON public.staff_document_reminders;
--> statement-breakpoint
CREATE TRIGGER staff_document_reminder_publish
  AFTER INSERT ON public.staff_document_reminders
  FOR EACH ROW EXECUTE FUNCTION public.pospay_staff_document_reminder_publish();
--> statement-breakpoint
-- The matching cleanup: the inbox record of a claim disappears with the claim, so a replaced or
-- a removed revision leaves no reminder behind. The evidence of the delivery stays in the claim
-- table, which is not touched here.
CREATE OR REPLACE FUNCTION public.pospay_staff_document_reminder_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $func$
DECLARE
  v_slug text;
BEGIN
  SELECT t.slug INTO v_slug FROM public.tenants t WHERE t.id = OLD.tenant_id;

  DELETE FROM public.account_notifications n
   WHERE n.id = OLD.notification_id
     AND n.account_id = OLD.recipient_account_id
     AND n.type = 'staff_document_expiry'
     AND (
       v_slug IS NULL
       OR n.link = '/c/' || v_slug || '/login?destination=staff-documents&company=' || OLD.tenant_id::text
     );

  RETURN OLD;
END;
$func$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_document_reminder_cleanup ON public.staff_document_reminders;
--> statement-breakpoint
CREATE TRIGGER staff_document_reminder_cleanup
  AFTER DELETE ON public.staff_document_reminders
  FOR EACH ROW EXECUTE FUNCTION public.pospay_staff_document_reminder_cleanup();
--> statement-breakpoint
-- The privileged functions of the station are not callable by anybody else.
REVOKE EXECUTE ON FUNCTION public.pospay_staff_document_reminder_publish() FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_staff_document_reminder_cleanup() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The accounting of the bytes that the staff documents retain (data-model.md section 5).
--
-- The two reconciliation functions of the storage of the companies, and the trigger that
-- tracks the storage of a company, are changed in the PLATFORM-WIDE block at the top of this
-- file: the bodies of main, with the minimal change of the station.
--> statement-breakpoint
-- The accounting of the bytes that the staff documents retain, row by row (data-model.md
-- section 5).
-- The accounting of the bytes that the staff documents retain, row by row
-- (data-model.md section 5).
--
-- The general files carry their own trigger since migration 0076. The staff
-- documents carry the same one: the counter of the company moves by the exact
-- number of bytes of the row, inside the transaction of the write, and the row
-- of the usage is the one that is locked.
CREATE OR REPLACE FUNCTION public.pospay_staff_document_storage_bytes()
RETURNS trigger
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_tenant_id UUID;
  delta_bytes BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    target_tenant_id := NEW.tenant_id;
    delta_bytes := COALESCE(NEW.file_size, 0);
  ELSIF TG_OP = 'DELETE' THEN
    target_tenant_id := OLD.tenant_id;
    delta_bytes := -COALESCE(OLD.file_size, 0);
  ELSE
    RETURN NULL;
  END IF;

  IF target_tenant_id IS NULL OR delta_bytes = 0 THEN
    RETURN NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM public.tenants WHERE id = target_tenant_id) THEN
    INSERT INTO public.tenant_usage (tenant_id)
    VALUES (target_tenant_id)
    ON CONFLICT (tenant_id) DO NOTHING;
  END IF;

  UPDATE public.tenant_usage
  SET file_storage_bytes = GREATEST(0, file_storage_bytes + delta_bytes),
      updated_at = NOW()
  WHERE tenant_id = target_tenant_id;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS track_staff_document_storage ON public.staff_documents;
--> statement-breakpoint
CREATE TRIGGER track_staff_document_storage
AFTER INSERT OR DELETE ON public.staff_documents
FOR EACH ROW EXECUTE FUNCTION public.pospay_staff_document_storage_bytes();
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_staff_document_storage_bytes() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The minimal correction of the inherited defect of the permanent erasure (T084, H04) is in the
-- PLATFORM-WIDE block at the top of this file, with the body of main and the guard of the
-- company that no longer exists.
