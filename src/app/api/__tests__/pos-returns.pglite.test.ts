/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Reproduces POS return failures ("POS returns answer 400") using the real
 * POST /api/sales route backed by PGlite, Drizzle migrations, and GL auto-posting.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const SECOND_CUSTOMER_ID = '44444444-4444-4444-8444-444444444445'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const OTHER_TENANT_CUSTOMER_ID = '44444444-4444-4444-8444-444444444446'
const ITEM_ID = '55555555-5555-4555-8555-555555555555'
const SERIAL_ITEM_ID = '55555555-5555-4555-8555-555555555556'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444401'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'

// Station 1.8: the branch of the company that the fixtures below use. Every
// operational row carries a branch stamp, so the fixture seeds the default
// hierarchy of the company first.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

interface StoreFixture {
  tenantId: string
  userId: string
  warehouseId: string
  customerId: string
  itemId: string
  currency: 'KWD'
  branchId: string
}

const KWD_STORE: StoreFixture = {
  tenantId: TENANT_ID,
  branchId: BRANCH_ID,
  userId: USER_ID,
  warehouseId: WAREHOUSE_ID,
  customerId: CUSTOMER_ID,
  itemId: ITEM_ID,
  currency: 'KWD',
}

interface LedgerFixture {
  tenantId: string
  currency: 'KWD'
  settingsId: string
  fiscalYearId: string
  accounts: Record<'receivable' | 'income' | 'cash' | 'bank' | 'stock' | 'cogs' | 'tax', string>
}

const KWD_LEDGER: LedgerFixture = {
  tenantId: TENANT_ID,
  currency: 'KWD',
  settingsId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc0',
  fiscalYearId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  accounts: {
    receivable: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
    income: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
    cash: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4',
    bank: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5',
    stock: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc6',
    cogs: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc7',
    tax: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc8',
  },
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
  const scopeFor = (session: object) => {
    const branchScope = (session as { branchScope?: typeof COMPANY_SCOPE }).branchScope
    return branchScope ?? COMPANY_SCOPE
  }
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(session, scopeFor(session))
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
        setRequestScope(session, scopeFor(session))
        return getTestDb().transaction((tx) => cb(tx) as never)
      }
    ),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { checkRefundAnomalies } from '@/lib/ai/anomaly-detector'
import { compareMoney, sumMoney } from '@/lib/money'
import { createSaleSchema } from '@/lib/validation/schemas/sales'
import { POST as createSale } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockCheckRefundAnomalies = checkRefundAnomalies as jest.Mock

