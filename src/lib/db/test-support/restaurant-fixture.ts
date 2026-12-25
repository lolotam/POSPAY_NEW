import type { PGlite } from '@electric-sql/pglite'
import type { Pool } from 'pg'
import { drizzle as postgres } from 'drizzle-orm/node-postgres'
import { drizzle } from 'drizzle-orm/pglite'
import * as schema from '@/lib/db/schema'

// Seed as the migration owner before handing the session to the restricted pool.
export async function seedRestaurantFixture(pg: PGlite | Pool, suffix = '') {
  const db = 'exec' in pg ? drizzle(pg) : postgres(pg)
  const execute = (sql:string, values:unknown[]) => 'exec' in pg ? pg.query(sql,values) : pg.query(sql,values)
  async function company(base: string) {
    const slug = base + suffix
    // This fixture also runs before 0169 added the offline settings revision.
    const result = await execute(
      `insert into tenants(slug,name,email,currency,business_type)
       values ($1,$1,$2,'KWD','restaurant') returning id`, [slug, slug + '@example.test'],
    )
    const tenantId = (result.rows[0] as { id: string }).id
    const [activity] = await db.insert(schema.activities).values({
      tenantId, name: 'Restaurant', businessType: 'restaurant', isDefault: true,
    }).returning()
    async function actor(name: string, branchId?: string) {
      // Raw SQL: the restaurant migration tests seed a database replayed only to
      // 0165, which predates columns the current schema adds later (e.g. 0167
      // users.session_version); a schema insert would name them.
      const userResult = await execute(
        `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
         values ($1, $2, $3, 'fixture', $4, $5) returning id`,
        [tenantId, name, name + '@' + slug + '.test', branchId ? 'manager' : 'owner', branchId ? 'scoped' : 'company'],
      )
      const user = userResult.rows[0] as { id: string }
      if (branchId) await db.insert(schema.userScopes).values({ tenantId, userId: user.id, branchId })
      return user.id
    }
    async function branch(code: string, isDefault = true) {
      // Replay fixtures also run before 0168, when kitchen_output does not exist.
      const branchId: string = crypto.randomUUID()
      await execute(`insert into branches (id,tenant_id,activity_id,code,name,is_default)
        values ($1,$2,$3,$4,$5,$6)`, [branchId, tenantId, activity.id, code, code, isDefault])
      const warehouseId = crypto.randomUUID()
      async function open(userId: string, number: string) {
        await db.insert(schema.warehouses).values({
          id: warehouseId, tenantId, branchId, name: code, code, isDefault,
        }).onConflictDoNothing({ target: schema.warehouses.id })
        const [profile] = await db.insert(schema.posProfiles).values({
          tenantId, branchId, warehouseId, name: number, status: 'active',
        }).returning()
        const posProfileId = profile.id
        await db.insert(schema.posProfileUsers).values({ tenantId, posProfileId, userId })
        await db.insert(schema.posProfilePaymentMethods).values(
          ['cash', 'card', 'knet'].map(paymentMethod => ({ tenantId, posProfileId, paymentMethod })),
        )
        const [shift] = await db.insert(schema.posOpeningEntries).values({
          tenantId, branchId, warehouseId, userId, posProfileId, entryNumber: number,
        }).returning()
        await db.insert(schema.posOpeningBalances).values({
          tenantId, openingEntryId: shift.id, paymentMethod: 'cash', openingAmount: '100.000',
        })
        return shift
      }
      const saleAmount = '1.250'
      const costAmount = '0.300'
      // Raw predecessor columns: replay fixtures also run before 0183 added
      // items.requires_whole_quantity and the unit mapping tables.
      const itemResult = await execute(
        `insert into items (tenant_id, name, sku, selling_price, cost_price) values ($1, 'Hummus', $2, $3, $4)
         returning id, name`,
        [tenantId, code + '-H', saleAmount, costAmount],
      )
      const item = itemResult.rows[0] as { id: string; name: string }
      // Seed only predecessor columns so the same data can exercise pending replay.
      const order = { id: crypto.randomUUID(), tenantId, branchId }
      await execute(`insert into restaurant_orders (id,tenant_id,branch_id,order_no,order_type,total,subtotal)
        values ($1,$2,$3,$4,'takeaway',1.250,1.250)`, [order.id, tenantId, branchId, code + '-1'])
      const line = { id: crypto.randomUUID(), tenantId, itemId: item.id, itemName: item.name }
      await execute(`insert into restaurant_order_items (id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
        values ($1,$2,$3,$4,$5,1,1.250)`, [line.id, tenantId, order.id, item.id, item.name])
      return { branchId, warehouseId, order, line, open }
    }
    return { tenantId, actor, branch }
  }
  const a = await company('kitchen-a')
  const b = await company('kitchen-b')
  const deletion = await company('kitchen-deletion')
  const a1 = await a.branch('A1')
  const a2 = await a.branch('A2', false)
  const b1 = await b.branch('B1')
  const cashier = await a.actor('cashier')
  const colleague = await a.actor('colleague')
  const waiter = await a.actor('waiter', a1.branchId)
  const otherBranch = await a.actor('other', a2.branchId)
  const foreign = await b.actor('foreign')
  const openings = [
    await a1.open(cashier, 'A1-1'), await a1.open(colleague, 'A1-2'),
    await a2.open(cashier, 'A2-1'), await b1.open(foreign, 'B1-1'),
  ]
  return { a, b, deletion, a1, a2, b1, cashier, colleague, waiter, otherBranch, foreign, openings }
}

