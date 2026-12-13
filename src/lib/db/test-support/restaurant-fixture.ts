import type { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import * as schema from '@/lib/db/schema'

// Seed as the migration owner before handing the session to the restricted pool.
export async function seedRestaurantFixture(pg: PGlite) {
  const db = drizzle(pg)
  async function company(slug: string) {
    const [tenant] = await db.insert(schema.tenants).values({
      slug, name: slug, email: slug + '@example.test', currency: 'KWD', businessType: 'restaurant',
    }).returning()
    const tenantId = tenant.id
    const [activity] = await db.insert(schema.activities).values({
      tenantId, name: 'Restaurant', businessType: 'restaurant', isDefault: true,
    }).returning()
    async function actor(name: string, branchId?: string) {
      const [user] = await db.insert(schema.users).values({
        tenantId, fullName: name, email: name + '@' + slug + '.test', passwordHash: 'fixture',
        role: branchId ? 'manager' : 'owner', accessMode: branchId ? 'scoped' : 'company',
      }).returning()
      if (branchId) await db.insert(schema.userScopes).values({ tenantId, userId: user.id, branchId })
      return user.id
    }
    async function branch(code: string, isDefault = true) {
      const [site] = await db.insert(schema.branches).values({
        tenantId, activityId: activity.id, code, name: code, isDefault,
      }).returning()
      const branchId = site.id
      const [warehouse] = await db.insert(schema.warehouses).values({
        tenantId, branchId, name: code, code, isDefault,
      }).returning()
      const warehouseId = warehouse.id
      async function open(userId: string, number: string) {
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
      const [item] = await db.insert(schema.items).values({
        tenantId, name: 'Hummus', sku: code + '-H', sellingPrice: '1.250', costPrice: '0.300',
      }).returning()
      const [order] = await db.insert(schema.restaurantOrders).values({
        tenantId, branchId, orderNo: code + '-1', orderType: 'takeaway', total: '1.250', subtotal: '1.250',
      }).returning()
      const [line] = await db.insert(schema.restaurantOrderItems).values({
        tenantId, orderId: order.id, itemId: item.id, itemName: item.name, quantity: 1, unitPrice: '1.250',
      }).returning()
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
