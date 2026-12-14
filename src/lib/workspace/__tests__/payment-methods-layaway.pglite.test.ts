/** @jest-environment node */

/**
 * The payment-methods breakdown of the workspace (`sales_by_payment_method`)
 * counts the money of a layaway that was paid in instalments and then
 * completed.
 *
 * Completing a layaway writes one summary payment row for the money the
 * instalments brought in, so the breakdown of that day has to carry exactly
 * that money under the method of that row. A layaway that was paid but never
 * completed writes no payment row at all, so it contributes nothing.
 *
 * The instalments and the completion go through the real route handlers. The
 * only stubs are the pool, the session, the quota and the GL posting.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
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

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockCompanySession),
  resolveUserId: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => {
    const session = mockCompanySession as { user?: { id?: string } } | null
    const id = session?.user?.id
    if (!id) throw new Error('No person in the session of the test')
    return id
  }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
  // The completion of a layaway settles the sale with the advance of the
  // customer, so the route asks for the account before it posts (R06).
  requireCustomerAdvancesAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postLayawayPaymentToGL: jest.fn(async () => null),
  postPurchaseToGL: jest.fn(async () => null),
  postVoidToGL: jest.fn(async () => null),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { fetchChartData } from '@/lib/workspace/metrics'
import { POST as recordLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_ID = '33333333-3333-4333-8333-333333333331'
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444441'
const USER_ID = '55555555-5555-4555-8555-555555555551'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666661'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const LAYAWAY_COMPLETED = '88888888-8888-4888-8888-888888888881'
const LAYAWAY_OPEN = '88888888-8888-4888-8888-888888888882'

/** The 10.000 KWD of a layaway, paid in two instalments. */
const INSTALMENTS = ['4.000', '6.000']

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@layaway-metrics.test',
      name: 'Owner',
      role: 'owner' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'layaway-metrics',
      tenantName: 'Layaway Metrics',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function paymentRequest(layawayId: string, amount: string, method: string): NextRequest {
  return new NextRequest(`http://localhost/api/layaways/${layawayId}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount, paymentMethod: method }),
  })
}

function completeRequest(layawayId: string): NextRequest {
  return new NextRequest(`http://localhost/api/layaways/${layawayId}/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ warehouseId: WAREHOUSE_ID }),
  })
}

interface RouteAnswer {
  status: number
  body: unknown
}

async function readAnswer(res: Response | undefined): Promise<RouteAnswer> {
  if (!res) throw new Error('The handler answered nothing')
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, body }
}

/** The money of a layaway arrives in two instalments through the real route. */
async function payInInstalments(layawayId: string, method: 'cash' | 'card'): Promise<void> {
  for (const amount of INSTALMENTS) {
    const answer = await readAnswer(
      await recordLayawayPayment(paymentRequest(layawayId, amount, method), idParams(layawayId))
    )
    expect(answer.status).toBe(200)
  }

  const [layaway] = await db
    .select()
    .from(schema.layaways)
    .where(eq(schema.layaways.id, layawayId))
  expect(layaway.status).toBe('fully_paid')
  expect(layaway.paidAmount).toBe('10.000')
  expect(layaway.balanceDue).toBe('0.000')
}

/** The breakdown of the payment methods, as the workspace chart reads it. */
async function paymentMethodBreakdown() {
  const chart = await fetchChartData(
    COMPANY_SCOPE,
    db as unknown as TenantDb,
    'sales_by_payment_method',
    TENANT_ID
  )
  if (!chart) throw new Error('The payment-methods chart answered nothing')
  return {
    labels: chart.labels as string[],
    data: chart.datasets[0].data as number[],
  }
}

