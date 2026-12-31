/** @jest-environment node */

import { NextRequest } from 'next/server'
import { closeAllPools, db } from '@/lib/db'
import {
  activities, branches, chartOfAccounts, glEntries, journalEntries, journalEntryItems,
  paymentEntries, paymentEntryReferences, paymentLedger, purchases, purchasePayments,
  suppliers, tenants, users, userScopes,
} from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { GET } from '../accounts-payable/route'

const id = (n: number) => `1a170000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (date: string, time = '10:00:00') => new Date(`${date}T${time}Z`)
const invoiceDay = '2026-12-01'
const paymentDay = '2026-12-02'
const priorDay = '2026-12-07'
const matchingDay = '2026-12-08'

function company(n: number, slug: string) {
  return {
    tenantId: id(n), branchA: id(n + 1), branchB: id(n + 2), ownerId: id(n + 3),
    bankId: id(n + 4), apId: id(n + 5), inventoryId: id(n + 6), slug,
  }
}

const home = company(100, 'ex1-journal-history')
const foreign = company(200, 'ex1-journal-history-other')
const accountantId = id(107)
const core = { supplier: id(110), invoice: id(111), source: id(115), link: id(119) }
const mirror = { supplier: id(130), purchase: id(131), source: id(135), link: id(139) }
const unrelated = { supplier: id(210), invoice: id(211) }
let pg: Awaited<ReturnType<typeof createMigratedPglite>>
let sessionCompany = home
let isScoped = false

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
    id: isScoped ? accountantId : sessionCompany.ownerId,
    tenantId: sessionCompany.tenantId,
    role: isScoped ? 'accounts_manager' : 'owner',
    isOwner: !isScoped, mode: 'company', businessType: 'retail', tenantSlug: sessionCompany.slug,
  } }),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

type Company = ReturnType<typeof company>

async function seedCompany(c: Company) {
  const email = `${c.slug}@example.com`
  await db.insert(tenants).values({ id: c.tenantId, name: c.slug, slug: c.slug, email, currency: 'KWD' })
  await db.insert(activities).values({ id: c.branchA, tenantId: c.tenantId, name: 'Retail', businessType: 'retail', isDefault: true })
  await db.insert(branches).values([
    { id: c.branchA, tenantId: c.tenantId, activityId: c.branchA, code: 'A', name: 'A', isDefault: true },
    { id: c.branchB, tenantId: c.tenantId, activityId: c.branchA, code: 'B', name: 'B' },
  ])
  await db.insert(users).values({ id: c.ownerId, tenantId: c.tenantId, email, fullName: 'Owner', role: 'owner', passwordHash: 'fixture-only' })
  await db.insert(chartOfAccounts).values([
    { id: c.bankId, tenantId: c.tenantId, name: 'Bank', accountNumber: '1010', rootType: 'asset', accountType: 'bank', currency: 'KWD' },
    { id: c.inventoryId, tenantId: c.tenantId, name: 'Stock', accountNumber: '1200', rootType: 'asset', accountType: 'stock', currency: 'KWD' },
    { id: c.apId, tenantId: c.tenantId, name: 'Payables', accountNumber: '2010', rootType: 'liability', accountType: 'payable', currency: 'KWD' },
  ])
}

async function postedVoucher(c: Company, n: number, supplierId: string, number: string, amount: string, kind: 'invoice' | 'payment' | 'purchase') {
  const voucherId = id(n + 1)
  const postingDate = kind === 'payment' ? paymentDay : invoiceDay
  const voucherType = kind === 'purchase' ? 'purchase' : 'journal_entry'
  const party = { partyType: 'supplier' as const, partyId: supplierId }
  const lines = kind === 'payment'
    ? [
        { accountId: c.apId, debit: amount, credit: '0.000', ...party },
        { accountId: c.bankId, debit: '0.000', credit: amount },
      ]
    : [
        { accountId: c.apId, debit: '0.000', credit: amount, ...party },
        { accountId: c.inventoryId, debit: amount, credit: '0.000' },
      ]
  if (kind === 'purchase') {
    await db.insert(purchases).values({
      id: voucherId, tenantId: c.tenantId, branchId: c.branchB, createdBy: c.ownerId, supplierId,
      purchaseNo: number, subtotal: amount, total: amount, paymentTerm: 'credit',
      paidAmount: '4.001', status: 'partial', createdAt: at(postingDate),
    })
  } else {
    await db.insert(journalEntries).values({
      id: voucherId, tenantId: c.tenantId, entryNumber: number, postingDate,
      totalDebit: amount, totalCredit: amount, status: 'submitted',
      createdBy: c.ownerId, submittedBy: c.ownerId, createdAt: at(postingDate), submittedAt: at(postingDate),
    })
    await db.insert(journalEntryItems).values(lines.map((line, i) => ({
      ...line, id: id(n + i * 2), tenantId: c.tenantId, journalEntryId: voucherId,
    })))
  }
  await db.insert(glEntries).values(lines.map((line, i) => ({
    ...line, id: id(n + 1000 + i), tenantId: c.tenantId, postingDate, voucherType, voucherId, voucherNumber: number,
  })))
}

async function bookSnapshot() {
  return {
    gl: await db.select().from(glEntries).orderBy(glEntries.id),
    journals: await db.select().from(journalEntries).orderBy(journalEntries.id),
    journalItems: await db.select().from(journalEntryItems).orderBy(journalEntryItems.id),
    references: await db.select().from(paymentEntryReferences).orderBy(paymentEntryReferences.id),
    settlementLedger: await db.select().from(paymentLedger).orderBy(paymentLedger.id),
    paymentEntries: await db.select().from(paymentEntries).orderBy(paymentEntries.id),
    purchasePayments: await db.select().from(purchasePayments).orderBy(purchasePayments.id),
    purchases: await db.select().from(purchases).orderBy(purchases.id),
  }
}

async function getReport(day: string, c = home, scoped = false) {
  const before = await bookSnapshot()
  sessionCompany = c
  isScoped = scoped
  try {
    const response = await GET(new NextRequest(`http://localhost/api/accounting/reports/accounts-payable?asOfDate=${day}`))
    return { status: response.status, body: await response.json() }
  } finally {
    sessionCompany = home
    isScoped = false
    expect(await bookSnapshot()).toEqual(before)
  }
}

