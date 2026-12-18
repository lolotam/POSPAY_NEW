/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { buildSession, saleBody, salesRequest, seedCompany, seedOpenShift } from '@/lib/db/test-support/shift-checkout'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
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
const otherTenantId = 'f1000000-0000-4000-8000-000000000001'
const otherBranchId = 'f1000000-0000-4000-8000-000000000002'
const otherCustomerId = 'f1000000-0000-4000-8000-000000000003'
const baseSale = saleBody({ unitPrice: 10, total: 10 })
const customerId = baseSale.customerId as string
const customerWhere = and(eq(schema.customers.tenantId, tenantId), eq(schema.customers.id, customerId))

beforeAll(async () => {
  mockPglite = await createMigratedPglite()
  await seedCompany(db)
  await seedOpenShift(db)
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

const loyaltyRows = () => db.select().from(schema.loyaltyTransactions)
  .where(eq(schema.loyaltyTransactions.tenantId, tenantId))

async function customerPoints() {
  const [customer] = await db.select({ points: schema.customers.loyaltyPoints }).from(schema.customers).where(customerWhere)
  return customer.points
}

async function program(collectionFactor: string, earnRate: string, conversionFactor = '0.0100', redeemRate = '1.00', minRedemptionPoints = 0) {
  await db.insert(schema.loyaltyPrograms).values({
    tenantId, name: 'Rewards', collectionFactor, conversionFactor, minRedemptionPoints, status: 'active',
  })
  await db.insert(schema.loyaltyTiers).values({
    tenantId, tier: 'bronze', name: 'Bronze', minPoints: 0, earnRate, redeemRate, isActive: true,
  })
}

beforeEach(async () => {
  await db.delete(schema.loyaltyTransactions).where(eq(schema.loyaltyTransactions.tenantId, tenantId))
  await db.delete(schema.loyaltyTiers).where(eq(schema.loyaltyTiers.tenantId, tenantId))
  await db.delete(schema.loyaltyPrograms).where(eq(schema.loyaltyPrograms.tenantId, tenantId))
  await db.update(schema.customers).set({ loyaltyPoints: 100, loyaltyTier: 'bronze' }).where(customerWhere)
})

it.each([
  ['0.290 × 100', 0.29, '100.0000', '1.00', [29]],
  ['fractional factors', 10, '0.3333', '1.50', [4]],
  ['fractional earn rate', 1, '1.0000', '33.33', [33]],
  ['zero collection factor', 10, '0.0000', '1.50', []],
  ['zero earn rate', 10, '1.0000', '0.00', []],
] as const)('earns exact points for %s', async (_label, total, factor, rate, expected) => {
  await program(factor, rate)
  expect(await post(saleBody({ unitPrice: total, total }))).toMatchObject({ status: 200 })
  expect(await loyaltyRows()).toMatchObject(expected.map((points) => ({ type: 'earn', points, balanceAfter: 100 + points })))
  expect(await customerPoints()).toBe(100 + (expected[0] ?? 0))
})

it.each([
  [10, 9.501, '0.3333', '1.50', '9.501'],
  [1, 0.997, '0.0100', '0.35', '0.997'],
] as const)('floors redemption once below the next fil on a %s KWD sale', async (unitPrice, total, factor, rate, storedTotal) => {
  await program('0', '1', factor, rate)
  expect(await post({
    ...saleBody({ unitPrice, total }),
    loyaltyPointsRedeemed: 1,
  })).toMatchObject({ status: 200, body: { total: storedTotal } })
  expect(await loyaltyRows()).toMatchObject([{ type: 'redeem', points: -1, balanceAfter: 99 }])
})

async function sellThree(unitPrice: number, points = 0, total = unitPrice * 3) {
  const body = saleBody({ unitPrice, total })
  const cartItems = (body.cartItems as { itemId: string; name: string; unitPrice: number }[])
    .map((item) => ({ ...item, quantity: 3 }))
  const result = await post({
    ...body, cartItems, subtotal: unitPrice * 3, loyaltyPointsRedeemed: points,
    ...(total === 0 ? { payments: undefined, paymentMethod: 'cash', amountPaid: 0 } : {}),
  })
  expect(result).toMatchObject({ status: 200 })
  return { saleId: result.body.id as string, cartItems }
}

async function submitReturn(original: Awaited<ReturnType<typeof sellThree>>, quantity: number) {
  const result = await post({
    ...baseSale,
    payments: undefined,
    paymentMethod: 'cash',
    cartItems: original.cartItems.map((item) => ({ ...item, quantity: -quantity })),
    subtotal: -quantity * original.cartItems[0].unitPrice,
    total: -quantity * original.cartItems[0].unitPrice,
    amountPaid: 0,
    isReturn: true,
    returnAgainst: original.saleId,
    refundMethod: 'cash',
  })
  expect(result).toMatchObject({ status: 200 })
  return { invoice: result.body, adjustments: (await loyaltyRows()).filter(row => row.saleId === result.body.id) }
}

async function returnUnits(original: Awaited<ReturnType<typeof sellThree>>, quantity: number) {
  const { adjustments } = await submitReturn(original, quantity)
  return adjustments.find(row => row.type === 'reversal')?.points ?? 0
}

it('reverses 3 + 3 + 4 points across three equal returns', async () => {
  await program('3.5', '1')
  const original = await sellThree(1)
  expect(await returnUnits(original, 1)).toBe(-3)
  expect(await returnUnits(original, 1)).toBe(-3)
  expect(await returnUnits(original, 1)).toBe(-4)
  expect(await customerPoints()).toBe(100)
})

it('reverses the full remainder and ignores foreign loyalty rows', async () => {
  await program('3.5', '1')
  const original = await sellThree(1)
  await db.insert(schema.loyaltyTransactions).values({
    tenantId: otherTenantId, customerId: otherCustomerId, saleId: original.saleId,
    type: 'earn', points: 50, balanceAfter: 50,
  })
  expect(await returnUnits(original, 1)).toBe(-3)
  expect(await customerPoints()).toBe(107)
  expect(await returnUnits(original, 2)).toBe(-7)
  expect(await customerPoints()).toBe(100)
  expect(await db.select().from(schema.loyaltyTransactions)
    .where(eq(schema.loyaltyTransactions.tenantId, otherTenantId))).toMatchObject([{ points: 50 }])
})

it('reverses the full earn in a single return and keeps the customer balance at or above zero', async () => {
  await program('3.5', '1')
  const original = await sellThree(1)
  await db.update(schema.customers).set({ loyaltyPoints: 5 }).where(customerWhere)
  expect(await returnUnits(original, 3)).toBe(-10)
  expect(await customerPoints()).toBe(0)
})

it('never reverses points beyond the original earn after a historical reversal', async () => {
  await program('3.5', '1')
  const original = await sellThree(1)
  expect(await returnUnits(original, 1)).toBe(-3)
  await db.update(schema.loyaltyTransactions).set({ points: -10 }).where(and(
    eq(schema.loyaltyTransactions.tenantId, tenantId), eq(schema.loyaltyTransactions.type, 'reversal'),
  ))
  expect(await returnUnits(original, 2)).toBe(0)
})

it('reverses zero points when the original total is zero', async () => {
  await program('1', '1')
  const original = await sellThree(0)
  expect(await loyaltyRows()).toHaveLength(0)
  await db.insert(schema.loyaltyTransactions).values({
    tenantId, customerId, saleId: original.saleId, type: 'earn', points: 10, balanceAfter: 110,
  })
  expect(await returnUnits(original, 3)).toBe(0)
})


it.each([
  ['full', [3], [7], 100],
  ['partial', [1], [2], 102],
  ['two partials', [1, 2], [2, 5], 100],
] as const)('restores redeemed points on %s returns and reverses earned points', async (_case, quantities, restored, balance) => {
  await program('3.5', '1', '0.0010')
  const original = await sellThree(1, 7, 2.993)
  await db.insert(schema.loyaltyTransactions).values({
    tenantId: otherTenantId, customerId: otherCustomerId, saleId: original.saleId,
    type: 'redeem', points: -90, balanceAfter: 0,
  })
  for (const [index, quantity] of quantities.entries()) {
    const { invoice, adjustments } = await submitReturn(original, quantity)
    expect(adjustments).toContainEqual(expect.objectContaining({
      type: 'restore', points: restored[index],
      notes: `Restored ${restored[index]} redeemed points for ${invoice.invoiceNo}`,
    }))
    expect(adjustments).toContainEqual(expect.objectContaining({
      type: 'reversal', points: quantity === 3 ? -10 : quantity === 2 ? -7 : -3,
    }))
  }
  expect(await customerPoints()).toBe(balance)
  expect((await loyaltyRows()).filter(row => row.type === 'restore').reduce((sum, row) => sum + row.points, 0))
    .toBe(restored.reduce<number>((sum, points) => sum + points, 0))
})

it('floors the balance at zero for spent earnings before crediting back redeemed points', async () => {
  await program('3.5', '1', '0.0010')
  const original = await sellThree(1, 7, 2.993)
  await db.update(schema.customers).set({ loyaltyPoints: 2 }).where(customerWhere)
  const { adjustments } = await submitReturn(original, 3)
  expect(adjustments).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'reversal', points: -10, balanceAfter: 0 }),
    expect.objectContaining({ type: 'restore', points: 7, balanceAfter: 7 }),
  ]))
  expect(await customerPoints()).toBe(7)
})

