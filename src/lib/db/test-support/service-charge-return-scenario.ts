import type { splitScenario } from './split-scenario'
import { fromMinor, toMinor } from '@/lib/money'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'

export type Scenario = ReturnType<typeof splitScenario>
export const CURRENCY = 'KWD'

export interface OrderItem {
  id: string
  itemId: string
  itemName: string
  unitPrice: string
  quantity: number
}

export interface TestOrder {
  orderId: string
  tableId: string
  orderType: 'dine_in'
  warehouseId: string
  posOpeningEntryId: string
  updatedAt: string
  subtotal: string
  discountAmount: string
  tipAmount: string
  serviceBase: string
  serviceAmount: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceRemovalId: string | null
  total: string
  items: OrderItem[]
}

export function minor(minorUnits: bigint) {
  return fromMinor(minorUnits, CURRENCY)
}

export async function createDish(s: Scenario, name: string, unitPrice: string) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,'0.000',false)`,
    [id, s.f.a.tenantId, name, 'RET-' + id, unitPrice],
  )
  return { itemId: id, itemName: name, unitPrice }
}

export async function orderVersion(s: Scenario, orderId: string) {
  const [stamp] = await s.rows(
    `select to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') as u from restaurant_orders where id=$1`,
    [orderId],
  )
  return new Date(String(stamp.u)).toISOString()
}

export async function createOrder(s: Scenario, options: {
  items: Array<{ itemId: string; itemName: string; unitPrice: string; quantity?: number }>
  status?: 'open' | 'closed'
  rateBps?: number
  revision?: number
  snapshot?: boolean
  tipAmount?: string
}): Promise<TestOrder> {
  const snapshot = options.snapshot ?? true
  const rateBps = options.rateBps ?? 1000
  const revision = options.revision ?? 1
  const status = options.status ?? 'open'
  const tipMinor = options.tipAmount ? toMinor(options.tipAmount, CURRENCY) : BigInt(0)
  const subtotalMinor = options.items.reduce(
    (total, item) => total + toMinor(item.unitPrice, CURRENCY) * BigInt(item.quantity ?? 1),
    BigInt(0),
  )
  const baseMinor = subtotalMinor
  const serviceMinor = snapshot
    ? (baseMinor * BigInt(rateBps) + BigInt(5000)) / BigInt(10000)
    : BigInt(0)
  const totalMinor = baseMinor + serviceMinor + tipMinor
  const orderId = crypto.randomUUID()
  const tableId = crypto.randomUUID()
  const tenantId = s.f.a.tenantId
  const branchId = s.f.a1.branchId
  await s.rows('insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)', [tableId, tenantId, orderId])
  await s.rows(
    `insert into restaurant_orders
      (id, tenant_id, branch_id, table_id, order_no, status, order_type, subtotal,
       discount_type, discount_value, discount_amount, tip_amount, total,
       service_policy_revision, service_rate_bps, service_base, service_amount, service_currency)
     values ($1,$2,$3,$4,$5,$6,'dine_in',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [
      orderId, tenantId, branchId, tableId, orderId, status, minor(subtotalMinor),
      null, null, minor(BigInt(0)), minor(tipMinor), minor(totalMinor),
      snapshot ? revision : null, snapshot ? rateBps : null,
      snapshot ? minor(baseMinor) : null, snapshot ? minor(serviceMinor) : null,
      snapshot ? CURRENCY : null,
    ],
  )
  await s.rows(`update restaurant_tables set status='occupied', current_order_id=$1 where id=$2`, [orderId, tableId])
  const items: OrderItem[] = []
  for (const item of options.items) {
    const id = crypto.randomUUID()
    const quantity = item.quantity ?? 1
    await s.rows(
      `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [id, tenantId, orderId, item.itemId, item.itemName, quantity, item.unitPrice],
    )
    items.push({ id, itemId: item.itemId, itemName: item.itemName, unitPrice: item.unitPrice, quantity })
  }
  const updatedAt = await orderVersion(s, orderId)
  return {
    orderId, tableId, orderType: 'dine_in', warehouseId: s.f.a1.warehouseId,
    posOpeningEntryId: s.f.openings[0].id, updatedAt,
    subtotal: minor(subtotalMinor), discountAmount: minor(BigInt(0)), tipAmount: minor(tipMinor),
    serviceBase: snapshot ? minor(baseMinor) : minor(BigInt(0)),
    serviceAmount: snapshot ? minor(serviceMinor) : minor(BigInt(0)),
    servicePolicyRevision: snapshot ? revision : null,
    serviceRateBps: snapshot ? rateBps : null,
    serviceRemovalId: null,
    total: minor(totalMinor),
    items,
  }
}

