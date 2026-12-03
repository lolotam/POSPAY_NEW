/** @jest-environment node */

/**
 * PR 5: the ledger and the reports add up to the fils (FR-010..FR-015, FR-019,
 * SC-002, SC-003).
 *
 * Three sums are checked: the debits of a posting against its credits, the totals of
 * the trial balance against the rows it is built from, and the counted cash of a
 * shift against the cash that was expected.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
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
const CASH_ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'
const SALES_ACCOUNT_ID = '55555555-5555-4555-8555-555555555555'
const POS_PROFILE_ID = '66666666-6666-4666-8666-666666666666'
const OPENING_ENTRY_ID = '77777777-7777-4777-8777-777777777777'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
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
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never)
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

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postPosShiftVarianceToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { createGLEntries } from '@/lib/accounting/gl'
import { authWithCompany } from '@/lib/auth'
import { GET as getTrialBalance } from '@/app/api/accounting/reports/trial-balance/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as getClosingEntries } from '@/app/api/pos-closing-entries/route'
import { GET as getClosingEntry } from '@/app/api/pos-closing-entries/[id]/route'
import { GET as getDailySummary } from '@/app/api/pos-daily-summary/route'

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

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Ledger Store',
      slug: 'ledger-store',
      email: 'ledger-store@example.com',
      currency: 'KWD',
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Owner',
      role: 'owner',
    })

    await testDb.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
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
        id: SALES_ACCOUNT_ID,
        tenantId: TENANT_ID,
        name: 'Sales',
        accountNumber: '4000',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'KWD',
      },
    ])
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

    const entries = await testDb.select().from(schema.glEntries)
    expect(entries.map((entry) => entry.debit)).toEqual(['0.005', '1.235', '10.999', '0.000'])
    expect(entries.map((entry) => entry.credit)).toEqual(['0.000', '0.000', '0.000', '12.239'])

    const debits = entries.reduce((total, entry) => total + Number(entry.debit), 0)
    const credits = entries.reduce((total, entry) => total + Number(entry.credit), 0)
    expect(debits).toBe(12.239)
    expect(credits).toBe(12.239)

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

  it('makes the trial balance totals equal the sum of its rows', async () => {
    await createGLEntries(getTestDb(), {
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

    expect(body.rows.length).toBe(2)
    expect(body.rows.map((row) => row.periodDebit)).toEqual([12.239, 0])
    expect(body.rows.map((row) => row.periodCredit)).toEqual([0, 12.239])

    // The totals are the sum of the rows, to the fil.
    expect(body.totals.periodDebit).toBe(12.239)
    expect(body.totals.periodCredit).toBe(12.239)
    expect(body.totals.closingDebit).toBe(12.239)
  })

  it('reports the one fil that is missing from the drawer, exactly', async () => {
    await testDb.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      name: 'Main profile',
      warehouseId: WAREHOUSE_ID,
    })

    await testDb.insert(schema.posOpeningEntries).values({
      id: OPENING_ENTRY_ID,
      tenantId: TENANT_ID,
      entryNumber: 'OPEN-000001',
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
    })

    await testDb.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: OPENING_ENTRY_ID,
      paymentMethod: 'cash',
      openingAmount: '10.000',
    })

    // A sale of the shift with no payment row of its own, so it is counted once.
    await testDb.insert(schema.sales).values({
      tenantId: TENANT_ID,
      invoiceNo: 'INV-000001',
      warehouseId: WAREHOUSE_ID,
      posOpeningEntryId: OPENING_ENTRY_ID,
      subtotal: '12.239',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '12.239',
      paidAmount: '12.239',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: false,
      createdBy: USER_ID,
    })

    const response = await closePosShift(
      new NextRequest(`http://localhost/api/pos-opening-entries/${OPENING_ENTRY_ID}/close`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          actualAmounts: [{ paymentMethod: 'cash', amount: 22.238 }],
        }),
      }),
      { params: Promise.resolve({ id: OPENING_ENTRY_ID }) }
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      closingEntry: { id: string }
      reconciliation: Array<{ difference: number; expectedAmount: string; actualAmount: string }>
      summary: { totalVariance: number }
    }

    // The drawer was expected to hold 10.000 + 12.239 and holds 22.238.
    expect(body.reconciliation[0].expectedAmount).toBe('22.239')
    expect(body.reconciliation[0].actualAmount).toBe('22.238')
    expect(body.reconciliation[0].difference).toBe(-0.001)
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
    const today = new Date()
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    const summaryResponse = await getDailySummary(
      new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}`)
    )
    expect(summaryResponse.status).toBe(200)
    const summaryBody = (await summaryResponse.json()) as {
      summary: { totalVariance: number }
      paymentMethodBreakdown: Array<{ paymentMethod: string; variance: number }>
    }
    expect(summaryBody.summary.totalVariance).toBe(-0.001)
    expect(summaryBody.paymentMethodBreakdown[0].variance).toBe(-0.001)
  })
})
