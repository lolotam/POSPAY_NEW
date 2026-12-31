/** @jest-environment node */

import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { closeAllPools, db } from '@/lib/db'
import { activities, branches, purchases, purchasePayments, suppliers, tenants, users } from '@/lib/db/schema'
import { GET } from '../accounts-payable/route'

let pg: Awaited<ReturnType<typeof createMigratedPglite>>
const tenantId = '12111111-1111-4111-8111-111111111111'
const branchId = 'b1000000-0000-4000-8000-000000000001'
const userId = '23222222-2222-4222-8222-222222222222'
const supplierId = '67666666-6666-4666-8666-666666666666'
const purchaseId = '99111111-1111-4111-8111-111111111111'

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
    id: userId, tenantId, role: 'owner', isOwner: true, mode: 'company', businessType: 'retail',
    tenantSlug: 'ex1-ap', tenantName: 'EX1 AP', email: 'owner@example.com', name: 'Owner',
  } }),
  resolveUserId: async () => userId,
  resolveUserIdRequired: async () => userId,
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

async function report(asOfDate: string) {
  const res = await GET(new NextRequest(`http://localhost/api/accounting/reports/accounts-payable?asOfDate=${asOfDate}`))
  expect(res.status).toBe(200)
  const { data, totals, filters } = await res.json()
  expect(filters).toEqual({ asOfDate })
  return { data, current: totals.current, total: totals.total }
}

function due(paidAmount: number, outstanding: number) {
  return {
    current: outstanding, total: outstanding,
    data: [expect.objectContaining({
      supplierId, current: outstanding, total: outstanding, payments: [],
      invoices: [expect.objectContaining({ id: purchaseId, purchaseNo: 'PU-1', total: 12, paidAmount, outstanding })],
    })],
  }
}

describe('EX1 AP: asOfDate and dated direct supplier payments', () => {
  const early = '2026-12-03'
  const partial = '2026-12-05'
  const final = '2026-12-10'
  const snapshots: Record<string, Awaited<ReturnType<typeof report>>> = {}

  beforeAll(async () => {
    pg = await createMigratedPglite()
    await db.insert(tenants).values({ id: tenantId, name: 'EX1 AP', slug: 'ex1-ap', email: 'ap@example.com', currency: 'KWD' })
    await db.insert(activities).values({ id: branchId, tenantId, name: 'Retail', businessType: 'retail', isDefault: true })
    await db.insert(branches).values({ id: branchId, tenantId, activityId: branchId, code: 'A', name: 'A', isDefault: true })
    await db.insert(users).values({ id: userId, tenantId, email: 'owner@example.com', fullName: 'Owner', role: 'owner', passwordHash: 'fixture-only' })
    await db.insert(suppliers).values({ id: supplierId, tenantId, name: 'EX1 supplier' })
    await db.insert(purchases).values({
      id: purchaseId, tenantId, branchId, supplierId, purchaseNo: 'PU-1', paymentTerm: 'credit',
      subtotal: '12.000', total: '12.000', paidAmount: '0.000', status: 'pending',
      createdAt: new Date('2026-12-01T10:00:00Z'), createdBy: userId,
    })
    snapshots.open = await report(early)
    for (const [day, amount, paidAmount, status] of [
      [partial, '4.001', '4.001', 'partial'], [final, '7.999', '12.000', 'paid'],
    ] as const) {
      const paidAt = new Date(`${day}T10:00:00Z`)
      await db.insert(purchasePayments).values({
        tenantId, purchaseId, amount, paidAt, createdAt: paidAt, createdBy: userId, paymentReference: `PAY-${day}`,
      })
      await db.update(purchases).set({ paidAmount, status, updatedAt: paidAt }).where(eq(purchases.id, purchaseId))
      snapshots[status] = await report(day)
      snapshots[`${status}-prior`] = await report(early)
    }
    snapshots.between = await report(partial)
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pg) await pg.close()
  })

  it('counts each payment on its own day, including settlement', () => {
    expect(snapshots.open).toEqual(due(0, 12))
    expect(snapshots.partial).toEqual(due(4.001, 7.999))
    expect(snapshots.paid).toEqual({ data: [], current: 0, total: 0 })
  })
  it.each(['partial', 'paid'])('keeps the original invoice at the prior cutoff after %s', status => {
    expect(snapshots[`${status}-prior`]).toEqual(due(0, 12))
  })
  it('preserves the balance between the two payments after final settlement', () => {
    expect(snapshots.between).toEqual(due(4.001, 7.999))
  })
})
