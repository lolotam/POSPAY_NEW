/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { buildSession, saleBody, salesRequest, seedCompany, seedOpenShift } from '@/lib/db/test-support/shift-checkout'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'

/**
 * Station 3.4 (loyalty returns): the tax that is NOT in the price is not part
 * of the goods, and the proportion of the points and of the money of a return
 * runs on the goods alone.
 *
 * The scenario of the reviewer: three items of 10.000 KWD with a 10% tax that
 * is added to the price (33.000 KWD on the invoice), 900 points redeemed
 * (9.000 KWD) and 24.000 KWD paid in cash. One item of the three comes back.
 *
 * - the OLD behaviour took the amount of the return WITH the tax (11.000) over
 *   the goods of the sale (30.000): it refunded 8.800 KWD and restored 330
 *   points, so the customer got back more than the goods he returned;
 * - the CORRECT behaviour reads both sides of the proportion in the same
 *   space (the goods): it refunds 8.000 KWD and restores 300 points.
 */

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
/** The template of the company: a value added tax that is NOT in the price. */
const TAX_TEMPLATE_ID = 'a1000000-0000-4000-8000-000000000001'
const TAX_COMPONENT_ID = 'a1000000-0000-4000-8000-000000000002'
/** One point is worth 0.010 KWD. */
const CONVERSION = '0.0100'
/** A second template: a 50% tax that is added to the price. */
const TAX_TEMPLATE_ID_2 = 'a1000000-0000-4000-8000-000000000003'
const TAX_COMPONENT_ID_2 = 'a1000000-0000-4000-8000-000000000004'
/** The item that carries the 50% tax. */
const HIGH_TAX_ITEM_ID = 'a1000000-0000-4000-8000-000000000005'

let customerId = ''

const baseSale = saleBody({ unitPrice: 10, total: 10 })
const customerWhere = eq(schema.customers.id, baseSale.customerId as string)

beforeAll(async () => {
  mockPglite = await createMigratedPglite()
  await seedCompany(db)
  await seedOpenShift(db)

  const [item] = await db.select({ id: schema.items.id }).from(schema.items)
    .where(eq(schema.items.tenantId, tenantId))
  const [customer] = await db.select({ id: schema.customers.id }).from(schema.customers)
    .where(eq(schema.customers.tenantId, tenantId))
  customerId = customer.id

  // The tax of the company: 10% that is added to the price.
  await db.insert(schema.taxTemplates).values({
    id: TAX_TEMPLATE_ID, tenantId, name: 'VAT 10%', isActive: true,
  })
  await db.insert(schema.taxTemplateItems).values({
    id: TAX_COMPONENT_ID, tenantId, taxTemplateId: TAX_TEMPLATE_ID,
    taxName: 'VAT', rate: '10', accountId: null, includedInPrice: false,
  })
  await db.update(schema.items).set({ taxTemplateId: TAX_TEMPLATE_ID })
    .where(eq(schema.items.id, item.id))

  // A second item with a tax of 50% that is added to the price: two lines
  // of the same value that do not carry the same tax, so a proportion that
  // forgets the tax gives a different answer from the right one.
  await db.insert(schema.taxTemplates).values({
    id: TAX_TEMPLATE_ID_2, tenantId, name: 'VAT 50%', isActive: true,
  })
  await db.insert(schema.taxTemplateItems).values({
    id: TAX_COMPONENT_ID_2, tenantId, taxTemplateId: TAX_TEMPLATE_ID_2,
    taxName: 'VAT', rate: '50', accountId: null, includedInPrice: false,
  })
  await db.insert(schema.items).values({
    id: HIGH_TAX_ITEM_ID, tenantId, name: 'High tax item', sku: 'HIGH-1',
    sellingPrice: '10.000', costPrice: '2.000', trackStock: false, trackSerialNumbers: false,
    taxTemplateId: TAX_TEMPLATE_ID_2,
  })
  const [warehouse] = await db.select({ id: schema.warehouses.id }).from(schema.warehouses)
    .where(eq(schema.warehouses.tenantId, tenantId))
  await db.insert(schema.warehouseStock).values({
    tenantId, warehouseId: warehouse.id, itemId: HIGH_TAX_ITEM_ID,
    currentStock: '100.000', minStock: '0',
  })

  // The loyalty program of the company: one point is worth 0.010 KWD and the
  // sale earns nothing, so the only points of the test are the redeemed ones.
  await db.insert(schema.loyaltyPrograms).values({
    tenantId, name: 'Rewards', collectionFactor: '0', conversionFactor: CONVERSION,
    minRedemptionPoints: 0, status: 'active',
  })
  await db.insert(schema.loyaltyTiers).values({
    tenantId, tier: 'bronze', name: 'Bronze', minPoints: 0, earnRate: '1', redeemRate: '1.00', isActive: true,
  })
}, 240_000)

beforeEach(async () => {
  await db.delete(schema.loyaltyTransactions).where(eq(schema.loyaltyTransactions.tenantId, tenantId))
  await db.update(schema.customers).set({ loyaltyPoints: 1000, loyaltyTier: 'bronze' })
    .where(eq(schema.customers.id, customerId))
})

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
  const [customer] = await db.select({ points: schema.customers.loyaltyPoints }).from(schema.customers)
    .where(customerWhere)
  return customer.points
}

/**
 * Sells three items of 10.000 KWD with a 10% tax that is added to the price,
 * redeems 900 points worth 9.000 KWD and takes 24.000 KWD in cash. Then one
 * item of the three comes back.
 */
