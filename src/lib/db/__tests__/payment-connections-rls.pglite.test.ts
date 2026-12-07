/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'

/**
 * The isolation of the payment connections of a company.
 *
 * The credentials of a company are the data of that company: the tenant
 * session reads and writes the rows of its own company only, and the rows are
 * never removed (a company disconnects by clearing its secrets).
 */

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const CONNECTION_A = '33333333-3333-4333-8333-333333333333'
const CONNECTION_B = '44444444-4444-4444-8444-444444444444'

let pglite: PGliteType

beforeAll(async () => {
  pglite = await createMigratedPglite()

  await pglite.query(
    `INSERT INTO "tenants" ("id", "name", "slug", "email") VALUES
       ($1, 'Company A', 'company-a', 'a@example.com'),
       ($2, 'Company B', 'company-b', 'b@example.com')`,
    [TENANT_A, TENANT_B],
  )

  await pglite.query(
    `INSERT INTO "payment_connections"
       ("id", "tenant_id", "provider", "mode", "base_currency") VALUES
       ($1, $2, 'myfatoorah', 'sandbox', 'KWD'),
       ($3, $4, 'myfatoorah', 'sandbox', 'KWD')`,
    [CONNECTION_A, TENANT_A, CONNECTION_B, TENANT_B],
  )
}, 180000)

afterAll(async () => {
  await pglite.close()
})

/** Runs the statements as the tenant role of a company, and rolls back. */
async function asTenant(tenantId: string, statement: string): Promise<{ rows: unknown[] }> {
  await pglite.query('BEGIN')
  try {
    await pglite.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId])
    await pglite.query('SET LOCAL ROLE app_user')
    const result = await pglite.query(statement)
    return { rows: result.rows }
  } finally {
    await pglite.query('ROLLBACK')
  }
}

describe('the payment connections of a company', () => {
  it('is under row level security, and the policy is forced', async () => {
    const res = await pglite.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relrowsecurity, relforcerowsecurity
       FROM pg_class WHERE relname = 'payment_connections'`,
    )
    expect(res.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
  })

  it('has a policy that names the company of the row', async () => {
    const res = await pglite.query<{ policyname: string; cmd: string }>(
      `SELECT policyname, cmd FROM pg_policies WHERE tablename = 'payment_connections'`,
    )
    expect(res.rows).toEqual([{ policyname: 'tenant_isolation_policy', cmd: 'ALL' }])
  })

  it('reads the rows of its own company only', async () => {
    const own = await asTenant(TENANT_A, 'SELECT id FROM payment_connections')
    expect(own.rows).toEqual([{ id: CONNECTION_A }])

    const other = await asTenant(TENANT_B, 'SELECT id FROM payment_connections')
    expect(other.rows).toEqual([{ id: CONNECTION_B }])
  })

  it('cannot change the row of another company', async () => {
    const result = await asTenant(
      TENANT_A,
      "UPDATE payment_connections SET label = 'stolen' WHERE id = '" + CONNECTION_B + "' RETURNING id",
    )
    expect(result.rows).toEqual([])

    const row = await pglite.query<{ label: string | null }>(
      'SELECT label FROM payment_connections WHERE id = $1',
      [CONNECTION_B],
    )
    expect(row.rows[0].label).toBeNull()
  })

  it('changes the row of its own company', async () => {
    const result = await asTenant(
      TENANT_A,
      "UPDATE payment_connections SET label = 'ours' WHERE id = '" + CONNECTION_A + "' RETURNING label",
    )
    expect(result.rows).toEqual([{ label: 'ours' }])
  })

  it('cannot remove a row: app_user holds no DELETE on the table', async () => {
    const privilege = await pglite.query<{ ok: boolean }>(
      `SELECT has_table_privilege('app_user', 'public."payment_connections"', 'DELETE') AS ok`,
    )
    expect(privilege.rows[0].ok).toBe(false)

    await expect(
      asTenant(
        TENANT_A,
        "DELETE FROM payment_connections WHERE id = '" + CONNECTION_A + "'",
      ),
    ).rejects.toThrow()

    const still = await pglite.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payment_connections WHERE id = $1',
      [CONNECTION_A],
    )
    expect(still.rows[0].count).toBe(1)
  })

  it('is read by the privileged path, which is not a tenant role', async () => {
    const rows = await pglite.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payment_connections',
    )
    expect(rows.rows[0].count).toBe(2)
  })

  it('cannot insert a row for another company', async () => {
    await expect(
      asTenant(
        TENANT_A,
        "INSERT INTO payment_connections (id, tenant_id, provider, mode, base_currency) VALUES ('88888888-8888-4888-8888-888888888888', '" +
          TENANT_B +
          "', 'myfatoorah', 'sandbox', 'KWD')",
      ),
    ).rejects.toThrow()

    const rows = await pglite.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payment_connections WHERE id = $1',
      ['88888888-8888-4888-8888-888888888888'],
    )
    expect(rows.rows[0].count).toBe(0)
  })

  it('cannot move a row to another company', async () => {
    await expect(
      asTenant(
        TENANT_A,
        "UPDATE payment_connections SET tenant_id = '" +
          TENANT_B +
          "' WHERE id = '" +
          CONNECTION_A +
          "'",
      ),
    ).rejects.toThrow()

    const row = await pglite.query<{ tenant_id: string }>(
      'SELECT tenant_id FROM payment_connections WHERE id = $1',
      [CONNECTION_A],
    )
    expect(row.rows[0].tenant_id).toBe(TENANT_A)
  })

})
