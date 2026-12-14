/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
        (await pool.connect()).query(q, v),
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
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as updateRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
async function seedLedger(tenant: { tenantId: string }) {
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

import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { toMinor } from '@/lib/money'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

let fixture: Awaited<ReturnType<typeof seedRestaurantFixture>>
const originalRole = process.env.DATABASE_APP_ROLE

beforeAll(async () => {
  pglite = await createMigratedPglite()
  fixture = await seedRestaurantFixture(pglite)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  await closeAllPools()
  await pglite?.close()
})

function signIn(tenantId: string, id: string, tenantSlug: string) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: {
    id, tenantId, tenantSlug, mode: 'company', role: 'owner', isOwner: true,
    businessType: 'restaurant', name: 'Cashier', email: 'cashier@' + tenantSlug + '.test',
  } })
}

async function complete(id: string, body: object) {
  const [current]=await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,id))

  return updateRestaurantOrder(new NextRequest('http://localhost/api/restaurant-orders/' + id, {
    method: 'PUT', headers: { 'content-type': 'application/json','Idempotency-Key':crypto.randomUUID() },
    body: JSON.stringify({ status: 'completed', expectedUpdatedAt:current.updatedAt, ...(current.saleId && {saleId:current.saleId}), ...body }),
  }), { params: Promise.resolve({ id }) })
}

async function settle(path: 'pos' | 'drawer') {
  const { a1, b1, openings } = fixture
  const { order, line, warehouseId } = path === 'pos' ? a1 : b1
  const shift = path === 'pos' ? openings[0] : openings[3]
  const { tenantId } = order
  signIn(tenantId, shift.userId, path === 'pos' ? 'kitchen-a' : 'kitchen-b')
  await seedLedger({ tenantId })
  const [customer] = await db.insert(schema.customers).values({ tenantId, name: 'Guest', balance: '2.000' }).returning()
  const [confirmed]=await db.update(schema.restaurantOrders).set({ customerId: customer.id, status: 'closed', createdBy: shift.userId })
    .where(and(eq(schema.restaurantOrders.tenantId, tenantId), eq(schema.restaurantOrders.id, order.id))).returning()
  const [ingredient] = await db.insert(schema.items).values({
    tenantId, name: 'Tahini', sku: 'T', costPrice: '0.200', sellingPrice: '0.500', trackStock: true,
  }).returning()
  const itemId = line.itemId!
  await db.update(schema.items).set({ trackStock: true })
    .where(and(eq(schema.items.tenantId, tenantId), eq(schema.items.id, itemId)))
  await db.insert(schema.warehouseStock).values([itemId, ingredient.id].map(id => ({
    tenantId, itemId: id, warehouseId, currentStock: '100.000',
  })))
  const [recipe] = await db.insert(schema.recipes).values({ tenantId, itemId, name: 'Hummus', isActive: true }).returning()
  await db.insert(schema.recipeIngredients).values({
    tenantId, recipeId: recipe.id, ingredientItemId: ingredient.id, quantity: '0.2500', unit: 'kg',
  })
  const payments = [{ method: 'cash', amount: '1.250' }]
  if (path === 'pos') {
    const sale = await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        customerId: customer.id, warehouseId, posOpeningEntryId: shift.id, restaurantOrderId: order.id,
        expectedUpdatedAt:confirmed.updatedAt,orderType:confirmed.orderType,cartItems: [{ restaurantOrderItemId:line.id,total:'1.250',itemId, name: line.itemName, quantity: 1, unitPrice: '1.250' }],
        subtotal: '1.250', discount: '0.000', tax: '0.000', total: '1.250', payments,
      }),
    }))
    expect([sale.status, await sale.json()]).toEqual([200, expect.objectContaining({ id: expect.any(String) })])
  }
  const response = await complete(order.id, path === 'pos' ? { skipSaleCreation: true } : { payments })
  expect([response.status, await response.json()]).toEqual([200, expect.objectContaining({ status: 'completed' })])
  const rows = async (sql: string) => (await pglite.query<Record<string, unknown>>(sql, [tenantId])).rows
  const sales = await rows('select subtotal, discount_amount, tax_amount, total, paid_amount, restaurant_order_id, pos_opening_entry_id from sales where tenant_id=$1')
  expect(sales).toEqual([expect.objectContaining({ restaurant_order_id: order.id, pos_opening_entry_id: shift.id, total: '1.250' })])
  const tenders = await rows('select method, amount, applied_amount, pos_opening_entry_id from payments where tenant_id=$1')
  expect(tenders).toEqual([{ method: 'cash', amount: '1.250', applied_amount: '1.250', pos_opening_entry_id: shift.id }])
  const stock = await rows('select item_id, current_stock from warehouse_stock where tenant_id=$1')
  expect(stock).toHaveLength(2)
  expect(stock).toEqual(expect.arrayContaining([
    { item_id: itemId, current_stock: '99.000' }, { item_id: ingredient.id, current_stock: '99.750' },
  ]))
  const gl = await rows('select a.account_number, g.debit, g.credit from gl_entries g join chart_of_accounts a on a.id=g.account_id and a.tenant_id=g.tenant_id where g.tenant_id=$1 order by 1,2,3')
  expect(gl.length).toBeGreaterThan(0)
  expect(gl.reduce((sum, row) => sum + toMinor(String(row.debit), 'KWD') - toMinor(String(row.credit), 'KWD'), BigInt(0))).toBe(BigInt(0))
  const entry = await loadShiftDrawerEntry(db, tenantId, shift.id)
  const summary = await computeShiftDrawerSummary({ db, tenantId, entry: entry!, currency: 'KWD' })
  const lines = await rows('select item_id, quantity, unit_price, discount, tax_amount, total from sale_items where tenant_id=$1')
  expect(lines).toEqual([expect.objectContaining({ item_id: itemId, unit_price: '1.250', total: '1.250' })])
  return {
    gl, expectedCash: summary.expectedCash, byMethod: summary.expectedByMethod,
    balance: await rows('select balance from customers where tenant_id=$1'),
    lines: lines.map(row => ({ ...row, item_id: line.itemName })),
    sales: sales.map(row => ({ ...row, restaurant_order_id: 'order', pos_opening_entry_id: 'opening' })),
  }
}

