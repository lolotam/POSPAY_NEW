/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { saleItemPerformers, saleItems } from '../schema'
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'

let pglite: PGliteType

jest.mock('../pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () => pgliteAsPool(pglite),
  closeSharedPool: jest.fn(),
}))

import { withTenant, withTenantTransaction } from '../tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

const TENANT_A = '11111111-1111-4111-8111-111111111152'
const TENANT_B = '22222222-2222-4222-8222-222222222252'

const ACT_A = 'aaaa1111-1111-4111-8111-111111111152'
const ACT_B = 'bbbb1111-1111-4111-8111-111111111152'
const BRANCH_A = 'aaaa2222-2222-4222-8222-222222222252'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222252'

const USER_A1 = 'aaaa3333-3333-4333-8333-111111111152'
const USER_A2 = 'aaaa4444-4444-4444-8444-111111111152'
const USER_B1 = 'bbbb3333-3333-4333-8333-222222222252'

const SALE_A = 'aaaa5555-5555-4555-8555-111111111152'
const SALE_B = 'bbbb5555-5555-4555-8555-222222222252'
const ITEM_A1 = 'aaaa6666-6666-4666-8666-111111111152'
const ITEM_A2 = 'aaaa7777-7777-4777-8777-111111111152'
const ITEM_A_ZERO = 'aaaa8888-8888-4888-8888-111111111152'
const ITEM_B1 = 'bbbb6666-6666-4666-8666-222222222252'
const ITEM_A_OWNER = 'aaaa9999-9999-4999-8999-111111111152'
const MISSING_LINE = 'aaaa0000-0000-4000-8000-000000000000'

function extractPgError(err: unknown): { code?: string; message: string } {
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } }
  return {
    code: e.code ?? e.cause?.code,
    message: e.cause?.message ?? e.message ?? String(err),
  }
}

