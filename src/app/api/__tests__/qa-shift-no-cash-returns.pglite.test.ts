/** @jest-environment node */

/**
 * The cash guard and the returns (station QA, `no_cash_and_returns`).
 *
 * A sale that takes no cash needs no shift: a card sale and a sale on the
 * account of a customer are money of nobody's drawer.
 *
 * A cash line of zero is not money either. The screen leaves such a line
 * behind, so the server reads it as zero: it asks for no shift. A line of
 * zero that the client sends on purpose is still refused by the validation of
 * a positive amount, because a tender of zero is not a tender.
 *
 * A cash refund still has to fit the cash that is in the drawer of the shift
 * the refund happens in, and an invoice that has an active return still
 * cannot be voided.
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
import { PUT as voidSale } from '@/app/api/sales/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'
const LEGACY_SALE_ID = '99999999-9999-4999-8999-999999999991'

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
      tenantSlug: 'nocash-store',
      tenantName: 'No Cash Store',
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

function voidRequest(saleId: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ voidReason: 'A mistake of the cashier' }),
  })
}

/** The body of a sale of one line. */
function saleBody(options: {
  unitPrice: number
  total: number
  payments?: Array<{ method: string; amount: number }>
  paymentMethod?: string
  amountPaid?: number
}) {
  const body: Record<string, unknown> = {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Guarded Item',
        quantity: 1,
        unitPrice: options.unitPrice,
        discount: 0,
      },
    ],
    subtotal: options.unitPrice,
    discount: 0,
    tax: 0,
    total: options.total,
  }
  if (options.paymentMethod) body.paymentMethod = options.paymentMethod
  if (options.amountPaid !== undefined) body.amountPaid = options.amountPaid
  if (options.payments) body.payments = options.payments
  return body
}

/** The body of a return of one line against an invoice. */
function returnBody(options: {
  returnAgainst: string
  refundAmount: number
  refundTenders: Array<{ method: string; amount: number }>
  posOpeningEntryId?: string
}) {
  const body: Record<string, unknown> = {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Guarded Item',
        quantity: -1,
        unitPrice: options.refundAmount,
        discount: 0,
      },
    ],
    subtotal: options.refundAmount,
    discount: 0,
    tax: 0,
    total: options.refundAmount,
    isReturn: true,
    returnAgainst: options.returnAgainst,
    refundAmount: options.refundAmount,
    refundMethod: 'cash',
    refundTenders: options.refundTenders,
  }
  if (options.posOpeningEntryId) body.posOpeningEntryId = options.posOpeningEntryId
  return body
}

async function countSales() {
  const rows = await db
    .select({ id: schema.sales.id })
    .from(schema.sales)
    .where(eq(schema.sales.tenantId, TENANT_ID))
  return rows.length
}

describe('The cash guard leaves the sales that take no cash alone (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'No Cash Store',
      slug: 'nocash-store',
      email: 'nocash@example.com',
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
      role: 'cashier',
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
      name: 'No Cash Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Guarded Item',
      sku: 'GRD-1',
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
  })

  it('lets a card-only sale through in no shift', async () => {
    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, payments: [{ method: 'card', amount: 10 }] })),
    )

    expect(res.status).toBe(200)
  })

  it('lets a sale on the account of a customer through in no shift', async () => {
    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, paymentMethod: 'credit' })),
    )

    expect(res.status).toBe(200)

    // Nothing was paid, so the invoice is still owed.
    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, TENANT_ID))
    expect(sale.paidAmount).toBe('0.000')
  })

  it('refuses a split row of zero with the validation of a positive amount', async () => {
    const before = await countSales()

    const res = await createSale(
      salesRequest(
        saleBody({
          unitPrice: 10,
          total: 10,
          payments: [
            { method: 'card', amount: 10 },
            { method: 'cash', amount: 0 },
          ],
        }),
      ),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(JSON.stringify(body)).toContain('greater than zero')

    // The refusal writes no sale.
    expect(await countSales()).toBe(before)
  })

  it('asks for no shift when the cash of the sale is zero', async () => {
    // The screen leaves a cash line of zero behind when the customer pays
    // with the card only. The legacy shape carries the money on
    // `amountPaid`, and zero is not money.
    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, paymentMethod: 'cash', amountPaid: 0 })),
    )

    expect(res.status).toBe(200)
  })

  it('keeps the drawer limit of a cash refund', async () => {
    // The shift is open with no cash in it.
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

    // A sale that was paid before the tenders existed: the cash of the
    // customer is on the header of the sale and in no drawer.
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-LEGACY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'completed',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })
    await db.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: LEGACY_SALE_ID,
      itemId: ITEM_ID,
      itemName: 'Guarded Item',
      quantity: '1.000',
      unitPrice: '10.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '10.000',
    })

    const before = await countSales()

    const res = await createSale(
      salesRequest(
        returnBody({
          returnAgainst: LEGACY_SALE_ID,
          refundAmount: 10,
          refundTenders: [{ method: 'cash', amount: 10 }],
          posOpeningEntryId: SHIFT_ID,
        }), crypto.randomUUID(),
      ),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('REFUND_CASH_EXCEEDS_DRAWER')
    expect(body.availableCash).toBe('0.000')
    expect(body.requestedCash).toBe('10.000')

    // The refusal writes no return.
    expect(await countSales()).toBe(before)
  })

  it('lets a cash refund that fits the drawer of the shift through', async () => {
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
      openingAmount: '10.000',
    })

    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-LEGACY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'completed',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })
    await db.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: LEGACY_SALE_ID,
      itemId: ITEM_ID,
      itemName: 'Guarded Item',
      quantity: '1.000',
      unitPrice: '10.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '10.000',
    })

    const res = await createSale(
      salesRequest(
        returnBody({
          returnAgainst: LEGACY_SALE_ID,
          refundAmount: 10,
          refundTenders: [{ method: 'cash', amount: 10 }],
          posOpeningEntryId: SHIFT_ID,
        }), crypto.randomUUID(),
      ),
    )

    expect(res.status).toBe(200)
  })

  it('keeps the refusal of the void of an invoice that has an active return', async () => {
    // The sale is paid with the card, so it needs no shift.
    const sale = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, payments: [{ method: 'card', amount: 10 }] })),
    )
    expect(sale.status).toBe(200)
    const saleBodyJson = await sale.json()

    const returned = await createSale(
      salesRequest(
        returnBody({
          returnAgainst: saleBodyJson.id,
          refundAmount: 10,
          refundTenders: [{ method: 'card', amount: 10 }],
        }), crypto.randomUUID(),
      ),
    )
    expect(returned.status).toBe(200)

    // The invoice has an active return: it cannot be voided.
    const voided = await voidSale(voidRequest(saleBodyJson.id), {
      params: Promise.resolve({ id: saleBodyJson.id }),
    })
    expect(voided.status).toBe(409)
    const voidBody = await voided.json()
    expect(voidBody.code).toBe('SALE_HAS_ACTIVE_RETURN')
  })
})
