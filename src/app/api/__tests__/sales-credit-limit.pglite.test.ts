/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { buildSession, saleBody, salesRequest, seedCompany, seedOpenShift } from '@/lib/db/test-support/shift-checkout'
import { closeAllPools, db, withTenant } from '@/lib/db'
import { customerUnpaidBalance } from '@/lib/customers/credit-limit'
import { errorContractHeaders } from '@/lib/errors/contract'
import * as schema from '@/lib/db/schema'
import * as outstanding from '@/lib/sales/outstanding'
import { authWithCompany } from '@/lib/auth'
import { POST as createSale } from '@/app/api/sales/route'

import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'

let mockPglite: PGlite
let mockCheckout = Promise.resolve()

jest.mock('@/lib/db/pool', () => {
  // All pool checkouts share one PGlite connection.
  const connect = async () => {
    const previous = mockCheckout
    let release!: () => void
    mockCheckout = new Promise<void>((resolve) => { release = resolve })
    await previous
    return { ...await pgliteAsPool(mockPglite).connect(), release }
  }
  const makePool = () => ({
    connect,
    query: async (...args: Parameters<Awaited<ReturnType<typeof connect>>['query']>) => {
      const client = await connect()
      try {
        return await client.query(...args)
      } finally {
        client.release()
      }
    },
  })
  return { getSharedPool: makePool, getTenantPool: makePool, closeSharedPool: jest.fn() }
})

jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: jest.fn(async () => buildSession()),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

const tenantId = buildSession().user.tenantId
const otherTenantId = 'f1000000-0000-4000-8000-000000000001'
const otherBranchId = 'f1000000-0000-4000-8000-000000000002'
const otherCustomerId = 'f1000000-0000-4000-8000-000000000003'
const branchBId = 'f1000000-0000-4000-8000-000000000004'
const branchACashierId = 'f1000000-0000-4000-8000-000000000005'
const baseSale = saleBody({ unitPrice: 10, total: 10 })
const customerId = baseSale.customerId as string
const customerWhere = and(eq(schema.customers.tenantId, tenantId), eq(schema.customers.id, customerId))

beforeAll(async () => {
  mockPglite = await createMigratedPglite()
  await seedCompany(db)
  await seedOpenShift(db)
  const [branchA] = await db.select().from(schema.branches).where(eq(schema.branches.tenantId, tenantId))
  await db.insert(schema.branches).values({
    id: branchBId, tenantId, activityId: branchA.activityId, name: 'Branch B', code: 'BR-B',
  })
  await db.insert(schema.users).values({
    id: branchACashierId, tenantId, email: 'branch-a@example.com', fullName: 'Branch A cashier',
    passwordHash: 'unused-test-password', role: 'cashier', accessMode: 'scoped',
  })
  await db.insert(schema.userScopes).values({
    tenantId, userId: branchACashierId, branchId: branchA.id, createdBy: buildSession().user.id,
  })
  await db.insert(schema.tenants).values({
    id: otherTenantId, name: 'Other store', slug: 'other-store', email: 'other@example.com', currency: 'KWD',
  })
  await db.insert(schema.activities).values({
    id: otherBranchId, tenantId: otherTenantId, name: 'Retail', businessType: 'retail',
  })
  await db.insert(schema.branches).values({
    id: otherBranchId, tenantId: otherTenantId, activityId: otherBranchId, name: 'Other', code: 'OTHER',
  })
  await db.insert(schema.customers).values({
    id: otherCustomerId, tenantId: otherTenantId, name: 'Other customer', creditLimit: '0.000',
  })
}, 240_000)

afterAll(async () => {
  await closeAllPools()
  if (mockPglite) await mockPglite.close()
})

async function post(body: Record<string, unknown>) {
  const response = await createSale(salesRequest(body, randomUUID()))
  return { status: response.status, body: await response.json() }
}

const saleRows = () => db.select().from(schema.sales).where(eq(schema.sales.tenantId, tenantId))
const paymentRows = () => db.select().from(schema.payments).where(eq(schema.payments.tenantId, tenantId))
const limit = (creditLimit: string | null) => db.update(schema.customers).set({ creditLimit }).where(customerWhere)
const exceeded = { status: 409, body: { code: 'CREDIT_LIMIT_EXCEEDED' } }

beforeEach(async () => {
  await db.delete(schema.payments).where(eq(schema.payments.tenantId, tenantId))
  await db.delete(schema.refunds).where(eq(schema.refunds.tenantId, tenantId))
  await db.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, tenantId))
  await db.delete(schema.sales).where(eq(schema.sales.tenantId, tenantId))
})

function unpaid(total: number) {
  return saleBody({ unitPrice: total, total })
}

function legacy(total: number, amountPaid = 0) {
  return { ...unpaid(total), payments: undefined, paymentMethod: 'card', amountPaid }
}

it('rejects split debt over the limit without a sale or payment', async () => {
  await limit('3.999')
  const request = salesRequest({
    ...unpaid(10),
    payments: [{ method: 'cash', amount: 6 }, { method: 'credit', amount: 4 }],
  }, randomUUID())
  for (const [key, value] of Object.entries(errorContractHeaders())) request.headers.set(key, value)
  const response = await createSale(request)
  expect({ status: response.status, body: await response.json() }).toMatchObject({
    status: 409,
    body: { code: 'CREDIT_LIMIT_EXCEEDED', issue: { code: 'CREDIT_LIMIT_EXCEEDED' } },
  })
  expect(await saleRows()).toHaveLength(0)
  expect(await paymentRows()).toHaveLength(0)
})

