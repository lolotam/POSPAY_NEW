/** @jest-environment node */

import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/reports/aged-payables/route'
import { closeAllPools, db } from '@/lib/db'
import {
  activities, branches, chartOfAccounts, fiscalYears, journalEntries, journalEntryItems,
  paymentEntries, paymentEntryReferences, purchases, purchasePayments, suppliers, tenants, users, userScopes,
} from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import type { getAgedPayables } from '../inventory'

const id = (n: number) => `1a120000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (timestamp: string) => new Date(`${timestamp}Z`)
const actor = (n: number, company: number, role: 'owner' | 'manager') => ({ id: id(n), tenantId: id(company), role })
const owner = actor(3, 1, 'owner')
const eastManager = actor(4, 1, 'manager')
const emptyManager = actor(5, 1, 'manager')
const foreignOwner = actor(103, 101, 'owner')
let sessionActor = owner
let pg: Awaited<ReturnType<typeof createMigratedPglite>>

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      async query(q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) {
        const client = await pool.connect()
        try {
          return await client.query(q, v)
        } finally {
          client.release()
        }
      },
    }
  }
  return { getSharedPool: makePool, getTenantPool: makePool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: {
    ...sessionActor, mode: 'company', businessType: 'retail', isOwner: sessionActor.role === 'owner',
  } }),
  resolveUserId: async () => sessionActor.id,
  resolveUserIdRequired: async () => sessionActor.id,
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const east = id(2)
const west = id(6)
const year = id(9)
const bank = id(7)
const ap = id(8)
const names = { East: id(10), West: id(11), Journal: id(12), Direct: id(13), Late: id(14), Midnight: id(15), Allocated: id(16), JournalAllocated: id(17) }
const foreignSupplier = id(110)
const directPurchaseId = id(23)
const allocatedPurchaseId = id(26)
const journalAllocatedItemId = id(54)

type Report = Awaited<ReturnType<typeof getAgedPayables>>

async function report(asOfDate: string, who = owner): Promise<Report> {
  sessionActor = who
  try {
    const response = await GET(new NextRequest(`http://localhost/api/reports/aged-payables?asOfDate=${asOfDate}`))
    expect(response.status).toBe(200)
    const body: Report = await response.json()
    expect(body.asOfDate).toBe(asOfDate)
    return body
  } finally {
    sessionActor = owner
  }
}

const totals = (total: number) => ({ current: total, days30: 0, days60: 0, days90Plus: 0, total })
const supplierRow = (supplierId: string, supplierName: string, total: number) => ({ supplierId, supplierName, ...totals(total) })
const supplier = (body: Report, supplierId: string) => body.data.find(row => row.supplierId === supplierId)

async function seedCompany(who: typeof owner, branchId: string, slug: string) {
  const { tenantId } = who
  const email = `${slug}@example.com`
  await db.insert(tenants).values({ id: tenantId, name: slug, slug, email, currency: 'KWD', timezone: 'UTC' })
  await db.insert(activities).values({ id: branchId, tenantId, name: 'Retail', businessType: 'retail', isDefault: true })
  await db.insert(branches).values({ id: branchId, tenantId, activityId: branchId, code: 'A', name: 'East', isDefault: true })
  await db.insert(users).values({ id: who.id, tenantId, email, fullName: 'Owner', role: who.role, passwordHash: 'fixture-only', accessMode: 'company', isActive: true })
}

function purchase(purchaseId: string, purchaseNo: string, supplierId: string, total: string, date: string,
  settlement: Pick<typeof purchases.$inferInsert, 'paidAmount' | 'status'> = {}, who = owner, branchId = east) {
  return {
    id: purchaseId, purchaseNo, tenantId: who.tenantId, branchId, supplierId, total, subtotal: total,
    paymentTerm: 'credit', createdAt: at(date), createdBy: who.id, ...settlement,
  }
}

async function seedJournal(n: number, supplierId: string, postingDate: string, total: string) {
  const fields = { tenantId: owner.tenantId, createdBy: owner.id, submittedBy: owner.id }
  const date = at(`${postingDate}T10:00:00`)
  await db.insert(journalEntries).values({
    ...fields, id: id(n), entryNumber: `JE-${n}`, fiscalYearId: year, postingDate, status: 'submitted',
    totalDebit: total, totalCredit: total, createdAt: date, submittedAt: date,
  })
  await db.insert(journalEntryItems).values([
    { id: id(n + 1), tenantId: owner.tenantId, journalEntryId: id(n), accountId: ap, credit: total, partyType: 'supplier', partyId: supplierId },
    { id: id(n + 2), tenantId: owner.tenantId, journalEntryId: id(n), accountId: bank, debit: total },
  ])
}

