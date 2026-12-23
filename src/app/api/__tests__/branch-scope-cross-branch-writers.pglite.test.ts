/** @jest-environment node */

/**
 * Station 1.9b.iii (B28, section 6.6):
 * Cross-branch writer flows under operational branch RLS:
 * - Appointment in B converted to work order: refused (404) for A-scoped, succeeds for B-scoped.
 * - Insurance estimate linked to warehouse in B converted to work order: refused (403) for A-scoped, succeeds for B-scoped.
 * - Purchase order in B receive & create-invoice: refused (404) for A-scoped, succeeds for B-scoped (valid current PO).
 * - Unstructured legacy purchase order in B: create-invoice refused (400 UOM_SNAPSHOT_INVALID) after legacy receive.
 * - Purchase in B return: refused (404) for A-scoped, succeeds for B-scoped.
 * - Stock transfer A -> B: receive succeeds for B-scoped; cancel succeeds for A-scoped or B-scoped;
 *   approve/ship refused (403 BRANCH_OUT_OF_SCOPE) for B-scoped; C-scoped gets 404.
 * - Sale in A with a cross-branch return in B: voiding the sale in A succeeds via `withScopeElevated`.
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

jest.mock('@/lib/auth/resolve-user', () => ({
  resolveUserId: jest.fn(),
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

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postPurchaseToGL: jest.fn(async () => {}),
  postStockTransferToGL: jest.fn(async () => {}),
  postVoidToGL: jest.fn(async () => {}),
}))

jest.mock('@/lib/accounting/gl', () => ({
  reverseGLEntries: jest.fn(async () => {}),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resolveUserId } from '@/lib/auth/resolve-user'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PUT as putAppointment } from '@/app/api/appointments/[id]/route'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import { POST as createPurchaseOrder } from '@/app/api/purchase-orders/route'
import { PUT as updatePurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { POST as createPoInvoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { POST as receivePo } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as returnPurchase } from '@/app/api/purchases/[id]/return/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { PUT as putStockTransfer } from '@/app/api/stock-transfers/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockResolveUserId = resolveUserId as jest.Mock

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

const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666662'
const VEHICLE_ID = '66666666-6666-4666-8666-666666666663'
const SERVICE_TYPE_ID = '66666666-6666-4666-8666-666666666664'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'

const APPT_B = 'b1000000-0000-4000-8000-000000000002'
const EST_B = 'b2000000-0000-4000-8000-000000000002'
const PO_B = 'b3000000-0000-4000-8000-000000000002'
const PO_ITEM_B = 'b3000000-0000-4000-8000-000000000012'
const PURCH_B = 'b4000000-0000-4000-8000-000000000002'
const PURCH_ITEM_B = 'b4000000-0000-4000-8000-000000000012'
const ST_AB_RECV = 'b5000000-0000-4000-8000-000000000001'
const ST_AB_PEND = 'b5000000-0000-4000-8000-000000000002'
const SALE_A = 'b6000000-0000-4000-8000-000000000001'
const RETURN_B = 'b6000000-0000-4000-8000-000000000002'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@cbw.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'cbw-test',
      tenantName: 'CBW Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
  mockResolveUserId.mockResolvedValue(userId)
}

function makeReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Station 1.9b.iii (B28): cross-branch writer authorization under operational RLS (PGlite)', () => {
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
        name: 'CBW Co',
        slug: 'cbw-test',
        email: 'owner@cbw.test',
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
        { id: BRANCH_C, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch C', code: 'BR-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
        { id: WH_C, tenantId: TENANT_ID, branchId: BRANCH_C, name: 'WH C', code: 'WH-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@cbw.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@cbw.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: USER_B, tenantId: TENANT_ID, email: 'b@cbw.test', passwordHash: 'h', fullName: 'Mgr B', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: USER_C, tenantId: TENANT_ID, email: 'c@cbw.test', passwordHash: 'h', fullName: 'Mgr C', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: USER_A, branchId: BRANCH_A, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: USER_B, branchId: BRANCH_B, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: USER_C, branchId: BRANCH_C, createdBy: OWNER_ID },
      ])
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'CBW Supplier',
      })
      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'CBW Customer',
      })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        customerId: CUSTOMER_ID,
        make: 'Toyota',
        model: 'Camry',
        licensePlate: 'ABC-123',
      })
      await tx.insert(schema.serviceTypes).values({
        id: SERVICE_TYPE_ID,
        tenantId: TENANT_ID,
        name: 'Oil Change',
        defaultHours: '1.00',
        defaultRate: '20.000',
      })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Oil Filter',
        sellingPrice: '10.000',
        costPrice: '5.000',
        trackStock: true,
      })
      await tx.insert(schema.warehouseStock).values([
        { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_ID, currentStock: '20.000', minStock: '0' },
        { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_ID, currentStock: '20.000', minStock: '0' },
      ])

      await tx.insert(schema.appointments).values({
        id: APPT_B,
        tenantId: TENANT_ID,
        customerId: CUSTOMER_ID,
        vehicleId: VEHICLE_ID,
        serviceTypeId: SERVICE_TYPE_ID,
        scheduledDate: '2026-12-20',
        scheduledTime: '14:00',
        status: 'confirmed',
        branchId: BRANCH_B,
      })

      await tx.insert(schema.insuranceEstimates).values({
        id: EST_B,
        tenantId: TENANT_ID,
        estimateNo: 'EST-0001',
        estimateType: 'direct',
        customerId: CUSTOMER_ID,
        vehicleId: VEHICLE_ID,
        warehouseId: WH_B,
        status: 'draft',
        originalSubtotal: '20.000',
        originalTotal: '20.000',
      })
      await tx.insert(schema.insuranceEstimateItems).values({
        tenantId: TENANT_ID,
        estimateId: EST_B,
        itemType: 'service',
        serviceTypeId: SERVICE_TYPE_ID,
        description: 'Oil Change',
        hours: '1.00',
        rate: '20.000',
        originalAmount: '20.000',
        status: 'approved',
        approvedAmount: '20.000',
      })

      await tx.insert(schema.purchaseOrders).values({
        id: PO_B,
        tenantId: TENANT_ID,
        orderNo: 'PO-20261210-701',
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
        branchId: BRANCH_B,
        status: 'confirmed',
        subtotal: '10.000',
        total: '10.000',
      })
      await tx.insert(schema.purchaseOrderItems).values({
        id: PO_ITEM_B,
        tenantId: TENANT_ID,
        purchaseOrderId: PO_B,
        itemId: ITEM_ID,
        itemName: 'Oil Filter',
        quantity: '2.000',
        receivedQuantity: '0.000',
        unitPrice: '5.000',
        total: '10.000',
      })

      await tx.insert(schema.purchases).values({
        id: PURCH_B,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-20261210-701',
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
        branchId: BRANCH_B,
        status: 'pending',
        subtotal: '10.000',
        total: '10.000',
      })
      await tx.insert(schema.purchaseItems).values({
        id: PURCH_ITEM_B,
        tenantId: TENANT_ID,
        purchaseId: PURCH_B,
        itemId: ITEM_ID,
        itemName: 'Oil Filter',
        quantity: '2.000',
        unitPrice: '5.000',
        total: '10.000',
      })

      await tx.insert(schema.stockTransfers).values([
        {
          id: ST_AB_RECV,
          tenantId: TENANT_ID,
          transferNo: 'ST202600701',
          fromWarehouseId: WH_A,
          toWarehouseId: WH_B,
          fromBranchId: BRANCH_A,
          toBranchId: BRANCH_B,
          status: 'in_transit',
        },
        {
          id: ST_AB_PEND,
          tenantId: TENANT_ID,
          transferNo: 'ST202600702',
          fromWarehouseId: WH_A,
          toWarehouseId: WH_B,
          fromBranchId: BRANCH_A,
          toBranchId: BRANCH_B,
          status: 'pending_approval',
        },
      ])
      await tx.insert(schema.stockTransferItems).values([
        { tenantId: TENANT_ID, transferId: ST_AB_RECV, itemId: ITEM_ID, quantity: '2.000', receivedQuantity: '0.000' },
        { tenantId: TENANT_ID, transferId: ST_AB_PEND, itemId: ITEM_ID, quantity: '1.000', receivedQuantity: '0.000' },
      ])

      await tx.insert(schema.sales).values([
        {
          id: SALE_A,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-000701',
          branchId: BRANCH_A,
          warehouseId: WH_A,
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '10.000',
          status: 'completed',
          isReturn: false,
        },
        {
          id: RETURN_B,
          tenantId: TENANT_ID,
          invoiceNo: 'RTN-000701',
          branchId: BRANCH_B,
          warehouseId: WH_B,
          subtotal: '-5.000',
          total: '-5.000',
          paidAmount: '-5.000',
          status: 'completed',
          isReturn: true,
          originalBranchId: BRANCH_A,
          returnAgainst: SALE_A,
        },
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

  it('appointment -> work order conversion is refused for A-scoped (404) and succeeds for B-scoped', async () => {
    actAs(USER_A, 'manager')
    const denied = await putAppointment(
      makeReq(`http://localhost/api/appointments/${APPT_B}`, 'PUT', {
        status: 'arrived',
        createWorkOrder: true,
        warehouseId: WH_B,
      }),
      { params: Promise.resolve({ id: APPT_B }) }
    )
    expect(denied).toBeDefined()
    expect(denied!.status).toBe(404)

    actAs(USER_B, 'manager')
    const allowed = await putAppointment(
      makeReq(`http://localhost/api/appointments/${APPT_B}`, 'PUT', {
        status: 'arrived',
        createWorkOrder: true,
        warehouseId: WH_B,
      }),
      { params: Promise.resolve({ id: APPT_B }) }
    )
    expect(allowed).toBeDefined()
    expect(allowed!.status).toBe(200)
    const body = (await allowed!.json()) as { workOrder?: { id: string }; appointment?: { workOrderId?: string } }
    expect(body.workOrder?.id).toBeTruthy()
    expect(body.appointment?.workOrderId).toBe(body.workOrder?.id)
  })

  it('insurance estimate -> work order conversion is refused for A-scoped (403) and succeeds for B-scoped', async () => {
    actAs(USER_A, 'manager')
    const denied = await convertEstimate(
      makeReq(`http://localhost/api/insurance-estimates/${EST_B}/convert`, 'POST', {}),
      { params: Promise.resolve({ id: EST_B }) }
    )
    expect(denied.status).toBe(403)
    expect(await denied.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    actAs(USER_B, 'manager')
    const allowed = await convertEstimate(
      makeReq(`http://localhost/api/insurance-estimates/${EST_B}/convert`, 'POST', {}),
      { params: Promise.resolve({ id: EST_B }) }
    )
    expect(allowed.status).toBe(200)
  })

  it('purchase order receive and create-invoice are refused for A-scoped (404) and succeed for B-scoped', async () => {
    // Create and confirm a valid current PO in Branch B via the real routes
    // so it carries the item unit snapshot and frozen ordered components.
    actAs(USER_B, 'manager')
    const createRes = await createPurchaseOrder(
      makeReq('http://localhost/api/purchase-orders', 'POST', {
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
        items: [{ itemId: ITEM_ID, itemName: 'Oil Filter', quantity: 2, unitPrice: 5 }],
      })
    )
    if (!createRes) throw new Error('Expected createPurchaseOrder to return a response')
    expect(createRes.status).toBe(200)
    const createdPo = (await createRes.json()) as {
      id: string
      tenantId: string
      branchId: string | null
      warehouseId: string
    }
    expect(createdPo.tenantId).toBe(TENANT_ID)
    expect(createdPo.branchId).toBe(BRANCH_B)
    expect(createdPo.warehouseId).toBe(WH_B)

    const submitRes = await updatePurchaseOrder(
      makeReq(`http://localhost/api/purchase-orders/${createdPo.id}`, 'PUT', { status: 'submitted' }),
      { params: Promise.resolve({ id: createdPo.id }) }
    )
    if (!submitRes) throw new Error('Expected updatePurchaseOrder (submitted) to return a response')
    expect(submitRes.status).toBe(200)

    const confirmRes = await updatePurchaseOrder(
      makeReq(`http://localhost/api/purchase-orders/${createdPo.id}`, 'PUT', { status: 'confirmed' }),
      { params: Promise.resolve({ id: createdPo.id }) }
    )
    if (!confirmRes) throw new Error('Expected updatePurchaseOrder (confirmed) to return a response')
    expect(confirmRes.status).toBe(200)

    const [createdPoItem] = await withoutTenant((tx) =>
      tx
        .select({ id: schema.purchaseOrderItems.id })
        .from(schema.purchaseOrderItems)
        .where(
          and(
            eq(schema.purchaseOrderItems.tenantId, TENANT_ID),
            eq(schema.purchaseOrderItems.purchaseOrderId, createdPo.id)
          )
        )
    )
    expect(createdPoItem).toBeDefined()

    actAs(USER_A, 'manager')
    const deniedRecv = await receivePo(
      makeReq(`http://localhost/api/purchase-orders/${createdPo.id}/receive`, 'POST', {
        items: [{ itemId: createdPoItem.id, receivedQuantity: 1 }],
      }),
      { params: Promise.resolve({ id: createdPo.id }) }
    )
    expect(deniedRecv).toBeDefined()
    expect(deniedRecv!.status).toBe(404)

    const deniedInv = await createPoInvoice(
      makeReq(`http://localhost/api/purchase-orders/${createdPo.id}/create-invoice`, 'POST', {
        updateStock: false,
      }),
      { params: Promise.resolve({ id: createdPo.id }) }
    )
    expect(deniedInv).toBeDefined()
    expect(deniedInv!.status).toBe(404)

    actAs(USER_B, 'manager')
    const allowedRecv = await receivePo(
      makeReq(`http://localhost/api/purchase-orders/${createdPo.id}/receive`, 'POST', {
        items: [{ itemId: createdPoItem.id, receivedQuantity: 1 }],
      }),
      { params: Promise.resolve({ id: createdPo.id }) }
    )
    expect(allowedRecv).toBeDefined()
    expect(allowedRecv!.status).toBe(200)
    const recvBody = (await allowedRecv!.json()) as {
      receiptId?: string
      status?: string
      receivedItems?: Array<{
        id: string
        baseQuantityAccepted: string | null
        acceptedValue: string | null
      }>
    }
    expect(recvBody.receiptId).toBeTruthy()
    expect(recvBody.status).toBe('partially_received')
    expect(recvBody.receivedItems).toHaveLength(1)
    expect(recvBody.receivedItems![0].baseQuantityAccepted).toBe('1.000')
    expect(recvBody.receivedItems![0].acceptedValue).toBe('5.000')

    const allowedInv = await createPoInvoice(
      makeReq(`http://localhost/api/purchase-orders/${createdPo.id}/create-invoice`, 'POST', {
        updateStock: false,
      }),
      { params: Promise.resolve({ id: createdPo.id }) }
    )
    expect(allowedInv).toBeDefined()
    expect(allowedInv!.status).toBe(200)
    const invBody = (await allowedInv!.json()) as {
      purchase?: {
        id: string
        tenantId: string
        branchId: string
        warehouseId: string
        purchaseOrderId: string | null
        total: string
      }
    }
    expect(invBody.purchase?.id).toBeTruthy()
    expect(invBody.purchase?.tenantId).toBe(TENANT_ID)
    expect(invBody.purchase?.branchId).toBe(BRANCH_B)
    expect(invBody.purchase?.warehouseId).toBe(WH_B)
    expect(invBody.purchase?.purchaseOrderId).toBe(createdPo.id)
    expect(invBody.purchase?.total).toBe('5.000')

    const { receipts, receiptItems, poPurchases, invItems } = await withoutTenant(async (tx) => {
      const receiptRows = await tx
        .select({
          id: schema.purchaseReceipts.id,
          tenantId: schema.purchaseReceipts.tenantId,
          warehouseId: schema.purchaseReceipts.warehouseId,
          status: schema.purchaseReceipts.status,
        })
        .from(schema.purchaseReceipts)
        .where(
          and(
            eq(schema.purchaseReceipts.tenantId, TENANT_ID),
            eq(schema.purchaseReceipts.purchaseOrderId, createdPo.id)
          )
        )
      const receiptItemRows = await tx
        .select({
          id: schema.purchaseReceiptItems.id,
          baseQuantityAccepted: schema.purchaseReceiptItems.baseQuantityAccepted,
          acceptedValue: schema.purchaseReceiptItems.acceptedValue,
          stockPosted: schema.purchaseReceiptItems.stockPosted,
        })
        .from(schema.purchaseReceiptItems)
        .where(
          and(
            eq(schema.purchaseReceiptItems.tenantId, TENANT_ID),
            eq(schema.purchaseReceiptItems.receiptId, recvBody.receiptId!)
          )
        )
      const purchaseRows = await tx
        .select({ id: schema.purchases.id })
        .from(schema.purchases)
        .where(
          and(
            eq(schema.purchases.tenantId, TENANT_ID),
            eq(schema.purchases.purchaseOrderId, createdPo.id)
          )
        )
      const invoiceItemRows = await tx
        .select({
          purchaseOrderItemId: schema.purchaseItems.purchaseOrderItemId,
          purchaseReceiptItemId: schema.purchaseItems.purchaseReceiptItemId,
          quantity: schema.purchaseItems.quantity,
          baseQuantity: schema.purchaseItems.baseQuantity,
          total: schema.purchaseItems.total,
          stockPosted: schema.purchaseItems.stockPosted,
        })
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.tenantId, TENANT_ID),
            eq(schema.purchaseItems.purchaseId, invBody.purchase!.id)
          )
        )
      return {
        receipts: receiptRows,
        receiptItems: receiptItemRows,
        poPurchases: purchaseRows,
        invItems: invoiceItemRows,
      }
    })

    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({
      id: recvBody.receiptId,
      tenantId: TENANT_ID,
      warehouseId: WH_B,
      status: 'completed',
    })
    expect(receiptItems).toHaveLength(1)
    expect(receiptItems[0]).toMatchObject({
      baseQuantityAccepted: '1.000',
      acceptedValue: '5.000',
      stockPosted: false,
    })
    expect(poPurchases).toHaveLength(1)
    expect(invItems).toHaveLength(1)
    expect(invItems[0]).toMatchObject({
      purchaseOrderItemId: createdPoItem.id,
      purchaseReceiptItemId: receiptItems[0].id,
      quantity: '1.000',
      baseQuantity: '1.000',
      total: '5.000',
      stockPosted: false,
    })
  })

  // Spec 018 plan.md §1.6 (line 476): an unkeyed invoice on a legacy PO whose
  // receipt lacks unit snapshot, component evidence, and stock_posted flag must
  // be refused with 400 UOM_SNAPSHOT_INVALID rather than inferring entitlement.
  it('unstructured legacy purchase order in B refuses create-invoice after legacy receive (400 UOM_SNAPSHOT_INVALID)', async () => {
    actAs(USER_B, 'manager')
    const { purchasesBefore, movementsBefore } = await withoutTenant(async (tx) => {
      const purchaseRows = await tx
        .select({ id: schema.purchases.id })
        .from(schema.purchases)
        .where(
          and(
            eq(schema.purchases.tenantId, TENANT_ID),
            eq(schema.purchases.purchaseOrderId, PO_B)
          )
        )
      const movementRows = await tx
        .select({ id: schema.stockMovements.id })
        .from(schema.stockMovements)
        .where(eq(schema.stockMovements.tenantId, TENANT_ID))
      return { purchasesBefore: purchaseRows, movementsBefore: movementRows }
    })
    expect(purchasesBefore).toHaveLength(0)

    const legacyRecv = await receivePo(
      makeReq(`http://localhost/api/purchase-orders/${PO_B}/receive`, 'POST', {
        items: [{ itemId: PO_ITEM_B, receivedQuantity: 1 }],
      }),
      { params: Promise.resolve({ id: PO_B }) }
    )
    expect(legacyRecv).toBeDefined()
    expect(legacyRecv!.status).toBe(200)

    const { legacyReceiptItems, movementsAfterRecv } = await withoutTenant(async (tx) => {
      const receiptItemRows = await tx
        .select({
          baseQuantityAccepted: schema.purchaseReceiptItems.baseQuantityAccepted,
          acceptedComponents: schema.purchaseReceiptItems.acceptedComponents,
          stockPosted: schema.purchaseReceiptItems.stockPosted,
        })
        .from(schema.purchaseReceiptItems)
        .where(
          and(
            eq(schema.purchaseReceiptItems.tenantId, TENANT_ID),
            eq(schema.purchaseReceiptItems.purchaseOrderItemId, PO_ITEM_B)
          )
        )
      const movementRows = await tx
        .select({ id: schema.stockMovements.id })
        .from(schema.stockMovements)
        .where(eq(schema.stockMovements.tenantId, TENANT_ID))
      return { legacyReceiptItems: receiptItemRows, movementsAfterRecv: movementRows }
    })
    expect(legacyReceiptItems).toHaveLength(1)
    expect(legacyReceiptItems[0]).toMatchObject({
      baseQuantityAccepted: null,
      acceptedComponents: null,
      stockPosted: null,
    })
    expect(movementsAfterRecv).toHaveLength(movementsBefore.length)

    const legacyInv = await createPoInvoice(
      makeReq(`http://localhost/api/purchase-orders/${PO_B}/create-invoice`, 'POST', {
        updateStock: false,
      }),
      { params: Promise.resolve({ id: PO_B }) }
    )
    expect(legacyInv).toBeDefined()
    expect(legacyInv!.status).toBe(400)
    const errorBody = (await legacyInv!.json()) as { code?: string; error?: string }
    expect(errorBody.code).toBe('UOM_SNAPSHOT_INVALID')
    expect(errorBody.error).toEqual(expect.any(String))

    const { purchasesAfter, purchaseItemsAfter, movementsAfterInv, poAfter } = await withoutTenant(async (tx) => {
      const purchaseRows = await tx
        .select({ id: schema.purchases.id })
        .from(schema.purchases)
        .where(
          and(
            eq(schema.purchases.tenantId, TENANT_ID),
            eq(schema.purchases.purchaseOrderId, PO_B)
          )
        )
      const purchaseItemRows = await tx
        .select({ id: schema.purchaseItems.id })
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.tenantId, TENANT_ID),
            eq(schema.purchaseItems.purchaseOrderItemId, PO_ITEM_B)
          )
        )
      const movementRows = await tx
        .select({ id: schema.stockMovements.id })
        .from(schema.stockMovements)
        .where(eq(schema.stockMovements.tenantId, TENANT_ID))
      const poRows = await tx
        .select({ status: schema.purchaseOrders.status })
        .from(schema.purchaseOrders)
        .where(
          and(
            eq(schema.purchaseOrders.tenantId, TENANT_ID),
            eq(schema.purchaseOrders.id, PO_B)
          )
        )
      return {
        purchasesAfter: purchaseRows,
        purchaseItemsAfter: purchaseItemRows,
        movementsAfterInv: movementRows,
        poAfter: poRows,
      }
    })
    expect(purchasesAfter).toHaveLength(0)
    expect(purchaseItemsAfter).toHaveLength(0)
    expect(movementsAfterInv).toHaveLength(movementsBefore.length)
    expect(poAfter[0].status).toBe('partially_received')
  })

  it('purchase return on Branch B invoice is refused for A-scoped (404) and succeeds for B-scoped', async () => {
    actAs(USER_A, 'manager')
    const denied = await returnPurchase(
      makeReq(`http://localhost/api/purchases/${PURCH_B}/return`, 'POST', {
        items: [{ purchaseItemId: PURCH_ITEM_B, returnQuantity: 1 }],
        returnReason: 'defective',
      }),
      { params: Promise.resolve({ id: PURCH_B }) }
    )
    expect(denied).toBeDefined()
    expect(denied!.status).toBe(404)

    actAs(USER_B, 'manager')
    const allowed = await returnPurchase(
      makeReq(`http://localhost/api/purchases/${PURCH_B}/return`, 'POST', {
        items: [{ purchaseItemId: PURCH_ITEM_B, returnQuantity: 1 }],
        returnReason: 'defective',
      }),
      { params: Promise.resolve({ id: PURCH_B }) }
    )
    expect(allowed).toBeDefined()
    expect(allowed!.status).toBe(201)
  })

  it('stock transfer A->B: C gets 404, B cannot approve source A (403), B can receive, A can cancel', async () => {
    // C-scoped gets 404 on A->B transfer
    actAs(USER_C, 'manager')
    const deniedC = await putStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_AB_RECV}`, 'PUT', {
        action: 'receive',
      }),
      { params: Promise.resolve({ id: ST_AB_RECV }) }
    )
    expect(deniedC.status).toBe(404)

    // B-scoped cannot approve transfer leaving Branch A (source)
    actAs(USER_B, 'manager')
    const deniedApprove = await putStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_AB_PEND}`, 'PUT', {
        action: 'approve',
      }),
      { params: Promise.resolve({ id: ST_AB_PEND }) }
    )
    expect(deniedApprove.status).toBe(403)
    expect(await deniedApprove.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    // B-scoped CAN receive in-transit transfer arriving at Branch B
    const allowedReceive = await putStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_AB_RECV}`, 'PUT', {
        action: 'receive',
      }),
      { params: Promise.resolve({ id: ST_AB_RECV }) }
    )
    expect(allowedReceive.status).toBe(200)

    // A-scoped CAN cancel pending transfer leaving Branch A
    actAs(USER_A, 'manager')
    const allowedCancel = await putStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_AB_PEND}`, 'PUT', {
        action: 'cancel',
        cancellationReason: 'No longer needed',
      }),
      { params: Promise.resolve({ id: ST_AB_PEND }) }
    )
    expect(allowedCancel.status).toBe(200)
  })

  // Station 3.4, owner decision D5 (2026-12-10): a sale with any active
  // return can never be voided. The void path reads the returns across
  // branches (withScopeElevated), so the return posted in Branch B is found
  // and the void of the Branch A sale is refused with nothing written.
  it('refuses voiding a Branch A sale when a return exists in Branch B (cross-branch read, D5)', async () => {
    actAs(USER_A, 'manager')
    const res = await voidSale(
      makeReq(`http://localhost/api/sales/${SALE_A}`, 'PUT', {
        status: 'void',
        cancellationReason: 'Void after cross-branch return check',
      }),
      { params: Promise.resolve({ id: SALE_A }) }
    )
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('SALE_HAS_ACTIVE_RETURN')

    const [kept] = await withoutTenant((tx) =>
      tx.select({ status: schema.sales.status }).from(schema.sales).where(eq(schema.sales.id, SALE_A))
    )
    expect(kept.status).not.toBe('void')
  })
})
