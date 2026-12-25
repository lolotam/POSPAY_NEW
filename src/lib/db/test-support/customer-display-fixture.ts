import type { PGlite } from '@electric-sql/pglite'
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'
import { seedSplitFixture } from './restaurant-bill-split-fixture'
import type { seedRestaurantFixture } from './restaurant-fixture'

type Seed = Awaited<ReturnType<typeof seedRestaurantFixture>>
export type Site = {
  tenantId: string, branchId: string, userId: string, orderId: string,
  batchId: string, lineId: string, allocationId: string,
}

async function actors(pg: PGlite, company: Seed['a'], branchId: string) {
  const { tenantId } = company
  async function actor(role: string, grant?: boolean) {
    const name = 'display-' + role + (grant === undefined ? '' : '-custom')
    const id = await company.actor(name, role === 'owner' ? undefined : branchId)
    let custom: string | null = null
    if (grant !== undefined) {
      custom = crypto.randomUUID()
      await pg.query('insert into custom_roles(id,tenant_id,name,slug,base_role) values($1,$2,$3::text,$3::text,$4)',
        [custom, tenantId, name, role])
      await pg.query(`insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted)
        values($1,$2,'manageRestaurantOrders',$3)`, [tenantId, custom, grant])
    }
    await pg.query('update users set role=$3,custom_role_id=$4 where tenant_id=$1 and id=$2', [tenantId, id, role, custom])
    return id
  }
  return {
    owner: await actor('owner'), manager: await actor('manager'), chef: await actor('chef'),
    waiter: await actor('waiter'), cashier: await actor('cashier'),
    granted: await actor('cashier', true), denied: await actor('chef', false),
  }
}

// Also accepts the already seeded kitchen and offline suites without importing their Jest hooks.
export async function addDisplayCases(pg: PGlite, f: Seed) {
  const sites: Site[] = []
  const roles = [await actors(pg, f.a, f.a1.branchId), await actors(pg, f.b, f.b1.branchId)]
  const branches = [f.a1, f.a2, f.b1]
  const b2 = await pg.query<{ id: string }>("select id from branches where tenant_id=$1 and code='B2'", [f.b.tenantId])
  if (!b2.rows.length) await f.b.branch('B2', false)
  const fourth = await pg.query<{ branch: string, parent: string, line: string }>(`select b.id branch,o.id parent,l.id line
    from branches b join restaurant_orders o on o.tenant_id=b.tenant_id and o.branch_id=b.id
    join restaurant_order_items l on l.tenant_id=o.tenant_id and l.order_id=o.id
    where b.tenant_id=$1 and b.code='B2' order by o.created_at,l.id limit 1`, [f.b.tenantId])
  const last = fourth.rows[0]
  const sources = branches.map(s => ({ branch: s.branchId, parent: s.order.id, line: s.line.id })).concat(last)
  for (const [i, { branch: branchId, parent: orderId, line: lineId }] of sources.entries()) {
    const tenantId = i < 2 ? f.a.tenantId : f.b.tenantId
    const userId = roles[i < 2 ? 0 : 1].owner
    const batchId = crypto.randomUUID(), allocationId = crypto.randomUUID()
    await pg.query("update restaurant_orders set order_no=$3 where tenant_id=$1 and id=$2", [tenantId, orderId, 'RO-00000' + (i + 1)])
    await pg.query('insert into kitchen_orders(tenant_id,id,restaurant_order_id,batch_no) values($1,$2,$3,1)', [tenantId, batchId, orderId])
    await pg.query(`insert into kitchen_order_items(tenant_id,id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
      values($1,$2,$3,$4,1)`, [tenantId, allocationId, batchId, lineId])
    sites.push({ tenantId, branchId, userId, orderId, batchId, lineId, allocationId })
    for (const [n, type] of RESTAURANT_ORDER_TYPES.entries()) {
      if (type === 'takeaway') continue
      const number = 'RO-0001' + i + n
      await pg.query(`with seat as (
        insert into restaurant_tables(tenant_id,name) select $1,$3 where $4::order_type='dine_in' returning id
      ) insert into restaurant_orders(tenant_id,branch_id,order_no,order_type,table_id)
        values($1,$2,$3,$4,(select id from seat))`, [tenantId, branchId, number, type])
    }
  }
  return { sites, roles }
}

export async function seedDisplayFixture(pg: PGlite) {
  const seed = await seedSplitFixture(pg, 'KWD')
  return { ...seed, ...await addDisplayCases(pg, seed) }
}

export function cover(pg: PGlite, site: Site, checked = true, quantity = 1, digit = 'a') {
  const { tenantId, branchId, orderId, userId, batchId, lineId, allocationId } = site
  return pg.transaction(async tx => {
    const id = crypto.randomUUID()
    await tx.query(`insert into restaurant_customer_collections
      (tenant_id,branch_id,order_id,id,handed_by,source,payment_checked,coverage_digest,preparation_revision)
      values($1,$2,$3,$4,$5,'cashier',$6,$7,1)`, [tenantId, branchId, orderId, id, userId, checked, digit.repeat(64)])
    await tx.query(`insert into restaurant_customer_collection_items
      (tenant_id,branch_id,order_id,collection_id,kitchen_order_id,kitchen_order_item_id,restaurant_order_item_id,covered_quantity)
      values($1,$2,$3,$4,$5,$6,$7,$8)`, [tenantId, branchId, orderId, id, batchId, allocationId, lineId, quantity])
  })
}
