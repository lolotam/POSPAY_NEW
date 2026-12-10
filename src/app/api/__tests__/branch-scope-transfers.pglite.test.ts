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

jest.mock('@/lib/db/storage-quota', () => ({
  ...jest.requireActual('@/lib/db/storage-quota'),
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  ...jest.requireActual('@/lib/websocket/broadcast'),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { inArray } from 'drizzle-orm'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listTransfers, POST as createTransfer } from '@/app/api/stock-transfers/route'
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
// Station 1.9b, OD-7: the read that skips the branch filter must still keep
// the tenant and the active flag, so the seed carries a row that answers
// neither.
const WH_INACTIVE = '55555555-5555-4555-8555-555555555554'
const TENANT_2 = '11111111-1111-4111-8111-111111111112'
const ACT_2 = '33333333-3333-4333-8333-333333333332'
const BRANCH_2 = '44444444-4444-4444-8444-444444444444'
const WH_TENANT_2 = '55555555-5555-4555-8555-555555555555'

const ITEM_ID = 'b0000000-0000-4000-8000-000000000001'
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
        // An inactive stock location of another branch: the destination read
        // must not offer it.
        { id: WH_INACTIVE, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH Inactive', code: 'WH-IN', isDefault: false, isActive: false },
      ])
      // A second company with an active stock location: the destination read
      // must not offer it.
      await tx.insert(schema.tenants).values({
        id: TENANT_2,
        name: 'Other Co',
        slug: 'transfers-other',
        email: 'owner@other.test',
      })
      await tx.insert(schema.activities).values({
        id: ACT_2,
        tenantId: TENANT_2,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_2,
        tenantId: TENANT_2,
        activityId: ACT_2,
        name: 'Other Branch',
        code: 'BR-O',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.warehouses).values({
        id: WH_TENANT_2,
        tenantId: TENANT_2,
        branchId: BRANCH_2,
        name: 'WH Other Tenant',
        code: 'WH-OTHER',
        isDefault: true,
        isActive: true,
      })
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
      // An item stocked in the stock location of branch B only: the answer
      // of a person of branch A must never carry its quantity.
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Oracle Item',
        kind: 'product',
        trackStock: true,
        sellingPrice: '10.000',
        costPrice: '5.000',
      })
      await tx.insert(schema.warehouseStock).values({
        tenantId: TENANT_ID,
        warehouseId: WH_B,
        itemId: ITEM_ID,
        currentStock: '20.000',
        minStock: '0',
      })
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

  it('GET /api/warehouses?purpose=transfer-destination returns active destination names across branches for scoped user (OD-7)', async () => {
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

  it('GET /api/warehouses?purpose=transfer-destination keeps the tenant and the active flag (OD-7)', async () => {
    // The rows the answer must not carry are really in the table, so the
    // assertions below are not empty.
    const seeded = await withoutTenant(async (tx) => tx
      .select({ id: schema.warehouses.id })
      .from(schema.warehouses)
      .where(inArray(schema.warehouses.id, [WH_INACTIVE, WH_TENANT_2])))
    expect(seeded.map((w) => w.id).sort()).toEqual([WH_INACTIVE, WH_TENANT_2].sort())

    actAs(USER_A, 'manager')

    const destRes = await listWarehouses(new NextRequest('http://localhost/api/warehouses?purpose=transfer-destination'))
    expect(destRes.status).toBe(200)
    const destBody = (await destRes.json()) as Array<{ id: string; name: string; branchId: string }>

    // The destinations of the other branches are still there.
    expect(destBody.map((w) => w.id).sort()).toEqual([WH_A, WH_B, WH_C].sort())
    for (const row of destBody) {
      expect(Object.keys(row).sort()).toEqual(['branchId', 'id', 'name'])
    }

    // An inactive stock location of another branch is not a destination.
    expect(destBody.map((w) => w.id)).not.toContain(WH_INACTIVE)

    // A stock location of another company is not a destination either.
    expect(destBody.map((w) => w.id)).not.toContain(WH_TENANT_2)
  })

  it('GET /api/warehouses?purpose=transfer-destination searches the name only, not the code (OD-7)', async () => {
    actAs(USER_A, 'manager')

    // The name of a stock location of another branch is found.
    const byName = await listWarehouses(new NextRequest('http://localhost/api/warehouses?purpose=transfer-destination&search=WH%20B'))
    expect(byName.status).toBe(200)
    expect(((await byName.json()) as Array<{ id: string }>).map((w) => w.id)).toEqual([WH_B])

    // The code of a stock location of another branch is not: the answer of
    // this read carries a name and a branch and nothing else, so a code must
    // not say that the code exists.
    const byCode = await listWarehouses(new NextRequest('http://localhost/api/warehouses?purpose=transfer-destination&search=WH-B'))
    expect(byCode.status).toBe(200)
    expect(((await byCode.json()) as Array<{ id: string }>).map((w) => w.id)).toEqual([])
  })

  it('POST /api/stock-transfers refuses a source of another branch before it reads the stock of that branch (Carbon 5)', async () => {
    actAs(USER_A, 'manager')

    const res = await createTransfer(new NextRequest('http://localhost/api/stock-transfers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromWarehouseId: WH_B,
        toWarehouseId: WH_A,
        items: [{ itemId: ITEM_ID, quantity: 999 }],
      }),
    }))

    expect(res.status).toBe(403)
    const body = await res.text()
    expect(body).toContain('BRANCH_OUT_OF_SCOPE')
    // The stock of branch B never reaches the answer of the person of branch A.
    expect(body).not.toContain('Insufficient stock')
    expect(body).not.toContain('Available: 20')
  })
})
