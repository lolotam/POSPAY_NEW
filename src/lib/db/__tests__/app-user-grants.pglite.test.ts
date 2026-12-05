/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'

// WSR-005. app_user (and the pospay_tenant login, which inherits it) may write only the
// tables tenant code writes. Platform tables (no tenant_id) and the five tenant tables
// exempt from RLS are written by the privileged login or by SECURITY DEFINER functions.
// 0073 grants writes on every future table by default, so a new table fails here until
// it is either a tenant table under RLS or added below with the tenant route that writes it.

const RLS_EXEMPT_TENANT_TABLES = [
  'account_sessions',
  'account_tenants',
  'subscription_payments',
  'subscriptions',
  'tenant_usage',
]

/** Table -> writes app_user keeps, each needed by a route running inside withTenant. */
const TENANT_PATH_WRITES: Record<string, string[]> = {
  tenants: ['UPDATE'], // api/tenant PUT, api/settings/logo
  collection_files: ['DELETE', 'INSERT'], // api/collections/[id]/files
  account_tenants: ['UPDATE'], // api/users/[id] keeps isActive in sync
}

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

describe('app_user write grants (WSR-005)', () => {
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