async function sellAndReturnOneItem() {
  // 3 x 10.000 of goods, 10% of tax that is added to the price (33.000 on the
  // invoice), 900 points worth 9.000 redeemed, 24.000 paid in cash.
  const body = saleBody({ unitPrice: 10, total: 24 })
  const cartItems = (body.cartItems as { itemId: string; name: string; unitPrice: number }[])
    .map((item) => ({ ...item, quantity: 3 }))
  const sale = await post({
    ...body,
    cartItems,
    subtotal: 30,
    tax: 3,
    total: 24,
    payments: [{ method: 'cash', amount: 24 }],
    loyaltyPointsRedeemed: 900,
  })
  expect(sale).toMatchObject({ status: 200 })
  // The invoice is 30.000 of goods and 3.000 of tax, and the customer paid
  // 24.000 in cash after the redemption of the 9.000 of the points.
  expect(sale.body).toMatchObject({ subtotal: '30.000', taxAmount: '3.000', total: '24.000' })

  const returned = await post({
    ...baseSale,
    payments: undefined,
    paymentMethod: 'cash',
    cartItems: cartItems.map((item) => ({ ...item, quantity: -1 })),
    subtotal: -10,
    total: -10,
    amountPaid: 0,
    isReturn: true,
    returnAgainst: sale.body.id,
    refundMethod: 'cash',
  })
  expect(returned).toMatchObject({ status: 200 })
  const adjustments = (await loyaltyRows()).filter((row) => row.saleId === returned.body.id)
  return { sale, returned, restored: adjustments.find((row) => row.type === 'restore')?.points ?? 0 }
}

it('refunds a third of the money of the goods when the tax is not in the price', async () => {
  const { returned } = await sellAndReturnOneItem()

  // The refund is the proportion of the GOODS that came back: a third of the
  // 24.000 the customer paid for the goods and their tax, and NOT a third of
  // the 33.000 of the invoice (nor of the 11.000 of the return with its tax).
  expect(returned.body).toMatchObject({ subtotal: '10.000', taxAmount: '1.000', total: '8.000' })
})

it('restores a third of the redeemed points when the tax is not in the price', async () => {
  const { restored } = await sellAndReturnOneItem()

  // The points that come back are the points the goods that came back were
  // paid with: a third of the 900 points, and NOT a third of 11.000.
  expect(restored).toBe(300)
  expect(await customerPoints()).toBe(1000 - 900 + 300)
})

it('reads the proportion on the lines with their tax, and not on the lines alone', async () => {
  // Two items of 10.000 KWD: one carries a 10% tax that is added to the
  // price (11.000) and the other a 50% one (15.000). The invoice is 26.000
  // KWD, 1300 points worth 13.000 are redeemed and 13.000 are paid in cash.
  // The item with the 50% tax comes back.
  await db.update(schema.customers).set({ loyaltyPoints: 2000 })
    .where(eq(schema.customers.id, customerId))

  const body = saleBody({ unitPrice: 10, total: 13 })
  const seeded = (body.cartItems as { itemId: string; name: string; unitPrice: number }[])[0]
  const cartItems = [
    { ...seeded, quantity: 1 },
    { itemId: HIGH_TAX_ITEM_ID, name: 'High tax item', quantity: 1, unitPrice: 10, discount: 0 },
  ]
  const sale = await post({
    ...body,
    cartItems,
    subtotal: 20,
    tax: 6,
    total: 13,
    payments: [{ method: 'cash', amount: 13 }],
    loyaltyPointsRedeemed: 1300,
  })
  expect(sale).toMatchObject({ status: 200 })
  expect(sale.body).toMatchObject({ subtotal: '20.000', taxAmount: '6.000', total: '13.000' })

  const [highTaxLine] = await db.select({ id: schema.saleItems.id }).from(schema.saleItems)
    .where(and(
      eq(schema.saleItems.tenantId, tenantId),
      eq(schema.saleItems.saleId, sale.body.id as string),
      eq(schema.saleItems.itemId, HIGH_TAX_ITEM_ID),
    ))

  const returned = await post({
    ...baseSale,
    payments: undefined,
    paymentMethod: 'cash',
    cartItems: [{
      itemId: HIGH_TAX_ITEM_ID, name: 'High tax item',
      originalSaleItemId: highTaxLine.id, quantity: -1, unitPrice: 10, discount: 0,
    }],
    subtotal: -10,
    total: -10,
    amountPaid: 0,
    isReturn: true,
    returnAgainst: sale.body.id,
    refundMethod: 'cash',
  })
  expect(returned).toMatchObject({ status: 200 })

  // The lines of the invoice are 26.000 (20.000 of lines and 6.000 of tax)
  // and the lines that come back are 15.000 (10.000 and 5.000 of tax):
  // 13.000 x 15.000 / 26.000 = 7.500. Read on the lines ALONE, the same
  // return would give 13.000 x 10.000 / 20.000 = 6.500.
  expect(returned.body).toMatchObject({ subtotal: '10.000', taxAmount: '5.000', total: '7.500' })

  const adjustments = (await loyaltyRows()).filter((row) => row.saleId === returned.body.id)
  const restored = adjustments.find((row) => row.type === 'restore')?.points ?? 0
  // floor(1300 x 15.000 / 26.000) = 750, and not floor(1300 x 10.000 / 20.000) = 650.
  expect(restored).toBe(750)
  expect(await customerPoints()).toBe(2000 - 1300 + 750)
})
