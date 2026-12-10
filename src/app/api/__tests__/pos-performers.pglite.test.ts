/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getPosPerformers } from '@/app/api/pos/performers/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111114311'
const TENANT_B = '22222222-2222-4222-8222-222222224312'

const ACT_A1 = 'aaaa1111-1111-4111-8111-111111114311'
const ACT_A2 = 'aaaa2222-2222-4222-8222-111111114312'
const ACT_B1 = 'bbbb1111-1111-4111-8111-222222224311'

const BRANCH_A1 = 'cccc1111-1111-4111-8111-111111114311'
const BRANCH_A2 = 'cccc2222-2222-4222-8222-111111114312'
const BRANCH_B1 = 'dddd1111-1111-4111-8111-222222224311'
const UNKNOWN_BRANCH = 'eeee9999-9999-4999-8999-999999999999'

const USER_OWNER = '10000000-0000-4000-8000-000000000001'
const USER_COMPANY = '10000000-0000-4000-8000-000000000002'
const USER_BRANCH_A1 = '10000000-0000-4000-8000-000000000003'
const USER_ACT_A1 = '10000000-0000-4000-8000-000000000004'
const USER_BRANCH_A2_ONLY = '10000000-0000-4000-8000-000000000005'
const USER_SCOPED_EMPTY = '10000000-0000-4000-8000-000000000006'
const USER_INACTIVE = '10000000-0000-4000-8000-000000000007'
const USER_TENANT_B = '20000000-0000-4000-8000-000000000001'

