/** @jest-environment node */

/**
 * Station 1.9c, part C (R-C1): `GET /api/my/scope`.
 *
 * The client learns its own scope here and nowhere else. The route answers for
 * the CALLER ONLY, needs no permission beyond the session, and returns nothing
 * but the mode and the branch ids the caller already acts in: no user id, no
 * name, no grant row.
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

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
  auth: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/auth/roles', () => {
  const actual = jest.requireActual('@/lib/auth/roles')
  return {
    ...actual,
    requirePermission: jest.fn(() => null),
    hasPermission: jest.fn(() => false),
  }
})

import { authWithCompany } from '@/lib/auth'
import { requirePermission, hasPermission } from '@/lib/auth/roles'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getMyScope } from '@/app/api/my/scope/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockRequirePermission = requirePermission as jest.Mock
const mockHasPermission = hasPermission as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111a1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222a1'
const COMPANY_ID = '22222222-2222-4222-8222-2222222222a2'
const BRANCH_USER_ID = '22222222-2222-4222-8222-2222222222a3'
const ACTIVITY_USER_ID = '22222222-2222-4222-8222-2222222222a4'
const EMPTY_USER_ID = '22222222-2222-4222-8222-2222222222a5'
const INACTIVE_USER_ID = '22222222-2222-4222-8222-2222222222a6'
const ACT_MAIN_ID = '33333333-3333-4333-8333-3333333333a1'
const ACT_OTHER_ID = '33333333-3333-4333-8333-3333333333a2'
const BRANCH_A = '44444444-4444-4444-8444-4444444444a1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444a2'
const BRANCH_C = '44444444-4444-4444-8444-4444444444a3'

/** A fresh session object for every call: the scope is memoised on it. */
function actAs(userId: string | null, role = 'manager') {
  mockAuthWithCompany.mockImplementation(async () =>
    userId
      ? {
          user: {
            id: userId,
            accountId: null,
            email: `${userId}@my-scope.test`,
            name: `Person ${userId}`,
            role,
            tenantId: TENANT_ID,
            tenantSlug: 'my-scope',
            tenantName: 'My Scope Co',
            businessType: 'retail',
            isSuperAdmin: false,
            isOwner: role === 'owner',
          },
        }
      : null
  )
}

describe('Station 1.9c part C: GET /api/my/scope answers the scope of the caller (PGlite)', () => {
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
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'My Scope Co',
        slug: 'my-scope',
        email: 'owner@my-scope.test',
        businessType: 'retail',
      })
      await tx.insert(schema.activities).values([
        { id: ACT_MAIN_ID, tenantId: TENANT_ID, name: 'Main', businessType: 'retail', isDefault: true, isActive: true },
        { id: ACT_OTHER_ID, tenantId: TENANT_ID, name: 'Other', businessType: 'retail', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_MAIN_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_MAIN_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
        { id: BRANCH_C, tenantId: TENANT_ID, activityId: ACT_OTHER_ID, name: 'Branch C', code: 'BR-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@my-scope.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: COMPANY_ID, tenantId: TENANT_ID, email: 'company@my-scope.test', passwordHash: 'h', fullName: 'Company Person', role: 'manager', accessMode: 'company', isActive: true },
        { id: BRANCH_USER_ID, tenantId: TENANT_ID, email: 'branch@my-scope.test', passwordHash: 'h', fullName: 'Branch Person', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: ACTIVITY_USER_ID, tenantId: TENANT_ID, email: 'activity@my-scope.test', passwordHash: 'h', fullName: 'Activity Person', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: EMPTY_USER_ID, tenantId: TENANT_ID, email: 'empty@my-scope.test', passwordHash: 'h', fullName: 'Empty Person', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: INACTIVE_USER_ID, tenantId: TENANT_ID, email: 'inactive@my-scope.test', passwordHash: 'h', fullName: 'Inactive Person', role: 'manager', accessMode: 'scoped', isActive: false },
      ])
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: BRANCH_USER_ID, branchId: BRANCH_A, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: ACTIVITY_USER_ID, activityId: ACT_MAIN_ID, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: INACTIVE_USER_ID, branchId: BRANCH_A, createdBy: OWNER_ID },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
  })

  it('answers the company mode for the owner and for a company person', async () => {
    actAs(OWNER_ID, 'owner')
    const owner = await getMyScope()
    expect(owner.status).toBe(200)
    expect(await owner.json()).toEqual({ mode: 'company' })

    actAs(COMPANY_ID)
    const company = await getMyScope()
    expect(company.status).toBe(200)
    expect(await company.json()).toEqual({ mode: 'company' })
  })

  it('answers the branch of a branch grant', async () => {
    actAs(BRANCH_USER_ID)
    const response = await getMyScope()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ mode: 'scoped', branchIds: [BRANCH_A] })
  })

  it('answers every branch of an activity grant, and no branch of another activity', async () => {
    actAs(ACTIVITY_USER_ID)
    const response = await getMyScope()
    expect(response.status).toBe(200)
    const body = (await response.json()) as { mode: string; branchIds: string[] }
    expect(body.mode).toBe('scoped')
    expect([...body.branchIds].sort()).toEqual([BRANCH_A, BRANCH_B].sort())
    expect(body.branchIds).not.toContain(BRANCH_C)
  })

  it('answers an empty scope for a scoped person without a grant', async () => {
    actAs(EMPTY_USER_ID)
    const response = await getMyScope()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ mode: 'scoped', branchIds: [] })
  })

  it('answers an empty scope for an inactive person, whatever the grants say', async () => {
    actAs(INACTIVE_USER_ID)
    const response = await getMyScope()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ mode: 'scoped', branchIds: [] })
  })

  it('answers 401 without a session', async () => {
    actAs(null)
    const response = await getMyScope()
    expect(response.status).toBe(401)
  })

  it('carries no id, no name and no grant row', async () => {
    actAs(BRANCH_USER_ID)
    const response = await getMyScope()
    const raw = JSON.stringify(await response.json())

    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['branchIds', 'mode'])
    expect(raw).not.toContain(BRANCH_USER_ID)
    expect(raw).not.toContain('branch@my-scope.test')
    expect(raw).not.toContain('Branch Person')
    expect(raw).not.toContain('activityId')
    expect(raw).not.toContain('createdBy')
  })

  it('needs no permission beyond the session', async () => {
    actAs(BRANCH_USER_ID)
    const response = await getMyScope()

    expect(response.status).toBe(200)
    expect(mockRequirePermission).not.toHaveBeenCalled()
    expect(mockHasPermission).not.toHaveBeenCalled()
  })
})
