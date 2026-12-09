/** @jest-environment node */

/**
 * Station 1.9a — Branch scope loader fail-closed & expansion tests (PGlite):
 * 3. Inactive user, unknown user, scoped user without grants -> empty scope;
 *    owner -> company even when access_mode = 'scoped';
 *    activity grant expands to all branches of that activity (including inactive).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

import { withoutTenant, withTenant, __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE, emptyScope, getRequestScope, loadBranchScope } from '@/lib/branches/scope'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-111111111112'

const USER_OWNER_SCOPED = '22222222-2222-4222-8222-222222222221'
const USER_INACTIVE = '22222222-2222-4222-8222-222222222222'
const USER_INACTIVE_OWNER = '22222222-2222-4222-8222-222222222223'
const USER_SCOPED_EMPTY = '22222222-2222-4222-8222-222222222224'
const USER_SCOPED_ACTIVITY = '22222222-2222-4222-8222-222222222225'
const USER_COMPANY_WITH_GRANTS = '22222222-2222-4222-8222-222222222226'
const USER_OTHER_TENANT = '22222222-2222-4222-8222-222222222227'
const USER_UNKNOWN = '22222222-2222-4222-8222-222222222299'

const ACT_1 = '33333333-3333-4333-8333-333333333331'
const ACT_2 = '33333333-3333-4333-8333-333333333332'

const BRANCH_1A = '44444444-4444-4444-8444-444444444441'
const BRANCH_1B_INACTIVE = '44444444-4444-4444-8444-444444444442'
const BRANCH_2A = '44444444-4444-4444-8444-444444444443'
const BRANCH_2B = '44444444-4444-4444-8444-444444444444'

const SALE_1A = '99999999-9999-4999-8999-999999999991'
const SALE_2A = '99999999-9999-4999-8999-999999999992'

function sessionFor(userId: string, tenantId = TENANT_A) {
  return {
    user: {
      id: userId,
      tenantId,
      accountId: null,
    },
  }
}

describe('Station 1.9a: loadBranchScope fail-closed and activity expansion (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Loader Tenant A', slug: 'loader-a', email: 'a@example.com' },
        { id: TENANT_B, name: 'Loader Tenant B', slug: 'loader-b', email: 'b@example.com' },
      ])

      await tx.insert(schema.activities).values([
        { id: ACT_1, tenantId: TENANT_A, name: 'Retail', businessType: 'retail', isDefault: true, isActive: true },
        { id: ACT_2, tenantId: TENANT_A, name: 'Garage', businessType: 'auto_service', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.branches).values([
        { id: BRANCH_1A, tenantId: TENANT_A, activityId: ACT_1, name: 'Retail Main', code: 'R1', isDefault: true, isActive: true },
        { id: BRANCH_1B_INACTIVE, tenantId: TENANT_A, activityId: ACT_1, name: 'Retail Closed', code: 'R2', isDefault: false, isActive: false },
        { id: BRANCH_2A, tenantId: TENANT_A, activityId: ACT_2, name: 'Garage A', code: 'G1', isDefault: false, isActive: true },
        { id: BRANCH_2B, tenantId: TENANT_A, activityId: ACT_2, name: 'Garage B', code: 'G2', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.users).values([
        {
          id: USER_OWNER_SCOPED,
          tenantId: TENANT_A,
          email: 'owner@example.com',
          passwordHash: 'hash',
          fullName: 'Owner Scoped Row',
          role: 'owner',
          isActive: true,
          accessMode: 'scoped',
        },
        {
          id: USER_INACTIVE,
          tenantId: TENANT_A,
          email: 'inactive@example.com',
          passwordHash: 'hash',
          fullName: 'Inactive Staff',
          role: 'manager',
          isActive: false,
          accessMode: 'company',
        },
        {
          id: USER_INACTIVE_OWNER,
          tenantId: TENANT_A,
          email: 'inactive-owner@example.com',
          passwordHash: 'hash',
          fullName: 'Inactive Owner',
          role: 'owner',
          isActive: false,
          accessMode: 'company',
        },
        {
          id: USER_SCOPED_EMPTY,
          tenantId: TENANT_A,
          email: 'scoped-empty@example.com',
          passwordHash: 'hash',
          fullName: 'Scoped Without Grants',
          role: 'cashier',
          isActive: true,
          accessMode: 'scoped',
        },
        {
          id: USER_SCOPED_ACTIVITY,
          tenantId: TENANT_A,
          email: 'scoped-act@example.com',
          passwordHash: 'hash',
          fullName: 'Scoped Activity',
          role: 'manager',
          isActive: true,
          accessMode: 'scoped',
        },
        {
          id: USER_COMPANY_WITH_GRANTS,
          tenantId: TENANT_A,
          email: 'company-grants@example.com',
          passwordHash: 'hash',
          fullName: 'Company With Leftover Grants',
          role: 'manager',
          isActive: true,
          accessMode: 'company',
        },
        {
          id: USER_OTHER_TENANT,
          tenantId: TENANT_B,
          email: 'other@example.com',
          passwordHash: 'hash',
          fullName: 'Other Tenant User',
          role: 'owner',
          isActive: true,
          accessMode: 'company',
        },
      ])

      await tx.insert(schema.userScopes).values([
        // Owner with a partial grant row in DB — must still resolve to company
        { tenantId: TENANT_A, userId: USER_OWNER_SCOPED, activityId: null, branchId: BRANCH_1A },
        // Inactive user with a branch grant — must still resolve to emptyScope
        { tenantId: TENANT_A, userId: USER_INACTIVE, activityId: null, branchId: BRANCH_1A },
        // Scoped activity user: granted ACT_1 (2 branches, one inactive) + direct BRANCH_2A
        // plus duplicate direct BRANCH_1A to verify deduplication
        { tenantId: TENANT_A, userId: USER_SCOPED_ACTIVITY, activityId: ACT_1, branchId: null },
        { tenantId: TENANT_A, userId: USER_SCOPED_ACTIVITY, activityId: null, branchId: BRANCH_1A },
        { tenantId: TENANT_A, userId: USER_SCOPED_ACTIVITY, activityId: null, branchId: BRANCH_2A },
        // Company user with leftover grant — company mode ignores grant rows
        { tenantId: TENANT_A, userId: USER_COMPANY_WITH_GRANTS, activityId: null, branchId: BRANCH_1A },
      ])

      await tx.insert(schema.sales).values([
        { id: SALE_1A, tenantId: TENANT_A, invoiceNo: 'INV-1A', branchId: BRANCH_1A, subtotal: '10.000', total: '10.000' },
        { id: SALE_2A, tenantId: TENANT_A, invoiceNo: 'INV-2A', branchId: BRANCH_2A, subtotal: '20.000', total: '20.000' },
      ])
    })
  }, 240_000)

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('returns emptyScope for an inactive user (even company/owner or with grants) and fails closed in withTenant', async () => {
    await withoutTenant(async (tx) => {
      expect(await loadBranchScope(tx, TENANT_A, USER_INACTIVE)).toEqual(emptyScope())
      expect(await loadBranchScope(tx, TENANT_A, USER_INACTIVE_OWNER)).toEqual(emptyScope())
    })

    const session = sessionFor(USER_INACTIVE)
    const rows = await withTenant(session, async (db) => {
      const setting = await db.execute(sql`SELECT current_setting('app.branch_ids', true) AS v`)
      expect((setting.rows[0] as { v: string }).v).toBe('')
      return db.select({ id: schema.sales.id }).from(schema.sales)
    })
    expect(rows).toEqual([])
    expect(getRequestScope(session)).toEqual(emptyScope())
  })

  it('returns emptyScope for an unknown user or a user belonging to another tenant', async () => {
    await withoutTenant(async (tx) => {
      expect(await loadBranchScope(tx, TENANT_A, USER_UNKNOWN)).toEqual(emptyScope())
      expect(await loadBranchScope(tx, TENANT_A, USER_OTHER_TENANT)).toEqual(emptyScope())
    })

    const session = sessionFor(USER_UNKNOWN)
    const rows = await withTenant(session, async (db) => {
      const setting = await db.execute(sql`SELECT current_setting('app.branch_ids', true) AS v`)
      expect((setting.rows[0] as { v: string }).v).toBe('')
      return db.select({ id: schema.sales.id }).from(schema.sales)
    })
    expect(rows).toEqual([])
    expect(getRequestScope(session)).toEqual(emptyScope())
  })

  it('returns emptyScope for a scoped user without grants and sets app.branch_ids to empty string', async () => {
    await withoutTenant(async (tx) => {
      expect(await loadBranchScope(tx, TENANT_A, USER_SCOPED_EMPTY)).toEqual(emptyScope())
    })

    const session = sessionFor(USER_SCOPED_EMPTY)
    const rows = await withTenant(session, async (db) => {
      const setting = await db.execute(sql`SELECT current_setting('app.branch_ids', true) AS v`)
      expect((setting.rows[0] as { v: string }).v).toBe('')
      return db.select({ id: schema.sales.id }).from(schema.sales)
    })
    expect(rows).toEqual([])
    expect(getRequestScope(session)).toEqual(emptyScope())
  })

  it('returns COMPANY_SCOPE for an owner even when users.access_mode is scoped (K12)', async () => {
    await withoutTenant(async (tx) => {
      expect(await loadBranchScope(tx, TENANT_A, USER_OWNER_SCOPED)).toEqual(COMPANY_SCOPE)
    })

    const session = sessionFor(USER_OWNER_SCOPED)
    const rows = await withTenant(session, async (db) => {
      const setting = await db.execute(sql`SELECT current_setting('app.branch_ids', true) AS v`)
      expect((setting.rows[0] as { v: string }).v).toBe('*')
      return db.select({ id: schema.sales.id }).from(schema.sales)
    })
    expect(rows.map((r) => r.id).sort()).toEqual([SALE_1A, SALE_2A].sort())
    expect(getRequestScope(session)).toEqual(COMPANY_SCOPE)
  })

  it('returns COMPANY_SCOPE for a company user regardless of leftover user_scopes grants', async () => {
    await withoutTenant(async (tx) => {
      expect(await loadBranchScope(tx, TENANT_A, USER_COMPANY_WITH_GRANTS)).toEqual(COMPANY_SCOPE)
    })
  })

  it('expands an activity grant to all branches of that activity (active and inactive) and deduplicates union with branch grants', async () => {
    let loaded!: Awaited<ReturnType<typeof loadBranchScope>>
    await withoutTenant(async (tx) => {
      loaded = await loadBranchScope(tx, TENANT_A, USER_SCOPED_ACTIVITY)
    })

    expect(loaded.mode).toBe('scoped')
    if (loaded.mode === 'scoped') {
      expect(loaded.branchIds.slice().sort()).toEqual([BRANCH_1A, BRANCH_1B_INACTIVE, BRANCH_2A].sort())
      expect(loaded.branchIds).not.toContain(BRANCH_2B)
    }

    const session = sessionFor(USER_SCOPED_ACTIVITY)
    const rows = await withTenant(session, async (db) => {
      return db.select({ id: schema.sales.id }).from(schema.sales)
    })
    expect(rows.map((r) => r.id).sort()).toEqual([SALE_1A, SALE_2A].sort())
  })
})
