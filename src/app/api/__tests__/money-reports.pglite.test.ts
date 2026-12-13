/** @jest-environment node */

/**
 * PR 5: the ledger and the reports add up to the fils (FR-010..FR-015, FR-019,
 * SC-002, SC-003).
 *
 * Four sums are checked: the debits of a posting against its credits, the totals of
 * the trial balance against the rows it is built from, the counted cash of a shift
 * against the cash that was expected, and the daily summary against the shifts of
 * the day.
 *
 * The sums are exact decimal sums: a fixture that a float could also satisfy proves
 * nothing, so every total here is built from several rows whose sum a float gets
 * wrong.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/db/schema'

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
const CASH_ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'
const CASH2_ACCOUNT_ID = '4a4a4a4a-4a4a-4a4a-8a4a-4a4a4a4a4a4a'
const SALES_ACCOUNT_ID = '55555555-5555-4555-8555-555555555555'
const SALES2_ACCOUNT_ID = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a'
const POS_PROFILE_ID = '66666666-6666-4666-8666-666666666666'
const OPENING_ENTRY_ID = '77777777-7777-4777-8777-777777777777'
const OPENING_ENTRY_2_ID = '78787878-7878-4787-8787-787878787878'

const SAR_TENANT_ID = '8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a'
const SAR_USER_ID = '8b8b8b8b-8b8b-4b8b-8b8b-8b8b8b8b8b8b'
const SAR_CASH_ACCOUNT_ID = '8c8c8c8c-8c8c-4c8c-8c8c-8c8c8c8c8c8c'
const SAR_SALES_ACCOUNT_ID = '8d8d8d8d-8d8d-4d8d-8d8d-8d8d8d8d8d8d'

/**
 * The shifts close at noon, so the day of the daily summary never depends on the
 * clock of the machine that runs the test.
 */
