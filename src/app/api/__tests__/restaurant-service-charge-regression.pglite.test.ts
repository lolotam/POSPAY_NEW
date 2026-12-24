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
  exceptionActivities, setAutoPost, confirmSplit, minor, saleBody, glRows,
  type Scenario, type SplitPart, type TestOrder,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import { toMinor } from '@/lib/money'
import { POST as removeServiceChargeRoute } from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import { POST as postSplitRoute } from '@/app/api/restaurant-orders/[id]/split/route'
import { PUT as updateOrderRoute } from '@/app/api/restaurant-orders/[id]/route'
import { NextRequest } from 'next/server'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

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
    `select coalesce(sum(si.total), 0) goods from sale_items si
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
  const key = crypto.randomUUID()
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

// Exact minor-unit guard of the matrix arithmetic used above.
it('keeps the matrix amounts on exact half-up minor units', () => {
  expect(minor(toMinor('13.200', CURRENCY))).toBe('13.200')
})

// ---------------------------------------------------------------------------
// AC-070 / T071: atomic rollback and safe retry/replay on real DB failures
// during charged settlement (POST /api/sales and PUT /api/restaurant-orders/[id])
// and charged linked return (POST /api/sales, with valid historical posting —
// distinct from AC-042 invalid account mappings and D4 missing-posting cases).
// ---------------------------------------------------------------------------

interface Ac070SnapshotContext {
  orderId: string
  tableId: string
  itemId: string
  idempotencyKey: string
  openingId: string
  returnAgainst?: string
}

interface Ac070Snapshot {
  order: Record<string, unknown> | null
  table: Record<string, unknown> | null
  stock: Record<string, unknown> | null
  counts: {
    sales: number
    order_sales: number
    return_sales: number
    sale_items: number
    service_lines: number
    payments: number
    shift_cash: string
    refunds: number
    refund_total: string
    stock_movements: number
    gl_entries: number
    gl_debit: string
    gl_credit: string
    cogs_entries: number
    cogs_debit: string
    cogs_credit: string
    stock_entries: number
    stock_debit: string
    stock_credit: string
    activity_logs: number
    idempotency_keys: number
  }
  counters: Array<Record<string, unknown>>
}

function addMinor(base: string, delta: string): string {
  return minor(toMinor(base, CURRENCY) + toMinor(delta, CURRENCY))
}

function subMinor(base: string, delta: string): string {
  return minor(toMinor(base, CURRENCY) - toMinor(delta, CURRENCY))
}

function ordersSettleCall(orderId: string, body: object, key: string) {
  return updateOrderRoute(
    new NextRequest('http://localhost/api/restaurant-orders/' + orderId, {
      method: 'PUT',
      headers: {
        ...errorContractHeaders(),
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function createTrackedDish(
  s: Scenario,
  name: string,
  unitPrice: string,
  initialStock = '20.000',
  costPrice = '0.250',
) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,$6,true)`,
    [id, s.f.a.tenantId, name, 'TRK-' + id, unitPrice, costPrice],
  )
  await s.rows(
    `insert into warehouse_stock (tenant_id, warehouse_id, item_id, current_stock)
     values ($1,$2,$3,$4)`,
    [s.f.a.tenantId, s.f.a1.warehouseId, id, initialStock],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function withInjectedTrigger<T>(
  s: Scenario,
  table: 'sale_items' | 'gl_entries',
  name: string,
  conditionSql: string,
  message: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    await s.rows(
      `create or replace function ${name}() returns trigger language plpgsql as $$
       begin
         if ${conditionSql} then
           raise exception '${message}';
         end if;
         return NEW;
       end $$;`,
    )
    await s.rows(
      `create trigger ${name} before insert on ${table}
         for each row execute function ${name}()`,
    )
    return await run()
  } finally {
    await s.rows(`drop trigger if exists ${name} on ${table}`)
    await s.rows(`drop function if exists ${name}()`)
  }
}

