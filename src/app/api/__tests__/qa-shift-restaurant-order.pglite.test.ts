/** @jest-environment node */

/**
 * The invoice of a restaurant order takes cash (owner decision A of
 * 2026-12-11, fix round 2, P0-1).
 *
 * The completion of an order that is invoiced by the route writes a CASH
 * payment row. That money has to land in the drawer of the open shift of the
 * cashier: the write is refused when the cashier has none, and the sale and
 * its payment row carry that shift when they are written.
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
  const actual = jest.requireActual('@/lib/auth/resolve-user')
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

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { PUT as updateOrder } from '@/app/api/restaurant-orders/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'order-store',
      tenantName: 'Order Store',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

let confirmedVersion:string
function completeRequest(orderId: string): NextRequest {
  return new NextRequest(`http://localhost/api/restaurant-orders/${orderId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ status: 'completed',payments:[{method:'cash',amount:'10.000'}], expectedUpdatedAt:confirmedVersion }),
  })
}

describe('the cash invoice of a restaurant order (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Order Store',
      slug: 'order-store',
      email: 'order@example.com',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'restaurant',
      businessType: 'restaurant',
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
      name: 'Order Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Grilled Item',
      sku: 'GRL-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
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
    // The order and its invoice point at each other: the two links are cut
    // before the rows are removed.
    await db.update(schema.sales).set({ restaurantOrderId: null })
    await db.update(schema.restaurantOrders).set({ saleId: null })
    await db.delete(schema.restaurantCustomerCollectionItems)
    await db.delete(schema.restaurantCustomerCollections)
    await db.delete(schema.restaurantCustomerDisplayReadiness)
    await db.delete(schema.restaurantOrderItems)
    await db.delete(schema.restaurantOrders)
    await db.delete(schema.sales)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)

    // An order that is ready to be invoiced: the kitchen closed it.
    const [table]=await db.insert(schema.restaurantTables).values({tenantId:TENANT_ID,name:crypto.randomUUID(),capacity:4}).returning()
    const [saved]=await db.insert(schema.restaurantOrders).values({
      tableId:table.id,
      id: ORDER_ID,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      tenantId: TENANT_ID,
      orderNo: 'ORD-000001',
      branchId: BRANCH_ID,
      customerId: CUSTOMER_ID,
      orderType: 'dine_in',
      status: 'closed',
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      createdBy: USER_ID,
    }).returning()
    confirmedVersion=saved.updatedAt.toISOString()
    await db.insert(schema.restaurantOrderItems).values({
      tenantId: TENANT_ID,
      orderId: ORDER_ID,
      itemId: ITEM_ID,
      itemName: 'Grilled Item',
      quantity: 1,
      unitPrice: '10.000',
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

  it('refuses the cash invoice when the cashier has no open shift (P0-1)', async () => {
    const res = await updateOrder(completeRequest(ORDER_ID), {
      params: Promise.resolve({ id: ORDER_ID }),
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

  it('stamps the sale and its cash payment with the open shift of the cashier (P0-1)', async () => {
    await seedOpenShift()

    const res = await updateOrder(completeRequest(ORDER_ID), {
      params: Promise.resolve({ id: ORDER_ID }),
    })
    expect(res.status).toBe(200)

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.restaurantOrderId, ORDER_ID))
    expect(sale.posOpeningEntryId).toBe(SHIFT_ID)

    const [payment] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, sale.id))
    expect(payment.method).toBe('cash')
    expect(payment.posOpeningEntryId).toBe(SHIFT_ID)
  })
})
