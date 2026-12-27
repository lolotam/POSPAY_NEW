import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import * as s from '../schema'
import { seedRestaurantFixture } from './restaurant-fixture'
import { ledger } from './offline-ledger'
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'

export const splitCurrencies = ['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'] as const

/**
 * The permissions a role of the fixture really holds.
 *
 * They are read from the table of the roles of the code, so a fixture never
 * grants a permission the role does not hold: the cashier of the restaurant
 * takes the orders and collects the money, and never drives the station of
 * the kitchen. A test that expects a refusal then finds the refusal of the
 * real system, and not one of a fixture that invented a permission.
 */
function permissionsOf(role: string): string[] {
  return Object.entries(ROLE_PERMISSIONS)
    .filter(([, roles]) => (roles as readonly string[]).includes(role))
    .map(([permission]) => permission)
}

export const splitPermissions = {
  cashier: permissionsOf('cashier'),
  manager: permissionsOf('manager'),
  checkoutOnly: ['createSales'],
  // A person who only takes the orders of the restaurant holds the order
  // permissions of the kitchen station, and never the ones of the counter.
  ordersOnly: ['takeRestaurantOrders','manageRestaurantOrders'],
  managerOnly: ['manageSales'],
} as const

export function terminalFixture(attemptKey: string) {
  const identity = { legIndex: 1, terminalId: 'TERM01', businessDate: '2026-12-12', reference: '000042' }
  const money = { amount: '2.500', currency: 'KWD' }
  return {
    report: {
      action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision: 1,
      ...identity, actualAmount: money.amount, currency: money.currency,
      outcome: 'approved', capturedAt: '2026-12-12T15:10:30+03:00',
    },
    compensatedLeg: {
      ...identity, ...money, method: 'knet', result: 'approved',
      compensation: {
        ...money, kind: 'reversal', reference: '000043', originalReference: identity.reference,
        status: 'confirmed', completedAt: '2026-12-12T15:20:00+03:00',
      },
    },
  } as const
}

export async function storedOrderVersion(pg: PGlite, id: string) {
  const stamp = await pg.query<{ updated_at: Date }>(
    `select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id = $1`, [id])
  return stamp.rows[0].updated_at
}

