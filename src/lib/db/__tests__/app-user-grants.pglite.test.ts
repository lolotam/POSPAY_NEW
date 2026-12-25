/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'
import {
  RLS_EXEMPT_TENANT_TABLES,
  TENANT_PATH_WRITES,
  TENANT_TABLES_WITHOUT_APP_USER_UPDATE,
} from '../test-support/app-user-grant-expectations'

// WSR-005. app_user (and the pospay_tenant login, which inherits it) may write only the
// tables tenant code writes. Platform tables (no tenant_id) and the five tenant tables
// exempt from RLS are written by the privileged login or by SECURITY DEFINER functions.
// 0073 grants writes on every future table by default, so a new table fails here until
// it is either a tenant table under RLS or added below with the tenant route that writes it.

const WRITES = ['INSERT', 'UPDATE', 'DELETE'] as const

let pglite: PGliteType

beforeAll(async () => {
  pglite = await createMigratedPglite()
}, 120000)

afterAll(async () => {
  await pglite.close()
})

async function restrictedTables(): Promise<string[]> {
  const res = await pglite.query<{ table_name: string }>(`
    SELECT t.table_name FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND (NOT EXISTS (
             SELECT 1 FROM information_schema.columns c
             WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'tenant_id')
           OR t.table_name = ANY($1))
    ORDER BY t.table_name`, [RLS_EXEMPT_TENANT_TABLES])
  return res.rows.map((r) => r.table_name)
}

async function appUserWrites(table: string): Promise<string[]> {
  const granted: string[] = []
  for (const privilege of WRITES) {
    const res = await pglite.query<{ ok: boolean }>(
      'SELECT has_table_privilege($1, $2, $3) AS ok',
      ['app_user', `public."${table}"`, privilege]
    )
    if (res.rows[0].ok) granted.push(privilege)
  }
  return granted.sort()
}

/** The DO block of migration 0138 that refuses to let PUBLIC keep CREATE on schema public. */
function schemaPublicGuardStatement(): string {
  const file = path.join(process.cwd(), 'drizzle', '0138_tenant_login_and_app_user_grants.sql')
  const statements = fs
    .readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)
  const guard = statements.find((s) => s.includes('DO $$') && s.includes('grantee = 0'))
  if (!guard) throw new Error('No schema public guard DO block found in migration 0138')
  return guard
}

