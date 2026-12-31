/** @jest-environment node */

import { NextRequest } from 'next/server'
import { closeAllPools, db } from '@/lib/db'
import {
  activities, branches, chartOfAccounts, glEntries, journalEntries, journalEntryItems,
  paymentEntries, paymentEntryReferences, paymentLedger, suppliers, tenants, users,
} from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { GET } from '../accounts-payable/route'

const id = (n: number) => `1a100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (day: string) => new Date(`${day}T10:00:00Z`)
const tenantId = id(1), branchId = id(2), ownerId = id(3)
const bank = id(4), stock = id(5), ap = id(6)
const invoiceDay = '2026-12-01', cutoff = '2026-12-08'
const slug = 'ex1-journal-source', email = `${slug}@example.com`
let pg: Awaited<ReturnType<typeof createMigratedPglite>>

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
        (await pool.connect()).query(q, v),
    }
  }
  return { getSharedPool: makePool, getTenantPool: makePool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: {
    id: ownerId, tenantId, role: 'owner', isOwner: true, mode: 'company', businessType: 'retail', tenantSlug: slug,
  } }),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const cases = [
  { n: 100, label: 'draft', status: 'draft', created: '2026-12-05', postingDate: '2026-12-05', applies: false },
  { n: 200, label: 'submitted but posted after cutoff', status: 'submitted', created: '2026-12-05', postingDate: '2026-12-09', applies: false },
  { n: 300, label: 'submitted on cutoff', status: 'submitted', created: cutoff, postingDate: cutoff, applies: true },
  { n: 400, label: 'cancelled before cutoff', status: 'cancelled', created: '2026-12-05', postingDate: '2026-12-05', applies: false },
] as const

async function seedSource({ n, status, created, postingDate }: typeof cases[number]) {
  const supplierId = id(n), journalId = id(n + 1), itemId = id(n + 2), paymentId = id(n + 4)
  const party = { partyType: 'supplier' as const, partyId: supplierId }
  const createdAt = at(created)
  await db.insert(suppliers).values({ id: supplierId, tenantId, name: `Supplier ${n}` })
  await db.insert(journalEntries).values({
    id: journalId, tenantId, entryNumber: `JE-${n}`, postingDate: invoiceDay, status: 'submitted',
    totalDebit: '12.000', totalCredit: '12.000', createdBy: ownerId, submittedBy: ownerId,
    createdAt: at(invoiceDay), submittedAt: at(invoiceDay),
  })
  const invoice = [
    { accountId: ap, ...party, debit: '0.000', credit: '12.000' },
    { accountId: stock, debit: '12.000', credit: '0.000' },
  ]
  await db.insert(journalEntryItems).values(invoice.map((line, i) => ({
    ...line, id: id(n + 2 + i), tenantId, journalEntryId: journalId,
  })))
  await db.insert(paymentEntries).values({
    id: paymentId, tenantId, ...party, entryNumber: `PE-${n}`, paymentType: 'pay', status, postingDate,
    paidFromAccountId: bank, paidToAccountId: ap, paidAmount: '10.000', receivedAmount: '10.000',
    totalAllocatedAmount: '4.000', unallocatedAmount: '6.000', createdAt, createdBy: ownerId,
    submittedAt: status === 'draft' ? null : createdAt, submittedBy: status === 'draft' ? null : ownerId,
    cancelledAt: status === 'cancelled' ? at('2026-12-07') : null, cancelledBy: status === 'cancelled' ? ownerId : null,
  })
  await db.insert(paymentEntryReferences).values({
    id: id(n + 5), tenantId, paymentEntryId: paymentId, referenceType: 'journal_entry', referenceId: itemId,
    referenceNumber: `JE-${n}`, totalAmount: '12.000', outstandingAmount: '12.000', allocatedAmount: '4.000', createdAt,
  })
  const lines: (typeof glEntries.$inferInsert)[] = invoice.map((line, i) => ({
    ...line, id: id(n + 6 + i), tenantId, postingDate: invoiceDay, voucherType: 'journal_entry',
    voucherId: journalId, voucherNumber: `JE-${n}`,
  }))
  if (status !== 'draft') {
    const payment = { tenantId, postingDate, voucherType: 'payment_entry', voucherId: paymentId, voucherNumber: `PE-${n}` }
    lines.push(
      { ...payment, id: id(n + 8), accountId: ap, ...party, debit: '10.000', credit: '0.000' },
      { ...payment, id: id(n + 9), accountId: bank, debit: '0.000', credit: '10.000' },
    )
    if (status === 'cancelled') {
      const reversal = { ...payment, voucherNumber: `REV-PE-${n}`, remarks: 'Reversal:' }
      lines.push(
        { ...reversal, id: id(n + 10), accountId: ap, ...party, debit: '0.000', credit: '10.000' },
        { ...reversal, id: id(n + 11), accountId: bank, debit: '10.000', credit: '0.000' },
      )
    }
  }
  await db.insert(glEntries).values(lines)
  return lines
}

async function snapshot() {
  return {
    suppliers: await db.select().from(suppliers).orderBy(suppliers.id),
    journals: await db.select().from(journalEntries).orderBy(journalEntries.id),
    items: await db.select().from(journalEntryItems).orderBy(journalEntryItems.id),
    payments: await db.select().from(paymentEntries).orderBy(paymentEntries.id),
    links: await db.select().from(paymentEntryReferences).orderBy(paymentEntryReferences.id),
    ledger: await db.select().from(paymentLedger).orderBy(paymentLedger.id),
    gl: await db.select().from(glEntries).orderBy(glEntries.id),
  }
}

describe('EX1 AP supplier JE invoice with a retained payment entry reference', () => {
  let rows: { supplierId: string }[]
  const expectedGl: (typeof glEntries.$inferInsert)[] = []
  beforeAll(async () => {
    pg = await createMigratedPglite()
    await db.insert(tenants).values({ id: tenantId, slug, name: slug, email, currency: 'KWD' })
    await db.insert(activities).values({ id: branchId, tenantId, name: 'Retail', businessType: 'retail', isDefault: true })
    await db.insert(branches).values({ id: branchId, tenantId, activityId: branchId, code: 'A', name: 'A', isDefault: true })
    await db.insert(users).values({ id: ownerId, tenantId, email, fullName: 'Owner', role: 'owner', passwordHash: 'fixture-only' })
    await db.insert(chartOfAccounts).values([
      { id: bank, tenantId, name: 'Bank', accountNumber: '1010', rootType: 'asset', accountType: 'bank', currency: 'KWD' },
      { id: stock, tenantId, name: 'Stock', accountNumber: '1200', rootType: 'asset', accountType: 'stock', currency: 'KWD' },
      { id: ap, tenantId, name: 'Payables', accountNumber: '2010', rootType: 'liability', accountType: 'payable', currency: 'KWD' },
    ])
    for (const source of cases) expectedGl.push(...await seedSource(source))
    const before = await snapshot()
    try {
      const result = await GET(new NextRequest(`http://localhost/api/accounting/reports/accounts-payable?asOfDate=${cutoff}`))
      const body = await result.json()
      expect({ status: result.status, filters: body.filters }).toEqual({ status: 200, filters: { asOfDate: cutoff } })
      rows = body.data
    } finally {
      expect(await snapshot()).toEqual(before)
    }
  }, 240_000)

  afterAll(async () => {
    try { await closeAllPools() } finally { if (pg) await pg.close() }
  })

  it('retains the PE-to-item links and exact signed vouchers including the cancellation pair', async () => {
    const books = await snapshot()
    expect(books.gl).toMatchObject(expectedGl)
    expect(books.links).toMatchObject(cases.map(({ n, created }) => ({
      id: id(n + 5), tenantId, paymentEntryId: id(n + 4), sourceJeItemId: null,
      referenceType: 'journal_entry', referenceId: id(n + 2), allocatedAmount: '4.000', createdAt: at(created),
    })))
  })

  it.each(cases)('$label: counts only effective amounts on both sides', ({ n, applies }) => {
    const net = applies ? 2 : 12
    expect(rows.filter(row => row.supplierId === id(n))).toMatchObject([{
      supplierId: id(n), current: net, total: net,
      invoices: [{
        id: id(n + 2), purchaseNo: `JE-${n} (JE)`, date: invoiceDay, status: 'submitted',
        total: 12, paidAmount: applies ? 4 : 0, outstanding: applies ? 8 : 12,
      }],
      payments: applies ? [{
        id: id(n + 4), sourceType: 'payment_entry', entryNumber: `PE-${n}`, date: cutoff,
        totalAmount: 10, allocatedAmount: 4, unallocated: 6,
      }] : [],
    }])
  })
})
