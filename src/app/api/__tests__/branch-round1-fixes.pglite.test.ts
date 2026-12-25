/** @jest-environment node */

/**
 * Station 1.8 fix round 1 (commit 987f5b1) adversarial tests:
 * 1. Restaurant orders: actor open shift on non-default branch stamps order without
 *    posOpeningEntryId, paying via POST /api/sales succeeds, no shift -> default branch.
 * 3. Appointment PUT: foreign-tenant work order refusal + no link written, cross-branch
 *    work order -> 409, changing existing link -> 409 refused.
 * 4. Held sales: checkout of shift-bound hold without posOpeningEntryId -> 409
 *    HELD_SHIFT_MISMATCH (hold kept), PUT on unbound hold with warehouse of another
 *    branch -> 409 (stamp unchanged), PUT on bound hold cannot change warehouse.
 * 5. Historical reversals after branch deactivation (cancel in-transit transfer, delete
 *    purchase receipt, cancel invoiced work order with parts, return purchase) succeed;
 *    new purchase on deactivated branch is refused (409 BRANCH_INACTIVE).
 * 6. Deactivating a POS profile with an open shift -> 409, profile stays active.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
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

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
  checkPurchaseAnomalies: jest.fn(),
  checkStockAnomalies: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
  auditPurchaseIntegrity: jest.fn(),
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as openPosShift } from '@/app/api/pos-opening-entries/route'
import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as updateAppointment } from '@/app/api/appointments/[id]/route'
import { POST as createHeldSale } from '@/app/api/held-sales/route'
import { PUT as updateHeldSale } from '@/app/api/held-sales/[id]/route'
import { PATCH as updateBranch } from '@/app/api/branches/[id]/route'
import { POST as createStockTransfer } from '@/app/api/stock-transfers/route'
import { PUT as updateStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { POST as createPurchaseOrder } from '@/app/api/purchase-orders/route'
import { PUT as updatePurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { POST as receivePurchaseOrder } from '@/app/api/purchase-orders/[id]/receive/route'
import { DELETE as deletePurchaseReceipt } from '@/app/api/purchase-receipts/[id]/route'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as createPurchase } from '@/app/api/purchases/route'
import { PUT as updatePurchase } from '@/app/api/purchases/[id]/route'
import { POST as returnPurchase } from '@/app/api/purchases/[id]/return/route'
import { PUT as updatePosProfile } from '@/app/api/pos-profiles/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111113'
const TENANT_B = '22222222-2222-4222-8222-222222222223'

const USER_1 = '33333333-3333-4333-8333-333333333331'
const USER_2 = '33333333-3333-4333-8333-333333333332'
const USER_B = '33333333-3333-4333-8333-333333333333'

const COST_CENTER_ID = '44444444-4444-4444-8444-444444444443'
const CUSTOMER_ID = '55555555-5555-4555-8555-555555555553'
const VEHICLE_ID = '66666666-6666-4666-8666-666666666663'
const SERVICE_TYPE_ID = '77777777-7777-4777-8777-777777777773'
const SUPPLIER_ID = '88888888-8888-4888-8888-888888888883'
const ITEM_ID = '99999999-9999-4999-8999-999999999993'

const ACT_A = 'aaaa1111-1111-4111-8111-111111111113'
const ACT_B = 'aaaa2222-2222-4222-8222-222222222223'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111111113'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222223'
const BRANCH_FOREIGN = 'bbbb3333-3333-4333-8333-333333333333'

const WH_A = 'cccc1111-1111-4111-8111-111111111113'
const WH_B1 = 'cccc2222-2222-4222-8222-222222222223'
const WH_B2 = 'cccc3333-3333-4333-8333-333333333333'
const WH_FOREIGN = 'cccc4444-4444-4444-8444-444444444443'

const PROFILE_A = 'dddd1111-1111-4111-8111-111111111113'
const PROFILE_B1 = 'dddd2222-2222-4222-8222-222222222223'

// The company of the module of the service center.
//
// The module of the service center (the work orders, the appointments, the
// service types and the vehicles) belongs to the auto service and to the
// dealership. The scenario of the appointments therefore runs on a company of
// that module, and the company of the data of the suite stays a restaurant:
// the stored business type of the company and the business type of its
// session are always the same.
const TENANT_C = '44444444-4444-4444-8444-444444444441'
const USER_C = '33333333-3333-4333-8333-333333333341'
const ACT_C = 'aaaa3333-3333-4333-8333-333333333341'
const BRANCH_C = 'bbbb4444-4444-4444-8444-444444444441'
const BRANCH_C2 = 'bbbb5555-5555-4555-8555-555555555551'
const WH_C = 'cccc4444-4444-4444-8444-444444444441'
const WH_C2 = 'cccc5555-5555-4555-8555-555555555551'
const CUSTOMER_C = '55555555-5555-4555-8555-555555555551'
const VEHICLE_C = '66666666-6666-4666-8666-666666666661'
const SERVICE_TYPE_C = '77777777-7777-4777-8777-777777777771'

type Role = 'owner' | 'manager' | 'cashier' | 'waiter'

/**
 * The business type of the company of the request.
 *
 * The suite runs on a restaurant company, the company of the data of the
 * suite, and on a company of the module of the service center for the
 * scenario of the appointments. The business type of the session is always
 * the business type that the company stores, so the two never disagree.
 */