describe('the payment-methods breakdown counts the money of a completed layaway (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The transactions of the routes run on the login role: no app role is
    // switched to, so the reads of this test see what the routes wrote.
    delete process.env.DATABASE_APP_ROLE
    mockCompanySession = buildSession()

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Layaway Metrics',
      slug: 'layaway-metrics',
      email: 'owner@layaway-metrics.test',
      businessType: 'retail',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: ACT_ID,
      tenantId: TENANT_ID,
      name: 'Retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACT_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@layaway-metrics.test',
      passwordHash: 'h',
      fullName: 'Owner',
      role: 'owner',
      isActive: true,
      accessMode: 'company',
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Layaway Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Layaway Item',
      sku: 'LAY-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
    })

    // Two layaways of 10.000 KWD, nothing paid yet.
    await db.insert(schema.layaways).values([
      {
        id: LAYAWAY_COMPLETED,
        tenantId: TENANT_ID,
        layawayNo: 'LAY-000001',
        customerId: CUSTOMER_ID,
        subtotal: '10.000',
        taxAmount: '0.000',
        total: '10.000',
        depositAmount: '0.000',
        paidAmount: '0.000',
        balanceDue: '10.000',
        status: 'active',
        createdBy: USER_ID,
      },
      {
        id: LAYAWAY_OPEN,
        tenantId: TENANT_ID,
        layawayNo: 'LAY-000002',
        customerId: CUSTOMER_ID,
        subtotal: '10.000',
        taxAmount: '0.000',
        total: '10.000',
        depositAmount: '0.000',
        paidAmount: '0.000',
        balanceDue: '10.000',
        status: 'active',
        createdBy: USER_ID,
      },
    ])
    await db.insert(schema.layawayItems).values([
      {
        tenantId: TENANT_ID,
        layawayId: LAYAWAY_COMPLETED,
        itemId: ITEM_ID,
        itemName: 'Layaway Item',
        quantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
      },
      {
        tenantId: TENANT_ID,
        layawayId: LAYAWAY_OPEN,
        itemId: ITEM_ID,
        itemName: 'Layaway Item',
        quantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('counts the 10.000 KWD of a layaway paid in instalments once the real completion route runs', async () => {
    await payInInstalments(LAYAWAY_COMPLETED, 'cash')

    const answer = await readAnswer(
      await completeLayaway(completeRequest(LAYAWAY_COMPLETED), idParams(LAYAWAY_COMPLETED))
    )
    expect(answer.status).toBe(200)
    const saleId = (answer.body as { sale: { id: string } }).sale.id

    // The summary payment row of the completion carries the money of the
    // instalments, on the day of the completion.
    const dayRows = await db.execute(sql`SELECT TO_CHAR(NOW(), 'YYYY-MM-DD') AS day`)
    const today = (dayRows as unknown as { rows: Array<{ day: string }> }).rows[0].day

    const rows = await db
      .select({
        amount: schema.payments.amount,
        method: schema.payments.method,
        day: sql<string>`TO_CHAR(${schema.sales.createdAt}, 'YYYY-MM-DD')`,
      })
      .from(schema.payments)
      .innerJoin(schema.sales, eq(schema.payments.saleId, schema.sales.id))
      .where(eq(schema.payments.saleId, saleId))

    expect(rows).toHaveLength(1)
    expect(rows[0].method).toBe('cash')
    expect(rows[0].amount).toBe('10.000')
    expect(rows[0].day).toBe(today)

    // The breakdown of the payment methods counts exactly that money, under
    // the method of the summary row, and nothing else.
    const breakdown = await paymentMethodBreakdown()
    expect(breakdown.labels).toEqual(['Cash'])
    expect(breakdown.data).toEqual([10])
  })

  it('counts nothing for a layaway that was paid in instalments but never completed', async () => {
    await payInInstalments(LAYAWAY_OPEN, 'card')

    // The money was received, and it is kept in the payments of the layaway.
    const received = await db
      .select()
      .from(schema.layawayPayments)
      .where(eq(schema.layawayPayments.layawayId, LAYAWAY_OPEN))
    expect(received).toHaveLength(2)
    expect(received.every((row) => row.paymentMethod === 'card')).toBe(true)

    // No completion, so no sale and no payment row of that money.
    const cardPayments = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.method, 'card'))
    expect(cardPayments).toHaveLength(0)

    const breakdown = await paymentMethodBreakdown()
    expect(breakdown.labels).not.toContain('Card')
  })
})