describe('migration 0152_salon_sale_item_performers (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Salon Perf A', 'salon-perf-a', 'a152@example.com', 'salon'),
              ($2, 'Salon Perf B', 'salon-perf-b', 'b152@example.com', 'salon')`,
      [TENANT_A, TENANT_B],
    )

    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $3, 'salon', 'salon', true, true),
              ($2, $4, 'salon', 'salon', true, true)`,
      [ACT_A, ACT_B, TENANT_A, TENANT_B],
    )

    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $3, $5, 'Main A', 'MAIN', true, true),
              ($2, $4, $6, 'Main B', 'MAIN', true, true)`,
      [BRANCH_A, BRANCH_B, TENANT_A, TENANT_B, ACT_A, ACT_B],
    )

    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ($1, $4, 'u1a@example.com', 'hash', 'Stylist A1', 'owner', 'company', true),
              ($2, $4, 'u2a@example.com', 'hash', 'Stylist A2', 'cashier', 'company', true),
              ($3, $5, 'u1b@example.com', 'hash', 'Stylist B1', 'owner', 'company', true)`,
      [USER_A1, USER_A2, USER_B1, TENANT_A, TENANT_B],
    )

    await pglite.query(
      `INSERT INTO sales (id, tenant_id, branch_id, invoice_no, total, status)
       VALUES ($1, $3, $5, 'INV-A-1', 10.000, 'completed'),
              ($2, $4, $6, 'INV-B-1', 10.000, 'completed')`,
      [SALE_A, SALE_B, TENANT_A, TENANT_B, BRANCH_A, BRANCH_B],
    )

    await pglite.query(
      `INSERT INTO sale_items (id, tenant_id, sale_id, item_name, quantity, unit_price, total)
       VALUES ($1, $5, $7, 'Haircut A1', 1, 10.000, 10.000),
              ($2, $5, $7, 'Color A2', 1, 10.000, 10.000),
              ($3, $5, $7, 'Unassigned A0', 1, 5.000, 5.000),
              ($4, $6, $8, 'Haircut B1', 1, 10.000, 10.000),
              ($9, $5, $7, 'Owner Check A', 1, 10.000, 10.000)`,
      [ITEM_A1, ITEM_A2, ITEM_A_ZERO, ITEM_B1, TENANT_A, TENANT_B, SALE_A, SALE_B, ITEM_A_OWNER],
    )

    // Seed one valid 10000-bps row on Tenant B so Tenant A can verify it is invisible under RLS.
    await pglite.query(
      `INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)
       VALUES ($1, $2, $3, 10000)`,
      [TENANT_B, ITEM_B1, USER_B1],
    )
  }, 240_000)

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('enables and forces RLS and defines tenant_isolation_policy for app_user on sale_item_performers', async () => {
    const classRes = await pglite.query<{
      relrowsecurity: boolean
      relforcerowsecurity: boolean
    }>(
      `SELECT c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'sale_item_performers'`,
    )
    expect(classRes.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])

    const policyRes = await pglite.query<{
      policyname: string
      cmd: string
      roles: string[]
      qual: string
      with_check: string
    }>(
      `SELECT policyname, cmd, roles::text[] AS roles, qual, with_check
       FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'sale_item_performers'`,
    )
    expect(policyRes.rows).toHaveLength(1)
    expect(policyRes.rows[0].policyname).toBe('tenant_isolation_policy')
    expect(policyRes.rows[0].cmd).toBe('ALL')
    expect(policyRes.rows[0].roles).toEqual(['app_user'])
    expect(policyRes.rows[0].qual.replace(/\s+/g, ' ').trim()).toBe(
      "(tenant_id = (current_setting('app.tenant_id'::text, true))::uuid)",
    )
    expect(policyRes.rows[0].with_check.replace(/\s+/g, ' ').trim()).toBe(
      "(tenant_id = (current_setting('app.tenant_id'::text, true))::uuid)",
    )
  })

  it('marks pospay_sale_item_performers_share_check SECURITY INVOKER with pinned search_path and revokes EXECUTE from app_user and PUBLIC', async () => {
    const fnRes = await pglite.query<{
      prosecdef: boolean
      proconfig: string[] | null
      app_exec: boolean
      public_exec: boolean
    }>(
      `SELECT p.prosecdef,
              p.proconfig,
              has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec,
              EXISTS (
                SELECT 1
                FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
              ) AS public_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname = 'pospay_sale_item_performers_share_check'`,
    )
    expect(fnRes.rows).toHaveLength(1)
    // The function runs as the caller: a SECURITY DEFINER function owned by
    // the plain role of the migration would read the table under FORCE ROW
    // LEVEL SECURITY and would sum nothing.
    expect(fnRes.rows[0].prosecdef).toBe(false)
    expect(fnRes.rows[0].proconfig).toEqual(['search_path=public, pg_temp'])
    expect(fnRes.rows[0].app_exec).toBe(false)
    expect(fnRes.rows[0].public_exec).toBe(false)
  })

  it('isolates sale_item_performers as app_user: hides other-tenant rows and rejects cross-tenant inserts', async () => {
    const visibleToA = await withTenant(systemTenant(TENANT_A, 'test'), async (db) => {
      return db.select().from(saleItemPerformers)
    })
    expect(visibleToA).toEqual([])

    let caught: unknown
    try {
      await withTenant(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_B,
          saleItemId: ITEM_B1,
          userId: USER_B1,
          shareBps: 10000,
        })
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    const info = extractPgError(caught)
    expect(info.code).toBe('42501')
    expect(info.message).toMatch(/row-level security/i)
  })

  it('rejects 5000 alone at commit via deferred trigger, while 5000+5000 and zero rows succeed', async () => {
    // Zero rows on ITEM_A_ZERO is allowed.
    const zeroCheck = await pglite.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM sale_item_performers WHERE sale_item_id = $1`,
      [ITEM_A_ZERO],
    )
    expect(zeroCheck.rows[0].cnt).toBe(0)

    // 5000 alone is rejected at COMMIT (23514).
    let caught: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_A,
          saleItemId: ITEM_A1,
          userId: USER_A1,
          shareBps: 5000,
        })
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    expect(extractPgError(caught).code).toBe('23514')

    // 5000 + 5000 inside one transaction succeeds at COMMIT.
    await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
      await db.insert(saleItemPerformers).values({
        tenantId: TENANT_A,
        saleItemId: ITEM_A1,
        userId: USER_A1,
        shareBps: 5000,
      })
      await db.insert(saleItemPerformers).values({
        tenantId: TENANT_A,
        saleItemId: ITEM_A1,
        userId: USER_A2,
        shareBps: 5000,
      })
    })

    const saved = await withTenant(systemTenant(TENANT_A, 'test'), async (db) => {
      return db
        .select({ userId: saleItemPerformers.userId, shareBps: saleItemPerformers.shareBps })
        .from(saleItemPerformers)
        .where(eq(saleItemPerformers.saleItemId, ITEM_A1))
    })
    expect(saved).toHaveLength(2)
    expect(saved.reduce((s, r) => s + r.shareBps, 0)).toBe(10000)
  })

  it('rejects UPDATE that moves a share to another line leaving the old line at 5000', async () => {
    // ITEM_A1 currently has USER_A1=5000 and USER_A2=5000.
    // Moving USER_A2 to ITEM_A2 leaves ITEM_A1=5000 and ITEM_A2=5000 -> rejected on commit.
    let caught: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db
          .update(saleItemPerformers)
          .set({ saleItemId: ITEM_A2 })
          .where(eq(saleItemPerformers.userId, USER_A2))
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    expect(extractPgError(caught).code).toBe('23514')
  })

  it('rejects share_bps = 0, duplicate (tenant_id, sale_item_id, user_id), and cross-tenant user FK', async () => {
    // share_bps = 0 -> check constraint 23514
    let zeroErr: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_A,
          saleItemId: ITEM_A2,
          userId: USER_A1,
          shareBps: 0,
        })
      })
    } catch (err) {
      zeroErr = err
    }
    expect(zeroErr).toBeDefined()
    expect(extractPgError(zeroErr).code).toBe('23514')

    // Duplicate user on same sale_item -> unique violation 23505
    let dupErr: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_A,
          saleItemId: ITEM_A2,
          userId: USER_A1,
          shareBps: 5000,
        })
        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_A,
          saleItemId: ITEM_A2,
          userId: USER_A1,
          shareBps: 5000,
        })
      })
    } catch (err) {
      dupErr = err
    }
    expect(dupErr).toBeDefined()
    expect(extractPgError(dupErr).code).toBe('23505')

    // Cross-tenant user_id on Tenant A's sale_item -> composite FK violation 23503
    let fkErr: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_A,
          saleItemId: ITEM_A2,
          userId: USER_B1,
          shareBps: 10000,
        })
      })
    } catch (err) {
      fkErr = err
    }
    expect(fkErr).toBeDefined()
    expect(extractPgError(fkErr).code).toBe('23503')
  })

  it('allows CASCADE delete of sale_item even when it had multiple performer rows', async () => {
    // Ensure ITEM_A1 has 2 rows (5000 + 5000) before delete
    const before = await pglite.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM sale_item_performers WHERE sale_item_id = $1`,
      [ITEM_A1],
    )
    expect(before.rows[0].cnt).toBe(2)

    await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
      await db.delete(saleItems).where(eq(saleItems.id, ITEM_A1))
    })

    const after = await pglite.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM sale_item_performers WHERE sale_item_id = $1`,
      [ITEM_A1],
    )
    expect(after.rows[0].cnt).toBe(0)
  })

  it('refuses a wrong share sum when the function owner is a plain role without BYPASSRLS', async () => {
    // The owner of the function in production is a plain role, so the check
    // must not depend on it: the sum is read under the tenant of the line by
    // the role that fires the trigger.
    const roleExists = await pglite.query("SELECT 1 FROM pg_roles WHERE rolname = 'migrator_152'")
    if (roleExists.rows.length === 0) {
      await pglite.query('CREATE ROLE migrator_152 NOLOGIN NOSUPERUSER NOBYPASSRLS')
    }
    await pglite.query('GRANT CREATE ON SCHEMA public TO migrator_152')

    const ownerRes = await pglite.query<{ owner: string }>(
      "SELECT p.proowner::regrole::text AS owner FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'pospay_sale_item_performers_share_check'",
    )
    const originalOwner = ownerRes.rows[0].owner
    await pglite.query('ALTER FUNCTION public.pospay_sale_item_performers_share_check() OWNER TO migrator_152')

    const ownerRole = await pglite.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
      ['migrator_152'],
    )
    expect(ownerRole.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false })

    let caught: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db, client) => {
        // The trigger fires as the tenant role, not as the owner of the function.
        const sessionRes = await client.query(
          'SELECT current_user, r.rolsuper FROM pg_roles r WHERE r.rolname = current_user',
        )
        expect(sessionRes.rows[0].current_user).toBe('app_user')
        expect(sessionRes.rows[0].rolsuper).toBe(false)

        await db.insert(saleItemPerformers).values({
          tenantId: TENANT_A,
          saleItemId: ITEM_A_OWNER,
          userId: USER_A1,
          shareBps: 5000,
        })
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    expect(extractPgError(caught).code).toBe('23514')

    // The owner of the function goes back to the role of the database.
    await pglite.query(
      'ALTER FUNCTION public.pospay_sale_item_performers_share_check() OWNER TO "' + originalOwner + '"',
    )
  })

  it('refuses a return line that names a line of another tenant or a line that does not exist (23503)', async () => {
    // Station 4.3: the key of the original line is composite (the tenant is
    // on both sides), so a line of tenant A can never name the line of
    // tenant B.
    let crossTenant: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItems).values({
          tenantId: TENANT_A,
          saleId: SALE_A,
          itemName: 'Cross Tenant Return',
          quantity: '-1.000',
          unitPrice: '10.000',
          total: '-10.000',
          originalSaleItemId: ITEM_B1,
        })
      })
    } catch (err) {
      crossTenant = err
    }
    expect(crossTenant).toBeDefined()
    expect(extractPgError(crossTenant).code).toBe('23503')

    // A return line that names a line that is not there is refused too.
    let missing: unknown
    try {
      await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
        await db.insert(saleItems).values({
          tenantId: TENANT_A,
          saleId: SALE_A,
          itemName: 'Missing Original Return',
          quantity: '-1.000',
          unitPrice: '10.000',
          total: '-10.000',
          originalSaleItemId: MISSING_LINE,
        })
      })
    } catch (err) {
      missing = err
    }
    expect(missing).toBeDefined()
    expect(extractPgError(missing).code).toBe('23503')
  })

  it('allows the delete path of a company: every line of the company in ONE statement', async () => {
    // A return line of tenant A names a line of tenant A.
    await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
      await db.insert(saleItems).values({
        tenantId: TENANT_A,
        saleId: SALE_A,
        itemName: 'Return A',
        quantity: '-1.000',
        unitPrice: '10.000',
        total: '-10.000',
        originalSaleItemId: ITEM_A_OWNER,
      })
    })

    // The delete path of a company removes every line of the company in one
    // statement: the key is checked at the end of that statement, and no line
    // is left that names a deleted line.
    await withTenantTransaction(systemTenant(TENANT_A, 'test'), async (db) => {
      await db.delete(saleItems).where(eq(saleItems.tenantId, TENANT_A))
    })

    const left = await pglite.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM sale_items WHERE tenant_id = $1`,
      [TENANT_A],
    )
    expect(left.rows[0].cnt).toBe(0)

    // The lines of the other company are untouched.
    const other = await pglite.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM sale_items WHERE tenant_id = $1`,
      [TENANT_B],
    )
    expect(other.rows[0].cnt).toBe(1)
  })
})