async function captureAc070Snapshot(
  s: Scenario,
  ctx: Ac070SnapshotContext,
): Promise<Ac070Snapshot> {
  const tenantId = s.f.a.tenantId
  const { cogs: cogsAccount, stock: stockAccount } = s.f.accounts.accounts
  const [order] = await s.rows(
    `select status, sale_id, total, subtotal, service_amount, service_base,
       service_rate_bps, service_policy_revision, service_removed_amount, service_removal_id,
       updated_at AT TIME ZONE 'UTC' AS updated_at
     from restaurant_orders where tenant_id=$1 and id=$2`,
    [tenantId, ctx.orderId],
  )
  const [table] = await s.rows(
    'select status, current_order_id from restaurant_tables where tenant_id=$1 and id=$2',
    [tenantId, ctx.tableId],
  )
  const [stock] = await s.rows(
    `select current_stock, reserved_stock from warehouse_stock
     where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
    [tenantId, s.f.a1.warehouseId, ctx.itemId],
  )
  const [rawCounts] = await s.rows(
    `select
       (select count(*)::int from sales where tenant_id=$1) as sales,
       (select count(*)::int from sales where tenant_id=$1 and restaurant_order_id=$2 and not is_return) as order_sales,
       (select count(*)::int from sales where tenant_id=$1 and is_return and return_against=$4::uuid) as return_sales,
       (select count(*)::int from sale_items where tenant_id=$1) as sale_items,
       (select count(*)::int from sale_items where tenant_id=$1 and line_kind='service_charge') as service_lines,
       (select count(*)::int from payments where tenant_id=$1) as payments,
       (select coalesce(sum(amount), 0::numeric)::numeric(18,3)::text from payments
         where tenant_id=$1 and pos_opening_entry_id=$5) as shift_cash,
       (select count(*)::int from refunds where tenant_id=$1) as refunds,
       (select coalesce(sum(amount), 0::numeric)::numeric(18,3)::text from refunds
         where tenant_id=$1) as refund_total,
       (select count(*)::int from stock_movements where tenant_id=$1 and item_id=$3) as stock_movements,
       (select count(*)::int from gl_entries where tenant_id=$1) as gl_entries,
       (select coalesce(sum(debit), 0::numeric)::numeric(18,3)::text from gl_entries
         where tenant_id=$1) as gl_debit,
       (select coalesce(sum(credit), 0::numeric)::numeric(18,3)::text from gl_entries
         where tenant_id=$1) as gl_credit,
       (select count(*)::int from gl_entries where tenant_id=$1 and account_id=$7::uuid) as cogs_entries,
       (select coalesce(sum(debit), 0::numeric)::numeric(18,3)::text from gl_entries
         where tenant_id=$1 and account_id=$7::uuid) as cogs_debit,
       (select coalesce(sum(credit), 0::numeric)::numeric(18,3)::text from gl_entries
         where tenant_id=$1 and account_id=$7::uuid) as cogs_credit,
       (select count(*)::int from gl_entries where tenant_id=$1 and account_id=$8::uuid) as stock_entries,
       (select coalesce(sum(debit), 0::numeric)::numeric(18,3)::text from gl_entries
         where tenant_id=$1 and account_id=$8::uuid) as stock_debit,
       (select coalesce(sum(credit), 0::numeric)::numeric(18,3)::text from gl_entries
         where tenant_id=$1 and account_id=$8::uuid) as stock_credit,
       (select count(*)::int from activity_logs where tenant_id=$1) as activity_logs,
       (select count(*)::int from idempotency_keys where tenant_id=$1 and key=$6::uuid) as idempotency_keys`,
    [
      tenantId,
      ctx.orderId,
      ctx.itemId,
      ctx.returnAgainst ?? null,
      ctx.openingId,
      ctx.idempotencyKey,
      cogsAccount,
      stockAccount,
    ],
  )
  const counters = await s.rows(
    'select series, last_value::text as last_value from document_counters where tenant_id=$1 order by series',
    [tenantId],
  )
  const normalizedOrder = order
    ? { ...order, updated_at: (order.updated_at as Date).toISOString() }
    : null
  return {
    order: normalizedOrder,
    table: table ?? null,
    stock: stock ?? null,
    counts: rawCounts as unknown as Ac070Snapshot['counts'],
    counters,
  }
}

async function expectBalancedVoucher(
  s: Scenario,
  voucherId: string,
  voucherType: 'sale' | 'refund',
) {
  const [row] = await s.rows(
    `select coalesce(sum(debit), 0::numeric) = coalesce(sum(credit), 0::numeric) as balanced,
       coalesce(sum(debit), 0::numeric)::numeric(18,3)::text as debit,
       coalesce(sum(credit), 0::numeric)::numeric(18,3)::text as credit
     from gl_entries where tenant_id=$1 and voucher_type=$2 and voucher_id=$3`,
    [s.f.a.tenantId, voucherType, voucherId],
  )
  expect(row.balanced).toBe(true)
  expect(row.debit).toBe(row.credit)
  expect(toMinor(String(row.debit), CURRENCY) > BigInt(0)).toBe(true)
}

function sumGlMinor(rows: Array<Record<string, unknown>>, field: 'debit' | 'credit'): string {
  return minor(rows.reduce((total, row) => total + toMinor(String(row[field]), CURRENCY), BigInt(0)))
}

function expectCostEntries(
  entries: Array<Record<string, unknown>>,
  voucherType: 'sale' | 'refund',
  cogsAccountId: string,
  stockAccountId: string,
  expected: {
    cogsDebit: string
    cogsCredit: string
    stockDebit: string
    stockCredit: string
  },
) {
  const cogsRows = entries.filter((row) => row.account_id === cogsAccountId)
  expect(cogsRows).toHaveLength(1)
  expect(cogsRows[0]).toMatchObject({
    account_id: cogsAccountId,
    voucher_type: voucherType,
    line_kind: null,
    debit: expected.cogsDebit,
    credit: expected.cogsCredit,
  })
  expect(sumGlMinor(cogsRows, 'debit')).toBe(expected.cogsDebit)
  expect(sumGlMinor(cogsRows, 'credit')).toBe(expected.cogsCredit)

  const stockRows = entries.filter((row) => row.account_id === stockAccountId)
  expect(stockRows).toHaveLength(1)
  expect(stockRows[0]).toMatchObject({
    account_id: stockAccountId,
    voucher_type: voucherType,
    line_kind: null,
    debit: expected.stockDebit,
    credit: expected.stockCredit,
  })
  expect(sumGlMinor(stockRows, 'debit')).toBe(expected.stockDebit)
  expect(sumGlMinor(stockRows, 'credit')).toBe(expected.stockCredit)

  expect(entries.filter((row) => row.account_id === cogsAccountId || row.account_id === stockAccountId))
    .toHaveLength(2)
}

async function expectTrackedChargedSaleEffects(
  s: Scenario,
  saleId: string,
  ctx: Ac070SnapshotContext,
  before: Ac070Snapshot,
  expectedOrderStatus: 'open' | 'completed',
  expectedTable: { status: string; current_order_id: string | null },
  expectedIdempotencyResourceId: string,
) {
  const tenantId = s.f.a.tenantId
  const { income, cash, cogs, stock } = s.f.accounts.accounts

  expect(await returnRow(s, saleId)).toMatchObject({
    total: '11.000',
    subtotal: '10.000',
    service_amount: '1.000',
    service_base: '10.000',
    service_rate_bps: 1000,
    service_policy_revision: 1,
    status: 'completed',
  })
  expect(await s.rows(
    'select restaurant_order_id, paid_amount, is_return from sales where tenant_id=$1 and id=$2',
    [tenantId, saleId],
  )).toEqual([{ restaurant_order_id: ctx.orderId, paid_amount: '11.000', is_return: false }])

  const saleService = await serviceLines(s, saleId)
  expect(saleService).toHaveLength(1)
  expect(saleService[0]).toMatchObject({
    line_kind: 'service_charge',
    item_id: null,
    quantity: '1.000',
    unit_price: '1.000',
    total: '1.000',
    original_sale_item_id: null,
    service_eligible_base: null,
  })
  expect(await s.rows(
    `select item_id, quantity, total, line_kind, service_eligible_base
     from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='goods'`,
    [tenantId, saleId],
  )).toEqual([{
    item_id: ctx.itemId,
    quantity: '10.000',
    total: '10.000',
    line_kind: 'goods',
    service_eligible_base: '10.000',
  }])

  expect(await s.rows(
    'select amount, method, pos_opening_entry_id from payments where tenant_id=$1 and sale_id=$2',
    [tenantId, saleId],
  )).toEqual([{ amount: '11.000', method: 'cash', pos_opening_entry_id: ctx.openingId }])

  expect(await s.rows(
    `select type, quantity, item_id, branch_id, reference_type
     from stock_movements where tenant_id=$1 and reference_id=$2`,
    [tenantId, saleId],
  )).toEqual([{
    type: 'out',
    quantity: '10.000',
    item_id: ctx.itemId,
    branch_id: s.f.a1.branchId,
    reference_type: 'sale',
  }])

  const allSaleEntries = await glRows(s, saleId)
  const entries = allSaleEntries.filter((row) => row.voucher_type === 'sale')
  expect(allSaleEntries).toHaveLength(entries.length)
  expect(entries.filter((row) => row.line_kind === 'service_charge')).toHaveLength(1)
  expect(entries.find((row) => row.line_kind === 'service_charge')).toMatchObject({
    account_id: income, debit: '0.000', credit: '1.000',
  })
  expect(entries.filter((row) => row.line_kind === 'goods')).toHaveLength(1)
  expect(entries.find((row) => row.line_kind === 'goods')).toMatchObject({
    account_id: income, debit: '0.000', credit: '10.000',
  })
  expect(entries.find((row) => row.account_id === cash && row.debit === '11.000' && row.credit === '0.000')).toBeTruthy()
  expectCostEntries(allSaleEntries, 'sale', cogs, stock, {
    cogsDebit: '2.500',
    cogsCredit: '0.000',
    stockDebit: '0.000',
    stockCredit: '2.500',
  })
  await expectBalancedVoucher(s, saleId, 'sale')

  expect(await s.rows(
    `select status, response_status, resource_id, branch_id
     from idempotency_keys where tenant_id=$1 and key=$2::uuid`,
    [tenantId, ctx.idempotencyKey],
  )).toEqual([{
    status: 'done',
    response_status: 200,
    resource_id: expectedIdempotencyResourceId,
    branch_id: s.f.a1.branchId,
  }])

  const after = await captureAc070Snapshot(s, ctx)
  expect(after.order).toMatchObject({
    status: expectedOrderStatus,
    sale_id: saleId,
    service_amount: '1.000',
    total: '11.000',
  })
  expect(after.order?.updated_at).not.toBe(before.order?.updated_at)
  expect(after.table).toEqual(expectedTable)
  expect(after.stock).toEqual({ current_stock: '10.000', reserved_stock: '0.000' })
  expect(after.counts.order_sales).toBe(1)
  expect(after.counts.sales).toBe(before.counts.sales + 1)
  expect(after.counts.service_lines).toBe(before.counts.service_lines + 1)
  expect(after.counts.payments).toBe(before.counts.payments + 1)
  expect(after.counts.shift_cash).toBe(addMinor(before.counts.shift_cash, '11.000'))
  expect(after.counts.stock_movements).toBe(before.counts.stock_movements + 1)
  expect(after.counts.gl_entries).toBeGreaterThan(before.counts.gl_entries)
  expect(after.counts.gl_debit).toBe(after.counts.gl_credit)
  expect(after.counts.cogs_entries).toBe(before.counts.cogs_entries + 1)
  expect(after.counts.cogs_debit).toBe(addMinor(before.counts.cogs_debit, '2.500'))
  expect(after.counts.cogs_credit).toBe(before.counts.cogs_credit)
  expect(after.counts.stock_entries).toBe(before.counts.stock_entries + 1)
  expect(after.counts.stock_debit).toBe(before.counts.stock_debit)
  expect(after.counts.stock_credit).toBe(addMinor(before.counts.stock_credit, '2.500'))
  expect(after.counts.idempotency_keys).toBe(1)
  return after
}

async function expectTrackedChargedReturnEffects(
  s: Scenario,
  returnId: string,
  originalSaleId: string,
  originalServiceLineId: string,
  originalGoodsLineId: string,
  ctx: Ac070SnapshotContext,
  before: Ac070Snapshot,
) {
  const tenantId = s.f.a.tenantId
  const { income, cash, cogs, stock } = s.f.accounts.accounts

  expect(await returnRow(s, returnId)).toMatchObject({
    total: '4.400',
    subtotal: '4.000',
    service_amount: '0.400',
    service_base: '4.000',
    service_rate_bps: 1000,
    service_policy_revision: 1,
    service_posting_exception: null,
    service_posting_evidence_status: null,
    service_return_posting_basis: 'original_posting',
    return_against: originalSaleId,
    status: 'completed',
  })
  expect(await exceptionActivities(s, returnId)).toEqual([])

  const returnService = await serviceLines(s, returnId)
  expect(returnService).toHaveLength(1)
  expect(returnService[0]).toMatchObject({
    line_kind: 'service_charge',
    item_id: null,
    quantity: '-1.000',
    unit_price: '0.400',
    total: '-0.400',
    original_sale_item_id: originalServiceLineId,
    service_eligible_base: null,
  })
  expect(await s.rows(
    `select item_id, quantity, total, line_kind, original_sale_item_id
     from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='goods'`,
    [tenantId, returnId],
  )).toEqual([{
    item_id: ctx.itemId,
    quantity: '-4.000',
    total: '-4.000',
    line_kind: 'goods',
    original_sale_item_id: originalGoodsLineId,
  }])

  expect(await s.rows(
    'select amount, method, pos_opening_entry_id from payments where tenant_id=$1 and sale_id=$2',
    [tenantId, returnId],
  )).toEqual([{ amount: '-4.400', method: 'cash', pos_opening_entry_id: ctx.openingId }])
  expect(await s.rows(
    'select amount, method, original_sale_id from refunds where tenant_id=$1 and sale_id=$2',
    [tenantId, returnId],
  )).toEqual([{ amount: '4.400', method: 'cash', original_sale_id: originalSaleId }])

  expect(await s.rows(
    `select type, quantity, item_id, branch_id, reference_type
     from stock_movements where tenant_id=$1 and reference_id=$2`,
    [tenantId, returnId],
  )).toEqual([{
    type: 'in',
    quantity: '4.000',
    item_id: ctx.itemId,
    branch_id: s.f.a1.branchId,
    reference_type: 'return',
  }])

  const allReturnEntries = await glRows(s, returnId)
  const entries = allReturnEntries.filter((row) => row.voucher_type === 'refund')
  expect(allReturnEntries).toHaveLength(entries.length)
  expect(entries.filter((row) => row.line_kind === 'service_charge')).toHaveLength(1)
  expect(entries.find((row) => row.line_kind === 'service_charge')).toMatchObject({
    account_id: income, debit: '0.400', credit: '0.000',
  })
  expect(entries.filter((row) => row.line_kind === 'goods')).toHaveLength(1)
  expect(entries.find((row) => row.line_kind === 'goods')).toMatchObject({
    account_id: income, debit: '4.000', credit: '0.000',
  })
  expect(entries.find((row) => row.account_id === cash && row.debit === '0.000' && row.credit === '4.400')).toBeTruthy()
  expectCostEntries(allReturnEntries, 'refund', cogs, stock, {
    cogsDebit: '0.000',
    cogsCredit: '1.000',
    stockDebit: '1.000',
    stockCredit: '0.000',
  })
  await expectBalancedVoucher(s, returnId, 'refund')

  expect(await s.rows(
    `select status, response_status, resource_id, branch_id
     from idempotency_keys where tenant_id=$1 and key=$2::uuid`,
    [tenantId, ctx.idempotencyKey],
  )).toEqual([{
    status: 'done',
    response_status: 200,
    resource_id: returnId,
    branch_id: s.f.a1.branchId,
  }])

  const after = await captureAc070Snapshot(s, ctx)
  expect(after.order).toEqual(before.order)
  expect(after.table).toEqual(before.table)
  expect(after.stock).toEqual({ current_stock: '14.000', reserved_stock: '0.000' })
  expect(after.counts.return_sales).toBe(1)
  expect(after.counts.sales).toBe(before.counts.sales + 1)
  expect(after.counts.service_lines).toBe(before.counts.service_lines + 1)
  expect(after.counts.payments).toBe(before.counts.payments + 1)
  expect(after.counts.shift_cash).toBe(subMinor(before.counts.shift_cash, '4.400'))
  expect(after.counts.refunds).toBe(before.counts.refunds + 1)
  expect(after.counts.refund_total).toBe(addMinor(before.counts.refund_total, '4.400'))
  expect(after.counts.stock_movements).toBe(before.counts.stock_movements + 1)
  expect(after.counts.gl_entries).toBeGreaterThan(before.counts.gl_entries)
  expect(after.counts.gl_debit).toBe(after.counts.gl_credit)
  expect(after.counts.cogs_entries).toBe(before.counts.cogs_entries + 1)
  expect(after.counts.cogs_debit).toBe(before.counts.cogs_debit)
  expect(after.counts.cogs_credit).toBe(addMinor(before.counts.cogs_credit, '1.000'))
  expect(after.counts.stock_entries).toBe(before.counts.stock_entries + 1)
  expect(after.counts.stock_debit).toBe(addMinor(before.counts.stock_debit, '1.000'))
  expect(after.counts.stock_credit).toBe(before.counts.stock_credit)
  expect(after.counts.idempotency_keys).toBe(1)
  return after
}

it('AC-070 rolls back POST /api/sales settlement when inserting the service_charge line fails and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  await setAutoPost(s, true)
  const dish = await createTrackedDish(s, 'AC070 POS line dish', '1.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const key = crypto.randomUUID()
  const body = saleBody(order)
  const ctx: Ac070SnapshotContext = {
    orderId: order.orderId,
    tableId: order.tableId,
    itemId: dish.itemId,
    idempotencyKey: key,
    openingId: s.f.openings[0].id,
  }
  const before = await captureAc070Snapshot(s, ctx)

  const failed = await withInjectedTrigger(
    s,
    'sale_items',
    'fail_ac070_pos_sale_service_line',
    `NEW.tenant_id = '${s.f.a.tenantId}'::uuid and NEW.line_kind = 'service_charge' and NEW.quantity > 0
       and exists (select 1 from sales where id = NEW.sale_id and tenant_id = NEW.tenant_id
         and restaurant_order_id = '${order.orderId}'::uuid and not is_return)`,
    'AC-070 injected POS service line failure',
    () => s.sale(body, key),
  )
  expect(failed.status).toBe(500)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(before)

  const retried = await s.sale(body, key)
  expect(retried.status).toBe(200)
  const invoice = await retried.json() as { id: string }
  const afterRetry = await expectTrackedChargedSaleEffects(
    s, invoice.id, ctx, before, 'open',
    { status: 'occupied', current_order_id: order.orderId },
    invoice.id,
  )

  const replay = await s.sale(body, key)
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect((await replay.json() as { id: string }).id).toBe(invoice.id)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(afterRetry)
}, 120000)

it('AC-070 rolls back POST /api/sales settlement when posting the service_charge GL entry fails and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  await setAutoPost(s, true)
  const dish = await createTrackedDish(s, 'AC070 POS GL dish', '1.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const key = crypto.randomUUID()
  const body = saleBody(order)
  const ctx: Ac070SnapshotContext = {
    orderId: order.orderId,
    tableId: order.tableId,
    itemId: dish.itemId,
    idempotencyKey: key,
    openingId: s.f.openings[0].id,
  }
  const before = await captureAc070Snapshot(s, ctx)

  const failed = await withInjectedTrigger(
    s,
    'gl_entries',
    'fail_ac070_pos_sale_service_gl',
    `NEW.tenant_id = '${s.f.a.tenantId}'::uuid and NEW.voucher_type = 'sale' and NEW.line_kind = 'service_charge'
       and exists (select 1 from sales where id = NEW.voucher_id and tenant_id = NEW.tenant_id
         and restaurant_order_id = '${order.orderId}'::uuid and not is_return)`,
    'AC-070 injected POS service GL failure',
    () => s.sale(body, key),
  )
  expect(failed.status).toBe(500)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(before)

  const retried = await s.sale(body, key)
  expect(retried.status).toBe(200)
  const invoice = await retried.json() as { id: string }
  const afterRetry = await expectTrackedChargedSaleEffects(
    s, invoice.id, ctx, before, 'open',
    { status: 'occupied', current_order_id: order.orderId },
    invoice.id,
  )

  const replay = await s.sale(body, key)
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect((await replay.json() as { id: string }).id).toBe(invoice.id)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(afterRetry)
}, 120000)

it('AC-070 rolls back PUT /api/restaurant-orders/[id] settlement when inserting the service_charge line fails and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  await setAutoPost(s, true)
  const dish = await createTrackedDish(s, 'AC070 Orders line dish', '1.000')
  const order = await createOrder(s, {
    status: 'closed',
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const key = crypto.randomUUID()
  const body = {
    status: 'completed',
    expectedUpdatedAt: order.updatedAt,
    payments: [{ method: 'cash', amount: order.total }],
  }
  const ctx: Ac070SnapshotContext = {
    orderId: order.orderId,
    tableId: order.tableId,
    itemId: dish.itemId,
    idempotencyKey: key,
    openingId: s.f.openings[0].id,
  }
  const before = await captureAc070Snapshot(s, ctx)

  const failed = await withInjectedTrigger(
    s,
    'sale_items',
    'fail_ac070_orders_sale_service_line',
    `NEW.tenant_id = '${s.f.a.tenantId}'::uuid and NEW.line_kind = 'service_charge' and NEW.quantity > 0
       and exists (select 1 from sales where id = NEW.sale_id and tenant_id = NEW.tenant_id
         and restaurant_order_id = '${order.orderId}'::uuid and not is_return)`,
    'AC-070 injected Orders service line failure',
    () => ordersSettleCall(order.orderId, body, key),
  )
  expect(failed.status).toBe(500)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(before)

  const retried = await ordersSettleCall(order.orderId, body, key)
  expect(retried.status).toBe(200)
  const completed = await retried.json() as { id: string; status: string; saleId: string }
  expect(completed).toMatchObject({ id: order.orderId, status: 'completed' })
  const afterRetry = await expectTrackedChargedSaleEffects(
    s, completed.saleId, ctx, before, 'completed',
    { status: 'available', current_order_id: null },
    order.orderId,
  )

  const replay = await ordersSettleCall(order.orderId, body, key)
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await replay.json()).toMatchObject({
    id: order.orderId,
    status: 'completed',
    saleId: completed.saleId,
  })
  expect(await captureAc070Snapshot(s, ctx)).toEqual(afterRetry)
}, 120000)

it('AC-070 rolls back PUT /api/restaurant-orders/[id] settlement when posting the service_charge GL entry fails and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  await setAutoPost(s, true)
  const dish = await createTrackedDish(s, 'AC070 Orders GL dish', '1.000')
  const order = await createOrder(s, {
    status: 'closed',
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const key = crypto.randomUUID()
  const body = {
    status: 'completed',
    expectedUpdatedAt: order.updatedAt,
    payments: [{ method: 'cash', amount: order.total }],
  }
  const ctx: Ac070SnapshotContext = {
    orderId: order.orderId,
    tableId: order.tableId,
    itemId: dish.itemId,
    idempotencyKey: key,
    openingId: s.f.openings[0].id,
  }
  const before = await captureAc070Snapshot(s, ctx)

  const failed = await withInjectedTrigger(
    s,
    'gl_entries',
    'fail_ac070_orders_sale_service_gl',
    `NEW.tenant_id = '${s.f.a.tenantId}'::uuid and NEW.voucher_type = 'sale' and NEW.line_kind = 'service_charge'
       and exists (select 1 from sales where id = NEW.voucher_id and tenant_id = NEW.tenant_id
         and restaurant_order_id = '${order.orderId}'::uuid and not is_return)`,
    'AC-070 injected Orders service GL failure',
    () => ordersSettleCall(order.orderId, body, key),
  )
  expect(failed.status).toBe(500)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(before)

  const retried = await ordersSettleCall(order.orderId, body, key)
  expect(retried.status).toBe(200)
  const completed = await retried.json() as { id: string; status: string; saleId: string }
  expect(completed).toMatchObject({ id: order.orderId, status: 'completed' })
  const afterRetry = await expectTrackedChargedSaleEffects(
    s, completed.saleId, ctx, before, 'completed',
    { status: 'available', current_order_id: null },
    order.orderId,
  )

  const replay = await ordersSettleCall(order.orderId, body, key)
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await replay.json()).toMatchObject({
    id: order.orderId,
    status: 'completed',
    saleId: completed.saleId,
  })
  expect(await captureAc070Snapshot(s, ctx)).toEqual(afterRetry)
}, 120000)

it('AC-070 rolls back a charged return when inserting the service_charge return line fails and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  await setAutoPost(s, true)
  const dish = await createTrackedDish(s, 'AC070 Return line dish', '1.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const invoice = await settle(s, order)
  const [originalServiceLine] = await serviceLines(s, invoice.id)
  expect(originalServiceLine).toBeTruthy()
  expect((await glRows(s, invoice.id, 'sale')).filter((row) => row.line_kind === 'service_charge'))
    .toHaveLength(1)

  const line = await goodsLine(s, invoice.id)
  const key = crypto.randomUUID()
  const ctx: Ac070SnapshotContext = {
    orderId: order.orderId,
    tableId: order.tableId,
    itemId: dish.itemId,
    idempotencyKey: key,
    openingId: s.f.openings[0].id,
    returnAgainst: invoice.id,
  }
  const before = await captureAc070Snapshot(s, ctx)

  const failed = await withInjectedTrigger(
    s,
    'sale_items',
    'fail_ac070_return_service_line',
    `NEW.tenant_id = '${s.f.a.tenantId}'::uuid and NEW.line_kind = 'service_charge' and NEW.quantity < 0
       and exists (select 1 from sales where id = NEW.sale_id and tenant_id = NEW.tenant_id
         and is_return and return_against = '${invoice.id}'::uuid)`,
    'AC-070 injected return service line failure',
    () => returnOf(s, invoice.id, line, 4, {}, key),
  )
  expect(failed.status).toBe(500)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(before)

  const retried = await returnOf(s, invoice.id, line, 4, {}, key)
  expect(retried.status).toBe(200)
  const returned = await retried.json() as { id: string; total: string }
  expect(returned.total).toBe('4.400')
  const afterRetry = await expectTrackedChargedReturnEffects(
    s, returned.id, invoice.id, String(originalServiceLine.id), String(line.id), ctx, before,
  )

  const replay = await returnOf(s, invoice.id, line, 4, {}, key)
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect((await replay.json() as { id: string }).id).toBe(returned.id)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(afterRetry)
}, 120000)

it('AC-070 rolls back a charged return when posting the service_charge refund GL entry fails and retries safely', async () => {
  const s = splitScenario()
  await enablePolicy(s)
  await setAutoPost(s, true)
  const dish = await createTrackedDish(s, 'AC070 Return GL dish', '1.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const invoice = await settle(s, order)
  const [originalServiceLine] = await serviceLines(s, invoice.id)
  expect(originalServiceLine).toBeTruthy()
  expect((await glRows(s, invoice.id, 'sale')).filter((row) => row.line_kind === 'service_charge'))
    .toHaveLength(1)

  const line = await goodsLine(s, invoice.id)
  const key = crypto.randomUUID()
  const ctx: Ac070SnapshotContext = {
    orderId: order.orderId,
    tableId: order.tableId,
    itemId: dish.itemId,
    idempotencyKey: key,
    openingId: s.f.openings[0].id,
    returnAgainst: invoice.id,
  }
  const before = await captureAc070Snapshot(s, ctx)

  const failed = await withInjectedTrigger(
    s,
    'gl_entries',
    'fail_ac070_return_service_gl',
    `NEW.tenant_id = '${s.f.a.tenantId}'::uuid and NEW.voucher_type = 'refund' and NEW.line_kind = 'service_charge'
       and exists (select 1 from sales where id = NEW.voucher_id and tenant_id = NEW.tenant_id
         and is_return and return_against = '${invoice.id}'::uuid)`,
    'AC-070 injected return service GL failure',
    () => returnOf(s, invoice.id, line, 4, {}, key),
  )
  expect(failed.status).toBe(500)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(before)

  const retried = await returnOf(s, invoice.id, line, 4, {}, key)
  expect(retried.status).toBe(200)
  const returned = await retried.json() as { id: string; total: string }
  expect(returned.total).toBe('4.400')
  const afterRetry = await expectTrackedChargedReturnEffects(
    s, returned.id, invoice.id, String(originalServiceLine.id), String(line.id), ctx, before,
  )

  const replay = await returnOf(s, invoice.id, line, 4, {}, key)
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect((await replay.json() as { id: string }).id).toBe(returned.id)
  expect(await captureAc070Snapshot(s, ctx)).toEqual(afterRetry)
}, 120000)
