/** @jest-environment node */

import { NextRequest } from 'next/server'
import { closeAllPools, db } from '@/lib/db'
import {
  activities, branches, chartOfAccounts, paymentEntries, paymentEntryReferences,
  purchases, purchasePayments, suppliers, tenants, users,
} from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { GET } from '../accounts-payable/route'

const id = (n: number) => `1a100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (timestamp: string) => new Date(`${timestamp}Z`)

function company(seed: number, slug: string) {
  return { tenantId: id(seed), branchId: id(seed + 1), userId: id(seed + 2), bank: id(seed + 3), ap: id(seed + 4), slug }
}

const own = company(100, 'ex1-ap-cutoffs')
const other = company(200, 'ex1-ap-other')
let sessionCompany = own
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
    id: sessionCompany.userId, tenantId: sessionCompany.tenantId, role: 'owner', isOwner: true,
    mode: 'company', businessType: 'retail', tenantSlug: sessionCompany.slug,
  } }),
  resolveUserId: async () => sessionCompany.userId,
  resolveUserIdRequired: async () => sessionCompany.userId,
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const legacy = { supplier: id(110), paid: id(111), partial: id(112) }
const boundary = { supplier: id(120), lastHalfSecond: id(121), midnight: id(122) }
const mixed = { supplier: id(130), purchase: id(131), direct: id(132), pe: id(133), ref: id(134) }
const cancelledPay = { supplier: id(140), purchase: id(141), pe: id(142), ref: id(143) }
const cancelledPurchase = { supplier: id(150), purchase: id(151) }
const foreign = { supplier: id(210), purchase: id(211), pe: id(212) }

async function seedCompany({ tenantId, branchId, userId, slug, bank, ap }: ReturnType<typeof company>) {
  const email = `${slug}@example.com`
  await db.insert(tenants).values({ id: tenantId, name: slug, slug, email, currency: 'KWD' })
  await db.insert(activities).values({ id: branchId, tenantId, name: 'Retail', businessType: 'retail', isDefault: true })
  await db.insert(branches).values({ id: branchId, tenantId, activityId: branchId, code: 'A', name: 'A', isDefault: true })
  await db.insert(users).values({ id: userId, tenantId, email, fullName: 'Owner', role: 'owner', passwordHash: 'fixture-only' })
  await db.insert(chartOfAccounts).values([
    { id: bank, tenantId, name: 'Bank', accountNumber: '1010', rootType: 'asset', accountType: 'bank', currency: 'KWD' },
    { id: ap, tenantId, name: 'Payables', accountNumber: '2010', rootType: 'liability', accountType: 'payable', currency: 'KWD' },
  ])
}

function purchase(c: ReturnType<typeof company>, supplierId: string, fields: Pick<typeof purchases.$inferInsert,
  'id' | 'purchaseNo' | 'total' | 'paidAmount' | 'status' | 'createdAt' | 'cancelledAt'>) {
  return {
    tenantId: c.tenantId, branchId: c.branchId, createdBy: c.userId, supplierId,
    subtotal: fields.total, paymentTerm: 'credit', ...fields,
  }
}

function supplierPay(c: ReturnType<typeof company>, partyId: string, fields: Pick<typeof paymentEntries.$inferInsert,
  'id' | 'entryNumber' | 'postingDate' | 'submittedAt' | 'paidAmount' | 'totalAllocatedAmount' | 'unallocatedAmount' | 'status' | 'cancelledAt'>) {
  return {
    tenantId: c.tenantId, createdBy: c.userId, submittedBy: c.userId, partyId,
    paymentType: 'pay' as const, partyType: 'supplier' as const, receivedAmount: fields.paidAmount,
    paidFromAccountId: c.bank, paidToAccountId: c.ap, createdAt: fields.submittedAt ?? undefined, ...fields,
  }
}

async function report(asOfDate: string, companyContext = own) {
  sessionCompany = companyContext
  try {
    const response = await GET(new NextRequest(`http://localhost/api/accounting/reports/accounts-payable?asOfDate=${asOfDate}`))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.filters).toEqual({ asOfDate })
    return body as {
      data: { supplierId: string; invoices: { id: string }[] }[]
      totals: { current: number; total: number }
    }
  } finally {
    sessionCompany = own
  }
}

const invoice = (id: string, total: number, paidAmount: number, outstanding: number) =>
  expect.objectContaining({ id, total, paidAmount, outstanding, agingBucket: 'current' })
const credit = (id: string, date: string, totalAmount: number, allocatedAmount: number, unallocated: number) =>
  expect.objectContaining({ id, date, totalAmount, allocatedAmount, unallocated, sourceType: 'payment_entry', agingBucket: 'current' })
