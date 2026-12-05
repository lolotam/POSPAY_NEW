/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'

// WSR-004. Tenant queries must run on their own login (pospay_tenant), not on the
// privileged login with SET LOCAL ROLE, so an injected RESET ROLE has nowhere to go.
//
// PGlite has one session and cannot switch back once the session user changes, so the
// fake privileged pool is only used for seeding, and the tenant pool moves the session to
// pospay_tenant for good. A real deployment uses two separate logins; this models that only
// as far as "the tenant session cannot become the owner or bypass RLS".
// Out of scope here (reported as residue): an injected set_config('app.tenant_id', ...) can
// still select another tenant inside RLS.

let pglite: PGliteType
let tenantSessionStarted = false

jest.mock('../pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () =>
    pgliteAsPool(pglite, async () => {
      if (!tenantSessionStarted) {
        await pglite.exec('SET SESSION AUTHORIZATION pospay_tenant')
        tenantSessionStarted = true
      }
    }),
  closeSharedPool: jest.fn(),
}))

import { withTenant } from '../tenant-context'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'

describe('tenant queries run on the unprivileged tenant login (WSR-004)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ($1, 'Alpha', 'alpha', 'a@example.com'), ($2, 'Beta', 'beta', 'b@example.com')`,
      [TENANT_A, TENANT_B]
    )
    await pglite.query(
      `INSERT INTO categories (tenant_id, name) VALUES ($1, 'Alpha Brakes'), ($2, 'Beta Tires')`,
      [TENANT_A, TENANT_B]
    )
    process.env.DATABASE_APP_ROLE = 'app_user'
  }, 120000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await pglite.close()
  })

  it('runs the tenant transaction as pospay_tenant', async () => {
    const sessionUser = await withTenant(TENANT_A, async (db) => {
      const res = await db.execute<{ name: string }>(sql`SELECT session_user AS name`)
      return res.rows[0].name
    })

    expect(sessionUser).toBe('pospay_tenant')
  })

  it("cannot read another tenant's rows after an injected RESET ROLE", async () => {
    const names = await withTenant(TENANT_A, async (db) => {
      await db.execute(sql`RESET ROLE`)
      const res = await db.execute<{ name: string }>(sql`SELECT name FROM categories ORDER BY name`)
      return res.rows.map((r) => r.name)
    })

    expect(names).toEqual(['Alpha Brakes'])
  })

  it('cannot switch to the table owner with SET ROLE', async () => {
    await expect(
      withTenant(TENANT_A, async (db) => {
        await db.execute(sql`SET ROLE postgres`)
      })
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied to set role/) } })
  })
})
