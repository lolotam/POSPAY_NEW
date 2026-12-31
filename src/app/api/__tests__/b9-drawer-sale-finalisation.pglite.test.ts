/** @jest-environment node */

/**
 * B9 P1: a bill settled in the Orders drawer is finalised like the same bill
 * paid at the POS.
 *
 * The drawer used to record a cash payment only, to skip the stock of the
 * products it sold and to post no voucher. The POS and the drawer now share
 * one finalisation (`src/lib/sales/sale-finalisation.ts`), so the same cart
 * moves the same stock, posts the same journal lines and leaves the same
 * expected cash in the drawer of the shift, whichever screen settled it.
 *
 * B9: the tenders the cashier chose are the ones that are recorded: a card
 * settle takes nothing out of the cash drawer, a split records every tender.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let mockBeforePaymentInsert: (() => Promise<void>) | undefined
let mockReserveAtStockLock = false

/**
 * Every statement a route ran, in order. The order of the statements is the
 * order of the locks, so a test can check that a writer takes its locks in the
 * order every other writer uses.
 */
const mockSqlLog: string[] = []

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const record = (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }) => {
      const text = typeof q === 'string' ? q : q?.text
      if (text) mockSqlLog.push(text)
    }
    return {
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => {
        record(q)
        return (await pool.connect()).query(q, v)
      },
      // The tenant transaction runs on a checked-out client: its statements are
      // recorded as well.
      connect: async () => {
        const client = await pool.connect()
        return {
          query: async (
            q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            v?: unknown[],
          ) => {
            record(q)
            if (mockReserveAtStockLock && typeof q !== 'string' &&
                q.text.includes('from "warehouse_stock"') && /for update/i.test(q.text)) {
              mockReserveAtStockLock = false
              // Simulate a reservation that the pre-check could not see. Use
              // this client so PGlite does not need a second connection.
              await client.query(
                'update warehouse_stock set reserved_stock=current_stock where item_id=$1 and warehouse_id=$2',
                [ITEM_ID, WAREHOUSE_ID],
              )
            }
            if (mockBeforePaymentInsert && typeof q !== 'string' && q.text.startsWith('insert into "payments"')) {
              const capture = mockBeforePaymentInsert
              mockBeforePaymentInsert = undefined
              await capture()
            }
            return client.query(q, v)
          },
          release: () => {},
        }
      },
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

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as collectOnInvoice } from '@/app/api/sales/[id]/payments/route'
import { GET as getRestaurantOrder, PUT as updateOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as cancelPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/cancel/route'
import { loadOpenTableBills } from '@/lib/pos/open-table-bills'
import { LEGACY_HEADER_REFERENCE } from '@/lib/utils/pos-calculations'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { GET as getShift } from '@/app/api/pos-opening-entries/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'
const COST_CENTER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
/** The shift that receives a collection taken after the shift of the invoice. */
const SHIFT_ID_2 = '55555555-5555-4555-8555-555555555502'
const GIFT_CARD_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
/** The ingredient of the recipe of the cart: its stock is taken out on completion. */
const INGREDIENT_ITEM_ID = '77777777-7777-4777-8777-777777777772'
const RECIPE_ID = '88888888-8888-4888-8888-888888888888'
const PAYMENT_ENTRY_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
const PAYMENT_ENTRY_REFERENCE_ID = 'ffffffff-ffff-4fff-8fff-fffffffffff1'

const ACCOUNTS = {
  receivable: '99999999-9999-4999-8999-999999999991',
  income: '99999999-9999-4999-8999-999999999992',
  cash: '99999999-9999-4999-8999-999999999993',
  bank: '99999999-9999-4999-8999-999999999994',
  stock: '99999999-9999-4999-8999-999999999995',
  cogs: '99999999-9999-4999-8999-999999999996',
  tax: '99999999-9999-4999-8999-999999999997',
  payable: '99999999-9999-4999-8999-999999999998',
  advance: '99999999-9999-4999-8999-999999999999',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

/** The cart both screens settle: two plates at 3.500. */
const CART = { itemId: ITEM_ID, name: 'Shawarma Plate', quantity: 2, unitPrice: '3.500' }
const TOTAL = '7.000'
const OPENING_CASH = '10.000'

function buildSession(role: 'owner' | 'chef' | 'cashier' | 'manager' = 'owner') {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'parity-store',
      tenantName: 'Parity Store',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

async function seed() {
  await db.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Parity Store',
    slug: 'parity-store',
    email: 'parity@example.com',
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
  await db.insert(schema.costCenters).values({
    id: COST_CENTER_ID,
    tenantId: TENANT_ID,
    name: 'Main register',
    isGroup: false,
    isActive: true,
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
    // B9 (MEDIUM-6): the register of the shift carries a cost center, so the
    // parity of the two paths covers the cost center of the voucher.
    costCenterId: COST_CENTER_ID,
  })
  await db.insert(schema.posProfileUsers).values({
    tenantId: TENANT_ID,
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
  })
  await db.insert(schema.customers).values({
    id: CUSTOMER_ID,
    tenantId: TENANT_ID,
    name: 'Guest',
    balance: '0.000',
  })
  await db.insert(schema.items).values({
    id: ITEM_ID,
    tenantId: TENANT_ID,
    name: CART.name,
    sku: 'SHW-1',
    sellingPrice: '3.500',
    costPrice: '1.500',
    trackStock: true,
    trackSerialNumbers: false,
  })
  await db.insert(schema.warehouseStock).values({
    tenantId: TENANT_ID,
    warehouseId: WAREHOUSE_ID,
    itemId: ITEM_ID,
    currentStock: '100.000',
    minStock: '0',
  })
  await db.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_ID,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })
  await db.insert(schema.chartOfAccounts).values([
    { id: ACCOUNTS.receivable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: ACCOUNTS.income, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: ACCOUNTS.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: ACCOUNTS.bank, tenantId: TENANT_ID, currency: 'KWD', name: 'Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: ACCOUNTS.stock, tenantId: TENANT_ID, currency: 'KWD', name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { id: ACCOUNTS.cogs, tenantId: TENANT_ID, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    { id: ACCOUNTS.tax, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Tax Payable', accountNumber: '2110', rootType: 'liability', accountType: 'tax' },
    { id: ACCOUNTS.payable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: ACCOUNTS.advance, tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
  ])
  await db.insert(schema.accountingSettings).values({
    id: SETTINGS_ID,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: ACCOUNTS.receivable,
    defaultIncomeAccountId: ACCOUNTS.income,
    defaultCashAccountId: ACCOUNTS.cash,
    defaultBankAccountId: ACCOUNTS.bank,
    defaultStockAccountId: ACCOUNTS.stock,
    defaultCOGSAccountId: ACCOUNTS.cogs,
    defaultTaxAccountId: ACCOUNTS.tax,
    defaultPayableAccountId: ACCOUNTS.payable,
    defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })
  await db.insert(schema.modesOfPayment).values([
    { tenantId: TENANT_ID, name: 'Cash', type: 'cash', methodKey: 'cash', defaultAccountId: ACCOUNTS.cash, isEnabled: true, sortOrder: 1 },
    { tenantId: TENANT_ID, name: 'Card', type: 'bank', methodKey: 'card', defaultAccountId: ACCOUNTS.bank, isEnabled: true, sortOrder: 2 },
    { tenantId: TENANT_ID, name: 'KNET', type: 'bank', methodKey: 'knet', defaultAccountId: ACCOUNTS.bank, isEnabled: true, sortOrder: 3 },
  ])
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
  await db.insert(schema.posOpeningBalances).values({
    tenantId: TENANT_ID,
    openingEntryId: SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: OPENING_CASH,
  })
}

/** Every row the two paths wrote about the sale, with the ids left out. */
async function snapshot() {
  const movements = await db
    .select({
      itemId: schema.stockMovements.itemId,
      warehouseId: schema.stockMovements.warehouseId,
      type: schema.stockMovements.type,
      quantity: schema.stockMovements.quantity,
      referenceType: schema.stockMovements.referenceType,
    })
    .from(schema.stockMovements)
    .where(eq(schema.stockMovements.tenantId, TENANT_ID))
    .orderBy(schema.stockMovements.itemId)

  const glLines = await db
    .select({
      accountId: schema.glEntries.accountId,
      debit: schema.glEntries.debit,
      credit: schema.glEntries.credit,
      voucherType: schema.glEntries.voucherType,
      costCenterId: schema.glEntries.costCenterId,
    })
    .from(schema.glEntries)
    .where(eq(schema.glEntries.tenantId, TENANT_ID))
    .orderBy(schema.glEntries.accountId, schema.glEntries.debit, schema.glEntries.credit)

  const stock = await db
    .select({ itemId: schema.warehouseStock.itemId, currentStock: schema.warehouseStock.currentStock })
    .from(schema.warehouseStock)
    .where(eq(schema.warehouseStock.tenantId, TENANT_ID))
    .orderBy(schema.warehouseStock.itemId)

  const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID)
  const summary = await computeShiftDrawerSummary({
    db,
    tenantId: TENANT_ID,
    entry: entry!,
    currency: 'KWD',
  })

  return {
    movements: movements.map((row) => ({ ...row, quantity: String(row.quantity) })),
    glLines: glLines.map((row) => ({ ...row, debit: String(row.debit), credit: String(row.credit) })),
    stock: stock.map((row) => ({ ...row, currentStock: String(row.currentStock) })),
    expectedCash: summary.expectedCash,
    expectedByMethod: summary.expectedByMethod,
  }
}

/** The sale of one path, and nothing of the other. */
async function resetSales() {
  // The order and the sale point at each other, so both links are cut first.
  await db.update(schema.sales).set({ restaurantOrderId: null }).where(eq(schema.sales.tenantId, TENANT_ID))
  await db.update(schema.restaurantOrders).set({ saleId: null }).where(eq(schema.restaurantOrders.tenantId, TENANT_ID))
  await db.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, TENANT_ID))
  await db.delete(schema.restaurantCustomerCollectionItems).where(eq(schema.restaurantCustomerCollectionItems.tenantId, TENANT_ID))
  await db.delete(schema.restaurantCustomerCollections).where(eq(schema.restaurantCustomerCollections.tenantId, TENANT_ID))
  await db.delete(schema.restaurantCustomerDisplayReadiness).where(eq(schema.restaurantCustomerDisplayReadiness.tenantId, TENANT_ID))
  await db.delete(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.tenantId, TENANT_ID))
  await db.delete(schema.restaurantOrders).where(eq(schema.restaurantOrders.tenantId, TENANT_ID))
  await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
  await db.delete(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
  // The history of the gift cards points at the cards, and the gift cards
  // point at the invoice: they are cut before it. The payment entries point
  // at the invoice as well.
  await db.delete(schema.giftCardTransactions).where(eq(schema.giftCardTransactions.tenantId, TENANT_ID))
  await db.delete(schema.giftCards).where(eq(schema.giftCards.tenantId, TENANT_ID))
  await db.delete(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, TENANT_ID))
  await db.delete(schema.paymentEntries).where(eq(schema.paymentEntries.tenantId, TENANT_ID))
  await db.delete(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
  await db.delete(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID))
  await db.update(schema.warehouseStock).set({ currentStock: '100.000' }).where(eq(schema.warehouseStock.tenantId, TENANT_ID))
  // The recipe of the ingredient is written by the test that needs it and is
  // gone again here, so the stock of the ingredient never leaks into another
  // test of the file.
  await db.delete(schema.recipeIngredients).where(eq(schema.recipeIngredients.tenantId, TENANT_ID))
  await db.delete(schema.recipes).where(eq(schema.recipes.tenantId, TENANT_ID))
  await db.delete(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, INGREDIENT_ITEM_ID))
  await db.delete(schema.items).where(eq(schema.items.id, INGREDIENT_ITEM_ID))
  await db.update(schema.chartOfAccounts).set({ balance: '0.000' }).where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))

  // The shift of the cashier is opened again, and the second shift of the
  // tests is gone: every test starts with one open shift.
  await db.delete(schema.posClosingEntries).where(eq(schema.posClosingEntries.tenantId, TENANT_ID))
  await db.delete(schema.posOpeningBalances).where(eq(schema.posOpeningBalances.tenantId, TENANT_ID))
  await db.delete(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.tenantId, TENANT_ID))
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
  await db.insert(schema.posOpeningBalances).values({
    tenantId: TENANT_ID,
    openingEntryId: SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: OPENING_CASH,
  })
}

async function billVersion(){
   const [order]=await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,ORDER_ID))
   return order.updatedAt.toISOString()
 }
 async function posEvidence(){
   let [order]=await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,ORDER_ID))
   if(!order){
     await insertDrawerOrder()
     ;[order]=await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id,ORDER_ID))
   }
   const [line]=await db.select().from(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.orderId,ORDER_ID))
   return {restaurantOrderId:ORDER_ID,orderType:order.orderType,expectedUpdatedAt:order.updatedAt.toISOString(),
     restaurantOrderItemId:line.id}
 }

async function postPosSettlement(tenders: { method: string; amount: string }[]) {
  const evidence=await posEvidence()
  return createSale(new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
    body: JSON.stringify({
      customerId: CUSTOMER_ID,restaurantOrderId:ORDER_ID,expectedUpdatedAt:evidence.expectedUpdatedAt,orderType:evidence.orderType,
      warehouseId: WAREHOUSE_ID,
      posOpeningEntryId: SHIFT_ID,
      cartItems: [{restaurantOrderItemId:evidence.restaurantOrderItemId,total:TOTAL,
        itemId: CART.itemId,
        name: CART.name,
        quantity: CART.quantity,
        unitPrice: CART.unitPrice,
        discount: '0',
      }],
      subtotal: TOTAL,
      discount: '0',
      tax: '0',
      total: TOTAL,
      payments: tenders,
    }),
  }))
}

/** The same cart paid at the POS, with the tenders the cashier chose. */
async function settleAtPos(tenders: { method: string; amount: string }[]) {
  const response = await postPosSettlement(tenders)
  const body = await response.json()
  expect(response.status).toBe(200)
  return body
}

/** The order of the drawer, with its one line. */
async function insertDrawerOrder(options: { orderNo?: string; unitPrice?: string } = {}) {
  await db.insert(schema.restaurantOrders).values({
    id: ORDER_ID,
    tenantId: TENANT_ID,
    orderNo: options.orderNo ?? 'RO-000001',
    branchId: BRANCH_ID,
    orderType: 'takeaway',
    status: 'closed',
    customerId: CUSTOMER_ID,
    subtotal: TOTAL,
    taxAmount: '0.000',
    tipAmount: '0.000',
    total: TOTAL,
    createdBy: USER_ID,
  })
  await db.insert(schema.restaurantOrderItems).values({
    tenantId: TENANT_ID,
    orderId: ORDER_ID,
    itemId: CART.itemId,
    itemName: CART.name,
    quantity: CART.quantity,
    unitPrice: options.unitPrice ?? CART.unitPrice,
    status: 'served',
  })
}

/** Settles the order of the drawer with the tenders the cashier chose. */
async function completeOrderInDrawer(tenders: { method: string; amount: string }[]) {
  return updateOrder(
    new NextRequest(`http://localhost/api/restaurant-orders/${ORDER_ID}`, {
      method: 'PUT',
      headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({expectedUpdatedAt:await billVersion(), status: 'completed', payments: tenders }),
    }),
    { params: Promise.resolve({ id: ORDER_ID }) },
  )
}

/** The same cart settled in the Orders drawer, with the tenders the cashier chose. */
async function settleInDrawer(tenders: { method: string; amount: string }[]) {
  await insertDrawerOrder()

  const response = await completeOrderInDrawer(tenders)
  const body = await response.json()
  expect(response.status).toBe(200)
  return body
}

/** The invoice both paths wrote, without the ids. */
async function saleRow() {
  const [row] = await db
    .select({
      total: schema.sales.total,
      paymentMethod: schema.sales.paymentMethod,
      cashTendered: schema.sales.cashTendered,
      changeAmount: schema.sales.changeAmount,
      shift: schema.sales.posOpeningEntryId,
      costCenterId: schema.sales.costCenterId,
    })
    .from(schema.sales)
    .where(eq(schema.sales.tenantId, TENANT_ID))

  return {
    total: String(row.total),
    paymentMethod: row.paymentMethod,
    cashTendered: row.cashTendered === null ? null : String(row.cashTendered),
    changeAmount: row.changeAmount === null ? null : String(row.changeAmount),
    shift: row.shift,
    costCenterId: row.costCenterId,
  }
}

/** The stock of the item of the cart, as the database stores it. */
async function stockOfCartItem() {
  const [row] = await db
    .select({ currentStock: schema.warehouseStock.currentStock })
    .from(schema.warehouseStock)
    .where(eq(schema.warehouseStock.tenantId, TENANT_ID))
  return String(row.currentStock)
}

async function paymentRows() {
  return db
    .select({
      method: schema.payments.method,
      amount: schema.payments.amount,
      appliedAmount: schema.payments.appliedAmount,
      shift: schema.payments.posOpeningEntryId,
    })
    .from(schema.payments)
    .where(eq(schema.payments.tenantId, TENANT_ID))
    .orderBy(schema.payments.sortOrder)
}