export function saleBody(order: TestOrder, overrides: Record<string, unknown> = {}) {
  const cartItems = order.items.map((item) => ({
    restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
    quantity: item.quantity, unitPrice: item.unitPrice,
    total: minor(toMinor(item.unitPrice, CURRENCY) * BigInt(item.quantity)),
    modifiers: [], discount: '0.000', taxAmount: '0.000',
  }))
  const body: Record<string, unknown> = {
    restaurantOrderId: order.orderId,
    orderType: order.orderType,
    expectedUpdatedAt: order.updatedAt,
    warehouseId: order.warehouseId,
    posOpeningEntryId: order.posOpeningEntryId,
    cartItems,
    subtotal: order.subtotal,
    discount: '0.000',
    tax: '0.000',
    tipAmount: order.tipAmount,
    total: order.total,
    payments: [{ method: 'cash', amount: order.total }],
  }
  if (order.servicePolicyRevision !== null) {
    body.serviceAmount = order.serviceAmount
    body.serviceBase = order.serviceBase
    body.serviceRateBps = order.serviceRateBps
    body.servicePolicyRevision = String(order.servicePolicyRevision)
    if (order.serviceRemovalId) body.serviceRemovalId = order.serviceRemovalId
  }
  return { ...body, ...overrides }
}

export async function settle(s: Scenario, order: TestOrder, overrides: Record<string, unknown> = {}) {
  const response = await s.sale(saleBody(order, overrides))
  expect(response.status).toBe(200)
  return await response.json() as { id: string; invoiceNo: string; total?: string; refundAmount?: number }
}

export async function goodsLine(s: Scenario, saleId: string, name?: string) {
  const rows = await s.rows(
    `select id, item_id, item_name, unit_price, quantity, total
     from sale_items where sale_id=$1 and (line_kind='goods' or line_kind is null)
     order by item_name`,
    [saleId],
  )
  const line = name ? rows.find((row) => row.item_name === name) : rows[0]
  if (!line) throw new Error('No goods sale line for ' + saleId)
  return line
}

export function returnBody(
  s: Scenario,
  invoiceId: string,
  line: Record<string, unknown>,
  quantity: number,
  overrides: Record<string, unknown> = {},
) {
  const amount = minor(toMinor(String(line.unit_price), CURRENCY) * BigInt(quantity))
  return {
    warehouseId: s.f.a1.warehouseId,
    posOpeningEntryId: s.f.openings[0].id,
    isReturn: true,
    returnAgainst: invoiceId,
    refundMethod: 'cash',
    refundAmount: amount,
    subtotal: '-' + amount,
    total: '-' + amount,
    cartItems: [{
      itemId: line.item_id,
      name: line.item_name,
      originalSaleItemId: line.id,
      unitPrice: String(line.unit_price),
      quantity: -quantity,
    }],
    ...overrides,
  }
}

export async function returnOf(
  s: Scenario,
  invoiceId: string,
  line: Record<string, unknown>,
  quantity: number,
  overrides: Record<string, unknown> = {},
  key = crypto.randomUUID(),
) {
  return s.sale(returnBody(s, invoiceId, line, quantity, overrides), key)
}

export async function returnRow(s: Scenario, returnId: string) {
  const [row] = await s.rows(
    `select id, invoice_no, total, subtotal, service_amount, service_base, service_rate_bps,
       service_policy_revision, service_return_posting_basis, service_posting_exception,
       service_posting_evidence_status, return_against, status
     from sales where id=$1`,
    [returnId],
  )
  return row
}

export async function serviceLines(s: Scenario, saleId: string) {
  return s.rows(
    `select id, item_name, item_id, quantity, unit_price, total, line_kind, original_sale_item_id,
       service_eligible_base
     from sale_items where sale_id=$1 and line_kind='service_charge'`,
    [saleId],
  )
}

export async function allLines(s: Scenario, saleId: string) {
  return s.rows(
    `select id, item_name, item_id, quantity, unit_price, total, line_kind, original_sale_item_id
     from sale_items where sale_id=$1 order by line_kind nulls last, item_name`,
    [saleId],
  )
}

