/** @jest-environment node */

/**
 * The guards of the register (QA-014, QA-015, QA-028) and the money of a
 * legacy sale (station 3.4, fix round 7).
 *
 * The rules of the register are enforced by the server: the screen hides the
 * controls the register forbids, but the screen is not the rule. The cash of
 * a company that works with shifts is counted in the drawer of a shift. The
 * shifts of the colleagues are the shifts of the manager.
 *
 * A sale that was paid before the tenders existed keeps its money on the
 * header of the sale: the first collection of such a sale may not make that
 * money disappear, or the customer collects it twice.
 */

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
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { GET as listOpeningEntries } from '@/app/api/pos-opening-entries/route'
import { readSalePaymentAllocations } from '@/lib/sales/outstanding'
import { COMPANY_SCOPE } from '@/lib/branches/scope'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const COLLEAGUE_ID = '22222222-2222-4222-8222-222222222223'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const LEGACY_SALE_ID = '99999999-9999-4999-8999-999999999991'
const PARTLY_PAID_SALE_ID = '99999999-9999-4999-8999-999999999992'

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

function buildSession(role: 'owner' | 'manager' | 'cashier' = 'owner') {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'guards-store',
      tenantName: 'Guards Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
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

function salesRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function paymentRequest(saleId: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function saleBody(options: {
  unitPrice: number
  lineDiscount?: number
  headerDiscount?: number
  total: number
  method?: string
}) {
  const lineDiscount = options.lineDiscount ?? 0
  const headerDiscount = options.headerDiscount ?? 0
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Guarded Item',
        quantity: 1,
        unitPrice: options.unitPrice,
        discount: lineDiscount,
      },
    ],
    subtotal: options.unitPrice - lineDiscount,
    discount: headerDiscount,
    tax: 0,
    total: options.total,
    payments: [{ method: options.method ?? 'cash', amount: options.total }],
  }
}