describe('the finalisation of a bill settled in the Orders drawer (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
  }, 60000)

  afterAll(async () => {
    await closeAllPools()
    await pglite?.close()
  })

  beforeEach(async () => {
    mockSqlLog.length = 0
    mockCompanySession = buildSession()
    await resetSales()
  })


  /**
   * A return against an invoice whose money was not paid back: the
   * receivable of the invoice goes down by the amount of the return.
   */
  async function insertReturnAgainst(saleId: string, total: string) {
    await db.insert(schema.sales).values({
      tenantId: TENANT_ID,
      invoiceNo: 'RET-000001',
      branchId: BRANCH_ID,
      originalBranchId: BRANCH_ID,
      returnAgainst: saleId,
      isReturn: true,
      status: 'completed',
      subtotal: total,
      total,
      paidAmount: '0.000',
      customerId: CUSTOMER_ID,
    })
  }

  /**
   * The recipe of the cart: two plates of the cart take half a kilogram of
   * the ingredient out of the stock.
   */
  async function seedRecipeOfTheCart() {
    await db.insert(schema.items).values({
      id: INGREDIENT_ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Tomato',
      sku: 'TOM-1',
      sellingPrice: '0.500',
      costPrice: '0.200',
      trackStock: true,
    })
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: INGREDIENT_ITEM_ID,
      currentStock: '100.000',
      minStock: '0',
    })
    await db.insert(schema.recipes).values({
      id: RECIPE_ID,
      tenantId: TENANT_ID,
      itemId: ITEM_ID,
      name: 'Shawarma Plate',
      isActive: true,
    })
    await db.insert(schema.recipeIngredients).values({
      tenantId: TENANT_ID,
      recipeId: RECIPE_ID,
      ingredientItemId: INGREDIENT_ITEM_ID,
      quantity: '0.2500',
      unit: 'kg',
    })
  }

  /** The stock of one item, as the database holds it. */
  async function stockOfItem(itemId: string) {
    const [row] = await db
      .select({ currentStock: schema.warehouseStock.currentStock })
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, itemId))
    return String(row.currentStock)
  }

  it('moves the same stock, posts the same voucher and leaves the same expected cash as the POS', async () => {
    await settleAtPos([{ method: 'cash', amount: TOTAL }])
    const movement = mockSqlLog.findIndex(text => text.startsWith('insert into "stock_movements"'))
    const payment = mockSqlLog.findIndex(text => text.startsWith('insert into "payments"'))
    const ledger = mockSqlLog.findIndex(text => text.startsWith('insert into "gl_entries"'))
    expect(movement).toBeGreaterThanOrEqual(0)
    expect(payment).toBeGreaterThan(movement)
    expect(ledger).toBeGreaterThan(payment)
    const atPos = await snapshot()

    await resetSales()
    await settleInDrawer([{ method: 'cash', amount: TOTAL }])
    const inDrawer = await snapshot()

    // The drawer used to post no voucher and to leave the stock untouched.
    expect(atPos.glLines.length).toBeGreaterThan(0)
    expect(atPos.movements.length).toBeGreaterThan(0)
    expect(inDrawer).toEqual(atPos)
  })

  it.each(['POS', 'Orders drawer'])('rolls back a serial stock refusal under the stock lock in %s', async screen => {
    await insertDrawerOrder()
    const [program] = await db.insert(schema.loyaltyPrograms)
      .values({ tenantId: TENANT_ID, name: 'Stock refusal loyalty' }).returning()
    const saleState = () => Promise.all([
      'sales', 'sale_items', 'restaurant_orders', 'payments', 'gl_entries',
      'warehouse_stock', 'stock_movements', 'customers', 'loyalty_transactions',
      'gift_cards', 'gift_card_transactions',
    ].map(async table => (await pglite.query(
      `select * from ${table} where tenant_id=$1 order by id`, [TENANT_ID],
    )).rows))
    try {
      await db.update(schema.items).set({ trackSerialNumbers: true, isGiftCard: true })
        .where(eq(schema.items.id, ITEM_ID))
      if (screen === 'Orders drawer') {
        await db.update(schema.warehouseStock).set({ reservedStock: '100.000' })
          .where(eq(schema.warehouseStock.itemId, ITEM_ID))
      }
      const before = await saleState()
      mockSqlLog.length = 0
      mockReserveAtStockLock = screen === 'POS'
      const tenders = [{ method: 'cash', amount: TOTAL }]
      const refused = await (screen === 'POS' ? postPosSettlement(tenders) : completeOrderInDrawer(tenders))
      expect(refused.status).toBe(400)
      expect(await refused.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })
      const lock = mockSqlLog.findIndex(text => text.includes('from "warehouse_stock"') && /for update/i.test(text))
      expect(lock).toBeGreaterThanOrEqual(0)
      expect(mockReserveAtStockLock).toBe(false)
      expect(mockSqlLog.some(text => text.startsWith('insert into "payments"'))).toBe(false)
      expect(await saleState()).toEqual(before)
    } finally {
      mockReserveAtStockLock = false
      await db.update(schema.items).set({ trackSerialNumbers: false, isGiftCard: false })
        .where(eq(schema.items.id, ITEM_ID))
      await db.update(schema.warehouseStock).set({ reservedStock: '0.000' })
        .where(eq(schema.warehouseStock.itemId, ITEM_ID))
      await db.delete(schema.loyaltyPrograms).where(eq(schema.loyaltyPrograms.id, program.id))
    }
  })

  it('takes nothing out of the cash drawer when the bill is settled on a card', async () => {
    await settleInDrawer([{ method: 'card', amount: TOTAL }])

    const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID)
    const summary = await computeShiftDrawerSummary({ db, tenantId: TENANT_ID, entry: entry!, currency: 'KWD' })

    // The opening float is all that is still in the drawer.
    expect(summary.expectedCash).toBe(OPENING_CASH)
    expect(summary.expectedByMethod.card).toBe(TOTAL)

    const rows = await paymentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].method).toBe('card')
    expect(String(rows[0].amount)).toBe(TOTAL)
    // Only a cash row names the shift whose drawer holds it.
    expect(rows[0].shift).toBeNull()
  })

  it('records every tender of a split and keeps only the cash in the drawer', async () => {
    await settleInDrawer([
      { method: 'cash', amount: '3.000' },
      { method: 'card', amount: '4.000' },
    ])

    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount)])).toEqual([
      ['cash', '3.000'],
      ['card', '4.000'],
    ])
    expect(rows[0].shift).toBe(SHIFT_ID)
    expect(rows[1].shift).toBeNull()

    const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID)
    const summary = await computeShiftDrawerSummary({ db, tenantId: TENANT_ID, entry: entry!, currency: 'KWD' })
    expect(summary.expectedCash).toBe('13.000')
    expect(summary.expectedByMethod.card).toBe('4.000')
  })

  it('refuses a tender list that does not cover the bill', async () => {
    await db.insert(schema.restaurantOrders).values({
      id: ORDER_ID,
      tenantId: TENANT_ID,
      orderNo: 'RO-000002',
      branchId: BRANCH_ID,
      orderType: 'takeaway',
      status: 'closed',
      customerId: CUSTOMER_ID,
      subtotal: TOTAL,
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: TOTAL,
      createdBy: USER_ID,
    })
    await db.insert(schema.restaurantOrderItems).values({
      tenantId: TENANT_ID,
      orderId: ORDER_ID,
      itemId: CART.itemId,
      itemName: CART.name,
      quantity: CART.quantity,
      unitPrice: CART.unitPrice,
      status: 'served',
    })

    const response = await updateOrder(
      new NextRequest(`http://localhost/api/restaurant-orders/${ORDER_ID}`, {
        method: 'PUT',
        headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
        body: JSON.stringify({expectedUpdatedAt:await billVersion(), status: 'completed', payments: [{ method: 'cash', amount: '1.000' }] }),
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    )

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('TENDERS_DO_NOT_COVER')
    expect(await paymentRows()).toHaveLength(0)
  })

  // ── The parity of a mixed tender with change ─────────────────────────────

  it('settles a mixed tender with change exactly like the POS: the rows, the applied amounts, the shift link and the invoice', async () => {
    const tenders = [
      { method: 'cash', amount: '5.000' },
      { method: 'card', amount: '3.000' },
    ]
    const readPath = async () => ({
      figures: await snapshot(),
      rows: (await paymentRows()).map((row) => ({
        method: row.method,
        amount: String(row.amount),
        applied: row.appliedAmount === null ? null : String(row.appliedAmount),
        shift: row.shift,
      })),
      invoice: await saleRow(),
    })

    await settleAtPos(tenders)
    const atPos = await readPath()

    await resetSales()
    await settleInDrawer(tenders)
    const inDrawer = await readPath()

    expect(inDrawer).toEqual(atPos)

    // 5.000 in cash and 3.000 on a card for a bill of 7.000: 1.000 comes back
    // out of the cash, and the invoice carries the two figures of the audit.
    expect(atPos.invoice.cashTendered).toBe('5.000')
    expect(atPos.invoice.changeAmount).toBe('1.000')
    expect(atPos.invoice.shift).toBe(SHIFT_ID)
    expect(atPos.rows.map((row) => row.method)).toEqual(['cash', 'card'])
    expect(atPos.rows[0].shift).toBe(SHIFT_ID)
    expect(atPos.rows[1].shift).toBeNull()
    // The opening float of 10.000, the cash that stayed in the drawer (5.000
    // less the 1.000 of change).
    expect(atPos.figures.expectedCash).toBe('14.000')
  })

  it('writes nothing when a settle is refused, and the retry settles the bill exactly once', async () => {
    await insertDrawerOrder({ orderNo: 'RO-000010' })

    const refused = await completeOrderInDrawer([{ method: 'cash', amount: '1.000' }])
    expect(refused.status).toBe(400)
    expect((await refused.json()).code).toBe('TENDERS_DO_NOT_COVER')
    expect(await paymentRows()).toHaveLength(0)
    expect(await stockOfCartItem()).toBe('100.000')

    const retried = await completeOrderInDrawer([{ method: 'cash', amount: TOTAL }])
    expect(retried.status).toBe(200)

    expect(await paymentRows()).toHaveLength(1)
    expect(await stockOfCartItem()).toBe('98.000')
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_ID))
    expect(movements).toHaveLength(1)
  })

  // ── A bill of zero ───────────────────────────────────────────────────────

  it('completes a bill of zero with its stock moves and no payment row', async () => {
    await insertDrawerOrder({ orderNo: 'RO-000020', unitPrice: '0.000' })

    const response = await completeOrderInDrawer([])
    expect(response.status).toBe(200)

    expect(await paymentRows()).toHaveLength(0)
    expect(await stockOfCartItem()).toBe('98.000')
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_ID))
    expect(movements).toHaveLength(1)
    // A bill of zero still moves tracked stock out of the warehouse, so the
    // perpetual inventory posts its cost (Neon R5 P2 #6): postSaleVoucherToGL
    // no longer skips the non-split zero-total sale, and the two units at a
    // 1.500 cost post exactly Dr Cost of goods sold 3.000 / Cr Stock 3.000.
    // The ledger never drifts away from warehouse_stock. Nothing else posts
    // for the zero bill: no revenue, no receivable, no payment and no tax
    // lines.
    const glLines = await db
      .select({
        accountId: schema.glEntries.accountId,
        debit: schema.glEntries.debit,
        credit: schema.glEntries.credit,
        voucherType: schema.glEntries.voucherType,
        remarks: schema.glEntries.remarks,
      })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, TENANT_ID))
      .orderBy(schema.glEntries.remarks)
    expect(glLines).toEqual([
      {
        accountId: ACCOUNTS.cogs,
        debit: '3.000',
        credit: '0.000',
        voucherType: 'sale',
        remarks: 'Cost of goods sold',
      },
      {
        accountId: ACCOUNTS.stock,
        debit: '0.000',
        credit: '3.000',
        voucherType: 'sale',
        remarks: 'Inventory reduction on sale',
      },
    ])
    expect((await saleRow()).total).toBe('0.000')
  })

  it('refuses a payment on a bill of zero and writes nothing', async () => {
    await insertDrawerOrder({ orderNo: 'RO-000021', unitPrice: '0.000' })

    const response = await completeOrderInDrawer([{ method: 'cash', amount: '1.000' }])

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('ZERO_BILL_TENDER')
    expect(await paymentRows()).toHaveLength(0)
    expect(await stockOfCartItem()).toBe('100.000')
  })

  /**
   * Sol R6 P1 / Neon R6 P2: an untracked item with a positive costPrice never
   * posts a cost. The item carries no stock row, so completing its zero bill
   * writes no stock movement and no ledger line at all: a COGS debit without
   * the stock leaving the warehouse would desync the perpetual inventory
   * from `warehouse_stock`.
   */
  it('completes a zero bill of an untracked item with no stock move and no cost lines', async () => {
    const untrackedItemId = '77777777-7777-4777-8777-777777777780'
    await db.insert(schema.items).values({
      id: untrackedItemId,
      tenantId: TENANT_ID,
      name: 'Untracked item',
      sku: 'UNTRACKED-1',
      sellingPrice: '0.000',
      costPrice: '1.500',
      trackStock: false,
      trackSerialNumbers: false,
    })
    await db.insert(schema.restaurantOrders).values({
      id: ORDER_ID,
      tenantId: TENANT_ID,
      orderNo: 'RO-000022',
      branchId: BRANCH_ID,
      orderType: 'takeaway',
      status: 'closed',
      customerId: CUSTOMER_ID,
      subtotal: '0.000',
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: '0.000',
      createdBy: USER_ID,
    })
    await db.insert(schema.restaurantOrderItems).values({
      tenantId: TENANT_ID,
      orderId: ORDER_ID,
      itemId: untrackedItemId,
      itemName: 'Untracked item',
      quantity: 2,
      unitPrice: '0.000',
      status: 'served',
    })

    const response = await completeOrderInDrawer([])
    expect(response.status).toBe(200)

    expect(await paymentRows()).toHaveLength(0)
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_ID))
    expect(movements).toHaveLength(0)
    const glLines = await db
      .select({ accountId: schema.glEntries.accountId, debit: schema.glEntries.debit, credit: schema.glEntries.credit })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, TENANT_ID))
    expect(glLines).toHaveLength(0)
    expect((await saleRow()).total).toBe('0.000')
  })

  /**
   * Neon R6 P2: the cost of a tracked zero bill posts without the cash
   * account of the company configured. The COGS pair needs the cost and the
   * stock accounts alone — a company without a cash account must still see
   * its perpetual inventory agree with `warehouse_stock`.
   */
  it('posts the cost of a tracked zero bill with no cash account configured', async () => {
    await insertDrawerOrder({ orderNo: 'RO-000023', unitPrice: '0.000' })
    await db.update(schema.accountingSettings)
      .set({ defaultCashAccountId: null })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

    try {
      const response = await completeOrderInDrawer([])
      expect(response.status).toBe(200)

      expect(await paymentRows()).toHaveLength(0)
      expect(await stockOfCartItem()).toBe('98.000')
      const glLines = await db
        .select({
          accountId: schema.glEntries.accountId,
          debit: schema.glEntries.debit,
          credit: schema.glEntries.credit,
          voucherType: schema.glEntries.voucherType,
          remarks: schema.glEntries.remarks,
        })
        .from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, TENANT_ID))
        .orderBy(schema.glEntries.remarks)
      expect(glLines).toEqual([
        {
          accountId: ACCOUNTS.cogs,
          debit: '3.000',
          credit: '0.000',
          voucherType: 'sale',
          remarks: 'Cost of goods sold',
        },
        {
          accountId: ACCOUNTS.stock,
          debit: '0.000',
          credit: '3.000',
          voucherType: 'sale',
          remarks: 'Inventory reduction on sale',
        },
      ])
    } finally {
      await db.update(schema.accountingSettings)
        .set({ defaultCashAccountId: ACCOUNTS.cash })
        .where(eq(schema.accountingSettings.tenantId, TENANT_ID))
    }
  })

  // ── The order of the locks ───────────────────────────────────────────────

  it('locks the shift, then the branch of the open bills, then the order, whatever the tender is', async () => {
    await settleInDrawer([{ method: 'card', amount: TOTAL }])

    const shiftLock = mockSqlLog.findIndex(
      (text) => text.includes('"pos_opening_entries"') && /for (share|update)/i.test(text),
    )
    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const orderLock = mockSqlLog.findIndex(
      (text) => text.includes('"restaurant_orders"') && /for no key update/i.test(text),
    )

    expect(shiftLock).toBeGreaterThanOrEqual(0)
    expect(branchLock).toBeGreaterThan(shiftLock)
    expect(orderLock).toBeGreaterThan(branchLock)
  })

  it('locks the row of the item before it inserts the line of the sale', async () => {
    await settleAtPos([{ method: 'cash', amount: TOTAL }])

    const itemLock = mockSqlLog.findIndex((text) => text.includes('"items"') && /for update/i.test(text))
    const lineInsert = mockSqlLog.findIndex((text) => /insert into "sale_items"/i.test(text))

    expect(itemLock).toBeGreaterThanOrEqual(0)
    expect(lineInsert).toBeGreaterThan(itemLock)
  })

  it('takes the branch lock of the open table bills when the POS invoices a table order', async () => {
    await insertDrawerOrder({ orderNo: 'RO-000030' })

    const evidence=await posEvidence()
    const response = await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,restaurantOrderId:ORDER_ID,expectedUpdatedAt:evidence.expectedUpdatedAt,orderType:evidence.orderType,
        warehouseId: WAREHOUSE_ID,
        posOpeningEntryId: SHIFT_ID,
        
        cartItems: [{restaurantOrderItemId:evidence.restaurantOrderItemId,total:TOTAL,
          itemId: CART.itemId,
          name: CART.name,
          quantity: CART.quantity,
          unitPrice: CART.unitPrice,
          discount: '0',
        }],
        subtotal: TOTAL,
        discount: '0',
        tax: '0',
        total: TOTAL,
        payments: [{ method: 'cash', amount: TOTAL }],
      }),
    }))
    expect(response.status).toBe(200)

    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const orderLock = mockSqlLog.findIndex(
      (text) => text.includes('"restaurant_orders"') && /for update/i.test(text),
    )

    expect(branchLock).toBeGreaterThanOrEqual(0)
    expect(orderLock).toBeGreaterThan(branchLock)
  })

  // ── A table the POS invoiced without collecting the money (HIGH-1) ────────

  /** A confirmed assigned bill, ready for the same POS invoice. */
  async function insertTableOrder() {
    const [table]=await db.insert(schema.restaurantTables).values({tenantId:TENANT_ID,name:crypto.randomUUID(),capacity:4}).returning()

    await db.insert(schema.restaurantOrders).values({
      id: ORDER_ID,
      tenantId: TENANT_ID,
      orderNo: 'RO-TABLE-1',tableId:table.id,
      branchId: BRANCH_ID,
      orderType: 'dine_in',
      status: 'open',
      customerId: CUSTOMER_ID,
      subtotal: TOTAL,
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: TOTAL,
      createdBy: USER_ID,
    })
    await db.insert(schema.restaurantOrderItems).values({tenantId:TENANT_ID,orderId:ORDER_ID,itemId:CART.itemId,
      itemName:CART.name,quantity:CART.quantity,unitPrice:CART.unitPrice})
  }

  /** The POS invoices the table, with or without the money of the guest. */
  async function invoiceTableAtPos(payments: { method: string; amount: string }[]) {
    const evidence=await posEvidence()
    const response = await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,restaurantOrderId:ORDER_ID,expectedUpdatedAt:evidence.expectedUpdatedAt,orderType:evidence.orderType,
        warehouseId: WAREHOUSE_ID,
        posOpeningEntryId: SHIFT_ID,
        
        cartItems: [{restaurantOrderItemId:evidence.restaurantOrderItemId,total:TOTAL,
          itemId: CART.itemId,
          name: CART.name,
          quantity: CART.quantity,
          unitPrice: CART.unitPrice,
          discount: '0',
        }],
        subtotal: TOTAL,
        discount: '0',
        tax: '0',
        total: TOTAL,
        // A table that is put on the account of a customer is invoiced with no
        // tender at all: the request names no list of payments.
        ...(payments.length > 0 ? { payments } : {}),
      }),
    }))
    const body = await response.json()
    if (response.status !== 200) throw new Error(`POS invoice refused: ${JSON.stringify(body)}`)

    const [sale] = await db
      .select({ id: schema.sales.id, status: schema.sales.status, paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.restaurantOrderId, ORDER_ID))
    return { ...body, id: sale.id, status: sale.status, paidAmount: String(sale.paidAmount) }
  }

  /**
   * The drawer settles the table the POS already invoiced.
   *
   * A request that names NO list of tenders (`null`) is the follow-up of the
   * POS: the order is completed and no money is collected.
   */
  async function settleLinkedTableInDrawer(
    saleId: string,
    payments: { method: string; amount: string }[] | null,
  ) {
    return updateOrder(
      new NextRequest(`http://localhost/api/restaurant-orders/${ORDER_ID}`, {
        method: 'PUT',
        headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
        body: JSON.stringify({expectedUpdatedAt:await billVersion(),
          status: 'completed',
          skipSaleCreation: true,
          saleId,
          ...(payments ? { payments } : {}),
        }),
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    )
  }

  /** The void of an invoice. */
  async function voidInvoice(saleId: string) {
    return voidSale(
      new NextRequest(`http://localhost/api/sales/${saleId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voidReason: 'test' }),
      }),
      { params: Promise.resolve({ id: saleId }) },
    )
  }

  /**
   * A payment entry of the accounting that paid part of an invoice.
   *
   * The money of a payment entry is a payment of the invoice, so the drawer
   * of the invoice must not collect it a second time.
   */
  async function payPartOfInvoiceWithPaymentEntry(saleId: string, amount: string) {
    await db.insert(schema.paymentEntries).values({
      id: PAYMENT_ENTRY_ID,
      tenantId: TENANT_ID,
      entryNumber: 'PE-000001',
      paymentType: 'receive',
      postingDate: '2026-12-01',
      paidAmount: amount,
      receivedAmount: amount,
      totalAllocatedAmount: amount,
      unallocatedAmount: '0.000',
      writeOffAmount: '0.000',
      status: 'submitted',
      createdBy: USER_ID,
    })
    await db.insert(schema.paymentEntryReferences).values({
      id: PAYMENT_ENTRY_REFERENCE_ID,
      tenantId: TENANT_ID,
      paymentEntryId: PAYMENT_ENTRY_ID,
      referenceType: 'sale',
      referenceId: saleId,
      totalAmount: amount,
      outstandingAmount: '0.000',
      allocatedAmount: amount,
    })
  }

  /** A second shift of the cashier: the drawer that receives a later collection. */
  async function openSecondShift() {
    await db.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID_2,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'OPEN-000002',
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
      openingTime: new Date('2026-12-01T16:00:00Z'),
    })
    await db.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: SHIFT_ID_2,
      paymentMethod: 'cash',
      openingAmount: '0.000',
    })
  }

  async function openBillIds() {
    return (await loadOpenTableBills(db, TENANT_ID, BRANCH_ID)).map((bill) => bill.id)
  }

  it('collects the money the invoice of the table still owes when the drawer settles it', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])
    expect(invoice.status).toBe('pending')

    // The table owes its money: an invoice nobody paid is an open bill.
    expect(await openBillIds()).toContain(ORDER_ID)

    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: TOTAL }])
    expect(response.status).toBe(200)

    // The tender the cashier chose is recorded on the invoice of the table, in
    // the drawer of the shift.
    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount), row.shift])).toEqual([
      ['cash', TOTAL, SHIFT_ID],
    ])

    const [sale] = await db
      .select({ status: schema.sales.status, paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
    expect(String(sale.paidAmount)).toBe(TOTAL)

    // The money reached the drawer, and the ledger carries the payment.
    const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID)
    const summary = await computeShiftDrawerSummary({ db, tenantId: TENANT_ID, entry: entry!, currency: 'KWD' })
    expect(summary.expectedCash).toBe('17.000')

    const paymentLines = await db
      .select({
        accountId: schema.glEntries.accountId,
        debit: schema.glEntries.debit,
        credit: schema.glEntries.credit,
        voucherType: schema.glEntries.voucherType,
      })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.voucherType, 'payment'))
    expect(paymentLines.map((line) => [line.accountId, String(line.debit), String(line.credit)])).toEqual([
      [ACCOUNTS.cash, TOTAL, '0.000'],
      [ACCOUNTS.receivable, '0.000', TOTAL],
    ])

    // The table is settled only now.
    expect(await openBillIds()).not.toContain(ORDER_ID)
  })

  it('keeps linked-invoice KNET collected after the closing cutoff out of shift detail', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])
    await db.update(schema.posOpeningEntries).set({ status: 'closed' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))

    let cutoff: string | undefined
    // On PGlite's single connection, capture the cutoff between BEGIN and
    // the receipt INSERT. Persist it in the closed shift before reading detail.
    mockBeforePaymentInsert = async () => {
      const result = await pglite.query<{ cutoff: string }>("select (statement_timestamp() AT TIME ZONE 'UTC')::text as cutoff")
      cutoff = result.rows[0].cutoff
      await pglite.query('select pg_sleep(0.01)')
    }
    try {
      const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'knet', amount: TOTAL }])
      expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 200 })
    } finally {
      mockBeforePaymentInsert = undefined
    }
    expect(cutoff).toBeDefined()
    await pglite.query(`insert into pos_closing_entries
      (tenant_id, branch_id, opening_entry_id, pos_profile_id, user_id, entry_number, opening_time, closing_time, status)
      select tenant_id, branch_id, id, pos_profile_id, user_id, 'CLOSE-B9-KNET', opening_time, $2::timestamp, 'submitted'
      from pos_opening_entries where id = $1`, [SHIFT_ID, cutoff])

    const detail = await getShift(new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_ID}`), {
      params: Promise.resolve({ id: SHIFT_ID }),
    })
    expect(detail.status).toBe(200)
    const { paymentMethodBreakdown } = await detail.json()
    expect(paymentMethodBreakdown.salesByMethod.knet?.sales ?? 0).toBe(0)
    expect((await pglite.query(`select pos_opening_entry_id, created_at > $2::timestamp as after_close
      from payments where sale_id = $1 and method = 'knet'`, [invoice.id, cutoff])).rows)
      .toEqual([{ pos_opening_entry_id: null, after_close: true }])
  })

  it('refuses to settle a table whose invoice still owes when the settle takes no payment', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    const response = await settleLinkedTableInDrawer(invoice.id, [])
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('INVOICE_STILL_OWES')

    expect(await paymentRows()).toHaveLength(0)
    expect(await openBillIds()).toContain(ORDER_ID)
  })

  // ── The branch lock of the writers of the invoice state (HIGH-2) ──────────

  it('takes the branch lock before the row of the invoice when a sale of a table is voided', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    expect(await openBillIds()).not.toContain(ORDER_ID)

    mockSqlLog.length = 0
    const response = await voidSale(
      new NextRequest(`http://localhost/api/sales/${invoice.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voidReason: 'test' }),
      }),
      { params: Promise.resolve({ id: invoice.id }) },
    )
    expect(response.status).toBe(200)

    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const saleLock = mockSqlLog.findIndex(
      (text) => text.includes('"sales"') && /for update/i.test(text),
    )
    expect(branchLock).toBeGreaterThanOrEqual(0)
    expect(saleLock).toBeGreaterThan(branchLock)

    // The invoice no longer settles the table: the table is an open bill again.
    expect(await openBillIds()).toContain(ORDER_ID)
  })

  it('takes the branch lock before the row of the invoice when a later collection settles it', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])
    expect(await openBillIds()).toContain(ORDER_ID)

    mockSqlLog.length = 0
    const response = await collectOnInvoice(
      new NextRequest(`http://localhost/api/sales/${invoice.id}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 7, method: 'cash' }),
      }),
      { params: Promise.resolve({ id: invoice.id }) },
    )
    expect(response.status).toBe(200)

    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const saleLock = mockSqlLog.findIndex(
      (text) => text.includes('"sales"') && /for update/i.test(text),
    )
    expect(branchLock).toBeGreaterThanOrEqual(0)
    expect(saleLock).toBeGreaterThan(branchLock)

    expect(await openBillIds()).not.toContain(ORDER_ID)
  })

  // ── The order of the locks when the shift is discovered late (HIGH-3) ─────

  it('locks the shift before the branch lock when the POS sale names no shift', async () => {
    await insertTableOrder()

    const evidence=await posEvidence()
    const response = await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,restaurantOrderId:ORDER_ID,expectedUpdatedAt:evidence.expectedUpdatedAt,orderType:evidence.orderType,
        warehouseId: WAREHOUSE_ID,
        
        cartItems: [{restaurantOrderItemId:evidence.restaurantOrderItemId,total:TOTAL,
          itemId: CART.itemId,
          name: CART.name,
          quantity: CART.quantity,
          unitPrice: CART.unitPrice,
          discount: '0',
        }],
        subtotal: TOTAL,
        discount: '0',
        tax: '0',
        total: TOTAL,
        payments: [{ method: 'cash', amount: TOTAL }],
      }),
    }))
    expect(response.status).toBe(200)

    const shiftLock = mockSqlLog.findIndex(
      (text) => text.includes('"pos_opening_entries"') && /for (share|update)/i.test(text),
    )
    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const orderLock = mockSqlLog.findIndex(
      (text) => text.includes('"restaurant_orders"') && /for update/i.test(text),
    )

    expect(shiftLock).toBeGreaterThanOrEqual(0)
    expect(branchLock).toBeGreaterThan(shiftLock)
    expect(orderLock).toBeGreaterThan(branchLock)
  })

  // ── The retry of the POS ─────────────────────────────────────────────────

  it('writes nothing when the POS sale is refused, and the retry settles the bill exactly once', async () => {
    const evidence=await posEvidence()
    const refused = await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key':crypto.randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,restaurantOrderId:ORDER_ID,expectedUpdatedAt:evidence.expectedUpdatedAt,orderType:evidence.orderType,
        warehouseId: WAREHOUSE_ID,
        posOpeningEntryId: SHIFT_ID,
        cartItems: [{restaurantOrderItemId:evidence.restaurantOrderItemId,total:TOTAL,
          itemId: CART.itemId,
          name: CART.name,
          quantity: CART.quantity,
          unitPrice: CART.unitPrice,
          discount: '0',
        }],
        subtotal: TOTAL,
        discount: '0',
        tax: '0',
        total: TOTAL,
        payments: [{ method: 'cash', amount: '1.000' }],
      }),
    }))
    expect(refused.status).toBe(400)
    expect((await refused.json()).code).toBe('TENDERS_DO_NOT_COVER')
    expect(await paymentRows()).toHaveLength(0)
    expect(await stockOfCartItem()).toBe('100.000')

    await settleAtPos([{ method: 'cash', amount: TOTAL }])

    expect(await paymentRows()).toHaveLength(1)
    expect(await stockOfCartItem()).toBe('98.000')
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_ID))
    expect(movements).toHaveLength(1)
    const vouchers = await db
      .select({ voucherId: schema.glEntries.voucherId })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, TENANT_ID))
    expect(new Set(vouchers.map((row) => row.voucherId)).size).toBe(1)
  })

  it('settles a table a second time without a second payment, a second stock move or a second voucher', async () => {
    await insertDrawerOrder({ orderNo: 'RO-000040' })

    const first = await completeOrderInDrawer([{ method: 'cash', amount: TOTAL }])
    expect(first.status).toBe(200)

    const second = await completeOrderInDrawer([{ method: 'cash', amount: TOTAL }])
    expect(second.status).toBe(200)

    expect(await paymentRows()).toHaveLength(1)
    expect(await stockOfCartItem()).toBe('98.000')
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_ID))
    expect(movements).toHaveLength(1)

    // The replay writes no second voucher: the ledger carries exactly the
    // lines of the first settle (fix round 3, item 11).
    const glLines = await db
      .select({
        accountId: schema.glEntries.accountId,
        debit: schema.glEntries.debit,
        credit: schema.glEntries.credit,
        voucherType: schema.glEntries.voucherType,
      })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, TENANT_ID))
      .orderBy(schema.glEntries.accountId)
    expect(glLines.length).toBeGreaterThan(0)
    expect(new Set(glLines.map((line) => line.voucherType)).size).toBe(1)
    // The cash of the drawer is booked once.
    expect(glLines.filter((line) => line.accountId === ACCOUNTS.cash)).toHaveLength(1)
  })

  // ── Fix round 3 (HIGH-1): the completion and the collection are two things ──

  it('completes the order of a table on the account of a customer without collecting any money (HIGH-1)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])
    expect(invoice.status).toBe('pending')

    // The follow-up of the POS: the order is completed and the request names
    // NO list of tenders. The absence of a tender is not a tender of cash.
    const response = await settleLinkedTableInDrawer(invoice.id, null)
    expect(response.status).toBe(200)

    const [order] = await db
      .select({ status: schema.restaurantOrders.status })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(order.status).toBe('completed')

    // No money was collected: the table still owes its money.
    expect(await paymentRows()).toHaveLength(0)
    const [sale] = await db
      .select({ status: schema.sales.status, paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('pending')
    expect(String(sale.paidAmount)).toBe('0.000')

    // And the table is still an open bill of the branch.
    expect(await openBillIds()).toContain(ORDER_ID)
  })

  // ── Fix round 3 (HIGH-2): the money of the invoice is read once ───────────

  it('collects only what the invoice still owes when the accounting paid part of it (HIGH-2)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])
    await payPartOfInvoiceWithPaymentEntry(invoice.id, '3.000')

    // The invoice owes 4.000, not 7.000: the payment entry of the accounting
    // is a payment of the invoice.
    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: '4.000' }])
    expect(response.status).toBe(200)

    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount)])).toEqual([['cash', '4.000']])

    const [sale] = await db
      .select({ status: schema.sales.status, paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
    expect(String(sale.paidAmount)).toBe(TOTAL)
  })

  it('locks the invoice row before it reads the money of it (HIGH-2)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    mockSqlLog.length = 0
    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: TOTAL }])
    expect(response.status).toBe(200)

    const invoiceLock = mockSqlLog.findIndex(
      (text) => text.includes('"sales"') && /for update/i.test(text),
    )
    const moneyRead = mockSqlLog.findIndex(
      (text) => text.includes('"payments"') && /select/i.test(text),
    )

    expect(invoiceLock).toBeGreaterThanOrEqual(0)
    expect(moneyRead).toBeGreaterThan(invoiceLock)
  })

  // ── Fix round 3 (HIGH-3): the net cash of the collection ─────────────────

  it('keeps the net cash of a collection in the drawer of the shift that received it (HIGH-3)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    // The shift of the invoice closes: the collection happens in the next
    // shift of the same cashier.
    await db
      .update(schema.posOpeningEntries)
      .set({ status: 'closed' })
      .where(eq(schema.posOpeningEntries.id, SHIFT_ID))
    await openSecondShift()

    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: '10.000' }])
    expect(response.status).toBe(200)

    // The change of 3.000 was given back, so the drawer of the shift that
    // received the collection keeps the net: 7.000, the figure the ledger
    // books.
    const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID_2)
    const summary = await computeShiftDrawerSummary({
      db,
      tenantId: TENANT_ID,
      entry: entry!,
      currency: 'KWD',
    })
    expect(summary.expectedCash).toBe('7.000')

    // The invoice carries the cash and the change of the collection.
    const [sale] = await db
      .select({
        cashTendered: schema.sales.cashTendered,
        changeAmount: schema.sales.changeAmount,
      })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(String(sale.cashTendered)).toBe('10.000')
    expect(String(sale.changeAmount)).toBe('3.000')
  })

  // ── Fix round 3 (HIGH-4): the permission of the collection ────────────────

  it('refuses the collection of the balance of an invoice when the person may not create a sale (HIGH-4)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    // A chef runs the kitchen of the restaurant, but does not collect money.
    mockCompanySession = buildSession('chef')

    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'card', amount: TOTAL }])
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('INSUFFICIENT_PERMISSIONS')

    // Nothing was written.
    expect(await paymentRows()).toHaveLength(0)
    const [sale] = await db
      .select({ status: schema.sales.status })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('pending')
  })

  // ── Fix round 3 (HIGH-5): the order of the locks of the ledger ────────────

  it('locks the accounts of the voucher in the order of their ids (HIGH-5)', async () => {
    await settleInDrawer([{ method: 'cash', amount: TOTAL }])

    const accountLock = mockSqlLog.findIndex(
      (text) => text.includes('"chart_of_accounts"') && /for (no key )?update/i.test(text),
    )
    expect(accountLock).toBeGreaterThanOrEqual(0)
    expect(mockSqlLog[accountLock]).toMatch(/order by/i)
    expect(mockSqlLog[accountLock]).toMatch(/"chart_of_accounts"\."id" asc/i)
  })

  // ── Fix round 3 (HIGH-6): the gift cards of a voided invoice ─────────────

  it('deactivates the gift cards of a voided invoice (HIGH-6)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    await db.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-TEST-1',
      initialBalance: '5.000',
      currentBalance: '5.000',
      status: 'active',
      purchaseSaleId: invoice.id,
    })

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(200)

    const [card] = await db
      .select({ status: schema.giftCards.status })
      .from(schema.giftCards)
      .where(eq(schema.giftCards.id, GIFT_CARD_ID))
    expect(card.status).toBe('inactive')
  })

  it('refuses the void of an invoice whose gift card was already spent (HIGH-6)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    await db.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-TEST-2',
      initialBalance: '5.000',
      currentBalance: '1.000',
      status: 'active',
      purchaseSaleId: invoice.id,
    })

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('GIFT_CARD_SPENT')

    // Nothing was written: the invoice is not void.
    const [sale] = await db
      .select({ status: schema.sales.status })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
    const [card] = await db
      .select({ status: schema.giftCards.status })
      .from(schema.giftCards)
      .where(eq(schema.giftCards.id, GIFT_CARD_ID))
    expect(card.status).toBe('active')
  })

  // ── Fix round 4 (HIGH-1): the order of the locks of the void ─────────────

  it('locks the customer before the gift cards of the invoice, like the sale does', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    await db.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-LOCK-1',
      initialBalance: '100.000',
      currentBalance: '100.000',
      status: 'active',
      purchaseSaleId: invoice.id,
    })

    mockSqlLog.length = 0
    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(200)

    // The order of the statements is the order of the locks. A sale that is
    // paid with the card of the customer locks the customer first and the
    // card after it, so the void has to take the same order: the customer
    // row before the gift cards.
    const customerLock = mockSqlLog.findIndex(
      (text) => text.includes('"customers"') && /for update/i.test(text),
    )
    const giftCardLock = mockSqlLog.findIndex(
      (text) => text.includes('"gift_cards"') && /for update/i.test(text),
    )
    expect(customerLock).toBeGreaterThanOrEqual(0)
    expect(giftCardLock).toBeGreaterThanOrEqual(0)
    expect(customerLock).toBeLessThan(giftCardLock)
  })

  // ── Fix round 4 (HIGH-2): the gift cards that were used ──────────────────

  it('refuses the void of an invoice whose gift card was topped up after it was issued', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    await db.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-TOPUP-1',
      initialBalance: '100.000',
      currentBalance: '150.000',
      status: 'active',
      purchaseSaleId: invoice.id,
    })
    // The card was topped up with 50: it carries more than the invoice
    // issued on it, and its history says so.
    await db.insert(schema.giftCardTransactions).values({
      tenantId: TENANT_ID,
      giftCardId: GIFT_CARD_ID,
      type: 'reload',
      amount: '50.000',
      balanceAfter: '150.000',
      createdBy: USER_ID,
    })

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('GIFT_CARD_SPENT')

    // Nothing was written: the card is still active and still carries its
    // money, and the invoice is not void.
    const [card] = await db
      .select({
        status: schema.giftCards.status,
        currentBalance: schema.giftCards.currentBalance,
      })
      .from(schema.giftCards)
      .where(eq(schema.giftCards.id, GIFT_CARD_ID))
    expect(card.status).toBe('active')
    expect(String(card.currentBalance)).toBe('150.000')
    const [sale] = await db
      .select({ status: schema.sales.status })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
  })

  it('refuses the void of an invoice whose gift card was used and filled up again', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    await db.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-USED-1',
      initialBalance: '100.000',
      currentBalance: '100.000',
      status: 'active',
      purchaseSaleId: invoice.id,
    })
    // The card was spent 30 and topped up with 30 again: the balance is the
    // amount of the invoice, but the card was used in between.
    await db.insert(schema.giftCardTransactions).values([
      {
        tenantId: TENANT_ID,
        giftCardId: GIFT_CARD_ID,
        type: 'redemption',
        amount: '30.000',
        balanceAfter: '70.000',
        createdBy: USER_ID,
      },
      {
        tenantId: TENANT_ID,
        giftCardId: GIFT_CARD_ID,
        type: 'reload',
        amount: '30.000',
        balanceAfter: '100.000',
        createdBy: USER_ID,
      },
    ])

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('GIFT_CARD_SPENT')

    const [card] = await db
      .select({ status: schema.giftCards.status })
      .from(schema.giftCards)
      .where(eq(schema.giftCards.id, GIFT_CARD_ID))
    expect(card.status).toBe('active')
  })

  it('closes a gift card of the invoice that nobody touched', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])
    await db.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-UNTOUCHED-1',
      initialBalance: '100.000',
      currentBalance: '100.000',
      status: 'active',
      purchaseSaleId: invoice.id,
    })

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(200)

    const [card] = await db
      .select({
        status: schema.giftCards.status,
        currentBalance: schema.giftCards.currentBalance,
      })
      .from(schema.giftCards)
      .where(eq(schema.giftCards.id, GIFT_CARD_ID))
    expect(card.status).toBe('inactive')
    expect(String(card.currentBalance)).toBe('100.000')
  })

  // ── Fix round 3 (MEDIUM): the void of the invoice of a table ─────────────

  it('reopens the order of a voided invoice so the table can be invoiced again (MEDIUM)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])

    // The POS completes the order of the table it invoiced.
    const completion = await settleLinkedTableInDrawer(invoice.id, null)
    expect(completion.status).toBe(200)
    const [completed] = await db
      .select({ status: schema.restaurantOrders.status, saleId: schema.restaurantOrders.saleId })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(completed.status).toBe('completed')
    expect(completed.saleId).toBe(invoice.id)

    // The invoice is void: the table owes its money again, and the order is
    // reopened and unlinked so it can be invoiced again.
    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(200)

    const [reopened] = await db
      .select({ status: schema.restaurantOrders.status, saleId: schema.restaurantOrders.saleId })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(reopened.status).toBe('closed')
    expect(reopened.saleId).toBeNull()
  })

  // ── Fix round 3 (R2 HIGH-2): the branch lock of every writer ─────────────

  it('takes the branch lock before the accounting changes the payment state of an invoice (R2 HIGH-2)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])
    await payPartOfInvoiceWithPaymentEntry(invoice.id, '3.000')

    mockSqlLog.length = 0
    const response = await cancelPaymentEntry(
      new NextRequest(`http://localhost/api/accounting/payment-entries/${PAYMENT_ENTRY_ID}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cancellationReason: 'test' }),
      }),
      { params: Promise.resolve({ id: PAYMENT_ENTRY_ID }) },
    )
    expect(response.status).toBe(200)

    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const saleUpdate = mockSqlLog.findIndex((text) => /update "sales"/i.test(text))
    expect(branchLock).toBeGreaterThanOrEqual(0)
    expect(saleUpdate).toBeGreaterThan(branchLock)
  })

  // ── Fix round 3 (R2 HIGH-1): the balance of a completed table ─────────────

  it('counts a completed table whose invoice is not paid as an open bill (R2 HIGH-1)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    const completion = await settleLinkedTableInDrawer(invoice.id, null)
    expect(completion.status).toBe(200)

    // The order is completed, but its invoice is not paid: the money the
    // table owes is still an open bill of the branch.
    expect(await openBillIds()).toContain(ORDER_ID)
  })

  it('collects the balance of a table that is already completed (R2 HIGH-1)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    const completion = await settleLinkedTableInDrawer(invoice.id, null)
    expect(completion.status).toBe(200)
    expect(await openBillIds()).toContain(ORDER_ID)

    // The cashier collects the balance of the table from the drawer.
    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: TOTAL }])
    expect(response.status).toBe(200)

    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount), row.shift])).toEqual([
      ['cash', TOTAL, SHIFT_ID],
    ])
    const [sale] = await db
      .select({ status: schema.sales.status })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
    expect(await openBillIds()).not.toContain(ORDER_ID)
  })

  // ── Fix round 4 (item 1): the money the header of the invoice carried ────

  it('pins the money the header of the invoice carried and adds it to the money the collection applied (item 1)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    // The invoice was paid 3.000 before the tenders existed: the money lives
    // on its header and no payment row carries it.
    await db.update(schema.sales)
      .set({ paidAmount: '3.000', paymentMethod: 'cash' })
      .where(eq(schema.sales.id, invoice.id))

    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: '4.000' }])
    expect(response.status).toBe(200)

    const rows = await db
      .select({
        method: schema.payments.method,
        amount: schema.payments.amount,
        appliedAmount: schema.payments.appliedAmount,
        reference: schema.payments.reference,
        receivedBy: schema.payments.receivedBy,
      })
      .from(schema.payments)
      .where(eq(schema.payments.tenantId, TENANT_ID))
      .orderBy(schema.payments.sortOrder)

    // The money of the header became a row of its own, before the row of the
    // collection: the header never carries it again. The row is a row of the
    // system (it has no receiver), so a receipt of a cashier that carries the
    // same words is never confused with it.
    expect(
      rows.map((row) => [
        row.method,
        String(row.amount),
        String(row.appliedAmount),
        row.reference,
        row.receivedBy,
      ]),
    ).toEqual([
      ['cash', '3.000', '3.000', LEGACY_HEADER_REFERENCE, null],
      ['cash', '4.000', '4.000', null, USER_ID],
    ])

    // The header carries what was paid for the invoice: the 3.000 of the
    // header and the 4.000 of the collection.
    const [sale] = await db
      .select({ paidAmount: schema.sales.paidAmount, status: schema.sales.status })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
    expect(String(sale.paidAmount)).toBe('7.000')
  })

  it('never writes the total of the invoice as the money that was paid when a return took the receivable down (item 1)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    // A return of 3.000 that was not paid back in money: the receivable of
    // the invoice goes down, and the invoice owes 4.000.
    await insertReturnAgainst(invoice.id, '3.000')

    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: '4.000' }])
    expect(response.status).toBe(200)

    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount)])).toEqual([['cash', '4.000']])

    // The money that was paid is the 4.000 of the collection and not the
    // 7.000 of the invoice: the 3.000 of the return was never paid.
    const [sale] = await db
      .select({ paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(String(sale.paidAmount)).toBe('4.000')
  })

  // ── Fix round 4 (item 2): the net cash of the collection ─────────────────

  it('keeps the net of the collection in the drawer of the shift that holds the row, when the invoice was paid part by the accounting (item 2)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    // The accounting paid 3.000 of the invoice: the invoice owes 4.000.
    await payPartOfInvoiceWithPaymentEntry(invoice.id, '3.000')

    // The cashier hands over 10.000 and gets 6.000 back.
    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: '10.000' }])
    expect(response.status).toBe(200)

    const [sale] = await db
      .select({ cashTendered: schema.sales.cashTendered, changeAmount: schema.sales.changeAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(String(sale.cashTendered)).toBe('10.000')
    expect(String(sale.changeAmount)).toBe('6.000')

    // The drawer of the shift that holds the row of the collection keeps the
    // NET of the receipt: 4.000, the figure the next shift keeps too. The
    // money of the payment entry never went through a drawer.
    const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID)
    const summary = await computeShiftDrawerSummary({
      db,
      tenantId: TENANT_ID,
      entry: entry!,
      currency: 'KWD',
    })
    expect(summary.expectedCash).toBe('14.000')
  })

  it('keeps the net of the collection the same in the shift of the invoice and in the shift that collects it (item 2)', async () => {
    await insertTableOrder()
    const invoice = await invoiceTableAtPos([])

    // The accounting paid 3.000 of the invoice: the invoice owes 4.000.
    await payPartOfInvoiceWithPaymentEntry(invoice.id, '3.000')

    // The shift of the invoice closes: the collection happens in the next
    // shift of the same cashier.
    await db
      .update(schema.posOpeningEntries)
      .set({ status: 'closed' })
      .where(eq(schema.posOpeningEntries.id, SHIFT_ID))
    await openSecondShift()

    // The cashier hands over 10.000 and gets 6.000 back.
    const response = await settleLinkedTableInDrawer(invoice.id, [{ method: 'cash', amount: '10.000' }])
    expect(response.status).toBe(200)

    // The shift that collects it keeps the net of the receipt: 4.000.
    const next = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID_2)
    const nextSummary = await computeShiftDrawerSummary({
      db,
      tenantId: TENANT_ID,
      entry: next!,
      currency: 'KWD',
    })
    expect(nextSummary.expectedCash).toBe('4.000')
  })

  // ── Fix round 4 (item 3): the lock of the accounts of the ledger ─────────

  it('locks the accounts of the voucher with NO KEY UPDATE, so a draft of the journal never waits for a voucher (item 3)', async () => {
    await settleInDrawer([{ method: 'cash', amount: TOTAL }])

    const accountLock = mockSqlLog.findIndex(
      (text) => text.includes('"chart_of_accounts"') && /for no key update/i.test(text),
    )
    expect(accountLock).toBeGreaterThanOrEqual(0)
    expect(mockSqlLog[accountLock]).toMatch(/order by/i)
    expect(mockSqlLog[accountLock]).toMatch(/"chart_of_accounts"."id" asc/i)
  })

  // ── Fix round 4 (item 5): the ingredients of a table that is settled again ─

  it('deducts the ingredients of the recipe of an order once, even when its invoice is voided and the order is settled again (item 5)', async () => {
    await seedRecipeOfTheCart()

    await settleInDrawer([{ method: 'cash', amount: TOTAL }])

    // The ingredient of the recipe left the stock when the order was
    // completed: two plates take half a kilogram of it.
    expect(await stockOfItem(INGREDIENT_ITEM_ID)).toBe('99.500')

    const [order] = await db
      .select({ saleId: schema.restaurantOrders.saleId })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(order.saleId).not.toBeNull()

    // The invoice of the order is void: the table is reopened and it can be
    // invoiced again.
    const voided = await voidInvoice(order.saleId!)
    expect(voided.status).toBe(200)

    // The table is settled again.
    const settled = await completeOrderInDrawer([{ method: 'cash', amount: TOTAL }])
    expect(settled.status).toBe(200)

    // The ingredients are taken out of the stock ONCE: the order was sold
    // once, the void of the invoice sold nothing, and the second settle did
    // not take the ingredients out a second time.
    expect(await stockOfItem(INGREDIENT_ITEM_ID)).toBe('99.500')
    const movements = await db
      .select({ id: schema.stockMovements.id })
      .from(schema.stockMovements)
      .where(and(
        eq(schema.stockMovements.tenantId, TENANT_ID),
        eq(schema.stockMovements.referenceType, 'restaurant_order'),
      ))
    expect(movements).toHaveLength(1)
  })

  // ── The order of the locks of the settle: the stock, then the ledger ────

  it('writes every stock of the settle before it locks the accounts of the voucher', async () => {
    await seedRecipeOfTheCart()

    mockSqlLog.length = 0
    await settleInDrawer([{ method: 'cash', amount: TOTAL }])

    // The lock of the accounts of the voucher is the lock of the ledger.
    const glLock = mockSqlLog.findIndex(
      (text) => text.includes('"chart_of_accounts"') && /for no key update/i.test(text),
    )
    expect(glLock).toBeGreaterThanOrEqual(0)

    // The stock of the settle: the line of the invoice and the ingredient of
    // its recipe. Both are written BEFORE the lock of the accounts, so the
    // settle takes its locks in the order of the POS (the stock, then the
    // ledger): a return that takes the stock first can never wait for a
    // settle that waits for the accounts of the voucher.
    const stockWrites = mockSqlLog
      .map((text, index) => ({ text, index }))
      .filter((entry) => /update\s+"warehouse_stock"/i.test(entry.text))
    expect(stockWrites).toHaveLength(2)
    for (const write of stockWrites) {
      expect(write.index).toBeLessThan(glLock)
    }

    // The voucher of the settle is posted all the same: the money of the
    // invoice and the cost of the goods are the ones of the cart.
    const glLines = await db
      .select({
        accountId: schema.glEntries.accountId,
        debit: schema.glEntries.debit,
        credit: schema.glEntries.credit,
      })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, TENANT_ID))

    const lines = glLines.map((line) => [line.accountId, String(line.debit), String(line.credit)])
    const lineOf = (accountId: string, debit: string, credit: string) =>
      lines.filter((line) => line[0] === accountId && line[1] === debit && line[2] === credit)

    // The cash of the drawer, the revenue, the cost of the goods and the
    // stock: the totals of the voucher are the ones of the invoice.
    expect(lineOf(ACCOUNTS.cash, '7.000', '0.000')).toHaveLength(1)
    expect(lineOf(ACCOUNTS.income, '0.000', '7.000')).toHaveLength(1)
    expect(lineOf(ACCOUNTS.cogs, '3.000', '0.000')).toHaveLength(1)
    expect(lineOf(ACCOUNTS.stock, '0.000', '3.000')).toHaveLength(1)
    expect(lineOf(ACCOUNTS.receivable, '7.000', '0.000')).toHaveLength(1)
    expect(lineOf(ACCOUNTS.receivable, '0.000', '7.000')).toHaveLength(1)
  })

  // ── Fix round 4 (item 6): the replay of a request with its key ───────────

  it('replays a request with the same Idempotency-Key without a second stock move, a second payment, a second voucher or a second drawer (item 6)', async () => {
    const key = '3f2b1a00-1111-4222-8333-444455556666'
    const evidence=await posEvidence()
    const body = {
      customerId: CUSTOMER_ID,restaurantOrderId:ORDER_ID,expectedUpdatedAt:evidence.expectedUpdatedAt,orderType:evidence.orderType,
      warehouseId: WAREHOUSE_ID,
      posOpeningEntryId: SHIFT_ID,
      cartItems: [{restaurantOrderItemId:evidence.restaurantOrderItemId,total:TOTAL,
        itemId: CART.itemId,
        name: CART.name,
        quantity: CART.quantity,
        unitPrice: CART.unitPrice,
        discount: '0',
      }],
      subtotal: TOTAL,
      discount: '0',
      tax: '0',
      total: TOTAL,
      payments: [{ method: 'cash', amount: TOTAL }],
    }
    const request = () => new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    })

    const first = await createSale(request())
    expect(first.status).toBe(200)
    const before = await snapshot()

    // The very same request with the very same key is answered with the
    // answer of the first one, and it writes nothing.
    const second = await createSale(request())
    expect(second.status).toBe(200)
    expect(second.headers.get('Idempotent-Replay')).toBe('true')

    // The stock, the payment rows, the ledger and the drawer of the shift are
    // the ones of the first request.
    expect(await snapshot()).toEqual(before)
    expect(await paymentRows()).toHaveLength(1)
    const sales = await db
      .select({ id: schema.sales.id })
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, TENANT_ID))
    expect(sales).toHaveLength(1)
  })

  // ── A closed table that has an invoice (R2 HIGH-1) ──────────────────────

  /**
   * A table that stays CLOSED after its invoice was issued and paid in part.
   *
   * The POS wrote the invoice of the table and linked it to the order; the
   * follow-up of the POS (the completion of the order) never ran, so the
   * order is still closed. The accounting paid 3.000 of the invoice of
   * 7.000: the table owes 4.000, and that balance is what the drawer of the
   * table settles.
   */
  async function insertClosedTableWithPartlyPaidInvoice() {
    await insertDrawerOrder({ orderNo: 'RO-CLOSED-1' })
    const invoice = await invoiceTableAtPos([])
    await payPartOfInvoiceWithPaymentEntry(invoice.id, '3.000')
    return invoice
  }

  it('answers the balance of a closed table that has an invoice (GET)', async () => {
    await insertClosedTableWithPartlyPaidInvoice()

    const response = await getRestaurantOrder(
      new NextRequest(`http://localhost/api/restaurant-orders/${ORDER_ID}`),
      { params: Promise.resolve({ id: ORDER_ID }) },
    )
    expect(response.status).toBe(200)

    const body = await response.json()
    expect(body.status).toBe('closed')
    // The invoice owes 4.000, and not the 7.000 of the table.
    expect(body.outstanding).toBe('4.000')
  })

  it('answers the balance of a closed table even when the order does not point at its invoice (GET)', async () => {
    const invoice = await insertClosedTableWithPartlyPaidInvoice()

    // The completion of the order never ran: the link of the order is not
    // written. The invoice of the table is still its invoice.
    await db.update(schema.restaurantOrders)
      .set({ saleId: null })
      .where(eq(schema.restaurantOrders.id, ORDER_ID))

    const response = await getRestaurantOrder(
      new NextRequest(`http://localhost/api/restaurant-orders/${ORDER_ID}`),
      { params: Promise.resolve({ id: ORDER_ID }) },
    )
    expect(response.status).toBe(200)

    const body = await response.json()
    expect(body.outstanding).toBe('4.000')

    // The invoice the settle collects is the same one.
    const [sale] = await db
      .select({ id: schema.sales.id })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.id).toBe(invoice.id)
  })

  it('refuses a settle that collects more than the balance of the invoice of a closed table', async () => {
    const invoice = await insertClosedTableWithPartlyPaidInvoice()

    // The cashier hands the whole total of the table on a card: the invoice
    // owes 4.000, so the collection is refused and nothing is written.
    const response = await completeOrderInDrawer([{ method: 'card', amount: TOTAL }])
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('TENDER_OVER_TENDER')

    // Nothing was written: the invoice still owes its balance and the table
    // is still closed.
    expect(await paymentRows()).toHaveLength(0)
    const [sale] = await db
      .select({ status: schema.sales.status, paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('pending')
    expect(String(sale.paidAmount)).toBe('0.000')
    const [order] = await db
      .select({ status: schema.restaurantOrders.status })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(order.status).toBe('closed')
  })

  it('collects only the balance of the invoice of a closed table', async () => {
    const invoice = await insertClosedTableWithPartlyPaidInvoice()

    const response = await completeOrderInDrawer([{ method: 'card', amount: '4.000' }])
    expect(response.status).toBe(200)

    // The tender is the balance of the invoice, not the total of the table.
    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount)])).toEqual([['card', '4.000']])

    const [sale] = await db
      .select({ status: schema.sales.status, paidAmount: schema.sales.paidAmount })
      .from(schema.sales)
      .where(eq(schema.sales.id, invoice.id))
    expect(sale.status).toBe('completed')
    expect(String(sale.paidAmount)).toBe(TOTAL)

    const [order] = await db
      .select({ status: schema.restaurantOrders.status, saleId: schema.restaurantOrders.saleId })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(order.status).toBe('completed')
    expect(order.saleId).toBe(invoice.id)
  })

  it('refuses a settle that hands money for an invoice that owes nothing', async () => {
    await insertDrawerOrder({ orderNo: 'RO-CLOSED-2' })
    const invoice = await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])

    // The invoice of the table is paid in full: a settle that hands money
    // for it is refused, and the money of the guest is never taken.
    const response = await completeOrderInDrawer([{ method: 'cash', amount: TOTAL }])
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('INVOICE_NOT_OWING')

    // The table is still closed and the invoice carries the money of the POS
    // only.
    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount)])).toEqual([['cash', TOTAL]])
    const [order] = await db
      .select({ status: schema.restaurantOrders.status })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(order.status).toBe('closed')
    expect(invoice.paidAmount).toBe(TOTAL)
  })

  it('completes a closed table whose invoice is paid without taking any money', async () => {
    await insertDrawerOrder({ orderNo: 'RO-CLOSED-3' })
    await invoiceTableAtPos([{ method: 'cash', amount: TOTAL }])

    // The bill of the drawer is zero: the order completes and no money is
    // taken.
    const response = await completeOrderInDrawer([])
    expect(response.status).toBe(200)

    const rows = await paymentRows()
    expect(rows.map((row) => [row.method, String(row.amount)])).toEqual([['cash', TOTAL]])
    const [order] = await db
      .select({ status: schema.restaurantOrders.status })
      .from(schema.restaurantOrders)
      .where(eq(schema.restaurantOrders.id, ORDER_ID))
    expect(order.status).toBe('completed')
  })

  // ── SAL-P06-GIFT AC04: the cost of a settle follows the stock that leaves ─

  /**
   * An untracked sold item whose active recipe consumes a stocked ingredient
   * is still a real stock event: the settle takes the ingredient out of the
   * stock of the order's branch exactly once (the movements of the order are
   * the deduplication record), the sold item itself never enters the stock,
   * and the voucher posts the cost of the sold item as the COGS of the line.
   * An ordinary return of the line puts the ingredient back and reverses the
   * cost exactly once. The control is an untracked item of the same cost with
   * no recipe: no stock event and no cost lines at all, paid or not.
   */
  describe('the recipe stock and cost of a settle (SAL-P06-GIFT AC04)', () => {
    const RECIPE_ITEM_ID = '77777777-7777-4777-8777-777777777781'
    const INGREDIENT_OF_RECIPE_ID = '77777777-7777-4777-8777-777777777782'
    const CONTROL_ITEM_ID = '77777777-7777-4777-8777-777777777783'
    const OTHER_INGREDIENT_ID = '77777777-7777-4777-8777-777777777784'
    const PLATE_RECIPE_ID = '88888888-8888-4888-8888-888888888881'

    /** The untracked recipe item, its stocked ingredient and its recipe. */
    async function seedUntrackedRecipe(unit = 'pcs') {
      await db.insert(schema.items).values([
        {
          id: RECIPE_ITEM_ID, tenantId: TENANT_ID, name: 'Recipe Plate', sku: 'RCP-1',
          sellingPrice: '5.000', costPrice: '2.000', trackStock: false, trackSerialNumbers: false,
        },
        {
          id: INGREDIENT_OF_RECIPE_ID, tenantId: TENANT_ID, name: 'Recipe Ingredient', sku: 'RCI-1', unit,
          sellingPrice: '1.000', costPrice: '0.500', trackStock: true, trackSerialNumbers: false,
        },
      ])
      await db.insert(schema.warehouseStock).values({
        tenantId: TENANT_ID, warehouseId: WAREHOUSE_ID, itemId: INGREDIENT_OF_RECIPE_ID,
        currentStock: '100.000', minStock: '0',
      })
      await db.insert(schema.recipes).values({
        id: PLATE_RECIPE_ID, tenantId: TENANT_ID, itemId: RECIPE_ITEM_ID,
        name: 'Recipe Plate portion', isActive: true,
      })
      await db.insert(schema.recipeIngredients).values({
        tenantId: TENANT_ID, recipeId: PLATE_RECIPE_ID, ingredientItemId: INGREDIENT_OF_RECIPE_ID,
        quantity: '2.0000', unit,
      })
    }

    /** The untracked item of the same cost with no recipe: the control. */
    async function seedUntrackedControl() {
      await db.insert(schema.items).values({
        id: CONTROL_ITEM_ID, tenantId: TENANT_ID, name: 'Untracked Control', sku: 'UNT-1',
        sellingPrice: '6.000', costPrice: '2.000', trackStock: false, trackSerialNumbers: false,
      })
    }

    /** A drawer order of one item line, with the totals of its line. */
    async function insertSingleLineOrder(input: {
      itemId: string; itemName: string; quantity: number; unitPrice: string; total: string; orderNo: string
    }) {
      await db.insert(schema.restaurantOrders).values({
        id: ORDER_ID, tenantId: TENANT_ID, orderNo: input.orderNo, branchId: BRANCH_ID,
        orderType: 'takeaway', status: 'closed', customerId: CUSTOMER_ID,
        subtotal: input.total, taxAmount: '0.000', tipAmount: '0.000', total: input.total,
        createdBy: USER_ID,
      })
      await db.insert(schema.restaurantOrderItems).values({
        tenantId: TENANT_ID, orderId: ORDER_ID, itemId: input.itemId, itemName: input.itemName,
        quantity: input.quantity, unitPrice: input.unitPrice, status: 'served',
      })
    }

    /** Everything the recipe tests wrote, so no row leaks into another test. */
    async function cleanupRecipeFixture() {
      await db.update(schema.sales).set({ restaurantOrderId: null }).where(eq(schema.sales.tenantId, TENANT_ID))
      await db.update(schema.restaurantOrders).set({ saleId: null }).where(eq(schema.restaurantOrders.tenantId, TENANT_ID))
      await db.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, TENANT_ID))
      await db.delete(schema.refunds).where(eq(schema.refunds.tenantId, TENANT_ID))
      await db.delete(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
      await db.delete(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID))
      await db.delete(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      // The customer-display rows the settle wrote for this order: the
      // readiness of the kitchen display and the collections of the customer
      // screen hold the foreign keys cd_ready_order, cd_collection_order,
      // cd_parent and cd_line into the order and its lines.
      await db.delete(schema.restaurantCustomerCollectionItems).where(and(
        eq(schema.restaurantCustomerCollectionItems.tenantId, TENANT_ID),
        eq(schema.restaurantCustomerCollectionItems.orderId, ORDER_ID),
      ))
      await db.delete(schema.restaurantCustomerCollections).where(and(
        eq(schema.restaurantCustomerCollections.tenantId, TENANT_ID),
        eq(schema.restaurantCustomerCollections.orderId, ORDER_ID),
      ))
      await db.delete(schema.restaurantCustomerDisplayReadiness).where(and(
        eq(schema.restaurantCustomerDisplayReadiness.tenantId, TENANT_ID),
        eq(schema.restaurantCustomerDisplayReadiness.orderId, ORDER_ID),
      ))
      await db.delete(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.tenantId, TENANT_ID))
      await db.delete(schema.restaurantOrders).where(eq(schema.restaurantOrders.tenantId, TENANT_ID))
      await db.delete(schema.recipeIngredients).where(eq(schema.recipeIngredients.recipeId, PLATE_RECIPE_ID))
      await db.delete(schema.recipes).where(eq(schema.recipes.id, PLATE_RECIPE_ID))
      await db.delete(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, INGREDIENT_OF_RECIPE_ID))
      await db.delete(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, OTHER_INGREDIENT_ID))
      await db.delete(schema.items).where(eq(schema.items.id, INGREDIENT_OF_RECIPE_ID))
      await db.delete(schema.items).where(eq(schema.items.id, OTHER_INGREDIENT_ID))
      await db.delete(schema.items).where(eq(schema.items.id, RECIPE_ITEM_ID))
      await db.delete(schema.items).where(eq(schema.items.id, CONTROL_ITEM_ID))
    }

    /** The stock of the ingredient of the recipe, or null when it has none. */
    async function ingredientStock() {
      const [row] = await db
        .select({ currentStock: schema.warehouseStock.currentStock })
        .from(schema.warehouseStock)
        .where(eq(schema.warehouseStock.itemId, INGREDIENT_OF_RECIPE_ID))
      return row === undefined ? null : String(row.currentStock)
    }

    /** The movements of one item, oldest first, without the ids. */
    async function movementsOf(itemId: string) {
      return db
        .select({
          type: schema.stockMovements.type,
          quantity: schema.stockMovements.quantity,
          referenceType: schema.stockMovements.referenceType,
          referenceId: schema.stockMovements.referenceId,
        })
        .from(schema.stockMovements)
        .where(and(eq(schema.stockMovements.tenantId, TENANT_ID), eq(schema.stockMovements.itemId, itemId)))
        .orderBy(schema.stockMovements.createdAt)
    }

    /** The COGS and stock legs of one voucher, without the ids. */
    async function costLegsOf(voucherId: string) {
      const legs = await db
        .select({
          accountId: schema.glEntries.accountId,
          debit: schema.glEntries.debit,
          credit: schema.glEntries.credit,
          voucherType: schema.glEntries.voucherType,
          remarks: schema.glEntries.remarks,
        })
        .from(schema.glEntries)
        .where(and(eq(schema.glEntries.tenantId, TENANT_ID), eq(schema.glEntries.voucherId, voucherId)))
      return legs
        .filter((leg) => leg.accountId === ACCOUNTS.cogs || leg.accountId === ACCOUNTS.stock)
        .sort((a, b) => ((a.remarks ?? '') < (b.remarks ?? '') ? -1 : 1))
    }

    it('EX1 saved recipe: two 2.5000 g lines issue once; return refuses a 0.0025 kg share without a partial debit', async () => {
      const otherWarehouse = crypto.randomUUID()
      const gramId = crypto.randomUUID()
      const channel = jest.requireMock<jest.Mocked<typeof import('@/lib/websocket/broadcast')>>('@/lib/websocket/broadcast')
      const broadcastCounts = () => ({
        change: channel.broadcastChange.mock.calls.length,
        account: channel.broadcastAccountChange.mock.calls.length,
        logged: channel.logAndBroadcast.mock.calls.length,
      })
      const ingredient = { tenantId: TENANT_ID, itemId: INGREDIENT_OF_RECIPE_ID }
      const balances = async () => Object.fromEntries((await db.select().from(schema.warehouseStock)
        .where(and(eq(schema.warehouseStock.tenantId, TENANT_ID), eq(schema.warehouseStock.itemId, ingredient.itemId))))
        .map(row => [row.warehouseId, row.currentStock]))
      const state = async () => ({
        balances: await balances(),
        movements: await db.select().from(schema.stockMovements).orderBy(schema.stockMovements.id),
        invoices: await db.select().from(schema.sales).orderBy(schema.sales.id),
        lines: await db.select().from(schema.saleItems).orderBy(schema.saleItems.id),
        payments: await db.select().from(schema.payments).orderBy(schema.payments.id),
        refunds: await db.select().from(schema.refunds).orderBy(schema.refunds.id),
        gl: await db.select().from(schema.glEntries).orderBy(schema.glEntries.id),
      })
      try {
        await seedUntrackedRecipe('kg')
        await db.insert(schema.unitsOfMeasure).values({
          id: gramId, tenantId: TENANT_ID, code: 'g', nameEn: 'Gram', nameAr: 'غرام',
        })
        const conversion = { conversionFactor: '0.001', quantityIncrement: '0.0001' }
        const [gram] = await db.insert(schema.itemUnits).values({
          ...ingredient, ...conversion, unitId: gramId, allowPurchase: true, allowSale: false, allowConsumption: true,
        }).returning()
        await db.update(schema.recipeIngredients).set({
          ...conversion, unit: 'g', quantity: '2.5000', itemUnitId: gram.id,
          baseQuantity: '0.0025', baseUnitCode: 'kg', unitVersion: gram.version,
        }).where(eq(schema.recipeIngredients.recipeId, PLATE_RECIPE_ID))
        await db.insert(schema.warehouses).values({
          id: otherWarehouse, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Second', code: 'SECOND', isDefault: false,
        })
        // Recipe issuance picks the first branch stock row by UUID, not the default warehouse.
        const plate = { itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 1, unitPrice: '5.000' }
        await insertSingleLineOrder({ ...plate, total: '10.000', orderNo: 'RO-EX1-GRAM' })
        await db.insert(schema.restaurantOrderItems).values({ ...plate, tenantId: TENANT_ID, orderId: ORDER_ID, status: 'served' })
        const opening = { [WAREHOUSE_ID]: '100.000' }
        const initial = await state()
        expect(initial.balances).toEqual(opening)
        expect(initial).toMatchObject({ movements: [], invoices: [], gl: [], refunds: [] })

        const beforeSettleEvents = broadcastCounts()
        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '10.000' }])
        expect({ status: settle.status, body: await settle.json() }).toMatchObject({ status: 200 })
        const posted = await state()
        expect(posted.invoices).toMatchObject([{
          tenantId: TENANT_ID, branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID, restaurantOrderId: ORDER_ID, total: '10.000',
        }])
        const saleId = posted.invoices[0].id
        expect(channel.logAndBroadcast.mock.calls.slice(beforeSettleEvents.logged)).toContainEqual([
          TENANT_ID, 'sale', 'created', saleId, { branchIds: [BRANCH_ID] },
        ])
        expect(posted.lines).toMatchObject([1, 2].map(() => ({
          saleId, itemId: RECIPE_ITEM_ID, restaurantOrderItemId: expect.any(String), lineCogs: '2.000',
        })))
        expect(new Set(posted.lines.map(line => line.restaurantOrderItemId)).size).toBe(2)
        const source = { ...ingredient, branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID, quantity: '0.005', saleItemId: null }
        expect(posted.balances).toEqual({ [WAREHOUSE_ID]: '99.995' })
        expect(posted.movements).toMatchObject([{ ...source, type: 'out', referenceType: 'restaurant_order', referenceId: ORDER_ID }])
        const [outbound] = posted.movements
        const evidence = outbound.notes?.match(/\[recipeStockEvidence:v1:([\w-]+)\]/)?.[1]
        expect(evidence).toBeDefined()
        expect(JSON.parse(Buffer.from(evidence!, 'base64url').toString('utf8'))).toMatchObject({
          itemId: ingredient.itemId, warehouseId: WAREHOUSE_ID,
          shares: posted.lines.map(line => [line.restaurantOrderItemId, '1', '400']).sort(),
        })
        expect(await costLegsOf(saleId)).toMatchObject([
          { accountId: ACCOUNTS.cogs, debit: '4.000', credit: '0.000', voucherType: 'sale' },
          { accountId: ACCOUNTS.stock, debit: '0.000', credit: '4.000', voucherType: 'sale' },
        ])

        await db.insert(schema.warehouseStock).values({ ...ingredient, warehouseId: otherWarehouse, currentStock: '7.000' })
        const beforeReturn = { ...posted, balances: { ...posted.balances, [otherWarehouse]: '7.000' } }
        expect(await state()).toEqual(beforeReturn)

        // The refund register and the live recipe now disagree with the recorded issue.
        await db.update(schema.warehouses).set({ isDefault: false }).where(eq(schema.warehouses.id, WAREHOUSE_ID))
        await db.update(schema.warehouses).set({ isDefault: true }).where(eq(schema.warehouses.id, otherWarehouse))
        await db.update(schema.posProfiles).set({ warehouseId: otherWarehouse }).where(eq(schema.posProfiles.id, POS_PROFILE_ID))
        await db.update(schema.posOpeningEntries).set({ status: 'closed' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
        await openSecondShift()
        await db.update(schema.posOpeningEntries).set({ warehouseId: otherWarehouse }).where(eq(schema.posOpeningEntries.id, SHIFT_ID_2))
        await db.update(schema.posOpeningBalances).set({ openingAmount: OPENING_CASH })
          .where(eq(schema.posOpeningBalances.openingEntryId, SHIFT_ID_2))
        await db.update(schema.recipeIngredients).set({ quantity: '9.0000', baseQuantity: '0.009' })
          .where(eq(schema.recipeIngredients.recipeId, PLATE_RECIPE_ID))
        await db.update(schema.items).set({ costPrice: '3.000' }).where(eq(schema.items.id, RECIPE_ITEM_ID))
        const key = crypto.randomUUID()
        const amount = 5
        const refund = () => createSale(new NextRequest('http://localhost/api/sales', {
          method: 'POST', headers: { 'Idempotency-Key': key, 'content-type': 'application/json' },
          body: JSON.stringify({
            customerId: CUSTOMER_ID, warehouseId: otherWarehouse, isReturn: true, returnAgainst: saleId,
            refundMethod: 'cash', refundAmount: amount, subtotal: -amount, discount: 0, tax: 0, total: -amount,
            cartItems: posted.lines.slice(0, 1).map(line => ({
              itemId: RECIPE_ITEM_ID, name: plate.itemName, quantity: -1, unitPrice: 5, discount: 0, originalSaleItemId: line.id,
            })),
          }),
        }))
        const refusalState = async () => ({
          stock: await db.select().from(schema.warehouseStock)
            .where(eq(schema.warehouseStock.tenantId, TENANT_ID)).orderBy(schema.warehouseStock.id),
          accounts: await db.select().from(schema.chartOfAccounts)
            .where(eq(schema.chartOfAccounts.tenantId, TENANT_ID)).orderBy(schema.chartOfAccounts.id),
          customer: await db.select().from(schema.customers)
            .where(and(eq(schema.customers.tenantId, TENANT_ID), eq(schema.customers.id, CUSTOMER_ID))),
          counters: await db.select().from(schema.documentCounters)
            .where(eq(schema.documentCounters.tenantId, TENANT_ID)).orderBy(schema.documentCounters.series),
          attempt: await db.select().from(schema.idempotencyKeys)
            .where(and(eq(schema.idempotencyKeys.tenantId, TENANT_ID), eq(schema.idempotencyKeys.key, key))),
        })
        const beforeRefusal = await refusalState()
        const beforeEvents = broadcastCounts()
        expect(beforeRefusal.attempt).toEqual([])

        for (let attempt = 0; attempt < 2; attempt++) {
          const response = await refund()
          const body = await response.json()
          const after = await state()
          expect({ status: response.status, body }).toMatchObject({
            status: 400, body: { code: 'UOM_QTY_NOT_REPRESENTABLE' },
          })
          expect(after).toEqual(beforeReturn)
          expect(response.headers.get('Idempotent-Replay')).toBeNull()
          expect(await refusalState()).toEqual(beforeRefusal)
          expect(broadcastCounts()).toEqual(beforeEvents)
        }
      } finally {
        await cleanupRecipeFixture()
        await db.delete(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, gramId))
        await db.delete(schema.posOpeningBalances).where(eq(schema.posOpeningBalances.openingEntryId, SHIFT_ID_2))
        await db.delete(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, SHIFT_ID_2))
        await db.update(schema.posOpeningEntries).set({ status: 'open' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
        await db.update(schema.posProfiles).set({ warehouseId: WAREHOUSE_ID }).where(eq(schema.posProfiles.id, POS_PROFILE_ID))
        await db.delete(schema.warehouses).where(eq(schema.warehouses.id, otherWarehouse))
        await db.update(schema.warehouses).set({ isDefault: true }).where(eq(schema.warehouses.id, WAREHOUSE_ID))
      }
    })

    it('takes a sold untracked recipe out of its stocked ingredient and posts its cost, and an ordinary return restores both once', async () => {
      try {
        await seedUntrackedRecipe()
        await insertSingleLineOrder({
          itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 2,
          unitPrice: '5.000', total: '10.000', orderNo: 'RO-AC04-1',
        })

        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '10.000' }])
        expect(settle.status).toBe(200)

        const [sale] = await db
          .select({ id: schema.sales.id, total: schema.sales.total })
          .from(schema.sales)
          .where(eq(schema.sales.restaurantOrderId, ORDER_ID))
        expect(String(sale.total)).toBe('10.000')

        // Two plates consume two portions each: the ingredient leaves the
        // stock once, as one movement of the order. The sold untracked item
        // itself never enters the stock.
        expect(await ingredientStock()).toBe('96.000')
        expect(await movementsOf(INGREDIENT_OF_RECIPE_ID)).toEqual([
          { type: 'out', quantity: '4.000', referenceType: 'restaurant_order', referenceId: ORDER_ID },
        ])
        expect(await movementsOf(RECIPE_ITEM_ID)).toEqual([])

        // The cost of the sold item is the cost of the voucher line: its
        // stock impact is real through the recipe, so the COGS pair posts
        // positive.
        expect(await costLegsOf(sale.id)).toEqual([
          { accountId: ACCOUNTS.cogs, debit: '4.000', credit: '0.000', voucherType: 'sale', remarks: 'Cost of goods sold' },
          { accountId: ACCOUNTS.stock, debit: '0.000', credit: '4.000', voucherType: 'sale', remarks: 'Inventory reduction on sale' },
        ])
        expect((await paymentRows()).map((row) => [row.method, String(row.amount)])).toEqual([['cash', '10.000']])

        // The ordinary return of one plate: permitted, the money goes back,
        // the ingredient is restored once and the cost reverses once.
        const [saleLine] = await db
          .select({ id: schema.saleItems.id })
          .from(schema.saleItems)
          .where(and(eq(schema.saleItems.tenantId, TENANT_ID), eq(schema.saleItems.saleId, sale.id)))
        const returnResponse = await createSale(new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID(), 'content-type': 'application/json' },
          body: JSON.stringify({
            customerId: CUSTOMER_ID,
            warehouseId: WAREHOUSE_ID,
            isReturn: true,
            returnAgainst: sale.id,
            refundMethod: 'cash',
            refundAmount: 5,
            subtotal: -5,
            discount: 0,
            tax: 0,
            total: -5,
            cartItems: [{
              itemId: RECIPE_ITEM_ID, name: 'Recipe Plate', quantity: -1,
              unitPrice: 5, discount: 0, originalSaleItemId: saleLine.id,
            }],
          }),
        }))
        expect(returnResponse.status).toBe(200)

        const [returned] = await db
          .select({ id: schema.sales.id, total: schema.sales.total, isReturn: schema.sales.isReturn })
          .from(schema.sales)
          .where(and(eq(schema.sales.tenantId, TENANT_ID), eq(schema.sales.returnAgainst, sale.id)))
        // The return invoice persists its magnitude positive, tied to the
        // original invoice (the same contract pos-returns asserts).
        expect(returned.isReturn).toBe(true)
        expect(String(returned.total)).toBe('5.000')

        // The ingredient is back at its exact quantity, restored once.
        expect(await ingredientStock()).toBe('98.000')
        expect(await movementsOf(INGREDIENT_OF_RECIPE_ID)).toEqual([
          { type: 'out', quantity: '4.000', referenceType: 'restaurant_order', referenceId: ORDER_ID },
          { type: 'in', quantity: '2.000', referenceType: 'return', referenceId: returned.id },
        ])
        expect(await costLegsOf(returned.id)).toEqual([
          { accountId: ACCOUNTS.cogs, debit: '0.000', credit: '2.000', voucherType: 'refund', remarks: 'COGS reversal on return' },
          { accountId: ACCOUNTS.stock, debit: '2.000', credit: '0.000', voucherType: 'refund', remarks: 'Inventory restored on return' },
        ])
        expect((await db
          .select({ amount: schema.refunds.amount })
          .from(schema.refunds)
          .where(eq(schema.refunds.originalSaleId, sale.id))).map((row) => String(row.amount))).toEqual(['5.000'])
      } finally {
        await cleanupRecipeFixture()
      }
    })

    it('restocks the original movements when the recipe changed between the sale and the return', async () => {
      try {
        await seedUntrackedRecipe()
        // A second stocked ingredient the mutated recipe will name, so a
        // phantom restock is observable in its stock and in its movements.
        await db.insert(schema.items).values({
          id: OTHER_INGREDIENT_ID, tenantId: TENANT_ID, name: 'Other Ingredient', sku: 'OCI-1',
          sellingPrice: '1.000', costPrice: '0.400', trackStock: true, trackSerialNumbers: false,
        })
        await db.insert(schema.warehouseStock).values({
          tenantId: TENANT_ID, warehouseId: WAREHOUSE_ID, itemId: OTHER_INGREDIENT_ID,
          currentStock: '50.000', minStock: '0',
        })
        await insertSingleLineOrder({
          itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 2,
          unitPrice: '5.000', total: '10.000', orderNo: 'RO-AC04-4',
        })

        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '10.000' }])
        expect(settle.status).toBe(200)
        const [sale] = await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(eq(schema.sales.restaurantOrderId, ORDER_ID))
        expect(await ingredientStock()).toBe('96.000')

        // The recipe changes AFTER the sale consumed the original ingredient
        // and BEFORE the return: the new recipe takes another ingredient,
        // five portions per plate.
        await db.delete(schema.recipeIngredients).where(eq(schema.recipeIngredients.recipeId, PLATE_RECIPE_ID))
        await db.insert(schema.recipeIngredients).values({
          tenantId: TENANT_ID, recipeId: PLATE_RECIPE_ID, ingredientItemId: OTHER_INGREDIENT_ID,
          quantity: '5.0000', unit: 'pcs',
        })

        const [saleLine] = await db
          .select({ id: schema.saleItems.id })
          .from(schema.saleItems)
          .where(and(eq(schema.saleItems.tenantId, TENANT_ID), eq(schema.saleItems.saleId, sale.id)))
        const returnResponse = await createSale(new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID(), 'content-type': 'application/json' },
          body: JSON.stringify({
            customerId: CUSTOMER_ID,
            warehouseId: WAREHOUSE_ID,
            isReturn: true,
            returnAgainst: sale.id,
            refundMethod: 'cash',
            refundAmount: 5,
            subtotal: -5,
            discount: 0,
            tax: 0,
            total: -5,
            cartItems: [{
              itemId: RECIPE_ITEM_ID, name: 'Recipe Plate', quantity: -1,
              unitPrice: 5, discount: 0, originalSaleItemId: saleLine.id,
            }],
          }),
        }))
        expect(returnResponse.status).toBe(200)

        const [returned] = await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(and(eq(schema.sales.tenantId, TENANT_ID), eq(schema.sales.returnAgainst, sale.id)))

        // The restock inverts what the ORIGINAL settle actually took out: the
        // original ingredient comes back by its original quantity. The new
        // recipe of the return neither names a new item (no item inflation)
        // nor multiplies a quantity (no quantity inflation): the movements of
        // the order are the record of what left, not the recipe of today.
        expect(await ingredientStock()).toBe('98.000')
        expect(await movementsOf(INGREDIENT_OF_RECIPE_ID)).toEqual([
          { type: 'out', quantity: '4.000', referenceType: 'restaurant_order', referenceId: ORDER_ID },
          { type: 'in', quantity: '2.000', referenceType: 'return', referenceId: returned.id },
        ])
        const [otherStock] = await db
          .select({ currentStock: schema.warehouseStock.currentStock })
          .from(schema.warehouseStock)
          .where(eq(schema.warehouseStock.itemId, OTHER_INGREDIENT_ID))
        expect(String(otherStock.currentStock)).toBe('50.000')
        expect(await movementsOf(OTHER_INGREDIENT_ID)).toEqual([])

        // The cost reversal stays the line's own: the returned plate carries
        // back the cost the original line carried, recipe change or not.
        expect(await costLegsOf(returned.id)).toEqual([
          { accountId: ACCOUNTS.cogs, debit: '0.000', credit: '2.000', voucherType: 'refund', remarks: 'COGS reversal on return' },
          { accountId: ACCOUNTS.stock, debit: '2.000', credit: '0.000', voucherType: 'refund', remarks: 'Inventory restored on return' },
        ])

        // A second partial return of the last plate: the cumulative restore
        // of the original movements is exact — the original four portions
        // come back exactly once across the two returns, and the changed
        // recipe of the day still never appears.
        const secondReturnResponse = await createSale(new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID(), 'content-type': 'application/json' },
          body: JSON.stringify({
            customerId: CUSTOMER_ID,
            warehouseId: WAREHOUSE_ID,
            isReturn: true,
            returnAgainst: sale.id,
            refundMethod: 'cash',
            refundAmount: 5,
            subtotal: -5,
            discount: 0,
            tax: 0,
            total: -5,
            cartItems: [{
              itemId: RECIPE_ITEM_ID, name: 'Recipe Plate', quantity: -1,
              unitPrice: 5, discount: 0, originalSaleItemId: saleLine.id,
            }],
          }),
        }))
        expect(secondReturnResponse.status).toBe(200)

        const returnsOfSale = await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(and(eq(schema.sales.tenantId, TENANT_ID), eq(schema.sales.returnAgainst, sale.id)))
        const secondReturned = returnsOfSale.find((row) => row.id !== returned.id)
        expect(secondReturned).toBeDefined()

        // The original four portions are fully back after the two partial
        // returns: no third movement, no doubled restore.
        expect(await ingredientStock()).toBe('100.000')
        expect(await movementsOf(INGREDIENT_OF_RECIPE_ID)).toEqual([
          { type: 'out', quantity: '4.000', referenceType: 'restaurant_order', referenceId: ORDER_ID },
          { type: 'in', quantity: '2.000', referenceType: 'return', referenceId: returned.id },
          { type: 'in', quantity: '2.000', referenceType: 'return', referenceId: secondReturned!.id },
        ])

        // The changed recipe never materialised, cumulatively either.
        const [otherStockAfter] = await db
          .select({ currentStock: schema.warehouseStock.currentStock })
          .from(schema.warehouseStock)
          .where(eq(schema.warehouseStock.itemId, OTHER_INGREDIENT_ID))
        expect(String(otherStockAfter.currentStock)).toBe('50.000')
        expect(await movementsOf(OTHER_INGREDIENT_ID)).toEqual([])
      } finally {
        await cleanupRecipeFixture()
      }
    })

    it('keeps the ingredient deduction and the cost of a free recipe bill', async () => {
      try {
        await seedUntrackedRecipe()
        await insertSingleLineOrder({
          itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 2,
          unitPrice: '0.000', total: '0.000', orderNo: 'RO-AC04-2',
        })

        const settle = await completeOrderInDrawer([])
        expect(settle.status).toBe(200)

        const [sale] = await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(eq(schema.sales.restaurantOrderId, ORDER_ID))

        // The bill costs nothing and takes no money: the ingredient still
        // leaves the stock and the cost still posts, because the stock event
        // is real.
        expect(await ingredientStock()).toBe('96.000')
        expect(await movementsOf(INGREDIENT_OF_RECIPE_ID)).toEqual([
          { type: 'out', quantity: '4.000', referenceType: 'restaurant_order', referenceId: ORDER_ID },
        ])
        expect(await costLegsOf(sale.id)).toEqual([
          { accountId: ACCOUNTS.cogs, debit: '4.000', credit: '0.000', voucherType: 'sale', remarks: 'Cost of goods sold' },
          { accountId: ACCOUNTS.stock, debit: '0.000', credit: '4.000', voucherType: 'sale', remarks: 'Inventory reduction on sale' },
        ])
        expect(await paymentRows()).toEqual([])
      } finally {
        await cleanupRecipeFixture()
      }
    })

    it('leaves an untracked non-recipe item of the same cost with no stock event and no cost lines even when paid', async () => {
      try {
        await seedUntrackedControl()
        await insertSingleLineOrder({
          itemId: CONTROL_ITEM_ID, itemName: 'Untracked Control', quantity: 1,
          unitPrice: '6.000', total: '6.000', orderNo: 'RO-AC04-3',
        })

        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '6.000' }])
        expect(settle.status).toBe(200)

        // No recipe and no stock tracking: no movement for anyone, and the
        // paid voucher carries no cost leg at all.
        const movements = await db
          .select({ id: schema.stockMovements.id })
          .from(schema.stockMovements)
          .where(eq(schema.stockMovements.tenantId, TENANT_ID))
        expect(movements).toEqual([])
        const costLegs = await db
          .select({ id: schema.glEntries.id })
          .from(schema.glEntries)
          .where(and(
            eq(schema.glEntries.tenantId, TENANT_ID),
            eq(schema.glEntries.accountId, ACCOUNTS.cogs),
          ))
        expect(costLegs).toEqual([])
        const stockLegs = await db
          .select({ id: schema.glEntries.id })
          .from(schema.glEntries)
          .where(and(
            eq(schema.glEntries.tenantId, TENANT_ID),
            eq(schema.glEntries.accountId, ACCOUNTS.stock),
          ))
        expect(stockLegs).toEqual([])
        expect((await paymentRows()).map((row) => [row.method, String(row.amount)])).toEqual([['cash', '6.000']])
      } finally {
        await cleanupRecipeFixture()
      }
    })

    it('refuses a settle whose recipe needs more than is on hand with 400 INSUFFICIENT_STOCK and writes nothing', async () => {
      try {
        await seedUntrackedRecipe()
        // One portion on hand: two plates require four. FR-077 / Q2 (specs
        // 025-stock-ledger:51,303-312,1347-1363): a decrement exceeding the
        // available stock is refused — never silently clamped — because
        // deductOrderRecipes holds no verified allow-negative authority (W08).
        await db.update(schema.warehouseStock)
          .set({ currentStock: '1.000' })
          .where(eq(schema.warehouseStock.itemId, INGREDIENT_OF_RECIPE_ID))
        await insertSingleLineOrder({
          itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 2,
          unitPrice: '5.000', total: '10.000', orderNo: 'RO-AC04-5',
        })

        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '10.000' }])
        expect(settle.status).toBe(400)
        expect(await settle.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })

        // Nothing was taken, nothing was booked: the row keeps its portion,
        // no movement exists for anyone.
        expect(await ingredientStock()).toBe('1.000')
        expect(await movementsOf(INGREDIENT_OF_RECIPE_ID)).toEqual([])
        expect(await movementsOf(RECIPE_ITEM_ID)).toEqual([])

        // No invoice, no payment, no ledger: the refusal wrote nothing.
        const salesRows = await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(eq(schema.sales.tenantId, TENANT_ID))
        expect(salesRows).toEqual([])
        expect(await paymentRows()).toEqual([])
        const glRows = await db
          .select({ id: schema.glEntries.id })
          .from(schema.glEntries)
          .where(eq(schema.glEntries.tenantId, TENANT_ID))
        expect(glRows).toEqual([])

        // The order stays open, exactly as it was before the refused settle.
        const [order] = await db
          .select({ status: schema.restaurantOrders.status })
          .from(schema.restaurantOrders)
          .where(eq(schema.restaurantOrders.id, ORDER_ID))
        expect(order.status).toBe('closed')
      } finally {
        await cleanupRecipeFixture()
      }
    })

    it('refuses a settle whose recipe exceeds only the reserved-adjusted availability and rolls back untouched', async () => {
      try {
        await seedUntrackedRecipe()
        // Four portions on hand, one reserved for unrelated operations:
        // three are available and the two plates require four (FR-077 AC4 —
        // the reservation counts against the availability).
        await db.update(schema.warehouseStock)
          .set({ currentStock: '4.000', reservedStock: '1.000' })
          .where(eq(schema.warehouseStock.itemId, INGREDIENT_OF_RECIPE_ID))
        await insertSingleLineOrder({
          itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 2,
          unitPrice: '5.000', total: '10.000', orderNo: 'RO-AC04-6',
        })

        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '10.000' }])
        expect(settle.status).toBe(400)
        expect(await settle.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })

        // The rollback leaves the physical stock and the unrelated
        // reservation exactly as they were, with no movement and no booking.
        const [stockRow] = await db
          .select({ currentStock: schema.warehouseStock.currentStock, reservedStock: schema.warehouseStock.reservedStock })
          .from(schema.warehouseStock)
          .where(eq(schema.warehouseStock.itemId, INGREDIENT_OF_RECIPE_ID))
        expect(String(stockRow.currentStock)).toBe('4.000')
        expect(String(stockRow.reservedStock)).toBe('1.000')
        const movements = await db
          .select({ id: schema.stockMovements.id })
          .from(schema.stockMovements)
          .where(eq(schema.stockMovements.tenantId, TENANT_ID))
        expect(movements).toEqual([])
        const salesRows = await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(eq(schema.sales.tenantId, TENANT_ID))
        expect(salesRows).toEqual([])
        expect(await paymentRows()).toEqual([])
        const glRows = await db
          .select({ id: schema.glEntries.id })
          .from(schema.glEntries)
          .where(eq(schema.glEntries.tenantId, TENANT_ID))
        expect(glRows).toEqual([])
        const [order] = await db
          .select({ status: schema.restaurantOrders.status })
          .from(schema.restaurantOrders)
          .where(eq(schema.restaurantOrders.id, ORDER_ID))
        expect(order.status).toBe('closed')
      } finally {
        await cleanupRecipeFixture()
      }
    })

    it('LIVE-RESTOCK rolls back a posted recipe refund before commit and dispatches only the committed retry', async () => {
      type Broadcast = typeof import('@/lib/websocket/broadcast')
      type Message = import('@/lib/websocket/broadcast').BroadcastMessage
      const actual = jest.requireActual<Broadcast>('@/lib/websocket/broadcast')
      const channel = jest.requireMock<jest.Mocked<Broadcast>>('@/lib/websocket/broadcast')
      const previous = globalThis.__broadcastProcessor
      const delivered: Array<{ committed: boolean; message: Message }> = []
      const w2 = crypto.randomUUID()
      const key = crypto.randomUUID()
      const location = { tenantId: TENANT_ID, branchId: BRANCH_ID }
      const ingredient = { ...location, warehouseId: WAREHOUSE_ID, itemId: INGREDIENT_OF_RECIPE_ID, quantity: '4.000' }
      const state = async () => ({
        stock: await db.select().from(schema.warehouseStock).orderBy(schema.warehouseStock.id),
        moves: await db.select().from(schema.stockMovements).orderBy(schema.stockMovements.id),
        docs: await db.select().from(schema.sales).orderBy(schema.sales.id),
        lines: await db.select().from(schema.saleItems).orderBy(schema.saleItems.id),
        payments: await db.select().from(schema.payments).orderBy(schema.payments.id),
        refunds: await db.select().from(schema.refunds).orderBy(schema.refunds.id),
        gl: await db.select().from(schema.glEntries).orderBy(schema.glEntries.id),
        accounts: await db.select({ id: schema.chartOfAccounts.id, currency: schema.chartOfAccounts.currency,
          balance: schema.chartOfAccounts.balance }).from(schema.chartOfAccounts).orderBy(schema.chartOfAccounts.id),
        party: await db.select({ id: schema.customers.id, balance: schema.customers.balance }).from(schema.customers)
          .where(eq(schema.customers.id, CUSTOMER_ID)),
        activity: await db.select().from(schema.activityLogs).orderBy(schema.activityLogs.id),
        attempt: await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, key)),
      })
      type State = Awaited<ReturnType<typeof state>>
      const legs = (s: State, id: string, type: string) => s.gl
        .filter(row => row.tenantId === TENANT_ID && row.voucherId === id && row.voucherType === type)
        .map(row => [row.accountId, row.debit, row.credit]).sort()
      const pending: State[] = []
      let committed = false
      let rolledBack = false
      let restoreQuery: (() => void) | undefined
      try {
        await seedUntrackedRecipe()
        await insertSingleLineOrder({ itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 2,
          unitPrice: '5.000', total: '10.000', orderNo: 'RO-LIVE-RESTOCK' })
        const opening = await state()
        expect(opening).toMatchObject({ docs: [], moves: [], gl: [], refunds: [], payments: [], attempt: [] })
        expect(await ingredientStock()).toBe('100.000')
        const settled = await completeOrderInDrawer([{ method: 'cash', amount: '10.000' }])
        expect(settled.status).toBe(200)
        expect(await ingredientStock()).toBe('96.000')

        // The issuing query chooses the first eligible stock UUID, independent of the register.
        await db.insert(schema.warehouses).values({ ...location, id: w2, name: 'Second', code: 'SECOND', isDefault: false })
        await db.insert(schema.warehouseStock).values({ tenantId: TENANT_ID, warehouseId: w2,
          itemId: INGREDIENT_OF_RECIPE_ID, currentStock: '7.000' })
        await db.update(schema.warehouses).set({ isDefault: false }).where(eq(schema.warehouses.id, WAREHOUSE_ID))
        await db.update(schema.warehouses).set({ isDefault: true }).where(eq(schema.warehouses.id, w2))
        await db.update(schema.posProfiles).set({ warehouseId: w2 }).where(eq(schema.posProfiles.id, POS_PROFILE_ID))
        await db.update(schema.posOpeningEntries).set({ status: 'closed' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
        await openSecondShift()
        await db.update(schema.posOpeningEntries).set({ warehouseId: w2 }).where(eq(schema.posOpeningEntries.id, SHIFT_ID_2))
        await db.update(schema.posOpeningBalances).set({ openingAmount: OPENING_CASH })
          .where(eq(schema.posOpeningBalances.openingEntryId, SHIFT_ID_2))
        const before = await state()
        expect(before.docs).toMatchObject([{ ...location, warehouseId: WAREHOUSE_ID, restaurantOrderId: ORDER_ID, total: '10.000' }])
        const saleId = before.docs[0].id
        expect(before.lines).toMatchObject([{ saleId, itemId: RECIPE_ITEM_ID, lineCogs: '4.000' }])
        expect(before.moves).toMatchObject([{ ...ingredient, type: 'out', referenceType: 'restaurant_order', referenceId: ORDER_ID }])
        const [out] = before.moves
        const source = before.stock.find(row => row.itemId === ingredient.itemId && row.warehouseId === WAREHOUSE_ID)!
        expect(source).toMatchObject({ tenantId: TENANT_ID, currentStock: '96.000' })
        expect(before.stock.filter(row => row.warehouseId === w2)).toMatchObject([{ itemId: ingredient.itemId, currentStock: '7.000' }])
        expect(before.gl).toHaveLength(6)
        expect(legs(before, saleId, 'sale')).toEqual([
          [ACCOUNTS.receivable, '10.000', '0.000'], [ACCOUNTS.receivable, '0.000', '10.000'],
          [ACCOUNTS.cash, '10.000', '0.000'], [ACCOUNTS.income, '0.000', '10.000'],
          [ACCOUNTS.cogs, '4.000', '0.000'], [ACCOUNTS.stock, '0.000', '4.000'],
        ].sort())
        const refund = () => createSale(new NextRequest('http://localhost/api/sales', {
          method: 'POST', headers: { 'Idempotency-Key': key, 'content-type': 'application/json' },
          body: JSON.stringify({ customerId: CUSTOMER_ID, warehouseId: w2, isReturn: true, returnAgainst: saleId,
            refundMethod: 'cash', refundAmount: 10, subtotal: -10, discount: 0, tax: 0, total: -10,
            cartItems: [{ itemId: RECIPE_ITEM_ID, name: 'Recipe Plate', quantity: -2, unitPrice: 5,
              discount: 0, originalSaleItemId: before.lines[0].id }],
          }),
        }))
        const restored = (s: State, id: string) => {
          expect(s.docs.filter(row => row.isReturn)).toMatchObject([{ ...location, id, returnAgainst: saleId,
            warehouseId: w2, posOpeningEntryId: SHIFT_ID_2, total: '10.000' }])
          expect(s.lines.filter(row => row.saleId === id)).toMatchObject([{ originalSaleItemId: before.lines[0].id, returnedCogs: '4.000' }])
          expect(s.stock.filter(row => row.id !== source.id)).toEqual(before.stock.filter(row => row.id !== source.id))
          expect(s.stock.filter(row => row.id === source.id)).toMatchObject([{ warehouseId: WAREHOUSE_ID,
            itemId: ingredient.itemId, currentStock: '100.000', reservedStock: source.reservedStock }])
          expect(s.moves.filter(row => row.type !== 'in')).toEqual([out])
          expect(s.moves.filter(row => row.type === 'in')).toMatchObject([{ ...ingredient, type: 'in', referenceType: 'return',
            referenceId: id, notes: expect.stringContaining(`[recipeSourceMovement:${out.id}]`) }])
          expect(s.refunds).toMatchObject([{ ...location, saleId: id, originalSaleId: saleId, method: 'cash', amount: '10.000' }])
          expect(s.payments.filter(row => row.saleId === id)).toMatchObject([{ ...location, method: 'cash',
            posOpeningEntryId: SHIFT_ID_2, amount: '-10.000' }])
          expect(s.gl.filter(row => row.voucherId !== id)).toEqual(before.gl)
          expect(s.gl).toHaveLength(before.gl.length + 4)
          expect(legs(s, id, 'refund')).toEqual([
            [ACCOUNTS.cash, '0.000', '10.000'], [ACCOUNTS.income, '10.000', '0.000'],
            [ACCOUNTS.cogs, '0.000', '4.000'], [ACCOUNTS.stock, '4.000', '0.000'],
          ].sort())
          expect(s.accounts).toEqual(opening.accounts)
          expect(s.party).toEqual(opening.party)
          expect(s.attempt).toMatchObject([{ ...location, status: 'done', resourceId: id, responseStatus: 200 }])
        }

        // Only the asynchronous activity sink needs a second session. Transactional audit writes stay real.
        jest.doMock('@/lib/utils/activity-log', () => ({
          ...jest.requireActual('@/lib/utils/activity-log'), logActivity: jest.fn(async () => undefined),
        }))
        globalThis.__broadcastProcessor = message => { delivered.push({ committed, message }) }
        channel.broadcastChange.mockClear().mockImplementation(actual.broadcastChange)
        channel.logAndBroadcast.mockClear().mockImplementation(actual.logAndBroadcast)
        const query = pglite.query.bind(pglite)
        const probe = jest.spyOn(pglite, 'query').mockImplementation(async (sql, params, options) => {
          const finalCommit = /^\s*commit\b/i.test(sql) && channel.broadcastChange.mock.calls.some(([, entity]) => entity === 'sale')
          if (finalCommit && !pending.length) {
            // All pool clients share this PGlite session, so these reads see the uncommitted voucher.
            pending.push(await state())
            throw new Error('Injected failure before recipe refund commit')
          }
          const result = await query(sql, params, options)
          if (finalCommit) committed = true
          if (/^\s*rollback\s*;?\s*$/i.test(sql) && pending.length) rolledBack = true
          return result
        })
        restoreQuery = () => probe.mockRestore()
        const failed = await refund()
        expect({ status: failed.status, body: await failed.json() }).toMatchObject({ status: 500, body: { error: 'Failed to create sale' } })
        expect(pending).toHaveLength(1)
        const abortedId = pending[0].refunds[0].saleId
        restored(pending[0], abortedId)
        expect(channel.logAndBroadcast.mock.calls.some(([, entity]) => entity === 'warehouse-stock')).toBe(true)
        expect(rolledBack).toBe(true)
        expect(committed).toBe(false)
        expect(delivered).toEqual([])
        expect(await state()).toEqual(before)

        channel.broadcastChange.mockClear()
        channel.logAndBroadcast.mockClear()
        const response = await refund()
        const body = await response.json()
        expect({ status: response.status, replay: response.headers.get('Idempotent-Replay'), body })
          .toMatchObject({ status: 200, replay: null, body: { id: expect.any(String) } })
        expect(body.id).not.toBe(abortedId)
        const after = await state()
        restored(after, body.id)
        expect(committed).toBe(true)
        expect(delivered.every(event => event.committed && event.message.tenantId === TENANT_ID)).toBe(true)
        const events = delivered.map(event => event.message)
        expect(events.filter(event => event.entityType === 'sale')).toMatchObject([{ action: 'created', id: body.id, branchIds: [BRANCH_ID] }])
        expect(events.filter(event => event.entityType === 'gl-entry')).toMatchObject([{ action: 'created', id: body.id }])
        const warehouses = events.filter(event => event.entityType === 'warehouse-stock')
        console.info('LIVE-RESTOCK', JSON.stringify({ source: out.warehouseId, register: w2, outbound: out.id, abortedId,
          returnId: body.id, inbound: after.moves.find(row => row.type === 'in')?.id, warehouses }))
        // Observe the dispatch identity separately from the physical location; neither implies subscriber behaviour.
        const requested = channel.logAndBroadcast.mock.calls.filter(([, entity]) => entity === 'warehouse-stock')
          .map(([, , , id]) => id)
        expect(requested.length).toBeGreaterThan(0)
        expect(warehouses.map(event => event.id)).toEqual(requested)
        expect(warehouses).toMatchObject(requested.map(id => ({ id, action: 'updated', branchIds: [BRANCH_ID] })))
      } finally {
        restoreQuery?.()
        globalThis.__broadcastProcessor = previous
        channel.broadcastChange.mockReset()
        channel.logAndBroadcast.mockReset()
        jest.dontMock('@/lib/utils/activity-log')
        await cleanupRecipeFixture()
        await db.delete(schema.posOpeningBalances).where(eq(schema.posOpeningBalances.openingEntryId, SHIFT_ID_2))
        await db.delete(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, SHIFT_ID_2))
        await db.update(schema.posOpeningEntries).set({ status: 'open' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
        await db.update(schema.posProfiles).set({ warehouseId: WAREHOUSE_ID }).where(eq(schema.posProfiles.id, POS_PROFILE_ID))
        await db.delete(schema.warehouses).where(eq(schema.warehouses.id, w2))
        await db.update(schema.warehouses).set({ isDefault: true }).where(eq(schema.warehouses.id, WAREHOUSE_ID))
      }
    })

    it('LIVE-STOCKJOIN returns the recipe share to W1 and ordinary goods to W2 on one historical-cost refund', async () => {
      const w2 = crypto.randomUUID()
      const key = crypto.randomUUID()
      const location = { tenantId: TENANT_ID, branchId: BRANCH_ID }
      const component = INGREDIENT_OF_RECIPE_ID
      const state = async () => ({
        stock: await db.select().from(schema.warehouseStock).orderBy(schema.warehouseStock.id),
        moves: await db.select().from(schema.stockMovements).orderBy(schema.stockMovements.id),
        docs: await db.select().from(schema.sales).orderBy(schema.sales.id),
        lines: await db.select().from(schema.saleItems).orderBy(schema.saleItems.id),
        payments: await db.select().from(schema.payments).orderBy(schema.payments.id),
        refunds: await db.select().from(schema.refunds).orderBy(schema.refunds.id),
        gl: await db.select().from(schema.glEntries).orderBy(schema.glEntries.id),
        accounts: await db.select({ id: schema.chartOfAccounts.id, currency: schema.chartOfAccounts.currency,
          balance: schema.chartOfAccounts.balance }).from(schema.chartOfAccounts).orderBy(schema.chartOfAccounts.id),
        customer: await db.select({ balance: schema.customers.balance }).from(schema.customers).where(eq(schema.customers.id, CUSTOMER_ID)),
        attempt: await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, key)),
      })
      type State = Awaited<ReturnType<typeof state>>
      const stock = (s: State) => s.stock.map(row => [row.tenantId, row.itemId, row.warehouseId, row.currentStock]).sort()
      const legs = (s: State, id: string, type: string) => s.gl
        .filter(row => row.tenantId === TENANT_ID && row.voucherId === id && row.voucherType === type)
        .map(row => [row.accountId, row.debit, row.credit]).sort()
      const evidence = (notes: string | null, pattern: RegExp) => {
        const payload = notes?.match(pattern)?.[1]
        expect(payload).toBeDefined()
        return JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8'))
      }
      try {
        await seedUntrackedRecipe()
        await db.update(schema.items).set({ costPrice: '1.250' }).where(eq(schema.items.id, ITEM_ID))
        await insertSingleLineOrder({ itemId: RECIPE_ITEM_ID, itemName: 'Recipe Plate', quantity: 3,
          unitPrice: '5.000', total: '29.000', orderNo: 'RO-LIVE-STOCKJOIN' })
        await db.insert(schema.restaurantOrderItems).values({ tenantId: TENANT_ID, orderId: ORDER_ID,
          itemId: ITEM_ID, itemName: CART.name, quantity: 4, unitPrice: CART.unitPrice, status: 'served' })
        const opening = await state()
        expect(opening).toMatchObject({ moves: [], docs: [], lines: [], payments: [], refunds: [], gl: [], attempt: [] })
        expect(stock(opening)).toEqual([
          [TENANT_ID, component, WAREHOUSE_ID, '100.000'], [TENANT_ID, ITEM_ID, WAREHOUSE_ID, '100.000'],
        ].sort())
        const settle = await completeOrderInDrawer([{ method: 'cash', amount: '29.000' }])
        expect({ status: settle.status, body: await settle.json() }).toMatchObject({ status: 200 })
        const sold = await state()
        expect(sold.docs).toMatchObject([{ ...location, warehouseId: WAREHOUSE_ID, restaurantOrderId: ORDER_ID, total: '29.000' }])
        const saleId = sold.docs[0].id
        expect(sold.lines).toHaveLength(2)
        const plate = sold.lines.find(row => row.itemId === RECIPE_ITEM_ID)!
        const goods = sold.lines.find(row => row.itemId === ITEM_ID)!
        expect(plate).toMatchObject({ saleId, restaurantOrderItemId: expect.any(String), quantity: '3.000', lineCogs: '6.000' })
        expect(goods).toMatchObject({ saleId, restaurantOrderItemId: expect.any(String), quantity: '4.000', lineCogs: '5.000' })
        expect(goods.restaurantOrderItemId).not.toBe(plate.restaurantOrderItemId)
        expect(stock(sold)).toEqual([
          [TENANT_ID, component, WAREHOUSE_ID, '94.000'], [TENANT_ID, ITEM_ID, WAREHOUSE_ID, '96.000'],
        ].sort())
        expect(sold.moves).toHaveLength(2)
        const issue = sold.moves.find(row => row.itemId === component)!
        expect(issue).toMatchObject({ ...location, type: 'out', warehouseId: WAREHOUSE_ID,
          referenceType: 'restaurant_order', referenceId: ORDER_ID, quantity: '6.000' })
        expect(evidence(issue.notes, /\[recipeStockEvidence:v1:([\w-]+)\]/)).toMatchObject({
          itemId: component, warehouseId: WAREHOUSE_ID, shares: [[plate.restaurantOrderItemId, '6', '1']],
        })
        expect(sold.moves.find(row => row.itemId === ITEM_ID)).toMatchObject({ ...location, type: 'out',
          warehouseId: WAREHOUSE_ID, referenceType: 'sale', referenceId: saleId, quantity: '4.000' })
        expect(sold.payments).toMatchObject([{ ...location, saleId, posOpeningEntryId: SHIFT_ID, method: 'cash', amount: '29.000' }])
        expect(sold.gl).toHaveLength(6)
        expect(legs(sold, saleId, 'sale')).toEqual([
          [ACCOUNTS.receivable, '29.000', '0.000'], [ACCOUNTS.receivable, '0.000', '29.000'],
          [ACCOUNTS.cash, '29.000', '0.000'], [ACCOUNTS.income, '0.000', '29.000'],
          [ACCOUNTS.cogs, '11.000', '0.000'], [ACCOUNTS.stock, '0.000', '11.000'],
        ].sort())

        // The issuing query orders eligible ingredient stock by UUID, not by the default warehouse.
        await db.insert(schema.warehouses).values({ ...location, id: w2, name: 'Second', code: 'SECOND', isDefault: false })
        await db.insert(schema.warehouseStock).values([
          { tenantId: TENANT_ID, warehouseId: w2, itemId: component, currentStock: '7.000' },
          { tenantId: TENANT_ID, warehouseId: w2, itemId: ITEM_ID, currentStock: '13.000' },
        ])
        await db.update(schema.warehouses).set({ isDefault: false }).where(eq(schema.warehouses.id, WAREHOUSE_ID))
        await db.update(schema.warehouses).set({ isDefault: true }).where(eq(schema.warehouses.id, w2))
        await db.update(schema.posProfiles).set({ warehouseId: w2 }).where(eq(schema.posProfiles.id, POS_PROFILE_ID))
        await db.update(schema.posOpeningEntries).set({ status: 'closed' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
        await openSecondShift()
        await db.update(schema.posOpeningEntries).set({ warehouseId: w2 }).where(eq(schema.posOpeningEntries.id, SHIFT_ID_2))
        await db.update(schema.posOpeningBalances).set({ openingAmount: '20.000' })
          .where(eq(schema.posOpeningBalances.openingEntryId, SHIFT_ID_2))
        await db.update(schema.items).set({ costPrice: '9.875' }).where(eq(schema.items.id, ITEM_ID))
        await db.update(schema.items).set({ costPrice: '3.000' }).where(eq(schema.items.id, RECIPE_ITEM_ID))
        const before = await state()
        expect(stock(before)).toEqual([...stock(sold), [TENANT_ID, component, w2, '7.000'], [TENANT_ID, ITEM_ID, w2, '13.000']].sort())
        expect({ ...before, stock: before.stock.filter(row => row.warehouseId !== w2) }).toEqual(sold)
        const send = () => createSale(new NextRequest('http://localhost/api/sales', {
          method: 'POST', headers: { 'Idempotency-Key': key, 'content-type': 'application/json' },
          body: JSON.stringify({ customerId: CUSTOMER_ID, warehouseId: w2, isReturn: true, returnAgainst: saleId,
            refundMethod: 'cash', refundAmount: 17, subtotal: -17, discount: 0, tax: 0, total: -17,
            cartItems: [
              { itemId: ITEM_ID, name: CART.name, quantity: -2, unitPrice: 3.5, discount: 0, originalSaleItemId: goods.id },
              { itemId: RECIPE_ITEM_ID, name: 'Recipe Plate', quantity: -2, unitPrice: 5, discount: 0, originalSaleItemId: plate.id },
            ],
          }),
        }))
        const response = await send()
        const body = await response.json()
        expect({ status: response.status, replay: response.headers.get('Idempotent-Replay'), body })
          .toMatchObject({ status: 200, replay: null, body: { id: expect.any(String) } })
        const id: string = body.id
        const after = await state()
        expect(after.docs).toHaveLength(2)
        expect(after.docs.filter(row => row.isReturn)).toMatchObject([{ ...location, id, returnAgainst: saleId,
          warehouseId: w2, posOpeningEntryId: SHIFT_ID_2, total: '17.000' }])
        expect(after.lines.filter(row => row.saleId === saleId)).toEqual(sold.lines)
        expect(after.lines).toHaveLength(4)
        expect(after.lines.filter(row => row.saleId === id).map(row =>
          [row.itemId, row.originalSaleItemId, row.quantity, row.returnedCogs]).sort()).toEqual([
          [ITEM_ID, goods.id, '-2.000', '2.500'], [RECIPE_ITEM_ID, plate.id, '-2.000', '4.000'],
        ].sort())
        expect(stock(after)).toEqual([
          [TENANT_ID, component, WAREHOUSE_ID, '98.000'], [TENANT_ID, ITEM_ID, WAREHOUSE_ID, '96.000'],
          [TENANT_ID, component, w2, '7.000'], [TENANT_ID, ITEM_ID, w2, '15.000'],
        ].sort())
        const untouched = (s: State) => s.stock.filter(row => row.itemId === component
          ? row.warehouseId === w2 : row.warehouseId === WAREHOUSE_ID)
        expect(untouched(after)).toEqual(untouched(before))
        expect(after.moves.filter(row => row.type !== 'in')).toEqual(sold.moves)
        const received = after.moves.filter(row => row.type === 'in')
        expect(received).toHaveLength(2)
        const ref = { ...location, referenceType: 'return', referenceId: id }
        expect(received.find(row => row.itemId === ITEM_ID)).toMatchObject({ ...ref, warehouseId: w2, quantity: '2.000' })
        const restored = received.find(row => row.itemId === component)!
        expect(restored).toMatchObject({ ...ref, warehouseId: WAREHOUSE_ID, quantity: '4.000',
          notes: expect.stringContaining(`[recipeSourceMovement:${issue.id}]`) })
        expect(evidence(restored.notes, /\[recipeRestoreEvidence:v1:([\w-]+)\]/)).toMatchObject({
          sourceMovementId: issue.id, itemId: component, warehouseId: WAREHOUSE_ID, lines: [[plate.id, '4', '1']],
        })
        expect(after.refunds).toMatchObject([{ ...location, saleId: id, originalSaleId: saleId, method: 'cash', amount: '17.000' }])
        expect(after.payments.filter(row => row.saleId !== id)).toEqual(sold.payments)
        expect(after.payments.filter(row => row.saleId === id)).toMatchObject([{ ...location, posOpeningEntryId: SHIFT_ID_2,
          method: 'cash', amount: '-17.000' }])
        expect(after.gl.filter(row => row.voucherId !== id)).toEqual(sold.gl)
        expect(after.gl).toHaveLength(10)
        expect(legs(after, id, 'refund')).toEqual([
          [ACCOUNTS.cash, '0.000', '17.000'], [ACCOUNTS.income, '17.000', '0.000'],
          [ACCOUNTS.cogs, '0.000', '6.500'], [ACCOUNTS.stock, '6.500', '0.000'],
        ].sort())
        const net = new Map([[ACCOUNTS.cash, '12.000'], [ACCOUNTS.income, '-12.000'],
          [ACCOUNTS.cogs, '4.500'], [ACCOUNTS.stock, '-4.500']])
        expect(after.accounts).toEqual(opening.accounts.map(row => ({ ...row, balance: net.get(row.id) ?? row.balance })))
        expect(after.customer).toEqual(opening.customer)
        expect(after.attempt).toMatchObject([{ ...location, status: 'done', resourceId: id, responseStatus: 200 }])
        const replay = await send()
        expect({ status: replay.status, replay: replay.headers.get('Idempotent-Replay'), body: await replay.json() })
          .toMatchObject({ status: 200, replay: 'true', body: { id } })
        expect(await state()).toEqual(after)
        console.info('LIVE-STOCKJOIN', JSON.stringify({ saleId, returnId: id, w1: WAREHOUSE_ID, w2, stock: stock(after),
          moves: after.moves.map(row => [row.id, row.itemId, row.warehouseId, row.referenceId, row.type, row.quantity]),
          lines: after.lines.map(row => [row.id, row.originalSaleItemId, row.lineCogs, row.returnedCogs]),
          refund: after.refunds[0].id, voucher: legs(after, id, 'refund'), replay: replay.headers.get('Idempotent-Replay') }))
      } finally {
        await cleanupRecipeFixture()
        await db.delete(schema.warehouseStock).where(and(eq(schema.warehouseStock.tenantId, TENANT_ID), eq(schema.warehouseStock.warehouseId, w2)))
        await db.delete(schema.posOpeningBalances).where(eq(schema.posOpeningBalances.openingEntryId, SHIFT_ID_2))
        await db.delete(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, SHIFT_ID_2))
        await db.update(schema.posOpeningEntries).set({ status: 'open' }).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
        await db.update(schema.posProfiles).set({ warehouseId: WAREHOUSE_ID }).where(eq(schema.posProfiles.id, POS_PROFILE_ID))
        await db.delete(schema.warehouses).where(eq(schema.warehouses.id, w2))
        await db.update(schema.warehouses).set({ isDefault: true }).where(eq(schema.warehouses.id, WAREHOUSE_ID))
        await db.update(schema.items).set({ costPrice: '1.500' }).where(eq(schema.items.id, ITEM_ID))
      }
    })
  })
})

