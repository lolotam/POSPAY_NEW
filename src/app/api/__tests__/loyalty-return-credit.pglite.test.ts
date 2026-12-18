/** @jest-environment node */

/**
 * Station 3.4 (loyalty returns): what a return of a sale that was paid partly
 * with points gives back when the rest of the sale was NOT paid in money.
 *
 * The money of such a sale is the money tenders, the store credit the customer
 * spent and what was put on his account. A return that only read the money
 * tenders gave nothing back for a sale that was paid with the store credit of
 * the customer (the credit was lost) and reduced nothing for a sale that was
 * put on his account (the customer kept owing for goods he gave back).
 */

import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { buildSession, saleBody, salesRequest, seedCompany, seedOpenShift } from '@/lib/db/test-support/shift-checkout'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { POST as createSale } from '@/app/api/sales/route'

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
const baseSale = saleBody({ unitPrice: 1, total: 1 })
const customerId = baseSale.customerId as string
const customerWhere = and(eq(schema.customers.tenantId, tenantId), eq(schema.customers.id, customerId))

/** 1 point is worth 0.010 KWD. */
const CONVERSION = '0.0100'

beforeAll(async () => {
  mockPglite = await createMigratedPglite()
  await seedCompany(db)
  await seedOpenShift(db)
}, 240_000)

afterAll(async () => {
  await closeAllPools()
  if (mockPglite) await mockPglite.close()
})

beforeEach(async () => {
  await db.delete(schema.loyaltyTransactions).where(eq(schema.loyaltyTransactions.tenantId, tenantId))
  await db.delete(schema.loyaltyTiers).where(eq(schema.loyaltyTiers.tenantId, tenantId))
  await db.delete(schema.loyaltyPrograms).where(eq(schema.loyaltyPrograms.tenantId, tenantId))
  await db.update(schema.customers)
    .set({ loyaltyPoints: 1000, loyaltyTier: 'bronze', balance: '0.000' })
    .where(customerWhere)
  await db.insert(schema.loyaltyPrograms).values({
    tenantId, name: 'Rewards', collectionFactor: '0', conversionFactor: CONVERSION,
    minRedemptionPoints: 0, status: 'active',
  })
  await db.insert(schema.loyaltyTiers).values({
    tenantId, tier: 'bronze', name: 'Bronze', minPoints: 0, earnRate: '1', redeemRate: '1.00', isActive: true,
  })
})

async function post(body: Record<string, unknown>) {
  const response = await createSale(salesRequest(body, randomUUID()))
  return { status: response.status, body: await response.json() }
}

async function balance() {
  const [customer] = await db.select({ balance: schema.customers.balance }).from(schema.customers).where(customerWhere)
  return Number(customer.balance)
}

async function points() {
  const [customer] = await db.select({ points: schema.customers.loyaltyPoints }).from(schema.customers).where(customerWhere)
  return customer.points
}

async function outstanding(saleId: string, total: string) {
  const allocations = await readSalePaymentAllocations(
    { elevated: true }, COMPANY_SCOPE, db, tenantId, saleId, 'KWD',
  )
  return saleOutstanding(total, allocations, 'KWD').outstanding
}

const cartItems = (baseSale.cartItems as { itemId: string; name: string; unitPrice: number }[])
  .map(item => ({ ...item, quantity: 3 }))

function returnOf(saleId: string, quantity: number) {
  return post({
    ...baseSale,
    payments: undefined,
    paymentMethod: 'cash',
    cartItems: cartItems.map(item => ({ ...item, quantity: -quantity })),
    subtotal: -quantity,
    total: -quantity,
    amountPaid: 0,
    isReturn: true,
    returnAgainst: saleId,
    refundMethod: 'cash',
  })
}

it('gives the store credit back when a sale paid with points and store credit is returned', async () => {
  // 3 x 1.000 of goods, 100 points worth 1.000, the other 2.000 paid with the
  // store credit of the customer: no money was handed over at all.
  await db.update(schema.customers).set({ balance: '2.000' }).where(customerWhere)
  const sale = await post({
    ...baseSale, cartItems, subtotal: 3, total: 2, payments: undefined,
    paymentMethod: 'cash', amountPaid: 0, creditAmount: 2, loyaltyPointsRedeemed: 100,
  })
  expect(sale).toMatchObject({ status: 200 })
  expect(await balance()).toBe(0)
  expect(await points()).toBe(900)

  const returned = await returnOf(sale.body.id as string, 3)
  expect(returned).toMatchObject({ status: 200 })
  // The 2.000 of store credit comes back to the customer, and so do the points.
  expect(await balance()).toBe(2)
  expect(await points()).toBe(1000)
})

