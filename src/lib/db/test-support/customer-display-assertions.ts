import type { PGlite } from '@electric-sql/pglite'
import { guestBoard } from '@/lib/restaurant/customer-display/contracts'
import type { Site } from './customer-display-fixture'

export function assertGuestBoard(value: unknown) {
  const parsed = guestBoard.parse(value)
  const raw = value as Record<string, unknown>
  expect(Object.keys(raw).sort()).toStrictEqual(Object.keys(parsed).sort())
  expect({ ...raw, cursor: '<redacted>' }).toStrictEqual({ ...parsed, cursor: '<redacted>' })
  expect(typeof raw.cursor === 'string' && raw.cursor === parsed.cursor).toBe(true)
  return parsed
}

// Preserve exact PostgreSQL decimal text, including trailing KWD zeros.
export async function commercialSnapshot(pg: PGlite, tenantId: string) {
  const tables = ['restaurant_orders', 'restaurant_order_items', 'restaurant_bill_parts', 'restaurant_bill_part_lines',
    'sales', 'sale_items', 'payments', 'payment_allocations', 'pos_payment_attempts', 'pos_opening_entries',
    'pos_opening_balances', 'customers', 'gift_card_transactions', 'stock_movements', 'warehouse_stock',
    'gl_entries', 'journal_entries']
  const snapshot: Record<string, string[]> = {}
  for (const table of tables) {
    const result = await pg.query<{ data: string }>(
      'select row_to_json(t)::text as data from ' + table + ' t where t.tenant_id=$1 order by t.id', [tenantId])
    snapshot[table] = result.rows.map(row => row.data)
  }
  return snapshot
}

export async function kitchenSnapshot(pg: PGlite, site: Site) {
  return (await pg.query(`select k.id,k.status,k.left_screen_at,k.offline_handoff,i.id allocation,i.status preparation,
    i.submitted_quantity,i.legacy_baseline_quantity,l.quantity,l.unit_price::text,
    (select coalesce(sum(v.quantity),0)::text from restaurant_order_item_voids v
      where v.tenant_id=$1 and v.branch_id=$2 and v.kitchen_order_item_id=i.id) withdrawn
    from restaurant_orders o join kitchen_orders k on k.tenant_id=$1 and k.restaurant_order_id=o.id
    join kitchen_order_items i on i.tenant_id=$1 and i.kitchen_order_id=k.id
    join restaurant_order_items l on l.tenant_id=$1 and l.order_id=o.id and l.id=i.restaurant_order_item_id
    where o.tenant_id=$1 and o.branch_id=$2 and o.id=$3 order by k.id,i.id`, [site.tenantId, site.branchId, site.orderId])).rows
}

export async function activityCount(pg: PGlite, tenantId: string, entityId?: string) {
  return (await pg.query<{ n: number }>(`select count(*)::int n from activity_logs
    where tenant_id=$1 and ($2::uuid is null or entity_id=$2)`, [tenantId, entityId ?? null])).rows[0].n
}

export async function collectionSnapshot(pg: PGlite, site: Site) {
  return (await pg.query(`select c.id,c.source,c.handed_by,c.handed_at,c.coverage_digest,c.payment_checked,
    i.kitchen_order_item_id,i.restaurant_order_item_id,i.covered_quantity
    from restaurant_customer_collections c left join restaurant_customer_collection_items i
      on i.tenant_id=$1 and i.branch_id=$2 and i.order_id=$3 and i.collection_id=c.id
    where c.tenant_id=$1 and c.branch_id=$2 and c.order_id=$3 order by c.id,i.kitchen_order_item_id`,
  [site.tenantId, site.branchId, site.orderId])).rows
}
