/** @jest-environment node */

import { NextRequest } from 'next/server'
import { closeAllPools, db } from '@/lib/db'
import {
  chartOfAccounts, customers, glEntries, journalEntries, journalEntryItems,
  paymentEntries, paymentEntryDeductions, paymentEntryReferences, paymentLedger, tenants, users,
} from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { GET } from '../accounts-receivable/route'

const uuid = (n: number) => `ec200000-0000-4000-8000-${String(n).padStart(12, '0')}`
const cutoff = '2026-12-18'
const journalDay = '2026-12-14'
const previousDay = '2026-12-17'
const followingDay = '2026-12-19'
const at = (day: string) => new Date(`${day}T13:00:00Z`)
const zero = '0.000'
let pg: Awaited<ReturnType<typeof createMigratedPglite>>

function company(n: number) {
  return {
    tenantId: uuid(n), userId: uuid(n + 1), slug: `ex2-ar-${n}`,
    ar: uuid(n + 2), income: uuid(n + 3), bank: uuid(n + 4), fee: uuid(n + 5),
  }
}
const primary = company(10)
const charged = company(20)
let active = primary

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
    id: active.userId, tenantId: active.tenantId, tenantSlug: active.slug,
    role: 'owner', isOwner: true, mode: 'company', businessType: 'retail',
  } }),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

async function seedCompany({ tenantId, userId, slug, ar, income, bank, fee }: ReturnType<typeof company>) {
  const email = `${slug}@example.com`
  await db.insert(tenants).values({ id: tenantId, name: slug, slug, email, currency: 'KWD' })
  await db.insert(users).values({ id: userId, tenantId, email, fullName: 'Fixture Owner', role: 'owner', passwordHash: 'fixture-only' })
  await db.insert(chartOfAccounts).values(([
    { id: ar, accountNumber: '1100', name: 'Receivable', rootType: 'asset', accountType: 'receivable' },
    { id: bank, accountNumber: '1000', name: 'Bank', rootType: 'asset', accountType: 'bank' },
    { id: income, accountNumber: '4000', name: 'Income', rootType: 'income', accountType: 'income_account' },
    { id: fee, accountNumber: '5100', name: 'Processing expense', rootType: 'expense', accountType: 'expense_account' },
  ] as const).map(account => ({ ...account, tenantId, currency: 'KWD' })))
}

const fixture = (n: number, ref: string) => ({
  partyId: uuid(n), journalId: uuid(n + 1), itemId: uuid(n + 2), offsetId: uuid(n + 3),
  paymentId: uuid(n + 4), journalNo: `EX2-JE-${ref}`, paymentNo: `EX2-PE-${ref}`,
})
const draft = fixture(100, 'DRAFT')
const future = fixture(110, 'FUTURE')
const sameDay = fixture(120, 'MATCH')
const jeCredit = fixture(130, 'CREDIT')
const withFee = fixture(200, 'MATCH')

type Fixture = ReturnType<typeof fixture>

async function seedJournal(c: ReturnType<typeof company>, f: Fixture, credit = false) {
  const { tenantId, userId, ar, income, bank } = c
  const { partyId, journalId, itemId, offsetId, journalNo } = f
  const party = { partyId, partyType: 'customer' as const }
  const amount = credit ? '1.235' : '12.000'
  await db.insert(customers).values({ id: partyId, tenantId, name: `Customer ${partyId}` })
  await db.insert(journalEntries).values({
    id: journalId, tenantId, entryNumber: journalNo, postingDate: journalDay, status: 'submitted',
    totalDebit: amount, totalCredit: amount, createdBy: userId, submittedBy: userId,
    createdAt: at(journalDay), submittedAt: at(journalDay),
  })
  const journalLines = [
    { accountId: ar, ...party, debit: credit ? zero : amount, credit: credit ? amount : zero },
    { accountId: credit ? bank : income, debit: credit ? amount : zero, credit: credit ? zero : amount },
  ]
  await db.insert(journalEntryItems).values(journalLines.map((line, i) => ({
    ...line, id: i === 0 ? itemId : offsetId, tenantId, journalEntryId: journalId,
  })))
  await db.insert(glEntries).values(journalLines.map(line => ({
    ...line, tenantId, postingDate: journalDay, voucherType: 'journal_entry',
    voucherId: journalId, voucherNumber: journalNo,
  })))
}