it('gives a third of the store credit back when one item of three comes back', async () => {
  await db.update(schema.customers).set({ balance: '2.000' }).where(customerWhere)
  const sale = await post({
    ...baseSale, cartItems, subtotal: 3, total: 2, payments: undefined,
    paymentMethod: 'cash', amountPaid: 0, creditAmount: 2, loyaltyPointsRedeemed: 100,
  })
  expect(sale).toMatchObject({ status: 200 })

  const first = await returnOf(sale.body.id as string, 1)
  expect(first).toMatchObject({ status: 200, body: { total: '0.667' } })
  expect(await balance()).toBe(0.667)
  expect(await points()).toBe(900 + 33)

  // The other two items can still be returned, and the last return settles.
  const rest = await returnOf(sale.body.id as string, 2)
  expect(rest).toMatchObject({ status: 200, body: { total: '1.333' } })
  expect(await balance()).toBe(2)
  expect(await points()).toBe(1000)
})

it('reduces what the customer owes when a sale on account that redeemed points is returned', async () => {
  const sale = await post({
    ...baseSale, cartItems, subtotal: 3, total: 2, payments: undefined,
    paymentMethod: 'credit', amountPaid: 0, loyaltyPointsRedeemed: 100,
  })
  expect(sale).toMatchObject({ status: 200 })
  expect(Number(await outstanding(sale.body.id as string, '2.000'))).toBe(2)

  const returned = await returnOf(sale.body.id as string, 3)
  expect(returned).toMatchObject({ status: 200, body: { total: '2.000' } })
  // Nothing is paid out and no store credit is created: the debt goes down.
  expect(Number(await outstanding(sale.body.id as string, '2.000'))).toBe(0)
  expect(await balance()).toBe(0)
  expect(await points()).toBe(1000)
})

it('never pays out money the customer never handed over', async () => {
  await db.update(schema.customers).set({ balance: '2.000' }).where(customerWhere)
  const sale = await post({
    ...baseSale, cartItems, subtotal: 3, total: 2, payments: undefined,
    paymentMethod: 'cash', amountPaid: 0, creditAmount: 2, loyaltyPointsRedeemed: 100,
  })
  expect(sale).toMatchObject({ status: 200 })

  const returned = await returnOf(sale.body.id as string, 3)
  expect(returned).toMatchObject({ status: 200 })
  const refunds = await db.select({ method: schema.refunds.method, amount: schema.refunds.amount })
    .from(schema.refunds).where(and(
      eq(schema.refunds.tenantId, tenantId),
      eq(schema.refunds.saleId, returned.body.id as string),
    ))
  // The only refund of the return is the store credit: no cash left the drawer.
  expect(refunds.map(row => ({ method: row.method, amount: Number(row.amount) })))
    .toEqual([{ method: 'credit', amount: 2 }])
})

it('leaves the customer with the balance he had before the sale when the whole sale comes back', async () => {
  // The customer walks in with 5.000 of store credit and 1000 points.
  await db.update(schema.customers).set({ balance: '5.000' }).where(customerWhere)
  const balanceBefore = await balance()
  const pointsBefore = await points()

  // 3 x 1.000 of lines, 100 points worth 1.000, the other 2.000 paid with
  // the store credit of the customer: no money was handed over at all.
  const sale = await post({
    ...baseSale, cartItems, subtotal: 3, total: 2, payments: undefined,
    paymentMethod: 'cash', amountPaid: 0, creditAmount: 2, loyaltyPointsRedeemed: 100,
  })
  expect(sale).toMatchObject({ status: 200 })
  expect(await balance()).toBe(3)
  expect(await points()).toBe(900)

  // One item of the three comes back, then the other two.
  const first = await returnOf(sale.body.id as string, 1)
  expect(first).toMatchObject({ status: 200, body: { total: '0.667' } })
  expect(await balance()).toBe(3.667)

  const rest = await returnOf(sale.body.id as string, 2)
  expect(rest).toMatchObject({ status: 200, body: { total: '1.333' } })

  // The full return gives back exactly what the sale took: the balance of
  // the customer is the balance he had before the sale, and so are his
  // points. Nothing is created and nothing is lost.
  expect(await balance()).toBe(balanceBefore)
  expect(await points()).toBe(pointsBefore)
})
