/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { isDeepStrictEqual } from 'node:util'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
type TracedQuery = { text: string; values: unknown[] }
let tracedQueries: TracedQuery[] | undefined

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const connect = async () => {
      const client = await pool.connect()
      const query: typeof client.query = (q, values) => {
        tracedQueries?.push(typeof q === 'string'
          ? { text: q, values: values ?? [] }
          : { text: q.text, values: values ?? q.values ?? [] })
        return client.query(q, values)
      }
      return { ...client, query }
    }
    return {
      connect,
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
        (await connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db, withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { addMoney, subMoney } from '@/lib/money'
import { POST as createSale } from '@/app/api/sales/route'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'
import { parseSaleReturnPreviewRequest, previewSaleReturn } from '@/lib/uom/returns'
import {mulMoney} from '@/lib/money'
import { GET as listRestaurantOrders, POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import { POST as addRestaurantOrderItem } from '@/app/api/restaurant-orders/[id]/items/route'
import { GET as readRestaurantOrder, PUT as updateRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as resumeRestaurantOrder } from '@/app/api/restaurant-orders/[id]/resume/route'
import { POST as sendRestaurantOrder } from '@/app/api/restaurant-orders/[id]/send/route'
import { setRequestScope } from '@/lib/branches/scope'
import { OPEN_ORDER_STALE_MS } from '@/lib/pos/restaurant-open-orders'
import { createRestaurantQueue } from '@/lib/pos/restaurant-queue'

function registerCommand(id: string, command: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/restaurant-orders/${id}/${command}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

// The currency of the companies of the fixtures below.
const CURRENCY = 'KWD'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_A = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_B = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock

interface TenantFixture {
  tenantId: string
  slug: string
  name: string
  email: string
  userId: string
  warehouseId: string
  customerId: string
  itemId: string
  ingredientItemId: string
  branchId: string
  posProfileId: string
  shiftId: string
}

const TENANT_A: TenantFixture = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  branchId: BRANCH_A,
  slug: 'bistro-a',
  name: 'Bistro A',
  email: 'owner-a@example.com',
  userId: '22222222-2222-4222-8222-222222222221',
  warehouseId: '33333333-3333-4333-8333-333333333331',
  customerId: '44444444-4444-4444-8444-444444444441',
  itemId: '55555555-5555-4555-8555-555555555551',
  ingredientItemId: '55555555-5555-4555-8555-555555555561',
  posProfileId: '44444444-4444-4444-8444-444444444431',
  shiftId: '55555555-5555-4555-8555-555555555531',
}

const TENANT_B: TenantFixture = {
  tenantId: '11111111-1111-4111-8111-111111111112',
  branchId: BRANCH_B,
  slug: 'bistro-b',
  name: 'Bistro B',
  email: 'owner-b@example.com',
  userId: '22222222-2222-4222-8222-222222222222',
  warehouseId: '33333333-3333-4333-8333-333333333332',
  customerId: '44444444-4444-4444-8444-444444444442',
  itemId: '55555555-5555-4555-8555-555555555552',
  ingredientItemId: '55555555-5555-4555-8555-555555555562',
  posProfileId: '44444444-4444-4444-8444-444444444432',
  shiftId: '55555555-5555-4555-8555-555555555532',
}

const KEY_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const KEY_3 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3'

function buildSession(tenant: TenantFixture) {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.email,
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedTenant(tenant: TenantFixture) {
  await db.insert(schema.tenants).values({
    id: tenant.tenantId,
    name: tenant.name,
    slug: tenant.slug,
    email: tenant.email,
    currency: 'KWD',
    businessType: 'restaurant',
  })
  // Station 1.8: every operational row carries a branch stamp, so the
  // fixture seeds the default hierarchy of the company first.
  await db.insert(schema.activities).values({
    id: tenant.branchId,
    tenantId: tenant.tenantId,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.branches).values({
    id: tenant.branchId,
    tenantId: tenant.tenantId,
    activityId: tenant.branchId,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })


  await db.insert(schema.users).values({
    id: tenant.userId,
    tenantId: tenant.tenantId,
    email: tenant.email,
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Owner',
    role: 'owner',
  })

  await db.insert(schema.warehouses).values({
    id: tenant.warehouseId,
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    name: 'Kitchen',
    code: `KIT-${tenant.slug}`,
    isDefault: true,
  })

  await db.insert(schema.customers).values({
    id: tenant.customerId,
    tenantId: tenant.tenantId,
    name: 'Diner',
    balance: '0.000',
  })

  await db.insert(schema.items).values([
    {
      id: tenant.itemId,
      tenantId: tenant.tenantId,
      name: 'Burger',
      sku: `BRG-${tenant.slug}`,
      costPrice: '2.000',
      sellingPrice: '5.000',
      trackStock: true,
    },
    {
      id: tenant.ingredientItemId,
      tenantId: tenant.tenantId,
      name: 'Burger Bun',
      sku: `BUN-${tenant.slug}`,
      costPrice: '0.200',
      sellingPrice: '0.500',
      trackStock: true,
    },
  ])

  await db.insert(schema.warehouseStock).values([
    {
      tenantId: tenant.tenantId,
      warehouseId: tenant.warehouseId,
      itemId: tenant.itemId,
      currentStock: '100.000',
    },
    {
      tenantId: tenant.tenantId,
      warehouseId: tenant.warehouseId,
      itemId: tenant.ingredientItemId,
      currentStock: '100.000',
    },
  ])
}

async function seedLedger(tenant: TenantFixture) {
  const [fy] = await db
    .insert(schema.fiscalYears)
    .values({
      tenantId: tenant.tenantId,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    .returning()

  const [receivable, income, cash, payable, advance, stock, cogs] = await db
    .insert(schema.chartOfAccounts)
    .values([
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
      { tenantId: tenant.tenantId, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    ])
    .returning()

  await db.insert(schema.accountingSettings).values({
    tenantId: tenant.tenantId,
    defaultReceivableAccountId: receivable.id,
    defaultIncomeAccountId: income.id,
    defaultCashAccountId: cash.id,
    defaultPayableAccountId: payable.id,
    defaultAdvanceReceivedAccountId: advance.id,
    defaultStockAccountId: stock.id,
    defaultCOGSAccountId: cogs.id,
    currentFiscalYearId: fy.id,
    autoPostSales: true,
  })
}

async function seedOrder(
  tenant: TenantFixture,
  orderNo = 'ORD-0001',
  status = 'closed',
) {
  const [order] = await db
    .insert(schema.restaurantOrders)
    .values({
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      orderNo,
      customerId: tenant.customerId,
      orderType: 'takeaway',
      status,
      subtotal: '10.000',
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: '10.000',
      createdBy: tenant.userId,
    })
    .returning()

  await db.insert(schema.restaurantOrderItems).values({
    tenantId: tenant.tenantId,
    orderId: order.id,
    itemId: tenant.itemId,
    itemName: 'Burger',
    quantity: 2,
    unitPrice: '5.000',
  })

  return order
}

function saleRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = idempotencyKey
  }
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function validSaleBody(tenant: TenantFixture, overrides: Record<string, unknown> = {}) {
  return {
    customerId: tenant.customerId,
    warehouseId: tenant.warehouseId,
    cartItems: [{ itemId: tenant.itemId, name: 'Burger', quantity: 2, unitPrice: 5 }],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    amountPaid: 10,
    creditAmount: 0,
    paymentMethod: 'cash',
    ...overrides,
  }
}

function putOrderRequest(orderId: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/restaurant-orders/${orderId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
/**
 * The part of the total of an invoice that is neither its lines nor its tax.
 * It is the money of the invoice above its lines: it is never read as a tip.
 * The tax of these invoices sits on top of the lines, so nothing has to be
 * added back.
 */
function residualOfInvoice(invoice: {
  total: string
  subtotal: string
  discountAmount: string
  taxAmount: string
}): string {
  return subMoney(
    addMoney(subMoney(invoice.total, invoice.subtotal, CURRENCY), invoice.discountAmount, CURRENCY),
    invoice.taxAmount,
    CURRENCY,
  )
}


/**
 * The open shift of the cashier (owner decision A of 2026-12-11).
 *
 * A cash sale needs an open shift of the cashier, and the cash of the sale
 * belongs to the drawer of that shift. The fixture opens one shift for the
 * cashier of the company, with the register of the branch and a cash opening
 * balance.
 */
async function openShiftFor(tenant: TenantFixture) {
  await db.insert(schema.posProfiles).values({
    id: tenant.posProfileId,
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    warehouseId: tenant.warehouseId,
    name: 'Main POS',
    status: 'active',
    allowRateChange: true,
    allowDiscountChange: true,
    maxDiscountPercent: '100',
  })

  await db.insert(schema.posProfileUsers).values({
    tenantId: tenant.tenantId,
    posProfileId: tenant.posProfileId,
    userId: tenant.userId,
    isDefault: true,
  })

  await db.insert(schema.posOpeningEntries).values({
    id: tenant.shiftId,
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    entryNumber: 'OPEN-000001',
    posProfileId: tenant.posProfileId,
    userId: tenant.userId,
    warehouseId: tenant.warehouseId,
    status: 'open',
    openingTime: new Date('2026-12-01T08:00:00Z'),
  })

  await db.insert(schema.posOpeningBalances).values({
    tenantId: tenant.tenantId,
    openingEntryId: tenant.shiftId,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

/**
 * The loyalty program of the company, with the bronze tier that redeems a point
 * for a cent: a redemption of 100 points takes 1.000 off the total of a sale.
 */
async function seedLoyaltyProgram(tenant: TenantFixture) {
  await db.insert(schema.loyaltyPrograms).values({
    tenantId: tenant.tenantId,
    name: 'Diner Points',
    conversionFactor: '0.0100',
    status: 'active',
  })
  await db.insert(schema.loyaltyTiers).values({
    tenantId: tenant.tenantId,
    name: 'Bronze',
    tier: 'bronze',
    minPoints: 0,
    earnRate: '1.00',
    redeemRate: '1.00',
    isActive: true,
  })
  await db
    .update(schema.customers)
    .set({ loyaltyPoints: 100 })
    .where(eq(schema.customers.id, tenant.customerId))
}

describe('restaurant order and sale link (F3, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seedTenant(TENANT_A)
    await seedTenant(TENANT_B)
    // The cashier of each company opens a shift before the sale: the cash of
    // the sale belongs to the drawer of that shift.
    await openShiftFor(TENANT_A)
    await openShiftFor(TENANT_B)
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.update(schema.items).set({taxTemplateId:null})
    await db.delete(schema.taxTemplateItems)
    await db.delete(schema.taxTemplates)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db.update(schema.restaurantOrders).set({ saleId: null })
    await db.update(schema.restaurantTables).set({ currentOrderId: null })
    await db.delete(schema.restaurantCustomerCollectionItems)
    await db.delete(schema.restaurantCustomerCollections)
    await db.delete(schema.restaurantCustomerDisplayReadiness)
    await db.delete(schema.kitchenOrderItems)
    await db.delete(schema.kitchenOrders)
    await db.delete(schema.recipeIngredients)
    await db.delete(schema.recipes)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.stockMovements)
    await db.delete(schema.activityLogs)
    // The rows that point at a sale go before it, or the sale cannot be deleted
    // and the test that follows it fails on the leftovers of the test before it:
    // the loyalty of a sale, the refund of a return, the redemption of a card.
    await db.delete(schema.loyaltyTransactions)
    await db.delete(schema.loyaltyTiers)
    await db.delete(schema.loyaltyPrograms)
    await db
      .update(schema.customers)
      .set({ loyaltyPoints: 0 })
      .where(eq(schema.customers.id, TENANT_A.customerId))
    await db.delete(schema.refunds)
    await db.delete(schema.giftCardTransactions)
    // A checkout that issues a gift card leaves the card pointing at its
    // sale: the cards go before the sales, or the reset of the test that
    // follows fails on the foreign key of the purchase.
    await db.delete(schema.giftCards)
    await db.delete(schema.sales)
    await db.delete(schema.restaurantOrderItems)
    await db.delete(schema.restaurantOrders)
    await db.delete(schema.restaurantTables)
    await db.update(schema.warehouseStock).set({ currentStock: '100.000' })

    await seedLedger(TENANT_A)
    await seedLedger(TENANT_B)
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('lists open non-table orders as overdue based on last activity in the register branch', async () => {
    const overdue = await seedOrder(TENANT_A, 'OVERDUE', 'open')
    const fresh = await seedOrder(TENANT_A, 'FRESH', 'open')
    await seedOrder(TENANT_A, 'CLOSED')
    await seedOrder(TENANT_B, 'OTHER', 'open')
    const dineIn = await seedOrder(TENANT_A, 'DINE-IN', 'open')
    await db.update(schema.restaurantOrders).set({ orderType: 'dine_in' })
      .where(eq(schema.restaurantOrders.id, dineIn.id))
    const old = new Date(Date.now() - OPEN_ORDER_STALE_MS - 60_000)
    await db.update(schema.restaurantOrders).set({ createdAt: old, updatedAt: old })
      .where(eq(schema.restaurantOrders.id, overdue.id))
    await db.update(schema.restaurantOrders).set({ createdAt: new Date(old.getTime() + 1000), updatedAt: new Date() })
      .where(eq(schema.restaurantOrders.id, fresh.id))
    const url = `http://localhost/api/restaurant-orders?openRegisterBranchId=${BRANCH_A}`
    const all = await listRestaurantOrders(new NextRequest(url))
    expect(all.status).toBe(200)
    expect((await all.json()).data).toEqual([
      expect.objectContaining({ id: fresh.id, stale: false }),
      expect.objectContaining({ id: overdue.id, stale: true }),
    ])
    const stale = await listRestaurantOrders(new NextRequest(url + '&staleOnly=true'))
    expect(stale.status).toBe(200)
    expect((await stale.json()).data).toEqual([expect.objectContaining({ id: overdue.id, stale: true })])
  })

  it('refuses listing or resuming a register order in a branch outside the session scope', async () => {
    const { id, updatedAt } = await seedOrder(TENANT_A, 'SCOPED', 'open')
    const session = buildSession(TENANT_A)
    setRequestScope(session, { mode: 'scoped', branchIds: [BRANCH_A] })
    mockAuthWithCompany.mockResolvedValue(session)

    const list = await listRestaurantOrders(new NextRequest(
      `http://localhost/api/restaurant-orders?openRegisterBranchId=${BRANCH_B}`,
    ))
    expect(list.status).toBe(403)
    expect(await list.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const context = { params: Promise.resolve({ id }) }
    const rejected = await resumeRestaurantOrder(registerCommand(id, 'resume', {
      branchId: BRANCH_B, expectedUpdatedAt: updatedAt,
    }), context)
    expect(rejected.status).toBe(403)
    expect(await rejected.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const accepted = await resumeRestaurantOrder(registerCommand(id, 'resume', {
      branchId: BRANCH_A, expectedUpdatedAt: updatedAt,
    }), context)
    expect(accepted.status).toBe(200)
  })

  it('keeps parked lines and kitchen tickets and rejects a second register using the same version', async () => {
    const { id, updatedAt } = await seedOrder(TENANT_A, 'PARKED', 'open')
    const context = { params: Promise.resolve({ id }) }
    const sent = await sendRestaurantOrder(registerCommand(id, 'send', { expectedUpdatedAt: updatedAt }), context)
    expect(sent.status).toBe(200)
    const { order: parked } = await sent.json()
    const transport = jest.fn()
    const queue = createRestaurantQueue(transport)
    queue.hydrate(parked)
    expect(queue.park()).toBe(true)
    expect(queue.current()).toBeNull()
    const getBill = () => readRestaurantOrder(new NextRequest(`http://localhost/api/restaurant-orders/${id}`), context)
    const before = await getBill()
    expect(before.status).toBe(200)
    const original = await before.json()
    expect(original.status).toBe('open')
    expect(original.kitchenOrders).toHaveLength(1)
    expect(original.items[0]).toMatchObject({ quantity: 2, sentQuantity: 2, unsentQuantity: 0 })

    const resume = () => resumeRestaurantOrder(registerCommand(id, 'resume', {
      branchId: BRANCH_A, expectedUpdatedAt: parked.updatedAt,
    }), context)
    const first = await resume()
    expect(first.status).toBe(200)
    const version = (await first.json()).updatedAt
    expect(version).not.toBe(parked.updatedAt)
    const second = await resume()
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ code: 'CONFLICT' })

    const response = await getBill()
    expect(response.status).toBe(200)
    const resumed = await response.json()
    queue.hydrate(resumed)
    expect(transport).not.toHaveBeenCalled()
    expect(queue.current()?.items).toEqual(original.items)
    expect(resumed).toMatchObject({ updatedAt: version, status: 'open' })
    expect(resumed.items).toEqual(original.items)
    expect(resumed.kitchenOrders).toEqual(original.kitchenOrders)
  })

  it.each(['cash', 'card', 'split'])('pays a resumed takeaway order with %s', async method => {
    const order = await seedOrder(TENANT_A, 'RESUMED-PAYMENT', 'open')
    const response = await resumeRestaurantOrder(registerCommand(order.id, 'resume', {
      branchId: BRANCH_A, expectedUpdatedAt: order.updatedAt,
    }), { params: Promise.resolve({ id: order.id }) })
    expect(response.status).toBe(200)
    const { updatedAt } = await response.json()
    const [line] = await db.select().from(schema.restaurantOrderItems)
      .where(eq(schema.restaurantOrderItems.orderId, order.id))
    const sale = await createSale(saleRequest(validSaleBody(TENANT_A, {
      restaurantOrderId: order.id,
      orderType: 'takeaway',
      expectedUpdatedAt: updatedAt,
      cartItems: [{
        restaurantOrderItemId: line.id, itemId: line.itemId, name: line.itemName,
        quantity: 2, unitPrice: '5.000', total: '10.000',
      }],
      subtotal: '10.000', discount: '0', tax: '0', total: '10.000', creditAmount: '0',
      ...(method === 'split' ? {
        paymentMethod: undefined, amountPaid: '0',
        payments: [{ method: 'cash', amount: '5.000' }, { method: 'card', amount: '5.000' }],
      } : { paymentMethod: method, amountPaid: '10.000' }),
    }), KEY_1))
    expect(sale.status).toBe(200)
    const { id } = await sale.json()
    const [saved] = await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, order.id))
    expect(saved.saleId).toBe(id)
  })

  /**
   * SAL-P06-GIFT R5: the direct checkout of a mixed bill whose face 10.999
   * carries its 5% VAT inside the price and whose ordinary line 2.000 carries
   * 5% on top, with the fixed invoice discount of 1.000 on the ordinary line
   * alone. The bill prices to 12.049 and the checkout books the money of the
   * invoice: tax 0.050, revenue 1.000 and the liability 10.999 of the face.
   */
  async function seedDiscountedTaxedMixedBill(skuSuffix: string) {
    const [giftLiability] = await db.insert(schema.chartOfAccounts).values({
      tenantId: TENANT_A.tenantId, currency: 'KWD', name: 'Gift Card Liability',
      accountNumber: '2400', rootType: 'liability', accountType: 'current_liability',
    }).returning()
    const [taxAccount] = await db.insert(schema.chartOfAccounts).values({
      tenantId: TENANT_A.tenantId, currency: 'KWD', name: 'Tax Payable',
      accountNumber: '2200', rootType: 'liability', accountType: 'payable',
    }).returning()
    const [inclusive, exclusive] = await db.insert(schema.taxTemplates).values([
      { tenantId: TENANT_A.tenantId, name: 'VAT 5 inclusive' },
      { tenantId: TENANT_A.tenantId, name: 'VAT 5 exclusive' },
    ]).returning()
    await db.insert(schema.taxTemplateItems).values([
      {
        tenantId: TENANT_A.tenantId, taxTemplateId: inclusive.id, taxName: 'VAT',
        rate: '5.00', accountId: taxAccount.id, includedInPrice: true,
      },
      {
        tenantId: TENANT_A.tenantId, taxTemplateId: exclusive.id, taxName: 'VAT',
        rate: '5.00', accountId: taxAccount.id, includedInPrice: false,
      },
    ])
    const [giftItem, regularItem] = await db.insert(schema.items).values([
      {
        tenantId: TENANT_A.tenantId, name: 'Gift card', sku: `BRG-GIFT-${skuSuffix}`,
        sellingPrice: '10.999', isGiftCard: true, trackStock: false,
        taxTemplateId: inclusive.id,
      },
      {
        tenantId: TENANT_A.tenantId, name: 'Salad', sku: `BRG-SALAD-${skuSuffix}`,
        sellingPrice: '2.000', costPrice: '0.100', trackStock: false,
        taxTemplateId: exclusive.id,
      },
    ]).returning()
    await db.update(schema.accountingSettings)
      .set({ defaultGiftCardLiabilityAccountId: giftLiability.id })
      .where(eq(schema.accountingSettings.tenantId, TENANT_A.tenantId))

    const [order] = await db.insert(schema.restaurantOrders).values({
      tenantId: TENANT_A.tenantId,
      branchId: TENANT_A.branchId,
      orderNo: 'GIFT-MIXED-DISCOUNT',
      customerId: TENANT_A.customerId,
      orderType: 'takeaway',
      status: 'closed',
      subtotal: '12.999',
      taxAmount: '0.574',
      tipAmount: '0.000',
      total: '12.049',
      discountType: 'fixed',
      discountValue: '1.000',
      discountReason: 'Promotion',
      createdBy: TENANT_A.userId,
    }).returning()
    const lines = await db.insert(schema.restaurantOrderItems).values([
      {
        tenantId: TENANT_A.tenantId, orderId: order.id, itemId: giftItem.id,
        itemName: 'Gift card', quantity: 1, unitPrice: '10.999',
      },
      {
        tenantId: TENANT_A.tenantId, orderId: order.id, itemId: regularItem.id,
        itemName: 'Salad', quantity: 1, unitPrice: '2.000',
      },
    ]).returning()
    return { order, lines, giftLiability, taxAccount }
  }

  function mixedBillBody(order: typeof schema.restaurantOrders.$inferSelect,
    lines: (typeof schema.restaurantOrderItems.$inferSelect)[],
    payment: Record<string, unknown>) {
    return validSaleBody(TENANT_A, {
      restaurantOrderId: order.id,
      orderType: order.orderType,
      expectedUpdatedAt: order.updatedAt.toISOString(),
      discountType: 'fixed',
      discountReason: 'Promotion',
      cartItems: lines.map((line) => ({
        restaurantOrderItemId: line.id,
        itemId: line.itemId,
        name: line.itemName,
        quantity: 1,
        unitPrice: line.unitPrice,
        total: line.unitPrice,
        discount: '0.000',
      })),
      subtotal: '12.999',
      discount: '1.000',
      tax: '0.574',
      total: '12.049',
      creditAmount: '0.000',
      ...payment,
    })
  }

  it('checks the discounted taxed mixed bill out as one legacy cash tender', async () => {
    const { order, lines, giftLiability, taxAccount } = await seedDiscountedTaxedMixedBill('CASH')
    const sale = await createSale(saleRequest(
      mixedBillBody(order, lines, { paymentMethod: 'cash', amountPaid: '12.049' }),
      KEY_2,
    ))
    expect(sale.status).toBe(200)
    const { id: saleId } = await sale.json() as { id: string }
    const [saved] = await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, order.id))
    expect(saved.saleId).toBe(saleId)

    const rows = await db.select().from(schema.glEntries).where(and(
      eq(schema.glEntries.tenantId, TENANT_A.tenantId),
      eq(schema.glEntries.voucherId, saleId),
    ))
    const sumOf = (list: typeof rows, key: 'debit' | 'credit') =>
      list.reduce((acc, row) => addMoney(acc, row[key], 'KWD'), '0.000')
    const of = (list: typeof rows, accountId: string) => list.filter((row) => row.accountId === accountId)
    const cashId = (await db.select().from(schema.chartOfAccounts)
      .where(and(eq(schema.chartOfAccounts.tenantId, TENANT_A.tenantId), eq(schema.chartOfAccounts.accountNumber, '1200'))))[0]!.id
    const incomeId = (await db.select().from(schema.chartOfAccounts)
      .where(and(eq(schema.chartOfAccounts.tenantId, TENANT_A.tenantId), eq(schema.chartOfAccounts.accountNumber, '4100'))))[0]!.id

    // The face settles on its own voucher and the discounted ordinary part
    // (its VAT included) on the voucher of the sale: both balanced, both on
    // the drawer, 12.049 in total, nothing negative.
    const saleRows = rows.filter((row) => row.voucherType === 'sale')
    const giftRows = rows.filter((row) => row.voucherType === 'gift_card_sale')
    expect(saleRows.length).toBeGreaterThan(0)
    expect(giftRows.length).toBeGreaterThan(0)
    expect(sumOf(saleRows, 'debit')).toBe(sumOf(saleRows, 'credit'))
    expect(sumOf(giftRows, 'debit')).toBe(sumOf(giftRows, 'credit'))
    expect(sumOf(of(giftRows, giftLiability.id), 'credit')).toBe('10.999')
    expect(sumOf(of(giftRows, giftLiability.id), 'debit')).toBe('0.000')
    expect(sumOf(of(giftRows, cashId), 'debit')).toBe('10.999')
    expect(sumOf(of(saleRows, cashId), 'debit')).toBe('1.050')
    expect(sumOf(of(saleRows, incomeId), 'credit')).toBe('1.000')
    expect(sumOf(of(saleRows, incomeId), 'debit')).toBe('0.000')
    expect(sumOf(of(saleRows, taxAccount.id), 'credit')).toBe('0.050')
    expect(sumOf(of(saleRows, taxAccount.id), 'debit')).toBe('0.000')
  })

  it('checks the discounted taxed mixed bill out through a tender list on one voucher', async () => {
    const { order, lines, giftLiability, taxAccount } = await seedDiscountedTaxedMixedBill('LIST')
    const sale = await createSale(saleRequest(
      mixedBillBody(order, lines, {
        paymentMethod: undefined,
        amountPaid: undefined,
        payments: [{ method: 'cash', amount: '12.049' }],
      }),
      KEY_3,
    ))
    expect(sale.status).toBe(200)
    const { id: saleId } = await sale.json() as { id: string }

    const rows = await db.select().from(schema.glEntries).where(and(
      eq(schema.glEntries.tenantId, TENANT_A.tenantId),
      eq(schema.glEntries.voucherId, saleId),
    ))
    const sumOf = (list: typeof rows, key: 'debit' | 'credit') =>
      list.reduce((acc, row) => addMoney(acc, row[key], 'KWD'), '0.000')
    const of = (list: typeof rows, accountId: string) => list.filter((row) => row.accountId === accountId)
    const cashId = (await db.select().from(schema.chartOfAccounts)
      .where(and(eq(schema.chartOfAccounts.tenantId, TENANT_A.tenantId), eq(schema.chartOfAccounts.accountNumber, '1200'))))[0]!.id
    const incomeId = (await db.select().from(schema.chartOfAccounts)
      .where(and(eq(schema.chartOfAccounts.tenantId, TENANT_A.tenantId), eq(schema.chartOfAccounts.accountNumber, '4100'))))[0]!.id

    // One voucher carries the whole invoice: the tenders 12.049 against the
    // revenue 1.000, the tax 0.050 and the liability 10.999 of the face.
    expect(new Set(rows.map((row) => row.voucherType))).toEqual(new Set(['sale']))
    expect(sumOf(rows, 'debit')).toBe(sumOf(rows, 'credit'))
    expect(sumOf(of(rows, cashId), 'debit')).toBe('12.049')
    expect(sumOf(of(rows, cashId), 'credit')).toBe('0.000')
    expect(sumOf(of(rows, incomeId), 'credit')).toBe('1.000')
    expect(sumOf(of(rows, incomeId), 'debit')).toBe('0.000')
    expect(sumOf(of(rows, taxAccount.id), 'credit')).toBe('0.050')
    expect(sumOf(of(rows, taxAccount.id), 'debit')).toBe('0.000')
    expect(sumOf(of(rows, giftLiability.id), 'credit')).toBe('10.999')
    expect(sumOf(of(rows, giftLiability.id), 'debit')).toBe('0.000')
  })

  it('rejects a new detached checkout and a legacy linked request with a mismatched tip', async () => {
    const order=await seedOrder(TENANT_A)
    const [line]=await db.select().from(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.orderId,order.id))
    const body=validSaleBody(TENANT_A,{restaurantOrderId:order.id,orderType:order.orderType,expectedUpdatedAt:order.updatedAt.toISOString(),
      cartItems:[{restaurantOrderItemId:line.id,itemId:line.itemId,name:line.itemName,quantity:2,unitPrice:'5.000',total:'10.000'}],
      subtotal:'10.000',total:'10.000',discount:'0.000',tax:'0.000',amountPaid:'10.000',creditAmount:'0.000'})
    const sale=await createSale(saleRequest(body,KEY_1))
    expect(sale.status).toBe(200)
    const saleId=(await sale.json()).id
    const legacy={status:'completed',skipSaleCreation:true,saleId}
    const ctx={params:Promise.resolve({id:order.id})}
    const readOrder = () => db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,order.id))
    const original = await readOrder()
    const former = buildSession(TENANT_A)
    // The close of a bill stays with the people who take the orders of the
    // restaurant, so the cashier may close one. The refusal is asked of a role
    // that may not touch the orders of the restaurant at all.
    former.user.role = 'pos_user'
    former.user.isOwner = false
    mockAuthWithCompany.mockResolvedValueOnce(former)
    expect((await updateRestaurantOrder(putOrderRequest(order.id,legacy),ctx)).status).toBe(403)
    expect(await readOrder()).toEqual(original)
    const keyOnly = putOrderRequest(order.id,legacy)
    keyOnly.headers.set('Idempotency-Key', KEY_2)
    expect((await updateRestaurantOrder(keyOnly,ctx)).status).toBe(400)
    for (const [extra, status] of [
      [{tipAmount:'1.000'},409],
      [{driverName:'Other'},400],
      [{expectedUpdatedAt:order.updatedAt.toISOString()},400],
    ] as const) {
      expect((await updateRestaurantOrder(putOrderRequest(order.id,{...legacy,...extra}),ctx)).status).toBe(status)
      expect(await readOrder()).toEqual(original)
    }
    expect((await updateRestaurantOrder(putOrderRequest(order.id,{...legacy,tipAmount:'0.000'}),ctx)).status).toBe(200)
    expect((await createSale(saleRequest(body,KEY_1))).headers.get('Idempotent-Replay')).toBe('true')
    expect((await createSale(saleRequest(body,KEY_2))).status).toBe(409)
    expect((await db.select().from(schema.sales))).toHaveLength(1)
  })

  it('refuses a pre-deployment uncommitted attempt with no line identity',async()=>{
    const order=await seedOrder(TENANT_A)
    const res=await createSale(saleRequest(validSaleBody(TENANT_A,{restaurantOrderId:order.id}),KEY_1))
    expect(res.status).toBe(400)
    expect(await db.select().from(schema.sales)).toHaveLength(0)
  })


  // Model a current client separately from the pre-deployment requests above.
  const acceptedRequests=new Map<string,Record<string,unknown>>()
  async function confirmedSale(input:Record<string,unknown>,key:string){
    if(input.isReturn || !input.restaurantOrderId)return saleRequest(input,key)
    const id=String(input.restaurantOrderId)
    const previous=acceptedRequests.get(id)
    if(previous)return saleRequest(previous,key)
    const [order]=await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,id))
    const lines=await db.select().from(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.orderId,id))
    const body:Record<string,unknown>={...input,orderType:order.orderType,expectedUpdatedAt:order.updatedAt,
      cartItems:lines.filter(line=>line.quantity>0).map(line=>({restaurantOrderItemId:line.id,itemId:line.itemId,name:line.itemName,
        quantity:line.quantity,unitPrice:line.unitPrice,total:mulMoney(line.unitPrice,String(line.quantity),'KWD')}))}
    for(const field of ['subtotal','discount','tax','tipAmount','total','amountPaid','creditAmount']){
      if(body[field]!=null) body[field]=String(body[field])
    }
    if(input.discount){body.discountType='fixed';body.discountReason='Guest discount'}
    if(input.tax){
      const [account]=await db.select().from(schema.chartOfAccounts).where(and(
        eq(schema.chartOfAccounts.tenantId,order.tenantId),eq(schema.chartOfAccounts.accountNumber,'2100')))
      const [template]=await db.insert(schema.taxTemplates).values({tenantId:order.tenantId,name:'VAT'}).returning()
      await db.insert(schema.taxTemplateItems).values({tenantId:order.tenantId,taxTemplateId:template.id,
        taxName:'VAT',rate:'10',includedInPrice:false,accountId:account.id})
      await db.update(schema.items).set({taxTemplateId:template.id}).where(eq(schema.items.id,lines[0].itemId!))
    }
    await db.update(schema.restaurantOrders).set({tipAmount:String(input.tipAmount??0),
      ...(input.discount?{discountType:'fixed',discountValue:String(input.discount),discountReason:'Guest discount'}:{})})
      .where(eq(schema.restaurantOrders.id,id))
    acceptedRequests.set(id,body)
    return saleRequest(body,key)
  }

  async function versionedOrder(id:string,body:Record<string,unknown>){
    const [order]=await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,id))
    const req=putOrderRequest(id,{...body,expectedUpdatedAt:order.updatedAt,
      ...(body.tipAmount!==undefined&&{tipAmount:String(body.tipAmount)})})
    req.headers.set('Idempotency-Key',crypto.randomUUID())
    return req
  }
  async function afterRefusedTip(id:string){
    const rejected=await updateRestaurantOrder(await versionedOrder(id,{status:'completed',tipAmount:5}),
      {params:Promise.resolve({id})})
    expect(rejected.status).toBe(400)
    return versionedOrder(id,{status:'completed'})
  }

  async function seedRecipePortions(
    quantities: number[],
    ingredient: { quantity: string; baseQuantity?: string },
  ) {
    const order = await seedOrder(TENANT_A)
    const [table] = await db.insert(schema.restaurantTables).values({
      tenantId: TENANT_A.tenantId, name: 'Recipe table', status: 'occupied', currentOrderId: order.id,
    }).returning()
    const total = mulMoney('5.000', String(quantities.reduce((sum, quantity) => sum + quantity, 0)), 'KWD')
    await db.update(schema.restaurantOrders).set({ subtotal: total, total, orderType: 'dine_in', tableId: table.id })
      .where(eq(schema.restaurantOrders.id, order.id))
    await db.delete(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.orderId, order.id))
    await db.insert(schema.restaurantOrderItems).values(quantities.map((quantity) => ({
      tenantId: TENANT_A.tenantId, orderId: order.id, itemId: TENANT_A.itemId,
      itemName: 'Burger', quantity, unitPrice: '5.000',
    })))
    const [recipe] = await db.insert(schema.recipes).values({
      tenantId: TENANT_A.tenantId, itemId: TENANT_A.itemId, name: 'R8 recipe',
    }).returning()
    const { quantity, baseQuantity } = ingredient
    let ingredientId = TENANT_A.ingredientItemId
    if (baseQuantity !== undefined) {
      const [flour] = await db.insert(schema.items).values({
        tenantId: TENANT_A.tenantId, name: 'Recipe flour', unit: 'kg', trackStock: true, costPrice: '1.200',
      }).returning()
      ingredientId = flour.id
      await db.insert(schema.warehouseStock).values({
        tenantId: TENANT_A.tenantId, itemId: ingredientId, warehouseId: TENANT_A.warehouseId, currentStock: '100.000',
      })
    }
    const [recipeIngredient] = await db.insert(schema.recipeIngredients).values({
      tenantId: TENANT_A.tenantId, ingredientItemId: ingredientId, recipeId: recipe.id, quantity,
      ...(baseQuantity === undefined ? { unit: 'kg' } : {
        unit: 'g', itemUnitId: await recipeGramMapping(ingredientId), conversionFactor: '0.001',
        baseQuantity, baseUnitCode: 'kg', unitVersion: 1, quantityIncrement: '0.0001',
      }),
    }).returning()
    return { order, table, recipe, recipeIngredient }
  }

  async function recipeGramMapping(ingredientItemId: string) {
    const { tenantId } = TENANT_A
    await db.insert(schema.unitsOfMeasure)
      .values({ tenantId, code: 'g', nameEn: 'Gram', nameAr: 'غرام' }).onConflictDoNothing()
    const [unit] = await db.select({ id: schema.unitsOfMeasure.id }).from(schema.unitsOfMeasure)
      .where(and(eq(schema.unitsOfMeasure.tenantId, tenantId), eq(schema.unitsOfMeasure.code, 'g')))
    const [gram] = await db.insert(schema.itemUnits).values({
      tenantId, itemId: ingredientItemId, unitId: unit.id, conversionFactor: '0.001',
      quantityIncrement: '0.0001', allowPurchase: true, allowSale: false, allowConsumption: true,
    }).returning()
    return gram.id
  }

  async function recipeStockState(orderId: string, ingredientId = TENANT_A.ingredientItemId) {
    const [stock] = await db.select({ balance: schema.warehouseStock.currentStock }).from(schema.warehouseStock)
      .where(and(eq(schema.warehouseStock.warehouseId, TENANT_A.warehouseId), eq(schema.warehouseStock.itemId, ingredientId)))
    const movements = await db.select({ quantity: schema.stockMovements.quantity }).from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.referenceType, 'restaurant_order'),
        eq(schema.stockMovements.referenceId, orderId), eq(schema.stockMovements.itemId, ingredientId)))
    return { balance: stock.balance, movements }
  }

  it.each([
    { scenario: 'legacy base quantity', portions: [1], quantity: '0.2500', baseQuantity: undefined, expected: '0.250' },
    { scenario: '250 g snapshot', portions: [1], quantity: '250.0000', baseQuantity: '0.250', expected: '0.250' },
    { scenario: 'two 2.5 g lines', portions: [1, 1], quantity: '2.5000', baseQuantity: '0.0025', expected: '0.005' },
  ])('R8 settles $scenario at the combined base precision in Orders', async ({ portions, quantity, baseQuantity, expected }) => {
    const { order, recipeIngredient } = await seedRecipePortions(portions, { quantity, baseQuantity })
    const ingredientId = recipeIngredient.ingredientItemId
    await db.update(schema.warehouseStock).set({ currentStock: '300.000' })
      .where(eq(schema.warehouseStock.itemId, ingredientId))
    const request = await versionedOrder(order.id, { status: 'completed' })
    const params = Promise.resolve({ id: order.id })
    const response = await updateRestaurantOrder(new NextRequest(request.clone()), { params })
    expect({ status: response.status, body: await response.json() }).toMatchObject({
      status: 200, body: { status: 'completed', saleId: expect.any(String) },
    })
    const posted = await recipeStockState(order.id, ingredientId)
    expect(posted.movements.length).toBeGreaterThan(0)
    expect({
      balance: posted.balance,
      posted: posted.movements.reduce((sum, movement) => addMoney(sum, movement.quantity, 'KWD'), '0.000'),
    }).toEqual({ balance: subMoney('300.000', expected, 'KWD'), posted: expected })

    const replay = await updateRestaurantOrder(request, { params })
    expect(replay.status).toBe(200)
    expect(await recipeStockState(order.id, ingredientId)).toEqual(posted)
  })

  it.each([
    { scenario: 'legacy base', quantity: '0.0025', baseQuantity: undefined },
    { scenario: 'gram snapshot', quantity: '2.5000', baseQuantity: '0.0025' },
  ])('R8 rolls back an unrepresentable $scenario recipe in Orders', async ({ quantity, baseQuantity }) => {
    const { order, table, recipeIngredient } = await seedRecipePortions([1], { quantity, baseQuantity })
    const params = Promise.resolve({ id: order.id })
    const state = async () => ({
      counter: await db.select().from(schema.documentCounters),
      sales: await db.select().from(schema.sales),
      lines: await db.select().from(schema.saleItems),
      payments: await db.select().from(schema.payments),
      stock: await db.select().from(schema.warehouseStock).orderBy(schema.warehouseStock.id),
      movements: await db.select().from(schema.stockMovements),
      gl: await db.select().from(schema.glEntries),
      idempotency: await db.select().from(schema.idempotencyKeys),
      order: await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, order.id)),
      table: await db.select().from(schema.restaurantTables).where(eq(schema.restaurantTables.id, table.id)),
    })
    const before = await state()
    const request = await versionedOrder(order.id, { status: 'completed' })
    const response = await updateRestaurantOrder(new NextRequest(request.clone()), { params })
    const body = await response.json()
    const after = await state()
    expect({
      status: response.status, code: body.code,
      unchanged: (Object.keys(before) as Array<keyof typeof before>)
        .filter((key) => isDeepStrictEqual(before[key], after[key])),
      ingredient: await recipeStockState(order.id, recipeIngredient.ingredientItemId),
    }).toEqual({
      status: 400, code: 'UOM_QTY_NOT_REPRESENTABLE', unchanged: Object.keys(before),
      ingredient: { balance: '100.000', movements: [] },
    })
    await db.update(schema.recipeIngredients)
      .set(baseQuantity === undefined ? { quantity: '0.0050' } : { quantity: '5.0000', baseQuantity: '0.005' })
      .where(eq(schema.recipeIngredients.id, recipeIngredient.id))
    const retry = await updateRestaurantOrder(request, { params })
    expect(retry.status).toBe(200)
    expect(await recipeStockState(order.id, recipeIngredient.ingredientItemId))
      .toEqual({ balance: '99.995', movements: [{ quantity: '0.005' }] })
  })

  it('R8 locks both returned recipe ingredients before the return invoice takes tenant usage', async () => {
    const { order, recipe } = await seedRecipePortions([1], { quantity: '0.2500' })
    const [secondIngredient] = await db.insert(schema.items).values({
      tenantId: TENANT_A.tenantId, name: 'Second recipe ingredient', sku: 'R8-RETURN-INGREDIENT', trackStock: true,
    }).returning()
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_A.tenantId, warehouseId: TENANT_A.warehouseId,
      itemId: secondIngredient.id, currentStock: '100.000',
    })
    await db.insert(schema.recipeIngredients).values({
      tenantId: TENANT_A.tenantId, ingredientItemId: secondIngredient.id, recipeId: recipe.id, quantity: '0.5000',
    })
    const completed = await updateRestaurantOrder(await versionedOrder(order.id, { status: 'completed' }),
      { params: Promise.resolve({ id: order.id }) })
    const result = await completed.json()
    expect({ status: completed.status, body: result }).toMatchObject({ status: 200 })
    expect(await recipeStockState(order.id)).toEqual({ balance: '99.750', movements: [{ quantity: '0.250' }] })
    expect(await recipeStockState(order.id, secondIngredient.id))
      .toEqual({ balance: '99.500', movements: [{ quantity: '0.500' }] })
    const [line] = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, result.saleId))
    expect(line.restaurantOrderItemId).toEqual(expect.any(String))

    const captured: TracedQuery[] = []
    const returned = await (async () => {
      tracedQueries = captured
      try {
        return await createSale(saleRequest(validSaleBody(TENANT_A, {
          isReturn: true, returnAgainst: result.saleId, refundMethod: 'cash', refundAmount: 5,
          subtotal: -5, total: -5, amountPaid: 0,
          cartItems: [{
            itemId: TENANT_A.itemId, name: line.itemName, quantity: -1,
            unitPrice: 5, total: -5, originalSaleItemId: line.id,
          }],
        }), crypto.randomUUID()))
      } finally {
        tracedQueries = undefined
      }
    })()
    const refund = await returned.json()
    expect({ status: returned.status, body: refund }).toMatchObject({ status: 200 })
    const restores = await db.select({ itemId: schema.stockMovements.itemId, quantity: schema.stockMovements.quantity })
      .from(schema.stockMovements).where(and(eq(schema.stockMovements.referenceType, 'return'),
        eq(schema.stockMovements.referenceId, refund.id), eq(schema.stockMovements.type, 'in')))
    expect(restores).toEqual(expect.arrayContaining([
      { itemId: TENANT_A.ingredientItemId, quantity: '0.250' },
      { itemId: secondIngredient.id, quantity: '0.500' },
    ]))

    const ingredientIds = [TENANT_A.ingredientItemId, secondIngredient.id]
    const locks = captured.flatMap(({ text, values }, index) => {
      const table = text.match(/\bfrom\s+"(items|warehouse_stock)"/i)?.[1]
      if (!table || !/\bfor\s+(no key update|key share|update|share)\b/i.test(text)) return []
      return ingredientIds.filter((id) => values.includes(id))
        .map((id) => ({ table, ingredient: ingredientIds.indexOf(id) + 1, index }))
    })
    // The sales INSERT fires track_storage, which acquires tenant_usage (lock order 12).
    const saleInsert = captured.findIndex(({ text }) => /^insert into "sales"/i.test(text.trim()))
    expect(saleInsert).toBeGreaterThanOrEqual(0)
    expect(locks).toEqual(expect.arrayContaining(
      ingredientIds.flatMap((_, index) => ['items', 'warehouse_stock']
        .map((table) => expect.objectContaining({ table, ingredient: index + 1 }))),
    ))
    expect({ saleInsert, lateLocks: locks.filter((lock) => lock.index >= saleInsert) })
      .toEqual({ saleInsert, lateLocks: [] })
  })

  it.each([
    { scenario: 'a full two-line return', returnLineCount: 2 },
    { scenario: 'a single-line return', returnLineCount: 1 },
  ])('R8 conserves the original aggregate recipe movement on $scenario', async ({ returnLineCount }) => {
    const { order, recipeIngredient } = await seedRecipePortions([1, 1], { quantity: '2.5000', baseQuantity: '0.0025' })
    const ingredientId = recipeIngredient.ingredientItemId
    const balances = () => db.select({
      warehouseId: schema.warehouseStock.warehouseId, quantity: schema.warehouseStock.currentStock,
    }).from(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, ingredientId))
    const movements = () => db.select({
      warehouseId: schema.stockMovements.warehouseId, quantity: schema.stockMovements.quantity,
      type: schema.stockMovements.type, referenceType: schema.stockMovements.referenceType,
      referenceId: schema.stockMovements.referenceId,
    }).from(schema.stockMovements).where(eq(schema.stockMovements.itemId, ingredientId))
      .orderBy(schema.stockMovements.type, schema.stockMovements.referenceId, schema.stockMovements.id)
    expect(await balances()).toEqual([{ warehouseId: TENANT_A.warehouseId, quantity: '100.000' }])

    const completed = await updateRestaurantOrder(await versionedOrder(order.id, { status: 'completed' }),
      { params: Promise.resolve({ id: order.id }) })
    const original = await completed.json()
    expect({ status: completed.status, body: original }).toMatchObject({
      status: 200, body: { status: 'completed', saleId: expect.any(String) },
    })
    const outbound = {
      warehouseId: TENANT_A.warehouseId, quantity: '0.005', type: 'out',
      referenceType: 'restaurant_order', referenceId: order.id,
    }
    expect(await movements()).toEqual([outbound])
    expect(await balances()).toEqual([{ warehouseId: TENANT_A.warehouseId, quantity: '99.995' }])
    const lines = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, original.saleId))
      .orderBy(schema.saleItems.id)
    expect(lines).toHaveLength(2)
    expect(new Set(lines.map((line) => line.restaurantOrderItemId)).size).toBe(2)
    const amount = returnLineCount * 5
    const key = crypto.randomUUID()
    const payload = validSaleBody(TENANT_A, {
      isReturn: true, returnAgainst: original.saleId, refundMethod: 'cash', refundAmount: amount,
      subtotal: -amount, total: -amount, amountPaid: 0,
      cartItems: lines.slice(0, returnLineCount).map((line) => ({
        itemId: line.itemId, name: line.itemName, quantity: -1, unitPrice: 5,
        total: -5, originalSaleItemId: line.id,
      })),
    })
    const returned = await createSale(saleRequest(payload, key))
    const refund = await returned.json()
    const after = { balances: await balances(), movements: await movements() }
    const inbound = after.movements.filter((movement) => movement.type === 'in')
    expect(after.movements.filter((movement) => movement.type !== 'in')).toEqual([outbound])
    if (returnLineCount === 2) {
      expect({ status: returned.status, body: refund }).toMatchObject({
        status: 200, body: { id: expect.any(String) },
      })
      expect({ balances: after.balances, inbound }).toEqual({
        balances: [{ warehouseId: TENANT_A.warehouseId, quantity: '100.000' }],
        inbound: [{
          warehouseId: TENANT_A.warehouseId, quantity: '0.005', type: 'in',
          referenceType: 'return', referenceId: refund.id,
        }],
      })
      const replay = await createSale(saleRequest(payload, key))
      expect(replay.status).toBe(200)
      expect(await replay.json()).toMatchObject({ id: refund.id })
      expect({ balances: await balances(), movements: await movements() }).toEqual(after)
    } else {
      // A return of one dish cannot consume the combined ingredient entitlement of both dishes.
      if (returned.status !== 200) {
        expect({ status: returned.status, body: refund }).toMatchObject({
          status: 400, body: { code: 'UOM_QTY_NOT_REPRESENTABLE' },
        })
        expect(inbound).toEqual([])
      }
      const restored = inbound.reduce((sum, movement) => sum + parseBaseQuantityText(movement.quantity).mills, BigInt(0))
      expect(after.balances).toEqual([
        { warehouseId: TENANT_A.warehouseId, quantity: formatBaseQuantity(parseBaseQuantityText('99.995').mills + restored) },
      ])
      for (const movement of inbound) {
        expect(movement).toMatchObject({
          warehouseId: TENANT_A.warehouseId, referenceType: 'return', referenceId: refund.id,
        })
      }
      expect(restored).toBeLessThan(parseBaseQuantityText('0.005').mills)
    }
  })

  it('links restaurant_orders.sale_id in the sale transaction and rejects a second key with 409', async () => {
    const order = await seedOrder(TENANT_A)

    const first = await createSale(
      await confirmedSale(validSaleBody(TENANT_A, { restaurantOrderId: order.id }), KEY_1),
    )
    expect(first.status).toBe(200)
    const saleJson = (await first.json()) as { id: string; invoiceNo: string }

    const [linkedOrder] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(linkedOrder.saleId).toBe(saleJson.id)

    const [createdSale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleJson.id))
    expect(createdSale.restaurantOrderId).toBe(order.id)

    const second = await createSale(
      await confirmedSale(validSaleBody(TENANT_A, { restaurantOrderId: order.id }), KEY_2),
    )
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: 'Restaurant order already invoiced' })

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    const [counter] = await db
      .select()
      .from(schema.documentCounters)
      .where(and(eq(schema.documentCounters.tenantId, TENANT_A.tenantId), eq(schema.documentCounters.series, 'INV')))
    expect(counter.lastValue).toBe(BigInt(1))
    expect(
      await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_2)),
    ).toHaveLength(0)
  })

  it('reuses the existing POS sale on PUT completion without skipSaleCreation', async () => {
    const order = await seedOrder(TENANT_A)

    const saleRes = await createSale(
      await confirmedSale(validSaleBody(TENANT_A, { restaurantOrderId: order.id }), KEY_1),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, { status: 'completed' }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const updatedOrder = (await putRes.json()) as { status: string; saleId: string | null }
    expect(updatedOrder.status).toBe('completed')
    expect(updatedOrder.saleId).toBe(saleJson.id)

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    expect(await db.select().from(schema.payments)).toHaveLength(1)
    const [counter] = await db
      .select()
      .from(schema.documentCounters)
      .where(and(eq(schema.documentCounters.tenantId, TENANT_A.tenantId), eq(schema.documentCounters.series, 'INV')))
    expect(counter.lastValue).toBe(BigInt(1))
  })

  it.each(['another_order', 'another_tenant'] as const)(
    'refuses PUT completion with skipSaleCreation and a saleId of %s',
    async (kind) => {
      const targetOrder = await seedOrder(TENANT_A, 'ORD-TARGET')

      let foreignSaleId: string
      if (kind === 'another_order') {
        const otherOrder = await seedOrder(TENANT_A, 'ORD-OTHER')
        const otherSaleRes = await createSale(
          await confirmedSale(validSaleBody(TENANT_A, { restaurantOrderId: otherOrder.id }), KEY_2),
        )
        expect(otherSaleRes.status).toBe(200)
        foreignSaleId = ((await otherSaleRes.json()) as { id: string }).id
      } else {
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
        const otherTenantOrder = await seedOrder(TENANT_B, 'ORD-B-1')
        const otherTenantSaleRes = await createSale(
          await confirmedSale(validSaleBody(TENANT_B, { restaurantOrderId: otherTenantOrder.id }), KEY_3),
        )
        expect(otherTenantSaleRes.status).toBe(200)
        foreignSaleId = ((await otherTenantSaleRes.json()) as { id: string }).id
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
      }

      const res = await updateRestaurantOrder(
        await versionedOrder(targetOrder.id, {
          status: 'completed',
          skipSaleCreation: true,
          saleId: foreignSaleId,
        }),
        { params: Promise.resolve({ id: targetOrder.id }) },
      )
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'The sale does not belong to this order' })

      const [unchangedOrder] = await db
        .select()
        .from(schema.restaurantOrders)
        .where(eq(schema.restaurantOrders.id, targetOrder.id))
      expect(unchangedOrder.status).toBe('closed')
      expect(unchangedOrder.saleId).toBeNull()
    },
  )

  it('completes an open POS dine-in order once with skipSaleCreation, releases the table, and deducts stock/ingredients once (F8)', async () => {
    const [table] = await db
      .insert(schema.restaurantTables)
      .values({
        tenantId: TENANT_A.tenantId,
        name: 'Table 1',
        capacity: 4,
        status: 'available',
      })
      .returning()

    const [recipe] = await db
      .insert(schema.recipes)
      .values({
        tenantId: TENANT_A.tenantId,
        itemId: TENANT_A.itemId,
        name: 'Burger Recipe',
        isActive: true,
      })
      .returning()

    await db.insert(schema.recipeIngredients).values({
      tenantId: TENANT_A.tenantId,
      recipeId: recipe.id,
      ingredientItemId: TENANT_A.ingredientItemId,
      quantity: '2.0000',
    })

    // 1. POS creates the dine-in order with status 'open' and occupies the table.
    const createOrderRes = await createRestaurantOrder(
      new NextRequest('http://localhost/api/restaurant-orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          tableId: table.id,
          customerId: TENANT_A.customerId,
          orderType: 'dine_in',
          items: [{ itemId: TENANT_A.itemId, quantity: 1, unitPrice: '5.000' }],
        }),
      }),
    )
    expect(createOrderRes.status).toBe(200)
    const createdOrder = (await createOrderRes.json()) as { id: string; status: string; updatedAt: string }
    expect(createdOrder.status).toBe('open')

    const [occupiedTable] = await db
      .select()
      .from(schema.restaurantTables)
      .where(eq(schema.restaurantTables.id, table.id))
    expect(occupiedTable.status).toBe('occupied')

    // 2. POS sends the line item to the open restaurant order.
    const addItemRes = await addRestaurantOrderItem(
      new NextRequest(`http://localhost/api/restaurant-orders/${createdOrder.id}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          itemId: TENANT_A.itemId,
          itemName: 'Burger',
          quantity: 2,
          unitPrice: '5.000',
          expectedUpdatedAt: createdOrder.updatedAt,
        }),
      }),
      { params: Promise.resolve({ id: createdOrder.id }) },
    )
    expect(addItemRes.status).toBe(200)

    // Creating an empty order is no longer possible. Remove the held first
    // line, retaining the original single two-unit sale and stock assertions.
    const added=await addItemRes.json()
    const itemId=added.items.find((line:{quantity:number})=>line.quantity===1).id
    const {DELETE}=await import('../restaurant-orders/[id]/items/[itemId]/route')
    const removed=await DELETE(new NextRequest('http://localhost/api/restaurant-orders/'+createdOrder.id+'/items/'+itemId,{
      method:'DELETE',headers:{'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
      body:JSON.stringify({expectedUpdatedAt:added.updatedAt})
    }),{params:Promise.resolve({id:createdOrder.id,itemId})})
    expect(removed.status).toBe(200)

    // 3. POS pays the sale linked to that open restaurant order.
    const saleRes = await createSale(
      await confirmedSale(validSaleBody(TENANT_A, { restaurantOrderId: createdOrder.id }), KEY_1),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // 4. POS completes the open order with skipSaleCreation and the linked saleId.
    const completeBody = {
      status: 'completed',
      skipSaleCreation: true,
      saleId: saleJson.id,
    }
    const firstPut = await updateRestaurantOrder(
      await versionedOrder(createdOrder.id, completeBody),
      { params: Promise.resolve({ id: createdOrder.id }) },
    )
    expect(firstPut.status).toBe(200)
    const completedOrder = (await firstPut.json()) as { status: string; saleId: string | null }
    expect(completedOrder.status).toBe('completed')
    expect(completedOrder.saleId).toBe(saleJson.id)

    const [releasedTable] = await db
      .select()
      .from(schema.restaurantTables)
      .where(eq(schema.restaurantTables.id, table.id))
    expect(releasedTable.status).toBe('available')

    const [burgerStockAfterFirst] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(
        eq(schema.warehouseStock.tenantId, TENANT_A.tenantId),
        eq(schema.warehouseStock.itemId, TENANT_A.itemId),
      ))
    expect(Number(burgerStockAfterFirst.currentStock)).toBe(98)

    const [bunStockAfterFirst] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(
        eq(schema.warehouseStock.tenantId, TENANT_A.tenantId),
        eq(schema.warehouseStock.itemId, TENANT_A.ingredientItemId),
      ))
    expect(Number(bunStockAfterFirst.currentStock)).toBe(96)

    const movementsAfterFirst = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_A.tenantId))
    expect(movementsAfterFirst.filter((m) => m.referenceType === 'sale')).toHaveLength(1)
    expect(movementsAfterFirst.filter((m) => m.referenceType === 'restaurant_order')).toHaveLength(1)

    // 5. Calling the exact same completion PUT again returns 200 with no second deduction.
    const secondPut = await updateRestaurantOrder(
      await versionedOrder(createdOrder.id, completeBody),
      { params: Promise.resolve({ id: createdOrder.id }) },
    )
    expect(secondPut.status).toBe(200)
    const repeatedOrder = (await secondPut.json()) as { status: string; saleId: string | null }
    expect(repeatedOrder.status).toBe('completed')

    const [burgerStockAfterSecond] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(
        eq(schema.warehouseStock.tenantId, TENANT_A.tenantId),
        eq(schema.warehouseStock.itemId, TENANT_A.itemId),
      ))
    expect(Number(burgerStockAfterSecond.currentStock)).toBe(98)

    const [bunStockAfterSecond] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(
        eq(schema.warehouseStock.tenantId, TENANT_A.tenantId),
        eq(schema.warehouseStock.itemId, TENANT_A.ingredientItemId),
      ))
    expect(Number(bunStockAfterSecond.currentStock)).toBe(96)

    const movementsAfterSecond = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_A.tenantId))
    expect(movementsAfterSecond.filter((m) => m.referenceType === 'sale')).toHaveLength(1)
    expect(movementsAfterSecond.filter((m) => m.referenceType === 'restaurant_order')).toHaveLength(1)
    expect(await db.select().from(schema.sales)).toHaveLength(1)
  })

  it('refuses a sale for a cancelled restaurant order with 409, leaving sales, payments, and counter unchanged (F4)', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-CANCELLED', 'cancelled')
    await db.insert(schema.documentCounters).values({
      tenantId: TENANT_A.tenantId,
      series: 'INV',
      lastValue: BigInt(5),
    })

    const res = await createSale(
      await confirmedSale(validSaleBody(TENANT_A, { restaurantOrderId: order.id }), KEY_1),
    )
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Restaurant order cannot be invoiced' })

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.payments)).toHaveLength(0)
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)

    const [counter] = await db
      .select()
      .from(schema.documentCounters)
      .where(and(eq(schema.documentCounters.tenantId, TENANT_A.tenantId), eq(schema.documentCounters.series, 'INV')))
    expect(counter.lastValue).toBe(BigInt(5))

    const [unchangedOrder] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(unchangedOrder.status).toBe('cancelled')
    expect(unchangedOrder.saleId).toBeNull()
  })

  it('stores subtotal, tax, tip, and total from the linked sale on skipSaleCreation completion and leaves the order unchanged on repeat (R3)', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-DISCOUNT', 'open')

    // Linked sale has a 2.000 discount, 0.800 tax, and 0.500 tip -> total 9.300,
    // which differs from the recomputed order total of 10.000 (0.000 tax).
    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          discount: 2,
          tax: 0.8,
          taxBreakdown: [{ taxName: 'VAT', rate: 10, amount: 0.8, includedInPrice: false }],
          tipAmount: 0.5,
          total: 9.3,
          amountPaid: 9.3,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    const completeBody = {
      status: 'completed',
      skipSaleCreation: true,
      saleId: saleJson.id,
    }

    const firstPut = await updateRestaurantOrder(
      await versionedOrder(order.id, completeBody),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(firstPut.status).toBe(200)
    const completed = (await firstPut.json()) as {
      status: string
      saleId: string | null
      subtotal: string
      taxAmount: string
      tipAmount: string
      total: string
      updatedAt: string
    }
    expect(completed.status).toBe('completed')
    expect(completed.saleId).toBe(saleJson.id)
    expect(completed.subtotal).toBe('10.000')
    expect(completed.taxAmount).toBe('0.800')
    expect(completed.tipAmount).toBe('0.500')
    expect(completed.total).toBe('9.300')

    // The tip of the invoice and the tip of the order are read before the
    // repeated completion: the replay of the completion changes neither of them.
    const [invoiceBeforeReplay] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleJson.id))
    const [orderBeforeReplay] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))

    const secondPut = await updateRestaurantOrder(
      await versionedOrder(order.id, completeBody),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(secondPut.status).toBe(200)
    const repeated = (await secondPut.json()) as typeof completed
    expect(repeated).toEqual(completed)

    const [invoiceAfterReplay] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleJson.id))
    const [orderAfterReplay] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(residualOfInvoice(invoiceAfterReplay)).toBe(residualOfInvoice(invoiceBeforeReplay))
    expect(orderAfterReplay.tipAmount).toBe(orderBeforeReplay.tipAmount)

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.status).toBe('completed')
    expect(persisted.subtotal).toBe('10.000')
    expect(persisted.taxAmount).toBe('0.800')
    expect(persisted.tipAmount).toBe('0.500')
    expect(persisted.total).toBe('9.300')
    expect(persisted.updatedAt?.toISOString()).toBe(completed.updatedAt)
  })

  it('stores the tip of the linked sale on the order and takes the tip the invoice records when the total is not subtotal + tax + tip', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-LOYALTY', 'open')

    // A loyalty redemption takes 1.000 off the total of the sale and has no column of
    // its own: the part of the total that is neither the subtotal nor the tax is
    // tip - 1.000, never the tip. The tip of the invoice is the tip the invoice
    // records, so the redemption changes nothing about it.
    await seedLoyaltyProgram(TENANT_A)

    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          tipAmount: 0.5,
          loyaltyPointsRedeemed: 100,
          total: 9.5,
          amountPaid: 9.5,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // The sale stored its tip on the order it invoices, in the transaction of the sale.
    const [linked] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(linked.tipAmount).toBe('0.500')

    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, {
        status: 'completed',
        skipSaleCreation: true,
        saleId: saleJson.id,
      }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      status: string
      subtotal: string
      taxAmount: string
      tipAmount: string
      total: string
    }
    expect(completed.status).toBe('completed')
    expect(completed.subtotal).toBe('10.000')
    expect(completed.taxAmount).toBe('0.000')
    expect(completed.total).toBe('9.500')
    // The tip the invoice records, not the 0.000 the totals of the sale would give.
    expect(completed.tipAmount).toBe('0.500')
  })

  it.each([
    { storedTip: '0.750', orderNo: 'ORD-DRAFT-TIP' },
    { storedTip: '0.000', orderNo: 'ORD-NO-TIP' },
  ])(
    'flags the tip of $storedTip an order carries when its invoice records no tip, and writes none',
    async ({ storedTip, orderNo }) => {
      const order = await seedOrder(TENANT_A, orderNo, 'closed')
      await db
        .update(schema.restaurantOrders)
        .set({ tipAmount: storedTip })
        .where(eq(schema.restaurantOrders.id, order.id))

      // An invoice written before the rule existed: it records no tip of its own,
      // so the tip the order carries is a tip of its own that the invoice knows
      // nothing about. Its total is a fils above subtotal - discount + tax, so
      // the part of it that is neither the subtotal nor the tax is 0.501.
      const [sale] = await db
        .insert(schema.sales)
        .values({
          tenantId: TENANT_A.tenantId,
          branchId: TENANT_A.branchId,
          invoiceNo: `INV-${orderNo}`,
          subtotal: '10.000',
          discountAmount: '2.000',
          taxAmount: '0.800',
          total: '9.301',
          paidAmount: '9.301',
          status: 'completed',
          restaurantOrderId: order.id,
          createdBy: TENANT_A.userId,
        })
        .returning()
      await db.insert(schema.payments).values({
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        saleId: sale.id,
        amount: '9.301',
        method: 'cash',
      })
      await db
        .update(schema.restaurantOrders)
        .set({ saleId: sale.id })
        .where(eq(schema.restaurantOrders.id, order.id))

      const putRes = await updateRestaurantOrder(
        await versionedOrder(order.id, { status: 'completed' }),
        { params: Promise.resolve({ id: order.id }) },
      )
      expect(putRes.status).toBe(200)
      const completed = (await putRes.json()) as {
        status: string
        saleId: string | null
        subtotal: string
        taxAmount: string
        tipAmount: string
        total: string
        tipReconciliation?: { reason: string; invoiceId: string; invoiceNo: string }
      }
      expect(completed.status).toBe('completed')
      expect(completed.saleId).toBe(sale.id)
      expect(completed.subtotal).toBe('10.000')
      expect(completed.taxAmount).toBe('0.800')
      expect(completed.total).toBe('9.301')
      // The tip of the order is the tip of its invoice, and the invoice
      // records no tip: no tip is written, and the case waits for a person.
      expect(completed.tipAmount).toBe(storedTip)
      expect(completed.tipReconciliation?.reason).toBe('TIP_NOT_RECORDED')
      expect(completed.tipReconciliation?.invoiceId).toBe(sale.id)

      const [persisted] = await db
        .select()
        .from(schema.restaurantOrders)
        .where(eq(schema.restaurantOrders.id, order.id))
      expect(persisted.tipAmount).toBe(storedTip)
      expect(await db.select().from(schema.sales)).toHaveLength(1)
    },
  )

  it('never writes the residual of an invoice that records no tip', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-RESIDUAL-TIP', 'open')

    // An invoice written before the rule existed: it records no tip of its own.
    // It is paid in two tenders and its total carries a residual of 0.501 above
    // its lines. The residual is a tip as much as it is a rounding of the
    // invoice, so it is never written as a tip: the case waits for a person.
    const [sale] = await db
      .insert(schema.sales)
      .values({
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        invoiceNo: 'INV-RESIDUAL-TIP',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '10.501',
        paidAmount: '10.501',
        status: 'completed',
        restaurantOrderId: order.id,
        createdBy: TENANT_A.userId,
      })
      .returning()
    await db.insert(schema.payments).values([
      {
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        saleId: sale.id,
        amount: '5.000',
        method: 'cash',
      },
      {
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        saleId: sale.id,
        amount: '5.501',
        method: 'card',
      },
    ])
    await db
      .update(schema.restaurantOrders)
      .set({ saleId: sale.id })
      .where(eq(schema.restaurantOrders.id, order.id))

    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, {
        status: 'completed',
        skipSaleCreation: true,
        saleId: sale.id,
      }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      subtotal: string
      taxAmount: string
      tipAmount: string
      total: string
      tipReconciliation?: { reason: string; invoiceId: string; invoiceNo: string }
    }
    expect(completed.subtotal).toBe('10.000')
    expect(completed.taxAmount).toBe('0.000')
    expect(completed.total).toBe('10.501')
    // The residual of the invoice is not a tip: no tip is written, and the
    // case waits for a person.
    expect(completed.tipAmount).toBe('0.000')
    expect(completed.tipReconciliation?.reason).toBe('TIP_NOT_RECORDED')
    expect(completed.tipReconciliation?.invoiceId).toBe(sale.id)

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.000')

    // The case waits for a person: it is written in the log of the company.
    const reconciliation = await db
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityId, order.id))
    expect(reconciliation.length).toBeGreaterThan(0)
    expect(reconciliation.some((row) => row.description?.includes('reconciliation'))).toBe(true)
  })

  it('keeps the tip of an invoice that records one when the invoice is replayed, and a return leaves the order alone', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-SPLIT-TIP', 'open')

    // The invoice is paid in two tenders and carries a tip of 0.501: the fils
    // are the third decimal of the currency, so a tip of 0.500 would hide a
    // rounding of a fils.
    const saleBody = validSaleBody(TENANT_A, {
      restaurantOrderId: order.id,
      paymentMethod: undefined,
      amountPaid: 0,
      subtotal: 10,
      tax: 0,
      tipAmount: 0.501,
      total: 10.501,
      payments: [
        { method: 'cash', amount: 5 },
        { method: 'card', amount: 5.501 },
      ],
    })

    const saleRes = await createSale(await confirmedSale(saleBody, KEY_1))
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // The writer of the invoice stored the tip on the order, with the invoice.
    const [afterSale] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(afterSale.tipAmount).toBe('0.501')

    // The tip of the invoice and the tip of the order are read before the
    // replay: the replay of the invoice writes nothing, so neither of them
    // moves.
    const [invoiceBeforeReplay] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleJson.id))
    const [orderBeforeReplay] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))

    // The cashier resends the payment with the same key: the invoice is
    // replayed, so no new write happens and the order keeps its tip.
    const replay = await createSale(await confirmedSale(saleBody, KEY_1))
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')

    const [invoiceAfterReplay] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleJson.id))
    const [orderAfterReplay] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(residualOfInvoice(invoiceAfterReplay)).toBe(residualOfInvoice(invoiceBeforeReplay))
    expect(orderAfterReplay.tipAmount).toBe(orderBeforeReplay.tipAmount)
    expect(orderAfterReplay.tipAmount).toBe('0.501')

    // The completion of the order takes the tip the invoice records.
    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, {
        status: 'completed',
        skipSaleCreation: true,
        saleId: saleJson.id,
      }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      subtotal: string
      taxAmount: string
      tipAmount: string
      total: string
    }
    expect(completed.subtotal).toBe('10.000')
    expect(completed.taxAmount).toBe('0.000')
    expect(completed.tipAmount).toBe('0.501')
    expect(completed.total).toBe('10.501')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.501')

    // A return settles an earlier invoice: it leaves the tip of the order alone.
    const returnRes = await createSale(
      await confirmedSale(
        {
          customerId: TENANT_A.customerId,
          warehouseId: TENANT_A.warehouseId,
          posOpeningEntryId: TENANT_A.shiftId,
          isReturn: true,
          returnAgainst: saleJson.id,
          cartItems: [{ itemId: TENANT_A.itemId, name: 'Burger', quantity: 2, unitPrice: 5 }],
          subtotal: 10,
          tax: 0,
          total: 10.501,
          refundAmount: 10.501,
          refundMethod: 'cash',
        },
        KEY_2,
      ),
    )
    expect(returnRes.status).toBe(200)

    const [afterReturn] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(afterReturn.tipAmount).toBe('0.501')
  })

  it('takes the tip the invoice records when the order points at the invoice, before the order is completed', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-LINKED-SALE', 'open')

    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          tipAmount: 0.501,
          total: 10.501,
          amountPaid: 10.501,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // The order carries no tip of its own: the tip of the order is the tip
    // of the invoice, and the invoice records its tip.
    await db
      .update(schema.restaurantOrders)
      .set({ tipAmount: '0.000' })
      .where(eq(schema.restaurantOrders.id, order.id))

    // The order points at the invoice: the totals and the tip of the order are
    // the ones of the invoice.
    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, { status: 'completed',skipSaleCreation:true,saleId:saleJson.id }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const closed = (await putRes.json()) as {
      subtotal: string
      taxAmount: string
      tipAmount: string
      total: string
    }
    expect(closed.subtotal).toBe('10.000')
    expect(closed.taxAmount).toBe('0.000')
    expect(closed.tipAmount).toBe('0.501')
    expect(closed.total).toBe('10.501')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.501')
    expect(persisted.saleId).toBe(saleJson.id)
  })

  it('takes the tip of an invoice that points at the order when the order points at no invoice', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-INVOICE-LINK', 'closed')

    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          tipAmount: 0.501,
          total: 10.501,
          amountPaid: 10.501,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // The order points at no invoice: the link is in sales.restaurant_order_id.
    // The order carries no tip of its own: the tip of the order is the tip
    // of the invoice, and the invoice records its tip.
    await db
      .update(schema.restaurantOrders)
      .set({ tipAmount: '0.000', saleId: null })
      .where(eq(schema.restaurantOrders.id, order.id))

    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, { status: 'completed' }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      saleId: string | null
      subtotal: string
      taxAmount: string
      tipAmount: string
      total: string
    }
    expect(completed.saleId).toBe(saleJson.id)
    expect(completed.subtotal).toBe('10.000')
    expect(completed.taxAmount).toBe('0.000')
    expect(completed.tipAmount).toBe('0.501')
    expect(completed.total).toBe('10.501')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.501')
  })

  it('uses the tip the invoice records and not the tip the order carries', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-RECORDED-TIP', 'open')

    // The invoice records the tip of 0.500 it charged, in its own column.
    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          tipAmount: 0.5,
          total: 10.5,
          amountPaid: 10.5,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // The order carries a draft tip of 0.750 of its own. The invoice does not
    // record it, and the tip of the order is the tip of its invoice.
    await db
      .update(schema.restaurantOrders)
      .set({ tipAmount: '0.750' })
      .where(eq(schema.restaurantOrders.id, order.id))

    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, {
        status: 'completed',
        skipSaleCreation: true,
        saleId: saleJson.id,
      }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      tipAmount: string
      total: string
      tipReconciliation?: { reason: string }
    }
    // The tip of the invoice, not the tip the order carried.
    expect(completed.tipAmount).toBe('0.500')
    expect(completed.total).toBe('10.500')
    expect(completed.tipReconciliation).toBeUndefined()

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.500')

    // The invoice itself records the tip it charged.
    const recorded = await pglite.query<{ tip_amount: string | null }>(
      'SELECT tip_amount FROM sales WHERE id = $1',
      [saleJson.id],
    )
    expect(recorded.rows[0]?.tip_amount).toBe('0.500')
  })

  it('takes the tip the invoice records in a repeated completion', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-COMPLETED-EARLY', 'open')

    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          tipAmount: 0.501,
          total: 10.501,
          amountPaid: 10.501,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    const completeBody = {
      status: 'completed',
      skipSaleCreation: true,
      saleId: saleJson.id,
    }
    const firstPut = await updateRestaurantOrder(
      await versionedOrder(order.id, completeBody),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(firstPut.status).toBe(200)
    expect(((await firstPut.json()) as { tipAmount: string }).tipAmount).toBe('0.501')

    // The order lost the tip it carried: the invoice records the tip, and the
    // repeated completion takes it.
    await db
      .update(schema.restaurantOrders)
      .set({ tipAmount: '0.000' })
      .where(eq(schema.restaurantOrders.id, order.id))

    // The repeated completion takes the tip the invoice records.
    const secondPut = await updateRestaurantOrder(
      await versionedOrder(order.id, completeBody),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(secondPut.status).toBe(200)
    const repeated = (await secondPut.json()) as { status: string; tipAmount: string }
    expect(repeated.status).toBe('completed')
    expect(repeated.tipAmount).toBe('0.501')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.501')
    expect(await db.select().from(schema.sales)).toHaveLength(1)
  })

  it('writes the tip of the request on an order that no invoice bills', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-UNINVOICED-TIP', 'open')

    // No invoice bills this order: the totals of the order are its own, and
    // the tip of the request is a part of them.
    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, { tipAmount: 2.5 }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const updated = (await putRes.json()) as { tipAmount: string; total: string }
    expect(updated.tipAmount).toBe('2.500')
    expect(updated.total).toBe('12.500')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('2.500')
    expect(persisted.total).toBe('12.500')
  })

  it('does not write the residual of an invoice as a tip', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-ROUNDING-RESIDUAL', 'closed')

    // The invoice asks for one fils above its lines, and the money that settled
    // it is the money of the invoice: the part of the total that is neither the
    // lines nor the tax is a fils. The invoice records no tip, and the residual
    // is a rounding of the invoice as much as it is a tip: it is not written,
    // it waits for a person.
    const [sale] = await db
      .insert(schema.sales)
      .values({
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        invoiceNo: 'INV-ROUNDING-RESIDUAL',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '10.001',
        paidAmount: '10.001',
        status: 'completed',
        restaurantOrderId: order.id,
        createdBy: TENANT_A.userId,
      })
      .returning()
    await db.insert(schema.payments).values({
      tenantId: TENANT_A.tenantId,
      branchId: TENANT_A.branchId,
      saleId: sale.id,
      amount: '10.001',
      method: 'cash',
    })
    await db
      .update(schema.restaurantOrders)
      .set({ saleId: sale.id })
      .where(eq(schema.restaurantOrders.id, order.id))

    const putRes = await updateRestaurantOrder(
      await versionedOrder(order.id, { status: 'completed' }),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      tipAmount: string
      total: string
      tipReconciliation?: { reason: string }
    }
    // The tip is not written: a fils is not a tip.
    expect(completed.tipAmount).toBe('0.000')
    expect(completed.tipReconciliation?.reason).toBe('TIP_NOT_RECORDED')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.000')
  })

  it('keeps the tip of the invoice when the request carries one and the order is invoiced through sales.restaurant_order_id', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-LINKED-TIP-STORED', 'closed')

    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          tipAmount: 0.501,
          total: 10.501,
          amountPaid: 10.501,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    // The order points at no invoice: the link is in sales.restaurant_order_id.
    // The order carries the tip that was written with the invoice.
    await db
      .update(schema.restaurantOrders)
      .set({ saleId: null })
      .where(eq(schema.restaurantOrders.id, order.id))

    // The request carries a tip of its own: the tip of an invoiced order is the
    // tip of its invoice, and the tip of the request is never written on it.
    const putRes = await updateRestaurantOrder(
      await afterRefusedTip(order.id),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      saleId: string | null
      tipAmount: string
      total: string
    }
    expect(completed.saleId).toBe(saleJson.id)
    expect(completed.tipAmount).toBe('0.501')
    expect(completed.total).toBe('10.501')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.501')
    expect(persisted.total).toBe('10.501')
  })

  it('ignores the tip of the request when the invoice of the order charges no tip', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-LINKED-TIP-NONE', 'closed')

    const saleRes = await createSale(
      await confirmedSale(
        validSaleBody(TENANT_A, {
          restaurantOrderId: order.id,
          subtotal: 10,
          tax: 0,
          total: 10,
          amountPaid: 10,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    await db
      .update(schema.restaurantOrders)
      .set({ saleId: null })
      .where(eq(schema.restaurantOrders.id, order.id))

    const putRes = await updateRestaurantOrder(
      await afterRefusedTip(order.id),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      saleId: string | null
      tipAmount: string
      total: string
    }
    expect(completed.saleId).toBe(saleJson.id)
    // The invoice charges no tip: the order carries no tip either.
    expect(completed.tipAmount).toBe('0.000')
    expect(completed.total).toBe('10.000')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.000')
    expect(persisted.total).toBe('10.000')
  })

  it('ignores the tip of the request when the invoice records no tip', async () => {
    const order = await seedOrder(TENANT_A, 'ORD-LINKED-TIP-RECONCILE', 'closed')

    // An invoice written before the rule existed: it records no tip of its own.
    const [sale] = await db
      .insert(schema.sales)
      .values({
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        invoiceNo: 'INV-LINKED-TIP-RECONCILE',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '10.000',
        paidAmount: '10.000',
        status: 'completed',
        restaurantOrderId: order.id,
        createdBy: TENANT_A.userId,
      })
      .returning()
    await db.insert(schema.payments).values({
      tenantId: TENANT_A.tenantId,
      branchId: TENANT_A.branchId,
      saleId: sale.id,
      amount: '10.000',
      method: 'cash',
    })

    await db
      .update(schema.restaurantOrders)
      .set({ saleId: null, tipAmount: '0.000' })
      .where(eq(schema.restaurantOrders.id, order.id))

    const putRes = await updateRestaurantOrder(
      await afterRefusedTip(order.id),
      { params: Promise.resolve({ id: order.id }) },
    )
    expect(putRes.status).toBe(200)
    const completed = (await putRes.json()) as {
      saleId: string | null
      tipAmount: string
      total: string
      tipReconciliation?: { reason: string }
    }
    expect(completed.saleId).toBe(sale.id)
    // The invoice records no tip: the tip of the request is not written on the
    // order either, and the case waits for a person.
    expect(completed.tipAmount).toBe('0.000')
    expect(completed.total).toBe('10.000')
    expect(completed.tipReconciliation?.reason).toBe('TIP_NOT_RECORDED')

    const [persisted] = await db
      .select()
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, order.id))
    expect(persisted.tipAmount).toBe('0.000')
    expect(persisted.total).toBe('10.000')
  })

  /**
   * Sol R6 P2 / Neon R6 P3: the bill and the return agree on the fil for two
   * equal ordinary lines of 0.011 under a 0.001 invoice discount. The approved
   * allocator is `allocateDiscount` (largest remainder, the first persisted
   * row winning ties; specs/002-order-to-kitchen-integrity spec line 25):
   * `priceBill` presents the lines by ascending `restaurantOrderItems.id`, so
   * the lower persisted id carries the 0.001 fil and refunds 0.010, while the
   * higher id refunds the full 0.011 — in both return orders.
   */
  describe('the equal-weight mill of a restaurant bill (Sol R6 P2 / Neon R6 P3)', () => {
    async function seedEqualMillBill(suffix: string) {
      const [order] = await db.insert(schema.restaurantOrders).values({
        tenantId: TENANT_A.tenantId,
        branchId: TENANT_A.branchId,
        orderNo: `MILL-${suffix}`,
        customerId: TENANT_A.customerId,
        orderType: 'takeaway',
        status: 'closed',
        subtotal: '0.022',
        taxAmount: '0.000',
        tipAmount: '0.000',
        total: '0.021',
        discountType: 'fixed',
        discountValue: '0.001',
        discountReason: 'Promotion',
        createdBy: TENANT_A.userId,
      }).returning()
      const lines = await db.insert(schema.restaurantOrderItems).values([
        {
          tenantId: TENANT_A.tenantId, orderId: order.id, itemId: TENANT_A.itemId,
          itemName: 'Burger', quantity: 1, unitPrice: '0.011',
        },
        {
          tenantId: TENANT_A.tenantId, orderId: order.id, itemId: TENANT_A.itemId,
          itemName: 'Burger', quantity: 1, unitPrice: '0.011',
        },
      ]).returning()
      return { order, lines }
    }

    function millBillBody(order: typeof schema.restaurantOrders.$inferSelect,
      lines: (typeof schema.restaurantOrderItems.$inferSelect)[]) {
      return validSaleBody(TENANT_A, {
        restaurantOrderId: order.id,
        orderType: order.orderType,
        expectedUpdatedAt: order.updatedAt.toISOString(),
        discountType: 'fixed',
        discountReason: 'Promotion',
        cartItems: lines.map((line) => ({
          restaurantOrderItemId: line.id,
          itemId: line.itemId,
          name: line.itemName,
          quantity: 1,
          unitPrice: line.unitPrice,
          total: line.unitPrice,
          discount: '0.000',
        })),
        subtotal: '0.022',
        discount: '0.001',
        tax: '0.000',
        total: '0.021',
        creditAmount: '0.000',
        paymentMethod: 'cash',
        amountPaid: '0.021',
      })
    }

    async function returnMillLine(saleId: string, line: { id: string; itemId: string; name: string },
      refund: string, key: string) {
      const res = await createSale(saleRequest({
        customerId: TENANT_A.customerId,
        warehouseId: TENANT_A.warehouseId,
        isReturn: true,
        returnAgainst: saleId,
        refundMethod: 'cash',
        refundAmount: Number(refund),
        subtotal: -Number(refund),
        discount: 0,
        tax: 0,
        total: -Number(refund),
        cartItems: [{
          itemId: line.itemId,
          name: line.name,
          quantity: -1,
          unitPrice: '0.011',
          discount: 0,
          originalSaleItemId: line.id,
        }],
      }, key))
      return res
    }

    async function refundRowsOf(saleId: string) {
      return db.select({ amount: schema.refunds.amount })
        .from(schema.refunds)
        .where(and(eq(schema.refunds.tenantId, TENANT_A.tenantId), eq(schema.refunds.originalSaleId, saleId)))
    }

    async function saleLinesOf(saleId: string) {
      return db.select({
        id: schema.saleItems.id,
        restaurantOrderItemId: schema.saleItems.restaurantOrderItemId,
        itemId: schema.saleItems.itemId,
        name: schema.saleItems.itemName,
        unit: schema.saleItems.itemUnitId,
      })
        .from(schema.saleItems)
        .where(and(eq(schema.saleItems.tenantId, TENANT_A.tenantId), eq(schema.saleItems.saleId, saleId)))
    }

    it('refunds the two equal lines to the fil in both return orders', async () => {
      // Approved share rule (allocateDiscount, first persisted row wins the
      // tie): the 0.001 fil sits on the lower persisted order item id, so the
      // lower id refunds 0.010 and the higher id refunds 0.011. Independent
      // fixed numbers — never derived from the pricing code.

      // Order one: the lower-id line returns first, the higher-id second.
      const first = await seedEqualMillBill('A')
      const checkoutA = await createSale(saleRequest(
        millBillBody(first.order, first.lines),
        crypto.randomUUID(),
      ))
      expect(checkoutA.status).toBe(200)
      const { id: saleA } = await checkoutA.json() as { id: string }
      // The lines of the invoice: a return line points at the line of the
      // original INVOICE, which carries the order line it came from.
      const saleALines = await saleLinesOf(saleA)
      const invoiceLine = (orderLineId: string) => {
        const row = saleALines.find((line) => line.restaurantOrderItemId === orderLineId)
        expect(row).toBeDefined()
        return row!
      }
      const firstById = [...first.lines].sort((a, b) => (a.id < b.id ? -1 : 1))

      const returnA1 = await returnMillLine(saleA, {
        id: invoiceLine(firstById[0].id).id,
        itemId: TENANT_A.itemId, name: 'Burger',
      }, '0.010', crypto.randomUUID())
      expect(returnA1.status).toBe(200)
      const returnB1 = await returnMillLine(saleA, {
        id: invoiceLine(firstById[1].id).id,
        itemId: TENANT_A.itemId, name: 'Burger',
      }, '0.011', crypto.randomUUID())
      expect(returnB1.status).toBe(200)
      expect(await refundRowsOf(saleA)).toEqual(
        expect.arrayContaining([
          { amount: '0.011' },
          { amount: '0.010' },
        ]),
      )

      // Order two: reversed execution — the higher-id line returns first,
      // the lower-id second.
      const second = await seedEqualMillBill('B')
      const checkoutB = await createSale(saleRequest(
        millBillBody(second.order, second.lines),
        crypto.randomUUID(),
      ))
      expect(checkoutB.status).toBe(200)
      const { id: saleB } = await checkoutB.json() as { id: string }
      const saleBLines = await saleLinesOf(saleB)
      const invoiceLineB = (orderLineId: string) => {
        const row = saleBLines.find((line) => line.restaurantOrderItemId === orderLineId)
        expect(row).toBeDefined()
        return row!
      }
      const secondById = [...second.lines].sort((a, b) => (a.id < b.id ? -1 : 1))

      const returnB2 = await returnMillLine(saleB, {
        id: invoiceLineB(secondById[1].id).id,
        itemId: TENANT_A.itemId, name: 'Burger',
      }, '0.011', crypto.randomUUID())
      expect(returnB2.status).toBe(200)
      const returnA2 = await returnMillLine(saleB, {
        id: invoiceLineB(secondById[0].id).id,
        itemId: TENANT_A.itemId, name: 'Burger',
      }, '0.010', crypto.randomUUID())
      expect(returnA2.status).toBe(200)
      expect(await refundRowsOf(saleB)).toEqual(
        expect.arrayContaining([
          { amount: '0.011' },
          { amount: '0.010' },
        ]),
      )
    })
    /**
   * Sol R7 P2 — RED baseline (preview vs pricing per-line identity). The
   * bill prices its lines through the approved `allocateDiscount` over the
   * ascending `restaurantOrderItems.id` order: for two equal 0.011 lines
   * under a 0.001 discount the tie fil lands on the first persisted row, so
   * the lower id refunds 0.010 and the higher id 0.011. Desired: the preview
   * of every line matches that accepted share, for every bill. (Eight bills
   * keep the residual chance of a coincidental all-agree run at ~0.4%.)
   */
  describe('the preview matches the pricing-time fil across bills (Sol R7 P2)', () => {
    const PREVIEW_UNIT_ID = '77777777-7777-4777-8777-777777777790'
    const PREVIEW_UNIT_BASE = '77777777-7777-4777-8777-777777777791'

    async function seedMillPreviewSupport(): Promise<string> {
      const [existingBase] = await db.select({ id: schema.itemUnits.id })
        .from(schema.itemUnits)
        .where(and(eq(schema.itemUnits.tenantId, TENANT_A.tenantId), eq(schema.itemUnits.itemId, TENANT_A.itemId)))
        .limit(1)
      if (existingBase) return existingBase.id
      await db.insert(schema.unitsOfMeasure).values({
        id: PREVIEW_UNIT_ID, tenantId: TENANT_A.tenantId, code: 'pcs-r7', nameEn: 'pcs', nameAr: 'pcs',
      }).onConflictDoNothing()
      const [unit] = await db.select({ id: schema.unitsOfMeasure.id })
        .from(schema.unitsOfMeasure)
        .where(eq(schema.unitsOfMeasure.code, 'pcs-r7'))
        .limit(1)
      const [inserted] = await db.insert(schema.itemUnits).values({
        id: PREVIEW_UNIT_BASE, tenantId: TENANT_A.tenantId, itemId: TENANT_A.itemId,
        unitId: unit.id, conversionFactor: '1', quantityIncrement: '1.0000',
        isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true,
        isDefaultPurchase: false, isDefaultSale: true, isActive: true, version: 1,
      }).returning({ id: schema.itemUnits.id })
      return inserted.id
    }

    it('keeps the previewed fil on the line that took it at pricing time', async () => {
      const itemUnitId = await seedMillPreviewSupport()
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))

      for (let bill = 0; bill < 8; bill += 1) {
        const { order, lines } = await seedEqualMillBill(`R7-${bill}`)
        const checkout = await createSale(saleRequest(
          millBillBody(order, lines),
          crypto.randomUUID(),
        ))
        expect(checkout.status).toBe(200)
        const { id: saleId } = await checkout.json() as { id: string }

        // Pricing order: the bill prices by restaurantOrderItems.id through
        // allocateDiscount — the first persisted row wins the tie, so the
        // lower id carries the 0.001 fil (refund 0.010) and the higher id
        // refunds the full 0.011.
        const orderLineIds = lines.map((line) => line.id).sort()
        const expected = new Map<string, string>([
          [orderLineIds[0], '0.010'],
          [orderLineIds[1], '0.011'],
        ])

        const saleLines = await saleLinesOf(saleId)
        for (const orderLine of lines) {
          const invoiceLine = saleLines.find((row) => row.restaurantOrderItemId === orderLine.id)
          expect(invoiceLine).toBeDefined()
          const preview = await withoutTenant(async (tx) => previewSaleReturn(tx, {
            tenantId: TENANT_A.tenantId,
            scope: { mode: 'scoped', branchIds: [TENANT_A.branchId] },
            sale: (await tx.select().from(schema.sales)
              .where(and(eq(schema.sales.tenantId, TENANT_A.tenantId), eq(schema.sales.id, saleId)))
              .limit(1))[0]!,
            request: parseSaleReturnPreviewRequest({
              uomContractVersion: 1,
              items: [{
                originalSaleItemId: invoiceLine!.id,
                itemId: invoiceLine!.itemId,
                itemUnitId,
                unitVersion: 1,
                quantity: '1',
              }],
            }),
          }))
          const netRefund = preview.totals?.netRefund ?? null
          expect(netRefund).toBe(expected.get(orderLine.id))
        }
      }
    })
})
  })
})
