/** @jest-environment node */

/**
 * PR 5: a refund is the exact mirror of the sale it reverses (FR-011, FR-012,
 * FR-013, FR-019, SC-002, SC-003).
 *
 * The stored line is the truth: a return takes what the line is worth, a partial
 * return takes its share of the stored line, and the last return of a line takes
 * whatever is left, so the returns add up to the line exactly.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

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
const ITEM_ID = '55555555-5555-4555-8555-555555555555'

const SAR_TENANT_ID = '66666666-6666-4666-8666-666666666666'
const SAR_USER_ID = '77777777-7777-4777-8777-777777777777'
const SAR_WAREHOUSE_ID = '88888888-8888-4888-8888-888888888888'
const SAR_CUSTOMER_ID = '99999999-9999-4999-8999-999999999999'
const SAR_ITEM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

// Station 1.8: the branch of the company that the fixtures below use. Every
// operational row carries a branch stamp, so the fixture seeds the default
// hierarchy of the company first.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_ID_2 = 'b0000000-0000-4000-8000-000000000002'

/** A store of the suite: the currency of the tenant decides the decimals. */
interface StoreFixture {
  tenantId: string
  userId: string
  warehouseId: string
  customerId: string
  itemId: string
  currency: 'KWD' | 'SAR'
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

const SAR_STORE: StoreFixture = {
  tenantId: SAR_TENANT_ID,
  branchId: BRANCH_ID_2,
  userId: SAR_USER_ID,
  warehouseId: SAR_WAREHOUSE_ID,
  customerId: SAR_CUSTOMER_ID,
  itemId: SAR_ITEM_ID,
  currency: 'SAR',
}

/** The ledger of one store: a fiscal year, its accounts and the settings that post to them. */
interface LedgerFixture {
  tenantId: string
  currency: 'KWD' | 'SAR'
  settingsId: string
  fiscalYearId: string
  accounts: Record<'receivable' | 'income' | 'cash', string>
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
  },
}

const SAR_LEDGER: LedgerFixture = {
  tenantId: SAR_TENANT_ID,
  currency: 'SAR',
  settingsId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd0',
  fiscalYearId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  accounts: {
    receivable: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
    income: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
    cash: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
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
      setRequestScope(session, COMPANY_SCOPE)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
        setRequestScope(session, COMPANY_SCOPE)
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
import { sumMoney } from '@/lib/money'
import { POST as createSale } from '@/app/api/sales/route'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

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

/**
 * A stored sale with one line, written straight to the database so the test controls
 * the stored line to the fil.
 */
async function seedSale(
  store: StoreFixture,
  options: {
    invoiceNo: string
    quantity: string
    unitPrice: string
    discount: string
    lineTotal: string
    subtotal: string
    discountAmount: string
    total: string
  },
) {
  const [sale] = await testDb
    .insert(schema.sales)
    .values({
      tenantId: store.tenantId,
      branchId: store.branchId,
      invoiceNo: options.invoiceNo,
      customerId: store.customerId,
      warehouseId: store.warehouseId,
      subtotal: options.subtotal,
      discountAmount: options.discountAmount,
      taxAmount: '0.000',
      total: options.total,
      paidAmount: options.total,
      paymentMethod: 'cash',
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
    quantity: options.quantity,
    unitPrice: options.unitPrice,
    discount: options.discount,
    taxAmount: '0.000',
    taxRate: '0',
    total: options.lineTotal,
  })

  await testDb.insert(schema.payments).values({
    tenantId: store.tenantId,
    branchId: store.branchId,
    saleId: sale.id,
    amount: options.total,
    method: 'cash',
    receivedBy: store.userId,
  })

  return sale
}

async function returnOneUnit(
  store: StoreFixture,
  saleId: string,
  refundMethod: 'cash' | 'credit',
  unitPrice: number,
) {
  const request = new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      customerId: store.customerId,
      warehouseId: store.warehouseId,
      cartItems: [
        {
          itemId: store.itemId,
          name: 'Returnable Item',
          quantity: -1,
          unitPrice,
        },
      ],
      // The client amounts are ignored: the server derives them from the stored line.
      subtotal: unitPrice,
      discount: 0,
      tax: 0,
      total: unitPrice,
      isReturn: true,
      returnAgainst: saleId,
      refundAmount: 99,
      refundMethod,
    }),
  })

  return createSale(request)
}

/**
 * Seeds the ledger of a store, so the route posts every return with the real posting
 * code. No mode of payment is seeded, so a cash refund leaves the cash account and a
 * credit refund the receivable.
 */
