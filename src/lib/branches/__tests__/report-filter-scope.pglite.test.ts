/** @jest-environment node */

/**
 * Station 1.9b.i (B4, section 4.8):
 * `resolveBranchFilter(db, tenantId, raw, scope)` across all four outcomes:
 * - absent / empty / 'all' -> `branchIds: null` for company, `branchIds: [...scope.branchIds]` for scoped (empty array for empty scope).
 * - in-scope branch id -> `branchIds: [id]`.
 * - out-of-scope branch id -> `{ ok: false, status: 403, reason: 'BRANCH_OUT_OF_SCOPE' }`.
 * - unknown or foreign-tenant branch id -> `{ ok: false, status: 404, error: 'Branch not found' }`.
 * - malformed branch id -> `{ ok: false, status: 400, error: 'Invalid branchId format' }`.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

import { COMPANY_SCOPE, emptyScope, type BranchScope } from '@/lib/branches/scope'
import { resolveBranchFilter } from '@/lib/branches/report-filter'
import { withoutTenant, withTenant, __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-111111111112'
const ACT_A = '22222222-2222-4222-8222-222222222221'
const ACT_B = '22222222-2222-4222-8222-222222222222'
const BRANCH_A1 = '33333333-3333-4333-8333-333333333331'
const BRANCH_A2_INACTIVE = '33333333-3333-4333-8333-333333333332'
const BRANCH_B_FOREIGN = '33333333-3333-4333-8333-333333333333'
const UNKNOWN_BRANCH = '99999999-9999-4999-8999-999999999999'

describe('Station 1.9b.i (B4): resolveBranchFilter scope enforcement (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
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
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Filter Co A', slug: 'filter-a', email: 'a@filter.test' },
        { id: TENANT_B, name: 'Filter Co B', slug: 'filter-b', email: 'b@filter.test' },
      ])
      await tx.insert(schema.activities).values([
        { id: ACT_A, tenantId: TENANT_A, name: 'Act A', businessType: 'retail', isDefault: true, isActive: true },
        { id: ACT_B, tenantId: TENANT_B, name: 'Act B', businessType: 'retail', isDefault: true, isActive: true },
      ])
      await tx.insert(schema.branches).values([
        { id: BRANCH_A1, tenantId: TENANT_A, activityId: ACT_A, name: 'Branch A1', code: 'A1', isDefault: true, isActive: true },
        { id: BRANCH_A2_INACTIVE, tenantId: TENANT_A, activityId: ACT_A, name: 'Branch A2', code: 'A2', isDefault: false, isActive: false },
        { id: BRANCH_B_FOREIGN, tenantId: TENANT_B, activityId: ACT_B, name: 'Branch Foreign', code: 'B1', isDefault: true, isActive: true },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  async function resolve(raw: string | null | undefined, scope: BranchScope) {
    return withTenant(systemTenant(TENANT_A, 'test resolveBranchFilter'), (db) =>
      resolveBranchFilter(db, TENANT_A, raw, scope)
    )
  }

  it('absent, empty, or "all" resolves to null for company and scope.branchIds for scoped', async () => {
    for (const raw of [undefined, null, '', 'all']) {
      expect(await resolve(raw, COMPANY_SCOPE)).toEqual({
        ok: true,
        branchId: null,
        branchIds: null,
      })

      expect(await resolve(raw, { mode: 'scoped', branchIds: [BRANCH_A1] })).toEqual({
        ok: true,
        branchId: null,
        branchIds: [BRANCH_A1],
      })

      expect(await resolve(raw, emptyScope())).toEqual({
        ok: true,
        branchId: null,
        branchIds: [],
      })
    }
  })

  it('allows an in-scope branch (including inactive historical branch) and returns [branchId]', async () => {
    const scopeA: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A1, BRANCH_A2_INACTIVE] }
    expect(await resolve(BRANCH_A1, COMPANY_SCOPE)).toEqual({
      ok: true,
      branchId: BRANCH_A1,
      branchIds: [BRANCH_A1],
    })
    expect(await resolve(BRANCH_A1, scopeA)).toEqual({
      ok: true,
      branchId: BRANCH_A1,
      branchIds: [BRANCH_A1],
    })
    expect(await resolve(BRANCH_A2_INACTIVE, scopeA)).toEqual({
      ok: true,
      branchId: BRANCH_A2_INACTIVE,
      branchIds: [BRANCH_A2_INACTIVE],
    })
  })

  it('refuses an existing tenant branch outside the user scope with 403 BRANCH_OUT_OF_SCOPE', async () => {
    const scopeA1Only: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A1] }

    expect(await resolve(BRANCH_A2_INACTIVE, scopeA1Only)).toEqual({
      ok: false,
      branchId: null,
      branchIds: null,
      status: 403,
      error: 'This branch is outside your scope.',
      reason: 'BRANCH_OUT_OF_SCOPE',
    })

    expect(await resolve(BRANCH_A1, emptyScope())).toEqual({
      ok: false,
      branchId: null,
      branchIds: null,
      status: 403,
      error: 'This branch is outside your scope.',
      reason: 'BRANCH_OUT_OF_SCOPE',
    })
  })

  it('answers 404 for unknown or foreign-tenant branch, and 400 for malformed id, for both company and scoped', async () => {
    const scopeA1Only: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A1] }

    for (const scope of [COMPANY_SCOPE, scopeA1Only, emptyScope()]) {
      expect(await resolve(UNKNOWN_BRANCH, scope)).toEqual({
        ok: false,
        branchId: null,
        branchIds: null,
        status: 404,
        error: 'Branch not found',
      })
      expect(await resolve(BRANCH_B_FOREIGN, scope)).toEqual({
        ok: false,
        branchId: null,
        branchIds: null,
        status: 404,
        error: 'Branch not found',
      })
      expect(await resolve('not-a-uuid', scope)).toEqual({
        ok: false,
        branchId: null,
        branchIds: null,
        status: 400,
        error: 'Invalid branchId format',
      })
    }
  })
})