function buildSession(store: StoreFixture) {
  return {
    user: {
      id: store.userId,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: store.tenantId,
      tenantSlug: 'return-store',
      tenantName: 'Return Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedLedger(ledger: LedgerFixture) {
  await testDb.insert(schema.fiscalYears).values({
    id: ledger.fiscalYearId,
    tenantId: ledger.tenantId,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  const { receivable, income, cash, bank, stock, cogs, tax } = ledger.accounts
  const accounts: Omit<typeof schema.chartOfAccounts.$inferInsert, 'tenantId'>[] = [
    { id: receivable, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: income, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: bank, name: 'Bank / Card', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: stock, name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { id: cogs, name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    { id: tax, name: 'Sales Tax Payable', accountNumber: '2110', rootType: 'liability', accountType: 'tax' },
  ]
  await testDb
    .insert(schema.chartOfAccounts)
    .values(accounts.map((account) => ({ ...account, tenantId: ledger.tenantId, currency: ledger.currency })))

  await testDb.insert(schema.accountingSettings).values({
    id: ledger.settingsId,
    tenantId: ledger.tenantId,
    defaultReceivableAccountId: receivable,
    defaultIncomeAccountId: income,
    defaultCashAccountId: cash,
    defaultBankAccountId: bank,
    defaultStockAccountId: stock,
    defaultCOGSAccountId: cogs,
    defaultTaxAccountId: tax,
    currentFiscalYearId: ledger.fiscalYearId,
    autoPostSales: true,
  })
}

async function createOriginalSale(
  store: StoreFixture,
  method: 'cash' | 'bank_transfer' | 'gift_card' = 'cash',
) {
  const [sale] = await testDb
    .insert(schema.sales)
    .values({
      tenantId: store.tenantId,
      branchId: store.branchId,
      invoiceNo: 'INV-000001',
      customerId: store.customerId,
      warehouseId: store.warehouseId,
      subtotal: '2.470',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '2.470',
      paidAmount: '2.470',
      paymentMethod: method,
      status: 'completed',
      isReturn: false,
      createdBy: store.userId,
    })
    .returning()

  await testDb.insert(schema.saleItems).values({
    tenantId: store.tenantId,
    saleId: sale.id,
    itemId: store.itemId,
    itemName: 'Returnable Item',
    quantity: '2.000',
    unitPrice: '1.235',
    discount: '0.000',
    taxAmount: '0.000',
    taxRate: '0',
    total: '2.470',
  })

  await testDb.insert(schema.payments).values({
    tenantId: store.tenantId,
    branchId: store.branchId,
    saleId: sale.id,
    amount: '2.470',
    method,
    receivedBy: store.userId,
  })

  return sale
}

interface PosReturnBodyOptions {
  store: StoreFixture
  refundMethod: 'cash' | 'card' | 'credit'
  lines: Array<{
    itemId: string
    name: string
    quantity: number
    unitPrice: number
  }>
  returnAgainst?: string
}

/**
 * Builds the exact JSON payload shape sent by src/app/c/[slug]/pos/page.tsx
 * when submitting a POS return.
 */
function posReturnBody({ store, refundMethod, lines, returnAgainst }: PosReturnBodyOptions) {
  const cartItems = lines.map((line, index) => ({
    cartLineId: `return-${line.itemId}-${index}`,
    itemId: line.itemId,
    name: line.name,
    quantity: -Math.abs(line.quantity),
    unitPrice: line.unitPrice,
    total: -(line.unitPrice * Math.abs(line.quantity)),
  }))
  const total = cartItems.reduce((sum, item) => sum + item.total, 0)

  return {
    customerId: store.customerId,
    warehouseId: store.warehouseId,
    cartItems,
    paymentMethod: refundMethod,
    subtotal: total,
    discount: 0,
    tax: 0,
    total,
    amountPaid: 0,
    creditAmount: 0,
    addOverpaymentToCredit: refundMethod === 'credit',
    isReturn: true,
    returnAgainst,
    refundAmount: Math.abs(total),
    refundMethod,
  }
}

/**
 * The manual return of the POS (owner decision): the cashier adds the lines
 * from the grid, so the request carries no invoice to answer (returnAgainst is
 * absent) and every line is a negative quantity at a positive price.
 */
function manualReturnBody(overrides: {
  cartItem?: Record<string, unknown>
  header?: Record<string, unknown>
} = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        cartLineId: `return-${ITEM_ID}-0`,
        itemId: ITEM_ID,
        name: 'Returnable Item',
        quantity: -1,
        unitPrice: 1.235,
        total: -1.235,
        ...overrides.cartItem,
      },
    ],
    paymentMethod: 'cash',
    subtotal: -1.235,
    discount: 0,
    tax: 0,
    total: -1.235,
    amountPaid: 0,
    creditAmount: 0,
    isReturn: true,
    refundAmount: 1.235,
    refundMethod: 'cash',
    ...overrides.header,
  }
}

async function postSalesRoute(body: unknown, headers: Record<string, string> = {}) {
  const request = new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  return createSale(request)
}

async function expectNothingWritten() {
  expect(await testDb.select().from(schema.sales)).toHaveLength(0)
  expect(await testDb.select().from(schema.saleItems)).toHaveLength(0)
  expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
  expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)
  expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
  expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11).
 *
 * A cash sale needs an open shift of the cashier, and the cash of a refund
 * comes out of the drawer of the shift of the operation. The fixture opens
 * one shift for the cashier, with the register of the branch and a cash
 * opening balance, so the drawer of the shift holds the money a refund takes
 * out.
 */
async function openShiftForCashier() {
  await testDb.insert(schema.posProfiles).values({
    id: POS_PROFILE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    warehouseId: WAREHOUSE_ID,
    name: 'Main POS',
    status: 'active',
    allowRateChange: true,
    allowDiscountChange: true,
    maxDiscountPercent: '100',
  })

  await testDb.insert(schema.posProfileUsers).values({
    tenantId: TENANT_ID,
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    isDefault: true,
  })

  await testDb.insert(schema.posOpeningEntries).values({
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

  await testDb.insert(schema.posOpeningBalances).values({
    tenantId: TENANT_ID,
    openingEntryId: SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

describe('POS returns through POST /api/sales (PGlite)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_ID,
        name: 'Return Store',
        slug: 'return-store',
        email: 'return-store@example.com',
        currency: 'KWD',
      },
      {
        id: OTHER_TENANT_ID,
        name: 'Other Store',
        slug: 'other-store',
        email: 'other-store@example.com',
        currency: 'KWD',
      },
    ])
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await testDb.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    await testDb.insert(schema.customers).values([
      {
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Return Customer',
        balance: '5.000',
      },
      {
        id: SECOND_CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Other Customer',
        balance: '2.000',
      },
    ])

    await testDb.insert(schema.customers).values({
      id: OTHER_TENANT_CUSTOMER_ID,
      tenantId: OTHER_TENANT_ID,
      name: 'Foreign Customer',
      balance: '9.000',
    })

    await testDb.insert(schema.items).values([
      {
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Returnable Item',
        sku: 'RET-1',
        sellingPrice: '1.235',
        costPrice: '0.100',
        trackStock: true,
        trackSerialNumbers: false,
      },
      {
        id: SERIAL_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Serialized Item',
        sku: 'SER-1',
        sellingPrice: '2.500',
        costPrice: '1.000',
        trackStock: true,
        trackSerialNumbers: true,
      },
    ])

    await testDb.insert(schema.warehouseStock).values([
      {
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        currentStock: '3.000',
        minStock: '0',
      },
      {
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: SERIAL_ITEM_ID,
        currentStock: '2.000',
        minStock: '0',
      },
    ])

    // The cashier opens a shift before the sale: the cash of the sale and
    // the cash of the refund belong to the drawer of that shift.
    await openShiftForCashier()

    await seedLedger(KWD_LEDGER)
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_STORE))
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)

    await testDb.delete(schema.idempotencyKeys)
    await testDb.delete(schema.glEntries)
    await testDb.delete(schema.activityLogs)
    await testDb
      .update(schema.posOpeningEntries)
      .set({ status: 'open' })
      .where(eq(schema.posOpeningEntries.id, SHIFT_ID))
    await testDb.update(schema.chartOfAccounts).set({ balance: '0.000' })
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: null })
    await testDb.delete(schema.taxTemplateItems)
    await testDb.delete(schema.taxTemplates)
    await testDb.delete(schema.heldSales)
    await testDb.delete(schema.refunds)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.stockMovements)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb
      .update(schema.customers)
      .set({ balance: '5.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID))
    await testDb
      .update(schema.customers)
      .set({ balance: '2.000' })
      .where(eq(schema.customers.id, SECOND_CUSTOMER_ID))
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '3.000' })
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '2.000' })
      .where(eq(schema.warehouseStock.itemId, SERIAL_ITEM_ID))
    await testDb
      .update(schema.customers)
      .set({ balance: '9.000' })
      .where(eq(schema.customers.id, OTHER_TENANT_CUSTOMER_ID))
  })

  it.each(['cash', 'card', 'credit'] as const)(
    'processes a linked POS-shaped return via %s',
    async (refundMethod) => {
      const originalSale = await createOriginalSale(KWD_STORE)

      // Station 3.4 (decision D3): the server derives the split of the refund
      // from the tenders of the original sale, so a refund of a sale that was
      // paid in cash is paid in cash whatever the cashier picked. A refund to
      // the credit of the customer stays a refund to the credit: that is where
      // the money goes, not a split.
      const expectedRefundMethod = refundMethod === 'credit' ? 'credit' : 'cash'

      const response = await postSalesRoute(
        posReturnBody({
          store: KWD_STORE,
          refundMethod,
          returnAgainst: originalSale.id,
          lines: [
            {
              itemId: ITEM_ID,
              name: 'Returnable Item',
              quantity: 1,
              unitPrice: 1.235,
            },
          ],
        }), { 'Idempotency-Key': crypto.randomUUID() }
      )

      const responseBody = await response.clone().json()
      expect(response.status === 200 ? { status: 200 } : { status: response.status, body: responseBody }).toEqual({
        status: 200,
      })

      const created = responseBody as { id: string }

      // Return sale row
      const [returnSale] = await testDb
        .select()
        .from(schema.sales)
        .where(eq(schema.sales.id, created.id))

      // Refunds row
      const refundRows = await testDb
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSale.id))

      // Payments vs customer credit
      const returnPayments = await testDb
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSale.id))
      const creditTxns = await testDb
        .select()
        .from(schema.customerCreditTransactions)
      const [customer] = await testDb
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))

      // Stock & stock movement
      const [stock] = await testDb
        .select()
        .from(schema.warehouseStock)
        .where(eq(schema.warehouseStock.itemId, ITEM_ID))
      const movements = await testDb.select().from(schema.stockMovements)

      // GL entries for the return voucher
      const glRows = await testDb
        .select()
        .from(schema.glEntries)
        .where(
          and(
            eq(schema.glEntries.voucherType, 'refund'),
            eq(schema.glEntries.voucherId, returnSale.id),
          )
        )
      const totalDebits = sumMoney(glRows.map((row) => row.debit), 'KWD')
      const totalCredits = sumMoney(glRows.map((row) => row.credit), 'KWD')
      const accountNames = new Map(
        Object.entries(KWD_LEDGER.accounts).map(([name, id]) => [id, name] as const),
      )

      expect(returnSale.isReturn).toBe(true)
      expect(returnSale.returnAgainst).toBe(originalSale.id)
      expect(returnSale.total).toBe('1.235')
      expect(returnSale.subtotal).toBe('1.235')

      expect(refundRows).toHaveLength(1)
      expect(refundRows[0].amount).toBe('1.235')
      expect(refundRows[0].method).toBe(expectedRefundMethod)

      if (refundMethod === 'credit') {
        expect(returnPayments).toHaveLength(0)
        expect(customer.balance).toBe('6.235')
        expect(creditTxns).toHaveLength(1)
        expect(creditTxns[0].referenceId).toBe(returnSale.id)
        expect(creditTxns[0].type).toBe('refund')
        expect(creditTxns[0].amount).toBe('1.235')
        expect(creditTxns[0].balanceAfter).toBe('6.235')
      } else {
        expect(returnPayments).toHaveLength(1)
        expect(returnPayments[0].amount).toBe('-1.235')
        expect(returnPayments[0].method).toBe(expectedRefundMethod)
        expect(customer.balance).toBe('5.000')
        expect(creditTxns).toHaveLength(0)
      }

      expect(stock.currentStock).toBe('4.000')
      expect(movements).toHaveLength(1)
      expect(movements[0].type).toBe('in')
      expect(movements[0].referenceType).toBe('return')
      expect(movements[0].quantity).toBe('1.000')

      expect(compareMoney(totalDebits, totalCredits, 'KWD')).toBe(0)

      for (const row of glRows) {
        expect(compareMoney(row.debit, '0', 'KWD')).toBeGreaterThanOrEqual(0)
        expect(compareMoney(row.credit, '0', 'KWD')).toBeGreaterThanOrEqual(0)
      }

      const expectedRefundAccount =
        expectedRefundMethod === 'cash' ? 'cash' : expectedRefundMethod === 'credit' ? 'receivable' : 'bank'

      expect(
        glRows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
      ).toEqual(
        [
          `${expectedRefundAccount} 0.000/1.235`,
          'cogs 0.000/0.100',
          'income 1.235/0.000',
          'stock 0.100/0.000',
        ].sort()
      )
    }
  )

  it('processes a manual POS return without an invoice: restores stock, posts GL and logs the audit', async () => {
    const response = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    const responseBody = await response.clone().json()
    expect(response.status === 200 ? { status: 200 } : { status: response.status, body: responseBody }).toEqual({
      status: 200,
    })
    const created = responseBody as { id: string; invoiceNo: string }

    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    const returnItems = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, returnSale.id))
    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnSale.id))
    const returnPayments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, returnSale.id))
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    const movements = await testDb.select().from(schema.stockMovements)
    const glRows = await testDb
      .select()
      .from(schema.glEntries)
      .where(and(
        eq(schema.glEntries.voucherType, 'refund'),
        eq(schema.glEntries.voucherId, returnSale.id),
      ))
    const logs = await testDb.select().from(schema.activityLogs)
    const accountNames = new Map(
      Object.entries(KWD_LEDGER.accounts).map(([name, id]) => [id, name] as const),
    )

    // The return row: no invoice behind it, the amount comes from its lines.
    expect(returnSale.isReturn).toBe(true)
    expect(returnSale.returnAgainst).toBeNull()
    expect(returnSale.total).toBe('1.235')
    expect(returnSale.subtotal).toBe('1.235')
    expect(returnSale.discountAmount).toBe('0.000')
    expect(returnSale.taxAmount).toBe('0.000')
    expect(returnSale.paymentMethod).toBe('cash')
    expect(returnSale.createdBy).toBe(USER_ID)

    // The line is a return line with no line of a sale behind it.
    expect(returnItems).toHaveLength(1)
    expect(returnItems[0].quantity).toBe('-1.000')
    expect(returnItems[0].unitPrice).toBe('1.235')
    expect(returnItems[0].total).toBe('-1.235')
    expect(returnItems[0].discount).toBe('0.000')
    expect(returnItems[0].taxAmount).toBe('0.000')
    expect(returnItems[0].originalSaleItemId).toBeNull()

    // The refund is paid in cash: a refund row, a negative payment row, and the
    // drawer of the shift carries the money out.
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.235')
    expect(refundRows[0].method).toBe('cash')
    expect(refundRows[0].originalSaleId).toBeNull()
    expect(refundRows[0].processedBy).toBe(USER_ID)
    expect(returnPayments).toHaveLength(1)
    expect(returnPayments[0].amount).toBe('-1.235')
    expect(returnPayments[0].method).toBe('cash')
    expect(returnPayments[0].receivedBy).toBe(USER_ID)
    expect(returnPayments[0].posOpeningEntryId).toBe(SHIFT_ID)

    // The stock goes back to the shelf.
    expect(stock.currentStock).toBe('4.000')
    expect(movements).toHaveLength(1)
    expect(movements[0].type).toBe('in')
    expect(movements[0].referenceType).toBe('return')
    expect(movements[0].quantity).toBe('1.000')

    // The GL voucher of the refund is balanced and posts the return of income,
    // the cash out and the cost of the goods back to stock.
    const totalDebits = sumMoney(glRows.map((row) => row.debit), 'KWD')
    const totalCredits = sumMoney(glRows.map((row) => row.credit), 'KWD')
    expect(compareMoney(totalDebits, totalCredits, 'KWD')).toBe(0)
    expect(
      glRows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
    ).toEqual(
      [
        'cash 0.000/1.235',
        'cogs 0.000/0.100',
        'income 1.235/0.000',
        'stock 0.100/0.000',
      ].sort()
    )

    // The audit row belongs to the write and names the user who processed it.
    expect(logs).toHaveLength(1)
    expect(logs[0].userId).toBe(USER_ID)
    expect(logs[0].action).toBe('create')
    expect(logs[0].entityType).toBe('sale')
    expect(logs[0].entityId).toBe(returnSale.id)
    expect(logs[0].description).toBe(`Processed return ${returnSale.invoiceNo}`)
    // The anomaly check covers a manual return as well (GR-008).
    expect(mockCheckRefundAnomalies).toHaveBeenCalledTimes(1)
  })

  it('rejects a normal sale with negative subtotal and total and writes nothing', async () => {
    const response = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1,
        },
      ],
      paymentMethod: 'cash',
      subtotal: -1,
      discount: 0,
      tax: 0,
      total: -1,
      amountPaid: 0,
      isReturn: false,
    })

    expect(response.status).toBe(400)
    const body = (await response.json()) as {
      error: string
      details: Array<{ field: string; message: string }>
    }
    expect(body.error).toBe('Validation failed')
    expect(body.details.map((d) => d.field)).toEqual(expect.arrayContaining(['subtotal', 'total']))
    await expectNothingWritten()
  })

  it.each([
    {
      label: 'isReturn false with negative subtotal only',
      isReturn: false as boolean | undefined,
      subtotal: -1,
      total: 1,
      expectedFields: ['subtotal'],
    },
    {
      label: 'isReturn false with negative total only',
      isReturn: false as boolean | undefined,
      subtotal: 1,
      total: -1,
      expectedFields: ['total'],
    },
    {
      label: 'isReturn omitted with both negative',
      isReturn: undefined,
      subtotal: -1,
      total: -1,
      expectedFields: ['subtotal', 'total'],
    },
    {
      label: 'isReturn true with both negative',
      isReturn: true as boolean | undefined,
      subtotal: -1,
      total: -1,
      expectedFields: [],
    },
  ])('T1 schema: $label', ({ isReturn, subtotal, total, expectedFields }) => {
    const candidate: Record<string, unknown> = {
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: isReturn ? -1 : 1,
          unitPrice: 1,
        },
      ],
      subtotal,
      total,
    }
    if (isReturn !== undefined) {
      candidate.isReturn = isReturn
    }

    const result = createSaleSchema.safeParse(candidate)
    if (expectedFields.length === 0) {
      expect(result.success).toBe(true)
    } else {
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toEqual(
          expect.arrayContaining(expectedFields)
        )
      }
    }
  })

  it('rejects a normal sale with a negative header tax breakdown amount and writes nothing', async () => {
    const response = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1.235,
        },
      ],
      paymentMethod: 'cash',
      subtotal: 1.235,
      discount: 0,
      tax: 0,
      taxBreakdown: [
        { taxName: 'VAT', rate: 5, amount: -0.1, includedInPrice: false, accountId: null },
      ],
      total: 1.235,
      amountPaid: 1.235,
      isReturn: false,
    })

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Tax breakdown amounts cannot be negative')
    await expectNothingWritten()
  })

  it('rejects a normal sale whose total is 0.001 above its lines', async () => {
    const response = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1.235,
        },
      ],
      paymentMethod: 'cash',
      subtotal: 1.235,
      discount: 0,
      tax: 0,
      total: 1.236,
      amountPaid: 1.236,
      isReturn: false,
    })

    expect(response.status).toBe(400)
    const refusalBody = await response.json()
    expect(refusalBody.error).toBe('Cart total mismatch. Please refresh and try again.')
    expect(refusalBody.code).toBe('SALE_TOTAL_MISMATCH')
    await expectNothingWritten()
  })

  it('allows returning the second unit and refuses a third return attempt', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)
    const makeReturn = () =>
      postSalesRoute(
        posReturnBody({
          store: KWD_STORE,
          refundMethod: 'cash',
          returnAgainst: originalSale.id,
          lines: [
            {
              itemId: ITEM_ID,
              name: 'Returnable Item',
              quantity: 1,
              unitPrice: 1.235,
            },
          ],
        }), { 'Idempotency-Key': crypto.randomUUID() }
      )

    const first = await makeReturn()
    expect(first.status).toBe(200)

    const second = await makeReturn()
    expect(second.status).toBe(200)

    const third = await makeReturn()
    expect(third.status).toBe(400)
    expect((await third.json()).error).toBe('This sale has already been fully returned')

    expect(await testDb.select().from(schema.sales)).toHaveLength(3)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(2)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('5.000')
  })

  it('derives linked return total and refund from the original sale even if client totals are wrong', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)
    const body = {
      ...posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }),
      subtotal: -99,
      total: -99,
      refundAmount: 99,
    }

    const response = await postSalesRoute(body, { 'Idempotency-Key': crypto.randomUUID() })
    expect(response.status).toBe(200)
    const created = (await response.json()) as { id: string }

    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, created.id))
    const returnPayments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, created.id))

    expect(returnSale.total).toBe('1.235')
    expect(returnSale.subtotal).toBe('1.235')
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.235')
    expect(returnPayments).toHaveLength(1)
    expect(returnPayments[0].amount).toBe('-1.235')
  })

  it('derives a manual return from its lines even when the request carries wrong totals and refund amount', async () => {
    const response = await postSalesRoute(
      manualReturnBody({
        header: { subtotal: 0, total: 0, refundAmount: 5000 },
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(response.status).toBe(200)
    const created = (await response.json()) as { id: string }
    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnSale.id))
    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))

    expect(returnSale.isReturn).toBe(true)
    expect(returnSale.returnAgainst).toBeNull()
    expect(returnSale.subtotal).toBe('1.235')
    expect(returnSale.total).toBe('1.235')
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.235')
    expect(refundRows[0].method).toBe('cash')
    expect(customer.balance).toBe('5.000')
    expect(stock.currentStock).toBe('4.000')
  })

  it('credits a manual return to the customer and ignores the client refund amount', async () => {
    const response = await postSalesRoute(
      manualReturnBody({
        header: {
          paymentMethod: 'credit',
          subtotal: 1.235,
          total: 1.235,
          refundAmount: 5000,
          refundMethod: 'credit',
        },
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(response.status).toBe(200)
    const created = (await response.json()) as { id: string }
    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnSale.id))
    const returnPayments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, returnSale.id))
    const creditTxns = await testDb.select().from(schema.customerCreditTransactions)
    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    const glRows = await testDb
      .select()
      .from(schema.glEntries)
      .where(and(
        eq(schema.glEntries.voucherType, 'refund'),
        eq(schema.glEntries.voucherId, returnSale.id),
      ))
    const accountNames = new Map(
      Object.entries(KWD_LEDGER.accounts).map(([name, id]) => [id, name] as const),
    )

    expect(returnSale.total).toBe('1.235')
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.235')
    expect(refundRows[0].method).toBe('credit')
    expect(refundRows[0].originalSaleId).toBeNull()
    expect(returnPayments).toHaveLength(0)
    expect(creditTxns).toHaveLength(1)
    expect(creditTxns[0].referenceId).toBe(returnSale.id)
    expect(creditTxns[0].type).toBe('refund')
    expect(creditTxns[0].amount).toBe('1.235')
    expect(creditTxns[0].balanceAfter).toBe('6.235')
    expect(customer.balance).toBe('6.235')
    expect(stock.currentStock).toBe('4.000')
    expect(
      glRows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
    ).toEqual(
      [
        'receivable 0.000/1.235',
        'cogs 0.000/0.100',
        'income 1.235/0.000',
        'stock 0.100/0.000',
      ].sort()
    )
  })

  it('lets a role that holds processReturns (sales_manager) post a manual return', async () => {
    const session = buildSession(KWD_STORE)
    session.user.role = 'sales_manager'
    session.user.isOwner = false
    mockAuthWithCompany.mockResolvedValue(session)

    const response = await postSalesRoute(manualReturnBody(), { 'Idempotency-Key': crypto.randomUUID() })

    expect(response.status).toBe(200)
    const created = (await response.json()) as { id: string }
    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, returnSale.id))
    const logs = await testDb.select().from(schema.activityLogs)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))

    expect(returnSale.isReturn).toBe(true)
    expect(returnSale.returnAgainst).toBeNull()
    expect(returnSale.total).toBe('1.235')
    expect(returnSale.createdBy).toBe(USER_ID)
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.235')
    expect(logs).toHaveLength(1)
    expect(logs[0].userId).toBe(USER_ID)
    expect(stock.currentStock).toBe('4.000')
  })

  it('refuses a manual return for a role without processReturns (cashier) and writes nothing', async () => {
    const session = buildSession(KWD_STORE)
    session.user.role = 'cashier'
    session.user.isOwner = false
    mockAuthWithCompany.mockResolvedValue(session)

    // Intentionally omits Idempotency-Key to prove 403 permission check precedes missing-key validation.
    const response = await postSalesRoute(manualReturnBody())

    expect(response.status).toBe(403)
    expect((await response.json()).error).toBe('Insufficient permissions')
    await expectNothingWritten()
    expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })

  it('refuses a cash manual refund above the drawer of the shift and writes nothing', async () => {
    const response = await postSalesRoute(
      manualReturnBody({
        cartItem: { quantity: -2, unitPrice: 60, total: -120 },
        header: { subtotal: -120, total: -120, refundAmount: 120 },
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    const responseBody = await response.clone().json()
    expect(
      response.status === 400
        ? {
            code: responseBody.code,
            requestedCash: responseBody.requestedCash,
            availableCash: responseBody.availableCash,
          }
        : { status: response.status, body: responseBody }
    ).toEqual({
      code: 'REFUND_CASH_EXCEEDS_DRAWER',
      requestedCash: '120.000',
      availableCash: '100.000',
    })
    await expectNothingWritten()
    expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })

  const invalidManualReturnCases: Array<{
    label: string
    body: unknown
    code: string
    error: string
    line?: number
  }> = [
    {
      label: 'zero price',
      body: manualReturnBody({ cartItem: { unitPrice: 0, total: 0 } }),
      code: 'RETURN_PRICE_NOT_POSITIVE',
      error: 'Price must be positive for "Returnable Item"',
      line: 1,
    },
    {
      label: 'negative price',
      body: manualReturnBody({ cartItem: { unitPrice: -1 } }),
      code: 'RETURN_PRICE_NOT_POSITIVE',
      error: 'Price must be positive for "Returnable Item"',
      line: 1,
    },
    {
      label: 'positive quantity',
      body: manualReturnBody({ cartItem: { quantity: 1 } }),
      code: 'RETURN_QUANTITY_NOT_NEGATIVE',
      error: 'Quantity must be negative for "Returnable Item"',
      line: 1,
    },
    {
      label: 'line discount',
      body: manualReturnBody({ cartItem: { discount: 5 } }),
      code: 'RETURN_DISCOUNT_NOT_ALLOWED',
      error: 'A manual return line cannot carry a discount ("Returnable Item")',
      line: 1,
    },
    {
      label: 'quantity share without invoice',
      body: manualReturnBody({
        cartItem: { quantity: undefined, quantityShare: { numerator: '1', denominator: '2' } },
      }),
      code: 'SPLIT_RETURN_SOURCE',
      error: 'The return line "Returnable Item" cannot carry a quantity share without an invoice',
      line: 1,
    },
    {
      label: 'line of a sale without an invoice',
      body: manualReturnBody({ cartItem: { originalSaleItemId: '88888888-8888-4888-8888-888888888888' } }),
      code: 'RETURN_LINE_ORIGIN_WITHOUT_INVOICE',
      error: 'The return line "Returnable Item" cannot point at a line of a sale without an invoice',
      line: 1,
    },
    {
      label: 'restaurant order link',
      body: manualReturnBody({ header: { restaurantOrderId: '99999999-9999-4999-8999-999999999999' } }),
      code: 'RETURN_LINK_NOT_ALLOWED',
      error: 'A return that is not tied to an invoice cannot carry an order link',
    },
    {
      label: 'work order link',
      body: manualReturnBody({ header: { workOrderId: '99999999-9999-4999-8999-999999999999' } }),
      code: 'RETURN_LINK_NOT_ALLOWED',
      error: 'A return that is not tied to an invoice cannot carry an order link',
    },
  ]

  it.each(invalidManualReturnCases)(
    'refuses a manual return with $label and writes nothing',
    async ({ body, code, error, line }) => {
      const response = await postSalesRoute(body, { 'Idempotency-Key': crypto.randomUUID() })

      const responseBody = await response.clone().json()
      expect(
        response.status === 400
          ? {
              code: responseBody.code,
              error: responseBody.error,
              ...(line !== undefined ? { line: responseBody.line } : {}),
            }
          : { status: response.status, body: responseBody }
      ).toEqual({ code, error, ...(line !== undefined ? { line } : {}) })
      await expectNothingWritten()
      expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
      const [customer] = await testDb
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      expect(customer.balance).toBe('5.000')
      const [stock] = await testDb
        .select()
        .from(schema.warehouseStock)
        .where(eq(schema.warehouseStock.itemId, ITEM_ID))
      expect(stock.currentStock).toBe('3.000')
    }
  )

  it('defaults linked return without refundMethod to cash across refunds, negative payment row, and GL', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)
    const response = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: -1,
          unitPrice: 1.235,
        },
      ],
      subtotal: -1.235,
      discount: 0,
      tax: 0,
      total: -1.235,
      paymentMethod: 'card',
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst: originalSale.id,
      refundAmount: 1.235,
    }, { 'Idempotency-Key': crypto.randomUUID() })

    expect(response.status).toBe(200)
    const created = (await response.json()) as { id: string }

    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, created.id))
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].method).toBe('cash')
    expect(refundRows[0].amount).toBe('1.235')

    const returnPayments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, created.id))
    expect(returnPayments).toHaveLength(1)
    expect(returnPayments[0].amount).toBe('-1.235')
    expect(returnPayments[0].method).toBe('cash')

    const glRows = await testDb
      .select()
      .from(schema.glEntries)
      .where(
        and(
          eq(schema.glEntries.voucherType, 'refund'),
          eq(schema.glEntries.voucherId, created.id),
        )
      )
    const cashRow = glRows.find((r) => r.accountId === KWD_LEDGER.accounts.cash)
    expect(cashRow).toBeDefined()
    expect(cashRow?.debit).toBe('0.000')
    expect(cashRow?.credit).toBe('1.235')
  })

  it.each(['bank_transfer', 'gift_card'] as const)('posts the POS tender fallback for %s', async method => {
    const originalSale = await createOriginalSale(KWD_STORE, method)
    const response = await postSalesRoute({
      ...posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [{ itemId: ITEM_ID, name: 'Returnable Item', quantity: 1, unitPrice: 1.235 }],
      }),
      refundMethod: undefined,
      refundTenders: [{ method, amount: '1.235' }],
    }, { 'Idempotency-Key': crypto.randomUUID() })
    const body = await response.json()
    expect({ status: response.status, error: body.error }).toEqual({ status: 200, error: undefined })
    const refunds = await testDb.select().from(schema.refunds).where(eq(schema.refunds.saleId, body.id))
    expect(refunds).toEqual([expect.objectContaining({ method, amount: '1.235' })])
  })

  it('refuses a credit refund without a customer and leaves returnable quantity untouched', async () => {
    const [anonSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-000002',
        customerId: null,
        warehouseId: WAREHOUSE_ID,
        subtotal: '1.235',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '1.235',
        paidAmount: '1.235',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: anonSale.id,
      itemId: ITEM_ID,
      itemName: 'Returnable Item',
      quantity: '1.000',
      unitPrice: '1.235',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '1.235',
    })

    const creditRes = await postSalesRoute({
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: -1,
          unitPrice: 1.235,
        },
      ],
      subtotal: -1.235,
      discount: 0,
      tax: 0,
      total: -1.235,
      paymentMethod: 'card',
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst: anonSale.id,
      refundAmount: 1.235,
      refundMethod: 'credit',
    }, { 'Idempotency-Key': crypto.randomUUID() })

    expect(creditRes.status).toBe(400)
    expect((await creditRes.json()).error).toBe('A customer is required for a credit refund')
    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
    expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)

    const cashRes = await postSalesRoute({
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: -1,
          unitPrice: 1.235,
        },
      ],
      subtotal: -1.235,
      discount: 0,
      tax: 0,
      total: -1.235,
      paymentMethod: 'card',
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst: anonSale.id,
      refundAmount: 1.235,
      refundMethod: 'cash',
    }, { 'Idempotency-Key': crypto.randomUUID() })

    expect(cashRes.status).toBe(200)
  })

  it.each([
    { label: 'amountPaid: 1', overrides: { amountPaid: 1, creditAmount: 0 } },
    { label: 'creditAmount: 1', overrides: { amountPaid: 0, creditAmount: 1 } },
    {
      label: 'giftCardId',
      overrides: { amountPaid: 0, creditAmount: 0, giftCardId: '66666666-6666-4666-8666-666666666666' },
    },
  ])('refuses a linked return carrying $label and writes nothing', async ({ overrides }) => {
    const originalSale = await createOriginalSale(KWD_STORE)
    const response = await postSalesRoute({
      ...posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }),
      ...overrides,
    }, { 'Idempotency-Key': crypto.randomUUID() })

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('A return cannot carry a payment')
    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.saleItems)).toHaveLength(1)
    expect(await testDb.select().from(schema.payments)).toHaveLength(1)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
    expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)
  })

  it('derives tax-inclusive refund total and GL from an original sale with 10% exclusive tax', async () => {
    const [template] = await testDb
      .insert(schema.taxTemplates)
      .values({ tenantId: TENANT_ID, name: 'Standard 10%' })
      .returning()
    await testDb.insert(schema.taxTemplateItems).values({
      tenantId: TENANT_ID,
      taxTemplateId: template.id,
      taxName: 'VAT',
      rate: '10',
      includedInPrice: false,
      accountId: KWD_LEDGER.accounts.tax,
    })
    await testDb
      .update(schema.accountingSettings)
      .set({ defaultTaxTemplateId: template.id })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId))

    const saleRes = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1.0,
        },
      ],
      paymentMethod: 'cash',
      subtotal: 1.0,
      discount: 0,
      tax: 0.1,
      total: 1.1,
      amountPaid: 1.1,
      creditAmount: 0,
      isReturn: false,
    })
    expect(saleRes.status).toBe(200)
    const originalSale = (await saleRes.json()) as { id: string }

    const returnRes = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.0,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )
    expect(returnRes.status).toBe(200)
    const created = (await returnRes.json()) as { id: string; total: string }
    expect(created.total).toBe('1.100')

    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    expect(returnSale.total).toBe('1.100')
    expect(returnSale.taxAmount).toBe('0.100')

    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, created.id))
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.100')

    const returnPayments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, created.id))
    expect(returnPayments).toHaveLength(1)
    expect(returnPayments[0].amount).toBe('-1.100')
    expect(returnPayments[0].method).toBe('cash')

    const glRows = await testDb
      .select()
      .from(schema.glEntries)
      .where(
        and(
          eq(schema.glEntries.voucherType, 'refund'),
          eq(schema.glEntries.voucherId, created.id),
        )
      )
    const totalDebits = sumMoney(glRows.map((row) => row.debit), 'KWD')
    const totalCredits = sumMoney(glRows.map((row) => row.credit), 'KWD')
    expect(compareMoney(totalDebits, totalCredits, 'KWD')).toBe(0)
    for (const row of glRows) {
      expect(compareMoney(row.debit, '0', 'KWD')).toBeGreaterThanOrEqual(0)
      expect(compareMoney(row.credit, '0', 'KWD')).toBeGreaterThanOrEqual(0)
    }

    const accountNames = new Map(
      Object.entries(KWD_LEDGER.accounts).map(([name, id]) => [id, name] as const),
    )
    expect(
      glRows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
    ).toEqual(
      [
        'cash 0.000/1.100',
        'cogs 0.000/0.100',
        'income 1.000/0.000',
        'stock 0.100/0.000',
        'tax 0.100/0.000',
      ].sort()
    )
  })

  it('skips pre-transaction stock check on returns even when currentStock is 0 with reservations', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '0.000' })
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    const [stockBefore] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stockBefore.currentStock).toBe('0.000')
    await testDb.insert(schema.heldSales).values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      holdNumber: 'HOLD-001',
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 2,
          unitPrice: 1.235,
          total: 2.47,
        },
      ],
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    })

    const response = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(response.status).toBe(200)
    const responseBody = (await response.json()) as { id?: string; error?: string }
    expect(responseBody.error).not.toBe('Insufficient stock')
    expect(responseBody.error).toBeUndefined()
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('1.000')
  })

  it('refuses linked return for a different customer on credit and cash, then allows original customer', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)
    const wrongCustomerStore: StoreFixture = { ...KWD_STORE, customerId: SECOND_CUSTOMER_ID }

    const wrongCreditRes = await postSalesRoute(
      posReturnBody({
        store: wrongCustomerStore,
        refundMethod: 'credit',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(wrongCreditRes.status).toBe(400)
    expect((await wrongCreditRes.json()).error).toBe('The return must use the customer of the original sale')
    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.saleItems)).toHaveLength(1)
    expect(await testDb.select().from(schema.payments)).toHaveLength(1)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
    expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)

    const [customerAAfterCredit] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    const [customerBAfterCredit] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, SECOND_CUSTOMER_ID))
    expect(customerAAfterCredit.balance).toBe('5.000')
    expect(customerBAfterCredit.balance).toBe('2.000')

    const wrongCashRes = await postSalesRoute(
      posReturnBody({
        store: wrongCustomerStore,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(wrongCashRes.status).toBe(400)
    expect((await wrongCashRes.json()).error).toBe('The return must use the customer of the original sale')
    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
    expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)

    const [customerAAfterCash] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    const [customerBAfterCash] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, SECOND_CUSTOMER_ID))
    expect(customerAAfterCash.balance).toBe('5.000')
    expect(customerBAfterCash.balance).toBe('2.000')

    const correctCreditRes = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'credit',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(correctCreditRes.status).toBe(200)
    const [customerAFinal] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    const [customerBFinal] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, SECOND_CUSTOMER_ID))
    expect(customerAFinal.balance).toBe('6.235')
    expect(customerBFinal.balance).toBe('2.000')
  })

  it('allows walk-in original sale (no customer) to be refunded as credit to a selected customer', async () => {
    const [walkInSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-000003',
        customerId: null,
        warehouseId: WAREHOUSE_ID,
        subtotal: '1.235',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '1.235',
        paidAmount: '1.235',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: walkInSale.id,
      itemId: ITEM_ID,
      itemName: 'Returnable Item',
      quantity: '1.000',
      unitPrice: '1.235',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '1.235',
    })

    const response = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'credit',
        returnAgainst: walkInSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(response.status).toBe(200)
    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('6.235')
    const creditTxns = await testDb
      .select()
      .from(schema.customerCreditTransactions)
    expect(creditTxns).toHaveLength(1)
    expect(creditTxns[0].customerId).toBe(CUSTOMER_ID)
    expect(creditTxns[0].amount).toBe('1.235')
    expect(creditTxns[0].balanceAfter).toBe('6.235')
  })

  it('refuses a return whose returnAgainst references another return and writes nothing new', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)

    const firstReturnRes = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: originalSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )
    expect(firstReturnRes.status).toBe(200)
    const firstReturn = (await firstReturnRes.json()) as { id: string }

    const paymentsBefore = await testDb.select().from(schema.payments)
    const glBefore = await testDb.select().from(schema.glEntries)
    const [stockBefore] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stockBefore.currentStock).toBe('4.000')

    const secondReturnRes = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: firstReturn.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(secondReturnRes.status).toBe(400)
    expect((await secondReturnRes.json()).error).toBe('A return cannot be made against another return')
    expect(await testDb.select().from(schema.sales)).toHaveLength(2)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(1)
    expect(await testDb.select().from(schema.payments)).toEqual(paymentsBefore)
    const [stockAfter] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stockAfter.currentStock).toBe(stockBefore.currentStock)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(glBefore.length)
  })

  // Pins existing behaviour when returnAgainst does not match any sale.
  it('refuses a return whose returnAgainst does not exist and writes nothing', async () => {
    const response = await postSalesRoute(
      posReturnBody({
        store: KWD_STORE,
        refundMethod: 'cash',
        returnAgainst: '99999999-9999-4999-8999-999999999999',
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Original sale not found')
    await expectNothingWritten()
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })

  it('refuses a cash return of a customer sale when customerId is omitted and writes nothing', async () => {
    const originalSale = await createOriginalSale(KWD_STORE)
    const { customerId: _omitted, ...bodyWithoutCustomer } = posReturnBody({
      store: KWD_STORE,
      refundMethod: 'cash',
      returnAgainst: originalSale.id,
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1.235,
        },
      ],
    })

    const response = await postSalesRoute(bodyWithoutCustomer, { 'Idempotency-Key': crypto.randomUUID() })

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('The return must use the customer of the original sale')
    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.saleItems)).toHaveLength(1)
    expect(await testDb.select().from(schema.payments)).toHaveLength(1)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
    expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)
    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('5.000')
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })

  it('processes a linked multi-line return when client subtotal and total carry a float summation tail', async () => {
    const [originalSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-000004',
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        subtotal: '0.300',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '0.300',
        paidAmount: '0.300',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values([
      {
        tenantId: TENANT_ID,
        saleId: originalSale.id,
        itemId: ITEM_ID,
        itemName: 'Returnable Item',
        quantity: '1.000',
        unitPrice: '0.100',
        discount: '0.000',
        taxAmount: '0.000',
        taxRate: '0',
        total: '0.100',
      },
      {
        tenantId: TENANT_ID,
        saleId: originalSale.id,
        itemId: ITEM_ID,
        itemName: 'Returnable Item',
        quantity: '1.000',
        unitPrice: '0.200',
        discount: '0.000',
        taxAmount: '0.000',
        taxRate: '0',
        total: '0.200',
      },
    ])

    const response = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: -1,
          unitPrice: 0.1,
        },
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: -1,
          unitPrice: 0.2,
        },
      ],
      paymentMethod: 'cash',
      subtotal: -(0.1 + 0.2),
      discount: 0,
      tax: 0,
      total: -(0.1 + 0.2),
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst: originalSale.id,
      refundAmount: 0.3,
      refundMethod: 'cash',
    }, { 'Idempotency-Key': crypto.randomUUID() })

    expect(response.status).toBe(200)
    const created = (await response.json()) as { id: string }

    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, created.id))
    expect(returnSale.total).toBe('0.300')

    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.saleId, created.id))
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('0.300')
  })

  it('refuses a normal sale when subtotal or total has more decimals than the currency allows', async () => {
    const excessSubtotalRes = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1.234,
        },
      ],
      paymentMethod: 'cash',
      subtotal: 1.2345,
      discount: 0,
      tax: 0,
      total: 1.234,
      amountPaid: 1.234,
      isReturn: false,
    })

    expect(excessSubtotalRes.status).toBe(400)
    expect((await excessSubtotalRes.json()).error).toBe('subtotal is not valid for KWD: too_many_decimals')
    await expectNothingWritten()

    const excessTotalRes = await postSalesRoute({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Returnable Item',
          quantity: 1,
          unitPrice: 1.234,
        },
      ],
      paymentMethod: 'cash',
      subtotal: 1.234,
      discount: 0,
      tax: 0,
      total: 1.2345,
      amountPaid: 1.234,
      isReturn: false,
    })

    expect(excessTotalRes.status).toBe(400)
    expect((await excessTotalRes.json()).error).toBe('total is not valid for KWD: too_many_decimals')
    await expectNothingWritten()
  })

  it('refuses a credit refund against a walk-in sale when customerId does not exist and writes nothing', async () => {
    const [walkInSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-000005',
        customerId: null,
        warehouseId: WAREHOUSE_ID,
        subtotal: '1.235',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '1.235',
        paidAmount: '1.235',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: walkInSale.id,
      itemId: ITEM_ID,
      itemName: 'Returnable Item',
      quantity: '1.000',
      unitPrice: '1.235',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '1.235',
    })

    const unknownCustomerId = '77777777-7777-4777-8777-777777777777'
    const response = await postSalesRoute(
      posReturnBody({
        store: { ...KWD_STORE, customerId: unknownCustomerId },
        refundMethod: 'credit',
        returnAgainst: walkInSale.id,
        lines: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Customer not found')
    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.saleItems)).toHaveLength(1)
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
    expect(await testDb.select().from(schema.customerCreditTransactions)).toHaveLength(0)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })

  it.each([
    { label: 'another tenant customer', customerId: OTHER_TENANT_CUSTOMER_ID, refundMethod: 'cash' as const },
    { label: 'another tenant customer', customerId: OTHER_TENANT_CUSTOMER_ID, refundMethod: 'credit' as const },
    { label: 'missing customer uuid', customerId: '77777777-7777-4777-8777-777777777777', refundMethod: 'cash' as const },
    { label: 'missing customer uuid', customerId: '77777777-7777-4777-8777-777777777777', refundMethod: 'credit' as const },
  ])(
    'refuses a manual return with a $label on $refundMethod and writes nothing (GR-001)',
    async ({ customerId, refundMethod }) => {
      const response = await postSalesRoute(
        manualReturnBody({
          header: {
            customerId,
            refundMethod,
            paymentMethod: refundMethod,
            ...(refundMethod === 'credit' ? { addOverpaymentToCredit: true } : {}),
          },
        }), { 'Idempotency-Key': crypto.randomUUID() }
      )

      const responseBody = await response.clone().json()
      expect(
        response.status === 400
          ? { error: responseBody.error }
          : { status: response.status, body: responseBody }
      ).toEqual({ error: 'Customer not found' })
      await expectNothingWritten()
      expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
      const [customer] = await testDb
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      const [foreignCustomer] = await testDb
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, OTHER_TENANT_CUSTOMER_ID))
      const [stock] = await testDb
        .select()
        .from(schema.warehouseStock)
        .where(eq(schema.warehouseStock.itemId, ITEM_ID))
      expect(customer.balance).toBe('5.000')
      expect(foreignCustomer.balance).toBe('9.000')
      expect(stock.currentStock).toBe('3.000')
    }
  )

  it('refuses a manual return of a serial-tracked item and writes nothing (GR-002)', async () => {
    const response = await postSalesRoute(
      manualReturnBody({
        cartItem: {
          itemId: SERIAL_ITEM_ID,
          name: 'Serialized Item',
          quantity: -1,
          unitPrice: 2.5,
          total: -2.5,
        },
        header: { subtotal: -2.5, total: -2.5, refundAmount: 2.5 },
      }), { 'Idempotency-Key': crypto.randomUUID() }
    )

    const responseBody = await response.clone().json()
    expect(
      response.status === 400
        ? { code: responseBody.code, error: responseBody.error, line: responseBody.line }
        : { status: response.status, body: responseBody }
    ).toEqual({
      code: 'SERIAL_ITEM_REQUIRES_INVOICE',
      error: 'Serial-tracked item "Serialized Item" requires the original invoice to be returned',
      line: 1,
    })
    await expectNothingWritten()
    expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    const [serialStock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, SERIAL_ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
    expect(serialStock.currentStock).toBe('2.000')
  })

  it('refuses a cash manual return with no open shift and writes nothing (GR-005)', async () => {
    await testDb
      .update(schema.posOpeningEntries)
      .set({ status: 'closed' })
      .where(eq(schema.posOpeningEntries.id, SHIFT_ID))

    const response = await postSalesRoute(manualReturnBody(), { 'Idempotency-Key': crypto.randomUUID() })

    const responseBody = await response.clone().json()
    expect(
      response.status === 409
        ? { error: responseBody.error, code: responseBody.code, reason: responseBody.reason }
        : { status: response.status, body: responseBody }
    ).toEqual({ error: 'Shift closed', code: 'SHIFT_NOT_OPEN', reason: 'SHIFT_NOT_OPEN' })
    await expectNothingWritten()
    expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })

  it.each(['card', 'knet'] as const)(
    'processes a %s manual return, ignores client discount/tax/refundTenders and posts the bank GL (GR-005, GR-007)',
    async (method) => {
      const response = await postSalesRoute(
        manualReturnBody({
          header: {
            paymentMethod: method,
            refundMethod: method,
            discount: 5,
            tax: 2,
            discountType: 'percentage',
            discountReason: 'client value must be ignored',
            refundTenders: [{ method: 'cash', amount: '1.235' }],
          },
        }), { 'Idempotency-Key': crypto.randomUUID() }
      )

      const responseBody = await response.clone().json()
      expect(
        response.status === 200
          ? { status: 200 }
          : { status: response.status, body: responseBody }
      ).toEqual({ status: 200 })
      const created = responseBody as { id: string }

      const [returnSale] = await testDb
        .select()
        .from(schema.sales)
        .where(eq(schema.sales.id, created.id))
      const returnItems = await testDb
        .select()
        .from(schema.saleItems)
        .where(eq(schema.saleItems.saleId, returnSale.id))
      const refundRows = await testDb
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSale.id))
      const returnPayments = await testDb
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSale.id))
      const [stock] = await testDb
        .select()
        .from(schema.warehouseStock)
        .where(eq(schema.warehouseStock.itemId, ITEM_ID))
      const glRows = await testDb
        .select()
        .from(schema.glEntries)
        .where(and(
          eq(schema.glEntries.voucherType, 'refund'),
          eq(schema.glEntries.voucherId, returnSale.id),
        ))
      const accountNames = new Map(
        Object.entries(KWD_LEDGER.accounts).map(([name, id]) => [id, name] as const),
      )

      expect(returnSale.isReturn).toBe(true)
      expect(returnSale.returnAgainst).toBeNull()
      expect(returnSale.paymentMethod).toBe(method)
      expect(returnSale.total).toBe('1.235')
      expect(returnSale.subtotal).toBe('1.235')
      expect(returnSale.discountAmount).toBe('0.000')
      expect(returnSale.taxAmount).toBe('0.000')
      expect(returnSale.discountType).toBeNull()
      expect(returnSale.discountReason).toBeNull()

      expect(returnItems).toHaveLength(1)
      expect(returnItems[0].discount).toBe('0.000')
      expect(returnItems[0].taxAmount).toBe('0.000')
      expect(Number(returnItems[0].taxRate)).toBe(0)

      expect(refundRows).toHaveLength(1)
      expect(refundRows[0].method).toBe(method)
      expect(refundRows[0].amount).toBe('1.235')
      expect(returnPayments).toHaveLength(1)
      expect(returnPayments[0].method).toBe(method)
      expect(returnPayments[0].amount).toBe('-1.235')
      expect(stock.currentStock).toBe('4.000')

      expect(
        glRows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
      ).toEqual(
        [
          'bank 0.000/1.235',
          'cogs 0.000/0.100',
          'income 1.235/0.000',
          'stock 0.100/0.000',
        ].sort()
      )
      expect(glRows.some((row) => row.accountId === KWD_LEDGER.accounts.cash)).toBe(false)
    }
  )

  it('P0-1: rejects manual return without Idempotency-Key and writes nothing', async () => {
    const response = await postSalesRoute(manualReturnBody())
    const body = await response.json() as { error?: string }

    const sales = (await testDb.select().from(schema.sales)).length
    const refunds = (await testDb.select().from(schema.refunds)).length
    const stockMovements = (await testDb.select().from(schema.stockMovements)).length
    const idempotencyKeys = (await testDb.select().from(schema.idempotencyKeys)).length
    const activityLogs = (await testDb.select().from(schema.activityLogs)).length
    const glEntries = (await testDb.select().from(schema.glEntries)).length
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))

    expect({
      status: response.status,
      error: body.error ?? '',
      sales,
      refunds,
      stockMovements,
      idempotencyKeys,
      activityLogs,
      glEntries,
      stock: stock?.currentStock,
    }).toEqual({
      status: 400,
      error: expect.stringMatching(/Idempotency-Key/i),
      sales: 0,
      refunds: 0,
      stockMovements: 0,
      idempotencyKeys: 0,
      activityLogs: 0,
      glEntries: 0,
      stock: '3.000',
    })

    await expectNothingWritten()
  })

  it('P0-1: accepts two manual returns with distinct Idempotency-Keys', async () => {
    const payload = manualReturnBody()

    const first = await postSalesRoute(payload, {
      'Idempotency-Key': '11111111-1111-4111-8111-111111111111',
    })
    const firstBody = await first.json() as { id?: string; error?: string; code?: string }
    expect([first.status, firstBody.error ?? firstBody.code ?? '']).toEqual([200, ''])
    expect(firstBody.id).toBeTruthy()

    const second = await postSalesRoute(payload, {
      'Idempotency-Key': '22222222-2222-4222-8222-222222222222',
    })
    const secondBody = await second.json() as { id?: string; error?: string; code?: string }
    expect([second.status, secondBody.error ?? secondBody.code ?? '']).toEqual([200, ''])
    expect(second.headers.get('Idempotent-Replay')).not.toBe('true')
    expect(secondBody.id).toBeTruthy()
    expect(secondBody.id).not.toBe(firstBody.id)

    expect(await testDb.select().from(schema.refunds)).toHaveLength(2)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(2)
    expect(await testDb.select().from(schema.idempotencyKeys)).toHaveLength(2)

    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock?.currentStock).toBe('5.000')
  })

  it('replays an idempotent manual return without duplicating stock, refunds or GL (GR-005)', async () => {
    const key = crypto.randomUUID()
    const body = manualReturnBody()

    const first = await postSalesRoute(body, { 'Idempotency-Key': key })
    const firstBody = await first.clone().json()
    expect(
      first.status === 200
        ? { status: 200 }
        : { status: first.status, body: firstBody }
    ).toEqual({ status: 200 })
    const created = firstBody as { id: string }
    const glCount = (await testDb.select().from(schema.glEntries)).length
    expect(glCount).toBeGreaterThan(0)
    expect(mockCheckRefundAnomalies).toHaveBeenCalledTimes(1)

    const replay = await postSalesRoute(body, { 'Idempotency-Key': key })
    const replayBody = await replay.clone().json()
    expect(
      replay.status === 200
        ? { status: 200, replay: replay.headers.get('Idempotent-Replay'), id: (replayBody as { id: string }).id }
        : { status: replay.status, body: replayBody }
    ).toEqual({ status: 200, replay: 'true', id: created.id })

    expect(await testDb.select().from(schema.sales)).toHaveLength(1)
    expect(await testDb.select().from(schema.saleItems)).toHaveLength(1)
    expect(await testDb.select().from(schema.refunds)).toHaveLength(1)
    expect(await testDb.select().from(schema.payments)).toHaveLength(1)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(1)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(glCount)
    expect(mockCheckRefundAnomalies).toHaveBeenCalledTimes(1)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('4.000')
  })

  it('refuses a manual return for a warehouse outside the scope of a scoped user (GR-005)', async () => {
    const scopedSession = Object.assign(buildSession(KWD_STORE), {
      branchScope: { mode: 'scoped', branchIds: [] as string[] },
    })
    mockAuthWithCompany.mockResolvedValue(scopedSession)

    const response = await postSalesRoute(manualReturnBody(), { 'Idempotency-Key': crypto.randomUUID() })

    const responseBody = await response.clone().json()
    expect(
      response.status === 403
        ? { status: 403, reason: responseBody.reason }
        : { status: response.status, body: responseBody }
    ).toEqual({ status: 403, reason: 'BRANCH_OUT_OF_SCOPE' })
    await expectNothingWritten()
    expect(await testDb.select().from(schema.activityLogs)).toHaveLength(0)
    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('3.000')
  })
})
