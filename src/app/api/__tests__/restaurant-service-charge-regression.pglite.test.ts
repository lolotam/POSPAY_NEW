/** @jest-environment node */

// T071: the 60-bill consistency matrix and failure-injection regression.
//
// Twenty charged restaurant orders are split three ways and issued as sixty
// invoices. The matrix proves, on one dataset: exact service conservation
// between invoice headers and stored service lines, one service line per
// invoice, merchandise consumer compatibility (reports exclude the service
// line), commercial reporting aggregated once per invoice, second-tenant
// isolation, branch-scoped reporting, legacy orders, the offline-conflict
// evidence invariants, the missing-posting exception durability and the
// transactional rollback of a failed removal audit.
//
// The transport-level offline conflict matrix is covered in full by the
// offline PGlite suites (T080–T082); this file asserts its persistence
// invariants on the shared transition (no mutation, no audit, no invented
// offline action evidence).

import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { getSalesSummary, getSalesByItem } from '@/lib/reports/sales'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import {
  createDish, createOrder, settle, goodsLine, returnOf, returnRow, serviceLines,
  exceptionActivities, setAutoPost, confirmSplit, minor,
  type Scenario, type SplitPart, type TestOrder,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { toMinor } from '@/lib/money'
import { POST as removeServiceChargeRoute } from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import { POST as postSplitRoute } from '@/app/api/restaurant-orders/[id]/split/route'
import { NextRequest } from 'next/server'

const CURRENCY = 'KWD'
const FILTERS = { fromDate: '2020-01-01', toDate: '2099-12-31' }

function removeCall(orderId: string, body: object, key = crypto.randomUUID()) {
  return removeServiceChargeRoute(
    new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function enablePolicy(s: Scenario, rateBps = 1000, revision = 1) {
  await s.rows(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=$2,
      service_charge_revision=$3, service_charge_updated_at=now() where id=$1`,
    [s.f.a.tenantId, rateBps, revision],
  )
}

async function sellPart(
  s: Scenario,
  order: TestOrder,
  part: SplitPart,
  updatedAt: string,
  allocationDigest: string,
) {
  const cartItems = part.lines.map((line) => {
    const source = order.items.find((item) => item.id === line.restaurantOrderItemId)
    if (!source) throw new Error('Missing source line')
    return {
      restaurantOrderItemId: source.id, itemId: source.itemId, name: source.itemName,
      unitPrice: source.unitPrice, restaurantBillPartLineId: line.id ?? '',
      total: line.grossAmount,
      quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
    }
  })
  const response = await s.sale({
    cartItems, restaurantOrderId: order.orderId, restaurantBillPartId: part.id,
    expectedUpdatedAt: updatedAt, allocationDigest, orderType: order.orderType,
    warehouseId: s.f.a1.warehouseId, posOpeningEntryId: s.f.openings[0].id,
    paymentMethod: 'cash', subtotal: part.subtotal, total: part.total, amountPaid: part.total,
    tipAmount: part.tipAmount,
  })
  expect(response.status).toBe(200)
  return await response.json() as { id: string; updatedAt: string }
}

it('keeps sixty split invoices, service lines, consumers, reports and tenants consistent', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  const dish = await createDish(s, 'Matrix dish', '1.000')
  const scope: BranchScope = { mode: 'scoped', branchIds: [s.f.a1.branchId] }

  const baselineSummary = await getSalesSummary(s.db, s.f.a.tenantId, FILTERS, CURRENCY, COMPANY_SCOPE)
  const baselineByItem = await getSalesByItem(s.db, s.f.a.tenantId, FILTERS, CURRENCY, COMPANY_SCOPE)
  const baselineOtherTenant = await s.rows(
    'select count(*)::int n from sales where tenant_id=$1', [s.f.b.tenantId],
  )
  const baselineEmptyScope = await getSalesSummary(s.db, s.f.a.tenantId, FILTERS, CURRENCY,
    { mode: 'scoped', branchIds: [] })

  const orderIds: string[] = []
  const invoiceIds: string[] = []
  for (let index = 0; index < 20; index += 1) {
    // 12.000 merchandise, 10% accepted service 1.200, 13.200 payable per bill.
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 12 }] })
    orderIds.push(order.orderId)
    const confirmed = await confirmSplit(s, order, { mode: 'equal', partCount: 3 }, postSplitRoute)
    let version = confirmed.updatedAt
    for (const part of confirmed.split.parts) {
      expect(part).toMatchObject({ subtotal: '4.000', serviceAmount: '0.400', total: '4.400' })
      const invoice = await sellPart(s, order, part, version, confirmed.split.allocationDigest)
      invoiceIds.push(invoice.id)
      version = invoice.updatedAt
    }
  }
  expect(invoiceIds).toHaveLength(60)

  const args = [orderIds]
  // One issued invoice per part, the bill total conserved across the parts.
  expect(await s.rows(
    'select count(*)::int n, sum(total) total from sales where restaurant_order_id=any($1::uuid[]) and not is_return',
    args,
  )).toEqual([{ n: 60, total: '264.000' }])
  expect(await s.rows(
    'select count(*)::int n, sum(total) total from restaurant_orders where id=any($1::uuid[])',
    args,
  )).toEqual([{ n: 20, total: '264.000' }])

  // Exactly one service line per issued invoice and none elsewhere.
  expect(await s.rows(
    `select count(*)::int n from (
       select sale_id from sale_items where sale_id in (select id from sales where restaurant_order_id=any($1::uuid[]))
         and line_kind='service_charge' group by sale_id having count(*) <> 1
     ) duplicated`,
    args,
  )).toEqual([{ n: 0 }])
  expect(await s.rows(
    `select count(*)::int n from sale_items where line_kind='service_charge'
      and sale_id in (select id from sales where restaurant_order_id=any($1::uuid[]))`,
    args,
  )).toEqual([{ n: 60 }])

  // Invoice headers and stored lines carry the same service magnitude once.
  expect(await s.rows(
    `select
       (select coalesce(sum(service_amount), 0) from sales
         where restaurant_order_id=any($1::uuid[]) and not is_return) header,
       (select coalesce(sum(total), 0) from sale_items
         where sale_id in (select id from sales where restaurant_order_id=any($1::uuid[]))
           and line_kind='service_charge') lines`,
    args,
  )).toEqual([{ header: '24.000', lines: '24.000' }])

  // Merchandise value and quantity exclude the service lines.
  expect(await s.rows(
    `select coalesce(sum(total), 0) goods from sale_items si
      join sales s on s.tenant_id=si.tenant_id and s.id=si.sale_id
      where s.restaurant_order_id=any($1::uuid[]) and not s.is_return and si.line_kind='goods'`,
    args,
  )).toEqual([{ goods: '240.000' }])

  // The report consumer aggregates the dish only; the service line stays a
  // financial classification and never becomes a product row.
  const dishRow = baselineByItem.find((row) => row.itemName === dish.itemName)
  const afterByItem = await getSalesByItem(s.db, s.f.a.tenantId, FILTERS, CURRENCY, COMPANY_SCOPE)
  const afterDish = afterByItem.find((row) => row.itemName === dish.itemName)
  expect(afterDish).toBeTruthy()
  expect(afterDish!.itemId).toBe(dish.itemId)
  expect(afterDish!.qtySold - (dishRow?.qtySold ?? 0)).toBe(240)
  expect(afterDish!.revenue - (dishRow?.revenue ?? 0)).toBeCloseTo(240, 6)
  expect(afterByItem.some((row) => row.itemName === 'Service charge')).toBe(false)

  // Commercial reporting reads the service once per invoice from the header.
  const afterSummary = await getSalesSummary(s.db, s.f.a.tenantId, FILTERS, CURRENCY, COMPANY_SCOPE)
  expect(afterSummary.summary.serviceGross - baselineSummary.summary.serviceGross).toBeCloseTo(24, 6)
  expect(afterSummary.summary.serviceReversed - baselineSummary.summary.serviceReversed).toBeCloseTo(0, 6)
  expect(afterSummary.summary.serviceNet - baselineSummary.summary.serviceNet).toBeCloseTo(24, 6)

  // Branch scoping: the issuing branch sees the service, another scope does not.
  const branchSummary = await getSalesSummary(s.db, s.f.a.tenantId, FILTERS, CURRENCY, scope)
  expect(branchSummary.summary.serviceGross - baselineSummary.summary.serviceGross).toBeCloseTo(24, 6)
  const emptySummary = await getSalesSummary(s.db, s.f.a.tenantId, FILTERS, CURRENCY,
    { mode: 'scoped', branchIds: [] })
  expect(emptySummary.summary.serviceGross - baselineEmptyScope.summary.serviceGross).toBeCloseTo(0, 6)

  // The second tenant carries none of the matrix invoices.
  expect(await s.rows('select count(*)::int n from sales where tenant_id=$1', [s.f.b.tenantId]))
    .toEqual(baselineOtherTenant)
}, 420000)

it('keeps a legacy order without a service snapshot at zero service on issue and return', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  // A legacy order: no accepted snapshot at all (all service evidence absent).
  const order = await createOrder(s, {
    items: [{ itemId: (await createDish(s, 'Legacy dish', '10.000')).itemId, itemName: 'Legacy dish', unitPrice: '10.000' }],
    snapshot: false,
  })
  const invoice = await settle(s, order)
  expect(await s.rows(
    'select service_amount, service_base, service_rate_bps, service_policy_revision from sales where id=$1',
    [invoice.id],
  )).toEqual([{
    service_amount: null, service_base: null, service_rate_bps: null, service_policy_revision: null,
  }])
  expect(await serviceLines(s, invoice.id)).toEqual([])

  // Its refund carries no service entitlement and no stored service line.
  const line = await goodsLine(s, invoice.id)
  const response = await returnOf(s, invoice.id, line, 1)
  expect(response.status).toBe(200)
  const returned = await response.json() as { id: string }
  expect(await returnRow(s, returned.id)).toMatchObject({ total: '10.000', service_amount: null })
  expect(await serviceLines(s, returned.id)).toEqual([])
}, 120000)

it('keeps the offline conflict evidence invariants of the shared removal transition', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  const dish = await createDish(s, 'Conflict dish', '1.000')
  const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 6 }] })
  const confirmed = await confirmSplit(s, order, { mode: 'equal', partCount: 3 }, postSplitRoute)
  // One part is issued: the bill's service can no longer be removed offline or online.
  const issued = await sellPart(s, order, confirmed.split.parts[0], confirmed.updatedAt, confirmed.split.allocationDigest)

  const refused = await removeCall(order.orderId, {
    expectedUpdatedAt: issued.updatedAt, reason: 'Guest complaint',
  })
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })

  // No bill mutation, no successful audit and no invented offline evidence.
  expect(await s.rows(
    `select service_amount, service_removal_id from restaurant_orders where id=$1`,
    [order.orderId],
  )).toEqual([{ service_amount: '0.600', service_removal_id: null }])
  expect(await s.rows(
    `select count(*)::int n from activity_logs where tenant_id=$1 and entity_id=$2
      and metadata->>'event'='service_charge_removed'`,
    [s.f.a.tenantId, order.orderId],
  )).toEqual([{ n: 0 }])
  expect(await s.rows(
    'select count(*)::int n from pos_offline_actions where tenant_id=$1 and restaurant_order_id=$2',
    [s.f.a.tenantId, order.orderId],
  )).toEqual([{ n: 0 }])
}, 120000)

it('persists the missing-posting exception exactly once and recovers an identical retry', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  const dish = await createDish(s, 'Exception dish', '1.000')
  // The original invoice is issued while automatic posting is disabled, so its
  // stored service line has no historical GL credit.
  await setAutoPost(s, false)
  const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 12 }] })
  const invoice = await settle(s, order)
  // The disabled posting leaves the stored service line without its historical credit.
  expect(await s.rows(
    `select count(*)::int n from gl_entries where tenant_id=$1 and voucher_id=$2 and line_kind='service_charge'`,
    [s.f.a.tenantId, invoice.id],
  )).toEqual([{ n: 0 }])
  await setAutoPost(s, true)

  const line = await goodsLine(s, invoice.id)
  const key = replayKey(invoice.id, line, 4)
  const response = await returnOf(s, invoice.id, line, 4, {}, key)
  expect(response.status).toBe(200)
  const returned = await response.json() as { id: string }
  // Commercial entitlement comes from the stored line: 4.000 of 12.000 returns 0.400.
  expect(await returnRow(s, returned.id)).toMatchObject({
    total: '4.400', service_amount: '0.400',
    service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    service_posting_evidence_status: 'missing',
    service_return_posting_basis: 'current_income_mapping',
  })
  expect(await exceptionActivities(s, returned.id)).toHaveLength(1)

  // An identical retry with the same idempotency key recovers the original
  // result without a second exception.
  const replay = await returnOf(s, invoice.id, line, 4, {}, key)
  expect(replay.status).toBe(200)
  const replayed = await replay.json() as { id: string }
  expect(replayed.id).toBe(returned.id)
  expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
  expect(await s.rows(
    `select count(*)::int n from sales
      where tenant_id=$1 and service_posting_exception='SERVICE_CHARGE_ORIGINAL_POSTING_MISSING'
      and return_against=$2`,
    [s.f.a.tenantId, invoice.id],
  )).toEqual([{ n: 1 }])
}, 180000)

it('rolls the removal back when its successful activity cannot be written and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  const dish = await createDish(s, 'Rollback dish', '1.000')
  const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
  const before = await s.rows(
    'select service_amount, service_removal_id, total, updated_at from restaurant_orders where id=$1',
    [order.orderId],
  )
  await s.rows('create or replace function fail_matrix_removal_activity() returns trigger language plpgsql as $$ begin if NEW.metadata->>\'event\' = \'service_charge_removed\' then raise exception \'audit unavailable\'; end if; return NEW; end $$;')
  await s.rows('create trigger fail_matrix_removal_activity before insert on activity_logs for each row execute function fail_matrix_removal_activity()')
  const key = crypto.randomUUID()
  try {
    const failed = await removeCall(order.orderId, {
      expectedUpdatedAt: order.updatedAt, reason: 'Guest complaint',
    }, key)
    expect(failed.status).toBe(500)
    expect(await s.rows(
      'select service_amount, service_removal_id, total, updated_at from restaurant_orders where id=$1',
      [order.orderId],
    )).toEqual(before)
    expect(await s.rows(
      `select count(*)::int n from activity_logs where tenant_id=$1 and entity_id=$2
        and metadata->>'event'='service_charge_removed'`,
      [s.f.a.tenantId, order.orderId],
    )).toEqual([{ n: 0 }])
    // The failed key reservation rolled back with the bill.
    expect(await s.rows(
      'select count(*)::int n from idempotency_keys where tenant_id=$1 and key=$2',
      [s.f.a.tenantId, key],
    )).toEqual([{ n: 0 }])
  } finally {
    await s.rows('drop trigger if exists fail_matrix_removal_activity on activity_logs')
    await s.rows('drop function if exists fail_matrix_removal_activity()')
  }

  const retried = await removeCall(order.orderId, {
    expectedUpdatedAt: order.updatedAt, reason: 'Guest complaint',
  })
  expect(retried.status).toBe(200)
  const result = await retried.json() as { serviceCharge: { removalId: string } }
  expect(await s.rows(
    'select service_amount, service_removed_amount from restaurant_orders where id=$1',
    [order.orderId],
  )).toEqual([{ service_amount: '0.000', service_removed_amount: '1.000' }])
  expect(await s.rows(
    `select count(*)::int n from activity_logs where tenant_id=$1 and entity_id=$2
      and metadata->>'event'='service_charge_removed'`,
    [s.f.a.tenantId, order.orderId],
  )).toEqual([{ n: 1 }])
  expect(result.serviceCharge.removalId).toEqual(expect.any(String))
}, 120000)

/** The shared idempotency key of the two deliveries of one return. */
function replayKey(invoiceId: string, line: Record<string, unknown>, quantity: number) {
  // The exact value does not matter to the assertion as long as both
  // deliveries of the same return carry it.
  return 'matrix-' + invoiceId + '-' + String(line.id) + '-' + String(quantity)
}

// Exact minor-unit guard of the matrix arithmetic used above.
it('keeps the matrix amounts on exact half-up minor units', () => {
  expect(minor(toMinor('13.200', CURRENCY))).toBe('13.200')
})