async function seedReceipt(
  c: ReturnType<typeof company>, f: Fixture, status: 'draft' | 'submitted',
  postingDate: string, linkedDay: string, chargedReceipt = false,
) {
  const { tenantId, userId, ar, bank, fee } = c
  const { partyId, journalNo, itemId, paymentId, paymentNo } = f
  const party = { partyId, partyType: 'customer' as const }
  const allocated = chargedReceipt ? '6.000' : '4.000'
  const free = chargedReceipt ? '4.000' : '6.000'
  const received = chargedReceipt ? '8.500' : '10.000'
  const deduction = chargedReceipt ? '1.500' : zero
  await db.insert(paymentEntries).values({
    id: paymentId, tenantId, ...party, entryNumber: paymentNo, paymentType: 'receive', status, postingDate,
    paidFromAccountId: ar, paidToAccountId: bank, paidAmount: '10.000', receivedAmount: received,
    totalAllocatedAmount: allocated, unallocatedAmount: free, writeOffAmount: deduction,
    createdAt: at(linkedDay), createdBy: userId,
    submittedAt: status === 'submitted' ? at(linkedDay) : null,
    submittedBy: status === 'submitted' ? userId : null,
  })
  await db.insert(paymentEntryReferences).values({
    tenantId, paymentEntryId: paymentId, referenceType: 'journal_entry', referenceId: itemId,
    referenceNumber: journalNo, totalAmount: '12.000', outstandingAmount: '12.000',
    allocatedAmount: allocated, createdAt: at(linkedDay),
  })
  if (chargedReceipt) {
    await db.insert(paymentEntryDeductions).values({ tenantId, paymentEntryId: paymentId, accountId: fee, amount: deduction })
  }
  if (status === 'draft') return

  const target = { againstVoucherType: 'journal_entry', againstVoucherId: itemId }
  const voucher = { tenantId, postingDate, voucherType: 'payment_entry', voucherId: paymentId }
  const gl = { ...voucher, voucherNumber: paymentNo }
  await db.insert(glEntries).values([
    { ...gl, accountId: bank, debit: received, credit: zero },
    { ...gl, accountId: ar, ...party, ...target, debit: zero, credit: allocated },
    { ...gl, accountId: ar, ...party, debit: zero, credit: free },
    ...(chargedReceipt ? [{ ...gl, accountId: fee, debit: deduction, credit: zero }] : []),
  ])
  const ledger = { ...voucher, ...party, accountId: ar, accountType: 'receivable' as const }
  await db.insert(paymentLedger).values([
    { ...ledger, ...target, amount: `-${allocated}` },
    { ...ledger, amount: `-${free}` },
  ])
}

async function snapshot() {
  return {
    customers: await db.select().from(customers).orderBy(customers.id),
    journals: await db.select().from(journalEntries).orderBy(journalEntries.id),
    items: await db.select().from(journalEntryItems).orderBy(journalEntryItems.id),
    receipts: await db.select().from(paymentEntries).orderBy(paymentEntries.id),
    references: await db.select().from(paymentEntryReferences).orderBy(paymentEntryReferences.id),
    deductions: await db.select().from(paymentEntryDeductions).orderBy(paymentEntryDeductions.id),
    paymentLedger: await db.select().from(paymentLedger).orderBy(paymentLedger.id),
    gl: await db.select().from(glEntries).orderBy(glEntries.id),
  }
}

type Invoice = { id: string; invoiceNo: string; total: number; paidAmount: number; outstanding: number }
type Credit = { id: string; entryNumber: string; sourceType: string; totalAmount: number; allocatedAmount: number; unallocated: number }
type Row = { customerId: string; invoices: Invoice[]; payments: Credit[]; current: number; total: number }
type Report = { data: Row[]; totals: { total: number }; filters: { asOfDate: string } }

async function report(c: ReturnType<typeof company>): Promise<Report> {
  active = c
  const response = await GET(new NextRequest(`http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${cutoff}`))
  const body = await response.json()
  expect({ status: response.status, error: body.error }).toEqual({ status: 200, error: undefined })
  expect(body.filters).toEqual({ asOfDate: cutoff })
  return body
}

function rowFor(body: Report, f: Fixture) {
  const row = body.data.find(r => r.customerId === f.partyId)
  if (!row) throw new Error(`Missing aging row for ${f.journalNo}`)
  return row
}

