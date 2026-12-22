/** @jest-environment node */

/**
 * The method of a return that was paid back to the credit of the customer
 * (station QA, P3).
 *
 * The header of a return used to say `cash` for every return, whatever the
 * money was paid back with. The list of the sales shows the method of the
 * refund beside the amount of the return, so a refund to the credit of the
 * customer was shown as a cash refund.
 *
 * The store credit is not money of the drawer: a refund to it never changes
 * the cash that is expected in the shift, and this suite proves both halves
 * of the rule.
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

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')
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
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const SERIAL_ITEM_ID = '77777777-7777-4777-8777-777777777772'
const SERIAL_ID = '88888888-8888-4888-8888-888888888881'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'

const ACCOUNTS = {
  receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  cardBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  stock: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  cogs: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
  tax: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
  payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
  advance: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10',
  cashOverShort: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'credit-store',
      tenantName: 'Credit Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedLedger() {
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
    { id: ACCOUNTS.cardBank, tenantId: TENANT_ID, currency: 'KWD', name: 'Card Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: ACCOUNTS.stock, tenantId: TENANT_ID, currency: 'KWD', name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { id: ACCOUNTS.cogs, tenantId: TENANT_ID, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    { id: ACCOUNTS.tax, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Tax Payable', accountNumber: '2110', rootType: 'liability', accountType: 'tax' },
    { id: ACCOUNTS.payable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: ACCOUNTS.advance, tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { id: ACCOUNTS.cashOverShort, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash Over/Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
  ])

  await db.insert(schema.accountingSettings).values({
    id: SETTINGS_ID,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: ACCOUNTS.receivable,
    defaultIncomeAccountId: ACCOUNTS.income,
    defaultCashAccountId: ACCOUNTS.cash,
    defaultBankAccountId: ACCOUNTS.cardBank,
    defaultStockAccountId: ACCOUNTS.stock,
    defaultCOGSAccountId: ACCOUNTS.cogs,
    defaultTaxAccountId: ACCOUNTS.tax,
    defaultPayableAccountId: ACCOUNTS.payable,
    defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
    defaultCashOverShortAccountId: ACCOUNTS.cashOverShort,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })

  await db.insert(schema.modesOfPayment).values([
    {
      tenantId: TENANT_ID,
      name: 'Cash',
      type: 'cash',
      methodKey: 'cash',
      defaultAccountId: ACCOUNTS.cash,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      tenantId: TENANT_ID,
      name: 'Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 2,
    },
  ])
}

function salesRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify(body),
  })
}

/** A sale of one line, paid with the cash of the drawer. */
function cashSaleBody() {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: SHIFT_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    payments: [{ method: 'cash', amount: 10 }],
  }
}

/** A return of the sale, paid back to the credit of the customer. */
function storeCreditReturnBody(returnAgainst: string) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: -1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    isReturn: true,
    returnAgainst,
    refundAmount: 10,
    refundMethod: 'credit',
  }
}


/** A sale of one line that carries a serial number. */
function serialSaleBody() {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: SHIFT_ID,
    cartItems: [
      {
        itemId: SERIAL_ITEM_ID,
        name: 'Serial Item',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
        serialNumberIds: [SERIAL_ID],
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    payments: [{ method: 'cash', amount: 10 }],
  }
}

/** A return of the serial item, paid back in cash. */
function serialReturnBody(returnAgainst: string) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: SERIAL_ITEM_ID,
        name: 'Serial Item',
        quantity: -1,
        unitPrice: 10,
        discount: 0,
        serialNumberIds: [SERIAL_ID],
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    isReturn: true,
    returnAgainst,
    refundAmount: 10,
    refundMethod: 'cash',
  }
}

/** A sale that is paid with two tenders: the cash and the card. */
function splitSaleBody() {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: SHIFT_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    payments: [
      { method: 'cash', amount: 4 },
      { method: 'card', amount: 6 },
    ],
  }
}

/** A return of the sale that was paid with two tenders. */
function splitReturnBody(returnAgainst: string) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: -1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    isReturn: true,
    returnAgainst,
    refundAmount: 10,
    refundMethod: 'cash',
  }
}

/** An invoice that was never paid: the customer still owes it. */
function unpaidSaleBody() {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: SHIFT_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    paymentMethod: 'cash',
    amountPaid: 0,
  }
}

/** A return of the invoice that was never paid: it only reduces the debt. */
function debtOnlyReturnBody(returnAgainst: string) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: -1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    isReturn: true,
    returnAgainst,
    refundAmount: 10,
    refundMethod: 'cash',
  }
}
/** The shift of the cashier, with the cash of the drawer in it. */
async function openShift() {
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
    openingAmount: '0.000',
  })
}

/** The serial number of the serial item, ready to be sold. */
async function seedSerialNumber() {
  await db.insert(schema.itemSerialNumbers).values({
    id: SERIAL_ID,
    tenantId: TENANT_ID,
    itemId: SERIAL_ITEM_ID,
    warehouseId: WAREHOUSE_ID,
    serialNumber: 'SN-0001',
    status: 'available',
  })
}