describe('app_user write grants (WSR-005)', () => {
  const attendanceControls = [
    ['attendance_policies', ['grace_minutes', 'lookback_days', 'updated_at', 'updated_by', 'version']],
    ['attendance_areas', ['latitude', 'longitude', 'radius_m', 'updated_at', 'updated_by', 'version']],
    ['attendance_past_grants', ['enabled', 'updated_at', 'updated_by', 'version']],
    ['attendance_shift_definitions', ['end_time', 'name', 'retired', 'start_time', 'updated_at', 'updated_by', 'version']],
    ['attendance_occurrences', ['cancelled_at', 'cancelled_by']],
    ['attendance_past_corrections', []], // POST past-corrections appends evidence, never locks or edits it.
  ] as const

  it('accounts for every attendance table after 0174, including append-only evidence', async () => {
    const { rows } = await pglite.query<{ tablename: string }>(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND starts_with(tablename, 'attendance_')
      ORDER BY tablename`)
    expect(rows.map(row => row.tablename)).toEqual([
      'attendance_qr_settings', 'attendance_rate_limits', 'attendance_records', 'attendance_window_consumptions',
      ...attendanceControls.map(([table]) => table),
    ].sort())
  })

  it.each(attendanceControls)('0174 grants only SELECT, INSERT and mutable columns on %s', async (table, columns) => {
    expect(await appUserWrites(table)).toEqual(['INSERT'])
    const result = await pglite.query(`SELECT has_table_privilege('app_user',$1,'SELECT') readable,
      has_table_privilege('app_user',$1,'TRUNCATE,TRIGGER,REFERENCES') administrative,
      has_any_column_privilege('app_user',$1,'REFERENCES') referenceable,
      has_any_column_privilege('app_user',$1,'UPDATE') lockable,
      ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped
        AND has_column_privilege('app_user',attrelid,attnum,'UPDATE') ORDER BY attname) mutable`, [table])
    expect(result.rows).toEqual([{ readable: true, administrative: false, referenceable: false,
      mutable: columns, lockable: columns.length > 0 }])
  })

  it('allows the past correction writer to append but never rewrite manual endpoint evidence', async () => {
    for (const table of ['attendance_past_corrections', 'attendance_window_consumptions']) {
      const access = await pglite.query(`SELECT has_table_privilege('app_user',$1,'SELECT') readable,
        has_table_privilege('app_user',$1,'INSERT') appendable,
        has_any_column_privilege('app_user',$1,'UPDATE') editable,
        has_table_privilege('app_user',$1,'DELETE') removable`, [table])
      expect(access.rows).toEqual([{ readable: true, appendable: true, editable: false, removable: false }])
    }
  })

  it.each(['users', 'attendance_qr_settings', 'attendance_records', 'payroll_runs', 'salary_slips'])(
    'app_user can read and lock %s', async table => {
      const access = await pglite.query(`SELECT has_table_privilege('app_user',$1,'SELECT') readable,
        has_any_column_privilege('app_user',$1,'UPDATE') lockable`, [table])
      expect(access.rows).toEqual([{ readable: true, lockable: true }])
    })
  it('writes only the platform and RLS-exempt tables that tenant routes need', async () => {
    const actual: Record<string, string[]> = {}
    for (const table of await restrictedTables()) {
      const writes = await appUserWrites(table)
      if (writes.length > 0) actual[table] = writes
    }

    const expected = Object.fromEntries(
      Object.entries(TENANT_PATH_WRITES).map(([t, w]) => [t, [...w].sort()])
    )
    expect(actual).toEqual(expected)
  })

  it('gives app_user no table-level or column-level UPDATE on the listed tenant tables', async () => {
    const res = await pglite.query(`
      SELECT table_name FROM unnest($1::text[]) AS tables(table_name)
      WHERE has_any_column_privilege('app_user', format('public.%I', table_name), 'UPDATE')
    `, [TENANT_TABLES_WITHOUT_APP_USER_UPDATE])
    expect(res.rows).toEqual([])
  })

  it('holds no effective TRUNCATE, TRIGGER or REFERENCES on any table (TRUNCATE ignores RLS)', async () => {
    const res = await pglite.query<{ role_name: string; table_name: string; privilege_type: string }>(`
      SELECT r.role_name, t.table_name, p.privilege_type
      FROM (VALUES ('app_user'), ('pospay_tenant')) AS r(role_name)
      CROSS JOIN information_schema.tables t
      CROSS JOIN (VALUES ('TRUNCATE'), ('TRIGGER'), ('REFERENCES')) AS p(privilege_type)
      WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        AND has_table_privilege(r.role_name::name, format('public.%I', t.table_name), p.privilege_type)
      ORDER BY 1, 2, 3`)

    expect(res.rows).toEqual([])
  })

  it('gives neither app_user nor pospay_tenant CREATE on schema public', async () => {
    const res = await pglite.query<{ role_name: string; can_create: boolean }>(`
      SELECT r.role_name, has_schema_privilege(r.role_name::name, 'public', 'CREATE') AS can_create
      FROM (VALUES ('app_user'), ('pospay_tenant')) AS r(role_name)
      ORDER BY 1`)

    expect(res.rows).toEqual([
      { role_name: 'app_user', can_create: false },
      { role_name: 'pospay_tenant', can_create: false },
    ])
  })

  it('limits app_user to the five bounded SECURITY DEFINER checks with pinned search paths', async () => {
    const res = await pglite.query<{ name: string; sig: string; app_exec: boolean; public_exec: boolean; config: string[] | null }>(`
      SELECT p.proname AS name,
             p.oid::regprocedure::text AS sig,
             has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec,
             EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
             p.proconfig AS config
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prosecdef
      ORDER BY 1`)

    expect(res.rows.length).toBeGreaterThan(0)

    expect(res.rows.filter((fn) => fn.app_exec).map((fn) => fn.name)).toEqual([
      'lock_tenant_usage_for_gl',
      'pospay_damage_mark_has_foreign_photos',
      'pospay_file_row_has_foreign_dependencies',
      'pospay_inspection_cascade_has_foreign_children',
      'pospay_salon_rule_posted',
    ])

    expect(res.rows.find(fn => fn.name === 'cleanup_offline_challenges')).toMatchObject({
      sig: 'cleanup_offline_challenges()', app_exec: false, public_exec: false,
    })
    const PINNED_RLS_FUNCTIONS = new Set([
      'cleanup_offline_challenges',
      'pospay_damage_mark_has_foreign_photos',
      'pospay_file_row_has_foreign_dependencies',
      'pospay_inspection_cascade_has_foreign_children',
    ])
    for (const fn of res.rows) {
      expect({ sig: fn.sig, public_exec: fn.public_exec }).toEqual({ sig: fn.sig, public_exec: false })
      // The 0161 guards and the 0171 expiry trigger run as their owner and
      // pin row_security off next to a search path without public.
      const config = PINNED_RLS_FUNCTIONS.has(fn.name)
        ? ['search_path=pg_catalog, pg_temp', 'row_security=off']
        : ['search_path=public, pg_temp']
      expect({ sig: fn.sig, config: fn.config }).toEqual({ sig: fn.sig, config })
    }
  })

  it.each(['pospay_salon_rule_guard_instant', 'pospay_salon_rule_in_effect'])(
    'grants app_user EXECUTE on the SECURITY INVOKER helper %s', async (name) => {
    // The instant is SECURITY INVOKER: it reads the rehearsal clock only for a
    // session that is a member of the rehearsal role, which is granted to nobody.
    const res = await pglite.query<{ app_exec: boolean; public_exec: boolean; config: string[] | null; security_definer: boolean }>(`
      SELECT has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec,
             EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
             p.proconfig AS config,
             p.prosecdef AS security_definer
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = $1`, [name])

    expect(res.rows).toEqual([
      {
        app_exec: true,
        public_exec: false,
        config: ['search_path=public, pg_temp'],
        security_definer: false,
      },
    ])
  })

  it('locks the row of the usage of a company only for the company of the session', async () => {
    const accountId = '1a1a1a1a-1111-4111-8111-111111111111'
    const tenantId = '2b2b2b2b-2222-4222-8222-222222222222'
    const otherTenantId = '3c3c3c3c-3333-4333-8333-333333333333'

    await pglite.exec('BEGIN')
    try {
      // The two companies of the test, written by the privileged login.
      await pglite.query(
        "insert into accounts (id, email, password_hash, full_name, phone) values ($1, 'usage-lock@example.com', 'hash', 'Usage Lock Owner', '+96550000009')",
        [accountId],
      )
      await pglite.query(
        "insert into tenants (id, name, slug, email, primary_owner_id, status) values ($1, 'Usage Lock Tenant', 'usage-lock-tenant', 'usage-lock@example.com', $3, 'active'), ($2, 'Usage Lock Other', 'usage-lock-other', 'usage-lock-other@example.com', $3, 'active')",
        [tenantId, otherTenantId, accountId],
      )
      // The first company carries no row of the usage and the second one
      // carries one: the lock of a company works in both cases.
      //
      // The row of the usage of the first company must really be GONE, or the
      // branch of the lock of a company without a row of the usage never
      // runs. The table carries no trigger of its own that re-creates the row
      // (the trigger of the tenants is an AFTER INSERT of the tenants), but
      // the delete runs with the triggers of the session OFF when the table
      // does carry one, so the branch is always the branch of a table with no
      // row.
      const usageTriggers = await pglite.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM pg_trigger
          WHERE tgrelid = 'public.tenant_usage'::regclass AND NOT tgisinternal`,
      )
      const hasUsageTrigger = (usageTriggers.rows[0]?.count ?? 0) > 0
      if (hasUsageTrigger) {
        await pglite.exec("SET LOCAL session_replication_role = 'replica'")
      }
      await pglite.query('delete from tenant_usage where tenant_id = $1', [tenantId])
      if (hasUsageTrigger) {
        await pglite.exec("SET LOCAL session_replication_role = 'origin'")
      }
      await pglite.query(
        'insert into tenant_usage (tenant_id) values ($1) on conflict (tenant_id) do nothing',
        [otherTenantId],
      )

      // The row of the usage of the first company is really absent, BEFORE the
      // role of the application is taken and BEFORE the lock is called.
      const missing = await pglite.query<{ rows: number }>(
        'SELECT count(*)::int AS rows FROM tenant_usage WHERE tenant_id = $1',
        [tenantId],
      )
      expect(missing.rows[0]?.rows).toBe(0)

      await pglite.exec('SET LOCAL ROLE app_user')

      // A refusal aborts the transaction, and a savepoint restores it.
      const refuses = async (statement: string, values: unknown[] = []) => {
        await pglite.exec('SAVEPOINT usage_lock_check')
        await expect(pglite.query(statement, values)).rejects.toMatchObject({ code: '42501' })
        await pglite.exec('ROLLBACK TO SAVEPOINT usage_lock_check')
      }

      // A lock of no company.
      await pglite.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      await refuses('select public.lock_tenant_usage_for_gl(null)')

      // A session with no company in it: the session of the suite may carry
      // the company of an earlier test, and an empty setting is no setting.
      await pglite.query("select set_config('app.tenant_id', '', true)")
      await refuses('select public.lock_tenant_usage_for_gl($1::uuid)', [tenantId])

      // A session whose company is not an identifier.
      await pglite.query("select set_config('app.tenant_id', 'not-a-company', true)")
      await refuses('select public.lock_tenant_usage_for_gl($1::uuid)', [tenantId])

      // A company that is not the company of the session.
      await pglite.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      await refuses('select public.lock_tenant_usage_for_gl($1::uuid)', [otherTenantId])

      // The company of the session: the lock works, with a row of the usage
      // and without one.
      await expect(
        pglite.query('select public.lock_tenant_usage_for_gl($1::uuid)', [tenantId]),
      ).resolves.toBeDefined()
      await pglite.query("select set_config('app.tenant_id', $1, true)", [otherTenantId])
      await expect(
        pglite.query('select public.lock_tenant_usage_for_gl($1::uuid)', [otherTenantId]),
      ).resolves.toBeDefined()
    } finally {
      await pglite.exec('ROLLBACK')
    }
  })

  it('refuses to continue when PUBLIC still has CREATE on schema public', async () => {
    const guard = schemaPublicGuardStatement()

    await pglite.exec('GRANT CREATE ON SCHEMA public TO PUBLIC;')
    try {
      await expect(pglite.exec(guard)).rejects.toThrow(/REVOKE CREATE ON SCHEMA public FROM PUBLIC/)

      await pglite.exec('REVOKE CREATE ON SCHEMA public FROM PUBLIC;')
      await expect(pglite.exec(guard)).resolves.toBeDefined()
    } finally {
      await pglite.exec('REVOKE CREATE ON SCHEMA public FROM PUBLIC;')
    }
  })

  it('gives app_user the writes on the links of a company, and none on the PayHere history', async () => {
    // A company writes the link of its own payment and the state of that
    // link, inside the transaction of the company. It never writes the
    // history of the card payments of the platform.
    expect(await appUserWrites('gateway_transactions')).toEqual(['INSERT', 'UPDATE'])
    expect(await appUserWrites('payhere_transactions')).toEqual([])
  })

  it('lets a tenant session read and write only the gateway transactions of its own tenant', async () => {
    const accountId = '11111111-1111-4111-8111-111111111111'
    const tenantId = '22222222-2222-4222-8222-222222222222'
    const otherTenantId = '55555555-5555-4555-8555-555555555555'
    const branchId = '33333333-3333-4333-8333-333333333333'
    const saleId = '44444444-4444-4444-8444-444444444444'
    const otherSaleId = '66666666-6666-4666-8666-666666666666'

    await pglite.query(
      "insert into accounts (id, email, password_hash, full_name, phone) values ($1, 'grants@example.com', 'hash', 'Grants Owner', '+96550000003')",
      [accountId],
    )
    await pglite.query(
      "insert into tenants (id, name, slug, email, primary_owner_id, status) values ($1, 'Grants Tenant', 'grants-tenant', 'tenant@example.com', $2, 'active'), ($3, 'Other Tenant', 'other-tenant', 'other@example.com', $2, 'active')",
      [tenantId, accountId, otherTenantId],
    )
    await pglite.query(
      "insert into activities (id, tenant_id, name, business_type, is_default, is_active) values ($1, $2, 'retail', 'retail', true, true)",
      [branchId, tenantId],
    )
    await pglite.query(
      "insert into branches (id, tenant_id, activity_id, name, code, is_default, is_active) values ($1, $2, $1, 'Main', 'MAIN', true, true)",
      [branchId, tenantId],
    )
    await pglite.query(
      "insert into sales (id, tenant_id, branch_id, invoice_no, subtotal, total, paid_amount, status) values ($1, $2, $3, 'INV-GRANTS-1', '100.000', '100.000', '0.000', 'pending'), ($4, $2, $3, 'INV-GRANTS-2', '100.000', '100.000', '0.000', 'pending')",
      [saleId, tenantId, branchId, otherSaleId],
    )
    await pglite.query(
      "insert into gateway_transactions (provider, owner_scope, tenant_id, connection_id, account_id, sale_id, order_ref, amount, currency) values ('myfatoorah', 'platform', null, 'platform:myfatoorah', $1, null, 'PP-PLATFORM', '50.000', 'KWD'), ('myfatoorah', 'tenant', $2, 'tenant:acme:myfatoorah', null, $3, 'PP-TENANT', '50.000', 'KWD')",
      [accountId, tenantId, saleId],
    )

    // The session of a tenant: it reads as the tenant role, with the tenant
    // set. The scope of the branch is set with it (station 1.9): the money
    // tables are read through it.
    await pglite.query("select set_config('app.tenant_id', $1, false)", [tenantId])
    await pglite.query("select set_config('app.branch_ids', '*', false)")
    await pglite.query('set role app_user')
    try {
      const visible = await pglite.query('select order_ref from gateway_transactions order by order_ref')
      expect(visible.rows.map((row) => (row as { order_ref: string }).order_ref)).toEqual([
        'PP-TENANT',
      ])

      // The link of the payment of the company is written by the company.
      await pglite.query(
        "insert into gateway_transactions (provider, owner_scope, tenant_id, connection_id, sale_id, order_ref, amount, currency) values ('myfatoorah', 'tenant', $1, 'tenant:acme:myfatoorah', $2, 'PP-OWN', '1.000', 'KWD')",
        [tenantId, otherSaleId],
      )

      // A row of the platform is never written by a company.
      await expect(
        pglite.query(
          "insert into gateway_transactions (provider, owner_scope, tenant_id, connection_id, account_id, order_ref, amount, currency) values ('myfatoorah', 'platform', null, 'platform:myfatoorah', $1, 'PP-FORGED-PLATFORM', '1.000', 'KWD')",
          [accountId],
        ),
      ).rejects.toThrow(/row-level security|permission denied/i)

      // A row of another company is never written by this company.
      await expect(
        pglite.query(
          "insert into gateway_transactions (provider, owner_scope, tenant_id, connection_id, sale_id, order_ref, amount, currency) values ('myfatoorah', 'tenant', $1, 'tenant:other:myfatoorah', $2, 'PP-FORGED-OTHER', '1.000', 'KWD')",
          [otherTenantId, otherSaleId],
        ),
      ).rejects.toThrow(/row-level security|permission denied/i)
    } finally {
      await pglite.query('reset role')
    }
  })
  it('refuses a link of a company that names the sale of another company', async () => {
    // The sale of a row of a company is a sale of that company: the key names
    // the company on both sides, so a row cannot point at the sale of a
    // company that is not its own, even when the row itself is its own.
    const accountId = '77777777-1111-4111-8111-111111111111'
    const tenantId = '88888888-2222-4222-8222-222222222222'
    const otherTenantId = '99999999-3333-4333-8333-333333333333'
    const branchId = 'aaaaaaa1-4444-4444-8444-444444444444'
    const otherBranchId = 'bbbbbbb2-5555-4555-8555-555555555555'
    const saleId = 'ccccccc3-6666-4666-8666-666666666666'
    const otherSaleId = 'ddddddd4-7777-4777-8777-777777777777'

    await pglite.query(
      "insert into accounts (id, email, password_hash, full_name, phone) values ($1, 'composite@example.com', 'hash', 'Composite Owner', '+96550000004')",
      [accountId],
    )
    await pglite.query(
      "insert into tenants (id, name, slug, email, primary_owner_id, status) values ($1, 'Composite Tenant', 'composite-tenant', 'composite@example.com', $2, 'active'), ($3, 'Composite Other', 'composite-other', 'composite-other@example.com', $2, 'active')",
      [tenantId, accountId, otherTenantId],
    )
    await pglite.query(
      "insert into activities (id, tenant_id, name, business_type, is_default, is_active) values ($1, $2, 'retail', 'retail', true, true), ($3, $4, 'retail', 'retail', true, true)",
      [branchId, tenantId, otherBranchId, otherTenantId],
    )
    await pglite.query(
      "insert into branches (id, tenant_id, activity_id, name, code, is_default, is_active) values ($1, $2, $3, 'Main', 'MAIN', true, true), ($4, $5, $6, 'Main', 'MAIN', true, true)",
      [branchId, tenantId, branchId, otherBranchId, otherTenantId, otherBranchId],
    )
    await pglite.query(
      "insert into sales (id, tenant_id, branch_id, invoice_no, subtotal, total, paid_amount, status) values ($1, $2, $3, 'INV-COMPOSITE-1', '100.000', '100.000', '0.000', 'pending'), ($4, $5, $6, 'INV-COMPOSITE-2', '100.000', '100.000', '0.000', 'pending')",
      [saleId, tenantId, branchId, otherSaleId, otherTenantId, otherBranchId],
    )

    await pglite.query("select set_config('app.tenant_id', $1, false)", [tenantId])
    await pglite.query("select set_config('app.branch_ids', '*', false)")
    await pglite.query('set role app_user')
    try {
      // The link of the sale of the company is written by the company.
      await expect(
        pglite.query(
          "insert into gateway_transactions (provider, owner_scope, tenant_id, connection_id, sale_id, order_ref, amount, currency) values ('myfatoorah', 'tenant', $1, 'tenant:composite:myfatoorah', $2, 'PP-COMPOSITE-OWN', '1.000', 'KWD')",
          [tenantId, saleId],
        ),
      ).resolves.toBeDefined()

      // The link of the company cannot name the sale of another company.
      await expect(
        pglite.query(
          "insert into gateway_transactions (provider, owner_scope, tenant_id, connection_id, sale_id, order_ref, amount, currency) values ('myfatoorah', 'tenant', $1, 'tenant:composite:myfatoorah', $2, 'PP-COMPOSITE-FOREIGN', '1.000', 'KWD')",
          [tenantId, otherSaleId],
        ),
      ).rejects.toThrow(/violates foreign key constraint "gateway_transactions_tenant_id_sale_id_fkey"/i)
    } finally {
      await pglite.query('reset role')
    }
  })
  it('defines pospay_tenant as a plain member of app_user that cannot log in until deploy sets a password', async () => {
    const res = await pglite.query<{
      rolsuper: boolean; rolbypassrls: boolean; rolcanlogin: boolean; rolcreaterole: boolean; member: boolean
    }>(`
      SELECT rolsuper, rolbypassrls, rolcanlogin, rolcreaterole,
             pg_has_role('pospay_tenant', 'app_user', 'MEMBER') AS member
      FROM pg_roles WHERE rolname = 'pospay_tenant'`)

    expect(res.rows).toEqual([
      { rolsuper: false, rolbypassrls: false, rolcanlogin: false, rolcreaterole: false, member: true },
    ])
  })
})