async function report(day: string, c = home) {
  const { status, body } = await getReport(day, c)
  expect({ status, filters: body.filters }).toEqual({ status: 200, filters: { asOfDate: day } })
  return body as { data: { supplierId: string }[]; totals: { current: number; total: number } }
}

const invoice = (itemId: string, purchaseNo: string, total: number, paidAmount: number, outstanding: number) =>
  expect.objectContaining({ id: itemId, purchaseNo, date: invoiceDay, total, paidAmount, outstanding, agingBucket: 'current' })
const credit = (itemId: string, entryNumber: string, totalAmount: number, allocatedAmount: number, unallocated: number) =>
  expect.objectContaining({ id: itemId, entryNumber, date: paymentDay, sourceType: 'journal_entry', totalAmount, allocatedAmount, unallocated, agingBucket: 'current' })
const balance = (supplierId: string, total: number, invoices: unknown[], payments: unknown[]) =>
  expect.objectContaining({ supplierId, current: total, total, invoices, payments })

function retainedLink(id: string, sourceJeItemId: string, referenceType: 'journal_entry' | 'purchase', referenceId: string, referenceNumber: string, totalAmount: string, allocatedAmount: string) {
  return {
    id, tenantId: home.tenantId, paymentEntryId: null, sourceJeItemId, referenceType, referenceId,
    referenceNumber, totalAmount, outstandingAmount: totalAmount, allocatedAmount, createdAt: at(matchingDay),
  }
}

const links = [
  retainedLink(core.link, core.source, 'journal_entry', core.invoice, 'JE-INVOICE', '12.000', '4.000'),
  retainedLink(mirror.link, mirror.source, 'purchase', mirror.purchase, 'PU-MIRROR', '12.005', '4.001'),
]

