/** @jest-environment node */

/**
 * Station 1.9b.iii (B27, section 6.6):
 * On the eight operational RLS tables, a row of another branch is hidden by RLS,
 * so a write by an A-scoped user against a B row answers 404 (ROW_NOT_FOUND or
 * the route's not-found response), writes nothing to DB, and broadcasts nothing.
 * Batch routes (`purchase-orders/bulk-action`) roll back completely when any
 * item in the batch is hidden/out of scope.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resolveUserId } from '@/lib/auth/resolve-user'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { PUT as putAppointment } from '@/app/api/appointments/[id]/route'
import { PUT as putHeldSale } from '@/app/api/held-sales/[id]/route'
import { PUT as putPurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { POST as bulkPurchaseOrderAction } from '@/app/api/purchase-orders/bulk-action/route'
import { PUT as putPurchase } from '@/app/api/purchases/[id]/route'
import { PUT as putRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { DELETE as deleteStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { PUT as putWorkOrder } from '@/app/api/work-orders/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockResolveUserId = resolveUserId as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockBroadcastChange = broadcastChange as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const BRANCH_C = '44444444-4444-4444-8444-444444444443'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const WH_C = '55555555-5555-4555-8555-555555555553'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'

const APPT_B = 'a1000000-0000-4000-8000-000000000002'
const HOLD_B = 'a2000000-0000-4000-8000-000000000002'
const PO_A = 'a3000000-0000-4000-8000-000000000001'
const PO_B = 'a3000000-0000-4000-8000-000000000002'
const PURCH_B = 'a4000000-0000-4000-8000-000000000002'
const RO_B = 'a5000000-0000-4000-8000-000000000002'
const ST_BC = 'a6000000-0000-4000-8000-000000000002'
const WO_B = 'a7000000-0000-4000-8000-000000000002'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@strict404.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'strict-404-test',
      tenantName: 'Strict 404 Test',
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
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...(url.includes('/restaurant-orders') ? { 'Idempotency-Key': crypto.randomUUID() } : {}) } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Station 1.9b.iii (B27): strict 404 on RLS-hidden operational rows (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const holdCreatedAt = new Date('2026-12-10T10:00:00.000Z')
  const holdExpiresAt = new Date('2026-12-11T10:00:00.000Z')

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
        name: 'Strict 404 Co',
        slug: 'strict-404-test',
        email: 'owner@strict404.test',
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
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@strict404.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_A_USER_ID, tenantId: TENANT_ID, email: 'a@strict404.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_A_USER_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Strict Supplier',
      })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Test Item',
        sellingPrice: '10.000',
        costPrice: '5.000',
      })

      await tx.insert(schema.appointments).values({
        id: APPT_B,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        scheduledDate: '2026-12-20',
        scheduledTime: '11:00',
        notes: 'orig-b',
      })
      await tx.insert(schema.heldSales).values({
        id: HOLD_B,
        tenantId: TENANT_ID,
        holdNumber: 'HOLD-9002',
        branchId: BRANCH_B,
        warehouseId: WH_B,
        cartItems: [{ itemId: ITEM_ID, name: 'Test Item', quantity: 1, unitPrice: '10.000', total: '10.000' }],
        subtotal: '10.000',
        notes: 'orig-hold-b',
        createdAt: holdCreatedAt,
        expiresAt: holdExpiresAt,
      })
      await tx.insert(schema.purchaseOrders).values([
        {
          id: PO_A,
          tenantId: TENANT_ID,
          orderNo: 'PO-20261210-901',
          supplierId: SUPPLIER_ID,
          warehouseId: WH_A,
          branchId: BRANCH_A,
          status: 'draft',
          notes: 'orig-po-a',
        },
        {
          id: PO_B,
          tenantId: TENANT_ID,
          orderNo: 'PO-20261210-902',
          supplierId: SUPPLIER_ID,
          warehouseId: WH_B,
          branchId: BRANCH_B,
          status: 'draft',
          notes: 'orig-po-b',
        },
      ])
      await tx.insert(schema.purchaseOrderItems).values([
        { tenantId: TENANT_ID, purchaseOrderId: PO_A, itemId: ITEM_ID, itemName: 'Test Item', quantity: '1', unitPrice: '5.000', total: '5.000' },
        { tenantId: TENANT_ID, purchaseOrderId: PO_B, itemId: ITEM_ID, itemName: 'Test Item', quantity: '1', unitPrice: '5.000', total: '5.000' },
      ])
      await tx.insert(schema.purchases).values({
        id: PURCH_B,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-20261210-902',
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
        branchId: BRANCH_B,
        status: 'draft',
        notes: 'orig-purch-b',
      })
      await tx.insert(schema.restaurantOrders).values({
        id: RO_B,
        tenantId: TENANT_ID,
        orderNo: 'RO-000902',
        branchId: BRANCH_B,
        status: 'open',
      })
      await tx.insert(schema.stockTransfers).values({
        id: ST_BC,
        tenantId: TENANT_ID,
        transferNo: 'ST202600902',
        fromWarehouseId: WH_B,
        toWarehouseId: WH_C,
        fromBranchId: BRANCH_B,
        toBranchId: BRANCH_C,
        status: 'draft',
      })
      await tx.insert(schema.workOrders).values({
        id: WO_B,
        tenantId: TENANT_ID,
        orderNo: 'WO-000902',
        branchId: BRANCH_B,
        status: 'draft',
        diagnosis: 'orig-wo-b',
      })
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
    actAs(SCOPED_A_USER_ID, 'manager')
  })

  it('writes against Branch B operational rows as A-scoped answer 404, write nothing, broadcast nothing', async () => {
    // 1. appointments/[id] PUT
    const resAppt = await putAppointment(
      makeReq(`http://localhost/api/appointments/${APPT_B}`, 'PUT', { notes: 'tamper' }),
      { params: Promise.resolve({ id: APPT_B }) }
    )
    expect(resAppt).toBeDefined()
    expect(resAppt!.status).toBe(404)
    expect(await resAppt!.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    // 2. held-sales/[id] PUT
    const resHold = await putHeldSale(
      makeReq(`http://localhost/api/held-sales/${HOLD_B}`, 'PUT', {
        cartItems: [{ itemId: ITEM_ID, name: 'Test Item', quantity: 1, unitPrice: 10, total: 10 }],
        subtotal: 10,
        notes: 'tamper',
        heldSaleRevision: holdExpiresAt.toISOString(),
      }),
      { params: Promise.resolve({ id: HOLD_B }) }
    )
    expect(resHold.status).toBe(404)
    expect(await resHold.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    // 3. purchase-orders/[id] PUT
    const resPo = await putPurchaseOrder(
      makeReq(`http://localhost/api/purchase-orders/${PO_B}`, 'PUT', { notes: 'tamper' }),
      { params: Promise.resolve({ id: PO_B }) }
    )
    expect(resPo).toBeDefined()
    expect(resPo!.status).toBe(404)
    expect(await resPo!.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    // 4. purchases/[id] PUT
    const resPurch = await putPurchase(
      makeReq(`http://localhost/api/purchases/${PURCH_B}`, 'PUT', { notes: 'tamper' }),
      { params: Promise.resolve({ id: PURCH_B }) }
    )
    expect(resPurch).toBeDefined()
    expect(resPurch!.status).toBe(404)
    expect(await resPurch!.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    // 5. restaurant-orders/[id] PUT
    const resRo = await putRestaurantOrder(
      makeReq(`http://localhost/api/restaurant-orders/${RO_B}`, 'PUT', { status: 'closed', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }),
      { params: Promise.resolve({ id: RO_B }) }
    )
    expect(resRo.status).toBe(404)
    expect(await resRo.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    // 6. stock-transfers/[id] DELETE (B->C hidden from A)
    const resSt = await deleteStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_BC}`, 'DELETE'),
      { params: Promise.resolve({ id: ST_BC }) }
    )
    expect(resSt.status).toBe(404)

    // 7. work-orders/[id] PUT
    const resWo = await putWorkOrder(
      makeReq(`http://localhost/api/work-orders/${WO_B}`, 'PUT', { diagnosis: 'tamper' }),
      { params: Promise.resolve({ id: WO_B }) }
    )
    expect(resWo.status).toBe(404)
    expect(await resWo.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockBroadcastChange).not.toHaveBeenCalled()

    // Verify none of the B rows were mutated
    const dbCheck = await withoutTenant(async (tx) => {
      const [appt] = await tx.select().from(schema.appointments).where(eq(schema.appointments.id, APPT_B))
      const [hold] = await tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, HOLD_B))
      const [po] = await tx.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, PO_B))
      const [purch] = await tx.select().from(schema.purchases).where(eq(schema.purchases.id, PURCH_B))
      const [ro] = await tx.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, RO_B))
      const [st] = await tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, ST_BC))
      const [wo] = await tx.select().from(schema.workOrders).where(eq(schema.workOrders.id, WO_B))
      return { appt, hold, po, purch, ro, st, wo }
    })

    expect(dbCheck.appt.notes).toBe('orig-b')
    expect(dbCheck.hold.notes).toBe('orig-hold-b')
    expect(dbCheck.po.notes).toBe('orig-po-b')
    expect(dbCheck.purch.notes).toBe('orig-purch-b')
    expect(dbCheck.ro.status).toBe('open')
    expect(dbCheck.st).toBeDefined()
    expect(dbCheck.wo.diagnosis).toBe('orig-wo-b')
  })

  it('purchase-orders/bulk-action rolls back the entire batch and broadcasts nothing when one order is hidden in Branch B', async () => {
    const res = await bulkPurchaseOrderAction(
      makeReq('http://localhost/api/purchase-orders/bulk-action', 'POST', {
        action: 'submit',
        orderIds: [PO_A, PO_B],
      })
    )
    expect(res).toBeDefined()
    expect(res!.status).toBe(404)
    const body = await res!.json()
    expect(body).toMatchObject({ reason: 'ROW_NOT_FOUND' })
    expect(JSON.stringify(body)).not.toContain('PO-20261210-902')

    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockBroadcastChange).not.toHaveBeenCalled()

    const [poA] = await withoutTenant((tx) =>
      tx.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, PO_A))
    )
    expect(poA.status).toBe('draft')
  })
})