function invoice(f: Fixture, paidAmount: number, outstanding: number) {
  return expect.objectContaining({ id: f.itemId, invoiceNo: `${f.journalNo} (JE)`, total: 12, paidAmount, outstanding })
}

function credit(f: Fixture, allocatedAmount: number, unallocated: number) {
  return expect.objectContaining({
    id: f.paymentId, entryNumber: f.paymentNo, sourceType: 'payment_entry', totalAmount: 10, allocatedAmount, unallocated,
  })
}

describe('EX2 customer JE receivables', () => {
  let mainReport: Report, chargedReport: Report
  let before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>

  beforeAll(async () => {
    pg = await createMigratedPglite()
    await seedCompany(primary)
    await seedCompany(charged)
    for (const f of [draft, future, sameDay]) await seedJournal(primary, f)
    await seedJournal(primary, jeCredit, true)
    await seedJournal(charged, withFee)
    await seedReceipt(primary, draft, 'draft', previousDay, previousDay)
    await seedReceipt(primary, future, 'submitted', followingDay, previousDay)
    await seedReceipt(primary, sameDay, 'submitted', cutoff, cutoff)
    await seedReceipt(charged, withFee, 'submitted', cutoff, cutoff, true)

    before = await snapshot()
    mainReport = await report(primary)
    chargedReport = await report(charged)
    after = await snapshot()
  }, 240_000)

  afterAll(async () => {
    try {
      await closeAllPools()
    } finally {
      if (pg) await pg.close()
    }
  })

  it.each([
    ['draft', draft],
    ['submitted with future posting date', future],
  ] as const)('does not count the retained reference of a %s receipt', (_label, f) => {
    expect(rowFor(mainReport, f)).toMatchObject({ invoices: [invoice(f, 0, 12)], payments: [], current: 12, total: 12 })
  })

  it('counts same-day allocated 4 and free 6 separately without changing voucher signs', () => {
    expect(rowFor(mainReport, sameDay)).toMatchObject({
      invoices: [invoice(sameDay, 4, 8)], payments: [credit(sameDay, 4, 6)], current: 2, total: 2,
    })
    const gl = before.gl.filter(line => line.voucherId === sameDay.paymentId || line.voucherId === sameDay.journalId)
    expect(gl).toHaveLength(5)
    expect(gl).toEqual(expect.arrayContaining([
      expect.objectContaining({ voucherId: sameDay.journalId, accountId: primary.ar, debit: '12.000', credit: zero }),
      expect.objectContaining({ voucherId: sameDay.journalId, accountId: primary.income, debit: zero, credit: '12.000' }),
      expect.objectContaining({ voucherId: sameDay.paymentId, accountId: primary.bank, debit: '10.000', credit: zero }),
      expect.objectContaining({ voucherId: sameDay.paymentId, accountId: primary.ar, debit: zero, credit: '4.000', againstVoucherId: sameDay.itemId }),
      expect.objectContaining({ voucherId: sameDay.paymentId, accountId: primary.ar, debit: zero, credit: '6.000', againstVoucherId: null }),
    ]))
  })

  it('keeps tenant identities separate and a customer credit JE on the credit side', () => {
    expect(mainReport.data.map(row => row.customerId).sort()).toEqual([draft, future, sameDay, jeCredit].map(f => f.partyId).sort())
    expect(chargedReport.data.map(row => row.customerId)).toEqual([withFee.partyId])
    expect(rowFor(mainReport, jeCredit)).toMatchObject({
      invoices: [],
      payments: [expect.objectContaining({ id: jeCredit.itemId, sourceType: 'journal_entry', totalAmount: 1.235, allocatedAmount: 0, unallocated: 1.235 })],
      current: -1.235, total: -1.235,
    })
  })

  it('characterizes the documented AR deduction formula separately from stored available credit', () => {
    expect(before.receipts.find(pe => pe.id === withFee.paymentId)).toMatchObject({
      paidAmount: '10.000', receivedAmount: '8.500', totalAllocatedAmount: '6.000',
      unallocatedAmount: '4.000', writeOffAmount: '1.500',
    })
    expect(rowFor(chargedReport, withFee)).toMatchObject({
      invoices: [invoice(withFee, 6, 6)], payments: [credit(withFee, 6, 2.5)], current: 3.5, total: 3.5,
    })
    expect(chargedReport.totals.total).toBe(3.5)
  })

  it('leaves both tenants and their journal, receipt, reference, deduction and ledger data unchanged after GET', () => {
    expect(after).toEqual(before)
  })
})