const balance = (supplierId: string, total: number, invoices: unknown[], payments: unknown[] = []) =>
  expect.objectContaining({ supplierId, current: total, total, invoices, payments })

describe('EX1 AP report cutoffs', () => {
  beforeAll(async () => {
    pg = await createMigratedPglite()
    await seedCompany(own)
    await seedCompany(other)
    await db.insert(suppliers).values([
      ...Object.entries({ legacy, boundary, mixed, cancelledPay, cancelledPurchase }).map(([name, { supplier }]) => ({
        id: supplier, tenantId: own.tenantId, name: `EX1 ${name}`,
      })),
      { id: foreign.supplier, tenantId: other.tenantId, name: 'EX1 mixed' },
    ])
    await db.insert(purchases).values([
      purchase(own, legacy.supplier, { id: legacy.paid, purchaseNo: 'PU-PAID', total: '6.005', paidAmount: '6.005', status: 'paid', createdAt: at('2026-12-02T09:00:00') }),
      purchase(own, legacy.supplier, { id: legacy.partial, purchaseNo: 'PU-PARTIAL', total: '3.005', paidAmount: '1.004', status: 'partial', createdAt: at('2026-12-02T10:00:00') }),
      purchase(own, boundary.supplier, { id: boundary.lastHalfSecond, purchaseNo: 'PU-LATE', total: '2.501', createdAt: at('2026-12-03T23:59:59.500') }),
      purchase(own, boundary.supplier, { id: boundary.midnight, purchaseNo: 'PU-MIDNIGHT', total: '4.003', createdAt: at('2026-12-04T00:00:00') }),
      purchase(own, mixed.supplier, { id: mixed.purchase, purchaseNo: 'PU-MIX', total: '13.001', paidAmount: '5.001', status: 'partial', createdAt: at('2026-12-04T10:00:00') }),
      purchase(own, cancelledPay.supplier, { id: cancelledPay.purchase, purchaseNo: 'PU-REOPENED', total: '12.000', paidAmount: '0.000', status: 'pending', createdAt: at('2026-12-12T08:00:00') }),
      purchase(own, cancelledPurchase.supplier, { id: cancelledPurchase.purchase, purchaseNo: 'PU-CANCELLED', total: '2.503', status: 'cancelled', createdAt: at('2026-12-12T11:00:00'), cancelledAt: at('2026-12-14T00:00:00') }),
      purchase(other, foreign.supplier, { id: foreign.purchase, purchaseNo: 'PU-MIX', total: '9.009', createdAt: at('2026-12-04T10:00:00') }),
    ])
    await db.insert(purchasePayments).values({
      id: mixed.direct, tenantId: own.tenantId, purchaseId: mixed.purchase, amount: '1.001',
      paidAt: at('2026-12-05T09:00:00'), createdAt: at('2026-12-05T09:00:00'), createdBy: own.userId,
    })
    await db.insert(paymentEntries).values([
      supplierPay(own, mixed.supplier, {
        id: mixed.pe, entryNumber: 'PE-MIX', status: 'submitted', postingDate: '2026-12-06',
        submittedAt: at('2026-12-07T10:00:00'), paidAmount: '10.000', totalAllocatedAmount: '4.000', unallocatedAmount: '6.000',
      }),
      supplierPay(own, cancelledPay.supplier, {
        id: cancelledPay.pe, entryNumber: 'PE-CANCELLED', status: 'cancelled', postingDate: '2026-12-12',
        submittedAt: at('2026-12-12T10:00:00'), cancelledAt: at('2026-12-14T00:00:00'),
        paidAmount: '10.000', totalAllocatedAmount: '4.000', unallocatedAmount: '6.000',
      }),
      supplierPay(other, foreign.supplier, {
        id: foreign.pe, entryNumber: 'PE-MIX', status: 'submitted', postingDate: '2026-12-06',
        submittedAt: at('2026-12-06T10:00:00'), paidAmount: '7.007', unallocatedAmount: '7.007',
      }),
    ])
    await db.insert(paymentEntryReferences).values([
      {
        id: mixed.ref, tenantId: own.tenantId, paymentEntryId: mixed.pe, referenceType: 'purchase',
        referenceId: mixed.purchase, referenceNumber: 'PU-MIX', totalAmount: '13.001',
        outstandingAmount: '12.000', allocatedAmount: '4.000', createdAt: at('2026-12-08T23:59:59.500'),
      },
      {
        id: cancelledPay.ref, tenantId: own.tenantId, paymentEntryId: cancelledPay.pe, referenceType: 'purchase',
        referenceId: cancelledPay.purchase, referenceNumber: 'PU-REOPENED', totalAmount: '12.000',
        outstandingAmount: '12.000', allocatedAmount: '4.000', createdAt: at('2026-12-13T10:00:00'),
      },
    ])
  }, 240_000)

  afterAll(async () => {
    try {
      await closeAllPools()
    } finally {
      if (pg) await pg.close()
    }
  })

  it('honors legacy paid and partial headers for purchases without payment rows', async () => {
    const { data } = await report('2026-12-03')
    expect(data.find(row => row.supplierId === legacy.supplier)).toEqual(
      balance(legacy.supplier, 2.001, [invoice(legacy.partial, 3.005, 1.004, 2.001)]),
    )
  })

  it('includes a purchase dated 23:59:59.500 on the cutoff day', async () => {
    const { data } = await report('2026-12-03')
    expect(data.find(row => row.supplierId === boundary.supplier)).toEqual(
      balance(boundary.supplier, 2.501, [invoice(boundary.lastHalfSecond, 2.501, 0, 2.501)]),
    )
  })

  it('excludes the purchase at next midnight until the next report day', async () => {
    const prior = await report('2026-12-03')
    expect(prior.data.flatMap(row => row.invoices).map(row => row.id)).not.toContain(boundary.midnight)
    const next = await report('2026-12-04')
    expect(next.data.find(row => row.supplierId === boundary.supplier)).toEqual(balance(boundary.supplier, 6.504, [
      invoice(boundary.midnight, 4.003, 0, 4.003),
      invoice(boundary.lastHalfSecond, 2.501, 0, 2.501),
    ]))
  })

  it.each([
    { day: '2026-12-05', stage: 'before PE posting', paid: 1.001, due: 12, net: 12, reportNet: 20.505, credits: [] },
    { day: '2026-12-06', stage: 'on PE posting, before submission and allocation', paid: 1.001, due: 12, net: 2, reportNet: 10.505, credits: [credit(mixed.pe, '2026-12-06', 10, 0, 10)] },
    { day: '2026-12-08', stage: 'on the late allocation day', paid: 5.001, due: 8, net: 2, reportNet: 10.505, credits: [credit(mixed.pe, '2026-12-06', 10, 4, 6)] },
  ])('reconciles direct payment and PE without double counting $stage', async ({ day, paid, due, net, reportNet, credits }) => {
    const { data, totals } = await report(day)
    expect({ supplier: data.find(row => row.supplierId === mixed.supplier), totals }).toEqual({
      supplier: balance(mixed.supplier, net, [invoice(mixed.purchase, 13.001, paid, due)], credits),
      totals: expect.objectContaining({ current: reportNet, total: reportNet }),
    })
  })

  it('keeps the other tenant’s same-numbered purchase and PE out of the report', async () => {
    const primary = await report('2026-12-08')
    expect(primary.data.map(row => row.supplierId).sort()).toEqual([legacy.supplier, boundary.supplier, mixed.supplier].sort())
    const secondary = await report('2026-12-08', other)
    expect(secondary.data).toEqual([balance(foreign.supplier, 2.002, [invoice(foreign.purchase, 9.009, 0, 9.009)], [
      credit(foreign.pe, '2026-12-06', 7.007, 0, 7.007),
    ])])
    expect(secondary.totals).toMatchObject({ current: 2.002, total: 2.002 })
  })

  it('keeps a purchase visible before its recorded cancellation at next midnight', async () => {
    const { data } = await report('2026-12-13')
    expect(data.find(row => row.supplierId === cancelledPurchase.supplier)).toEqual(
      balance(cancelledPurchase.supplier, 2.503, [invoice(cancelledPurchase.purchase, 2.503, 0, 2.503)]),
    )
  })

  it('reconstructs the allocated and unallocated PE before its recorded cancellation', async () => {
    const { data } = await report('2026-12-13')
    expect(data.find(row => row.supplierId === cancelledPay.supplier)).toEqual(
      balance(cancelledPay.supplier, 2, [invoice(cancelledPay.purchase, 12, 4, 8)], [
        credit(cancelledPay.pe, '2026-12-12', 10, 4, 6),
      ]),
    )
  })

  it('drops the cancelled purchase and restores the full due once the PE cancellation falls within the report day', async () => {
    const { data } = await report('2026-12-14')
    expect(data.find(row => row.supplierId === cancelledPurchase.supplier)).toBeUndefined()
    expect(data.find(row => row.supplierId === cancelledPay.supplier)).toEqual(
      balance(cancelledPay.supplier, 12, [invoice(cancelledPay.purchase, 12, 0, 12)]),
    )
  })
})