describe('EX1 AP report history for retained supplier JE links', () => {
  beforeAll(async () => {
    pg = await createMigratedPglite()
    await seedCompany(home)
    await seedCompany(foreign)
    await db.insert(users).values({
      id: accountantId, tenantId: home.tenantId, email: 'scoped@example.com', fullName: 'Scoped Accountant',
      role: 'accounts_manager', accessMode: 'scoped', passwordHash: 'fixture-only',
    })
    await db.insert(userScopes).values({ tenantId: home.tenantId, userId: accountantId, branchId: home.branchA })
    await db.insert(suppliers).values([
      { id: core.supplier, tenantId: home.tenantId, name: 'EX1 Journal Supplier' },
      { id: mirror.supplier, tenantId: home.tenantId, name: 'EX1 Purchase Supplier' },
      { id: unrelated.supplier, tenantId: foreign.tenantId, name: 'EX1 Journal Supplier' },
    ])
    await postedVoucher(home, 111, core.supplier, 'JE-INVOICE', '12.000', 'invoice')
    await postedVoucher(home, 115, core.supplier, 'JE-PAYMENT', '10.000', 'payment')
    await postedVoucher(home, 130, mirror.supplier, 'PU-MIRROR', '12.005', 'purchase')
    await postedVoucher(home, 135, mirror.supplier, 'JE-MIRROR', '10.003', 'payment')
    await postedVoucher(foreign, 211, unrelated.supplier, 'JE-INVOICE', '3.007', 'invoice')
    await db.insert(paymentEntryReferences).values(links)
  }, 240_000)

  afterAll(async () => {
    try {
      await closeAllPools()
    } finally {
      if (pg) await pg.close()
    }
  })

  it('preserves the retained link identities and the signed, balanced original GL vouchers', async () => {
    const books = await bookSnapshot()
    expect(books.references).toMatchObject(links)
    expect(books.gl.map(({ tenantId, accountId, voucherType, voucherId, debit, credit }) =>
      [tenantId, accountId, voucherType, voucherId, debit, credit],
    )).toEqual([
      [home.tenantId, home.apId, 'journal_entry', id(112), '0.000', '12.000'],
      [home.tenantId, home.inventoryId, 'journal_entry', id(112), '12.000', '0.000'],
      [home.tenantId, home.apId, 'journal_entry', id(116), '10.000', '0.000'],
      [home.tenantId, home.bankId, 'journal_entry', id(116), '0.000', '10.000'],
      [home.tenantId, home.apId, 'purchase', mirror.purchase, '0.000', '12.005'],
      [home.tenantId, home.inventoryId, 'purchase', mirror.purchase, '12.005', '0.000'],
      [home.tenantId, home.apId, 'journal_entry', id(136), '10.003', '0.000'],
      [home.tenantId, home.bankId, 'journal_entry', id(136), '0.000', '10.003'],
      [foreign.tenantId, foreign.apId, 'journal_entry', id(212), '0.000', '3.007'],
      [foreign.tenantId, foreign.inventoryId, 'journal_entry', id(212), '3.007', '0.000'],
    ])
  })

  it.each([
    { day: priorDay, stage: 'before', allocated: 0, due: 12, free: 10 },
    { day: matchingDay, stage: 'after', allocated: 4, due: 8, free: 6 },
  ])('shows the JE invoice and supplier credit $stage the dated match with the same 2.000 net', async ({ day, allocated, due, free }) => {
    const { data, totals } = await report(day)
    expect({ supplier: data.find(row => row.supplierId === core.supplier), totals }).toEqual({
      supplier: balance(core.supplier, 2, [invoice(core.invoice, 'JE-INVOICE (JE)', 12, allocated, due)], [
        credit(core.source, 'JE-PAYMENT (JE)', 10, allocated, free),
      ]),
      totals: { current: 4.002, days31to60: 0, days61to90: 0, over90: 0, total: 4.002 },
    })
  })

  it.each([
    { day: priorDay, stage: 'before', allocated: 0, due: 12.005, free: 10.003 },
    { day: matchingDay, stage: 'after', allocated: 4.001, due: 8.004, free: 6.002 },
  ])('uses the retained JE source to age the purchase and its credit $stage the dated match', async ({ day, allocated, due, free }) => {
    const { data } = await report(day)
    expect(data.find(row => row.supplierId === mirror.supplier)).toEqual(
      balance(mirror.supplier, 2.002, [invoice(mirror.purchase, 'PU-MIRROR', 12.005, allocated, due)], [
        credit(mirror.source, 'JE-MIRROR (JE)', 10.003, allocated, free),
      ]),
    )
  })

  it('keeps same-numbered journals in their own tenant and refuses a branch-only accountant', async () => {
    const ownReport = await report(matchingDay)
    expect(ownReport.data.map(row => row.supplierId).sort()).toEqual([core.supplier, mirror.supplier])
    const foreignReport = await report(matchingDay, foreign)
    expect(foreignReport.data).toEqual([
      balance(unrelated.supplier, 3.007, [invoice(unrelated.invoice, 'JE-INVOICE (JE)', 3.007, 0, 3.007)], []),
    ])
    expect(foreignReport.totals).toMatchObject({ current: 3.007, total: 3.007 })
    expect(await getReport(matchingDay, home, true)).toEqual({
      status: 403,
      body: { error: 'This screen is only available to company-wide users.', reason: 'COMPANY_SCOPE_REQUIRED' },
    })
  })
})