it.each([
  ['equality', '4.000', 6, 200],
  ['unlimited', null, 0, 200],
  ['zero limit', '0.000', 0, 409],
  ['fully paid with a zero limit', '0.000', 10, 200],
  ['legacy partial over limit', '3.999', 6, 409],
] as const)('handles %s for legacy sales', async (_label, value, paid, status) => {
  await limit(value)
  const result = await post(legacy(10, paid))
  expect(result).toMatchObject(status === 409 ? exceeded : { status })
})

it('counts collections and linked returns when computing existing debt', async () => {
  await limit('12.000')
  const original = await post(legacy(10))
  expect(original).toMatchObject({ status: 200 })
  const saleId = original.body.id as string
  const payment = await addPayment(new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ amount: 3, method: 'cash' }),
  }), { params: Promise.resolve({ id: saleId }) })
  expect(payment.status).toBe(200)
  const returnBody = unpaid(10)
  const cartItems = (returnBody.cartItems as { itemId: string; name: string; unitPrice: number }[])
    .map((item) => ({ ...item, quantity: -0.5 }))
  expect(await post({
    ...returnBody,
    payments: undefined,
    paymentMethod: 'credit',
    cartItems,
    subtotal: -5,
    total: -5,
    amountPaid: 0,
    isReturn: true,
    returnAgainst: saleId,
  })).toMatchObject({ status: 200 })
  expect(await post(legacy(7.001))).toMatchObject(exceeded)
  expect(await post(legacy(7))).toMatchObject({ status: 200 })
})

it('isolates another tenant’s invoices and customer limit', async () => {
  await limit('10.000')
  await db.insert(schema.sales).values({
    tenantId: otherTenantId, branchId: otherBranchId, invoiceNo: 'OTHER-001',
    customerId, subtotal: '100.000', total: '100.000', paidAmount: '0.000',
    paymentMethod: 'credit', status: 'pending',
  })
  expect(await post(legacy(10))).toMatchObject({ status: 200 })
  expect(await db.select().from(schema.customers)
    .where(eq(schema.customers.tenantId, otherTenantId))).toMatchObject([{ creditLimit: '0.000' }])
})

it('accepts only one of two competing unpaid requests', async () => {
  await limit('10.000')
  const outcomes = await Promise.all([post(legacy(6)), post(legacy(6))])
  expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(outcomes.find(({ status }) => status === 409)).toMatchObject(exceeded)
  expect(await saleRows()).toMatchObject([{ total: '6.000', paidAmount: '0.000' }])
  expect(await paymentRows()).toHaveLength(0)
})

describe('credit limit for a branch-scoped cashier', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const hiddenInvoice = {
    id: 'f1000000-0000-4000-8000-000000000006',
    tenantId, branchId: branchBId, invoiceNo: 'HIDDEN-B-001', customerId,
    subtotal: '8.000', total: '8.000', paidAmount: '0.000',
    paymentMethod: 'credit', status: 'pending',
  } as const
  const session = buildSession()
  const cashierSession = {
    ...session,
    user: { ...session.user, id: branchACashierId, role: 'cashier', isOwner: false, email: 'branch-a@example.com' },
  }

  beforeEach(async () => {
    await limit('10.000')
    await db.insert(schema.sales).values(hiddenInvoice)
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.mocked(authWithCompany).mockImplementation(async () => cashierSession)
  })

  afterEach(() => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    jest.mocked(authWithCompany).mockImplementation(async () => buildSession())
  })

  it('rejects branch A when branch B holds the debt and returns only the credit-limit error', async () => {
    expect(await withTenant(cashierSession, (tx) => tx.select({ id: schema.sales.id }).from(schema.sales)
      .where(and(eq(schema.sales.tenantId, tenantId), eq(schema.sales.id, hiddenInvoice.id))))).toEqual([])

    const expected = { code: 'CREDIT_LIMIT_EXCEEDED', error: "This sale would exceed the customer's credit limit." }
    for (const useContract of [false, true]) {
      const request = salesRequest(legacy(3), randomUUID())
      if (useContract) {
        for (const [key, value] of Object.entries(errorContractHeaders())) request.headers.set(key, value)
      }
      const response = await createSale(request)
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual(useContract
        ? { ...expected, issue: { code: expected.code } }
        : expected)
    }
    expect(await saleRows()).toMatchObject([hiddenInvoice])
    expect(await paymentRows()).toHaveLength(0)
  })

  it('restores branch scope after the aggregate succeeds or throws', async () => {
    await withTenant(cashierSession, async (tx) => {
      const readVisibleInvoices = () => tx.select({ id: schema.sales.id }).from(schema.sales)
        .where(eq(schema.sales.tenantId, tenantId))

      expect(await readVisibleInvoices()).toEqual([])
      expect(await customerUnpaidBalance(tx, tenantId, customerId, 'KWD')).toBe('8.000')
      expect(await readVisibleInvoices()).toEqual([])

      const error = new Error('allocation read failed')
      const allocationRead = jest.spyOn(outstanding, 'readSalePaymentAllocationsBatch').mockRejectedValueOnce(error)
      try {
        await expect(customerUnpaidBalance(tx, tenantId, customerId, 'KWD')).rejects.toBe(error)
        expect(await readVisibleInvoices()).toEqual([])
      } finally {
        allocationRead.mockRestore()
      }
    })
  })
})
