/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { activities, branches } from '../schema'
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'

let pglite: PGliteType

jest.mock('../pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () => pgliteAsPool(pglite),
  closeSharedPool: jest.fn(),
}))

import { withTenant } from '../tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'

const ACT_A_SEEDED = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_B_SEEDED = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_A_SEEDED = 'aaaa2222-2222-4222-8222-222222222222'
const BRANCH_B_SEEDED = 'bbbb2222-2222-4222-8222-222222222222'

function extractPgError(err: unknown): { code?: string; message: string } {
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } }
  return {
    code: e.code ?? e.cause?.code,
    message: e.cause?.message ?? e.message ?? '',
  }
}

describe('activities and branches grants, RLS, and catalog policies (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'RLS Tenant A', 'rls-br-a', 'a@example.com', 'retail'),
              ($2, 'RLS Tenant B', 'rls-br-b', 'b@example.com', 'restaurant')`,
      [TENANT_A, TENANT_B]
    )

    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $3, 'retail', 'retail', true, true),
              ($2, $4, 'restaurant', 'restaurant', true, true)`,
      [ACT_A_SEEDED, ACT_B_SEEDED, TENANT_A, TENANT_B]
    )

    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $3, $5, 'Main A', 'MAIN', true, true),
              ($2, $4, $6, 'Main B', 'MAIN', true, true)`,
      [BRANCH_A_SEEDED, BRANCH_B_SEEDED, TENANT_A, TENANT_B, ACT_A_SEEDED, ACT_B_SEEDED]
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

  test.each([
    { role: 'app_user', table: 'activities' },
    { role: 'app_user', table: 'branches' },
    { role: 'pospay_tenant', table: 'activities' },
    { role: 'pospay_tenant', table: 'branches' },
  ])('$role has SELECT/INSERT/UPDATE and lacks DELETE/TRUNCATE on $table', async ({ role, table }) => {
    const res = await pglite.query<{ priv: string; granted: boolean }>(
      `SELECT p.priv, has_table_privilege($1, $2, p.priv) AS granted
       FROM (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS p(priv)`,
      [role, `public.${table}`]
    )

    const actual = Object.fromEntries(res.rows.map((r) => [r.priv, r.granted]))
    expect(actual).toEqual({
      SELECT: true,
      INSERT: true,
      UPDATE: true,
      DELETE: false,
      TRUNCATE: false,
    })
  })

  it('enables and forces RLS and declares tenant_isolation_policy for app_user on both tables in pg_catalog', async () => {
    const classRes = await pglite.query<{
      relname: string
      relrowsecurity: boolean
      relforcerowsecurity: boolean
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname IN ('activities', 'branches')
       ORDER BY c.relname`
    )

    expect(classRes.rows).toEqual([
      { relname: 'activities', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'branches', relrowsecurity: true, relforcerowsecurity: true },
    ])

    const policyRes = await pglite.query<{
      tablename: string
      policyname: string
      cmd: string
      roles: string[]
      qual: string
      with_check: string
    }>(
      `SELECT tablename, policyname, cmd, roles::text[] AS roles, qual, with_check
       FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename IN ('activities', 'branches')
       ORDER BY tablename, policyname`
    )

    expect(policyRes.rows).toHaveLength(2)
    for (const row of policyRes.rows) {
      expect(row.policyname).toBe('tenant_isolation_policy')
      expect(row.cmd).toBe('ALL')
      expect(row.roles).toEqual(['app_user'])
      expect(row.qual.replace(/\s+/g, ' ').trim()).toBe(
        "(tenant_id = (current_setting('app.tenant_id'::text, true))::uuid)"
      )
      expect(row.with_check.replace(/\s+/g, ' ').trim()).toBe(
        "(tenant_id = (current_setting('app.tenant_id'::text, true))::uuid)"
      )
    }
  })

  it('allows app_user with app.tenant_id = A to select, insert, and update only tenant A activities', async () => {
    const visibleBefore = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const seeded = await db
        .select({ id: activities.id, tenantId: activities.tenantId, name: activities.name })
        .from(activities)

      const inserted = await db
        .insert(activities)
        .values({
          tenantId: TENANT_A,
          name: 'Cafe Corner',
          businessType: 'restaurant',
          isDefault: false,
          isActive: true,
        })
        .returning({ id: activities.id, name: activities.name })

      const updated = await db
        .update(activities)
        .set({ name: 'Cafe & Bakery' })
        .where(eq(activities.id, inserted[0].id))
        .returning({ id: activities.id, name: activities.name })

      expect(updated).toEqual([{ id: inserted[0].id, name: 'Cafe & Bakery' }])

      // Tenant B row is untouched even when targeted directly by primary key without tenantId predicate.
      const foreignUpdated = await db
        .update(activities)
        .set({ name: 'Hijacked' })
        .where(eq(activities.id, ACT_B_SEEDED))
        .returning({ id: activities.id })

      expect(foreignUpdated).toEqual([])
      return seeded
    })

    expect(visibleBefore).toEqual([{ id: ACT_A_SEEDED, tenantId: TENANT_A, name: 'retail' }])
  })

  it('allows app_user with app.tenant_id = A to select, insert, and update only tenant A branches', async () => {
    const visibleBefore = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const seeded = await db
        .select({ id: branches.id, tenantId: branches.tenantId, code: branches.code })
        .from(branches)

      const inserted = await db
        .insert(branches)
        .values({
          tenantId: TENANT_A,
          activityId: ACT_A_SEEDED,
          name: 'Salmiya Branch',
          code: 'SLM',
          isDefault: false,
          isActive: true,
        })
        .returning({ id: branches.id, code: branches.code })

      const updated = await db
        .update(branches)
        .set({ name: 'Salmiya Flagship' })
        .where(eq(branches.id, inserted[0].id))
        .returning({ id: branches.id, name: branches.name })

      expect(updated).toEqual([{ id: inserted[0].id, name: 'Salmiya Flagship' }])

      // Tenant B row is invisible and cannot be updated by primary key.
      const foreignUpdated = await db
        .update(branches)
        .set({ name: 'Hijacked' })
        .where(eq(branches.id, BRANCH_B_SEEDED))
        .returning({ id: branches.id })

      expect(foreignUpdated).toEqual([])
      return seeded
    })

    expect(visibleBefore).toEqual([{ id: BRANCH_A_SEEDED, tenantId: TENANT_A, code: 'MAIN' }])
  })

  test.each([
    {
      table: 'activities',
      insertAsTenantAForTenantB: async () => {
        await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
          await db.insert(activities).values({
            tenantId: TENANT_B,
            name: 'Cross-Tenant Activity',
            businessType: 'retail',
          })
        })
      },
    },
    {
      table: 'branches',
      insertAsTenantAForTenantB: async () => {
        await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
          await db.insert(branches).values({
            tenantId: TENANT_B,
            activityId: ACT_B_SEEDED,
            name: 'Cross-Tenant Branch',
            code: 'XBR',
          })
        })
      },
    },
  ])('rejects cross-tenant INSERT into $table via RLS WITH CHECK', async ({ insertAsTenantAForTenantB }) => {
    let err: unknown
    try {
      await insertAsTenantAForTenantB()
    } catch (e) {
      err = e
    }

    const pgErr = extractPgError(err)
    expect(pgErr.code).toBe('42501')
    expect(pgErr.message).toMatch(/row-level security/i)
  })

  test.each([
    {
      table: 'activities',
      deleteRow: async () => {
        await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
          await db.delete(activities).where(eq(activities.id, ACT_A_SEEDED))
        })
      },
    },
    {
      table: 'branches',
      deleteRow: async () => {
        await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
          await db.delete(branches).where(eq(branches.id, BRANCH_A_SEEDED))
        })
      },
    },
  ])('denies DELETE on $table for app_user', async ({ deleteRow }) => {
    let err: unknown
    try {
      await deleteRow()
    } catch (e) {
      err = e
    }

    const pgErr = extractPgError(err)
    expect(pgErr.code).toBe('42501')
    expect(pgErr.message).toMatch(/permission denied/i)
  })
})