async function seedLedger(ledger: LedgerFixture) {
  await testDb.insert(schema.fiscalYears).values({
    id: ledger.fiscalYearId,
    tenantId: ledger.tenantId,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  const { receivable, income, cash } = ledger.accounts
  const accounts: Omit<typeof schema.chartOfAccounts.$inferInsert, 'tenantId'>[] = [
    { id: receivable, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: income, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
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
    currentFiscalYearId: ledger.fiscalYearId,
    autoPostSales: true,
  })
}

/**
 * The ledger rows the refund of one return wrote, as "account debit/credit" with the
 * stored text of both columns. Sorted, so the order of the rows never decides the outcome.
 */
async function refundLedgerRowsOf(ledger: LedgerFixture, returnSaleId: string) {
  const accountNames = new Map(
    Object.entries(ledger.accounts).map(([name, id]) => [id, name] as const),
  )
  const rows = await testDb
    .select()
    .from(schema.glEntries)
    .where(
      and(
        eq(schema.glEntries.voucherType, 'refund'),
        eq(schema.glEntries.voucherId, returnSaleId),
      ),
    )
  return rows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
}

/** The refund of one return, read back by the id of the return it belongs to. */
async function refundOf(returnSaleId: string) {
  const rows = await testDb
    .select()
    .from(schema.refunds)
    .where(eq(schema.refunds.saleId, returnSaleId))
  if (rows.length !== 1) {
    throw new Error(`Expected exactly one refund for the return, found ${rows.length}`)
  }
  return rows[0]
}

describe('a return of a stored line (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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
    // Station 4.5: the unnumbered draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
    // journal, because schema.ts declares its columns and its tables.
    await applySalon45Draft(pglite)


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
        id: SAR_TENANT_ID,
        name: 'Return Store SAR',
        slug: 'return-store-sar',
        email: 'return-store-sar@example.com',
        currency: 'SAR',
      },
    ])
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of every company first.
    await testDb.insert(schema.activities).values([
      {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_ID_2,
        tenantId: SAR_TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
    ])
    await testDb.insert(schema.branches).values([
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
        id: BRANCH_ID_2,
        tenantId: SAR_TENANT_ID,
        activityId: BRANCH_ID_2,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
    ])


    await testDb.insert(schema.users).values([
      {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'cashier@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Cashier',
        role: 'owner',
      },
      {
        id: SAR_USER_ID,
        tenantId: SAR_TENANT_ID,
        email: 'cashier-sar@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Cashier',
        role: 'owner',
      },
    ])

    await testDb.insert(schema.warehouses).values([
      {
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
      },
      {
        id: SAR_WAREHOUSE_ID,
        tenantId: SAR_TENANT_ID,
        branchId: BRANCH_ID_2,
        name: 'Main SAR',
        code: 'MAIN-SAR',
        isDefault: true,
      },
    ])

    await testDb.insert(schema.customers).values([
      {
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Return Customer',
        balance: '5.000',
      },
      {
        id: SAR_CUSTOMER_ID,
        tenantId: SAR_TENANT_ID,
        name: 'Return Customer SAR',
        balance: '5.000',
      },
    ])

    await testDb.insert(schema.items).values([
      {
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Returnable Item',
        sku: 'RET-1',
        sellingPrice: '0.334',
        costPrice: '0.100',
        trackStock: true,
        trackSerialNumbers: false,
      },
      {
        id: SAR_ITEM_ID,
        tenantId: SAR_TENANT_ID,
        name: 'Returnable Item SAR',
        sku: 'RET-SAR-1',
        sellingPrice: '0.335',
        costPrice: '0.100',
        trackStock: true,
        trackSerialNumbers: false,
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
        tenantId: SAR_TENANT_ID,
        warehouseId: SAR_WAREHOUSE_ID,
        itemId: SAR_ITEM_ID,
        currentStock: '3.000',
        minStock: '0',
      },
    ])

    await seedLedger(KWD_LEDGER)
    await seedLedger(SAR_LEDGER)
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

    await testDb.delete(schema.glEntries)
    await testDb.update(schema.chartOfAccounts).set({ balance: '0.000' })
    await testDb.delete(schema.refunds)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.stockMovements)
    await testDb
      .update(schema.customers)
      .set({ balance: '5.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID))
    await testDb
      .update(schema.customers)
      .set({ balance: '5.000' })
      .where(eq(schema.customers.id, SAR_CUSTOMER_ID))
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '3.000' })
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '3.000' })
      .where(eq(schema.warehouseStock.itemId, SAR_ITEM_ID))
  })

  it('accepts a linked return carrying a negative tax breakdown and derives tax from the original sale (F1)', async () => {
    const [originalSale] = await testDb
      .insert(schema.sales)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-TAX-NEG',
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        subtotal: '1.000',
        discountAmount: '0.000',
        taxAmount: '0.100',
        taxBreakdown: [{ taxName: 'VAT', rate: 10, amount: '0.100', includedInPrice: false, accountId: null }],
        total: '1.100',
        paidAmount: '1.100',
        paymentMethod: 'cash',
        status: 'completed',
        isReturn: false,
        createdBy: USER_ID,
      })
      .returning()

    await testDb.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: originalSale.id,
      itemId: ITEM_ID,
      itemName: 'Returnable Item',
      quantity: '1.000',
      unitPrice: '1.000',
      discount: '0.000',
      taxAmount: '0.100',
      taxRate: '10',
      taxBreakdown: [{ taxName: 'VAT', rate: 10, amount: '0.100', includedInPrice: false, accountId: null }],
      total: '1.000',
    })

    const request = new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Returnable Item',
            quantity: -1,
            unitPrice: 1,
            taxBreakdown: [
              { taxName: 'VAT', rate: 10, amount: -0.1, includedInPrice: false, accountId: null },
            ],
          },
        ],
        subtotal: 1,
        discount: 0,
        tax: 0.1,
        taxBreakdown: [
          { taxName: 'VAT', rate: 10, amount: -0.1, includedInPrice: false, accountId: null },
        ],
        total: 1.1,
        isReturn: true,
        returnAgainst: originalSale.id,
        refundMethod: 'cash',
      }),
    })

    const response = await createSale(request)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { id: string }

    const [returnSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, body.id))
    expect(returnSale.taxAmount).toBe('0.100')
    expect(returnSale.total).toBe('1.100')
    expect(returnSale.taxBreakdown).toEqual([
      { taxName: 'VAT', rate: 10, amount: '0.1', includedInPrice: false, accountId: null },
    ])

    const returnLines = await testDb.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, body.id))
    expect(returnLines[0].taxAmount).toBe('0.100')
  })

  it('refunds a whole line for exactly the stored total of the line', async () => {
    const originalSale = await seedSale(KWD_STORE, {
      invoiceNo: 'INV-000001',
      quantity: '1.000',
      unitPrice: '1.235',
      discount: '0.000',
      lineTotal: '1.235',
      subtotal: '1.235',
      discountAmount: '0.000',
      total: '1.235',
    })

    const response = await returnOneUnit(KWD_STORE, originalSale.id, 'credit', 1.235)
    expect(response.status).toBe(200)

    const refundRows = await testDb.select().from(schema.refunds)
    expect(refundRows).toHaveLength(1)
    expect(refundRows[0].amount).toBe('1.235')

    const [returnSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, originalSale.id))
    expect(returnSale.total).toBe('1.235')

    const returnLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, returnSale.id))
    expect(returnLines[0].total).toBe('-1.235')

    // The real posting code reverses the revenue and credits the receivable, to the fil.
    expect(await refundLedgerRowsOf(KWD_LEDGER, returnSale.id)).toEqual([
      'income 1.235/0.000',
      'receivable 0.000/1.235',
    ])
  })

  it('gives a cash refund the exact negative mirror of the payment it reverses', async () => {
    const originalSale = await seedSale(KWD_STORE, {
      invoiceNo: 'INV-000002',
      quantity: '1.000',
      unitPrice: '1.235',
      discount: '0.000',
      lineTotal: '1.235',
      subtotal: '1.235',
      discountAmount: '0.000',
      total: '1.235',
    })

    const response = await returnOneUnit(KWD_STORE, originalSale.id, 'cash', 1.235)
    expect(response.status).toBe(200)

    const paymentRows = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.tenantId, TENANT_ID))

    const salePayments = paymentRows.filter((payment) => payment.saleId === originalSale.id)
    const refundPayments = paymentRows.filter((payment) => payment.saleId !== originalSale.id)

    expect(salePayments.map((payment) => payment.amount)).toEqual(['1.235'])
    expect(refundPayments.map((payment) => payment.amount)).toEqual(['-1.235'])

    // A cash refund leaves the cash account with the same 1.235.
    const returnSaleId = ((await response.json()) as { id: string }).id
    expect(await refundLedgerRowsOf(KWD_LEDGER, returnSaleId)).toEqual([
      'cash 0.000/1.235',
      'income 1.235/0.000',
    ])
  })

  // Three units with a line discount: the stored line is 1.000 in both stores. A
  // three-decimal store refunds 0.333, 0.333 and the 0.334 that is left. A two-decimal
  // store refunds at its own decimals: 0.33, 0.33 and the 0.34 that is left; at three
  // decimals it would have been 0.333, 0.333 and 0.334.
  it.each([
    {
      currency: 'KWD',
      store: KWD_STORE,
      ledger: KWD_LEDGER,
      invoiceNo: 'INV-000003',
      unitPrice: '0.334',
      discount: '0.002',
      returnPrice: 0.334,
      refunds: ['0.333', '0.333', '0.334'],
      refundSum: '1.000',
    },
    {
      currency: 'SAR',
      store: SAR_STORE,
      ledger: SAR_LEDGER,
      invoiceNo: 'INV-SAR-000001',
      unitPrice: '0.340',
      discount: '0.020',
      returnPrice: 0.34,
      refunds: ['0.330', '0.330', '0.340'],
      refundSum: '1.00',
    },
  ] as const)(
    'splits a $currency line of 1.000 into three returns at its own decimals that add up to it',
    async ({ store, ledger, invoiceNo, unitPrice, discount, returnPrice, refunds, refundSum }) => {
      mockAuthWithCompany.mockResolvedValue(buildSession(store))
      mockResolveUserIdRequired.mockResolvedValue(store.userId)

      const originalSale = await seedSale(store, {
        invoiceNo,
        quantity: '3.000',
        unitPrice,
        discount,
        lineTotal: '1.000',
        subtotal: '1.000',
        discountAmount: '0.000',
        total: '1.000',
      })

      const returnIds: string[] = []
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await returnOneUnit(store, originalSale.id, 'credit', returnPrice)
        expect(response.status).toBe(200)
        returnIds.push(((await response.json()) as { id: string }).id)
      }

      // Every refund is read back by the return it belongs to, so the order the rows
      // come back in never decides the outcome. The last return takes what is left.
      const storedRefunds = await Promise.all(returnIds.map((id) => refundOf(id)))
      expect(storedRefunds.map((refund) => refund.amount)).toEqual(refunds)
      expect(sumMoney(storedRefunds.map((refund) => refund.amount), store.currency)).toBe(refundSum)

      // Each return is posted to the ledger with the amount of its own refund.
      const ledgerRows = await Promise.all(returnIds.map((id) => refundLedgerRowsOf(ledger, id)))
      expect(ledgerRows).toEqual(
        refunds.map((amount) => [`income ${amount}/0.000`, `receivable 0.000/${amount}`]),
      )

      const [customer] = await testDb
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, store.customerId))
      expect(customer.balance).toBe('6.000')
    },
  )

  it('rounds a tie away from zero and still adds up to the stored line', async () => {
    // Two units that are worth 0.003 together: half a fil each, and the half rounds
    // away from zero, so the first return takes 0.002 and the last one takes the
    // remaining 0.001.
    const originalSale = await seedSale(KWD_STORE, {
      invoiceNo: 'INV-000004',
      quantity: '2.000',
      unitPrice: '0.002',
      discount: '0.001',
      lineTotal: '0.003',
      subtotal: '0.003',
      discountAmount: '0.000',
      total: '0.003',
    })

    const first = await returnOneUnit(KWD_STORE, originalSale.id, 'credit', 0.002)
    expect(first.status).toBe(200)
    const second = await returnOneUnit(KWD_STORE, originalSale.id, 'credit', 0.002)
    expect(second.status).toBe(200)

    // Each refund is read back by the return it belongs to.
    expect((await refundOf(((await first.json()) as { id: string }).id)).amount).toBe('0.002')
    expect((await refundOf(((await second.json()) as { id: string }).id)).amount).toBe('0.001')

    // 0.002 + 0.001 is the stored line, 0.003.
    const refundRows = await testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.originalSaleId, originalSale.id))
    expect(refundRows.map((row) => row.amount).sort()).toEqual(['0.001', '0.002'])
  })

  it('returns the stock and moves the customer balance by the refunded amount', async () => {
    const originalSale = await seedSale(KWD_STORE, {
      invoiceNo: 'INV-000005',
      quantity: '3.000',
      unitPrice: '0.334',
      discount: '0.002',
      lineTotal: '1.000',
      subtotal: '1.000',
      discountAmount: '0.000',
      total: '1.000',
    })

    const response = await returnOneUnit(KWD_STORE, originalSale.id, 'credit', 0.334)
    expect(response.status).toBe(200)

    const stockMovements = await testDb.select().from(schema.stockMovements)
    expect(stockMovements).toHaveLength(1)
    expect(stockMovements[0].type).toBe('in')
    expect(stockMovements[0].quantity).toBe('1.000')
    expect(stockMovements[0].referenceType).toBe('return')

    const [stock] = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
    expect(stock.currentStock).toBe('4.000')

    const creditRows = await testDb.select().from(schema.customerCreditTransactions)
    expect(creditRows).toHaveLength(1)
    expect(creditRows[0].type).toBe('refund')
    expect(creditRows[0].amount).toBe('0.333')
    expect(creditRows[0].balanceAfter).toBe('5.333')
  })
})
