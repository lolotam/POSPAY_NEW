/** @jest-environment node */

/**
 * Station 1.9b.i (section 4.8, B10):
 * One list test per branch-stamped table:
 * - Scoped to Branch A sees Branch A rows only; totals / pagination counts match returned rows (B10).
 * - Empty scope sees 0 rows (and total = 0).
 * - Company-wide twin sees both Branch A and Branch B rows.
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
import { GET as listAppointments } from '@/app/api/appointments/route'
import { GET as listHeldSales } from '@/app/api/held-sales/route'
import { GET as listPosClosingEntries } from '@/app/api/pos-closing-entries/route'
import { GET as listPosOpeningEntries } from '@/app/api/pos-opening-entries/route'
import { GET as listPosProfiles } from '@/app/api/pos-profiles/route'
import { GET as listPurchaseOrders } from '@/app/api/purchase-orders/route'
import { GET as listPurchases } from '@/app/api/purchases/route'
import { GET as listRefunds } from '@/app/api/refunds/route'
import { GET as listRestaurantOrders } from '@/app/api/restaurant-orders/route'
import { GET as listSales } from '@/app/api/sales/route'
import { GET as listStockMovements } from '@/app/api/stock-movements/route'
import { GET as listStockTransfers } from '@/app/api/stock-transfers/route'
import { GET as listVehicleSales } from '@/app/api/vehicle-sales/route'
import { GET as listWarehouses } from '@/app/api/warehouses/route'
import { GET as listWorkOrders } from '@/app/api/work-orders/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const USER_EMPTY = '22222222-2222-4222-8222-222222222223'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'

const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const PROF_A = '55555555-5555-4555-8555-555555555561'
const PROF_B = '55555555-5555-4555-8555-555555555562'

const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666662'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const MAKE_ID = '77777777-7777-4777-8777-777777777772'
const MODEL_ID = '77777777-7777-4777-8777-777777777773'
const VEH_INV_A = '77777777-7777-4777-8777-777777777781'
const VEH_INV_B = '77777777-7777-4777-8777-777777777782'

const ID_A = 'a0000000-0000-4000-8000-000000000001'
const ID_B = 'b0000000-0000-4000-8000-000000000002'
const OPEN_A = 'a1000000-0000-4000-8000-000000000001'
const OPEN_B = 'b1000000-0000-4000-8000-000000000002'
const CLOSE_A = 'a2000000-0000-4000-8000-000000000001'
const CLOSE_B = 'b2000000-0000-4000-8000-000000000002'
const SALE_A = 'a3000000-0000-4000-8000-000000000001'
const SALE_B = 'b3000000-0000-4000-8000-000000000002'
const RTN_SALE_A = 'a4000000-0000-4000-8000-000000000001'
const RTN_SALE_B = 'b4000000-0000-4000-8000-000000000002'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@lists.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'lists-test',
      tenantName: 'Lists Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

describe('Station 1.9b.i (F, B10): scoped list reads across branch-stamped families (PGlite)', () => {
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
        name: 'Lists Co',
        slug: 'lists-test',
        email: 'owner@lists.test',
        businessType: 'auto_service',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.posProfiles).values([
        { id: PROF_A, tenantId: TENANT_ID, branchId: BRANCH_A, warehouseId: WH_A, name: 'Reg A', code: 'RA', isDefault: true },
        { id: PROF_B, tenantId: TENANT_ID, branchId: BRANCH_B, warehouseId: WH_B, name: 'Reg B', code: 'RB', isDefault: false },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@lists.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@lists.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: USER_EMPTY, tenantId: TENANT_ID, email: 'empty@lists.test', passwordHash: 'h', fullName: 'Empty', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })

      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Sup 1' })
      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Cust 1' })
      await tx.insert(schema.items).values({ id: ITEM_ID, tenantId: TENANT_ID, name: 'Item 1', sellingPrice: '10.000', costPrice: '5.000' })
      await tx.insert(schema.vehicleMakes).values({ id: MAKE_ID, name: 'Toyota' })
      await tx.insert(schema.vehicleModels).values({ id: MODEL_ID, makeId: MAKE_ID, name: 'Corolla' })
      await tx.insert(schema.vehicleInventory).values([
        { id: VEH_INV_A, tenantId: TENANT_ID, stockNo: 'STK-A', makeId: MAKE_ID, modelId: MODEL_ID, year: 2024, warehouseId: WH_A },
        { id: VEH_INV_B, tenantId: TENANT_ID, stockNo: 'STK-B', makeId: MAKE_ID, modelId: MODEL_ID, year: 2024, warehouseId: WH_B },
      ])

      await tx.insert(schema.posOpeningEntries).values([
        { id: OPEN_A, tenantId: TENANT_ID, entryNumber: 'POS-20261210-001', posProfileId: PROF_A, userId: OWNER_ID, warehouseId: WH_A, branchId: BRANCH_A, status: 'open' },
        { id: OPEN_B, tenantId: TENANT_ID, entryNumber: 'POS-20261210-002', posProfileId: PROF_B, userId: OWNER_ID, warehouseId: WH_B, branchId: BRANCH_B, status: 'open' },
      ])
      await tx.insert(schema.posClosingEntries).values([
        { id: CLOSE_A, tenantId: TENANT_ID, entryNumber: 'CLOSE-20261210-001', openingEntryId: OPEN_A, posProfileId: PROF_A, userId: OWNER_ID, branchId: BRANCH_A, openingTime: new Date(), closingTime: new Date(), status: 'submitted' },
        { id: CLOSE_B, tenantId: TENANT_ID, entryNumber: 'CLOSE-20261210-002', openingEntryId: OPEN_B, posProfileId: PROF_B, userId: OWNER_ID, branchId: BRANCH_B, openingTime: new Date(), closingTime: new Date(), status: 'submitted' },
      ])

      await tx.insert(schema.sales).values([
        { id: SALE_A, tenantId: TENANT_ID, invoiceNo: 'INV-A1', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
        { id: SALE_B, tenantId: TENANT_ID, invoiceNo: 'INV-B1', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '10.000', total: '10.000', status: 'completed' },
        { id: RTN_SALE_A, tenantId: TENANT_ID, invoiceNo: 'RTN-A1', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '-5.000', total: '-5.000', status: 'completed', isReturn: true, originalBranchId: BRANCH_A, returnAgainst: SALE_A },
        { id: RTN_SALE_B, tenantId: TENANT_ID, invoiceNo: 'RTN-B1', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '-5.000', total: '-5.000', status: 'completed', isReturn: true, originalBranchId: BRANCH_B, returnAgainst: SALE_B },
      ])
      await tx.insert(schema.refunds).values([
        { id: ID_A, tenantId: TENANT_ID, saleId: RTN_SALE_A, originalSaleId: SALE_A, branchId: BRANCH_A, amount: '5.000', method: 'cash' },
        { id: ID_B, tenantId: TENANT_ID, saleId: RTN_SALE_B, originalSaleId: SALE_B, branchId: BRANCH_B, amount: '5.000', method: 'cash' },
      ])
      await tx.insert(schema.vehicleSaleDetails).values([
        { id: ID_A, tenantId: TENANT_ID, saleId: SALE_A, vehicleInventoryId: VEH_INV_A },
        { id: ID_B, tenantId: TENANT_ID, saleId: SALE_B, vehicleInventoryId: VEH_INV_B },
      ])

      const future = new Date(Date.now() + 3600_000)
      await tx.insert(schema.heldSales).values([
        { id: ID_A, tenantId: TENANT_ID, holdNumber: 'HOLD-0001', branchId: BRANCH_A, warehouseId: WH_A, cartItems: [], expiresAt: future },
        { id: ID_B, tenantId: TENANT_ID, holdNumber: 'HOLD-0002', branchId: BRANCH_B, warehouseId: WH_B, cartItems: [], expiresAt: future },
      ])
      await tx.insert(schema.workOrders).values([
        { id: ID_A, tenantId: TENANT_ID, orderNo: 'WO-000001', branchId: BRANCH_A, customerId: CUSTOMER_ID },
        { id: ID_B, tenantId: TENANT_ID, orderNo: 'WO-000002', branchId: BRANCH_B, customerId: CUSTOMER_ID },
      ])
      await tx.insert(schema.appointments).values([
        { id: ID_A, tenantId: TENANT_ID, branchId: BRANCH_A, scheduledDate: '2026-12-20', scheduledTime: '10:00' },
        { id: ID_B, tenantId: TENANT_ID, branchId: BRANCH_B, scheduledDate: '2026-12-20', scheduledTime: '11:00' },
      ])
      await tx.insert(schema.purchases).values([
        { id: ID_A, tenantId: TENANT_ID, purchaseNo: 'PI-20261210-001', branchId: BRANCH_A, supplierId: SUPPLIER_ID, warehouseId: WH_A },
        { id: ID_B, tenantId: TENANT_ID, purchaseNo: 'PI-20261210-002', branchId: BRANCH_B, supplierId: SUPPLIER_ID, warehouseId: WH_B },
      ])
      await tx.insert(schema.purchaseOrders).values([
        { id: ID_A, tenantId: TENANT_ID, orderNo: 'PO-20261210-001', branchId: BRANCH_A, supplierId: SUPPLIER_ID, warehouseId: WH_A },
        { id: ID_B, tenantId: TENANT_ID, orderNo: 'PO-20261210-002', branchId: BRANCH_B, supplierId: SUPPLIER_ID, warehouseId: WH_B },
      ])
      await tx.insert(schema.stockTransfers).values([
        { id: ID_A, tenantId: TENANT_ID, transferNo: 'ST202600001', fromWarehouseId: WH_A, toWarehouseId: WH_A, fromBranchId: BRANCH_A, toBranchId: BRANCH_A },
        { id: ID_B, tenantId: TENANT_ID, transferNo: 'ST202600002', fromWarehouseId: WH_B, toWarehouseId: WH_B, fromBranchId: BRANCH_B, toBranchId: BRANCH_B },
      ])
      await tx.insert(schema.stockMovements).values([
        { id: ID_A, tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_ID, branchId: BRANCH_A, type: 'in', quantity: '5.000' },
        { id: ID_B, tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_ID, branchId: BRANCH_B, type: 'in', quantity: '5.000' },
      ])
      await tx.insert(schema.restaurantOrders).values([
        { id: ID_A, tenantId: TENANT_ID, orderNo: 'RO-000001', branchId: BRANCH_A },
        { id: ID_B, tenantId: TENANT_ID, orderNo: 'RO-000002', branchId: BRANCH_B },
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

  const paginatedCases: Array<{
    name: string
    call: () => Promise<Response | undefined>
    expectedAIds: string[]
    expectedAllIds: string[]
    getId?: (row: Record<string, unknown>) => string
  }> = [
    {
      name: 'GET /api/sales',
      call: () => listSales(getReq('http://localhost/api/sales')),
      expectedAIds: [RTN_SALE_A, SALE_A],
      expectedAllIds: [RTN_SALE_B, SALE_B, RTN_SALE_A, SALE_A],
    },
    {
      name: 'GET /api/pos-closing-entries',
      call: () => listPosClosingEntries(getReq('http://localhost/api/pos-closing-entries')),
      expectedAIds: [CLOSE_A],
      expectedAllIds: [CLOSE_A, CLOSE_B],
    },
    {
      name: 'GET /api/warehouses',
      call: () => listWarehouses(getReq('http://localhost/api/warehouses')),
      expectedAIds: [WH_A],
      expectedAllIds: [WH_A, WH_B],
    },
    {
      name: 'GET /api/work-orders',
      call: () => listWorkOrders(getReq('http://localhost/api/work-orders')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/appointments',
      call: () => listAppointments(getReq('http://localhost/api/appointments')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/purchases',
      call: () => listPurchases(getReq('http://localhost/api/purchases')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/purchase-orders',
      call: () => listPurchaseOrders(getReq('http://localhost/api/purchase-orders')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/stock-transfers',
      call: () => listStockTransfers(getReq('http://localhost/api/stock-transfers')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/stock-movements',
      call: () => listStockMovements(getReq('http://localhost/api/stock-movements')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/restaurant-orders',
      call: () => listRestaurantOrders(getReq('http://localhost/api/restaurant-orders')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/refunds',
      call: () => listRefunds(getReq('http://localhost/api/refunds')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
    },
    {
      name: 'GET /api/vehicle-sales',
      call: () => listVehicleSales(getReq('http://localhost/api/vehicle-sales')),
      expectedAIds: [ID_A],
      expectedAllIds: [ID_A, ID_B],
      getId: (row) => ((row.vehicleSale as { id: string } | undefined)?.id ?? (row.id as string)),
    },
  ]

  test.each(paginatedCases)(
    '$name returns only Branch A rows with matching total (B10), 0 for empty scope, and all for company',
    async ({ call, expectedAIds, expectedAllIds, getId }) => {
      const extractId = getId ?? ((r: Record<string, unknown>) => String(r.id))

      // 1. Scoped to A
      actAs(USER_A, 'manager')
      const resA = await call()
      expect(resA).toBeDefined()
      expect(resA!.status).toBe(200)
      const bodyA = (await resA!.json()) as { data: Array<Record<string, unknown>>; pagination: { total: number } }
      expect(bodyA.data.map(extractId).sort()).toEqual([...expectedAIds].sort())
      expect(bodyA.pagination.total).toBe(expectedAIds.length)

      // 2. Empty scope
      actAs(USER_EMPTY, 'manager')
      const resEmpty = await call()
      expect(resEmpty).toBeDefined()
      expect(resEmpty!.status).toBe(200)
      const bodyEmpty = (await resEmpty!.json()) as { data: Array<Record<string, unknown>>; pagination: { total: number } }
      expect(bodyEmpty.data).toEqual([])
      expect(bodyEmpty.pagination.total).toBe(0)

      // 3. Company-wide twin
      actAs(OWNER_ID, 'owner')
      const resAll = await call()
      expect(resAll).toBeDefined()
      expect(resAll!.status).toBe(200)
      const bodyAll = (await resAll!.json()) as { data: Array<Record<string, unknown>>; pagination: { total: number } }
      expect(bodyAll.data.map(extractId).sort()).toEqual([...expectedAllIds].sort())
      expect(bodyAll.pagination.total).toBe(expectedAllIds.length)
    }
  )

  it('GET /api/held-sales, /api/pos-opening-entries, and /api/pos-profiles?all=true return only Branch A rows, empty for empty scope, and all for company', async () => {
    const arrayCases: Array<{
      call: () => Promise<Response>
      expectedA: string[]
      expectedAll: string[]
    }> = [
      {
        call: () => listHeldSales(getReq('http://localhost/api/held-sales')),
        expectedA: [ID_A],
        expectedAll: [ID_A, ID_B],
      },
      {
        call: () => listPosOpeningEntries(getReq('http://localhost/api/pos-opening-entries')),
        expectedA: [OPEN_A],
        expectedAll: [OPEN_A, OPEN_B],
      },
      {
        call: () => listPosProfiles(getReq('http://localhost/api/pos-profiles?all=true')),
        expectedA: [PROF_A],
        expectedAll: [PROF_A, PROF_B],
      },
    ]

    for (const c of arrayCases) {
      actAs(USER_A, 'manager')
      const resA = await c.call()
      expect(resA.status).toBe(200)
      const rowsA = (await resA.json()) as Array<{ id: string }>
      expect(rowsA.map((r) => r.id)).toEqual(c.expectedA)

      actAs(USER_EMPTY, 'manager')
      const resEmpty = await c.call()
      expect(resEmpty.status).toBe(200)
      expect(await resEmpty.json()).toEqual([])

      actAs(OWNER_ID, 'owner')
      const resAll = await c.call()
      expect(resAll.status).toBe(200)
      const rowsAll = (await resAll.json()) as Array<{ id: string }>
      expect(rowsAll.map((r) => r.id).sort()).toEqual([...c.expectedAll].sort())
    }
  })
})
