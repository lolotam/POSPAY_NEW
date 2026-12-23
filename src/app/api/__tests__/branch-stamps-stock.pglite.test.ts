/** @jest-environment node */

/**
 * Station 1.8 dispatch 3 (commit 29fcbe5):
 * Branch stamps and guards across purchasing, stock transfers, stock adjustments,
 * stock takes, work orders, estimate conversion, and appointments against an
 * in-process PGlite database with RLS.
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
  checkPurchaseAnomalies: jest.fn(),
  checkStockAnomalies: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditPurchaseIntegrity: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createPurchaseOrder } from '@/app/api/purchase-orders/route'
import { PUT as updatePurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { POST as receivePurchaseOrder } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as createPurchase } from '@/app/api/purchases/route'
import { POST as createStockTransfer } from '@/app/api/stock-transfers/route'
import { PUT as updateStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { PATCH as patchBranchAssignments } from '@/app/api/branches/[id]/assignments/route'
import { POST as bulkStockAdjustment } from '@/app/api/stock-adjustments/bulk/route'
import { POST as completeStockTake } from '@/app/api/stock-takes/[id]/complete/route'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { POST as convertEstimateToWorkOrder } from '@/app/api/insurance-estimates/[id]/convert/route'
import { POST as createAppointment } from '@/app/api/appointments/route'
import { PUT as updateAppointment } from '@/app/api/appointments/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111112'
const USER_ID = '22222222-2222-4222-8222-222222222223'
const SUPPLIER_ID = '33333333-3333-4333-8333-333333333332'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444442'
const VEHICLE_ID = '55555555-5555-4555-8555-555555555552'
const SERVICE_TYPE_ID = '66666666-6666-4666-8666-666666666662'
const ITEM_ID = '77777777-7777-4777-8777-777777777772'

const ACT_DEFAULT = 'aaaa1111-1111-4111-8111-111111111112'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111111112'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222223'

const WH_A = 'cccc1111-1111-4111-8111-111111111112'
const WH_B = 'cccc2222-2222-4222-8222-222222222223'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner User',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'stock-branch-test',
      tenantName: 'Stock Branch Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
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
    await tx.delete(schema.appointments)
    await tx.delete(schema.insuranceEstimateItems)
    await tx.delete(schema.insuranceEstimates)
    await tx.delete(schema.workOrderServices)
    await tx.delete(schema.workOrderParts)
    await tx.delete(schema.workOrders)
    await tx.delete(schema.stockTakeItems)
    await tx.delete(schema.stockTakes)
    await tx.delete(schema.stockTransferItems)
    await tx.delete(schema.stockTransfers)
    await tx.delete(schema.itemCostHistory)
    await tx.delete(schema.serialNumberMovements)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.purchaseItems)
    await tx.delete(schema.purchaseReceiptItems)
    await tx.delete(schema.purchaseReceipts)
    await tx.delete(schema.purchases)
    await tx.delete(schema.purchaseOrderItems)
    await tx.delete(schema.purchaseOrders)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.activityLogs)

    await tx.insert(schema.activities).values({
      id: ACT_DEFAULT,
      tenantId: TENANT_ID,
      name: 'Workshop Main',
      businessType: 'auto_service',
      isDefault: true,
      isActive: true,
    })

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A,
        tenantId: TENANT_ID,
        activityId: ACT_DEFAULT,
        name: 'Branch A (Default)',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B,
        tenantId: TENANT_ID,
        activityId: ACT_DEFAULT,
        name: 'Branch B',
        code: 'BR-B',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      {
        id: WH_A,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        name: 'Warehouse A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_B,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'Warehouse B',
        code: 'WH-B',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouseStock).values([
      { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_ID, currentStock: '25', minStock: '0' },
      { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_ID, currentStock: '25', minStock: '0' },
    ])
  })
}

async function createConfirmedPo(warehouseId: string) {
  const createRes = mustRespond(
    await createPurchaseOrder(
      makeRequest('http://localhost/api/purchase-orders', 'POST', {
        supplierId: SUPPLIER_ID,
        warehouseId,
        items: [{ itemId: ITEM_ID, itemName: 'Oil Filter', quantity: 5, unitPrice: 4 }],
      })
    )
  )
  expect(createRes.status).toBe(200)
  const po = (await createRes.json()) as { id: string; branchId: string | null }

  const submitRes = mustRespond(
    await updatePurchaseOrder(
      makeRequest(`http://localhost/api/purchase-orders/${po.id}`, 'PUT', { status: 'submitted' }),
      idParams(po.id)
    )
  )
  expect(submitRes.status).toBe(200)

  const confirmRes = mustRespond(
    await updatePurchaseOrder(
      makeRequest(`http://localhost/api/purchase-orders/${po.id}`, 'PUT', { status: 'confirmed' }),
      idParams(po.id)
    )
  )
  expect(confirmRes.status).toBe(200)

  const poItems = await withoutTenant((tx) =>
    tx.select().from(schema.purchaseOrderItems).where(eq(schema.purchaseOrderItems.purchaseOrderId, po.id))
  )
  return { po, poItems }
}

describe('Station 1.8 dispatch 3: branch stamps on purchasing, stock, workshop, and appointments (PGlite)', () => {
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
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Stock Branch Test',
        slug: 'stock-branch-test',
        email: 'owner@example.com',
        businessType: 'auto_service',
        currency: 'KWD',
        timezone: 'UTC',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner User',
        role: 'owner',
      })

      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Parts Supplier',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Workshop Customer',
      })

      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        customerId: CUSTOMER_ID,
        make: 'Toyota',
        model: 'Camry',
        year: 2023,
        licensePlate: 'KWT-100',
      })

      await tx.insert(schema.serviceTypes).values({
        id: SERVICE_TYPE_ID,
        tenantId: TENANT_ID,
        name: 'Oil Service',
        defaultHours: '1.00',
        defaultRate: '15.000',
      })

      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Oil Filter',
        trackStock: true,
        costPrice: '0',
        sellingPrice: '8.000',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
    await seedBaseline()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 1. PURCHASING ====================

  describe('1. Purchasing and PO receiving', () => {
    it('purchase invoice referencing a PO of another branch returns 409 BRANCH_MISMATCH', async () => {
      const { po } = await createConfirmedPo(WH_A)
      expect(po.branchId).toBe(BRANCH_A)

      const res = mustRespond(
        await createPurchase(
          makeRequest('http://localhost/api/purchases', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_B,
            purchaseOrderId: po.id,
            items: [{ itemId: ITEM_ID, itemName: 'Oil Filter', quantity: 5, unitPrice: 4 }],
          })
        )
      )
      expect(res.status).toBe(409)
      const body = (await res.json()) as { reason?: string }
      expect(body.reason).toBe('BRANCH_MISMATCH')

      const purchaseRows = await withoutTenant((tx) =>
        tx.select().from(schema.purchases).where(eq(schema.purchases.tenantId, TENANT_ID))
      )
      expect(purchaseRows).toHaveLength(0)
    })

    it('PO receive stamps stock_movements with the PO branch', async () => {
      const { po, poItems } = await createConfirmedPo(WH_B)
      expect(po.branchId).toBe(BRANCH_B)

      const receiveRes = mustRespond(
        await receivePurchaseOrder(
          makeRequest(`http://localhost/api/purchase-orders/${po.id}/receive`, 'POST', {
            updateStock: true,
            items: [{ itemId: poItems[0].id, receivedQuantity: 3 }],
          }),
          idParams(po.id)
        )
      )
      expect(receiveRes.status).toBe(200)

      const movements = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.referenceId, po.id),
              eq(schema.stockMovements.referenceType, 'purchase_order_receive')
            )
          )
      )
      expect(movements).toHaveLength(1)
      expect(movements[0].branchId).toBe(BRANCH_B)
      expect(movements[0].warehouseId).toBe(WH_B)
    })
  })

  // ==================== 2. STOCK TRANSFERS ====================

  describe('2. Stock transfer endpoints, approval reservation, ship, and receive', () => {
    it('creates transfer with from/to stamps, reserves at source on approve, and stamps ship/receive movements with respective legs', async () => {
      const createRes = await createStockTransfer(
        makeRequest('http://localhost/api/stock-transfers', 'POST', {
          fromWarehouseId: WH_A,
          toWarehouseId: WH_B,
          items: [{ itemId: ITEM_ID, quantity: 4 }],
        })
      )
      expect(createRes.status).toBe(200)
      const transfer = (await createRes.json()) as {
        id: string
        fromBranchId: string | null
        toBranchId: string | null
      }
      expect(transfer.fromBranchId).toBe(BRANCH_A)
      expect(transfer.toBranchId).toBe(BRANCH_B)

      const submitRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transfer.id}`, 'PUT', {
          action: 'submit_for_approval',
        }),
        idParams(transfer.id)
      )
      expect(submitRes.status).toBe(200)

      const approveRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transfer.id}`, 'PUT', {
          action: 'approve',
        }),
        idParams(transfer.id)
      )
      expect(approveRes.status).toBe(200)

      const [reservedAfterApprove] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.warehouseStock)
          .where(and(eq(schema.warehouseStock.warehouseId, WH_A), eq(schema.warehouseStock.itemId, ITEM_ID)))
      )
      expect(parseFloat(reservedAfterApprove.reservedStock)).toBe(4)

      const shipRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transfer.id}`, 'PUT', { action: 'ship' }),
        idParams(transfer.id)
      )
      expect(shipRes.status).toBe(200)

      const receiveRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transfer.id}`, 'PUT', { action: 'receive' }),
        idParams(transfer.id)
      )
      expect(receiveRes.status).toBe(200)

      const movements = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.referenceId, transfer.id),
              eq(schema.stockMovements.referenceType, 'stock_transfer')
            )
          )
      )
      expect(movements).toHaveLength(2)

      const outLeg = movements.find((m) => m.type === 'out')!
      const inLeg = movements.find((m) => m.type === 'in')!
      expect(outLeg.warehouseId).toBe(WH_A)
      expect(outLeg.branchId).toBe(BRANCH_A)
      expect(inLeg.warehouseId).toBe(WH_B)
      expect(inLeg.branchId).toBe(BRANCH_B)
    })

    it('refuses transfer approve with 409 BRANCH_MISMATCH when source warehouse moved to another branch', async () => {
      const movableWhId = 'cccc9999-9999-4999-8999-999999999992'
      await withoutTenant(async (tx) => {
        await tx.insert(schema.warehouses).values({
          id: movableWhId,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          name: 'Movable Source WH',
          code: 'WH-MOV',
          isDefault: false,
          isActive: true,
        })
        await tx.insert(schema.warehouseStock).values({
          tenantId: TENANT_ID,
          warehouseId: movableWhId,
          itemId: ITEM_ID,
          currentStock: '10',
          reservedStock: '0',
          minStock: '0',
        })
      })

      const createRes = await createStockTransfer(
        makeRequest('http://localhost/api/stock-transfers', 'POST', {
          fromWarehouseId: movableWhId,
          toWarehouseId: WH_B,
          items: [{ itemId: ITEM_ID, quantity: 3 }],
        })
      )
      expect(createRes.status).toBe(200)
      const transfer = (await createRes.json()) as { id: string }

      const submitRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transfer.id}`, 'PUT', {
          action: 'submit_for_approval',
        }),
        idParams(transfer.id)
      )
      expect(submitRes.status).toBe(200)

      // Move source warehouse (has no movements or shifts) to Branch B
      const moveRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
          warehouseIds: [movableWhId],
          posProfileIds: [],
        }),
        idParams(BRANCH_B)
      )
      expect(moveRes.status).toBe(200)

      const approveRes = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transfer.id}`, 'PUT', {
          action: 'approve',
        }),
        idParams(transfer.id)
      )
      expect(approveRes.status).toBe(409)
      const body = (await approveRes.json()) as { reason?: string }
      expect(body.reason).toBe('BRANCH_MISMATCH')

      const [stockAfter] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.warehouseStock)
          .where(and(eq(schema.warehouseStock.warehouseId, movableWhId), eq(schema.warehouseStock.itemId, ITEM_ID)))
      )
      expect(parseFloat(stockAfter.reservedStock)).toBe(0)
    })
  })

  // ==================== 3. STOCK ADJUSTMENT & STOCK TAKE ====================

  describe('3. Stock adjustments and stock takes', () => {
    it('bulk stock adjustment stamps stock_movements with the warehouse branch', async () => {
      const res = mustRespond(
        await bulkStockAdjustment(
          makeRequest('http://localhost/api/stock-adjustments/bulk', 'POST', {
            warehouseId: WH_B,
            adjustments: [{ itemId: ITEM_ID, newQuantity: 22, reason: 'Physical recount' }],
          })
        )
      )
      expect(res.status).toBe(200)

      const movements = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.warehouseId, WH_B),
              eq(schema.stockMovements.referenceType, 'bulk_adjustment')
            )
          )
      )
      expect(movements).toHaveLength(1)
      expect(movements[0].branchId).toBe(BRANCH_B)
    })

    it('stock take completion stamps stock_movements with the stock-take warehouse branch', async () => {
      const stockTakeId = 'eeee1111-1111-4111-8111-111111111111'
      await withoutTenant(async (tx) => {
        await tx.insert(schema.stockTakes).values({
          id: stockTakeId,
          tenantId: TENANT_ID,
          countNo: 'SC-20261207-001',
          warehouseId: WH_B,
          status: 'in_progress',
          createdBy: USER_ID,
        })
        await tx.insert(schema.stockTakeItems).values({
          tenantId: TENANT_ID,
          stockTakeId,
          itemId: ITEM_ID,
          itemName: 'Oil Filter',
          expectedQuantity: '25',
          countedQuantity: '21',
          variance: '-4',
          costPrice: '0',
        })
      })

      const res = mustRespond(
        await completeStockTake(
          makeRequest(`http://localhost/api/stock-takes/${stockTakeId}/complete`, 'POST'),
          idParams(stockTakeId)
        )
      )
      expect(res.status).toBe(200)

      const movements = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.stockMovements)
          .where(
            and(
              eq(schema.stockMovements.referenceId, stockTakeId),
              eq(schema.stockMovements.referenceType, 'stock_take')
            )
          )
      )
      expect(movements).toHaveLength(1)
      expect(movements[0].warehouseId).toBe(WH_B)
      expect(movements[0].branchId).toBe(BRANCH_B)
    })
  })

  // ==================== 4. WORK ORDERS & APPOINTMENTS ====================

  describe('4. Work orders and appointments', () => {
    it('stamps work order from its own warehouse branch and falls back to default when estimate has no warehouse', async () => {
      const woRes = await createWorkOrder(
        makeRequest('http://localhost/api/work-orders', 'POST', {
          customerId: CUSTOMER_ID,
          vehicleId: VEHICLE_ID,
          odometerIn: 12000,
          warehouseId: WH_B,
          services: [{ serviceTypeId: SERVICE_TYPE_ID, hours: 1, rate: 15 }],
          parts: [],
        })
      )
      expect(woRes.status).toBe(200)
      const wo = (await woRes.json()) as { id: string; branchId: string | null }
      expect(wo.branchId).toBe(BRANCH_B)

      const estimateId = 'ffff1111-1111-4111-8111-111111111111'
      await withoutTenant(async (tx) => {
        await tx.insert(schema.insuranceEstimates).values({
          id: estimateId,
          tenantId: TENANT_ID,
          estimateNo: 'EST-0001',
          estimateType: 'direct',
          customerId: CUSTOMER_ID,
          vehicleId: VEHICLE_ID,
          warehouseId: null,
          odometerIn: 15000,
          status: 'draft',
          createdBy: USER_ID,
        })
        await tx.insert(schema.insuranceEstimateItems).values({
          tenantId: TENANT_ID,
          estimateId,
          itemType: 'service',
          serviceTypeId: SERVICE_TYPE_ID,
          description: 'Oil Service',
          hours: '1.00',
          rate: '15.000',
          originalAmount: '15.000',
          status: 'approved',
        })
      })

      const convertRes = await convertEstimateToWorkOrder(
        makeRequest(`http://localhost/api/insurance-estimates/${estimateId}/convert`, 'POST', {}),
        idParams(estimateId)
      )
      expect(convertRes.status).toBe(200)
      const convertBody = (await convertRes.json()) as { workOrder: { id: string; branchId: string | null } }
      expect(convertBody.workOrder.branchId).toBe(BRANCH_A)
    })

    it('recurring appointments copy the parent branch stamp and linking a work order of another branch returns 409', async () => {
      const apptRes = mustRespond(
        await createAppointment(
          makeRequest('http://localhost/api/appointments', 'POST', {
            customerId: CUSTOMER_ID,
            vehicleId: VEHICLE_ID,
            serviceTypeId: SERVICE_TYPE_ID,
            scheduledDate: '2030-06-03',
            scheduledTime: '10:00',
            durationMinutes: 60,
            recurrencePattern: 'weekly',
            recurrenceEndDate: '2030-06-17',
          })
        )
      )
      expect(apptRes.status).toBe(200)
      const apptBody = (await apptRes.json()) as {
        appointment: { id: string; branchId: string | null }
        totalCreated: number
      }
      expect(apptBody.totalCreated).toBe(3)
      expect(apptBody.appointment.branchId).toBe(BRANCH_A)

      const children = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.appointments)
          .where(eq(schema.appointments.parentAppointmentId, apptBody.appointment.id))
      )
      expect(children).toHaveLength(2)
      for (const child of children) {
        expect(child.branchId).toBe(apptBody.appointment.branchId)
      }

      // Create a work order in Branch B and try linking it to Branch A appointment
      const woRes = await createWorkOrder(
        makeRequest('http://localhost/api/work-orders', 'POST', {
          customerId: CUSTOMER_ID,
          vehicleId: VEHICLE_ID,
          odometerIn: 20000,
          warehouseId: WH_B,
          services: [{ serviceTypeId: SERVICE_TYPE_ID, hours: 1, rate: 15 }],
          parts: [],
        })
      )
      expect(woRes.status).toBe(200)
      const woB = (await woRes.json()) as { id: string }

      const linkRes = mustRespond(
        await updateAppointment(
          makeRequest(`http://localhost/api/appointments/${apptBody.appointment.id}`, 'PUT', {
            workOrderId: woB.id,
          }),
          idParams(apptBody.appointment.id)
        )
      )
      expect(linkRes.status).toBe(409)
      const linkBody = (await linkRes.json()) as { reason?: string }
      expect(linkBody.reason).toBe('BRANCH_MISMATCH')

      const [apptRow] = await withoutTenant((tx) =>
        tx.select().from(schema.appointments).where(eq(schema.appointments.id, apptBody.appointment.id))
      )
      expect(apptRow.workOrderId).toBeNull()
    })
  })
})