describe('LIVE-TENDER A-P07.1: service and stocked retail through POS', () => {
  const service = {
    itemId: '77777777-7777-4777-8777-777777777779', name: 'Haircut',
    quantity: 1, unitPrice: '8.000', total: '8.000',
  }
  const retail = { itemId: ITEM_ID, name: 'Shampoo', quantity: 1, unitPrice: '2.000', total: '2.000' }
  const tenderAccount = {
    cash: '99999999-9999-4999-8999-999999999981',
    card: '99999999-9999-4999-8999-999999999982',
    credit: ACCOUNTS.advance,
  }
  type Tender = { method: keyof typeof tenderAccount; amount: string }
  type SaleIdentity = { id: string; invoiceNo: string }
  type Leg = [accountId: string, debit: string, credit: string]
  const zero = '0.000'
  const total = '10.000'
  const accountIds = [...Object.values(ACCOUNTS), tenderAccount.cash, tenderAccount.card]
  const saleBase = {
    customerId: CUSTOMER_ID, warehouseId: WAREHOUSE_ID, posOpeningEntryId: SHIFT_ID,
    tax: zero, discount: zero,
  }
  const creditUrl = `http://localhost/api/customers/${CUSTOMER_ID}/credit`
  const customerParams = { params: Promise.resolve({ id: CUSTOMER_ID }) }

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
    const { initializeSalonActivation } = await import('@/lib/commissions/activation')
    const { withoutTenant } = await import('@/lib/db/tenant-context')
    await withoutTenant(async tx => {
      await tx.update(schema.tenants)
        .set({ businessType: 'salon', timezone: 'Asia/Kuwait', taxRate: '0', taxInclusive: false })
        .where(eq(schema.tenants.id, TENANT_ID))
      await tx.update(schema.activities).set({ businessType: 'salon' }).where(eq(schema.activities.id, BRANCH_ID))
      await initializeSalonActivation(tx, TENANT_ID)
    })
    await db.update(schema.items)
      .set({ name: retail.name, kind: 'product', sellingPrice: retail.unitPrice, costPrice: '1.250', trackStock: true })
      .where(eq(schema.items.id, ITEM_ID))
    await db.insert(schema.items).values({
      id: service.itemId, tenantId: TENANT_ID, name: service.name, sku: 'LIVE-CUT', kind: 'service',
      durationMinutes: 30, sellingPrice: service.unitPrice, costPrice: zero, trackStock: false,
    })
    await db.insert(schema.chartOfAccounts).values([
      { id: tenderAccount.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Till cash', accountNumber: '1201', rootType: 'asset', accountType: 'cash' },
      { id: tenderAccount.card, tenantId: TENANT_ID, currency: 'KWD', name: 'Card bank', accountNumber: '1211', rootType: 'asset', accountType: 'bank' },
    ])
    for (const method of ['cash', 'card'] as const) {
      await db.update(schema.modesOfPayment).set({ defaultAccountId: tenderAccount[method] })
        .where(and(eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, method)))
    }
  }, 60000)

  afterAll(async () => {
    await closeAllPools()
    await pglite?.close()
  })

  beforeEach(async () => {
    const session = buildSession()
    mockCompanySession = { ...session, user: { ...session.user, businessType: 'salon' } }
    mockSqlLog.length = 0
    await db.delete(schema.refunds).where(eq(schema.refunds.tenantId, TENANT_ID))
    await db.delete(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.tenantId, TENANT_ID))
    await db.delete(schema.customerCreditTransactions).where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID))
    // Ordinary POS stock movements reference sale_items, which resetSales deletes first.
    await db.delete(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID))
    await resetSales()
    await db.update(schema.customers).set({ balance: zero }).where(eq(schema.customers.id, CUSTOMER_ID))
    await db.update(schema.warehouseStock).set({ currentStock: '5.000' })
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(await stockOfCartItem()).toBe('5.000')
    const { entry, summary } = await drawer()
    expect(entry.sales).toEqual([])
    expect(summary.expectedCash).toBe(OPENING_CASH)
    await expectBalances({})
    expect(await statement()).toMatchObject({ customerId: CUSTOMER_ID, balance: zero, transactions: [] })
  })

  async function ok(response: Response) {
    const body = await response.json()
    expect(response.ok ? response.status : { status: response.status, code: body.code, error: body.error }).toBe(200)
    return body
  }

  async function drawer() {
    const entry = await loadShiftDrawerEntry(db, TENANT_ID, SHIFT_ID)
    if (!entry) throw new Error('Missing fixture drawer')
    const summary = await computeShiftDrawerSummary({ db, tenantId: TENANT_ID, entry, currency: 'KWD' })
    // Drizzle's relational JSON loses trailing zeros; keep raw rows and the actual drawer calculation unchanged.
    const sales = entry.sales.map(sale => ({ ...sale, payments: sale.payments.map(payment => {
      const raw = String(payment.amount)
      if (!/^-?\d+(?:\.\d{1,3})?$/.test(raw)) throw new Error('Non-canonical drawer amount: ' + raw)
      const [units, fraction = ''] = raw.split('.')
      return { ...payment, amount: `${units}.${fraction.padEnd(3, '0')}` }
    }) }))
    return { entry: { ...entry, sales }, summary }
  }

  async function detail(saleId: string) {
    const { GET } = await import('@/app/api/sales/[id]/route')
    return ok(await GET(new NextRequest(`http://localhost/api/sales/${saleId}`), { params: Promise.resolve({ id: saleId }) }))
  }

  async function statement() {
    const { GET } = await import('@/app/api/customers/[id]/credit/route')
    return ok(await GET(new NextRequest(creditUrl), customerParams))
  }

  async function economicRows() {
    return Promise.all([
      'sales', 'sale_items', 'payments', 'refunds', 'stock_movements', 'warehouse_stock',
      'gl_entries', 'chart_of_accounts', 'customers', 'customer_credit_transactions',
    ].map(async table => (await pglite.query(`select * from ${table} where tenant_id=$1 order by id`, [TENANT_ID])).rows))
  }

  async function postOnce(payload: object, scope: 'sale.create' | 'sale.return'): Promise<SaleIdentity> {
    const key = crypto.randomUUID()
    const send = async () => ok(await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST', headers: { 'Idempotency-Key': key, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })))
    const first = await send()
    const persisted = await economicRows()
    expect(await send()).toMatchObject({ id: first.id, invoiceNo: first.invoiceNo })
    expect(await economicRows()).toEqual(persisted)
    expect(await db.select().from(schema.idempotencyKeys).where(and(
      eq(schema.idempotencyKeys.tenantId, TENANT_ID), eq(schema.idempotencyKeys.scope, scope),
    ))).toMatchObject([{ key, branchId: BRANCH_ID, status: 'done', resourceId: first.id }])
    return { id: first.id, invoiceNo: first.invoiceNo }
  }

  async function expectBalances(deltas: Record<string, string>) {
    const rows = await db.select({ id: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance })
      .from(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))
    expect(Object.fromEntries(rows.map(row => [row.id, row.balance]))).toEqual(
      Object.fromEntries(accountIds.map(id => [id, deltas[id] ?? zero])),
    )
  }

  async function expectVoucher(id: string, type: 'sale' | 'refund' | 'customer_credit', legs: Leg[]) {
    const rows = await db.select().from(schema.glEntries).where(and(
      eq(schema.glEntries.tenantId, TENANT_ID), eq(schema.glEntries.voucherId, id),
    ))
    expect(rows.map(row => [row.accountId, row.debit, row.credit]).sort()).toEqual(legs.sort())
    for (const row of rows) {
      expect(row).toMatchObject({ voucherType: type, fiscalYearId: FISCAL_YEAR_ID })
      if (row.accountId === ACCOUNTS.receivable || row.accountId === ACCOUNTS.advance) {
        expect(row).toMatchObject({ partyId: CUSTOMER_ID, partyType: 'customer' })
      }
    }
  }

  async function sell(tenders: Tender[], expectedCash: string, fundingId?: string) {
    const sale = await postOnce({
      ...saleBase, cartItems: [service, retail], subtotal: total, total,
      ...(fundingId ? { paymentMethod: 'cash', amountPaid: zero, creditAmount: total } : { payments: tenders }),
    }, 'sale.create')
    expect(await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))).toMatchObject([{
      ...sale, branchId: BRANCH_ID, customerId: CUSTOMER_ID, posOpeningEntryId: SHIFT_ID,
      status: 'completed', isReturn: false, taxAmount: zero, total, paidAmount: total,
    }])
    const lines = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, sale.id))
      .orderBy(schema.saleItems.itemId)
    expect(lines).toMatchObject([
      { itemId: ITEM_ID, quantity: '1.000', total: '2.000', taxAmount: zero, lineCogs: '1.250' },
      { itemId: service.itemId, quantity: '1.000', total: '8.000', taxAmount: zero },
    ])
    expect(await db.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID)))
      .toMatchObject([{
        branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID, itemId: ITEM_ID, saleItemId: lines[0].id,
        referenceId: sale.id, referenceType: 'sale', type: 'out', quantity: '1.000',
      }])
    expect(await stockOfCartItem()).toBe('4.000')

    const payment = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      .orderBy(schema.payments.sortOrder)
    expect(payment).toMatchObject(tenders.map(tender => ({
      ...tender, saleId: sale.id, branchId: BRANCH_ID, appliedAmount: tender.amount,
      posOpeningEntryId: tender.method === 'cash' ? SHIFT_ID : null,
    })))
    const { entry, summary } = await drawer()
    expect(entry.sales).toMatchObject([{ id: sale.id }])
    expect(entry.sales[0].payments).toHaveLength(payment.length)
    expect(entry.sales[0].payments).toEqual(expect.arrayContaining(payment.map(({ method, amount, posOpeningEntryId }) =>
      expect.objectContaining({ method, amount, posOpeningEntryId }),
    )))
    expect(summary.expectedCash).toBe(expectedCash)
    expect(summary.expectedByMethod.card ?? zero).toBe(tenders.find(tender => tender.method === 'card')?.amount ?? zero)
    expect(await detail(sale.id)).toMatchObject({
      ...sale, balanceDue: zero, totalPaid: total,
      receipt: { currency: 'KWD', payments: payment.map(({ id, amount, method }) => ({ id, amount, method })) },
    })
    await expectVoucher(sale.id, 'sale', [
      [ACCOUNTS.receivable, total, zero], [ACCOUNTS.receivable, zero, total], [ACCOUNTS.income, zero, total],
      [ACCOUNTS.cogs, '1.250', zero], [ACCOUNTS.stock, zero, '1.250'],
      ...tenders.map<Leg>(({ method, amount }) => [tenderAccount[method], amount, zero]),
    ])
    expect((await snapshot()).glLines).toHaveLength(5 + tenders.length + (fundingId ? 2 : 0))
    await expectBalances({
      [ACCOUNTS.income]: '-10.000', [ACCOUNTS.cogs]: '1.250', [ACCOUNTS.stock]: '-1.250',
      [tenderAccount.cash]: fundingId ? total : tenders.find(tender => tender.method === 'cash')?.amount ?? zero,
      [tenderAccount.card]: tenders.find(tender => tender.method === 'card')?.amount ?? zero,
    })
    expect(await db.select({ balance: schema.customers.balance }).from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))).toEqual([{ balance: zero }])
    if (!fundingId) expect(await statement()).toMatchObject({ customerId: CUSTOMER_ID, balance: zero, transactions: [] })
    return { sale, retailLineId: lines[0].id }
  }

  it('cash 10.000; A-P07.3 cross-proof: return only the 2.000 retail unit', async () => {
    const { sale, retailLineId } = await sell([{ method: 'cash', amount: total }], '20.000')
    expect(await detail(sale.id)).toMatchObject({ refundableMoneyTotal: total })
    const returned = await postOnce({
      ...saleBase, cartItems: [{ ...retail, originalSaleItemId: retailLineId, quantity: -1, total: '-2.000' }],
      subtotal: '-2.000', total: '-2.000', isReturn: true, returnAgainst: sale.id,
      paymentMethod: 'cash', refundMethod: 'cash', amountPaid: zero, refundAmount: '2.000',
    }, 'sale.return')
    expect(await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))).toHaveLength(2)
    expect(await db.select().from(schema.sales).where(eq(schema.sales.id, returned.id))).toMatchObject([{
      ...returned, branchId: BRANCH_ID, status: 'completed', isReturn: true, returnAgainst: sale.id, total: '2.000',
    }])
    expect(await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, returned.id))).toMatchObject([{
      itemId: ITEM_ID, originalSaleItemId: retailLineId, quantity: '-1.000', total: '-2.000', returnedCogs: '1.250',
    }])
    expect(await db.select().from(schema.refunds).where(eq(schema.refunds.tenantId, TENANT_ID))).toMatchObject([{
      branchId: BRANCH_ID, saleId: returned.id, originalSaleId: sale.id, amount: '2.000', method: 'cash',
    }])
    const paymentsAfterReturn = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      .orderBy(schema.payments.amount)
    expect(paymentsAfterReturn).toMatchObject([
      { saleId: returned.id, branchId: BRANCH_ID, method: 'cash', amount: '-2.000', posOpeningEntryId: SHIFT_ID },
      { saleId: sale.id, branchId: BRANCH_ID, method: 'cash', amount: total, posOpeningEntryId: SHIFT_ID },
    ])
    const { entry, summary } = await drawer()
    expect(entry.sales.find(row => row.id === returned.id)).toMatchObject({
      payments: [{ method: 'cash', amount: '-2.000', posOpeningEntryId: SHIFT_ID }],
    })
    expect(summary.expectedCash).toBe('18.000')
    expect(await stockOfCartItem()).toBe('5.000')
    const movements = await db.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID))
    expect(movements).toHaveLength(2)
    expect(movements.filter(row => row.referenceId === returned.id)).toMatchObject([{
      branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID, itemId: ITEM_ID, referenceType: 'return', type: 'in', quantity: '1.000',
    }])
    await expectVoucher(returned.id, 'refund', [
      [ACCOUNTS.income, '2.000', zero], [tenderAccount.cash, zero, '2.000'],
      [ACCOUNTS.stock, '1.250', zero], [ACCOUNTS.cogs, zero, '1.250'],
    ])
    expect((await snapshot()).glLines).toHaveLength(10)
    await expectBalances({ [ACCOUNTS.income]: '-8.000', [tenderAccount.cash]: '8.000' })
    expect(await detail(sale.id)).toMatchObject({
      balanceDue: zero, refundableMoneyTotal: '8.000', refundableTenders: [{ method: 'cash', refundable: '8.000' }],
    })
    expect(await statement()).toMatchObject({ customerId: CUSTOMER_ID, balance: zero, transactions: [] })
  })

  it('non-terminal card 10.000 posts to its mapped bank, not the cash drawer', async () => {
    await sell([{ method: 'card', amount: total }], OPENING_CASH)
  })

  it('split 4.000 cash and 6.000 non-terminal card posts both mapped legs', async () => {
    await sell([{ method: 'cash', amount: '4.000' }, { method: 'card', amount: '6.000' }], '14.000')
  })

  it('funded customer wallet 10.000 debits Advances without a second cash receipt', async () => {
    const { POST } = await import('@/app/api/customers/[id]/credit/route')
    const funded = await ok(await POST(new NextRequest(creditUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'add', amount: total }),
    }), customerParams))
    const fundingId: string = funded.transaction.id
    expect(funded).toMatchObject({ newBalance: total, transaction: { tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: 'add' } })
    const add = { id: fundingId, type: 'add', amount: total, balanceAfter: total, referenceType: 'manual', referenceId: null }
    expect(await statement()).toMatchObject({ customerId: CUSTOMER_ID, balance: total, transactions: [add] })
    await expectVoucher(fundingId, 'customer_credit', [[tenderAccount.cash, total, zero], [ACCOUNTS.advance, zero, total]])
    await expectBalances({ [tenderAccount.cash]: total, [ACCOUNTS.advance]: '-10.000' })
    const opening = await drawer()
    expect(opening.summary.expectedCash).toBe(OPENING_CASH)
    expect(opening.entry.sales).toEqual([])

    const { sale } = await sell([{ method: 'credit', amount: total }], OPENING_CASH, fundingId)
    const history = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID)).orderBy(schema.customerCreditTransactions.type)
    expect(history).toMatchObject([
      { ...add, customerId: CUSTOMER_ID },
      { customerId: CUSTOMER_ID, type: 'use', amount: total, balanceAfter: zero, referenceType: 'sale', referenceId: sale.id },
    ])
    const use = {
      id: history[1].id, type: 'use', amount: total, balanceAfter: zero, referenceType: 'sale', referenceId: sale.id,
    }
    const readback = await statement()
    expect(readback).toMatchObject({ customerId: CUSTOMER_ID, balance: zero })
    expect(readback.transactions).toHaveLength(2)
    expect(readback.transactions).toEqual(expect.arrayContaining([expect.objectContaining(add), expect.objectContaining(use)]))
  })
})

