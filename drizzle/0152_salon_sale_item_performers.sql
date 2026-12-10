-- Station 4.3 (docs/pospay/specs/salon.md, section 4.3): the performers of a sale line.
--
-- A line of a sale may be served by several people. The table below holds one row
-- per performer, with the share of the line that belongs to them (share_bps,
-- 10000 is the whole line). The old single column sale_items.served_by_user_id
-- is not used by this station: one or more performers per line replaces it.
--
-- The order matters: the key of sale_items comes before the table that
-- references it, and the trigger comes after the table.
--
-- The lock timeout comes first: a busy table must fail fast instead of blocking
-- the whole migration. drizzle-kit runs the whole file in one transaction, so an
-- aborted statement leaves nothing half applied. Every statement is rerun-safe.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
-- The target of the composite foreign key of sale_item_performers: a performer
-- row and the line it belongs to are always of the same tenant. The id is the
-- primary key, so (tenant_id, id) is unique and the key can never fail.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sale_items_tenant_id_id_key' AND conrelid = 'public.sale_items'::regclass
  ) THEN
    ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_tenant_id_id_key" UNIQUE("tenant_id","id");
  END IF;
END $$;
--> statement-breakpoint
-- Station 4.3: the line of the original sale a return line comes from.
--
-- A partial return needs it. The second return of the same invoice has to be
-- matched to the line it really comes from and not to the first line of the
-- same item and the same price, otherwise the shares of the second line are
-- taken from the first one and the report of the staff sales is wrong.
--
-- The column carries no foreign key on purpose: a sale that is deleted takes
-- its lines with it, and a return line that points at a deleted line must not
-- block that. The sale route checks that the line belongs to the original
-- sale before it uses it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sale_items'
      AND column_name = 'original_sale_item_id'
  ) THEN
    ALTER TABLE "sale_items" ADD COLUMN "original_sale_item_id" uuid;
  END IF;
END $$;
--> statement-breakpoint
-- Station 4.3: a return line names the line of the original sale it comes
-- from, and the two lines belong together.
--
-- The key is composite (the tenant is on both sides), so a line can never
-- name a line of another company, and a line of another company can never
-- be named by it. The column stays nullable: a sold line has no original
-- line, and NULL is always allowed by a foreign key.
--
-- The order matters: the unique key sale_items_tenant_id_id_key above is
-- the target of this key, and the column itself is added just above.
--
-- ON DELETE NO ACTION: a line that is still named by a return line cannot
-- be deleted on its own. The company delete path removes every line of a
-- company in ONE statement, so the key is checked once at the end of that
-- statement and no line is left that names a deleted line.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sale_items_tenant_id_original_sale_item_id_fkey'
      AND conrelid = 'public.sale_items'::regclass
  ) THEN
    ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_tenant_id_original_sale_item_id_fkey"
      FOREIGN KEY ("tenant_id","original_sale_item_id") REFERENCES "public"."sale_items"("tenant_id","id")
      ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The read path of the returns: the lines of a sale that come from another
-- sale.
CREATE INDEX IF NOT EXISTS "idx_sale_items_tenant_original" ON "sale_items" USING btree ("tenant_id","original_sale_item_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sale_item_performers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "sale_item_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "share_bps" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sale_item_performers_share_bps_check" CHECK ("sale_item_performers"."share_bps" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sale_item_performers_tenant_id_tenants_id_fk'
      AND conrelid = 'public.sale_item_performers'::regclass
  ) THEN
    ALTER TABLE "sale_item_performers" ADD CONSTRAINT "sale_item_performers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sale_item_performers_sale_item_fk'
      AND conrelid = 'public.sale_item_performers'::regclass
  ) THEN
    ALTER TABLE "sale_item_performers" ADD CONSTRAINT "sale_item_performers_sale_item_fk" FOREIGN KEY ("tenant_id","sale_item_id") REFERENCES "public"."sale_items"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sale_item_performers_tenant_id_user_id_users_tenant_id_id_fk'
      AND conrelid = 'public.sale_item_performers'::regclass
  ) THEN
    ALTER TABLE "sale_item_performers" ADD CONSTRAINT "sale_item_performers_tenant_id_user_id_users_tenant_id_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The same person is not twice on the same line.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sale_item_performers_tenant_id_sale_item_id_user_id_key'
      AND conrelid = 'public.sale_item_performers'::regclass
  ) THEN
    ALTER TABLE "sale_item_performers" ADD CONSTRAINT "sale_item_performers_tenant_id_sale_item_id_user_id_key" UNIQUE("tenant_id","sale_item_id","user_id");
  END IF;