/**
 * Station 3.4 (loyalty returns): a sale that was paid partly with points is
 * refunded in the proportion of the GOODS that come back. The proportion used
 * to run on the total the customer paid AFTER the redemption, so one item of
 * three gave back the whole of the cash that was left and restored every point
 * the sale redeemed, and no later return was possible.
 */
describe('a return of a sale that was paid partly with points', () => {
  /** 1 point is worth 0.010 KWD. */
  const CONVERSION = '0.0100'

  async function sell(unitPrice: number, quantity: number, points: number, total: number) {
    const body = saleBody({ unitPrice, total })
    const cartItems = (body.cartItems as { itemId: string; name: string; unitPrice: number }[])
      .map((item) => ({ ...item, quantity }))
    const result = await post({
      ...body, cartItems, subtotal: unitPrice * quantity, loyaltyPointsRedeemed: points,
      ...(total === 0 ? { payments: undefined, paymentMethod: 'cash', amountPaid: 0 } : {}),
    })
    expect(result).toMatchObject({ status: 200 })
    return { saleId: result.body.id as string, cartItems, unitPrice }
  }

  function returnOf(original: Awaited<ReturnType<typeof sell>>, quantity: number) {
    return post({
      ...baseSale,
      payments: undefined,
      paymentMethod: 'cash',
      cartItems: original.cartItems.map((item) => ({ ...item, quantity: -quantity })),
      subtotal: -quantity * original.unitPrice,
      total: -quantity * original.unitPrice,
      amountPaid: 0,
      isReturn: true,
      returnAgainst: original.saleId,
      refundMethod: 'cash',
    })
  }

  async function submitReturn(original: Awaited<ReturnType<typeof sell>>, quantity: number) {
    const result = await returnOf(original, quantity)
    expect(result).toMatchObject({ status: 200 })
    return {
      invoice: result.body,
      restored: (await loyaltyRows()).filter((row) => row.saleId === result.body.id)
        .find((row) => row.type === 'restore')?.points ?? 0,
    }
  }

  it('gives back a third of the money and a third of the points when one item of three comes back', async () => {
    // 3 x 10.000 of goods, 2000 points worth 20.000, 10.000 paid in cash.
    await program('0', '1', CONVERSION)
    await db.update(schema.customers).set({ loyaltyPoints: 5000 }).where(customerWhere)
    const original = await sell(10, 3, 2000, 10)

    const first = await submitReturn(original, 1)
    expect(first.invoice.total).toBe('3.333')
    expect(first.restored).toBe(666)
    expect(await customerPoints()).toBe(5000 - 2000 + 666)

    // The other two items can still be returned: the sale is not fully returned.
    // The restore is CUMULATIVE: the target is the points the whole of what
    // came back so far takes, and only the part the earlier returns did not
    // take is restored now, so floor(2000 x 20.000 / 30.000) - 666 = 667.
    // The money is cumulative too: the target is what the goods that came back
    // SO FAR are worth (10.000 x 20.000 / 30.000 = 6.667) and this return only
    // pays what the first one did not (6.667 - 3.333).
    const second = await submitReturn(original, 1)
    expect(second.invoice.total).toBe('3.334')
    expect(second.restored).toBe(667)

    // The last return settles the balance of the money: the three returns give
    // back the 10.000 the customer paid, and not 3 x 3.333 = 9.999.
    const third = await submitReturn(original, 1)
    expect(third.invoice.total).toBe('3.333')
    // The last return settles the points the sale redeemed, and no more.
    expect(third.restored).toBe(2000 - 666 - 667)
    expect(await customerPoints()).toBe(5000)
    // The money the three returns gave back is exactly what was paid.
    expect(Number(first.invoice.total) + Number(second.invoice.total) + Number(third.invoice.total))
      .toBe(10)
  })

  it('restores half the points and half the money when half of a 10.000 bill comes back', async () => {
    // 2 x 5.000 of goods, 200 points worth 2.000, 8.000 paid in cash.
    await program('0', '1', CONVERSION)
    await db.update(schema.customers).set({ loyaltyPoints: 1000 }).where(customerWhere)
    const original = await sell(5, 2, 200, 8)

    const half = await submitReturn(original, 1)
    expect(half.invoice.total).toBe('4.000')
    expect(half.restored).toBe(100)
    expect(await customerPoints()).toBe(1000 - 200 + 100)

    const rest = await submitReturn(original, 1)
    expect(rest.invoice.total).toBe('4.000')
    expect(rest.restored).toBe(100)
    expect(await customerPoints()).toBe(1000)
  })

  it('restores the points of a sale that was paid with points only, and gives no money back', async () => {
    // 3 x 10.000 of goods, 3000 points worth 30.000: nothing was paid in cash.
    await program('0', '1', CONVERSION)
    await db.update(schema.customers).set({ loyaltyPoints: 3000 }).where(customerWhere)
    const original = await sell(10, 3, 3000, 0)

    const first = await submitReturn(original, 1)
    expect(first.invoice.total).toBe('0.000')
    expect(first.restored).toBe(1000)
    expect(await customerPoints()).toBe(3000 - 3000 + 1000)

    const rest = await submitReturn(original, 2)
    expect(rest.invoice.total).toBe('0.000')
    expect(rest.restored).toBe(2000)
    expect(await customerPoints()).toBe(3000)
  })
})