/** The drawer of a shift, as the shift engine reads it. */
async function drawerOf(shiftId: string) {
  const entry = await loadShiftDrawerEntry(
    db as unknown as Parameters<typeof loadShiftDrawerEntry>[0],
    TENANT_ID,
    shiftId,
  )
  if (!entry) throw new Error('the shift of the test does not exist')
  return computeShiftDrawerSummary({
    db: db as unknown as Parameters<typeof computeShiftDrawerSummary>[0]['db'],
    tenantId: TENANT_ID,
    entry,
    currency: 'KWD',
  })
}

describe('the method of a return that was paid back to the credit of the customer (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Credit Store',
      slug: 'credit-store',
      email: 'cashier@example.com',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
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
      accessMode: 'company',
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
      name: 'Credit Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Returned Item',
      sku: 'RET-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
    })
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      currentStock: '100.000',
      minStock: '0',
    })
    await db.insert(schema.items).values({
      id: SERIAL_ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Serial Item',
      sku: 'RET-2',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: true,
    })

    await seedLedger()
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.payments)
    await db.delete(schema.refunds)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
    await db.delete(schema.serialNumberMovements)
    await db.delete(schema.itemSerialNumbers)
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('writes the credit of the customer as the method of the return, and leaves the drawer alone', async () => {
    // The shift of the cashier, with the cash of the drawer in it.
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
      openingAmount: '0.000',
    })

    const sale = await createSale(salesRequest(cashSaleBody()))
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()

    // The cash of the sale is in the drawer.
    const before = await drawerOf(SHIFT_ID)
    expect(before.expectedCash).toBe('10.000')

    const returned = await createSale(salesRequest(storeCreditReturnBody(saleBody.id), crypto.randomUUID()))
    expect(returned.status).toBe(200)
    const returnBody = await returned.json()

    // The method of the return is the method of the money that was paid back:
    // the credit of the customer, and never the cash of the drawer.
    const [returnRow] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, returnBody.id))
    expect(returnRow.paymentMethod).toBe('credit')
    expect(returnRow.isReturn).toBe(true)

    // The answer carries the method that was written: the row of the return
    // was written again once the money that was paid back was known.
    expect(returnBody.paymentMethod).toBe('credit')

    // The money went back to the credit of the customer.
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('10.000')

    // And the drawer of the shift still holds the cash of the sale: the store
    // credit is not money of a drawer.
    const after = await drawerOf(SHIFT_ID)
    expect(after.expectedCash).toBe('10.000')
  })

  it('writes the method of the largest share of a split refund', async () => {
    await openShift()

    const sale = await createSale(salesRequest(splitSaleBody()))
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()

    const returned = await createSale(salesRequest(splitReturnBody(saleBody.id), crypto.randomUUID()))
    expect(returned.status).toBe(200)
    const returnBody = await returned.json()

    // The refund was spread over the tenders of the original sale: the cash
    // paid 4 and the card paid 6. The largest share wins, and the card is
    // not the cash of the drawer.
    expect(returnBody.paymentMethod).toBe('card')

    const [returnRow] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, returnBody.id))
    expect(returnRow.paymentMethod).toBe('card')

    // The split is really written: the cash and the card each took a part.
    const refunds = await db
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnBody.id))
    expect(refunds.map((row) => row.method).sort()).toEqual(['card', 'cash'])
  })

  it('keeps the method of the original sale when the return only reduces the debt', async () => {
    await openShift()

    const sale = await createSale(salesRequest(unpaidSaleBody()))
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()

    // The invoice was never paid: the customer still owes it.
    const [saleRow] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleBody.id))
    expect(saleRow.paymentMethod).toBe('cash')

    const returned = await createSale(salesRequest(debtOnlyReturnBody(saleBody.id), crypto.randomUUID()))
    expect(returned.status).toBe(200)
    const returnBody = await returned.json()

    // Nothing was paid back: the return only reduced what the customer
    // still owes. The method of the return is then the method of the
    // original sale, and never a credit that was not used.
    expect(returnBody.paymentMethod).toBe('cash')

    const [returnRow] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, returnBody.id))
    expect(returnRow.paymentMethod).toBe('cash')
  })

  it('refuses a serial number that an earlier return of the same invoice took back', async () => {
    await openShift()
    await seedSerialNumber()

    const sale = await createSale(salesRequest(serialSaleBody()))
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()

    // The first return takes the serial number back.
    const first = await createSale(salesRequest(serialReturnBody(saleBody.id), crypto.randomUUID()))
    expect(first.status).toBe(200)

    // The second return of the same serial number is refused: the customer
    // keeps one unit, and a second return would put a unit that was never
    // sold back into the stock.
    const second = await createSale(salesRequest(serialReturnBody(saleBody.id), crypto.randomUUID()))
    expect(second.status).toBe(400)
    const secondBody = await second.json()
    expect(secondBody.code).toBe('RETURN_SERIAL_ALREADY_RETURNED')

    // Nothing was written: the invoice has still one return.
    const returns = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, saleBody.id))
    expect(returns).toHaveLength(1)
  })
})