const SHIFT_CLOSING_TIME = new Date(2026, 2, 15, 12, 30, 0, 0)
const SUMMARY_DATE = '2026-03-15'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE, branchScopeSetting } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
  const { sql } = jest.requireActual<typeof import('drizzle-orm')>('drizzle-orm')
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
    // The real tenant transaction (src/lib/db/tenant-context.ts) carries the
    // company of the request INSIDE the transaction, with
    // `set_config('app.tenant_id', ...)`. The fresh permission read of the
    // close route reads the company of the request from there, inside the same
    // transaction, so the fixture carries it the same way: a transaction
    // without the company of the request is refused before the close starts.
    withTenantTransaction: jest.fn(
      async (
        session: { user: { tenantId: string } },
        cb: (tx: unknown) => Promise<unknown>,
      ) => {
        setRequestScope(session, COMPANY_SCOPE)
        return getTestDb().transaction(async (tx) => {
          await tx.execute(
            sql`SELECT set_config('app.tenant_id', ${session.user.tenantId}, true)`,
          )
          await tx.execute(
            sql`SELECT set_config('app.branch_ids', ${branchScopeSetting(COMPANY_SCOPE)}, true)`,
          )
          return cb(tx) as never
        })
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { createGLEntries } from '@/lib/accounting/gl'
import { authWithCompany } from '@/lib/auth'
import { sumMoney } from '@/lib/money'
import { GET as getTrialBalance } from '@/app/api/accounting/reports/trial-balance/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as getClosingEntries } from '@/app/api/pos-closing-entries/route'
import { GET as getClosingEntry } from '@/app/api/pos-closing-entries/[id]/route'
import { GET as getDailySummary } from '@/app/api/pos-daily-summary/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_ID_2 = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'ledger-store',
      tenantName: 'Ledger Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** The session of a two-decimal store: the currency decides the decimals. */
function buildSarSession() {
  return {
    user: {
      id: SAR_USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: SAR_TENANT_ID,
      tenantSlug: 'ledger-store-sar',
      tenantName: 'Ledger Store SAR',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** An opening entry of a shift, with the cash it starts with. */
async function seedOpeningEntry(options: {
  id: string
  entryNumber: string
  openingHour: number
  balances: Array<{ paymentMethod: PaymentMethod; openingAmount: string }>
}) {
  await testDb.insert(schema.posOpeningEntries).values({
    id: options.id,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: options.entryNumber,
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(2026, 2, 15, options.openingHour, 0, 0, 0),
  })

  await testDb.insert(schema.posOpeningBalances).values(
    options.balances.map((balance) => ({
      tenantId: TENANT_ID,
      openingEntryId: options.id,
      paymentMethod: balance.paymentMethod,
      openingAmount: balance.openingAmount,
    })),
  )
}

/** A sale of a shift, with no payment row of its own, so it is counted once. */
async function seedShiftSale(options: {
  invoiceNo: string
  openingEntryId: string
  total: string
  paymentMethod: PaymentMethod
  isReturn?: boolean
}) {
  const isReturn = options.isReturn ?? false
  const [sale] = await testDb.insert(schema.sales).values({
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    invoiceNo: options.invoiceNo,
    warehouseId: WAREHOUSE_ID,
    posOpeningEntryId: options.openingEntryId,
    subtotal: options.total,
    discountAmount: '0.000',
    taxAmount: '0.000',
    total: options.total,
    // The sale route stores no paid amount on a return.
    paidAmount: isReturn ? '0.000' : options.total,
    paymentMethod: options.paymentMethod,
    status: 'completed',
    isReturn,
    createdBy: USER_ID,
  }).returning()

  // The sale route writes a negative payment row for every cash or card refund.
  if (isReturn && (options.paymentMethod === 'cash' || options.paymentMethod === 'card')) {
    await testDb.insert(schema.payments).values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      saleId: sale.id,
      amount: `-${options.total}`,
      method: options.paymentMethod,
      receivedBy: USER_ID,
    })
  }
}

/** Closes a shift with the cash that was counted. */
async function closeShift(
  openingEntryId: string,
  actualAmounts: Array<{ paymentMethod: string; amount: number }>,
) {
  return closePosShift(
    new NextRequest(`http://localhost/api/pos-opening-entries/${openingEntryId}/close`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actualAmounts }),
    }),
    { params: Promise.resolve({ id: openingEntryId }) },
  )
}

/** Pins the moment a shift closed, so the day of the report is a fact and not a race. */
async function pinClosingTime(closingEntryId: string) {
  await testDb
    .update(schema.posClosingEntries)
    .set({ closingTime: SHIFT_CLOSING_TIME })
    .where(eq(schema.posClosingEntries.id, closingEntryId))
}

