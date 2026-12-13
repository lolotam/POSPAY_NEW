/** @jest-environment node */

/**
 * Station 1.9b.i (section 4.8, D & P):
 * One detail test per stamped table and child family:
 * - For an A-scoped user, reading a Branch B row (or a child whose parent/warehouse is in Branch B)
 *   answers 404 with the EXACT same body as a random missing UUID (never leaking existence).
 * - Company-wide twin succeeds with 200 on the same Branch B row.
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
import { GET as getAppointment } from '@/app/api/appointments/[id]/route'
import { GET as getHeldSale } from '@/app/api/held-sales/[id]/route'
import { GET as getEstimate } from '@/app/api/insurance-estimates/[id]/route'
import { GET as getPosClosingEntry } from '@/app/api/pos-closing-entries/[id]/route'
import { GET as getPosOpeningEntry } from '@/app/api/pos-opening-entries/[id]/route'
import { GET as getPosProfile } from '@/app/api/pos-profiles/[id]/route'
import { GET as getPurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { GET as getPurchaseOrderItems } from '@/app/api/purchase-orders/[id]/items/route'
import { GET as getPurchase } from '@/app/api/purchases/[id]/route'
import { GET as getPurchasePayments } from '@/app/api/purchases/[id]/payments/route'
import { GET as getRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { GET as getRestaurantOrderItems } from '@/app/api/restaurant-orders/[id]/items/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { GET as getSalePayments } from '@/app/api/sales/[id]/payments/route'
import { GET as getSalesOrder } from '@/app/api/sales-orders/[id]/route'
import { GET as getStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { GET as getVehicleSale } from '@/app/api/vehicle-sales/[id]/route'
import { GET as getWarehouse } from '@/app/api/warehouses/[id]/route'
import { GET as getWarehouseStock } from '@/app/api/warehouses/[id]/stock/route'
import { GET as getWorkOrder } from '@/app/api/work-orders/[id]/route'
import { GET as getWorkOrderInspections } from '@/app/api/work-orders/[id]/inspections/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const OTHER_BRANCH_ID = '44444444-4444-4444-8444-444444444443'
const OTHER_ACTIVITY_ID = '33333333-3333-4333-8333-333333333332'
const OTHER_WAREHOUSE_ID = '55555555-5555-4555-8555-555555555553'
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222223'
const OTHER_ROW_ID = 'b0000000-0000-4000-8000-000000000003'
const PRINT_DATE = new Date('2026-12-12T20:30:00Z')
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_B = '55555555-5555-4555-8555-555555555552'
const PROF_B = '55555555-5555-4555-8555-555555555562'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666662'
const MAKE_ID = '77777777-7777-4777-8777-777777777772'
const MODEL_ID = '77777777-7777-4777-8777-777777777773'
const VEH_INV_B = '77777777-7777-4777-8777-777777777782'

const ROW_B = 'b0000000-0000-4000-8000-000000000002'
const OPEN_B = 'b1000000-0000-4000-8000-000000000002'
const CLOSE_B = 'b2000000-0000-4000-8000-000000000002'
const SALE_B = 'b3000000-0000-4000-8000-000000000002'
const RANDOM_ID = '99999999-9999-4999-8999-999999999999'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager', tenantId = TENANT_ID) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@details.test`,
      name: `User ${userId}`,
      role,
      tenantId,
      tenantSlug: 'details-test',
      tenantName: 'Details Test',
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

describe('Station 1.9b.i (D & P): out-of-scope details return 404 identical to missing id (PGlite)', () => {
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
        name: 'Details Co',
        slug: 'details-test',
        email: 'owner@details.test',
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
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true, timezone: 'Asia/Dubai' },
      ])
      await tx.insert(schema.warehouses).values({
        id: WH_B,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'WH B',
        code: 'WH-B',
        isDefault: false,
        isActive: true,
      })
      await tx.insert(schema.posProfiles).values({
        id: PROF_B,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        warehouseId: WH_B,
        name: 'Reg B',
        code: 'RB',
        isDefault: false,
      })
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@details.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@details.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Sup 1' })
      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Cust 1' })
      await tx.insert(schema.vehicleMakes).values({ id: MAKE_ID, name: 'Honda' })
      await tx.insert(schema.vehicleModels).values({ id: MODEL_ID, makeId: MAKE_ID, name: 'Civic' })
      await tx.insert(schema.vehicleInventory).values({
        id: VEH_INV_B,
        tenantId: TENANT_ID,
        stockNo: 'STK-B',
        makeId: MAKE_ID,
        modelId: MODEL_ID,
        year: 2024,
        warehouseId: WH_B,
      })

      await tx.insert(schema.posOpeningEntries).values({
        id: OPEN_B,
        tenantId: TENANT_ID,
        entryNumber: 'POS-20261210-002',
        posProfileId: PROF_B,
        userId: OWNER_ID,
        warehouseId: WH_B,
        branchId: BRANCH_B,
        status: 'open',
      })
      await tx.insert(schema.posClosingEntries).values({
        id: CLOSE_B,
        tenantId: TENANT_ID,
        entryNumber: 'CLOSE-20261210-002',
        openingEntryId: OPEN_B,
        posProfileId: PROF_B,
        userId: OWNER_ID,
        branchId: BRANCH_B,
        openingTime: new Date(),
        closingTime: new Date(),
        status: 'submitted',
      })
      await tx.insert(schema.sales).values({
        id: SALE_B,
        tenantId: TENANT_ID,
        invoiceNo: 'INV-B1',
        branchId: BRANCH_B,
        warehouseId: WH_B,
        subtotal: '10.000',
        total: '10.000',
        status: 'completed',
      })
      await tx.insert(schema.vehicleSaleDetails).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        saleId: SALE_B,
        vehicleInventoryId: VEH_INV_B,
      })
      await tx.insert(schema.heldSales).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        holdNumber: 'HOLD-0002',
        branchId: BRANCH_B,
        warehouseId: WH_B,
        cartItems: [],
      })
      await tx.insert(schema.workOrders).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        orderNo: 'WO-000002',
        createdAt: PRINT_DATE,
        branchId: BRANCH_B,
        customerId: CUSTOMER_ID,
      })
      await tx.insert(schema.appointments).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        scheduledDate: '2026-12-20',
        scheduledTime: '11:00',
      })
      await tx.insert(schema.purchases).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-20261210-002',
        branchId: BRANCH_B,
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
      })
      await tx.insert(schema.purchaseOrders).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        orderNo: 'PO-20261210-002',
        branchId: BRANCH_B,
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
      })
      await tx.insert(schema.salesOrders).values({ id: ROW_B, tenantId: TENANT_ID, orderNo: 'SO-B', warehouseId: WH_B })
      await tx.insert(schema.stockTransfers).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        transferNo: 'ST202600002',
        fromWarehouseId: WH_B,
        toWarehouseId: WH_B,
        fromBranchId: BRANCH_B,
        toBranchId: BRANCH_B,
      })
      await tx.insert(schema.restaurantOrders).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        orderNo: 'RO-000002',
        branchId: BRANCH_B,
      })
      await tx.insert(schema.insuranceEstimates).values({
        id: ROW_B,
        tenantId: TENANT_ID,
        estimateNo: 'EST-0002',
        warehouseId: WH_B,
        createdAt: PRINT_DATE,
      })

      await tx.insert(schema.tenants).values({ id: OTHER_TENANT_ID, slug: 'details-other', name: 'Other', email: 'other@details.test', businessType: 'auto_service', currency: 'SAR' })
      await tx.insert(schema.activities).values({ id: OTHER_ACTIVITY_ID, tenantId: OTHER_TENANT_ID, name: 'Auto', businessType: 'auto_service' })
      await tx.insert(schema.branches).values({ id: OTHER_BRANCH_ID, tenantId: OTHER_TENANT_ID, activityId: OTHER_ACTIVITY_ID, name: 'Other branch', code: 'OTHER', timezone: 'UTC' })
      await tx.insert(schema.warehouses).values({ id: OTHER_WAREHOUSE_ID, tenantId: OTHER_TENANT_ID, branchId: OTHER_BRANCH_ID, name: 'Other warehouse', code: 'OTHER' })
      await tx.insert(schema.users).values({ id: OTHER_USER_ID, tenantId: OTHER_TENANT_ID, email: 'other-owner@details.test', passwordHash: 'h', fullName: 'Other owner', role: 'owner', accessMode: 'company' })
      await tx.insert(schema.workOrders).values({ id: OTHER_ROW_ID, tenantId: OTHER_TENANT_ID, orderNo: 'WO-3', branchId: OTHER_BRANCH_ID, createdAt: PRINT_DATE })
      await tx.insert(schema.insuranceEstimates).values({ id: OTHER_ROW_ID, tenantId: OTHER_TENANT_ID, estimateNo: 'EST-3', warehouseId: OTHER_WAREHOUSE_ID, createdAt: PRINT_DATE })
      await tx.insert(schema.suppliers).values({ id: OTHER_ROW_ID, tenantId: OTHER_TENANT_ID, name: 'Other supplier' })
      const otherDocument = {
        id: OTHER_ROW_ID,
        tenantId: OTHER_TENANT_ID,
        branchId: OTHER_BRANCH_ID,
        supplierId: OTHER_ROW_ID,
        warehouseId: OTHER_WAREHOUSE_ID,
      }
      await tx.insert(schema.purchases).values({ ...otherDocument, purchaseNo: 'PI-3' })
      await tx.insert(schema.purchaseOrders).values({ ...otherDocument, orderNo: 'PO-3' })
      await tx.insert(schema.salesOrders).values({ id: OTHER_ROW_ID, tenantId: OTHER_TENANT_ID, orderNo: 'SO-3', warehouseId: OTHER_WAREHOUSE_ID })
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

  it.each([
    ['work-orders', getWorkOrder],
    ['insurance-estimates', getEstimate],
    ['purchases', getPurchase],
    ['purchase-orders', getPurchaseOrder],
    ['sales-orders', getSalesOrder],
  ] as const)('returns %s print settings from the authorized document tenant and branch', async (resource, get) => {
    const read = (id: string) => get(getReq(`http://localhost/api/${resource}/${id}`), { params: Promise.resolve({ id }) })

    actAs(OWNER_ID, 'owner')
    const local = await read(ROW_B)
    expect(local?.status).toBe(200)
    expect(await local?.json()).toMatchObject({ branchTimeZone: 'Asia/Dubai', currencyCode: 'KWD' })
    expect((await read(OTHER_ROW_ID))?.status).toBe(404)

    actAs(OTHER_USER_ID, 'owner', OTHER_TENANT_ID)
    const other = await read(OTHER_ROW_ID)
    expect(other?.status).toBe(200)
    expect(await other?.json()).toMatchObject({ branchTimeZone: 'UTC', currencyCode: 'SAR' })
    expect((await read(ROW_B))?.status).toBe(404)
  })

  const detailCases: Array<{
    name: string
    targetId: string
    call: (id: string) => Promise<Response | undefined>
  }> = [
    { name: 'GET /api/sales/[id]', targetId: SALE_B, call: (id) => getSale(getReq(`http://localhost/api/sales/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/sales/[id]/payments', targetId: SALE_B, call: (id) => getSalePayments(getReq(`http://localhost/api/sales/${id}/payments`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/held-sales/[id]', targetId: ROW_B, call: (id) => getHeldSale(getReq(`http://localhost/api/held-sales/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/pos-opening-entries/[id]', targetId: OPEN_B, call: (id) => getPosOpeningEntry(getReq(`http://localhost/api/pos-opening-entries/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/pos-closing-entries/[id]', targetId: CLOSE_B, call: (id) => getPosClosingEntry(getReq(`http://localhost/api/pos-closing-entries/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/pos-profiles/[id]', targetId: PROF_B, call: (id) => getPosProfile(getReq(`http://localhost/api/pos-profiles/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/warehouses/[id]', targetId: WH_B, call: (id) => getWarehouse(getReq(`http://localhost/api/warehouses/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/warehouses/[id]/stock', targetId: WH_B, call: (id) => getWarehouseStock(getReq(`http://localhost/api/warehouses/${id}/stock`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/work-orders/[id]', targetId: ROW_B, call: (id) => getWorkOrder(getReq(`http://localhost/api/work-orders/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/work-orders/[id]/inspections', targetId: ROW_B, call: (id) => getWorkOrderInspections(getReq(`http://localhost/api/work-orders/${id}/inspections`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/appointments/[id]', targetId: ROW_B, call: (id) => getAppointment(getReq(`http://localhost/api/appointments/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/purchases/[id]', targetId: ROW_B, call: (id) => getPurchase(getReq(`http://localhost/api/purchases/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/purchases/[id]/payments', targetId: ROW_B, call: (id) => getPurchasePayments(getReq(`http://localhost/api/purchases/${id}/payments`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/purchase-orders/[id]', targetId: ROW_B, call: (id) => getPurchaseOrder(getReq(`http://localhost/api/purchase-orders/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/sales-orders/[id]', targetId: ROW_B, call: (id) => getSalesOrder(getReq(`http://localhost/api/sales-orders/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/purchase-orders/[id]/items', targetId: ROW_B, call: (id) => getPurchaseOrderItems(getReq(`http://localhost/api/purchase-orders/${id}/items`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/stock-transfers/[id]', targetId: ROW_B, call: (id) => getStockTransfer(getReq(`http://localhost/api/stock-transfers/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/restaurant-orders/[id]', targetId: ROW_B, call: (id) => getRestaurantOrder(getReq(`http://localhost/api/restaurant-orders/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/restaurant-orders/[id]/items', targetId: ROW_B, call: (id) => getRestaurantOrderItems(getReq(`http://localhost/api/restaurant-orders/${id}/items`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/vehicle-sales/[id]', targetId: ROW_B, call: (id) => getVehicleSale(getReq(`http://localhost/api/vehicle-sales/${id}`), { params: Promise.resolve({ id }) }) },
    { name: 'GET /api/insurance-estimates/[id]', targetId: ROW_B, call: (id) => getEstimate(getReq(`http://localhost/api/insurance-estimates/${id}`), { params: Promise.resolve({ id }) }) },
  ]

  test.each(detailCases)(
    '$name returns 404 with identical body to missing id for A-scoped, and 200 for company twin',
    async ({ targetId, call }) => {
      actAs(USER_A, 'manager')
      const outOfScopeRes = await call(targetId)
      const missingRes = await call(RANDOM_ID)

      expect(outOfScopeRes).toBeDefined()
      expect(missingRes).toBeDefined()
      expect(outOfScopeRes!.status).toBe(404)
      expect(missingRes!.status).toBe(404)
      expect(await outOfScopeRes!.json()).toEqual(await missingRes!.json())

      actAs(OWNER_ID, 'owner')
      const companyRes = await call(targetId)
      expect(companyRes).toBeDefined()
      expect(companyRes!.status).toBe(200)
    }
  )
})