describe('EX2 standalone company cash funding: customer credit posting boundary', () => {
  const amount = '10.001'
  const note = 'EX2 cash funding'
  const mappedCashId = '99999999-9999-4999-8999-999999999981'
  const url = `http://localhost/api/customers/${CUSTOMER_ID}/credit`
  const params = { params: Promise.resolve({ id: CUSTOMER_ID }) }
  const { POST: addCredit, GET: getCredit } = jest.requireActual<typeof import('@/app/api/customers/[id]/credit/route')>(
    '@/app/api/customers/[id]/credit/route',
  )
  const outboundIntent = jest.requireMock<{ logAndBroadcast: jest.Mock }>('@/lib/websocket/broadcast').logAndBroadcast

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
    await db.insert(schema.chartOfAccounts).values({
      id: mappedCashId, tenantId: TENANT_ID, name: 'Cash Mode', accountNumber: '1201',
      currency: 'KWD', rootType: 'asset', accountType: 'cash',
    })
    await db.update(schema.modesOfPayment).set({ defaultAccountId: mappedCashId })
      .where(and(eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, 'cash')))
  }, 60000)

  afterAll(async () => {
    await closeAllPools()
    await pglite?.close()
  })

  beforeEach(async () => {
    const session = buildSession()
    mockCompanySession = { ...session, user: { ...session.user, businessType: 'salon' } }
    mockSqlLog.length = 0
    await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
    await db.delete(schema.customerCreditTransactions).where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID))
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
    await db.update(schema.chartOfAccounts).set({ balance: '0.000' }).where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))
    outboundIntent.mockClear()
  })

  async function fundingState() {
    const statement = await getCredit(new NextRequest(url), params)
    expect(statement.status).toBe(200)
    const drawer = await snapshot()
    return {
      statement: await statement.json(),
      customer: await db.select({ balance: schema.customers.balance, updatedAt: schema.customers.updatedAt })
        .from(schema.customers).where(eq(schema.customers.id, CUSTOMER_ID)),
      credits: await db.select().from(schema.customerCreditTransactions)
        .where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID)).orderBy(schema.customerCreditTransactions.id),
      accounts: await db.select({ id: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance, updatedAt: schema.chartOfAccounts.updatedAt })
        .from(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.tenantId, TENANT_ID)).orderBy(schema.chartOfAccounts.id),
      gl: await db.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
        .orderBy(schema.glEntries.accountId, schema.glEntries.id),
      unrelated: { stock: drawer.stock, movements: drawer.movements, drawer: drawer.expectedCash },
    }
  }

  function amounts(state: Awaited<ReturnType<typeof fundingState>>) {
    return {
      customer: state.customer[0]?.balance,
      transactions: state.credits.map(({ id, type, amount, balanceAfter }) => ({ id, type, amount, balanceAfter })),
      statement: { balance: state.statement.balance, transactions: state.statement.transactions.length },
      cash: state.accounts.find(({ id }) => id === mappedCashId)?.balance,
      defaultCash: state.accounts.find(({ id }) => id === ACCOUNTS.cash)?.balance,
      advances: state.accounts.find(({ id }) => id === ACCOUNTS.advance)?.balance,
      gl: state.gl.map(({ voucherId, accountId, debit, credit }) => ({ voucherId, accountId, debit, credit })),
      drawer: state.unrelated.drawer,
    }
  }

  async function runFunding(condition: 'open' | 'closed' | 'missing' | 'disabled') {
    const currentFiscalYearId = condition === 'missing' ? null : FISCAL_YEAR_ID
    const autoPostSales = condition !== 'disabled'
    const isClosed = condition === 'closed'
    await db.update(schema.fiscalYears).set({ isClosed }).where(eq(schema.fiscalYears.id, FISCAL_YEAR_ID))
    await db.update(schema.accountingSettings).set({ currentFiscalYearId, autoPostSales })
      .where(eq(schema.accountingSettings.id, SETTINGS_ID))
    expect(await db.select().from(schema.accountingSettings)).toMatchObject([{
      tenantId: TENANT_ID, currentFiscalYearId, autoPostSales, defaultCashAccountId: ACCOUNTS.cash,
      defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
    }])
    expect(await db.select().from(schema.fiscalYears)).toMatchObject([{ id: FISCAL_YEAR_ID, tenantId: TENANT_ID, isClosed }])
    const before = await fundingState()
    expect(amounts(before)).toEqual({
      customer: '0.000', transactions: [], statement: { balance: '0.000', transactions: 0 },
      cash: '0.000', defaultCash: '0.000', advances: '0.000', gl: [], drawer: OPENING_CASH,
    })
    const response = await addCredit(new NextRequest(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'add', amount, notes: note }),
    }), params)
    const body = await response.json()
    const after = await fundingState()
    const calls = [...outboundIntent.mock.calls]
    console.info('EX2 creditfund', JSON.stringify({
      condition, status: response.status, code: body.code ?? null, error: body.error ?? null,
      before: amounts(before), after: amounts(after), mockedBroadcastCalls: calls,
    }))
    return { before, after, response, body, calls }
  }

  it.each(['closed', 'missing'] as const)('refuses enabled posting with a %s current year without economic or visible changes', async condition => {
    const { before, after, response, body, calls } = await runFunding(condition)
    expect({
      refused: response.status >= 400 && response.status < 600,
      error: body.error,
      state: after,
      outboundIntent: calls,
    }).toEqual({ refused: true, error: expect.any(String), state: before, outboundIntent: [] })
  })

  it.each(['open', 'disabled'] as const)('persists one credit add with posting %s', async condition => {
    const { before, after, response, body, calls } = await runFunding(condition)
    const transaction = {
      id: expect.any(String), tenantId: TENANT_ID, customerId: CUSTOMER_ID, createdBy: USER_ID,
      type: 'add', amount, balanceAfter: amount, notes: note, referenceType: 'manual', referenceId: null,
    }
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ transaction, newBalance: amount })
    const id = body.transaction.id
    expect(after.customer).toMatchObject([{ balance: amount }])
    expect(after.credits).toMatchObject([{ ...transaction, id }])
    expect(after.statement).toMatchObject({ customerId: CUSTOMER_ID, balance: amount, transactions: [
      { id, type: 'add', amount, balanceAfter: amount, notes: note, referenceType: 'manual', referenceId: null },
    ] })
    expect(after.unrelated).toEqual(before.unrelated)

    if (condition === 'disabled') {
      expect(after.gl).toEqual([])
      expect(after.accounts).toEqual(before.accounts)
      expect(calls).toEqual([[TENANT_ID, 'customer', 'updated', CUSTOMER_ID]])
      return
    }

    const voucher = { tenantId: TENANT_ID, voucherType: 'customer_credit', voucherId: id,
      fiscalYearId: FISCAL_YEAR_ID, againstVoucherType: null, againstVoucherId: null }
    expect(after.gl).toMatchObject([
      { ...voucher, accountId: mappedCashId, debit: amount, credit: '0.000', partyType: null, partyId: null },
      { ...voucher, accountId: ACCOUNTS.advance, debit: '0.000', credit: amount, partyType: 'customer', partyId: CUSTOMER_ID },
    ])
    expect(after.accounts.map(({ id, balance }) => ({ id, balance }))).toEqual(before.accounts.map(({ id, balance }) => ({
      id, balance: id === mappedCashId ? amount : id === ACCOUNTS.advance ? '-10.001' : balance,
    })))
    expect(calls).toEqual([
      [TENANT_ID, 'gl-entry', 'created', id],
      [TENANT_ID, 'account', 'updated', mappedCashId],
      [TENANT_ID, 'account', 'updated', ACCOUNTS.advance],
      [TENANT_ID, 'customer', 'updated', CUSTOMER_ID],
    ])
  })

  it.each(['Customer Advances', 'cash funding'] as const)(
    'IV01-CREDIT refuses a manual cash add without the required %s mapping when auto-posting is on',
    async missingMapping => {
      const advancesMissing = missingMapping === 'Customer Advances'
      const advanceAccountId = advancesMissing ? null : ACCOUNTS.advance
      const defaultCashAccountId = advancesMissing ? ACCOUNTS.cash : null
      const cashModeAccountId = advancesMissing ? mappedCashId : null
      const settings = and(eq(schema.accountingSettings.tenantId, TENANT_ID), eq(schema.accountingSettings.id, SETTINGS_ID))
      const cashMode = and(eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, 'cash'))
      const fiscalYear = and(eq(schema.fiscalYears.tenantId, TENANT_ID), eq(schema.fiscalYears.id, FISCAL_YEAR_ID))
      const paymentRows = () => db.select().from(schema.payments)
        .where(eq(schema.payments.tenantId, TENANT_ID)).orderBy(schema.payments.id)

      try {
        await db.update(schema.fiscalYears).set({ isClosed: false }).where(fiscalYear)
        await db.update(schema.accountingSettings).set({
          autoPostSales: true,
          currentFiscalYearId: FISCAL_YEAR_ID,
          defaultAdvanceReceivedAccountId: advanceAccountId,
          defaultCashAccountId,
        }).where(settings)
        // A missing mode override alone still has the company Cash fallback.
        await db.update(schema.modesOfPayment).set({ defaultAccountId: cashModeAccountId }).where(cashMode)
        expect(await db.select().from(schema.accountingSettings).where(settings)).toMatchObject([{
          autoPostSales: true,
          currentFiscalYearId: FISCAL_YEAR_ID,
          defaultAdvanceReceivedAccountId: advanceAccountId,
          defaultCashAccountId,
        }])
        expect(await db.select().from(schema.fiscalYears).where(fiscalYear)).toMatchObject([
          { id: FISCAL_YEAR_ID, tenantId: TENANT_ID, isClosed: false },
        ])
        expect(await db.select().from(schema.modesOfPayment).where(cashMode)).toMatchObject([
          { tenantId: TENANT_ID, methodKey: 'cash', isEnabled: true, defaultAccountId: cashModeAccountId },
        ])

        const before = await fundingState()
        const beforePayments = await paymentRows()
        expect(before.statement.customerId).toBe(CUSTOMER_ID)
        expect(amounts(before)).toEqual({
          customer: '0.000', transactions: [], statement: { balance: '0.000', transactions: 0 },
          cash: '0.000', defaultCash: '0.000', advances: '0.000', gl: [], drawer: OPENING_CASH,
        })
        expect(beforePayments).toEqual([])

        const response = await addCredit(new NextRequest(url, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'add', amount, notes: note }),
        }), params)
        const body = await response.json()
        const after = await fundingState()
        const afterPayments = await paymentRows()
        const effects = [...outboundIntent.mock.calls]
        console.info('IV01-CREDIT', JSON.stringify({
          missingMapping, status: response.status, code: body.code ?? null, error: body.error ?? null,
          before: amounts(before), after: amounts(after), mockedBroadcastCalls: effects,
        }))
        expect({
          refused: response.status >= 400 && response.status < 600,
          error: body.error,
          state: after,
          payments: afterPayments,
          outboundIntent: effects,
        }).toEqual({
          refused: true,
          error: expect.stringMatching(/\S/),
          state: before,
          payments: beforePayments,
          outboundIntent: [],
        })
      } finally {
        await db.update(schema.accountingSettings).set({
          defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
          defaultCashAccountId: ACCOUNTS.cash,
        }).where(settings)
        await db.update(schema.modesOfPayment).set({ defaultAccountId: mappedCashId }).where(cashMode)
      }
    },
  )

  it('IV01-OVERRIDE posts one manual cash credit to the enabled cash mode without a default Cash account', async () => {
    const settings = and(eq(schema.accountingSettings.tenantId, TENANT_ID), eq(schema.accountingSettings.id, SETTINGS_ID))
    const cashMode = and(eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, 'cash'))
    const fiscalYear = and(eq(schema.fiscalYears.tenantId, TENANT_ID), eq(schema.fiscalYears.id, FISCAL_YEAR_ID))
    const paymentRows = () => db.select().from(schema.payments)
      .where(eq(schema.payments.tenantId, TENANT_ID)).orderBy(schema.payments.id)

    try {
      await db.update(schema.fiscalYears).set({ isClosed: false }).where(fiscalYear)
      await db.update(schema.accountingSettings).set({
        autoPostSales: true,
        currentFiscalYearId: FISCAL_YEAR_ID,
        defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
        defaultCashAccountId: null,
      }).where(settings)
      expect(await db.select().from(schema.accountingSettings).where(settings)).toMatchObject([{
        autoPostSales: true,
        currentFiscalYearId: FISCAL_YEAR_ID,
        defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
        defaultCashAccountId: null,
      }])
      expect(await db.select().from(schema.fiscalYears).where(fiscalYear)).toMatchObject([
        { id: FISCAL_YEAR_ID, tenantId: TENANT_ID, isClosed: false },
      ])
      expect(await db.select().from(schema.modesOfPayment).where(cashMode)).toMatchObject([
        { tenantId: TENANT_ID, methodKey: 'cash', isEnabled: true, defaultAccountId: mappedCashId },
      ])

      const before = await fundingState()
      const beforePayments = await paymentRows()
      expect(amounts(before)).toEqual({
        customer: '0.000', transactions: [], statement: { balance: '0.000', transactions: 0 },
        cash: '0.000', defaultCash: '0.000', advances: '0.000', gl: [], drawer: OPENING_CASH,
      })
      expect(beforePayments).toEqual([])

      const response = await addCredit(new NextRequest(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'add', amount, notes: note }),
      }), params)
      const body = await response.json()
      const after = await fundingState()
      expect({ status: response.status, body }).toMatchObject({
        status: 200, body: { newBalance: amount, transaction: { id: expect.any(String) } },
      })
      const id = body.transaction.id
      const transaction = { id, type: 'add', amount, balanceAfter: amount, notes: note, referenceType: 'manual', referenceId: null }
      expect(after.customer).toMatchObject([{ balance: amount }])
      expect(after.credits).toMatchObject([{ ...transaction, tenantId: TENANT_ID, customerId: CUSTOMER_ID, createdBy: USER_ID }])
      expect(after.statement).toMatchObject({ customerId: CUSTOMER_ID, balance: amount, transactions: [transaction] })

      const voucher = { tenantId: TENANT_ID, voucherType: 'customer_credit', voucherId: id,
        fiscalYearId: FISCAL_YEAR_ID, againstVoucherType: null, againstVoucherId: null }
      expect(after.gl).toMatchObject([
        { ...voucher, accountId: mappedCashId, debit: amount, credit: '0.000', partyType: null, partyId: null },
        { ...voucher, accountId: ACCOUNTS.advance, debit: '0.000', credit: amount, partyType: 'customer', partyId: CUSTOMER_ID },
      ])
      expect(after.accounts.map(({ id, balance }) => ({ id, balance }))).toEqual(before.accounts.map(({ id, balance }) => ({
        id, balance: id === mappedCashId ? amount : id === ACCOUNTS.advance ? '-10.001' : balance,
      })))
      expect(after.unrelated).toEqual(before.unrelated)
      expect(await paymentRows()).toEqual(beforePayments)
    } finally {
      await db.update(schema.accountingSettings).set({ defaultCashAccountId: ACCOUNTS.cash }).where(settings)
    }
  })
})
