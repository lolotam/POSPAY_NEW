import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

/**
 * The harness the suites of the staff file share (station 4.13).
 *
 * The helper runs one transaction of the application role, with the company
 * in the context of the transaction, so the RLS of the company applies to
 * every read and every write of the suite.
 */
export async function inTenantTransaction<T>(
  pglite: PGliteType,
  tenantId: string | null,
  callback: (tx: TenantDb) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId ?? ''])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])

    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const result = await pgTx.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )
        return {
          rows: result.rows,
          rowCount: result.affectedRows ?? result.rows.length,
          fields: result.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const tx = drizzle({ query: client.query.bind(client), release: () => {} } as never, { schema })
    return callback(tx as unknown as TenantDb)
  })
}

/** The rows every suite of the station needs: two companies and their staff. */
export interface StaffFixtureIds {
  tenantA: string
  tenantB: string
  ownerA: string
  ownerB: string
  staffA: string
  /** A second member of the staff of the first company, when a suite needs one. */
  staffB?: string
  accountOwnerA: string
}

/**
 * Seeds two companies, their owners and the members of the staff.
 *
 * The owner of a company is the only person of the fixture that carries an
 * account, so the fresh read of the permission decides on the role of the
 * person and not on the account.
 */
export async function seedStaffFixture(
  pglite: PGliteType,
  ids: StaffFixtureIds,
): Promise<void> {
  await pglite.exec(
    "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES " +
      "('" + ids.tenantA + "', 'Salon A', 'salon-a-4130', 'a@salon4130.test', 'salon', 'KWD', 'Asia/Kuwait')," +
      "('" + ids.tenantB + "', 'Salon B', 'salon-b-4130', 'b@salon4130.test', 'salon', 'KWD', 'Asia/Kuwait')",
  )
  await pglite.exec(
    "INSERT INTO public.accounts (id, email, password_hash, full_name) VALUES " +
      "('" + ids.accountOwnerA + "', 'owner-a@salon4130.test', 'h', 'Owner A')",
  )
  await pglite.exec(
    "INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active) VALUES " +
      "('" + ids.ownerA + "', '" + ids.tenantA + "', '" + ids.accountOwnerA + "', 'owner-a@salon4130.test', 'h', 'Owner A', 'owner', 'company', true)," +
      "('" + ids.ownerB + "', '" + ids.tenantB + "', NULL, 'owner-b@salon4130.test', 'h', 'Owner B', 'owner', 'company', true)," +
      "('" + ids.staffA + "', '" + ids.tenantA + "', NULL, 'staff-a@salon4130.test', 'h', 'Staff A', 'technician', 'company', true)" +
      (ids.staffB
        ? "," +
          "('" +
          ids.staffB +
          "', '" +
          ids.tenantA +
          "', NULL, 'staff-b@salon4130.test', 'h', 'Staff B', 'technician', 'company', true)"
        : ''),
  )
}