describe('the ledger and the reports (PGlite)', () => {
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

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_ID,
        name: 'Ledger Store',
        slug: 'ledger-store',
        email: 'ledger-store@example.com',
        currency: 'KWD',
      },
      {
        id: SAR_TENANT_ID,
        name: 'Ledger Store SAR',
        slug: 'ledger-store-sar',
        email: 'ledger-store-sar@example.com',
        currency: 'SAR',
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

    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_ID_2,
      tenantId: SAR_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID_2,
      tenantId: SAR_TENANT_ID,
      activityId: BRANCH_ID_2,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values([
      // The person who closes the shift is a real member of the company: the
      // fresh permission read of the close route reads the row of the person
      // from the database, and an ACTIVE row of the company is what it looks
      // for.
      {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
        isActive: true,
      },
      {
        id: SAR_USER_ID,
        tenantId: SAR_TENANT_ID,
        email: 'owner-sar@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
        isActive: true,
      },
    ])

    await testDb.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    await testDb.insert(schema.chartOfAccounts).values([
      {
        id: CASH_ACCOUNT_ID,
        tenantId: TENANT_ID,
        name: 'Cash',
        accountNumber: '1000',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
      },
      {
        id: CASH2_ACCOUNT_ID,
        tenantId: TENANT_ID,
        name: 'Bank',
        accountNumber: '1001',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
      },
      {
        id: SALES_ACCOUNT_ID,
        tenantId: TENANT_ID,
        name: 'Sales',
        accountNumber: '4000',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'KWD',
      },
      {
        id: SALES2_ACCOUNT_ID,
        tenantId: TENANT_ID,
        name: 'Other income',
        accountNumber: '4001',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'KWD',
      },
      {
        id: SAR_CASH_ACCOUNT_ID,
        tenantId: SAR_TENANT_ID,
        name: 'Cash',
        accountNumber: '1000',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'SAR',
      },
      {
        id: SAR_SALES_ACCOUNT_ID,
        tenantId: SAR_TENANT_ID,
        name: 'Sales',
        accountNumber: '4000',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'SAR',
      },
    ])

    await testDb.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main profile',
      warehouseId: WAREHOUSE_ID,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await testDb.delete(schema.glEntries)
    await testDb.delete(schema.posClosingReconciliation)
    await testDb.delete(schema.posClosingEntries)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.posOpeningBalances)
    await testDb.delete(schema.posOpeningEntries)
    await testDb.update(schema.chartOfAccounts).set({ balance: '0.000' })
  })

  it('posts a balanced entry with fils amounts and moves the balances exactly', async () => {
    const postedIds = await createGLEntries(getTestDb(), {
      tenantId: TENANT_ID,
      postingDate: '2026-03-15',
      voucherType: 'sale',
      voucherId: '88888888-8888-4888-8888-888888888888',
      currency: 'KWD',
      entries: [
        { accountId: CASH_ACCOUNT_ID, debit: 0.005 },
        { accountId: CASH_ACCOUNT_ID, debit: 1.235 },
        { accountId: CASH_ACCOUNT_ID, debit: 10.999 },
        { accountId: SALES_ACCOUNT_ID, credit: 12.239 },
      ],
    })

    expect(postedIds).toHaveLength(4)

    // Ordered by amount: three rows share the cash account and one posting date.
    const entries = await testDb
      .select()
      .from(schema.glEntries)
      .orderBy(schema.glEntries.debit, schema.glEntries.credit)
    expect(entries.map((entry) => entry.debit)).toEqual(['0.000', '0.005', '1.235', '10.999'])
    expect(entries.map((entry) => entry.credit)).toEqual(['12.239', '0.000', '0.000', '0.000'])
    expect(sumMoney(entries.map((entry) => entry.debit), 'KWD')).toBe('12.239')
    expect(sumMoney(entries.map((entry) => entry.credit), 'KWD')).toBe('12.239')

    const [cashAccount] = await testDb
      .select()
      .from(schema.chartOfAccounts)
      .where(eq(schema.chartOfAccounts.id, CASH_ACCOUNT_ID))
    expect(cashAccount.balance).toBe('12.239')

    const [salesAccount] = await testDb
      .select()
      .from(schema.chartOfAccounts)
      .where(eq(schema.chartOfAccounts.id, SALES_ACCOUNT_ID))
    expect(salesAccount.balance).toBe('-12.239')
  })

  it('refuses a posting whose debits and credits differ and writes nothing', async () => {
    await expect(
      createGLEntries(getTestDb(), {
        tenantId: TENANT_ID,
        postingDate: '2026-03-15',
        voucherType: 'sale',
        voucherId: '99999999-9999-4999-8999-999999999999',
        currency: 'KWD',
        entries: [
          { accountId: CASH_ACCOUNT_ID, debit: 12.239 },
          { accountId: SALES_ACCOUNT_ID, credit: 12.238 },
        ],
      })
    ).rejects.toThrow('Double-entry validation failed')

    const entries = await testDb.select().from(schema.glEntries)
    expect(entries).toHaveLength(0)

    const [cashAccount] = await testDb
      .select()
      .from(schema.chartOfAccounts)
      .where(eq(schema.chartOfAccounts.id, CASH_ACCOUNT_ID))
    expect(cashAccount.balance).toBe('0.000')
  })

  it('adds the rows of the trial balance across accounts to the fil', async () => {
    await createGLEntries(getTestDb(), {
      tenantId: TENANT_ID,
      postingDate: '2026-03-15',
      voucherType: 'sale',
      voucherId: '88888888-8888-4888-8888-888888888888',
      currency: 'KWD',
      entries: [
        { accountId: CASH_ACCOUNT_ID, debit: 1.235 },
        { accountId: CASH2_ACCOUNT_ID, debit: 0.100 },
        { accountId: SALES_ACCOUNT_ID, credit: 1.235 },
        { accountId: SALES2_ACCOUNT_ID, credit: 0.100 },
      ],
    })

    const response = await getTrialBalance(
      new NextRequest(
        'http://localhost/api/accounting/reports/trial-balance?fromDate=2026-03-01&toDate=2026-03-31'
      )
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      rows: Array<{ periodDebit: number; periodCredit: number; closingDebit: number }>
      totals: { periodDebit: number; periodCredit: number; closingDebit: number }
    }

    // Two accounts on each side, so the totals are a sum across accounts.
    expect(body.rows.length).toBe(4)
    expect(body.rows.map((row) => row.periodDebit)).toEqual([1.235, 0.1, 0, 0])
    expect(body.rows.map((row) => row.periodCredit)).toEqual([0, 0, 1.235, 0.1])

    // 1.235 + 0.100 is 1.335 to the fil. Added as floats the two rows give
    // 1.3350000000000002, so the totals are only right when they are decimal.
    expect(body.totals.periodDebit).toBe(1.335)
    expect(body.totals.periodCredit).toBe(1.335)
    expect(body.totals.closingDebit).toBe(1.335)
  })

  it('shows a two-decimal store at its own decimals', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSarSession())

    await createGLEntries(getTestDb(), {
      tenantId: SAR_TENANT_ID,
      postingDate: '2026-03-15',
      voucherType: 'sale',
      voucherId: '8e8e8e8e-8e8e-4e8e-8e8e-8e8e8e8e8e8e',
      currency: 'SAR',
      entries: [
        { accountId: SAR_CASH_ACCOUNT_ID, debit: 1.235 },
        { accountId: SAR_SALES_ACCOUNT_ID, credit: 1.235 },
      ],
    })

    // The row the store writes carries a zero third decimal: 1.235 becomes 1.240.
    const entries = await testDb
      .select()
      .from(schema.glEntries)
      .orderBy(schema.glEntries.debit, schema.glEntries.credit)
    expect(entries.map((entry) => entry.debit)).toEqual(['0.000', '1.240'])
    expect(entries.map((entry) => entry.credit)).toEqual(['1.240', '0.000'])

    // A row that was written with a third decimal is read at the two decimals of
    // the store, so the report shows what the store bills in.
    await testDb.insert(schema.glEntries).values({
      tenantId: SAR_TENANT_ID,
      postingDate: '2026-03-15',
      accountId: SAR_CASH_ACCOUNT_ID,
      debit: '1.235',
      credit: '0.000',
      voucherType: 'sale',
      voucherId: '8e8e8e8e-8e8e-4e8e-8e8e-8e8e8e8e8e8e',
    })

    const response = await getTrialBalance(
      new NextRequest(
        'http://localhost/api/accounting/reports/trial-balance?fromDate=2026-03-01&toDate=2026-03-31'
      )
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      rows: Array<{ periodDebit: number; periodCredit: number }>
      totals: { periodDebit: number; periodCredit: number }
    }

    // 1.240 + 1.235 is 2.475, and the store shows it at two decimals: 2.48. At
    // three decimals it would have been 2.475, and at none 2.
    expect(body.rows.length).toBe(2)
    expect(body.rows.map((row) => row.periodDebit)).toEqual([2.48, 0])
    expect(body.rows.map((row) => row.periodCredit)).toEqual([0, 1.24])
    expect(body.totals.periodDebit).toBe(2.48)
    expect(body.totals.periodCredit).toBe(1.24)
  })

  it('reports the one fil that is missing from the drawer, exactly', async () => {
    await seedOpeningEntry({
      id: OPENING_ENTRY_ID,
      entryNumber: 'OPEN-000001',
      openingHour: 8,
      balances: [{ paymentMethod: 'cash', openingAmount: '10.000' }],
    })

    // A sale of the shift with no payment row of its own, so it is counted once.
    await seedShiftSale({
      invoiceNo: 'INV-000001',
      openingEntryId: OPENING_ENTRY_ID,
      total: '12.239',
      paymentMethod: 'cash',
    })

    const response = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 22.238 },
    ])

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      closingEntry: { id: string }
      reconciliation: Array<{
        difference: number
        variance: number
        expectedAmount: string
        actualAmount: string
      }>
      summary: { totalVariance: number }
    }

    // The drawer was expected to hold 10.000 + 12.239 and holds 22.238.
    expect(body.reconciliation[0].expectedAmount).toBe('22.239')
    expect(body.reconciliation[0].actualAmount).toBe('22.238')
    expect(body.reconciliation[0].difference).toBe(-0.001)
    // The variance is the same fil as the difference, and it is a fil, not a float.
    expect(body.reconciliation[0].variance).toBe(-0.001)
    expect(body.summary.totalVariance).toBe(-0.001)

    // The database computes the same difference in exact decimal arithmetic.
    const stored = await pglite.query<{ difference: string }>(
      'SELECT difference FROM pos_closing_reconciliation'
    )
    expect(stored.rows[0].difference).toBe('-0.001')

    // The closing entry list reads the same row, so it reports the same difference.
    const listResponse = await getClosingEntries(
      new NextRequest('http://localhost/api/pos-closing-entries')
    )
    expect(listResponse.status).toBe(200)
    const listBody = (await listResponse.json()) as {
      data: Array<{
        reconciliation: Array<{ difference: number }>
        totalVariance: number
      }>
    }
    expect(listBody.data[0].reconciliation[0].difference).toBe(-0.001)
    expect(listBody.data[0].totalVariance).toBe(-0.001)

    // And so does the single closing entry.
    const entryResponse = await getClosingEntry(
      new NextRequest(`http://localhost/api/pos-closing-entries/${body.closingEntry.id}`),
      { params: Promise.resolve({ id: body.closingEntry.id }) }
    )
    expect(entryResponse.status).toBe(200)
    const entryBody = (await entryResponse.json()) as {
      reconciliation: Array<{ difference: number }>
      totalVariance: number
    }
    expect(entryBody.reconciliation[0].difference).toBe(-0.001)
    expect(entryBody.totalVariance).toBe(-0.001)

    // The daily summary adds the variances of every shift of the day, exactly.
    await pinClosingTime(body.closingEntry.id)
    const summaryResponse = await getDailySummary(
      new NextRequest(`http://localhost/api/pos-daily-summary?date=${SUMMARY_DATE}`)
    )
    expect(summaryResponse.status).toBe(200)
    const summaryBody = (await summaryResponse.json()) as {
      summary: { totalVariance: string }
      paymentMethodBreakdown: Array<{ paymentMethod: string; variance: string }>
    }
    expect(summaryBody.summary.totalVariance).toBe('-0.001')
    expect(summaryBody.paymentMethodBreakdown[0].variance).toBe('-0.001')
  })

  it('adds the shifts of the day to the fil and keeps the fil that is missing', async () => {
    // The first shift: a sale of 0.100 paid in cash.
    await seedOpeningEntry({
      id: OPENING_ENTRY_ID,
      entryNumber: 'OPEN-000001',
      openingHour: 8,
      balances: [{ paymentMethod: 'cash', openingAmount: '0.000' }],
    })
    await seedShiftSale({
      invoiceNo: 'INV-000001',
      openingEntryId: OPENING_ENTRY_ID,
      total: '0.100',
      paymentMethod: 'cash',
    })

    const firstClose = await closeShift(OPENING_ENTRY_ID, [
      { paymentMethod: 'cash', amount: 0.100 },
    ])
    expect(firstClose.status).toBe(200)
    const firstBody = (await firstClose.json()) as {
      closingEntry: { id: string }
      reconciliation: Array<{ difference: number; variance: number }>
      summary: { totalVariance: number }
    }

    // The counted cash is what was expected.
    expect(firstBody.reconciliation[0].difference).toBe(0)
    expect(firstBody.reconciliation[0].variance).toBe(0)
    expect(firstBody.summary.totalVariance).toBe(0)

    // The second shift: a sale of 0.200 paid by card, a return of 0.005, and a
    // drawer that is one fil short.
    await seedOpeningEntry({
      id: OPENING_ENTRY_2_ID,
      entryNumber: 'OPEN-000002',
      openingHour: 9,
      balances: [{ paymentMethod: 'card', openingAmount: '0.000' }],
    })
    await seedShiftSale({
      invoiceNo: 'INV-000002',
      openingEntryId: OPENING_ENTRY_2_ID,
      total: '0.200',
      paymentMethod: 'card',
    })
    await seedShiftSale({
      invoiceNo: 'RTN-000001',
      openingEntryId: OPENING_ENTRY_2_ID,
      total: '0.005',
      paymentMethod: 'card',
      isReturn: true,
    })

    const secondClose = await closeShift(OPENING_ENTRY_2_ID, [
      { paymentMethod: 'card', amount: 0.194 },
    ])
    expect(secondClose.status).toBe(200)
    const secondBody = (await secondClose.json()) as {
      closingEntry: { id: string }
      reconciliation: Array<{
        difference: number
        variance: number
        expectedAmount: string
        actualAmount: string
      }>
      summary: { totalSales: number; totalReturns: number; totalVariance: number }
    }

    // The drawer was expected to hold 0.200 - 0.005 = 0.195 and holds 0.194.
    expect(secondBody.reconciliation[0].expectedAmount).toBe('0.195')
    expect(secondBody.reconciliation[0].actualAmount).toBe('0.194')
    expect(secondBody.reconciliation[0].difference).toBe(-0.001)
    expect(secondBody.reconciliation[0].variance).toBe(-0.001)
    expect(secondBody.summary.totalSales).toBe(0.2)
    expect(secondBody.summary.totalReturns).toBe(0.005)
    expect(secondBody.summary.totalVariance).toBe(-0.001)

    // Both shifts close at noon, so the day of the report is a fact and not a race
    // against the clock.
    await pinClosingTime(firstBody.closingEntry.id)
    await pinClosingTime(secondBody.closingEntry.id)

    const summaryResponse = await getDailySummary(
      new NextRequest(`http://localhost/api/pos-daily-summary?date=${SUMMARY_DATE}`)
    )
    expect(summaryResponse.status).toBe(200)
    const summaryBody = (await summaryResponse.json()) as {
      totalShifts: number
      summary: {
        totalSales: string
        totalReturns: string
        netSales: string
        totalTransactions: number
        totalVariance: string
      }
      paymentMethodBreakdown: Array<{ paymentMethod: string; variance: string }>
    }

    expect(summaryBody.totalShifts).toBe(2)

    // 0.100 + 0.200 is 0.300 to the fil. Added as floats the two shifts give
    // 0.30000000000000004, so the total is only right when it is decimal.
    expect(summaryBody.summary.totalSales).toBe('0.300')
    expect(summaryBody.summary.totalReturns).toBe('0.005')
    expect(summaryBody.summary.netSales).toBe('0.295')
    expect(summaryBody.summary.totalTransactions).toBe(3)

    // The one fil that is missing is missing exactly, and it is the shift that is
    // short that carries it.
    expect(summaryBody.summary.totalVariance).toBe('-0.001')
    const cash = summaryBody.paymentMethodBreakdown.find(
      (row) => row.paymentMethod === 'cash',
    )
    const card = summaryBody.paymentMethodBreakdown.find(
      (row) => row.paymentMethod === 'card',
    )
    expect(cash?.variance).toBe('0.000')
    expect(card?.variance).toBe('-0.001')
  })

  it('keeps a wide amount of a shift exact in the daily summary', async () => {
    const closingEntryId = '90909090-9090-4909-8909-909090909090'

    await seedOpeningEntry({
      id: OPENING_ENTRY_ID,
      entryNumber: 'OPEN-000001',
      openingHour: 8,
      balances: [{ paymentMethod: 'cash', openingAmount: '0.000' }],
    })

    await testDb.insert(schema.posClosingEntries).values({
      id: closingEntryId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'CLOSE-WIDE-000001',
      openingEntryId: OPENING_ENTRY_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      openingTime: new Date(2026, 2, 15, 8, 0, 0, 0),
      closingTime: SHIFT_CLOSING_TIME,
      totalSales: '9999999999999.999',
      totalReturns: '0.000',
      netSales: '9999999999999.999',
      totalTransactions: 2,
      status: 'submitted',
    })

    await testDb.insert(schema.posClosingReconciliation).values([
      {
        tenantId: TENANT_ID,
        closingEntryId,
        paymentMethod: 'cash',
        openingAmount: '9999999999999.999',
        expectedAmount: '9999999999999.998',
        actualAmount: '9999999999999.999',
      },
      {
        tenantId: TENANT_ID,
        closingEntryId,
        paymentMethod: 'cash',
        openingAmount: '0.000',
        expectedAmount: '0.000',
        actualAmount: '0.001',
      },
    ])

    const response = await getDailySummary(
      new NextRequest(`http://localhost/api/pos-daily-summary?date=${SUMMARY_DATE}`)
    )

    // A wide amount is not a float: the summary answers with the decimal text of
    // the database instead of refusing the amount or losing a fil of it.
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      summary: { totalSales: string; totalVariance: string }
      paymentMethodBreakdown: Array<{
        paymentMethod: string
        openingAmount: string
        variance: string
      }>
    }

    expect(body.summary.totalSales).toBe('9999999999999.999')
    expect(body.paymentMethodBreakdown[0].openingAmount).toBe('9999999999999.999')

    // The two variances of the shift are added exactly: one fil and one fil.
    expect(body.paymentMethodBreakdown[0].variance).toBe('0.002')
    expect(body.summary.totalVariance).toBe('0.002')

    // List and detail closing-entry routes read reconciliation directly and keep every fil.
    const listResponse = await getClosingEntries(
      new NextRequest('http://localhost/api/pos-closing-entries')
    )
    expect(listResponse.status).toBe(200)
    const listBody = (await listResponse.json()) as {
      data: Array<{
        id: string
        totalVariance: number
        reconciliation: Array<{
          openingAmount: string
          expectedAmount: string
          actualAmount: string
          difference: number
        }>
      }>
    }
    const listWideRow = listBody.data[0].reconciliation.find(
      (r) => r.openingAmount === '9999999999999.999'
    )
    expect(listWideRow).toMatchObject({
      openingAmount: '9999999999999.999',
      expectedAmount: '9999999999999.998',
      actualAmount: '9999999999999.999',
      difference: 0.001,
    })
    expect(listBody.data[0].totalVariance).toBe(0.002)

    const detailResponse = await getClosingEntry(
      new NextRequest(`http://localhost/api/pos-closing-entries/${closingEntryId}`),
      { params: Promise.resolve({ id: closingEntryId }) }
    )
    expect(detailResponse.status).toBe(200)
    const detailBody = (await detailResponse.json()) as {
      totalVariance: number
      reconciliation: Array<{
        openingAmount: string
        expectedAmount: string
        actualAmount: string
        difference: number
      }>
    }
    const detailWideRow = detailBody.reconciliation.find(
      (r) => r.openingAmount === '9999999999999.999'
    )
    expect(detailWideRow).toMatchObject({
      openingAmount: '9999999999999.999',
      expectedAmount: '9999999999999.998',
      actualAmount: '9999999999999.999',
      difference: 0.001,
    })
    expect(detailBody.totalVariance).toBe(0.002)
  })
})