export async function glRows(s: Scenario, voucherId: string, voucherType?: string) {
  return s.rows(
    `select account_id, debit, credit, cost_center_id, line_kind, remarks, voucher_type,
       voucher_number
     from gl_entries where tenant_id=$1 and voucher_id=$2
       and ($3::text is null or voucher_type=$3) order by line_kind nulls last, debit desc, credit desc`,
    [s.f.a.tenantId, voucherId, voucherType ?? null],
  )
}

export async function exceptionActivities(s: Scenario, returnId: string) {
  return s.rows(
    `select id, action, entity_type, entity_id, metadata
     from activity_logs
     where tenant_id=$1 and entity_id=$2
       and metadata->>'event'='service_charge_original_posting_missing'`,
    [s.f.a.tenantId, returnId],
  )
}

export async function setAutoPost(s: Scenario, enabled: boolean) {
  await s.rows('update accounting_settings set auto_post_sales=$1 where tenant_id=$2', [enabled, s.f.a.tenantId])
}

export async function ensureCardMode(s: Scenario) {
  const existing = await s.rows(
    `select id from modes_of_payment where tenant_id=$1 and method_key='card' limit 1`,
    [s.f.a.tenantId],
  )
  if (existing.length > 0) return
  const [bank] = await s.rows(
    `select id from chart_of_accounts where tenant_id=$1 and account_type='bank' and is_active=true limit 1`,
    [s.f.a.tenantId],
  )
  await s.rows(
    `insert into modes_of_payment (tenant_id, name, type, method_key, default_account_id, is_enabled)
     values ($1,'Card','bank','card',$2,true)`,
    [s.f.a.tenantId, bank?.id ?? null],
  )
}

export async function ensureLoyaltyTier(s: Scenario) {
  const existing = await s.rows(
    `select id from loyalty_tiers where tenant_id=$1 and tier='bronze' limit 1`,
    [s.f.a.tenantId],
  )
  if (existing.length > 0) return
  await s.rows(
    `insert into loyalty_tiers (tenant_id, tier, name, min_points, earn_rate, redeem_rate, is_active)
     values ($1,'bronze','Bronze',0,'1','1.00',true)`,
    [s.f.a.tenantId],
  )
}

export function splitRequest(orderId: string, body: object) {
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/split', {
    method: 'POST',
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

export interface SplitPart {
  id: string
  partNo: number
  mode: string
  subtotal: string
  discountAmount: string
  taxAmount: string
  tipAmount: string
  serviceAmount?: string
  total: string
  lines: Array<{
    id?: string
    restaurantOrderItemId: string
    quantityNumerator: string
    quantityDenominator: string
    grossAmount: string
  }>
}

export interface ConfirmedSplit {
  updatedAt: string
  split: { allocationDigest: string; parts: SplitPart[] }
}

export async function confirmSplit(
  s: Scenario,
  order: TestOrder,
  body: object,
  postSplit: (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>,
): Promise<ConfirmedSplit> {
  const request = splitRequest(order.orderId, { ...body, action: 'preview', expectedUpdatedAt: order.updatedAt })
  const preview = await postSplit(request, { params: Promise.resolve({ id: order.orderId }) })
  expect(preview.status).toBe(200)
  const plan = await preview.json() as { previewDigest: string }
  const confirmResponse = await postSplit(
    splitRequest(order.orderId, {
      ...body, action: 'confirm', expectedUpdatedAt: order.updatedAt, previewDigest: plan.previewDigest,
    }),
    { params: Promise.resolve({ id: order.orderId }) },
  )
  expect(confirmResponse.status).toBe(200)
  return await confirmResponse.json() as ConfirmedSplit
}

export async function sellPart(
  s: Scenario,
  order: TestOrder,
  part: SplitPart,
  saved: { updatedAt: string; split: { allocationDigest: string } },
  overrides?: { total: string; amountPaid: string; additionalTipAmount: string },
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
  return s.sale({
    cartItems, restaurantOrderId: order.orderId, restaurantBillPartId: part.id,
    expectedUpdatedAt: saved.updatedAt, allocationDigest: saved.split.allocationDigest,
    orderType: order.orderType, warehouseId: s.f.a1.warehouseId, posOpeningEntryId: s.f.openings[0].id,
    paymentMethod: 'cash', subtotal: part.subtotal, total: part.total, amountPaid: part.total,
    tipAmount: part.tipAmount,
    ...overrides,
  })
}

export function removalRequest(orderId: string, body: object) {
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}