it('settles equivalent restaurant bills once through both writers', async () => {
  const pos = await settle('pos')
  expect(await settle('drawer')).toEqual(pos)
}, 120000)

it.each([
  ['inclusive', '1.050', '0.050', '1.150'],
  ['exclusive', '1.000', '0.050', '1.150'],
  ['mixed', '2.050', '0.100', '2.200'],
  ['inclusive with redemption', '1.050', '0.050', '0.150'],
  ['exclusive with redemption', '1.000', '0.050', '0.150'],
  ['mixed with redemption', '2.050', '0.100', '1.200'],
])('recovers the recorded KWD 0.100 from a linked %s invoice', async (label, subtotal, taxAmount, total) => {
  const { a, a1, cashier } = fixture
  const { tenantId } = a
  const { branchId } = a1
  signIn(tenantId, cashier, 'kitchen-a')
  const [guest] = await db.insert(schema.customers).values({ tenantId, name: label }).returning()
  const [order] = await db.insert(schema.restaurantOrders).values({
    tenantId, branchId, customerId: guest.id, orderNo: label, orderType: 'takeaway', status: 'closed', createdBy: cashier,
  }).returning()
  const [invoice] = await db.insert(schema.sales).values({
    tenantId, branchId, customerId: guest.id, invoiceNo: label, restaurantOrderId: order.id, status: 'completed',
    subtotal, taxAmount, total, paidAmount: total, tipAmount: '0.100',
  }).returning()
  const prices = label.startsWith('mixed') ? ['1.050', '1.000'] : [subtotal]
  for (const unitPrice of prices) {
    const fields = { tenantId, itemName: 'Tea', unitPrice }
    await db.insert(schema.restaurantOrderItems).values({ ...fields, orderId: order.id, quantity: 1 })
    await db.insert(schema.saleItems).values({
      ...fields, saleId: invoice.id, quantity: '1.000', taxRate: '5.00', taxAmount: '0.050', total: '1.050',
      taxBreakdown: [{ rate: '5.00', amount: '0.050', includedInPrice: unitPrice === '1.050' }],
    })
  }
  if (label.includes('redemption')) {
    await db.insert(schema.loyaltyTransactions).values({
      tenantId, customerId: guest.id, type: 'redeem', points: -100, balanceAfter: 0, saleId: invoice.id,
    })
  }
  await db.update(schema.restaurantOrders).set({ saleId: invoice.id })
    .where(and(eq(schema.restaurantOrders.tenantId, tenantId), eq(schema.restaurantOrders.id, order.id)))
  const response = await complete(order.id, { skipSaleCreation: true })
  expect([response.status, await response.json()]).toEqual([200, expect.objectContaining({ tipAmount: '0.100', total })])
})