describe('EX2-ROUND legacy mixed-source SAR allocation', () => {
  const sar = { ...company(30), slug: 'ex2-round-sar' }
  const target = fixture(300, 'ROUND-TARGET')
  const source = fixture(310, 'ROUND-CREDIT')
  const { tenantId, userId, slug, ar, income, bank } = sar
  const party = { partyId: target.partyId, partyType: 'customer' as const }

  beforeAll(async () => {
    pg = await createMigratedPglite()
    const email = `${slug}@example.com`
    await db.insert(tenants).values({ id: tenantId, name: slug, slug, email, currency: 'SAR' })
    await db.insert(users).values({ id: userId, tenantId, email, fullName: 'EX2-ROUND', role: 'owner', passwordHash: 'fixture-only' })
    await db.insert(chartOfAccounts).values(([
      { id: ar, accountNumber: '1100', name: 'EX2-ROUND Receivable', rootType: 'asset', accountType: 'receivable' },
      { id: income, accountNumber: '4000', name: 'EX2-ROUND Income', rootType: 'income', accountType: 'income_account' },
      { id: bank, accountNumber: '1000', name: 'EX2-ROUND Bank', rootType: 'asset', accountType: 'bank' },
    ] as const).map(account => ({ ...account, tenantId, currency: 'SAR' })))
    await db.insert(customers).values({ id: party.partyId, tenantId, name: 'EX2-ROUND Customer' })
    await db.insert(journalEntries).values([
      { id: target.journalId, entryNumber: target.journalNo, totalDebit: '12.000', totalCredit: '12.000' },
      { id: source.journalId, entryNumber: source.journalNo, totalDebit: '1.000', totalCredit: '1.000' },
    ].map(journal => ({
      ...journal, tenantId, postingDate: journalDay, status: 'submitted' as const,
      createdBy: userId, submittedBy: userId, createdAt: at(journalDay), submittedAt: at(journalDay),
    })))
    await db.insert(journalEntryItems).values([
      { id: target.itemId, journalEntryId: target.journalId, accountId: ar, ...party, debit: '12.000', credit: zero },
      { id: target.offsetId, journalEntryId: target.journalId, accountId: income, debit: zero, credit: '12.000' },
      { id: source.itemId, journalEntryId: source.journalId, accountId: ar, ...party, debit: zero, credit: '1.000' },
      { id: source.offsetId, journalEntryId: source.journalId, accountId: bank, debit: '1.000', credit: zero },
    ].map(item => ({ ...item, tenantId })))
    await db.insert(paymentEntries).values({
      id: target.paymentId, tenantId, entryNumber: target.paymentNo, ...party,
      paymentType: 'receive', status: 'submitted', postingDate: journalDay,
      paidFromAccountId: ar, paidToAccountId: bank, paidAmount: '1.000', receivedAmount: '1.000',
      totalAllocatedAmount: '0.005', unallocatedAmount: '0.995',
      createdBy: userId, submittedBy: userId, createdAt: at(journalDay), submittedAt: at(journalDay),
    })
    // These are stored legacy values, not inputs to a current two-decimal SAR writer.
    const reference = {
      tenantId, referenceType: 'journal_entry', referenceId: target.itemId,
      referenceNumber: target.journalNo, totalAmount: '12.000', outstandingAmount: '12.000',
      allocatedAmount: '0.005', createdAt: at(previousDay),
    }
    await db.insert(paymentEntryReferences).values([
      { ...reference, paymentEntryId: target.paymentId },
      { ...reference, sourceJeItemId: source.itemId },
    ])
  }, 240_000)

  afterAll(async () => {
    try {
      await closeAllPools()
    } finally {
      if (pg) await pg.close()
    }
  })

  it('rounds the total allocation to the target JE debit once after combining receipt and JE credit links', async () => {
    // Baseline GET sums both stored numeric amounts before applying SAR precision.
    const row = rowFor(await report(sar), target)
    expect(row.invoices).toEqual([invoice(target, 0.01, 11.99)])
  })
})
