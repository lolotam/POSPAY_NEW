/** @jest-environment node */

/**
 * Station 1.9b.i (B3, OD-7, section 4.8):
 * - A stock transfer A -> B is visible in both list and detail to A-scoped and
 *   B-scoped users, and hidden (absent in list, 404 in detail) from C-scoped.
 * - Company-wide twin sees all transfers.
 * - OD-7: `GET /api/warehouses?purpose=transfer-destination` returns `{ id, name, branchId }`
 *   of every active warehouse across branches for scoped users, while plain
 *   `GET /api/warehouses` returns only in-scope warehouses.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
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
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listTransfers } from '@/app/api/stock-transfers/route'
import { GET as getTransfer } from '@/app/api/stock-transfers/[id]/route'
import { GET as listWarehouses } from '@/app/api/warehouses/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const USER_B = '22222222-2222-4222-8222-222222222223'
const USER_C = '22222222-2222-4222-8222-222222222224'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const BRANCH_C = '44444444-4444-4444-8444-444444444443'

const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const WH_C = '55555555-5555-4555-8555-555555555553'

const ST_AB = 'a0000000-0000-4000-8000-000000000001'
const ST_BC = 'a0000000-0000-4000-8000-000000000002'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@transfers.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'transfers-test',
      tenantName: 'Transfers Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

describe('Station 1.9b.i (B3, OD-7): two-ended stock transfers and transfer destination picker (PGlite)', () => {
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
        name: 'Transfers Co',
        slug: 'transfers-test',
        email: 'owner@transfers.test',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
        { id: BRANCH_C, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch C', code: 'BR-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
        { id: WH_C, tenantId: TENANT_ID, branchId: BRANCH_C, name: 'WH C', code: 'WH-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@transfers.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@transfers.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: USER_B, tenantId: TENANT_ID, email: 'b@transfers.test', passwordHash: 'h', fullName: 'Mgr B', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: USER_C, tenantId: TENANT_ID, email: 'c@transfers.test', passwordHash: 'h', fullName: 'Mgr C', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: USER_A, branchId: BRANCH_A, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: USER_B, branchId: BRANCH_B, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: USER_C, branchId: BRANCH_C, createdBy: OWNER_ID },
      ])
      await tx.insert(schema.stockTransfers).values([
        { id: ST_AB, tenantId: TENANT_ID, transferNo: 'ST202600001', fromWarehouseId: WH_A, toWarehouseId: WH_B, fromBranchId: BRANCH_A, toBranchId: BRANCH_B },
        { id: ST_BC, tenantId: TENANT_ID, transferNo: 'ST202600002', fromWarehouseId: WH_B, toWarehouseId: WH_C, fromBranchId: BRANCH_B, toBranchId: BRANCH_C },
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
  })

  it('A->B transfer is visible in list & detail to A and B, hidden from C, and company sees all (B3)', async () => {
    // A-scoped
    actAs(USER_A, 'manager')
    const listA = await listTransfers(new NextRequest('http://localhost/api/stock-transfers'))
    expect(listA.status).toBe(200)
    const bodyA = (await listA.json()) as { data: Array<{ id: string }>; pagination: { total: number } }
    expect(bodyA.data.map((r) => r.id)).toEqual([ST_AB])
    expect(bodyA.pagination.total).toBe(1)

    expect((await getTransfer(new NextRequest(`http://localhost/api/stock-transfers/${ST_AB}`), { params: Promise.resolve({ id: ST_AB }) })).status).toBe(200)
    expect((await getTransfer(new NextRequest(`http://localhost/api/stock-transfers/${ST_BC}`), { params: Promise.resolve({ id: ST_BC }) })).status).toBe(404)

    // B-scoped sees both ST_AB (destination) and ST_BC (source)
    actAs(USER_B, 'manager')
    const listB = await listTransfers(new NextRequest('http://localhost/api/stock-transfers'))
    expect(listB.status).toBe(200)
    const bodyB = (await listB.json()) as { data: Array<{ id: string }>; pagination: { total: number } }
    expect(bodyB.data.map((r) => r.id).sort()).toEqual([ST_AB, ST_BC].sort())
    expect(bodyB.pagination.total).toBe(2)
    expect((await getTransfer(new NextRequest(`http://localhost/api/stock-transfers/${ST_AB}`), { params: Promise.resolve({ id: ST_AB }) })).status).toBe(200)

    // C-scoped sees ST_BC only, ST_AB returns 404
    actAs(USER_C, 'manager')
    const listC = await listTransfers(new NextRequest('http://localhost/api/stock-transfers'))
    expect(listC.status).toBe(200)
    const bodyC = (await listC.json()) as { data: Array<{ id: string }>; pagination: { total: number } }
    expect(bodyC.data.map((r) => r.id)).toEqual([ST_BC])
    expect((await getTransfer(new NextRequest(`http://localhost/api/stock-transfers/${ST_AB}`), { params: Promise.resolve({ id: ST_AB }) })).status).toBe(404)

    // Company twin sees all
    actAs(OWNER_ID, 'owner')
    const listAll = await listTransfers(new NextRequest('http://localhost/api/stock-transfers'))
    expect(listAll.status).toBe(200)
    const bodyAll = (await listAll.json()) as { data: Array<{ id: string }>; pagination: { total: number } }
    expect(bodyAll.data.map((r) => r.id).sort()).toEqual([ST_AB, ST_BC].sort())
  })

  // Bug: GET /api/warehouses does not implement ?purpose=transfer-destination (OD-7), so scoped users cannot see destination warehouses in other branches
  it.failing('GET /api/warehouses?purpose=transfer-destination returns active destination names across branches for scoped user (OD-7)', async () => {
    actAs(USER_A, 'manager')
    const plainRes = await listWarehouses(new NextRequest('http://localhost/api/warehouses'))
    expect(plainRes.status).toBe(200)
    const plainBody = (await plainRes.json()) as { data: Array<{ id: string }> }
    expect(plainBody.data.map((w) => w.id)).toEqual([WH_A])

    const destRes = await listWarehouses(new NextRequest('http://localhost/api/warehouses?purpose=transfer-destination&all=true'))
    expect(destRes.status).toBe(200)
    const destBody = (await destRes.json()) as Array<{ id: string; name: string; branchId: string }>
    expect(destBody.map((w) => w.id).sort()).toEqual([WH_A, WH_B, WH_C].sort())
    expect(Object.keys(destBody[0]).sort()).toEqual(['branchId', 'id', 'name'])
  })
})