export async function seedSplitFixture(
  pg: PGlite, currency: typeof splitCurrencies[number] = 'KWD', autoPostSales = true,
) {
  const f = await seedRestaurantFixture(pg)
  const db = drizzle(pg)
  const b2 = await f.b.branch('B2', false)
  const { tenantId } = f.a
  const { branchId, warehouseId } = f.a1
  await db.update(s.tenants).set({ currency }).where(eq(s.tenants.id, tenantId))
  await db.update(s.posOpeningBalances).set({ openingAmount: '20.000' }).where(and(
    eq(s.posOpeningBalances.tenantId, tenantId),
    eq(s.posOpeningBalances.openingEntryId, f.openings[0].id),
    eq(s.posOpeningBalances.paymentMethod, 'cash'),
  ))
  await db.insert(s.posProfilePaymentMethods).values(['bank_transfer','credit','gift_card'].map(paymentMethod=>({
    tenantId,posProfileId:f.openings[0].posProfileId,paymentMethod,
  })))
  const accounts = await ledger({ pg, a: f.a }, autoPostSales, currency)
  // KNET posting requires a tenant bank account even when cash and card already work.
  await db.insert(s.chartOfAccounts).values({
    tenantId, currency, name: 'KNET Bank', accountNumber: '1220', rootType: 'asset', accountType: 'bank',
  })
  const [unlimited, limited, member] = await db.insert(s.customers).values([
    { tenantId, name: 'Unlimited', creditLimit: null },
    { tenantId, name: 'Limited', creditLimit: '2.000' },
    { tenantId, name: 'Member', balance: '5.000', loyaltyPoints: 1000, loyaltyTier: 'bronze' },
  ]).returning()
  const [program] = await db.insert(s.loyaltyPrograms).values({
    tenantId, name: 'Split rewards', minRedemptionPoints: 100, conversionFactor: '0.0100',
  }).returning()
  const products = [
    ['Burger', '3.000'], ['Salad', '1.500'], ['Tea', '0.250'], ['Shared dish', '10.000'],
    ['Free item', '0.000'], ['Serial', '1.000'], ['Ingredient', '0.100'], ['Boundary', '0.050'],
  ] as const
  const productCost = '0.025'
  const items = await db.insert(s.items).values(products.map(([name, sellingPrice], i) => ({
    tenantId, name, sku: 'SPLIT-' + i, sellingPrice, costPrice: productCost,
    trackStock: true, trackSerialNumbers: name === 'Serial',
  }))).returning()
  const [burger, salad, tea, shared, free, serialized, ingredient, boundary] = items
  await db.insert(s.warehouseStock).values(items.map(item => ({
    tenantId, warehouseId, itemId: item.id, currentStock: item.trackSerialNumbers ? '1.000' : '2500.000',
  })))
  const [serial] = await db.insert(s.itemSerialNumbers).values({
    tenantId, warehouseId, itemId: serialized.id, serialNumber: 'SPLIT-001',
  }).returning()
  const [recipe] = await db.insert(s.recipes).values({ tenantId, itemId: shared.id, name: shared.name }).returning()
  await db.insert(s.recipeIngredients).values({
    tenantId, recipeId: recipe.id, ingredientItemId: ingredient.id, quantity: '2.0000',
  })

  async function bill(name: string, total: string, rows: [typeof burger, number][]) {
    const [table] = await db.insert(s.restaurantTables).values({ tenantId, name }).returning()
    const inserted = (
      await pg.query<{
        id: string
        tenantId: string
        branchId: string | null
        tableId: string | null
        orderNo: string
        orderType: (typeof s.restaurantOrders.$inferSelect)['orderType']
        status: (typeof s.restaurantOrders.$inferSelect)['status']
        subtotal: string
        total: string
      }>(
        `insert into restaurant_orders (tenant_id, branch_id, table_id, order_no, subtotal, total)
         values ($1, $2, $3, $4, $5, $6)
         returning id,
                   tenant_id as "tenantId",
                   branch_id as "branchId",
                   table_id as "tableId",
                   order_no as "orderNo",
                   order_type as "orderType",
                   status,
                   subtotal::text as "subtotal",
                   total::text as "total"`,
        [tenantId, branchId, table.id, 'SPLIT-' + name, total, total],
      )
    ).rows[0]
    await db.update(s.restaurantTables).set({ currentOrderId: inserted.id, status: 'occupied' })
      .where(and(eq(s.restaurantTables.tenantId, tenantId), eq(s.restaurantTables.id, table.id)))
    const sources = await db.insert(s.restaurantOrderItems).values(rows.map(([item, quantity]) => ({
      tenantId, orderId: inserted.id, itemId: item.id, itemName: item.name, unitPrice: item.sellingPrice, quantity,
    }))).returning()
    const order = { ...inserted, updatedAt: await storedOrderVersion(pg, inserted.id) }
    return { order, sources }
  }
  const small = await bill('T7', '5.250', [[burger, 1], [salad, 1], [tea, 3]])
  const large = await bill('T8', '100.000', Array.from({ length: 40 }, () => [boundary, 50]))
  const line = (source: typeof small.sources[number], quantity = '1') => ({ restaurantOrderItemId: source.id, quantity })
  const t7 = { ...small, parts: [
    { partNo: 1, lines: [line(small.sources[0]), line(small.sources[2])] },
    { partNo: 2, lines: [line(small.sources[1]), line(small.sources[2], '2')] },
  ] }
  const maximum = { ...large, parts: Array.from({ length: 50 }, (_, i) => ({
    partNo: i + 1, lines: large.sources.map(source => line(source)),
  })) }
  return { ...f, b2, accounts, unlimited, limited, member, program, shared, free, serialized, serial, recipe, t7, maximum }
}