describe('The guards of the register and the money of a legacy sale (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Guards Store',
      slug: 'guards-store',
      email: 'guards@example.com',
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
    await db.insert(schema.users).values([
      {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'cashier@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Cashier',
        role: 'cashier',
      },
      {
        id: COLLEAGUE_ID,
        tenantId: TENANT_ID,
        email: 'colleague@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Colleague',
        role: 'cashier',
      },
    ])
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
    })
    await db.insert(schema.posProfileUsers).values([
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_ID, userId: USER_ID },
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_ID, userId: COLLEAGUE_ID },
    ])
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Guards Customer',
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
    mockAuthWithCompany.mockResolvedValue(buildSession('owner'))

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
    // The register of the tests: the cashier may change the price and may
    // give a discount of 100%.
    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: true, allowDiscountChange: true, maxDiscountPercent: '100' })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))
  })

  // ─── QA-014: the rules of the register ───────────────────────────────

  it('refuses a price the register does not allow (QA-014)', async () => {
    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 0.002, total: 0.002 })),
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('accepts the price of the catalogue when the register allows the change (QA-014)', async () => {
    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10 })),
    )

    expect(res.status).toBe(200)
  })

  it('refuses a discount the register does not allow (QA-014)', async () => {
    await db
      .update(schema.posProfiles)
      .set({ allowDiscountChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, headerDiscount: 1, total: 9 })),
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('DISCOUNT_NOT_ALLOWED')
  })

  it('refuses a discount over the maximum of the register (QA-014)', async () => {
    await db
      .update(schema.posProfiles)
      .set({ allowDiscountChange: true, maxDiscountPercent: '0' })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, headerDiscount: 1, total: 9 })),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('DISCOUNT_OVER_LIMIT')
  })

  // ─── QA-015: the cash needs a shift ──────────────────────────────────

  it('refuses a cash sale in no shift when the company works with shifts (QA-015)', async () => {
    // The company works with shifts: it has one, and it is closed.
    await db.insert(schema.posOpeningEntries).values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'CLOSED-000001',
      posProfileId: POS_PROFILE_ID,
      userId: COLLEAGUE_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'closed',
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10 })),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')
  })

  it('lets a card sale through in no shift (QA-015)', async () => {
    await db.insert(schema.posOpeningEntries).values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'CLOSED-000002',
      posProfileId: POS_PROFILE_ID,
      userId: COLLEAGUE_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'closed',
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, method: 'card' })),
    )

    expect(res.status).toBe(200)
  })

  it('lets a cash sale of a company without shifts through (QA-015)', async () => {
    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10 })),
    )

    expect(res.status).toBe(200)
  })

  // ─── QA-028: the shifts of the colleagues ─────────────────────────────

  it('shows a cashier only their own shifts, and a manager all of them (QA-028)', async () => {
    await db.insert(schema.posOpeningEntries).values([
      {
        id: '55555555-5555-4555-8555-555555555551',
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        entryNumber: 'OPEN-000001',
        posProfileId: POS_PROFILE_ID,
        userId: USER_ID,
        warehouseId: WAREHOUSE_ID,
        status: 'open',
        openingTime: new Date('2026-12-01T08:00:00Z'),
      },
      {
        id: '55555555-5555-4555-8555-555555555552',
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        entryNumber: 'OPEN-000002',
        posProfileId: POS_PROFILE_ID,
        userId: COLLEAGUE_ID,
        warehouseId: WAREHOUSE_ID,
        status: 'open',
        openingTime: new Date('2026-12-01T08:00:00Z'),
      },
    ])

    mockAuthWithCompany.mockResolvedValue(buildSession('cashier'))
    const cashierRes = await listOpeningEntries(
      new NextRequest('http://localhost/api/pos-opening-entries?status=open'),
    )
    expect(cashierRes.status).toBe(200)
    const cashierShifts = await cashierRes.json()
    expect(cashierShifts).toHaveLength(1)
    expect(cashierShifts[0].userId).toBe(USER_ID)

    mockAuthWithCompany.mockResolvedValue(buildSession('manager'))
    const managerRes = await listOpeningEntries(
      new NextRequest('http://localhost/api/pos-opening-entries?status=open'),
    )
    const managerShifts = await managerRes.json()
    expect(managerShifts).toHaveLength(2)
  })

  // ─── Station 3.4, fix round 7: the money of a legacy sale ─────────────

  it('does not let a legacy sale be collected twice (fix round 7)', async () => {
    // A sale that was paid before the tenders existed: the money of the
    // customer is on the header of the sale, and there is no payment row.
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-LEGACY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      createdBy: USER_ID,
    })

    const first = await addPayment(
      paymentRequest(LEGACY_SALE_ID, { amount: 6, method: 'cash' }),
      { params: Promise.resolve({ id: LEGACY_SALE_ID }) },
    )
    expect(first.status).toBe(200)

    // The header of the sale carries the 4.000 the customer paid before, and
    // the payment row carries the 6.000 of this collection.
    const allocations = await readSalePaymentAllocations(
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      LEGACY_SALE_ID,
      'KWD',
    )
    expect(allocations.directPaid).toBe('6.000')
    expect(allocations.legacyHeaderPaid).toBe('4.000')

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, LEGACY_SALE_ID))
    expect(sale.paidAmount).toBe('10.000')
    expect(sale.status).toBe('completed')

    // The customer may not collect the 4.000 of the header a second time.
    const second = await addPayment(
      paymentRequest(LEGACY_SALE_ID, { amount: 4, method: 'cash' }),
      { params: Promise.resolve({ id: LEGACY_SALE_ID }) },
    )
    expect(second.status).toBe(400)
    const body = await second.json()
    expect(body.error).toContain('already fully paid')
  })

  it('counts only the part of a receipt that settled the invoice (fix round 7)', async () => {
    // An invoice of 4.000 that is collected with 6.000: the 2.000 that are
    // over are credited to the credit of the customer, so they settle
    // nothing of the invoice.
    await db.insert(schema.sales).values({
      id: PARTLY_PAID_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-OVER-1',
      subtotal: '4.000',
      total: '4.000',
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: 'pending',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })

    const res = await addPayment(
      paymentRequest(PARTLY_PAID_SALE_ID, {
        amount: 6,
        method: 'cash',
        addOverpaymentToCredit: true,
      }),
      { params: Promise.resolve({ id: PARTLY_PAID_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    // The receipt keeps the gross amount of 6.000 for the audit, and the
    // share that settled the invoice is stored beside it.
    const [payment] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, PARTLY_PAID_SALE_ID))
    expect(payment.amount).toBe('6.000')
    expect(payment.appliedAmount).toBe('4.000')

    // The invoice is settled with 4.000, not with 6.000.
    const allocations = await readSalePaymentAllocations(
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      PARTLY_PAID_SALE_ID,
      'KWD',
    )
    expect(allocations.directPaid).toBe('4.000')

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, PARTLY_PAID_SALE_ID))
    expect(sale.paidAmount).toBe('4.000')
  })
})