function actAs(
  userId: string,
  role: 'owner' | 'manager' | 'cashier' = 'owner',
  mode: 'company' | 'scoped' = 'company',
) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@example.com`,
      name: 'Actor',
      role,
      tenantId: TENANT_A,
      tenantSlug: 'salon-perf-route',
      tenantName: 'Salon Perf Route',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

describe('GET /api/pos/performers (station 4.3, PGlite)', () => {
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
        { id: TENANT_A, name: 'Tenant A', slug: 'perf-a', email: 'a@perf.test', businessType: 'salon' },
        { id: TENANT_B, name: 'Tenant B', slug: 'perf-b', email: 'b@perf.test', businessType: 'salon' },
      ])

      await tx.insert(schema.activities).values([
        { id: ACT_A1, tenantId: TENANT_A, name: 'Salon 1', businessType: 'salon', isDefault: true, isActive: true },
        { id: ACT_A2, tenantId: TENANT_A, name: 'Salon 2', businessType: 'salon', isDefault: false, isActive: true },
        { id: ACT_B1, tenantId: TENANT_B, name: 'Salon B', businessType: 'salon', isDefault: true, isActive: true },
      ])

      await tx.insert(schema.branches).values([
        { id: BRANCH_A1, tenantId: TENANT_A, activityId: ACT_A1, name: 'Branch A1', code: 'A1', isDefault: true, isActive: true },
        { id: BRANCH_A2, tenantId: TENANT_A, activityId: ACT_A2, name: 'Branch A2', code: 'A2', isDefault: false, isActive: true },
        { id: BRANCH_B1, tenantId: TENANT_B, activityId: ACT_B1, name: 'Branch B1', code: 'B1', isDefault: true, isActive: true },
      ])

      await tx.insert(schema.users).values([
        { id: USER_OWNER, tenantId: TENANT_A, email: 'o@a.test', passwordHash: 'h', fullName: 'Amina Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_COMPANY, tenantId: TENANT_A, email: 'c@a.test', passwordHash: 'h', fullName: 'Basma Company', role: 'cashier', accessMode: 'company', isActive: true },
        { id: USER_BRANCH_A1, tenantId: TENANT_A, email: 'b1@a.test', passwordHash: 'h', fullName: 'Clara Branch A1', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_ACT_A1, tenantId: TENANT_A, email: 'act1@a.test', passwordHash: 'h', fullName: 'Dina Activity A1', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_BRANCH_A2_ONLY, tenantId: TENANT_A, email: 'b2@a.test', passwordHash: 'h', fullName: 'Eman Branch A2', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_SCOPED_EMPTY, tenantId: TENANT_A, email: 'empty@a.test', passwordHash: 'h', fullName: 'Farah Unscoped', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_INACTIVE, tenantId: TENANT_A, email: 'inact@a.test', passwordHash: 'h', fullName: 'Ghadir Inactive', role: 'cashier', accessMode: 'company', isActive: false },
        { id: USER_TENANT_B, tenantId: TENANT_B, email: 'b@b.test', passwordHash: 'h', fullName: 'Hana Foreign', role: 'owner', accessMode: 'company', isActive: true },
      ])

      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_A, userId: USER_BRANCH_A1, branchId: BRANCH_A1, activityId: null },
        { tenantId: TENANT_A, userId: USER_ACT_A1, branchId: null, activityId: ACT_A1 },
        { tenantId: TENANT_A, userId: USER_BRANCH_A2_ONLY, branchId: BRANCH_A2, activityId: null },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('returns 400 when branchId is missing or not a valid UUID', async () => {
    actAs(USER_OWNER, 'owner', 'company')

    const missing = await getPosPerformers(new NextRequest('http://localhost/api/pos/performers'))
    expect(missing.status).toBe(400)

    const empty = await getPosPerformers(new NextRequest('http://localhost/api/pos/performers?branchId='))
    expect(empty.status).toBe(400)

    const bad = await getPosPerformers(new NextRequest('http://localhost/api/pos/performers?branchId=not-a-uuid'))
    expect(bad.status).toBe(400)
  })

  it('returns 403 when branchId is outside the scoped caller branch access', async () => {
    actAs(USER_BRANCH_A1, 'cashier', 'scoped')
    const res = await getPosPerformers(
      new NextRequest(`http://localhost/api/pos/performers?branchId=${BRANCH_A2}`),
    )
    expect(res.status).toBe(403)
  })

  it('returns id and name only for allowed active staff of the branch', async () => {
    actAs(USER_OWNER, 'owner', 'company')
    const res = await getPosPerformers(
      new NextRequest(`http://localhost/api/pos/performers?branchId=${BRANCH_A1}`),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as Array<Record<string, unknown>>

    expect(body).toEqual([
      { id: USER_OWNER, name: 'Amina Owner' },
      { id: USER_COMPANY, name: 'Basma Company' },
      { id: USER_BRANCH_A1, name: 'Clara Branch A1' },
      { id: USER_ACT_A1, name: 'Dina Activity A1' },
    ])
    for (const row of body) {
      expect(Object.keys(row).sort()).toEqual(['id', 'name'])
    }
  })

  it('returns [] for an unknown branch or another tenant branch when caller has company scope', async () => {
    actAs(USER_OWNER, 'owner', 'company')

    const unknownRes = await getPosPerformers(
      new NextRequest(`http://localhost/api/pos/performers?branchId=${UNKNOWN_BRANCH}`),
    )
    expect(unknownRes.status).toBe(200)
    expect(await unknownRes.json()).toEqual([])

    const otherTenantRes = await getPosPerformers(
      new NextRequest(`http://localhost/api/pos/performers?branchId=${BRANCH_B1}`),
    )
    expect(otherTenantRes.status).toBe(200)
    expect(await otherTenantRes.json()).toEqual([])
  })

  it('fails closed for a scoped user with no user_scopes rows: sees nothing allowed and is excluded from branch staff', async () => {
    // 1. Scoped user with zero rows cannot access any branch (403)
    actAs(USER_SCOPED_EMPTY, 'cashier', 'scoped')
    const res = await getPosPerformers(
      new NextRequest(`http://localhost/api/pos/performers?branchId=${BRANCH_A1}`),
    )
    expect(res.status).toBe(403)

    // 2. Scoped user with zero rows is not listed as allowed staff in any branch
    actAs(USER_OWNER, 'owner', 'company')
    const br2Res = await getPosPerformers(
      new NextRequest(`http://localhost/api/pos/performers?branchId=${BRANCH_A2}`),
    )
    expect(br2Res.status).toBe(200)
    const br2Ids = ((await br2Res.json()) as Array<{ id: string }>).map((r) => r.id)
    expect(br2Ids).not.toContain(USER_SCOPED_EMPTY)
    expect(br2Ids).toContain(USER_BRANCH_A2_ONLY)
  })
})
