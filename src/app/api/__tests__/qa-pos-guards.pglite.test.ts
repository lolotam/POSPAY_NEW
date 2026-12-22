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
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { GET as saleDetail } from '@/app/api/sales/[id]/route'
import { addMoney, subMoney } from '@/lib/money'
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
// Fix round 8: the order of the allocation, the money of a legacy sale in a
// return, the register of another branch and the modifiers of a line.
const MIXED_SALE_ID = '99999999-9999-4999-8999-999999999993'
const LEGACY_CARD_SALE_ID = '99999999-9999-4999-8999-999999999994'
const LEGACY_HEADER_SALE_ID = '99999999-9999-4999-8999-999999999995'
const BRANCH_B_ID = 'b0000000-0000-4000-8000-000000000002'
const WAREHOUSE_B_ID = '33333333-3333-4333-8333-333333333334'
const PROFILE_B_ID = '44444444-4444-4444-8444-444444444445'
// A second register of the first branch, on the same stock location.
const PROFILE_OTHER_ID = '44444444-4444-4444-8444-444444444446'
const MODIFIER_GROUP_ID = '12121212-1212-4121-8121-121212121212'
const MODIFIER_ID = '13131313-1313-4131-8131-131313131313'
// Fix round 9: the refusals of the modifiers of a line are never lost.
const ITEM_B_ID = '77777777-7777-4777-8777-777777777772'
// The finding of the review of PR #132: an item of the catalogue that may be
// weighed, sold by the POS as one unit whose price is the price of the
// kilogram multiplied by the weight.
const WEIGHABLE_ITEM_ID = '77777777-7777-4777-8777-777777777773'
const MODIFIER_GROUP_LIMITED_ID = '12121212-1212-4121-8121-121212121213'
const MODIFIER_GROUP_OTHER_ID = '12121212-1212-4121-8121-121212121214'
const MODIFIER_A_ID = '13131313-1313-4131-8131-131313131314'
const MODIFIER_B_ID = '13131313-1313-4131-8131-131313131315'
const MODIFIER_INACTIVE_ID = '13131313-1313-4131-8131-131313131316'
const MODIFIER_OTHER_ITEM_ID = '13131313-1313-4131-8131-131313131317'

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

function salesRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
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

/** The number of sales the tenant has. */
async function countSales() {
  const rows = await db
    .select({ id: schema.sales.id })
    .from(schema.sales)
    .where(eq(schema.sales.tenantId, TENANT_ID))
  return rows.length
}

/** The number of rows of a table of the tenant. */
async function countRows(
  table:
    | typeof schema.sales
    | typeof schema.payments
    | typeof schema.stockMovements
    | typeof schema.glEntries
) {
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(eq(table.tenantId, TENANT_ID))
  return rows.length
}

/**
 * The sales, the tenders, the movements of the stock and the lines of the
 * ledger of the tenant: a refusal writes none of them.
 */
async function countEffects() {
  return {
    sales: await countRows(schema.sales),
    payments: await countRows(schema.payments),
    stockMovements: await countRows(schema.stockMovements),
    glEntries: await countRows(schema.glEntries),
  }
}

/** The number of the shifts the tests open, so every shift has its own id. */
let shiftNumber = 0

/**
 * An open shift of the cashier: the cash of a sale needs a drawer (owner
 * decision A of 2026-12-11) and the cash of a later collection needs the
 * drawer of the collector (owner decision B of 2026-12-11).
 *
 * The shift carries the register and the stock location of its branch: a
 * shift is the register the sale happens at.
 */