END $$;
--> statement-breakpoint
-- The read paths of the report (per person) and of the line (per line).
CREATE INDEX IF NOT EXISTS "idx_sale_item_performers_tenant_user" ON "sale_item_performers" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sale_item_performers_tenant_sale_item" ON "sale_item_performers" USING btree ("tenant_id","sale_item_id");
--> statement-breakpoint
-- The performers are tenant data: the tenant session reads and writes its own
-- rows only (same shape as 0148).
ALTER TABLE "sale_item_performers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sale_item_performers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "sale_item_performers";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "sale_item_performers" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future table;
-- the writes are spelled out here. DELETE stays: a voided line drops its
-- performers with it, and a line is removed with its sale.
GRANT SELECT, INSERT, UPDATE, DELETE ON "sale_item_performers" TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON "sale_item_performers" FROM app_user;
--> statement-breakpoint
-- The shares of a line add up to 10000 (100%). The server checks it inside the
-- sale transaction; the constraint trigger below checks it again at the end of
-- the transaction, so a writer that forgets the rule cannot break it. The check
-- is deferred, because the rows of a line are written one by one.
--
-- A line with no performer rows is allowed: it is simply "not assigned".
--
-- The function runs as the caller (SECURITY INVOKER) with a pinned
-- search_path, and it does not depend on the role that owns it: the owner of
-- the migration is a plain role without BYPASSRLS in production, and a
-- SECURITY DEFINER function owned by that role would read the table under
-- FORCE ROW LEVEL SECURITY and would sum nothing.
--
-- The tenant of the request is saved and the tenant of the line is set for
-- the checks: the policy of the table reads the tenant from that setting, so
-- the sum sees the rows of the line whatever the request set and whatever the
-- role that fired the trigger is. The setting is put back afterwards.
CREATE OR REPLACE FUNCTION public.pospay_sale_item_performers_share_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  check_tenant_id uuid;
  check_sale_item_id uuid;
  old_tenant_id uuid;
  old_sale_item_id uuid;
  saved_tenant_id text;
  total integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    check_tenant_id := OLD.tenant_id;
    check_sale_item_id := OLD.sale_item_id;
  ELSE
    check_tenant_id := NEW.tenant_id;
    check_sale_item_id := NEW.sale_item_id;
  END IF;

  saved_tenant_id := current_setting('app.tenant_id', true);

  BEGIN
    -- The tenant of the line is set for the checks below.
    PERFORM set_config('app.tenant_id', check_tenant_id::text, true);

    -- The line of the parent is locked before the sum: two writers that add
    -- performers to the same line wait for each other on that row, so they
    -- cannot both see an empty line and both commit 10000.
    PERFORM 1 FROM public."sale_items" s
    WHERE s."tenant_id" = check_tenant_id AND s."id" = check_sale_item_id
    FOR NO KEY UPDATE;

    SELECT COALESCE(SUM(p."share_bps"), 0) INTO total
    FROM public."sale_item_performers" p
    WHERE p."tenant_id" = check_tenant_id AND p."sale_item_id" = check_sale_item_id;

    IF total <> 0 AND total <> 10000 THEN
      RAISE EXCEPTION 'The shares of sale item % add up to %, not 10000', check_sale_item_id, total
        USING ERRCODE = '23514';
    END IF;

    -- An update that moves a performer to another line leaves the line it came
    -- from behind: that line is checked too.
    IF TG_OP = 'UPDATE' AND (
      OLD."sale_item_id" IS DISTINCT FROM NEW."sale_item_id" OR
      OLD."tenant_id" IS DISTINCT FROM NEW."tenant_id"
    ) THEN
      old_tenant_id := OLD.tenant_id;
      old_sale_item_id := OLD.sale_item_id;

      PERFORM set_config('app.tenant_id', old_tenant_id::text, true);

      PERFORM 1 FROM public."sale_items" s
      WHERE s."tenant_id" = old_tenant_id AND s."id" = old_sale_item_id
      FOR NO KEY UPDATE;

      SELECT COALESCE(SUM(p."share_bps"), 0) INTO total
      FROM public."sale_item_performers" p
      WHERE p."tenant_id" = old_tenant_id AND p."sale_item_id" = old_sale_item_id;

      IF total <> 0 AND total <> 10000 THEN
        RAISE EXCEPTION 'The shares of sale item % add up to %, not 10000', old_sale_item_id, total
          USING ERRCODE = '23514';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- The tenant of the request goes back to what it was, even when the check
    -- refuses the line.
    PERFORM set_config('app.tenant_id', coalesce(saved_tenant_id, ''), true);
    RAISE;
  END;

  -- The tenant of the request goes back to what it was.
  PERFORM set_config('app.tenant_id', coalesce(saved_tenant_id, ''), true);

  RETURN NULL;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'sale_item_performers_share_check_trigger'
      AND tgrelid = 'public.sale_item_performers'::regclass
  ) THEN
    CREATE CONSTRAINT TRIGGER "sale_item_performers_share_check_trigger"
      AFTER INSERT OR UPDATE OR DELETE ON "sale_item_performers"
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION public.pospay_sale_item_performers_share_check();
  END IF;
END $$;
--> statement-breakpoint
-- A trigger function needs no EXECUTE privilege to fire: the privilege is
-- taken from PUBLIC and from the tenant role (the same rule as the other
-- privileged functions of 0138), so no tenant session can call the function
-- by itself.
REVOKE EXECUTE ON FUNCTION public.pospay_sale_item_performers_share_check() FROM PUBLIC, app_user;
