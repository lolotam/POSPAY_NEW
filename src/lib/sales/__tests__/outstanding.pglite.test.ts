/** @jest-environment node */

/**
 * What a sale has been paid.
 *
 * The money of a sale comes from three places: the payments of the sale, the
 * payment entries that were allocated to it and the journal entries that were
 * reconciled with it. A journal entry that was cancelled is not a payment of
 * the sale: the money of the customer is not there any more.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode: 'array' }

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = 'b0000000-0000-4000-8000-00000000000a'
const USER_A = '33333333-3333-4333-8333-333333333333'
const SALE_A = '66666666-6666-4666-8666-666666666666'
const SALE_B = '66666666-6666-4666-8666-666666666667'
const ACCOUNT_A = 'a0000000-0000-4000-8000-000000000001'
const JE_SUBMITTED = 'c0000000-0000-4000-8000-000000000001'
const JE_CANCELLED = 'c0000000-0000-4000-8000-000000000002'
const ITEM_SUBMITTED = 'd0000000-0000-4000-8000-000000000001'
const ITEM_CANCELLED = 'd0000000-0000-4000-8000-000000000002'
const PAYMENT_ENTRY = 'e0000000-0000-4000-8000-000000000001'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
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
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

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
        rowMode === 'array' ? { rowMode: 'array' } : undefined,
      )
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
        fields: res.fields,
        command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
      }
    },
    release() {},
  }

  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(
    fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }

  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
    for (const piece of rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)) {
      await pglite.exec(piece)
    }
  }
  // Station 4.5: the unnumbered draft of the station
  // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
  // journal, because schema.ts declares its columns and its tables.
  await applySalon45Draft(pglite)


  testDb = drizzle(fakeClient as never, { schema })

  await testDb.insert(schema.tenants).values({
    id: TENANT_A,
    name: 'Alpha Store',
    slug: 'alpha-store',
    email: 'alpha@example.com',
    currency: 'KWD',
  })

  await testDb.insert(schema.activities).values({
    id: BRANCH_A,
    tenantId: TENANT_A,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.branches).values({
    id: BRANCH_A,
    tenantId: TENANT_A,
    activityId: BRANCH_A,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.users).values({
    id: USER_A,
    tenantId: TENANT_A,
    email: 'owner@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Alpha Owner',
    role: 'owner',
  })

  await testDb.insert(schema.chartOfAccounts).values({
    id: ACCOUNT_A,
    tenantId: TENANT_A,
    name: 'Accounts Receivable',
    accountNumber: '1100',
    rootType: 'asset',
    accountType: 'receivable',
    currency: 'KWD',
    isActive: true,
  })

  await testDb.insert(schema.sales).values({
    id: SALE_A,
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    invoiceNo: 'INV-A-1',
    subtotal: '100.000',
    total: '100.000',
    paidAmount: '40.000',
    status: 'partial',
  })

  // The money of the customer that was paid at the counter.
  await testDb.insert(schema.payments).values({
    tenantId: TENANT_A,
    saleId: SALE_A,
    branchId: BRANCH_A,
    amount: '40.000',
    method: 'cash',
  })

  // A journal entry that was submitted, and one that was cancelled.
  await testDb.insert(schema.journalEntries).values([
    {
      id: JE_SUBMITTED,
      tenantId: TENANT_A,
      entryNumber: 'JE-1',
      postingDate: '2026-01-01',
      totalDebit: '10.000',
      totalCredit: '10.000',
      status: 'submitted',
      createdBy: USER_A,
    },
    {
      id: JE_CANCELLED,
      tenantId: TENANT_A,
      entryNumber: 'JE-2',
      postingDate: '2026-01-02',
      totalDebit: '5.000',
      totalCredit: '5.000',
      status: 'cancelled',
      cancelledAt: new Date('2026-01-03T00:00:00Z'),
      cancellationReason: 'The entry was wrong',
      createdBy: USER_A,
    },
  ])

  await testDb.insert(schema.journalEntryItems).values([
    {
      id: ITEM_SUBMITTED,
      tenantId: TENANT_A,
      journalEntryId: JE_SUBMITTED,
      accountId: ACCOUNT_A,
      debit: '10.000',
      credit: '0.000',
    },
    {
      id: ITEM_CANCELLED,
      tenantId: TENANT_A,
      journalEntryId: JE_CANCELLED,
      accountId: ACCOUNT_A,
      debit: '5.000',
      credit: '0.000',
    },
  ])

  await testDb.insert(schema.paymentEntries).values({
    id: PAYMENT_ENTRY,
    tenantId: TENANT_A,
    entryNumber: 'PE-1',
    paymentType: 'receive',
    postingDate: '2026-01-04',
    paidAmount: '15.000',
    receivedAmount: '15.000',
    totalAllocatedAmount: '15.000',
    unallocatedAmount: '0.000',
    status: 'submitted',
    createdBy: USER_A,
  })

  // Both entries were reconciled with the sale: one of them was a journal
  // entry that was submitted, the other one a journal entry that was
  // cancelled.
  await testDb.insert(schema.paymentEntryReferences).values([
    {
      tenantId: TENANT_A,
      paymentEntryId: PAYMENT_ENTRY,
      sourceJeItemId: ITEM_SUBMITTED,
      referenceType: 'sale',
      referenceId: SALE_A,
      totalAmount: '10.000',
      outstandingAmount: '0.000',
      allocatedAmount: '10.000',
    },
    {
      tenantId: TENANT_A,
      paymentEntryId: PAYMENT_ENTRY,
      sourceJeItemId: ITEM_CANCELLED,
      referenceType: 'sale',
      referenceId: SALE_A,
      totalAmount: '5.000',
      outstandingAmount: '0.000',
      allocatedAmount: '5.000',
    },
  ])
}, 240_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

describe('what a sale has been paid (PGlite)', () => {
  it('counts a journal entry that was submitted and ignores one that was cancelled', async () => {
    const allocations = await readSalePaymentAllocations(
      { elevated: true },
      COMPANY_SCOPE,
      getTestDb(),
      TENANT_A,
      SALE_A,
      'KWD',
    )

    // The payment of the counter counts.
    expect(allocations.directPaid).toBe('40.000')
    // The journal entry that was submitted counts.
    expect(allocations.jeAllocated).toBe('10.000')
    // The journal entry that was cancelled does not: the money of the
    // customer is not there any more.
    expect(allocations.jeAllocated).not.toBe('15.000')

    const { totalPaid, outstanding } = saleOutstanding(
      '100.000',
      allocations,
      'KWD',
    )
    expect(totalPaid).toBe('65.000')
    expect(outstanding).toBe('35.000')
  })

  it('counts a payment of the sale that was voided as no payment', async () => {
    await testDb
      .update(schema.payments)
      .set({ voidedAt: new Date('2026-01-05T00:00:00Z') })
      .where(eq(schema.payments.saleId, SALE_A))

    const allocations = await readSalePaymentAllocations(
      { elevated: true },
      COMPANY_SCOPE,
      getTestDb(),
      TENANT_A,
      SALE_A,
      'KWD',
    )
    expect(allocations.directPaid).toBe('0.000')

    const { outstanding } = saleOutstanding('100.000', allocations, 'KWD')
    expect(outstanding).toBe('75.000')

    await testDb
      .update(schema.payments)
      .set({ voidedAt: null })
      .where(eq(schema.payments.saleId, SALE_A))
  })

  it('does not bring back the money of a journal entry that was cancelled (fix round 8)', async () => {
    // A sale of 10.000: 2.000 were paid at the counter and 3.000 were
    // reconciled with a journal entry that was cancelled afterwards. The
    // header of the sale still carries the 3.000 of the journal entry, so
    // the 3.000 may not come back as money of the sale: the customer owes
    // 8.000.
    await testDb.insert(schema.sales).values({
      id: SALE_B,
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      invoiceNo: 'INV-A-2',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '5.000',
      status: 'partial',
    })
    await testDb.insert(schema.payments).values({
      tenantId: TENANT_A,
      saleId: SALE_B,
      branchId: BRANCH_A,
      amount: '2.000',
      method: 'cash',
    })
    // The reference of the reconciliation points at the journal entry
    // that was cancelled.
    await testDb.insert(schema.paymentEntryReferences).values({
      tenantId: TENANT_A,
      sourceJeItemId: ITEM_CANCELLED,
      referenceType: 'sale',
      referenceId: SALE_B,
      totalAmount: '3.000',
      outstandingAmount: '0.000',
      allocatedAmount: '3.000',
    })

    const allocations = await readSalePaymentAllocations(
      { elevated: true },
      COMPANY_SCOPE,
      getTestDb(),
      TENANT_A,
      SALE_B,
      'KWD',
    )

    // The journal entry was cancelled: it is not a payment of the sale.
    expect(allocations.jeAllocated).toBe('0.000')
    // And its money does not come back as the money of the header.
    expect(allocations.legacyHeaderPaid).toBe('0.000')

    const { outstanding } = saleOutstanding('10.000', allocations, 'KWD')
    expect(outstanding).toBe('8.000')
  })
})
