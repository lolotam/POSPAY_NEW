/** @jest-environment node */

/**
 * The cash of a sale needs the open shift of the cashier (station QA, owner
 * decision A of 2026-12-11).
 *
 * A branch that never opened a shift is not an exception any more: its first
 * sale follows the same rule as every other sale, because the cash of that
 * first sale would otherwise be money that no drawer holds.
 *
 * The refusals write nothing: no sale, no stock movement, no tender row and
 * no line in the ledger.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and,eq } from 'drizzle-orm'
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

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_B_ID = 'b0000000-0000-4000-8000-000000000002'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const COLLEAGUE_ID = '22222222-2222-4222-8222-222222222223'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const WAREHOUSE_B_ID = '33333333-3333-4333-8333-333333333334'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const POS_PROFILE_B_ID = '44444444-4444-4444-8444-444444444445'
const POS_PROFILE_OTHER_ID = '44444444-4444-4444-8444-444444444446'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'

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
      tenantSlug: 'shift-store',
      tenantName: 'Shift Store',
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

/**
 * The body of a cash sale of one line.
 *
 * The legacy shape carries no `paymentMethod` at all: the server resolves the
 * method to cash (the legacy default), so the sale takes cash and needs a
 * shift.
 */
function saleBody(options: {
  unitPrice: number
  total: number
  payments?: Array<{ method: string; amount: number; reference?: string }>
  warehouseId?: string
  posOpeningEntryId?: string
  legacy?: boolean
}) {
  const body: Record<string, unknown> = {
    customerId: CUSTOMER_ID,
    warehouseId: options.warehouseId ?? WAREHOUSE_ID,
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
  if (options.posOpeningEntryId) body.posOpeningEntryId = options.posOpeningEntryId
  if (options.legacy) {
    // The legacy shape: the method is not named and the money is on
    // `amountPaid`.
    body.amountPaid = options.total
    return body
  }
  body.payments = options.payments ?? [{ method: 'cash', amount: options.total }]
  return body
}

/** The number of rows of a table of the tenant. */
async function countRows(table: typeof schema.sales | typeof schema.payments | typeof schema.glEntries | typeof schema.stockMovements) {
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(eq(table.tenantId, TENANT_ID))
  return rows.length
}

/** The number of sales, tenders, stock movements and ledger lines. */
async function countEffects() {
  return {
    sales: await countRows(schema.sales),
    payments: await countRows(schema.payments),
    stockMovements: await countRows(schema.stockMovements),
    glEntries: await countRows(schema.glEntries),
  }
}

/** An open shift of the cashier in the first branch. */
async function seedOpenShift(options: {
  id?: string
  userId?: string
  branchId?: string
  posProfileId?: string
  warehouseId?: string
  status?: 'open' | 'closed' | 'cancelled'
  entryNumber?: string
} = {}) {
  const id = options.id ?? '55555555-5555-4555-8555-555555555501'
  await db.insert(schema.posOpeningEntries).values({
    id,
    tenantId: TENANT_ID,
    branchId: options.branchId ?? BRANCH_ID,
    entryNumber: options.entryNumber ?? 'OPEN-000001',
    posProfileId: options.posProfileId ?? POS_PROFILE_ID,
    userId: options.userId ?? USER_ID,
    warehouseId: options.warehouseId ?? WAREHOUSE_ID,
    status: options.status ?? 'open',
    openingTime: new Date('2026-12-01T08:00:00Z'),
  })
  return id
}

describe('The cash of a sale needs the open shift of the cashier (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Shift Store',
      slug: 'shift-store',
      email: 'shift@example.com',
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
    await db.insert(schema.branches).values([
      {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: BRANCH_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B_ID,
        tenantId: TENANT_ID,
        activityId: BRANCH_ID,
        name: 'Second',
        code: 'SECOND',
        isDefault: false,
        isActive: true,
      },
    ])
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
    await db.insert(schema.warehouses).values([
      {
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
      },
      {
        id: WAREHOUSE_B_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_B_ID,
        name: 'Second',
        code: 'SECOND',
        isDefault: false,
      },
    ])
    await db.insert(schema.posProfiles).values([
      {
        id: POS_PROFILE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main POS',
        warehouseId: WAREHOUSE_ID,
        allowRateChange: true,
        allowDiscountChange: true,
        maxDiscountPercent: '100',
      },
      {
        id: POS_PROFILE_B_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_B_ID,
        name: 'Second POS',
        warehouseId: WAREHOUSE_B_ID,
        allowRateChange: true,
        allowDiscountChange: true,
        maxDiscountPercent: '100',
      },
      {
        // A second register of the first branch, on the same stock location.
        // The cashier does not work on it.
        id: POS_PROFILE_OTHER_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Other POS',
        warehouseId: WAREHOUSE_ID,
        allowRateChange: true,
        allowDiscountChange: true,
        maxDiscountPercent: '100',
      },
    ])
    // The cashier works on the first register only. The register of the second
    // branch belongs to the colleague.
    await db.insert(schema.posProfileUsers).values([
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_ID, userId: USER_ID },
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_B_ID, userId: COLLEAGUE_ID },
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_OTHER_ID, userId: COLLEAGUE_ID },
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
    await db.delete(schema.stockMovements)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
  })

  it('refuses the cash of a branch that never opened a shift (QA-015, decision A)', async () => {
    const before = await countEffects()

    const res = await createSale(salesRequest(saleBody({ unitPrice: 10, total: 10 })))

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    // The refusal writes nothing at all.
    expect(await countEffects()).toEqual(before)
  })

  it('refuses a named shift that is closed and says why (409 SHIFT_NOT_OPEN)', async () => {
    const shiftId = await seedOpenShift({ status: 'closed' })
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: shiftId })),
    )

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.reason).toBe('SHIFT_NOT_OPEN')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a named shift that was cancelled', async () => {
    const shiftId = await seedOpenShift({ status: 'cancelled' })
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: shiftId })),
    )

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.reason).toBe('SHIFT_NOT_OPEN')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a named shift of another cashier', async () => {
    const shiftId = await seedOpenShift({ userId: COLLEAGUE_ID })
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: shiftId })),
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.reason).toBe('CASHIER_NOT_OWNER')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a named shift of a register the cashier does not work on', async () => {
    // The shift is open, it belongs to the cashier and it is on a register of
    // the same branch and the same stock location, but the cashier is not
    // assigned to that register.
    const shiftId = await seedOpenShift({
      id: '55555555-5555-4555-8555-555555555502',
      posProfileId: POS_PROFILE_OTHER_ID,
      entryNumber: 'OPEN-000002',
    })
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: shiftId })),
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.reason).toBe('PROFILE_USER_MISSING')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a named shift whose register works on another stock location', async () => {
    // The shift is open and belongs to the cashier, but the register of that
    // shift works on the stock location of the other branch: the request and
    // the shift do not agree on the money of the drawer.
    const shiftId = await seedOpenShift({
      id: '55555555-5555-4555-8555-555555555504',
      branchId: BRANCH_B_ID,
      posProfileId: POS_PROFILE_B_ID,
      warehouseId: WAREHOUSE_B_ID,
      entryNumber: 'OPEN-000004',
    })
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: shiftId })),
    )

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.reason).toBe('WAREHOUSE_MISMATCH')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a cash sale of a branch the open shift of the cashier does not belong to', async () => {
    // The cashier has an open shift, but in the other branch. The sale is
    // refused: the money of the drawer of the other branch is not the money
    // of this branch.
    await seedOpenShift({
      id: '55555555-5555-4555-8555-555555555503',
      branchId: BRANCH_B_ID,
      posProfileId: POS_PROFILE_B_ID,
      warehouseId: WAREHOUSE_B_ID,
      entryNumber: 'OPEN-000003',
    })
    const before = await countEffects()

    const res = await createSale(salesRequest(saleBody({ unitPrice: 10, total: 10 })))

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.reason).toBe('WAREHOUSE_MISMATCH')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a legacy sale that names no method and takes cash', async () => {
    // The legacy request names no method: the sale is a cash sale, so it
    // needs a shift like every other cash sale.
    const before = await countEffects()

    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, legacy: true })),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    expect(await countEffects()).toEqual(before)
  })

  it('refuses a card-dominant split that carries one fil of cash', async () => {
    // The split is 9.999 of card and 0.001 of cash. A fil of cash is cash:
    // it asks for the open shift of the cashier.
    const before = await countEffects()

    const res = await createSale(
      salesRequest(
        saleBody({
          unitPrice: 10,
          total: 10,
          payments: [
            { method: 'card', amount: 9.999 },
            { method: 'cash', amount: 0.001 },
          ],
        }),
      ),
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    expect(await countEffects()).toEqual(before)
  })

  it('preserves the original cash shift and change after a repeated idempotent submission',async()=>{
    const shift=await seedOpenShift()
    const key=crypto.randomUUID()
    const post=async()=>{
      const req=salesRequest({...saleBody({unitPrice:10,total:10}),payments:[{method:'cash',amount:'12.000'}],posOpeningEntryId:shift})
      req.headers.set('Idempotency-Key',key)
      return createSale(req)
    }
    const first=await post()
    const sale=await first.json()
    expect([first.status,sale]).toEqual([200,expect.objectContaining({id:expect.any(String)})])
    expect(await (await post()).json()).toEqual(sale)
    const rows=await db.select().from(schema.payments).where(and(eq(schema.payments.tenantId,TENANT_ID),eq(schema.payments.saleId,sale.id)))
    expect(rows).toMatchObject([{amount:'12.000',appliedAmount:'10.000',posOpeningEntryId:shift}])
  })

  it('binds a valid cash sale to the exact shift of the cashier and to its payment row', async () => {
    const shiftId = await seedOpenShift()

    const res = await createSale(salesRequest(saleBody({ unitPrice: 10, total: 10 })))

    expect(res.status).toBe(200)
    const body = await res.json()

    // The sale carries the id of the shift, so the cash of the sale lands in
    // the drawer of that shift.
    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, body.id))
    expect(sale.posOpeningEntryId).toBe(shiftId)

    // The tender row carries the same shift (owner decision B).
    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, body.id))
    expect(rows).toHaveLength(1)
    expect(rows[0].posOpeningEntryId).toBe(shiftId)
    expect(rows[0].method).toBe('cash')
    expect(rows[0].amount).toBe('10.000')
  })

  it('binds a card-dominant split with one fil of cash to the shift of the cashier', async () => {
    const shiftId = await seedOpenShift()

    const res = await createSale(
      salesRequest(
        saleBody({
          unitPrice: 10,
          total: 10,
          payments: [
            { method: 'card', amount: 9.999 },
            { method: 'cash', amount: 0.001 },
          ],
        }),
      ),
    )

    expect(res.status).toBe(200)
    const body = await res.json()

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, body.id))
    expect(sale.posOpeningEntryId).toBe(shiftId)

    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, body.id))
    // Only the cash row carries the shift of the sale (fix round 2, P2-9).
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.posOpeningEntryId).toBe(row.method === 'cash' ? shiftId : null)
    }
  })

  it('stamps the shift of the sale on the cash tender only (fix round 2, P2-9)', async () => {
    const shiftId = await seedOpenShift()

    const res = await createSale(
      salesRequest(
        saleBody({
          unitPrice: 10,
          total: 10,
          payments: [
            { method: 'card', amount: 6 },
            { method: 'cash', amount: 4 },
          ],
        }),
      ),
    )
    expect(res.status).toBe(200)
    const body = await res.json()

    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, body.id))
    const cashRow = rows.find((row) => row.method === 'cash')
    const cardRow = rows.find((row) => row.method === 'card')

    // The cash of the sale belongs to the drawer of the shift of the sale.
    expect(cashRow?.posOpeningEntryId).toBe(shiftId)
    // A card row is not money of a drawer: it names no shift and is read
    // through its sale, the way every non-cash row was read before.
    expect(cardRow?.posOpeningEntryId).toBeNull()
  })

  it.each(['card', 'knet'])('accepts a same-day %s sale without assigning a shift', async (method) => {
    const res = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, payments: [{ method, amount: 10, reference: 'terminal-1' }] })),
    )
    expect(res.status).toBe(200)
    const sale = await res.json()
    expect(sale.posOpeningEntryId).toBeNull()
    expect(await db.select().from(schema.payments).where(and(
      eq(schema.payments.tenantId, TENANT_ID), eq(schema.payments.saleId, sale.id),
    ))).toMatchObject([{ method, posOpeningEntryId: null }])
  })
})