async function seedSupplierAllocation(n: number, partyId: string, referenceType: 'purchase' | 'journal_entry', referenceId: string, referenceNumber: string) {
  const postingDate = '2026-12-06'
  const postedAt = at(`${postingDate}T10:00:00`)
  await db.insert(paymentEntries).values({
    id: id(n), tenantId: owner.tenantId, entryNumber: `PE-${n}`, paymentType: 'pay', partyType: 'supplier', partyId,
    paidFromAccountId: bank, paidToAccountId: ap, paidAmount: '10.000', receivedAmount: '10.000',
    totalAllocatedAmount: '4.000', unallocatedAmount: '6.000', status: 'submitted', postingDate,
    createdAt: postedAt, submittedAt: postedAt, createdBy: owner.id, submittedBy: owner.id,
  })
  await db.insert(paymentEntryReferences).values({
    id: id(n + 1), tenantId: owner.tenantId, paymentEntryId: id(n), referenceType, referenceId, referenceNumber,
    totalAmount: '12.000', outstandingAmount: '12.000', allocatedAmount: '4.000', createdAt: at('2026-12-08T23:59:59.500'),
  })
}

describe('EX2 alternative aged payables GET', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let opened: Report
  let partial: Report

  beforeAll(async () => {
    pg = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    await seedCompany(owner, east, 'ex2-aged')
    await seedCompany(foreignOwner, id(102), 'ex2-aged-foreign')
    await db.insert(branches).values({ id: west, tenantId: owner.tenantId, activityId: east, code: 'B', name: 'West' })
    await db.insert(users).values([eastManager, emptyManager].map(who => ({
      ...who, email: `${who.id}@example.com`, fullName: 'Reports manager', passwordHash: 'fixture-only', accessMode: 'scoped', isActive: true,
    })))
    await db.insert(userScopes).values({ tenantId: owner.tenantId, userId: eastManager.id, branchId: east, createdBy: owner.id })
    await db.insert(fiscalYears).values({ id: year, tenantId: owner.tenantId, name: 'FY 2026', startDate: '2026-01-01', endDate: '2026-12-31' })
    await db.insert(suppliers).values([
      ...Object.entries(names).map(([name, supplierId]) => ({ id: supplierId, tenantId: owner.tenantId, name })),
      { id: foreignSupplier, tenantId: foreignOwner.tenantId, name: 'East' },
    ])
    await db.insert(chartOfAccounts).values([
      { id: bank, tenantId: owner.tenantId, name: 'Bank', accountNumber: '1010', rootType: 'asset', accountType: 'bank', currency: 'KWD' },
      { id: ap, tenantId: owner.tenantId, name: 'Payables', accountNumber: '2010', rootType: 'liability', accountType: 'payable', currency: 'KWD' },
    ])
    await db.insert(purchases).values([
      purchase(id(20), 'PU-SCOPE', names.East, '3.005', '2026-11-25T10:00:00'),
      purchase(id(21), 'PU-PAID', names.East, '2.003', '2026-11-25T10:00:00', { paidAmount: '2.003', status: 'paid' }),
      purchase(id(22), 'PU-WEST', names.West, '5.007', '2026-11-25T10:00:00', {}, owner, west),
      purchase(directPurchaseId, 'PU-DIRECT', names.Direct, '12.000', '2026-12-01T10:00:00'),
      purchase(id(24), 'PU-LATE', names.Late, '2.501', '2026-12-31T23:59:59.500'),
      purchase(id(25), 'PU-MIDNIGHT', names.Midnight, '4.003', '2027-01-01T00:00:00'),
      purchase(allocatedPurchaseId, 'PU-ALLOC', names.Allocated, '12.000', '2026-12-04T10:00:00', { paidAmount: '4.000', status: 'partial' }),
      purchase(id(120), 'PU-SCOPE', foreignSupplier, '9.009', '2026-11-25T10:00:00', {}, foreignOwner, id(102)),
    ])
    await seedJournal(50, names.Journal, '2026-11-25', '6.009')
    await seedJournal(53, names.JournalAllocated, '2026-12-04', '12.000')
    await seedSupplierAllocation(60, names.Allocated, 'purchase', allocatedPurchaseId, 'PU-ALLOC')
    await seedSupplierAllocation(62, names.JournalAllocated, 'journal_entry', journalAllocatedItemId, 'JE-53')

    opened = await report('2026-12-03')
    for (const [day, amount, paidAmount, status] of [
      ['2026-12-05', '4.001', '4.001', 'partial'], ['2026-12-10', '7.999', '12.000', 'paid'],
    ] as const) {
      const paidAt = at(`${day}T10:00:00`)
      await db.insert(purchasePayments).values({
        tenantId: owner.tenantId, purchaseId: directPurchaseId, amount, paidAt, createdAt: paidAt,
        createdBy: owner.id, paymentReference: `PAY-${day}`,
      })
      await db.update(purchases).set({ paidAmount, status, updatedAt: paidAt }).where(eq(purchases.id, directPurchaseId))
      if (status === 'partial') partial = await report(day)
    }
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    try {
      await closeAllPools()
    } finally {
      if (pg) await pg.close()
    }
  })

  it('AC1 shows the open and partial amounts on their own days and excludes the settled invoice on settlement day', async () => {
    expect(supplier(opened, names.Direct)).toEqual(supplierRow(names.Direct, 'Direct', 12))
    expect(supplier(partial, names.Direct)).toEqual(supplierRow(names.Direct, 'Direct', 7.999))
    expect(supplier(await report('2026-12-10'), names.Direct)).toBeUndefined()
  })

  it.each([['2026-12-03', 12], ['2026-12-05', 7.999]])('AC1 preserves the amount due at %s after the later full settlement', async (date, due) => {
    expect(supplier(await report(date), names.Direct)).toEqual(supplierRow(names.Direct, 'Direct', due))
  })

  it('AC1 includes the last fractional second of the UTC fiscal end date', async () => {
    expect(supplier(await report('2026-12-31'), names.Late)).toEqual(supplierRow(names.Late, 'Late', 2.501))
  })

  it('AC1 excludes next midnight from fiscal year-end and includes it on the next cutoff', async () => {
    expect(supplier(await report('2026-12-31'), names.Midnight)).toBeUndefined()
    expect(supplier(await report('2027-01-01'), names.Midnight)).toEqual(supplierRow(names.Midnight, 'Midnight', 4.003))
  })

  it('AC2 includes both own branches and company-only journals but not the paid or duplicate-number foreign invoice', async () => {
    const body = await report('2026-11-30')
    expect(body.data).toEqual([
      supplierRow(names.Journal, 'Journal', 6.009), supplierRow(names.West, 'West', 5.007), supplierRow(names.East, 'East', 3.005),
    ])
    expect(body.summary).toEqual({ ...totals(14.021), supplierCount: 3 })
    const foreign = await report('2026-11-30', foreignOwner)
    expect(foreign.data).toEqual([supplierRow(foreignSupplier, 'East', 9.009)])
    expect(foreign.summary).toEqual({ ...totals(9.009), supplierCount: 1 })
  })

  it('AC2 scopes a branch manager to their own purchases and excludes company-only journals and other tenants', async () => {
    const body = await report('2026-11-30', eastManager)
    expect(body.data).toEqual([supplierRow(names.East, 'East', 3.005)])
    expect(body.summary).toEqual({ ...totals(3.005), supplierCount: 1 })
  })

  it('AC2 denies any rows or totals to a scoped manager with no grants', async () => {
    const body = await report('2026-11-30', emptyManager)
    expect(body.data).toEqual([])
    expect(body.summary).toEqual({ ...totals(0), supplierCount: 0 })
  })

  it.each(['2026-12-05', '2026-12-07'])('AC2 keeps the purchase and company journal due at 12.000 before the PE allocation (%s)', async day => {
    const body = await report(day)
    expect({ purchase: supplier(body, names.Allocated), journal: supplier(body, names.JournalAllocated) }).toEqual({
      purchase: supplierRow(names.Allocated, 'Allocated', 12), journal: supplierRow(names.JournalAllocated, 'JournalAllocated', 12),
    })
  })

  it('AC2 shows 8.000 gross due on each target after PE allocation without netting free credit', async () => {
    const body = await report('2026-12-08')
    expect(supplier(body, names.Allocated)).toEqual(supplierRow(names.Allocated, 'Allocated', 8))
    expect(supplier(body, names.JournalAllocated)).toEqual(supplierRow(names.JournalAllocated, 'JournalAllocated', 8))
  })
})
