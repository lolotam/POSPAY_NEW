import type { PGlite } from '@electric-sql/pglite'
import { seedSplitFixture, splitCurrencies } from './restaurant-bill-split-fixture'

export type ServiceChargeFixtureCurrency = (typeof splitCurrencies)[number]

/** Pending credit invoice for the first of two equal, undiscounted shares. */
export async function insertPendingServicePart(pg: PGlite, tenantId: string, orderId: string, actorId: string) {
  const saleId = crypto.randomUUID()
  await pg.transaction(async tx => {
    const sale = await tx.query(
      `insert into sales (id,tenant_id,invoice_no,branch_id,restaurant_order_id,restaurant_order_no,
         restaurant_order_type,restaurant_bill_part_id,restaurant_part_no,restaurant_part_count,
         restaurant_part_mode,restaurant_allocated_total,restaurant_allocated_tip,restaurant_added_tip,
         restaurant_loyalty_reduction,restaurant_receipt_evidence,status,is_return,subtotal,total,paid_amount,
         payment_method,created_by,service_policy_revision,service_rate_bps,service_base,service_amount)
       select $1,p.tenant_id,$2,p.branch_id,o.id,o.order_no,o.order_type,p.id,p.part_no,2,
         p.mode,p.total,p.tip_amount,0,0,'{}','pending',false,p.subtotal,p.total,0,
         'credit',$3,o.service_policy_revision,o.service_rate_bps,p.subtotal,p.service_amount
       from restaurant_bill_parts p join restaurant_orders o on o.tenant_id=p.tenant_id and o.id=p.order_id
       where p.tenant_id=$4 and p.order_id=$5 and p.part_no=1 returning total,service_amount`,
      [saleId, 'INV-' + saleId, actorId, tenantId, orderId],
    )
    expect(sale.rows).toEqual([{ total: '5.500', service_amount: '0.500' }])
    await tx.query(
      `insert into sale_items (tenant_id,sale_id,item_id,item_name,quantity,unit_price,total,line_kind,
         service_eligible_base,restaurant_branch_id,restaurant_order_id,restaurant_bill_part_id,
         restaurant_bill_part_line_id,restaurant_order_item_id)
       select l.tenant_id,s.id,i.item_id,i.item_name,l.posting_quantity,i.unit_price,l.gross_amount,'goods',
         l.service_eligible_base,l.branch_id,l.order_id,l.part_id,l.id,i.id
       from sales s join restaurant_bill_part_lines l on l.tenant_id=s.tenant_id and l.part_id=s.restaurant_bill_part_id
       join restaurant_order_items i on i.tenant_id=l.tenant_id and i.id=l.restaurant_order_item_id
       where s.tenant_id=$1 and s.id=$2`, [tenantId, saleId],
    )
    await tx.query(
      `insert into sale_items (tenant_id,sale_id,item_name,quantity,unit_price,total,line_kind)
       select tenant_id,id,'Service charge',1,service_amount,service_amount,'service_charge'
       from sales where tenant_id=$1 and id=$2`, [tenantId, saleId],
    )
  })
  return saleId
}

/**
 * Expected-value matrix of the acceptance criteria (spec 019, US2).
 *
 * Every row is the exact half-up bill-level calculation in minor units with
 * three decimals for KWD. The rows are the shared expectations of the pure
 * calculation tests and of the integration tests of the policy snapshots.
 */
export const SERVICE_CHARGE_AC_MATRIX = [
  { name: 'zero base', base: '0.000', rateBps: 1250, amount: '0.000', baseMinor: '0', amountMinor: '0' },
  { name: 'ten percent of ten', base: '10.000', rateBps: 1000, amount: '1.000', baseMinor: '10000', amountMinor: '1000' },
  { name: 'twelve and half percent', base: '10.000', rateBps: 1250, amount: '1.250', baseMinor: '10000', amountMinor: '1250' },
  { name: 'half-up rounds up', base: '1.005', rateBps: 1250, amount: '0.126', baseMinor: '1005', amountMinor: '126' },
  { name: 'exact half rounds up', base: '0.004', rateBps: 1250, amount: '0.001', baseMinor: '4', amountMinor: '1' },
  { name: 'one tenth of a fils', base: '0.004', rateBps: 1000, amount: '0.000', baseMinor: '4', amountMinor: '0' },
  { name: 'full rate ceiling', base: '1.000', rateBps: 10000, amount: '1.000', baseMinor: '1000', amountMinor: '1000' },
  { name: 'one basis point floor', base: '100.000', rateBps: 1, amount: '0.010', baseMinor: '100000', amountMinor: '10' },
  { name: 'repeating third', base: '3.333', rateBps: 1000, amount: '0.333', baseMinor: '3333', amountMinor: '333' },
  { name: 'two decimal percent', base: '99.995', rateBps: 1225, amount: '12.249', baseMinor: '99995', amountMinor: '12249' },
] as const

