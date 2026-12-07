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
// The owner-session case runs first and keeps the session on postgres; later cases switch.
let useTenantLogin = true

jest.mock('../pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () =>
    pgliteAsPool(pglite, async () => {
      if (useTenantLogin && !tenantSessionStarted) {
        await pglite.exec('SET SESSION AUTHORIZATION pospay_tenant')
        tenantSessionStarted = true
      }
    }),
  closeSharedPool: jest.fn(),
}))

import { __resetAppRoleCheckForTests, withTenant } from '../tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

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

  describe('production login check', () => {
    const originalNodeEnv = process.env.NODE_ENV
    const setNodeEnv = (value: string | undefined) => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = value
    }

    beforeEach(() => {
      __resetAppRoleCheckForTests()
      setNodeEnv('production')
    })

    afterEach(() => {
      setNodeEnv(originalNodeEnv)
      __resetAppRoleCheckForTests()
    })

    it('refuses the owner login before the callback runs', async () => {
      useTenantLogin = false
      const callback = jest.fn()

      await expect(withTenant(systemTenant(TENANT_A, 'the test fixture'), callback)).rejects.toThrow(/DATABASE_URL login can become/)
      expect(callback).not.toHaveBeenCalled()
      useTenantLogin = true
    })

    it('accepts the pospay_tenant login', async () => {
      await expect(withTenant(systemTenant(TENANT_A, 'the test fixture'), async () => 'ran')).resolves.toBe('ran')
    })
  })

  it('runs the tenant transaction as pospay_tenant', async () => {
    const sessionUser = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const res = await db.execute<{ name: string }>(sql`SELECT session_user AS name`)
      return res.rows[0].name
    })

    expect(sessionUser).toBe('pospay_tenant')
  })

  it("cannot read another tenant's rows after an injected RESET ROLE", async () => {
    const names = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      await db.execute(sql`RESET ROLE`)
      const res = await db.execute<{ name: string }>(sql`SELECT name FROM categories WHERE name LIKE '% Brakes' OR name LIKE '% Tires' ORDER BY name`)
      return res.rows.map((r) => r.name)
    })

    expect(names).toEqual(['Alpha Brakes'])
  })

  it('still fires the owner-run storage triggers after the app_user revokes', async () => {
    const storageBytes = () =>
      withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        const res = await db.execute<{ bytes: string }>(sql`SELECT storage_bytes AS bytes FROM tenant_usage WHERE tenant_id = ${TENANT_A}`)
        return Number(res.rows[0].bytes)
      })
    const before = await storageBytes()

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      await db.execute(sql`INSERT INTO categories (tenant_id, name) VALUES (${TENANT_A}, 'Alpha Wipers')`)
    })

    const names = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const res = await db.execute<{ name: string }>(sql`SELECT name FROM categories WHERE name = 'Alpha Wipers'`)
      return res.rows.map((r) => r.name)
    })
    expect(names).toEqual(['Alpha Wipers'])
    expect(await storageBytes()).toBeGreaterThan(before)
  })

  it('cannot switch to the table owner with SET ROLE', async () => {
    await expect(
      withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.execute(sql`SET ROLE postgres`)
      })
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied to set role/) } })
  })
})
