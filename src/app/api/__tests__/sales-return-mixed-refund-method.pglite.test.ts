/** @jest-environment node */

/**
 * The split of a refund that went back over several ways (fix round 3, P1-3).
 *
 * The truth of a return is in its refund rows: one row per money share of the
 * refund, and one row for the part that went to the store credit of the
 * customer. Those rows are never collapsed into one.
 *
 * The header of a return carries ONE method, so a return that was paid back
 * with 8.000 on a card and 2.000 to the store credit of the customer said
 * only one of them. The header names the store credit of the customer when a
 * share went to it, and the list of the sales names the whole split, so the
 * cashier reads what the money really did.
 *
 * The suite proves the three halves of the rule:
 * - the refund rows carry the exact amounts of the two shares;
 * - the header of the return names the credit of the customer, in the row and
 *   in the answer of the request;
 * - the list of the sales names both ways the money went back.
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
import { GET as listSales } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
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
      tenantSlug: 'split-store',
      tenantName: 'Split Store',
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

/**
 * The invoice of 10.000 that is paid with 8.000 on the card and with 2.000
 * of the store credit of the customer.
 */
function mixedSaleBody() {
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
    creditAmount: 2,
    payments: [{ method: 'card', amount: 8 }],
  }
}

/** The return of that invoice: the whole of it comes back. */
function mixedReturnBody(returnAgainst: string) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: SHIFT_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Returned Item',
        quantity: -1,
        unitPrice: 10,
        discount: 0,
      },
    ],
    subtotal: -10,
    discount: 0,
    tax: 0,
    total: -10,
    isReturn: true,
    returnAgainst,
    refundAmount: 10,
    refundMethod: 'card',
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

describe('the split of a refund that went back over several ways (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Split Store',
      slug: 'split-store',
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
      name: 'Split Customer',
      // The customer holds 2.000 of store credit: the invoice is paid with
      // it.
      balance: '2.000',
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
    await db.update(schema.customers).set({ balance: '2.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('writes the two shares of the refund, and names the credit of the customer', async () => {
    await openShift()

    const sale = await createSale(salesRequest(mixedSaleBody()))
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()

    const returned = await createSale(salesRequest(mixedReturnBody(saleBody.id), crypto.randomUUID()))
    expect(returned.status).toBe(200)
    const returnBody = await returned.json()

    // The truth of the refund is in its rows: 8.000 on the card and 2.000
    // to the store credit of the customer. The rows are never collapsed
    // into one.
    const refunds = await db
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnBody.id))
    expect(refunds).toHaveLength(2)
    expect(refunds.map((row) => [row.method, row.amount]).sort()).toEqual([
      ['card', '8.000'],
      ['credit', '2.000'],
    ])

    // The header of the return names the credit of the customer: a share
    // went to the credit of the customer, so the header says so.
    const [returnRow] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, returnBody.id))
    expect(returnRow.paymentMethod).toBe('credit')

    // The answer carries the method that was written.
    expect(returnBody.paymentMethod).toBe('credit')

    // The 2.000 went back to the store credit of the customer.
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('2.000')
  })

  it('names both ways the money went back in the list of the sales', async () => {
    await openShift()

    const sale = await createSale(salesRequest(mixedSaleBody()))
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()

    const returned = await createSale(salesRequest(mixedReturnBody(saleBody.id), crypto.randomUUID()))
    expect(returned.status).toBe(200)
    const returnBody = await returned.json()

    const list = await listSales(
      new NextRequest('http://localhost/api/sales?page=1&pageSize=20', { method: 'GET' }),
    )
    expect(list.status).toBe(200)
    const body = (await list.json()) as {
      data: Array<{ id: string; isReturn: boolean; paymentMethod: string; paymentMethods: string[] }>
    }

    const row = body.data.find((entry) => entry.id === returnBody.id)
    expect(row).toBeDefined()
    expect(row?.isReturn).toBe(true)
    // The header of the return is the credit of the customer, and the row
    // names the whole split: the card and the credit of the customer.
    expect(row?.paymentMethod).toBe('credit')
    expect(row?.paymentMethods).toEqual(['card', 'credit'])
  })
})