/** Historical posting variants seeded by the acceptance fixtures (US5/T006). */
export const HISTORICAL_POSTING_VARIANTS = [
  { name: 'legacy-order', hasSnapshot: false, removed: false },
  { name: 'disabled-policy', hasSnapshot: true, rateBps: 0, removed: false },
  { name: 'positive-service', hasSnapshot: true, rateBps: 1250, amount: '1.250', removed: false },
  { name: 'removed-service', hasSnapshot: true, rateBps: 1250, amount: '0.000', removed: true, removedAmount: '1.250' },
] as const

/** Register dependencies a settled service invoice needs (shift, branch, profile). */
export function registerDependencies(f: Awaited<ReturnType<typeof seedSplitFixture>>) {
  const opening = f.openings[0]
  return {
    posOpeningEntryId: opening.id,
    branchId: f.a1.branchId,
    warehouseId: f.a1.warehouseId,
    posProfileId: opening.posProfileId,
    userId: f.cashier,
  }
}

/** Effective accounting access of the acceptance fixtures. */
export const ACCOUNTING_ACCESS = ['manageAccounting', 'viewAccountingReports', 'exportAccountingReports'] as const

/**
 * Seeds the restaurant/split fixture and drives the tenant policy.
 * The policy update goes through SQL so the fixture also works on a database
 * that has not loaded the API routes yet.
 */
export async function seedServiceChargeFixture(
  pg: PGlite,
  options: {
    currency?: ServiceChargeFixtureCurrency
    autoPostSales?: boolean
    enabled?: boolean
    rateBps?: number | null
    revision?: number
  } = {},
) {
  const currency = options.currency ?? 'KWD'
  const autoPostSales = options.autoPostSales ?? true
  const enabled = options.enabled ?? true
  const rateBps = enabled ? options.rateBps ?? 1250 : options.rateBps ?? null
  const revision = options.revision ?? 1
  const f = await seedSplitFixture(pg, currency, autoPostSales)
  await pg.query(
    `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
       service_charge_revision=$3, service_charge_updated_at=now() where id=$4`,
    [enabled, rateBps, revision, f.a.tenantId],
  )
  return { ...f, policy: { enabled, rateBps, revision, currency } }
}

/**
 * Inserts a dine_in order with accepted service evidence and one line.
 * Used by the isolation, settlement and return tests that need a stored bill.
 */
export async function insertServiceChargeOrder(
  pg: PGlite,
  input: {
    tenantId: string
    branchId: string
    orderType?: 'dine_in' | 'takeaway' | 'delivery'
    base?: string
    rateBps?: number | null
    amount?: string
    revision?: number | null
    currency?: string
    itemId?: string
    itemName?: string
    quantity?: number
    unitPrice?: string
    tableId?: string
    removedAmount?: string | null
    removalId?: string | null
  },
) {
  const id = crypto.randomUUID()
  const lineId = crypto.randomUUID()
  const orderType = input.orderType ?? 'dine_in'
  const hasSnapshot = input.revision !== null
  const rateBps = hasSnapshot ? input.rateBps ?? 1250 : null
  const base = hasSnapshot ? input.base ?? '1.250' : null
  const amount = hasSnapshot ? input.amount ?? '0.156' : null
  const currency = hasSnapshot ? input.currency ?? 'KWD' : null
  const removed = !!input.removedAmount
  const removalId = removed ? input.removalId ?? crypto.randomUUID() : null
  await pg.query(
    `insert into restaurant_orders
      (id, tenant_id, branch_id, order_no, order_type, status, subtotal, total, table_id,
       service_policy_revision, service_rate_bps, service_base, service_amount, service_currency,
       service_removed_at, service_removed_amount, service_removal_id)
     values ($1,$2,$3,$4,$5,'open',$6,$6,$7,$8,$9,$10,$11,$12,
       case when $13::numeric is null then null else now() end,$13,$14)
     returning updated_at`,
    [id, input.tenantId, input.branchId, id, orderType, input.unitPrice ?? '1.250',
      orderType === 'dine_in' ? input.tableId ?? null : null,
      input.revision ?? null, rateBps, base, removed ? '0.000' : amount, currency,
      removed ? input.removedAmount : null, removalId],
  )
  await pg.query(
    `insert into restaurant_order_items
      (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [lineId, input.tenantId, id, input.itemId ?? null, input.itemName ?? 'Hummus',
      input.quantity ?? 1, input.unitPrice ?? '1.250'],
  )
  const { rows } = await pg.query<{ updated_at: Date }>(
    'select updated_at from restaurant_orders where id=$1', [id],
  )
  return { orderId: id, lineId, updatedAt: rows[0].updated_at.toISOString() }
}

/** Advances a stored order independently of the client (another terminal wrote). */
export async function advanceOrderVersion(pg: PGlite, orderId: string) {
  const { rows } = await pg.query<{ updated_at: Date }>(
    `update restaurant_orders set updated_at = updated_at + interval '1 minute'
     where id=$1 returning updated_at`, [orderId],
  )
  return rows[0].updated_at.toISOString()
}
