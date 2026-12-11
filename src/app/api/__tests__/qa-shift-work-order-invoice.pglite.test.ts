/** @jest-environment node */

/**
 * The invoice of a work order takes cash (owner decision A of 2026-12-11,
 * fix round 2, P1-2).
 *
 * The route writes a CASH payment row for what the customer hands over at the
 * invoice. That money has to land in the drawer of the open shift of the
 * cashier: the write is refused when the cashier has none, and the sale and
 * its cash payment row carry that shift when they are written.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
  auditSaleIntegrity: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'
const WORK_ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'workshop-store',
      tenantName: 'Workshop Store',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function invoiceRequest(workOrderId: string): NextRequest {
  return new NextRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ paymentMethod: 'cash', paidAmount: 10 }),
  })
}

describe('the cash invoice of a work order (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Workshop Store',
      slug: 'workshop-store',
      email: 'workshop@example.com',
      currency: 'KWD',
      businessType: 'auto_service',
    })
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'auto_service',
      businessType: 'auto_service',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })
    await db.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Workshop Customer',
      balance: '0.000',
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = buildSession()

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.workOrderParts)
    await db.delete(schema.workOrderServices)
    await db.delete(schema.workOrders)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)

    // A work order that is ready to be invoiced: one labour line of 10.000.
    await db.insert(schema.workOrders).values({
      id: WORK_ORDER_ID,
      tenantId: TENANT_ID,
      orderNo: 'WO-000001',
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      status: 'in_progress',
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      createdBy: USER_ID,
    })
    await db.insert(schema.workOrderServices).values({
      tenantId: TENANT_ID,
      workOrderId: WORK_ORDER_ID,
      description: 'Diagnostics',
      hours: '1.00',
      rate: '10.000',
      amount: '10.000',
    })
  })

  async function seedOpenShift() {
    await db.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'OPEN-000001',
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })
  }

  it('refuses the cash invoice when the cashier has no open shift (P1-2)', async () => {
    const res = await invoiceWorkOrder(invoiceRequest(WORK_ORDER_ID), {
      params: Promise.resolve({ id: WORK_ORDER_ID }),
    })

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    // The refusal writes nothing at all.
    const sales = await db.select({ id: schema.sales.id }).from(schema.sales)
    const payments = await db.select({ id: schema.payments.id }).from(schema.payments)
    expect(sales).toHaveLength(0)
    expect(payments).toHaveLength(0)
  })

  it('stamps the sale and its cash payment with the open shift of the cashier (P1-2)', async () => {
    await seedOpenShift()

    const res = await invoiceWorkOrder(invoiceRequest(WORK_ORDER_ID), {
      params: Promise.resolve({ id: WORK_ORDER_ID }),
    })
    expect(res.status).toBe(200)

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.workOrderId, WORK_ORDER_ID))
    expect(sale.posOpeningEntryId).toBe(SHIFT_ID)

    const [payment] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, sale.id))
    expect(payment.method).toBe('cash')
    expect(payment.posOpeningEntryId).toBe(SHIFT_ID)
  })
})