type KitchenBranch = Awaited<ReturnType<typeof seedRestaurantFixture>>['a1']

export async function seedLegacyBatch(pg: PGlite, branch: KitchenBranch, actor: string, number: number,
  handoff: 'uncertain' | 'handed' | 'not_handed' | null = null, printed = false) {
  const id = crypto.randomUUID()
  const { tenantId } = branch.order
  await pg.query(`insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no,
    printed_at,printed_by,offline_submitted_at,offline_handoff,offline_handoff_revision,
    offline_handoff_at,offline_handoff_by,offline_handoff_digest,offline_delivery_required)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$7,$10,$11,$12)`,
    [id, tenantId, branch.order.id, number, printed ? new Date().toISOString() : null, printed ? actor : null,
      handoff ? new Date().toISOString() : null, handoff, handoff ? 1 : null, handoff ? actor : null,
      handoff ? 'a'.repeat(64) : null, !!handoff && handoff !== 'handed'])
  await pg.query(`insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
    values ($1,$2,$3,1)`, [tenantId, id, branch.line.id])
  return id
}

export async function seedStationBranch(pg: PGlite, branch: KitchenBranch) {
  const { tenantId, branchId } = branch.order
  const db = drizzle(pg)
  const scope = { tenantId, branchId }
  const [general, grill, drinks] = await db.insert(schema.kitchenStations).values([
    { ...scope, name: 'General', nameAr: 'عام', isGeneral: true },
    { ...scope, name: 'Grill', nameAr: 'مشويات' },
    { ...scope, name: 'Drinks', nameAr: 'مشروبات' },
  ]).returning()
  const [category] = await db.insert(schema.categories).values({ tenantId, name: 'Drinks ' + branchId }).returning()
  await db.insert(schema.kitchenStationAssignments).values([
    { ...scope, stationId: grill.id, itemId: branch.line.itemId },
    { ...scope, stationId: drinks.id, categoryId: category.id },
  ])
  await pg.query(`update branches set kitchen_stations_enabled=true,kitchen_station_revision=1
    where tenant_id=$1 and id=$2`, [tenantId, branchId])
  return { general: general.id, grill: grill.id, drinks: drinks.id, category: category.id }
}

export async function seedRoutedBranch(pg: PGlite, branch: KitchenBranch) {
  const stations = await seedStationBranch(pg, branch)
  const db = drizzle(pg)
  const { tenantId, branchId, id: restaurantOrderId } = branch.order
  const [batch] = await db.insert(schema.kitchenOrders).values({
    tenantId, restaurantOrderId, batchNo: 1, routingVersion: 1, offlineSubmittedAt: new Date(),
  }).returning()
  const [portion] = await db.insert(schema.kitchenStationPortions).values({
    tenantId, branchId, restaurantOrderId, kitchenOrderId: batch.id, stationId: stations.grill,
    stationName: 'Grill', stationNameAr: 'مشويات', routingRevision: 1,
  }).returning()
  return { ...stations, batch: batch.id, portion: portion.id }
}