type BusinessType = 'restaurant' | 'auto_service'

function buildSession(
  userId: string,
  role: Role = 'owner',
  tenantId = TENANT_A,
  businessType: BusinessType = 'restaurant',
) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@example.com`,
      name: `User ${userId}`,
      role,
      tenantId,
      tenantSlug:
        tenantId === TENANT_A ? 'round1-a' : tenantId === TENANT_C ? 'round1-c' : 'round1-b',
      tenantName:
        tenantId === TENANT_A ? 'Round 1 A' : tenantId === TENANT_C ? 'Round 1 C' : 'Round 1 B',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function useActor(
  userId: string,
  role: Role = 'owner',
  tenantId = TENANT_A,
  businessType: BusinessType = 'restaurant',
) {
  mockAuthWithCompany.mockResolvedValue(buildSession(userId, role, tenantId, businessType))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...((url.includes('/restaurant-orders') || url.endsWith('/sales')) ? { 'Idempotency-Key': crypto.randomUUID() } : {}) } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function mustRespond(res: Response | undefined): Response {
  expect(res).toBeDefined()
  return res!
}

async function seedBaseline() {
  await withoutTenant(async (tx) => {
    await tx.update(schema.restaurantOrders).set({ saleId: null })
    await tx.update(schema.workOrders).set({ saleId: null })
    await tx.update(schema.sales).set({ restaurantOrderId: null, workOrderId: null })
    await tx.delete(schema.restaurantCustomerCollectionItems)
    await tx.delete(schema.restaurantCustomerCollections)
    await tx.delete(schema.restaurantCustomerDisplayReadiness)
    await tx.delete(schema.kitchenOrders)
    await tx.delete(schema.restaurantOrders)
    await tx.delete(schema.appointments)
    await tx.delete(schema.workOrderServices)
    await tx.delete(schema.workOrderParts)
    await tx.delete(schema.workOrders)
    await tx.delete(schema.stockTransferItems)
    await tx.delete(schema.stockTransfers)
    await tx.delete(schema.itemCostHistory)
    await tx.delete(schema.serialNumberMovements)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.purchaseItems)
    await tx.delete(schema.purchaseReceiptItems)
    await tx.delete(schema.itemSupplierCosts)
    await tx.delete(schema.purchaseReceipts)
    await tx.delete(schema.purchases)
    await tx.delete(schema.purchaseOrderItems)
    await tx.delete(schema.purchaseOrders)
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.refunds)
    await tx.delete(schema.payments)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.sales)
    await tx.delete(schema.heldSales)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfilePaymentMethods)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.supplierBalanceAudit)
    await tx.delete(schema.activityLogs)

    await tx.insert(schema.activities).values([
      {
        id: ACT_A,
        tenantId: TENANT_A,
        name: 'Main Ops',
        businessType: 'restaurant',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_B,
        tenantId: TENANT_B,
        name: 'Foreign Ops',
        // The default activity of a company carries the business type of
        // that company: TENANT_B is stored as an auto_service company, so
        // its default activity says auto_service and not restaurant.
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_C,
        tenantId: TENANT_C,
        name: 'Service Ops',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Branch A (Default)',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Branch B',
        code: 'BR-B',
        isDefault: false,
        isActive: true,
      },
      {
        id: BRANCH_FOREIGN,
        tenantId: TENANT_B,
        activityId: ACT_B,
        name: 'Foreign Branch',
        code: 'BR-F',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_C,
        tenantId: TENANT_C,
        activityId: ACT_C,
        name: 'Service Branch (Default)',
        code: 'BR-C',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_C2,
        tenantId: TENANT_C,
        activityId: ACT_C,
        name: 'Service Branch 2',
        code: 'BR-C2',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      {
        id: WH_A,
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        name: 'Warehouse A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_B1,
        tenantId: TENANT_A,
        branchId: BRANCH_B,
        name: 'Warehouse B1',
        code: 'WH-B1',
        isDefault: false,
        isActive: true,
      },
      {
        id: WH_B2,
        tenantId: TENANT_A,
        branchId: BRANCH_B,
        name: 'Warehouse B2',
        code: 'WH-B2',
        isDefault: false,
        isActive: true,
      },
      {
        id: WH_FOREIGN,
        tenantId: TENANT_B,
        branchId: BRANCH_FOREIGN,
        name: 'Foreign Warehouse',
        code: 'WH-F',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_C,
        tenantId: TENANT_C,
        branchId: BRANCH_C,
        name: 'Service Warehouse',
        code: 'WH-C',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_C2,
        tenantId: TENANT_C,
        branchId: BRANCH_C2,
        name: 'Service Warehouse 2',
        code: 'WH-C2',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.posProfiles).values([
      {
        id: PROFILE_A,
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        name: 'Register A',
        code: 'REG-A',
        warehouseId: WH_A,
        costCenterId: COST_CENTER_ID,
        status: 'active',
        isDefault: true,
      },
      {
        id: PROFILE_B1,
        tenantId: TENANT_A,
        branchId: BRANCH_B,
        name: 'Register B1',
        code: 'REG-B1',
        warehouseId: WH_B1,
        costCenterId: COST_CENTER_ID,
        status: 'active',
        isDefault: false,
      },
    ])

    await tx.insert(schema.posProfileUsers).values([
      { tenantId: TENANT_A, posProfileId: PROFILE_A, userId: USER_1, isDefault: true },
      { tenantId: TENANT_A, posProfileId: PROFILE_B1, userId: USER_1, isDefault: false },
      { tenantId: TENANT_A, posProfileId: PROFILE_B1, userId: USER_2, isDefault: true },
    ])

    await tx.insert(schema.warehouseStock).values([
      { tenantId: TENANT_A, warehouseId: WH_A, itemId: ITEM_ID, currentStock: '25', minStock: '0' },
      { tenantId: TENANT_A, warehouseId: WH_B1, itemId: ITEM_ID, currentStock: '25', minStock: '0' },
      { tenantId: TENANT_A, warehouseId: WH_B2, itemId: ITEM_ID, currentStock: '25', minStock: '0' },
    ])
  })
}

async function openShiftViaApi(posProfileId: string) {
  const res = await openPosShift(
    makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
      posProfileId,
      openingBalances: [{ paymentMethod: 'cash', amount: 100 }],
    })
  )
  expect(res.status).toBe(200)
  return (await res.json()) as { id: string; branchId: string | null; warehouseId: string }
}

describe('Station 1.8 fix round 1 (commit 987f5b1) adversarial tests (PGlite)', () => {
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
        {
          id: TENANT_A,
          name: 'Round 1 A',
          slug: 'round1-a',
          email: 'a@example.com',
          businessType: 'restaurant',
          currency: 'KWD',
          timezone: 'UTC',
          taxRate: '0',
          taxInclusive: false,
        },
        {
          id: TENANT_B,
          name: 'Round 1 B',
          slug: 'round1-b',
          email: 'b@example.com',
          businessType: 'auto_service',
          currency: 'KWD',
          timezone: 'UTC',
          taxRate: '0',
          taxInclusive: false,
        },
        {
          id: TENANT_C,
          name: 'Round 1 C',
          slug: 'round1-c',
          email: 'c@example.com',
          businessType: 'auto_service',
          currency: 'KWD',
          timezone: 'UTC',
          taxRate: '0',
          taxInclusive: false,
        },
      ])

      await tx.insert(schema.users).values([
        {
          id: USER_1,
          tenantId: TENANT_A,
          email: 'user1@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'User One',
          role: 'manager',
        },
        {
          id: USER_2,
          tenantId: TENANT_A,
          email: 'user2@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'User Two',
          role: 'waiter',
        },
        {
          id: USER_B,
          tenantId: TENANT_B,
          email: 'userb@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'User B',
          role: 'owner',
        },
        {
          id: USER_C,
          tenantId: TENANT_C,
          email: 'userc@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'User C',
          role: 'owner',
        },
      ])

      await tx.insert(schema.costCenters).values({
        id: COST_CENTER_ID,
        tenantId: TENANT_A,
        name: 'Main CC',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_A,
        name: 'Regular Customer',
      })

      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_A,
        customerId: CUSTOMER_ID,
        make: 'Honda',
        model: 'Civic',
        year: 2022,
        licensePlate: 'KWT-202',
      })

      await tx.insert(schema.serviceTypes).values({
        id: SERVICE_TYPE_ID,
        tenantId: TENANT_A,
        name: 'Brake Service',
        defaultHours: '1.00',
        defaultRate: '20.000',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_C,
        tenantId: TENANT_C,
        name: 'Service Customer',
      })

      await tx.insert(schema.vehicles).values({
        id: VEHICLE_C,
        tenantId: TENANT_C,
        customerId: CUSTOMER_C,
        make: 'Toyota',
        model: 'Corolla',
        year: 2023,
        licensePlate: 'KWT-303',
      })

      await tx.insert(schema.serviceTypes).values({
        id: SERVICE_TYPE_C,
        tenantId: TENANT_C,
        name: 'Oil Service',
        defaultHours: '1.00',
        defaultRate: '20.000',
      })

      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_A,
        name: 'Main Supplier',
      })

      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_A,
        name: 'Menu / Part Item',
        trackStock: true,
        costPrice: '5.000',
        sellingPrice: '12.000',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    useActor(USER_1, 'owner', TENANT_A)
    await seedBaseline()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 1. RESTAURANT ORDERS ====================

  describe('1. Restaurant orders shift branch inference', () => {
    it('stamps order with actor open shift on non-default branch when posOpeningEntryId is omitted, pays via POST /api/sales, and falls back to default without open shift', async () => {
      // No open shift -> order falls back to default BRANCH_A
      // The waiter takes the order of the cars: the takeaway is not his.
      useActor(USER_2, 'waiter')
      const noShiftOrderRes = await createRestaurantOrder(
        makeRequest('http://localhost/api/restaurant-orders', 'POST', {
          items: [{ itemId: ITEM_ID, quantity: 1, unitPrice: '12.000' }],
          orderType: 'drive_through',
        })
      )
      expect(noShiftOrderRes.status).toBe(200)
      const noShiftOrder = (await noShiftOrderRes.json()) as { id: string; branchId: string | null }
      expect(noShiftOrder.branchId).toBe(BRANCH_A)

      // Open shift for USER_2 on non-default BRANCH_B (PROFILE_B1)
      const openingB = await openShiftViaApi(PROFILE_B1)
      expect(openingB.branchId).toBe(BRANCH_B)

      // Create restaurant order WITHOUT posOpeningEntryId -> takes shift branch BRANCH_B
      const shiftOrderRes = await createRestaurantOrder(
        makeRequest('http://localhost/api/restaurant-orders', 'POST', {
          items: [{ itemId: ITEM_ID, quantity: 1, unitPrice: '12.000' }],
          orderType: 'drive_through', customerId: CUSTOMER_ID,
        })
      )
      expect(shiftOrderRes.status).toBe(200)
      const shiftOrder = (await shiftOrderRes.json()) as { id: string; updatedAt: string; items: {id:string}[]; branchId: string | null }
      expect(shiftOrder.branchId).toBe(BRANCH_B)

      // Paying that order via POST /api/sales in the same shift succeeds
      const payRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          restaurantOrderId: shiftOrder.id, orderType: 'drive_through', expectedUpdatedAt: shiftOrder.updatedAt,
          posOpeningEntryId: openingB.id,
          warehouseId: WH_B1,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 1, restaurantOrderItemId: shiftOrder.items[0].id, unitPrice: '12.000', total: '12.000', discount: '0' }],
          paymentMethod: 'cash',
          subtotal: '12.000',
          discount: '0.000',
          tax: '0.000',
          total: '12.000',
          amountPaid: '12.000',
        })
      )
      expect(payRes.status).toBe(200)
      const sale = (await payRes.json()) as { id: string; branchId: string | null }
      expect(sale.branchId).toBe(BRANCH_B)

      const [orderRow] = await withoutTenant((tx) =>
        tx.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, shiftOrder.id))
      )
      expect(orderRow.saleId).toBe(sale.id)
      expect(orderRow.branchId).toBe(BRANCH_B)
    })
  })

  // ==================== 3. APPOINTMENT PUT ====================

  describe('3. Appointment PUT work order link guards', () => {
    const APPT_A = 'e1000000-0000-4000-8000-000000000001'
    const WO_A1 = 'e2000000-0000-4000-8000-000000000001'
    const WO_A2 = 'e2000000-0000-4000-8000-000000000002'
    const WO_B1 = 'e2000000-0000-4000-8000-000000000003'
    const WO_FOREIGN = 'e2000000-0000-4000-8000-000000000099'

    beforeEach(async () => {
      // The module of the service center belongs to the auto service and to
      // the dealership: the scenario of the appointments runs on a company of
      // that module, and that company stores the business type its session
      // carries. The data of the suite stays the data of a restaurant
      // company.
      useActor(USER_C, 'owner', TENANT_C, 'auto_service')

      await withoutTenant(async (tx) => {
        await tx.insert(schema.workOrders).values([
          {
            id: WO_A1,
            tenantId: TENANT_C,
            orderNo: 'WO-A1',
            warehouseId: WH_C,
            branchId: BRANCH_C,
            status: 'draft',
            createdBy: USER_C,
          },
          {
            id: WO_A2,
            tenantId: TENANT_C,
            orderNo: 'WO-A2',
            warehouseId: WH_C,
            branchId: BRANCH_C,
            status: 'draft',
            createdBy: USER_C,
          },
          {
            id: WO_B1,
            tenantId: TENANT_C,
            orderNo: 'WO-B1',
            warehouseId: WH_C2,
            branchId: BRANCH_C2,
            status: 'draft',
            createdBy: USER_C,
          },
          {
            id: WO_FOREIGN,
            tenantId: TENANT_B,
            orderNo: 'WO-F1',
            warehouseId: WH_FOREIGN,
            branchId: BRANCH_FOREIGN,
            status: 'draft',
            createdBy: USER_B,
          },
        ])
        await tx.insert(schema.appointments).values({
          id: APPT_A,
          tenantId: TENANT_C,
          branchId: BRANCH_C,
          customerId: CUSTOMER_C,
          vehicleId: VEHICLE_C,
          serviceTypeId: SERVICE_TYPE_C,
          scheduledDate: '2030-07-01',
          scheduledTime: '10:00:00',
          durationMinutes: 60,
          status: 'scheduled',
        })
      })
    })

    it('refuses linking a work order of another tenant with the generic 400 and writes no link', async () => {
      const res = mustRespond(
        await updateAppointment(
          makeRequest(`http://localhost/api/appointments/${APPT_A}`, 'PUT', {
            workOrderId: WO_FOREIGN,
          }),
          idParams(APPT_A)
        )
      )

      const [apptAfter] = await withoutTenant((tx) =>
        tx.select().from(schema.appointments).where(eq(schema.appointments.id, APPT_A))
      )
      expect(apptAfter.workOrderId).toBeNull()
      // Spec 007 (T036a): an unavailable supplied reference is the generic 400
      // of the reference contract, so a work order of another tenant and a work
      // order that does not exist are answered the same way.
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Validation failed' })
    })

    it('refuses linking a work order of another branch (409) and refuses changing an existing link (409)', async () => {
      // Cross-branch work order -> 409 BRANCH_MISMATCH, link stays null
      const crossBranchRes = mustRespond(
        await updateAppointment(
          makeRequest(`http://localhost/api/appointments/${APPT_A}`, 'PUT', {
            workOrderId: WO_B1,
          }),
          idParams(APPT_A)
        )
      )
      expect(crossBranchRes.status).toBe(409)
      expect(await crossBranchRes.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })

      const [afterCrossBranch] = await withoutTenant((tx) =>
        tx.select().from(schema.appointments).where(eq(schema.appointments.id, APPT_A))
      )
      expect(afterCrossBranch.workOrderId).toBeNull()

      // Link same-branch WO_A1 -> 200
      const linkOkRes = mustRespond(
        await updateAppointment(
          makeRequest(`http://localhost/api/appointments/${APPT_A}`, 'PUT', {
            workOrderId: WO_A1,
          }),
          idParams(APPT_A)
        )
      )
      expect(linkOkRes.status).toBe(200)

      // Attempt to change existing link to WO_A2 -> 409 and keep WO_A1
      const relinkRes = mustRespond(
        await updateAppointment(
          makeRequest(`http://localhost/api/appointments/${APPT_A}`, 'PUT', {
            workOrderId: WO_A2,
          }),
          idParams(APPT_A)
        )
      )
      expect(relinkRes.status).toBe(409)

      const [afterRelink] = await withoutTenant((tx) =>
        tx.select().from(schema.appointments).where(eq(schema.appointments.id, APPT_A))
      )
      expect(afterRelink.workOrderId).toBe(WO_A1)
    })

    it('answers 404 to a company that does not own the module of the service center', async () => {
      // The restaurant company of the suite stores the business type of a
      // restaurant and its session carries it too: the module of the
      // service center is not its own, so the route does not disclose that
      // it exists and nothing is written.
      useActor(USER_1, 'owner', TENANT_A, 'restaurant')

      const res = mustRespond(
        await updateAppointment(
          makeRequest('http://localhost/api/appointments/' + APPT_A, 'PUT', {
            workOrderId: WO_A1,
          }),
          idParams(APPT_A)
        )
      )
      expect(res.status).toBe(404)

      const [apptAfter] = await withoutTenant((tx) =>
        tx.select().from(schema.appointments).where(eq(schema.appointments.id, APPT_A))
      )
      expect(apptAfter.workOrderId).toBeNull()
    })
  })

  // ==================== 4. HELD SALES ====================

  describe('4. Held sale shift checkout and warehouse binding', () => {
    it('refuses checkout of a shift-bound hold without posOpeningEntryId with 409 HELD_SHIFT_MISMATCH and keeps the hold', async () => {
      const openingB1 = await openShiftViaApi(PROFILE_B1)

      const holdRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          posOpeningEntryId: openingB1.id,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 1, unitPrice: 12, total: 12 }],
          subtotal: 12,
        })
      )
      expect(holdRes.status).toBe(200)
      const hold = (await holdRes.json()) as { id: string; expiresAt: string }

      // Another actor with NO open shift attempts checkout without posOpeningEntryId
      useActor(USER_2, 'cashier')
      const checkoutRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_B1,
          heldSaleId: hold.id,
          heldSaleRevision: new Date(hold.expiresAt).toISOString(),
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 1, unitPrice: 12, discount: 0 }],
          paymentMethod: 'cash',
          subtotal: 12,
          discount: 0,
          tax: 0,
          total: 12,
          amountPaid: 12,
        })
      )
      expect(checkoutRes.status).toBe(409)
      expect(await checkoutRes.json()).toMatchObject({ reason: 'HELD_SHIFT_MISMATCH' })

      const [stillHeld] = await withoutTenant((tx) =>
        tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, hold.id))
      )
      const allSales = await withoutTenant((tx) =>
        tx.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_A))
      )
      expect(stillHeld).toBeDefined()
      expect(stillHeld.posOpeningEntryId).toBe(openingB1.id)
      expect(allSales).toHaveLength(0)
    })

    it('refuses PUT on an unbound hold with a warehouse of another branch (409) keeping stamp unchanged, and PUT on a bound hold cannot change the warehouse', async () => {
      // Unbound hold on WH_B1 (BRANCH_B)
      const unboundRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_B1,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 1, unitPrice: 12, total: 12 }],
          subtotal: 12,
        })
      )
      expect(unboundRes.status).toBe(200)
      const unbound = (await unboundRes.json()) as { id: string; expiresAt: string }

      const crossBranchPut = await updateHeldSale(
        makeRequest(`http://localhost/api/held-sales/${unbound.id}`, 'PUT', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_A,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 2, unitPrice: 12, total: 24 }],
          subtotal: 24,
          heldSaleRevision: new Date(unbound.expiresAt).toISOString(),
        }),
        idParams(unbound.id)
      )
      expect(crossBranchPut.status).toBe(409)
      expect(await crossBranchPut.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })

      const [unboundAfter] = await withoutTenant((tx) =>
        tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, unbound.id))
      )
      expect(unboundAfter.branchId).toBe(BRANCH_B)
      expect(unboundAfter.warehouseId).toBe(WH_B1)

      // Shift-bound hold on OPEN_B1 (WH_B1, BRANCH_B)
      const openingB1 = await openShiftViaApi(PROFILE_B1)
      const boundRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          posOpeningEntryId: openingB1.id,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 1, unitPrice: 12, total: 12 }],
          subtotal: 12,
        })
      )
      expect(boundRes.status).toBe(200)
      const bound = (await boundRes.json()) as { id: string; expiresAt: string }

      const changeWhPut = await updateHeldSale(
        makeRequest(`http://localhost/api/held-sales/${bound.id}`, 'PUT', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_B2,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 3, unitPrice: 12, total: 36 }],
          subtotal: 36,
          heldSaleRevision: new Date(bound.expiresAt).toISOString(),
        }),
        idParams(bound.id)
      )
      expect(changeWhPut.status).toBe(409)
      expect(await changeWhPut.json()).toMatchObject({ reason: 'WAREHOUSE_MISMATCH' })

      const [boundAfter] = await withoutTenant((tx) =>
        tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, bound.id))
      )
      expect(boundAfter.warehouseId).toBe(WH_B1)
      expect(boundAfter.branchId).toBe(BRANCH_B)
      expect(boundAfter.posOpeningEntryId).toBe(openingB1.id)
    })

    it('refuses renewing a hold whose bound shift was closed (409 SHIFT_NOT_OPEN) and keeps the hold unchanged', async () => {
      const openingB1 = await openShiftViaApi(PROFILE_B1)

      const boundRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          posOpeningEntryId: openingB1.id,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 1, unitPrice: 12, total: 12 }],
          subtotal: 12,
        })
      )
      expect(boundRes.status).toBe(200)
      const bound = (await boundRes.json()) as { id: string; expiresAt: string }

      // The shift of the hold is closed: the hold can never be collected and
      // never be unbound, so renewing it would keep a dead hold alive.
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.posOpeningEntries)
          .set({ status: 'closed' })
          .where(eq(schema.posOpeningEntries.id, openingB1.id))
      })

      const renewRes = await updateHeldSale(
        makeRequest(`http://localhost/api/held-sales/${bound.id}`, 'PUT', {
          customerId: CUSTOMER_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Menu / Part Item', quantity: 2, unitPrice: 12, total: 24 }],
          subtotal: 24,
          heldSaleRevision: new Date(bound.expiresAt).toISOString(),
        }),
        idParams(bound.id)
      )
      expect(renewRes.status).toBe(409)
      expect(await renewRes.json()).toMatchObject({ reason: 'SHIFT_NOT_OPEN' })

      const [boundAfter] = await withoutTenant((tx) =>
        tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, bound.id))
      )
      expect(new Date(boundAfter.expiresAt).getTime()).toBe(new Date(bound.expiresAt).getTime())
      expect(boundAfter.warehouseId).toBe(WH_B1)
      expect(boundAfter.branchId).toBe(BRANCH_B)
    })
  })

  // ==================== 5. DEACTIVATED BRANCH ====================

  describe('5. Historical reversals work after branch deactivation while new purchases are refused', () => {
    it('allows cancelling in-transit transfer, deleting purchase receipt, cancelling invoiced WO with parts, and returning purchase after deactivating BRANCH_B, while refusing new purchase', async () => {
      // 1. Prepare in-transit transfer WH_B1 -> WH_A
      const xferCreate = await createStockTransfer(
        makeRequest('http://localhost/api/stock-transfers', 'POST', {
          fromWarehouseId: WH_B1,
          toWarehouseId: WH_A,
          items: [{ itemId: ITEM_ID, quantity: 3 }],
        })
      )
      expect(xferCreate.status).toBe(200)
      const xfer = (await xferCreate.json()) as { id: string }

      expect(
        (
          await updateStockTransfer(
            makeRequest(`http://localhost/api/stock-transfers/${xfer.id}`, 'PUT', { action: 'submit_for_approval' }),
            idParams(xfer.id)
          )
        ).status
      ).toBe(200)
      expect(
        (
          await updateStockTransfer(
            makeRequest(`http://localhost/api/stock-transfers/${xfer.id}`, 'PUT', { action: 'approve' }),
            idParams(xfer.id)
          )
        ).status
      ).toBe(200)
      expect(
        (
          await updateStockTransfer(
            makeRequest(`http://localhost/api/stock-transfers/${xfer.id}`, 'PUT', { action: 'ship' }),
            idParams(xfer.id)
          )
        ).status
      ).toBe(200)

      // 2. Prepare confirmed PO + received Purchase Receipt on WH_B1
      const poRes = mustRespond(
        await createPurchaseOrder(
          makeRequest('http://localhost/api/purchase-orders', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_B1,
            items: [{ itemId: ITEM_ID, itemName: 'Menu / Part Item', quantity: 4, unitPrice: 5 }],
          })
        )
      )
      expect(poRes.status).toBe(200)
      const po = (await poRes.json()) as { id: string }
      expect(
        mustRespond(
          await updatePurchaseOrder(
            makeRequest(`http://localhost/api/purchase-orders/${po.id}`, 'PUT', { status: 'submitted' }),
            idParams(po.id)
          )
        ).status
      ).toBe(200)
      expect(
        mustRespond(
          await updatePurchaseOrder(
            makeRequest(`http://localhost/api/purchase-orders/${po.id}`, 'PUT', { status: 'confirmed' }),
            idParams(po.id)
          )
        ).status
      ).toBe(200)
      const [poItem] = await withoutTenant((tx) =>
        tx.select().from(schema.purchaseOrderItems).where(eq(schema.purchaseOrderItems.purchaseOrderId, po.id))
      )
      const receiveRes = mustRespond(
        await receivePurchaseOrder(
          makeRequest(`http://localhost/api/purchase-orders/${po.id}/receive`, 'POST', {
            updateStock: true,
            items: [{ itemId: poItem.id, receivedQuantity: 4 }],
          }),
          idParams(po.id)
        )
      )
      expect(receiveRes.status).toBe(200)
      const { receiptId } = (await receiveRes.json()) as { receiptId: string }

      // 3. Prepare invoiced Work Order with parts on WH_B1
      const woRes = await createWorkOrder(
        makeRequest('http://localhost/api/work-orders', 'POST', {
          customerId: CUSTOMER_ID,
          vehicleId: VEHICLE_ID,
          odometerIn: 1000,
          warehouseId: WH_B1,
          services: [{ serviceTypeId: SERVICE_TYPE_ID, hours: 1, rate: 20 }],
          parts: [{ itemId: ITEM_ID, quantity: 2, unitPrice: 12 }],
        })
      )
      expect(woRes.status).toBe(200)
      const wo = (await woRes.json()) as { id: string }

      // Fix round 2, P1-2: the cash of the invoice is taken in the open
      // shift of the cashier in the branch of the work order.
      const invoiceShift = await openShiftViaApi(PROFILE_B1)

      const invRes = await invoiceWorkOrder(
        makeRequest(`http://localhost/api/work-orders/${wo.id}/invoice`, 'POST', {
          paymentMethod: 'cash',
          paidAmount: 44,
        }),
        idParams(wo.id)
      )
      expect(invRes.status).toBe(200)

      // The shift is closed before the branch is deactivated: a branch that
      // still has an open shift cannot be deactivated.
      await withoutTenant((tx) =>
        tx
          .update(schema.posOpeningEntries)
          .set({ status: 'closed' })
          .where(eq(schema.posOpeningEntries.id, invoiceShift.id))
      )

      // 4. Prepare submitted Purchase on WH_B1
      const purchCreate = mustRespond(
        await createPurchase(
          makeRequest('http://localhost/api/purchases', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_B1,
            items: [{ itemId: ITEM_ID, itemName: 'Menu / Part Item', quantity: 5, unitPrice: 5 }],
          })
        )
      )
      expect(purchCreate.status).toBe(200)
      const purch = (await purchCreate.json()) as { id: string }

      const purchSubmit = mustRespond(
        await updatePurchase(
          makeRequest(`http://localhost/api/purchases/${purch.id}`, 'PUT', { status: 'pending' }),
          idParams(purch.id)
        )
      )
      expect(purchSubmit.status).toBe(200)
      const [purchItem] = await withoutTenant((tx) =>
        tx.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.purchaseId, purch.id))
      )

      // Deactivate BRANCH_B
      const deactRes = await updateBranch(
        makeRequest(`http://localhost/api/branches/${BRANCH_B}`, 'PATCH', { deactivate: true }),
        idParams(BRANCH_B)
      )
      expect(deactRes.status).toBe(200)
      const [deactivatedBranch] = await withoutTenant((tx) =>
        tx.select().from(schema.branches).where(eq(schema.branches.id, BRANCH_B))
      )
      expect(deactivatedBranch.isActive).toBe(false)

      // (a) Cancel in-transit transfer -> 200
      const cancelXferRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${xfer.id}`, 'PUT', {
          action: 'cancel',
          cancellationReason: 'Branch closed before arrival',
        }),
        idParams(xfer.id)
      )
      expect(cancelXferRes.status).toBe(200)
      const cancelXferMovs = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.referenceId, xfer.id),
              eq(schema.stockMovements.referenceType, 'stock_transfer_cancelled')
            )
          )
      )
      expect(cancelXferMovs).toHaveLength(1)
      expect(cancelXferMovs[0].branchId).toBe(BRANCH_B)

      // (b) Delete purchase receipt -> 200
      const delReceiptRes = mustRespond(
        await deletePurchaseReceipt(
          makeRequest(`http://localhost/api/purchase-receipts/${receiptId}`, 'DELETE', {
            cancellationReason: 'Reverse historical GRN',
          }),
          idParams(receiptId)
        )
      )
      expect(delReceiptRes.status).toBe(200)
      const receiptMovs = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.referenceId, receiptId),
              eq(schema.stockMovements.referenceType, 'purchase_receipt_cancel')
            )
          )
      )
      expect(receiptMovs).toHaveLength(1)
      expect(receiptMovs[0].branchId).toBe(BRANCH_B)

      // (c) Cancel invoiced work order with parts -> 200
      const cancelWoRes = await updateWorkOrder(
        makeRequest(`http://localhost/api/work-orders/${wo.id}`, 'PUT', {
          status: 'cancelled',
          cancellationReason: 'Cancel historical WO',
        }),
        idParams(wo.id)
      )
      expect(cancelWoRes.status).toBe(200)
      const woMovs = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.referenceId, wo.id),
              eq(schema.stockMovements.referenceType, 'work_order_cancelled')
            )
          )
      )
      expect(woMovs).toHaveLength(1)
      expect(woMovs[0].branchId).toBe(BRANCH_B)

      // (d) Return historical purchase -> 201
      const returnPurchRes = mustRespond(
        await returnPurchase(
          makeRequest(`http://localhost/api/purchases/${purch.id}/return`, 'POST', {
            items: [{ purchaseItemId: purchItem.id, returnQuantity: 2 }],
            returnReason: 'defective',
            reason: 'Return after branch closed',
          }),
          idParams(purch.id)
        )
      )
      expect(returnPurchRes.status).toBe(201)
      const retPurch = (await returnPurchRes.json()) as { id: string; branchId: string | null }
      expect(retPurch.branchId).toBe(BRANCH_B)

      // (e) New purchase on deactivated branch is refused (409 BRANCH_INACTIVE)
      const newPurchRes = mustRespond(
        await createPurchase(
          makeRequest('http://localhost/api/purchases', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_B1,
            items: [{ itemId: ITEM_ID, itemName: 'Menu / Part Item', quantity: 1, unitPrice: 5 }],
          })
        )
      )
      expect(newPurchRes.status).toBe(409)
      expect(await newPurchRes.json()).toMatchObject({ reason: 'BRANCH_INACTIVE' })
    })
  })

  // ==================== 6. POS PROFILE DEACTIVATION ====================

  describe('6. POS profile deactivation guard', () => {
    it('refuses deactivating a POS profile with an open shift (409) and keeps the profile active', async () => {
      await openShiftViaApi(PROFILE_B1)

      const res = await updatePosProfile(
        makeRequest(`http://localhost/api/pos-profiles/${PROFILE_B1}`, 'PUT', {
          status: 'inactive',
        }),
        idParams(PROFILE_B1)
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ reason: 'PROFILE_HAS_OPEN_SHIFT' })

      const [profileRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, PROFILE_B1))
      )
      expect(profileRow.status).toBe('active')
    })
  })
})