async function openShiftFor(
  options: {
    userId?: string
    branchId?: string
    posProfileId?: string
    warehouseId?: string
  } = {},
): Promise<string> {
  const branchId = options.branchId ?? BRANCH_ID
  shiftNumber += 1
  const id = `55555555-5555-4555-8555-5555555555${shiftNumber
    .toString(16)
    .padStart(2, '0')}`
  await db.insert(schema.posOpeningEntries).values({
    id,
    tenantId: TENANT_ID,
    branchId,
    entryNumber: `OPEN-${String(shiftNumber).padStart(6, '0')}`,
    posProfileId:
      options.posProfileId ??
      (branchId === BRANCH_ID ? POS_PROFILE_ID : PROFILE_B_ID),
    userId: options.userId ?? USER_ID,
    warehouseId:
      options.warehouseId ??
      (branchId === BRANCH_ID ? WAREHOUSE_ID : WAREHOUSE_B_ID),
    status: 'open',
    openingTime: new Date('2026-12-01T08:00:00Z'),
  })
  return id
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
    await db.insert(schema.items).values({
      id: ITEM_B_ID,
      tenantId: TENANT_ID,
      name: 'Other Item',
      sku: 'GRD-2',
      sellingPrice: '5.000',
      costPrice: '1.000',
      trackStock: false,
      trackSerialNumbers: false,
    })
    await db.insert(schema.items).values({
      id: WEIGHABLE_ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Weighed Item',
      sku: 'GRD-3',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
      isWeighable: true,
    })
    // Fix round 9: a group that allows one modifier, a modifier that is not
    // active, and a modifier of another item.
    await db.insert(schema.modifierGroups).values([
      {
        id: MODIFIER_GROUP_LIMITED_ID,
        tenantId: TENANT_ID,
        name: 'One extra',
        maxSelections: 1,
        isActive: true,
      },
      {
        id: MODIFIER_GROUP_OTHER_ID,
        tenantId: TENANT_ID,
        name: 'Extras of the other item',
        maxSelections: null,
        isActive: true,
      },
    ])
    await db.insert(schema.modifiers).values([
      {
        id: MODIFIER_A_ID,
        tenantId: TENANT_ID,
        groupId: MODIFIER_GROUP_LIMITED_ID,
        name: 'Extra Cheese',
        price: '0.500',
        isActive: true,
      },
      {
        id: MODIFIER_B_ID,
        tenantId: TENANT_ID,
        groupId: MODIFIER_GROUP_LIMITED_ID,
        name: 'Extra Bacon',
        price: '0.500',
        isActive: true,
      },
      {
        id: MODIFIER_INACTIVE_ID,
        tenantId: TENANT_ID,
        groupId: MODIFIER_GROUP_LIMITED_ID,
        name: 'Extra Sauce',
        price: '0.500',
        isActive: false,
      },
      {
        id: MODIFIER_OTHER_ITEM_ID,
        tenantId: TENANT_ID,
        groupId: MODIFIER_GROUP_OTHER_ID,
        name: 'Extra of the other item',
        price: '0.500',
        isActive: true,
      },
    ])
    await db.insert(schema.modifierGroupItems).values([
      {
        tenantId: TENANT_ID,
        modifierGroupId: MODIFIER_GROUP_LIMITED_ID,
        itemId: ITEM_ID,
      },
      {
        tenantId: TENANT_ID,
        modifierGroupId: MODIFIER_GROUP_OTHER_ID,
        itemId: ITEM_B_ID,
      },
    ])
    await db.insert(schema.warehouseStock).values([
      {
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        currentStock: '100.000',
        minStock: '0',
      },
      {
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: WEIGHABLE_ITEM_ID,
        currentStock: '100.000',
        minStock: '0',
      },
    ])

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
    await db.delete(schema.refunds)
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

  // â”€â”€â”€ QA-014: the rules of the register â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  it('refuses a price the register does not allow (QA-014)', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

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
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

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
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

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
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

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

  // â”€â”€â”€ QA-015: the cash needs a shift â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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

  it('refuses a cash sale of a company that never opened a shift (QA-015, decision A)', async () => {
    // The company never opened a shift: the cash of the sale has no drawer
    // to land in, and the branch that never opened one is not an exception
    // any more (owner decision A of 2026-12-11).
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10 })),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    // The refusal writes no sale, no tender, no movement of the stock and
    // no line of the ledger.
    expect(await countEffects()).toEqual(before)
  })

  // â”€â”€â”€ QA-028: the shifts of the colleagues â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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

  // â”€â”€â”€ Station 3.4, fix round 7: the money of a legacy sale â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  it('does not let a legacy sale be collected twice (fix round 7)', async () => {
    // The collector opens a shift: the cash of the collection needs a
    // drawer (owner decision B of 2026-12-11).
    await openShiftFor()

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

    // The 4.000 the customer paid before were only known from the header of
    // the sale. The first collection materialises them as a payment row, so
    // the 10.000 are read from the payment rows and never from the header.
    const allocations = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      LEGACY_SALE_ID,
      'KWD',
    )
    expect(allocations.directPaid).toBe('10.000')
    expect(allocations.legacyHeaderPaid).toBe('0.000')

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
    // The collector opens a shift: the cash of the collection needs a
    // drawer (owner decision B of 2026-12-11).
    await openShiftFor()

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
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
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
  /**
   * The credit of the receivable account of the ledger.
   */
  async function receivableCredit(): Promise<string> {
    const rows = await db
      .select({ credit: schema.glEntries.credit })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.accountId, ACCOUNTS.receivable))
    return rows.reduce(
      (total, row) => addMoney(total, String(row.credit ?? 0), 'KWD'),
      '0.000',
    )
  }

  // ─── Fix round 8: one order of the allocation everywhere ─────────────

  it('settles the invoice with the store credit of the customer first (fix round 8)', async () => {
    // The collector opens a shift: the cash of the collection needs a
    // drawer (owner decision B of 2026-12-11).
    await openShiftFor()

    // An invoice of 6.000 that the customer pays with 5.000 in cash and
    // 3.000 of the store credit of the customer. The store credit settles
    // the invoice first: 3.000 of it, and 3.000 of the cash. The 2.000 of
    // cash that are over are credited to the customer.
    await db.insert(schema.sales).values({
      id: MIXED_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-MIXED-1',
      subtotal: '6.000',
      total: '6.000',
      paidAmount: '0.000',
      status: 'pending',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })
    await db
      .update(schema.customers)
      .set({ balance: '3.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID))

    const receivableBefore = await receivableCredit()

    const res = await addPayment(
      paymentRequest(MIXED_SALE_ID, {
        amount: 5,
        method: 'cash',
        creditAmount: 3,
        addOverpaymentToCredit: true,
      }),
      { params: Promise.resolve({ id: MIXED_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, MIXED_SALE_ID))
    const cash = rows.find((row) => row.method === 'cash')!
    const credit = rows.find((row) => row.method === 'credit')!

    // The store credit settles the invoice first.
    expect(credit.appliedAmount).toBe('3.000')
    expect(cash.appliedAmount).toBe('3.000')
    // The receipt keeps the gross amount of the cash for the audit.
    expect(cash.amount).toBe('5.000')
    expect(credit.amount).toBe('3.000')

    // The ledger books the very same two amounts: the receivable of the
    // invoice goes down by 6.000.
    expect(subMoney(await receivableCredit(), receivableBefore, 'KWD')).toBe('6.000')

    // The store credit of the customer: 3.000 were used and 2.000 were
    // credited back.
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('2.000')
  })

  it('keeps the method of the legacy money of a sale in the tenders of a return (fix round 8)', async () => {
    // A sale that was paid 4.000 in cash before the tenders existed, and
    // that is collected 6.000 with the card.
    await db.insert(schema.sales).values({
      id: LEGACY_CARD_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-LEGACY-2',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      customerId: null,
      createdBy: USER_ID,
    })
    await db.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: LEGACY_CARD_SALE_ID,
      itemId: ITEM_ID,
      itemName: 'Guarded Item',
      quantity: '1.000',
      unitPrice: '10.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '10.000',
    })

    const collected = await addPayment(
      paymentRequest(LEGACY_CARD_SALE_ID, { amount: 6, method: 'card' }),
      { params: Promise.resolve({ id: LEGACY_CARD_SALE_ID }) },
    )
    expect(collected.status).toBe(200)

    // The screen of the sale: the 4.000 that were paid before the tenders
    // existed are a tender of the sale, on the method they were paid on.
    const detail = await saleDetail(
      new NextRequest(`http://localhost/api/sales/${LEGACY_CARD_SALE_ID}`),
      { params: Promise.resolve({ id: LEGACY_CARD_SALE_ID }) },
    )
    expect(detail.status).toBe(200)
    const body = await detail.json()
    expect(
      body.refundableTenders.map((tender: { method: string; refundable: string }) => ({
        method: tender.method,
        refundable: tender.refundable,
      })),
    ).toEqual([
      { method: 'cash', refundable: '4.000' },
      { method: 'card', refundable: '6.000' },
    ])
    expect(body.refundableMoneyTotal).toBe('10.000')

    // And the return of the whole invoice is paid back in money: it does
    // not go to a store credit that a walk-in customer does not have.
    const returned = await createSale(
      salesRequest({
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          { itemId: ITEM_ID, name: 'Guarded Item', quantity: -1, unitPrice: 10 },
        ],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        isReturn: true,
        returnAgainst: LEGACY_CARD_SALE_ID,
        refundAmount: 10,
        refundMethod: 'cash',
        refundTenders: [
          { method: 'cash', amount: 4 },
          { method: 'card', amount: 6 },
        ],
      }, crypto.randomUUID()),
    )
    expect(returned.status).toBe(200)
  })

  it('counts the money of a legacy sale once in the tenders of a return (fix round 8)', async () => {
    // A sale that was paid before the tenders existed: 4.000 in cash on the
    // header of the sale, and no payment row at all.
    await db.insert(schema.sales).values({
      id: LEGACY_HEADER_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-LEGACY-3',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      createdBy: USER_ID,
    })

    const detail = await saleDetail(
      new NextRequest(`http://localhost/api/sales/${LEGACY_HEADER_SALE_ID}`),
      { params: Promise.resolve({ id: LEGACY_HEADER_SALE_ID }) },
    )
    expect(detail.status).toBe(200)
    const body = await detail.json()

    // The money of the legacy sale is one tender of 4.000 and not two: the
    // plan turns the payment rows into the tenders of the sale once.
    expect(
      body.refundableTenders.map((tender: { method: string; refundable: string }) => ({
        method: tender.method,
        refundable: tender.refundable,
      })),
    ).toEqual([{ method: 'cash', refundable: '4.000' }])
    expect(body.refundableMoneyTotal).toBe('4.000')
  })

  it('never lets the register of another branch rule a sale (fix round 8)', async () => {
    // A second branch with a register that forbids the cashier to change
    // the price, and the register of the branch is the default one of the
    // cashier.
    await db.insert(schema.branches).values({
      id: BRANCH_B_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Second',
      code: 'SECOND',
      isDefault: false,
      isActive: true,
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_B_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_B_ID,
      name: 'Second',
      code: 'SECOND',
      isDefault: false,
    })
    await db.insert(schema.posProfiles).values({
      id: PROFILE_B_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_B_ID,
      name: 'Second POS',
      warehouseId: WAREHOUSE_B_ID,
      allowRateChange: false,
      allowDiscountChange: false,
      maxDiscountPercent: '0',
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: PROFILE_B_ID,
      userId: USER_ID,
      isDefault: true,
    })

    // The cashier opens a shift in each branch: the cash of a sale needs
    // a drawer (owner decision A of 2026-12-11), and every sale names
    // the shift it happens at.
    const shiftA = await openShiftFor({ branchId: BRANCH_ID })
    const shiftB = await openShiftFor({ branchId: BRANCH_B_ID })

    // The sale happens in the first branch: the register of that branch
    // rules it, and it allows the cashier to change the price.
    const res = await createSale(
      salesRequest({
        ...saleBody({ unitPrice: 12, total: 12 }),
        posOpeningEntryId: shiftA,
      }),
    )
    expect(res.status).toBe(200)

    // The sale happens in the second branch: the register of that branch
    // rules it, and it forbids the cashier to change the price.
    const other = await createSale(
      salesRequest({
        ...saleBody({ unitPrice: 12, total: 12 }),
        warehouseId: WAREHOUSE_B_ID,
        posOpeningEntryId: shiftB,
      }),
    )
    expect(other.status).toBe(403)
    const otherBody = await other.json()
    expect(otherBody.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('asks the shift of the branch of the sale and not the shift of another branch (fix round 8)', async () => {
    // The second branch works with shifts: it has one, and it is closed.
    await db
      .insert(schema.branches)
      .values({
        id: BRANCH_B_ID,
        tenantId: TENANT_ID,
        activityId: BRANCH_ID,
        name: 'Second',
        code: 'SECOND',
        isDefault: false,
        isActive: true,
      })
      .onConflictDoNothing()
    await db
      .insert(schema.warehouses)
      .values({
        id: WAREHOUSE_B_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_B_ID,
        name: 'Second',
        code: 'SECOND',
        isDefault: false,
      })
      .onConflictDoNothing()
    await db
      .insert(schema.posProfiles)
      .values({
        id: PROFILE_B_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_B_ID,
        name: 'Second POS',
        warehouseId: WAREHOUSE_B_ID,
        allowRateChange: true,
        allowDiscountChange: true,
        maxDiscountPercent: '100',
      })
      .onConflictDoNothing()
    await db.insert(schema.posOpeningEntries).values({
      tenantId: TENANT_ID,
      branchId: BRANCH_B_ID,
      entryNumber: 'CLOSED-B-000001',
      posProfileId: PROFILE_B_ID,
      userId: COLLEAGUE_ID,
      warehouseId: WAREHOUSE_B_ID,
      status: 'closed',
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })

    // The cashier opens a shift in the first branch: the cash of a sale
    // needs a drawer (owner decision A of 2026-12-11).
    const shiftA = await openShiftFor({ branchId: BRANCH_ID })

    // The sale happens in the first branch: the shift of the second branch
    // does not rule it.
    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10 })),
    )
    expect(res.status).toBe(200)

    // The cashier closes the shift of the first branch.
    await db
      .update(schema.posOpeningEntries)
      .set({ status: 'closed' })
      .where(eq(schema.posOpeningEntries.id, shiftA))

    // The sale happens in the second branch: the shift of that branch rules
    // it, and the cashier has no open shift there.
    const other = await createSale(
      salesRequest({
        ...saleBody({ unitPrice: 10, total: 10 }),
        warehouseId: WAREHOUSE_B_ID,
      }),
    )
    expect(other.status).toBe(400)
    const body = await other.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')
  })

  it('never lets an inactive register rule a sale (fix round 8)', async () => {
    // The register of the cashier is deactivated and forbids the price
    // change: a register that is not active rules nothing, so the sale may
    // change the price.
    await db
      .update(schema.posProfiles)
      .set({ status: 'inactive', allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    // The cashier works on a second register of the branch, and the shift
    // of the sale is on that one: a shift needs a register that is active
    // (owner decision A of 2026-12-11).
    await db.insert(schema.posProfiles).values({
      id: PROFILE_OTHER_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Other POS',
      warehouseId: WAREHOUSE_ID,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: PROFILE_OTHER_ID,
      userId: USER_ID,
    })
    await openShiftFor({ posProfileId: PROFILE_OTHER_ID })

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 12, total: 12 })),
    )
    expect(res.status).toBe(200)

    await db
      .update(schema.posProfiles)
      .set({ status: 'active', allowRateChange: true })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))
  })

  it('lets a restaurant sale pay for its modifiers when the register forbids a price change (fix round 8)', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

    // The register of the cashier forbids the price change.
    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    // A modifier of the item, priced by the database.
    await db.insert(schema.modifierGroups).values({
      id: MODIFIER_GROUP_ID,
      tenantId: TENANT_ID,
      name: 'Extras',
      isActive: true,
    })
    await db.insert(schema.modifiers).values({
      id: MODIFIER_ID,
      tenantId: TENANT_ID,
      groupId: MODIFIER_GROUP_ID,
      name: 'Extra Cheese',
      price: '0.500',
      isActive: true,
    })
    await db.insert(schema.modifierGroupItems).values({
      tenantId: TENANT_ID,
      modifierGroupId: MODIFIER_GROUP_ID,
      itemId: ITEM_ID,
    })

    // The price of the line is the price of the item plus the price of the
    // modifier: the cashier did not change the price.
    const res = await createSale(
      salesRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Guarded Item',
            quantity: 1,
            unitPrice: 10.5,
            discount: 0,
            modifiers: [{ id: MODIFIER_ID }],
          },
        ],
        subtotal: 10.5,
        discount: 0,
        tax: 0,
        total: 10.5,
        payments: [{ method: 'cash', amount: 10.5 }],
      }),
    )
    expect(res.status).toBe(200)

    // A price that is not the price of the item and of its modifiers is
    // still refused.
    const other = await createSale(
      salesRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Guarded Item',
            quantity: 1,
            unitPrice: 11.5,
            discount: 0,
            modifiers: [{ id: MODIFIER_ID }],
          },
        ],
        subtotal: 11.5,
        discount: 0,
        tax: 0,
        total: 11.5,
        payments: [{ method: 'cash', amount: 11.5 }],
      }),
    )
    expect(other.status).toBe(403)
    const otherBody = await other.json()
    expect(otherBody.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  // Fix round 9: the refusal of a line that carries modifiers is never
  // lost, and it writes no sale.

  it('refuses a cart line with too many modifiers of the same group (fix round 9)', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

    // The group allows one modifier, and the line sends two of them: the
    // refusal of the line is kept, and the line is not sold.
    const salesBefore = await countSales()

    const res = await createSale(
      salesRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Guarded Item',
            quantity: 1,
            unitPrice: 11,
            discount: 0,
            modifiers: [{ id: MODIFIER_A_ID }, { id: MODIFIER_B_ID }],
          },
        ],
        subtotal: 11,
        discount: 0,
        tax: 0,
        total: 11,
        payments: [{ method: 'cash', amount: 11 }],
      }),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('MODIFIER_SELECTION_INVALID')
    // The refusal writes no sale.
    expect(await countSales()).toBe(salesBefore)
  })

  it('refuses a cart line with a modifier that does not belong to the item of the line (fix round 9)', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

    // The modifier belongs to the group of another item: the line may not
    // carry it, and it is refused instead of being dropped silently.
    const salesBefore = await countSales()

    const res = await createSale(
      salesRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Guarded Item',
            quantity: 1,
            unitPrice: 10,
            discount: 0,
            modifiers: [{ id: MODIFIER_OTHER_ITEM_ID }],
          },
        ],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        payments: [{ method: 'cash', amount: 10 }],
      }),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('MODIFIER_SELECTION_INVALID')
    // The refusal writes no sale.
    expect(await countSales()).toBe(salesBefore)
  })

  it('refuses a cart line with a modifier that is not active (fix round 9)', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

    // The modifier is not active: the cashier may not choose it, and the
    // line that carries it is refused.
    const salesBefore = await countSales()

    const res = await createSale(
      salesRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Guarded Item',
            quantity: 1,
            unitPrice: 10,
            discount: 0,
            modifiers: [{ id: MODIFIER_INACTIVE_ID }],
          },
        ],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        payments: [{ method: 'cash', amount: 10 }],
      }),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('MODIFIER_SELECTION_INVALID')
    // The refusal writes no sale.
    expect(await countSales()).toBe(salesBefore)
  })

  // ─── PR #132: a weighed line of a register that forbids a price change ──

  /** The request of a sale of one weighed line. */
  function weighedBody(options: {
    itemId?: string
    weight: number
    unitPrice: number
  }) {
    return {
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: options.itemId ?? WEIGHABLE_ITEM_ID,
          name: 'Weighed Item',
          quantity: 1,
          unitPrice: options.unitPrice,
          discount: 0,
          weight: options.weight,
        },
      ],
      subtotal: options.unitPrice,
      discount: 0,
      tax: 0,
      total: options.unitPrice,
      payments: [{ method: 'cash', amount: options.unitPrice }],
    }
  }

  it.each([
    { weight: 0.5, unitPrice: 5 },
    { weight: 1, unitPrice: 10 },
    { weight: 1.25, unitPrice: 12.5 },
  ])(
    'sells $weight kg of a weighable item of 10.000 KWD when the register forbids a price change',
    async ({ weight, unitPrice }) => {
      // The cashier opens a shift: the cash of the sale needs a drawer
      // (owner decision A of 2026-12-11).
      await openShiftFor()

      await db
        .update(schema.posProfiles)
        .set({ allowRateChange: false })
        .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

      const res = await createSale(salesRequest(weighedBody({ weight, unitPrice })))

      expect(res.status).toBe(200)
    },
  )

  it('refuses a weighed line whose price is not the weighted price of the catalogue', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    // 0.5 kg of an item of 10.000 KWD is 5.000: 4.000 is a price change.
    const res = await createSale(
      salesRequest(weighedBody({ weight: 0.5, unitPrice: 4 })),
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('never lets a weight on an item that is not weighed bypass the check', async () => {
    // The cashier opens a shift: the cash of the sale needs a drawer
    // (owner decision A of 2026-12-11).
    await openShiftFor()

    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    // The item of the catalogue is not weighed: the weight of the request
    // changes nothing, and 5.000 is not the 10.000 of the catalogue.
    const res = await createSale(
      salesRequest(weighedBody({ itemId: ITEM_ID, weight: 0.5, unitPrice: 5 })),
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('refuses a weight that carries more than three decimals', async () => {
    await db
      .update(schema.posProfiles)
      .set({ allowRateChange: false })
      .where(eq(schema.posProfiles.id, POS_PROFILE_ID))

    const res = await createSale(
      salesRequest(weighedBody({ weight: 0.5005, unitPrice: 5.005 })),
    )

    expect(res.status).toBe(400)
  })
})
