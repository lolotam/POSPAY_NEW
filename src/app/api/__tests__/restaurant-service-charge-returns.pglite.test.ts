/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { fromMinor, toMinor } from '@/lib/money'
import { authWithCompany } from '@/lib/auth'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'
import { POST as removePost } from '../restaurant-orders/[id]/service-charge/remove/route'
import { GET as saleGet } from '../sales/[id]/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>
const CURRENCY = 'KWD'
const OWNER_SESSION = () => {
  const s = splitScenario()
  return {
    id: s.f.cashier, tenantId: s.f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
  }
}

interface OrderItem {
  id: string
  itemId: string
  itemName: string
  unitPrice: string
  quantity: number
}

interface TestOrder {
  orderId: string
  tableId: string
  orderType: 'dine_in'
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

function minor(minorUnits: bigint) {
  return fromMinor(minorUnits, CURRENCY)
}

async function createDish(s: Scenario, name: string, unitPrice: string) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,'0.000',false)`,
    [id, s.f.a.tenantId, name, 'RET-' + id, unitPrice],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function orderVersion(s: Scenario, orderId: string) {
  const [stamp] = await s.rows(
    `select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id=$1`,
    [orderId],
  )
  return (stamp.updated_at as Date).toISOString()
}

async function createOrder(s: Scenario, options: {
  items: Array<{ itemId: string; itemName: string; unitPrice: string; quantity?: number }>
  rateBps?: number
  revision?: number
  snapshot?: boolean
  tipAmount?: string
}): Promise<TestOrder> {
  const snapshot = options.snapshot ?? true
  const rateBps = options.rateBps ?? 1000
  const revision = options.revision ?? 1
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
     values ($1,$2,$3,$4,$5,'open','dine_in',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      orderId, tenantId, branchId, tableId, orderId, minor(subtotalMinor),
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
    orderId, tableId, orderType: 'dine_in', updatedAt,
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

function saleBody(order: TestOrder, overrides: Record<string, unknown> = {}) {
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
    warehouseId: splitScenario().f.a1.warehouseId,
    posOpeningEntryId: splitScenario().f.openings[0].id,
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

async function settle(s: Scenario, order: TestOrder, overrides: Record<string, unknown> = {}) {
  const response = await s.sale(saleBody(order, overrides))
  expect(response.status).toBe(200)
  return await response.json() as { id: string; invoiceNo: string; total?: string; refundAmount?: number }
}

async function goodsLine(s: Scenario, saleId: string, name?: string) {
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

function returnBody(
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

async function returnOf(
  s: Scenario,
  invoiceId: string,
  line: Record<string, unknown>,
  quantity: number,
  overrides: Record<string, unknown> = {},
  key = crypto.randomUUID(),
) {
  return s.sale(returnBody(s, invoiceId, line, quantity, overrides), key)
}

async function returnRow(s: Scenario, returnId: string) {
  const [row] = await s.rows(
    `select id, invoice_no, total, subtotal, service_amount, service_base, service_rate_bps,
       service_policy_revision, service_return_posting_basis, service_posting_exception,
       service_posting_evidence_status, return_against, restaurant_bill_part_id, status
     from sales where id=$1`,
    [returnId],
  )
  return row
}

async function serviceLines(s: Scenario, saleId: string) {
  return s.rows(
    `select id, item_name, item_id, quantity, unit_price, total, line_kind, original_sale_item_id,
       service_eligible_base
     from sale_items where sale_id=$1 and line_kind='service_charge'`,
    [saleId],
  )
}

async function allLines(s: Scenario, saleId: string) {
  return s.rows(
    `select id, item_name, item_id, quantity, unit_price, total, line_kind, original_sale_item_id
     from sale_items where sale_id=$1 order by line_kind nulls last, item_name`,
    [saleId],
  )
}

async function glRows(s: Scenario, voucherId: string, voucherType?: string) {
  return s.rows(
    `select account_id, debit, credit, cost_center_id, line_kind, remarks, voucher_type,
       voucher_number
     from gl_entries where tenant_id=$1 and voucher_id=$2
       and ($3::text is null or voucher_type=$3) order by line_kind nulls last, debit desc, credit desc`,
    [s.f.a.tenantId, voucherId, voucherType ?? null],
  )
}

async function exceptionActivities(s: Scenario, returnId: string) {
  return s.rows(
    `select id, action, entity_type, entity_id, metadata
     from activity_logs
     where tenant_id=$1 and entity_id=$2
       and metadata->>'event'='service_charge_original_posting_missing'`,
    [s.f.a.tenantId, returnId],
  )
}

async function setAutoPost(s: Scenario, enabled: boolean) {
  await s.rows('update accounting_settings set auto_post_sales=$1 where tenant_id=$2', [enabled, s.f.a.tenantId])
}

async function ensureCardMode(s: Scenario) {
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

async function ensureLoyaltyTier(s: Scenario) {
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

function splitRequest(orderId: string, body: object) {
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/split', {
    method: 'POST',
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

async function confirmSplit(
  s: Scenario,
  order: TestOrder,
  body: object,
): Promise<{ updatedAt: string; split: { allocationDigest: string; parts: Array<{
  id: string; partNo: number; mode: string; subtotal: string; discountAmount: string; taxAmount: string;
  tipAmount: string; serviceAmount?: string; total: string;
  lines: Array<{ id?: string; restaurantOrderItemId: string; quantityNumerator: string; quantityDenominator: string; grossAmount: string }>
}> } }> {
  const request = splitRequest(order.orderId, { ...body, action: 'preview', expectedUpdatedAt: order.updatedAt })
  const preview = await splitPost(request, { params: Promise.resolve({ id: order.orderId }) })
  expect(preview.status).toBe(200)
  const plan = await preview.json() as { previewDigest: string }
  const confirmResponse = await splitPost(
    splitRequest(order.orderId, {
      ...body, action: 'confirm', expectedUpdatedAt: order.updatedAt, previewDigest: plan.previewDigest,
    }),
    { params: Promise.resolve({ id: order.orderId }) },
  )
  expect(confirmResponse.status).toBe(200)
  return await confirmResponse.json()
}

async function sellPart(
  s: Scenario,
  order: TestOrder,
  part: { id: string; subtotal: string; total: string; tipAmount: string;
    lines: Array<{ id?: string; restaurantOrderItemId: string; quantityNumerator: string; quantityDenominator: string; grossAmount: string }> },
  saved: { updatedAt: string; split: { allocationDigest: string } },
  overrides: Record<string, unknown> = {},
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
    expectedUpdatedAt: saved.updatedAt, allocationDigest: saved.split.allocationDigest,
    orderType: order.orderType, warehouseId: s.f.a1.warehouseId, posOpeningEntryId: s.f.openings[0].id,
    paymentMethod: 'cash', subtotal: part.subtotal, total: part.total, amountPaid: part.total,
    tipAmount: part.tipAmount, ...overrides,
  })
  return response
}

async function removalRequest(orderId: string, body: object) {
  const request = new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
  return removePost(request, { params: Promise.resolve({ id: orderId }) })
}

async function withBranchManagerReturnActor<T>(
  s: Scenario,
  run: (actor: { id: string; shiftId: string }) => Promise<T>,
): Promise<T> {
  const tag = crypto.randomUUID()
  const [managerUser] = await s.rows(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
     values ($1, 'Branch Return Manager', $2, 'fixture', 'manager', 'scoped', true)
     returning id, role, custom_role_id, access_mode, is_active`,
    [s.f.a.tenantId, `return-manager-${tag}@kitchen-a.test`],
  )
  expect(managerUser).toMatchObject({
    role: 'manager', custom_role_id: null, access_mode: 'scoped', is_active: true,
  })
  const managerId = String(managerUser.id)
  expect(managerId).not.toBe(s.f.cashier)
  expect(
    await s.rows(
      `select id from role_permission_overrides where tenant_id=$1 and role='manager'`,
      [s.f.a.tenantId],
    ),
  ).toEqual([])
  await s.rows(
    `insert into user_scopes (tenant_id, user_id, branch_id) values ($1, $2, $3)`,
    [s.f.a.tenantId, managerId, s.f.a1.branchId],
  )
  const managerShift = await s.f.a1.open(managerId, 'A1-M-' + tag.slice(0, 8))
  expect(managerShift.id).not.toBe(s.f.openings[0].id)
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: managerId, tenantId: s.f.a.tenantId, tenantSlug: 'kitchen-a',
      role: 'manager', mode: 'scoped', isOwner: false, businessType: 'restaurant',
    },
  })
  try {
    return await run({ id: managerId, shiftId: managerShift.id })
  } finally {
    ;(authWithCompany as jest.Mock).mockResolvedValue({ user: OWNER_SESSION() })
  }
}

describe('service charge returns (US4)', () => {
  it('AC-030 returns 4.000 then 6.000 and reconciles the stored 1.000 service', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Return 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const originalService = (await serviceLines(s, invoice.id))[0]
    const first = await returnOf(s, invoice.id, line, 4)
    expect(first.status).toBe(200)
    const firstSale = await (await first.json()) as { id: string; refundAmount: number; total: string }
    expect(firstSale).toMatchObject({ refundAmount: 4.4, total: '4.400' })
    const firstRow = await returnRow(s, firstSale.id)
    expect(firstRow).toMatchObject({
      total: '4.400', service_amount: '0.400', service_base: '4.000', return_against: invoice.id,
      service_return_posting_basis: 'original_posting',
    })
    expect(firstRow.service_posting_exception).toBeNull()
    const firstServiceLine = (await serviceLines(s, firstSale.id))[0]
    expect(firstServiceLine).toMatchObject({
      line_kind: 'service_charge', item_id: null, item_name: 'Service charge',
      quantity: '-1.000', unit_price: '0.400', total: '-0.400',
      original_sale_item_id: originalService.id,
    })
    const second = await returnOf(s, invoice.id, line, 6)
    expect(second.status).toBe(200)
    const secondSale = await (await second.json()) as { id: string; refundAmount: number; total: string }
    expect(secondSale).toMatchObject({ refundAmount: 6.6, total: '6.600' })
    expect(await returnRow(s, secondSale.id)).toMatchObject({
      total: '6.600', service_amount: '0.600', service_base: '10.000',
    })
    const refunds = await s.rows(
      `select sum(amount)::text as amount from refunds where original_sale_id=$1`, [invoice.id],
    )
    expect(refunds).toEqual([{ amount: '11.000' }])
    expect(await exceptionActivities(s, firstSale.id)).toEqual([])
  })

  it('ignores a later rate change and keeps the original stored rate on the return', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Rate 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    await s.rows(
      `update tenants set service_charge_enabled=true, service_charge_rate_bps=1500, service_charge_revision=2 where id=$1`,
      [s.f.a.tenantId],
    )
    try {
      const line = await goodsLine(s, invoice.id)
      const response = await returnOf(s, invoice.id, line, 4)
      expect(response.status).toBe(200)
      const returned = await response.json() as { id: string }
      expect(await returnRow(s, returned.id)).toMatchObject({
        total: '4.400', service_amount: '0.400', service_rate_bps: 1000, service_policy_revision: 1,
      })
    } finally {
      await s.rows(
        `update tenants set service_charge_enabled=false, service_charge_rate_bps=null, service_charge_revision=0 where id=$1`,
        [s.f.a.tenantId],
      )
    }
  })

  it('releases the full stored service on a full return', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Full 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; refundAmount: number; total: string }
    expect(returned).toMatchObject({ refundAmount: 11, total: '11.000' })
    expect(await returnRow(s, returned.id)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_base: '10.000',
    })
    expect((await serviceLines(s, returned.id))[0]).toMatchObject({ total: '-1.000', quantity: '-1.000' })
  })

  it('accepts the exact submitted service reversal', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Exact 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4, { serviceAmount: '0.400' })
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    expect((await returnRow(s, returned.id)).service_amount).toBe('0.400')
  })

  it('refuses a submitted service reversal above the remaining entitlement with 409', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Excess 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4, { serviceAmount: '0.500' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_REFUND_EXCEEDED' })
    const returns = await s.rows('select id from sales where return_against=$1', [invoice.id])
    expect(returns).toEqual([])
  })

  it('refuses a submitted service reversal below the computed reversal with 409', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Mismatch 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4, { serviceAmount: '0.300' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
  })

  it('refuses a positive service reversal on a service-less original with 400', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'No service', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }], rateBps: 0 })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1, { serviceAmount: '0.100' })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
  })

  it('refuses a positive service amount on a generic non-restaurant sale', async () => {
    const s = splitScenario()
    const response = await s.sale({
      warehouseId: s.f.a1.warehouseId, posOpeningEntryId: s.f.openings[0].id,
      cartItems: [{ itemId: s.f.a1.line.itemId, name: 'Hummus', quantity: 1, unitPrice: '1.250', total: '1.250' }],
      subtotal: '1.250', discount: '0.000', tax: '0.000', taxRate: 0,
      total: '2.250', amountPaid: '2.250', paymentMethod: 'cash',
      serviceAmount: '1.000', payments: [{ method: 'cash', amount: '2.250' }],
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
  })

  it('restores 55 points per half of a charged split part', async () => {
    const s = splitScenario()
    await ensureLoyaltyTier(s)
    const customerId = s.f.member.id
    const dish = await createDish(s, 'Split loyalty', '5.000')
    const order = await createOrder(s, { items: [{ ...dish, quantity: 3 }] })
    await s.rows('update restaurant_orders set customer_id=$1 where id=$2', [customerId, order.orderId])
    const saved = await confirmSplit(s, order, {
      mode: 'item', parts: ['2', '1'].map((quantity, i) => ({
        partNo: i + 1, lines: [{ restaurantOrderItemId: order.items[0].id, quantity }],
      })),
    })
    const part = saved.split.parts[0]
    expect(part).toMatchObject({ total: '11.000', serviceAmount: '1.000' })
    const sold = await sellPart(s, order, part, saved, {
      customerId, loyaltyPointsRedeemed: 110, total: '9.900', amountPaid: '9.900',
    })
    expect(sold.status).toBe(200)
    const { id } = await sold.json()
    const line = await goodsLine(s, id)
    for (let half = 0; half < 2; half++) {
      const response = await returnOf(s, id, line, 1, { customerId, refundAmount: '4.950' })
      expect(response.status).toBe(200)
      const returned = await response.json()
      expect(await returnRow(s, returned.id)).toMatchObject({ total: '4.950', service_amount: '0.500' })
      expect(await s.rows("select points from loyalty_transactions where sale_id=$1 and type='restore'", [returned.id]))
        .toEqual([{ points: 55 }])
    }
    expect(await s.rows('select loyalty_points from customers where id=$1', [customerId]))
      .toEqual([{ loyalty_points: 1000 }])
  })

  it('rejects missing or inconsistent service evidence before refunding', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Evidence', '5.000')
    const order = await createOrder(s, { items: [{ ...dish, quantity: 2 }] })
    const { id } = await settle(s, order)
    const line = await goodsLine(s, id)
    await s.rows('update sales set service_amount=0.900 where id=$1', [id])
    for (const missing of [false, true]) {
      if (missing) await s.rows("delete from sale_items where sale_id=$1 and line_kind='service_charge'", [id])
      const response = await returnOf(s, id, line, 1)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    }
    expect(await s.rows('select id from sales where return_against=$1', [id])).toEqual([])
  })

  it('returns a split part with exactly the part stored service and links the service line', async () => {
    const s = splitScenario()
    const first = await createDish(s, 'Split A 3', '3.000')
    const second = await createDish(s, 'Split B 1', '1.000')
    const order = await createOrder(s, { items: [
      { itemId: first.itemId, itemName: first.itemName, unitPrice: '3.000' },
      { itemId: second.itemId, itemName: second.itemName, unitPrice: '1.000' },
    ] })
    const saved = await confirmSplit(s, order, {
      mode: 'item', parts: [
        { partNo: 1, lines: [{ restaurantOrderItemId: order.items[0].id, quantity: '1' }] },
        { partNo: 2, lines: [{ restaurantOrderItemId: order.items[1].id, quantity: '1' }] },
      ],
    })
    const part = saved.split.parts[0]
    expect(part).toMatchObject({ subtotal: '3.000', serviceAmount: '0.300', total: '3.300' })
    const response = await sellPart(s, order, part, saved)
    expect(response.status).toBe(200)
    const invoice = await response.json() as { id: string }
    const line = await goodsLine(s, invoice.id)
    const originalService = (await serviceLines(s, invoice.id))[0]
    // The server enforces the refund split: the requested cash refund must equal
    // the computed money part of the return (merchandise plus stored service).
    const returnedResponse = await returnOf(s, invoice.id, line, 1, { refundAmount: '3.300' })
    expect(returnedResponse.status).toBe(200)
    const returned = await returnedResponse.json() as { id: string; total: string; refundAmount: number }
    expect(returned).toMatchObject({ total: '3.300', refundAmount: 3.3 })
    expect(await returnRow(s, returned.id)).toMatchObject({
      total: '3.300', service_amount: '0.300', service_base: '3.000',
      restaurant_bill_part_id: part.id, return_against: invoice.id,
    })
    expect((await serviceLines(s, returned.id))[0]).toMatchObject({
      total: '-0.300', original_sale_item_id: originalService.id, line_kind: 'service_charge',
    })
  })

  it('excludes the split tip from the service-bearing full return (AC-032)', async () => {
    const s = splitScenario()
    const first = await createDish(s, 'Tip A 3', '3.000')
    const second = await createDish(s, 'Tip B 1', '1.000')
    const order = await createOrder(s, {
      items: [
        { itemId: first.itemId, itemName: first.itemName, unitPrice: '3.000' },
        { itemId: second.itemId, itemName: second.itemName, unitPrice: '1.000' },
      ],
    })
    const saved = await confirmSplit(s, order, {
      mode: 'item', parts: [
        { partNo: 1, lines: [{ restaurantOrderItemId: order.items[0].id, quantity: '1' }] },
        { partNo: 2, lines: [{ restaurantOrderItemId: order.items[1].id, quantity: '1' }] },
      ],
    })
    const part = saved.split.parts[0]
    expect(part).toMatchObject({ subtotal: '3.000', serviceAmount: '0.300', tipAmount: '0.000', total: '3.300' })
    // AC-032: the 0.200 tip is added when the part is settled. The tip is
    // never part of the refundable value.
    const sold = await sellPart(s, order, part, saved, {
      total: '3.500', amountPaid: '3.500', additionalTipAmount: '0.200',
    })
    expect(sold.status).toBe(200)
    const invoice = await sold.json() as { id: string }
    const line = await goodsLine(s, invoice.id)
    // The requested cash refund must equal the computed money part of the
    // return (merchandise plus stored service; the added tip is excluded).
    const response = await returnOf(s, invoice.id, line, 1, { refundAmount: '3.300' })
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string; refundAmount: number }
    expect(returned).toMatchObject({ total: '3.300', refundAmount: 3.3 })
    expect(Number((await returnRow(s, returned.id)).service_amount)).toBe(0.3)
  })

  it('refunds only 4.400 for a 4.000 split invoice with 0.400 service and 0.200 tip while leaving the sibling invoice unchanged (AC-032/U03)', async () => {
    const s = splitScenario()
    const itemA = await createDish(s, 'Split Tip A 4', '4.000')
    const itemB = await createDish(s, 'Split Sibling B 3', '3.000')
    const order = await createOrder(s, {
      items: [
        { itemId: itemA.itemId, itemName: itemA.itemName, unitPrice: '4.000' },
        { itemId: itemB.itemId, itemName: itemB.itemName, unitPrice: '3.000' },
      ],
    })
    const saved = await confirmSplit(s, order, {
      mode: 'item', parts: [
        { partNo: 1, lines: [{ restaurantOrderItemId: order.items[0].id, quantity: '1' }] },
        { partNo: 2, lines: [{ restaurantOrderItemId: order.items[1].id, quantity: '1' }] },
      ],
    })
    const [partA, partB] = saved.split.parts
    expect(partA).toMatchObject({ subtotal: '4.000', serviceAmount: '0.400', tipAmount: '0.000', total: '4.400' })
    expect(partB).toMatchObject({ subtotal: '3.000', serviceAmount: '0.300', tipAmount: '0.000', total: '3.300' })

    const soldA = await sellPart(s, order, partA, saved, {
      total: '4.600', amountPaid: '4.600', additionalTipAmount: '0.200',
    })
    expect(soldA.status).toBe(200)
    const invoiceA = await soldA.json() as { id: string; updatedAt: string }
    saved.updatedAt = invoiceA.updatedAt

    const soldB = await sellPart(s, order, partB, saved)
    expect(soldB.status).toBe(200)
    const invoiceB = await soldB.json() as { id: string }

    async function invoiceSnapshot(saleId: string) {
      const [sale] = await s.rows(
        `select id, invoice_no, restaurant_order_id, restaurant_bill_part_id, status,
           subtotal, total, paid_amount, tip_amount, service_amount, service_base,
           service_rate_bps, service_policy_revision, restaurant_added_tip, restaurant_allocated_tip
         from sales where tenant_id=$1 and id=$2`,
        [s.f.a.tenantId, saleId],
      )
      const items = await allLines(s, saleId)
      const payments = await s.rows(
        `select sale_id, method, amount::text as amount, voided_at
         from payments where tenant_id=$1 and sale_id=$2 order by id`,
        [s.f.a.tenantId, saleId],
      )
      const refunds = await s.rows(
        `select sale_id, original_sale_id, method, amount::text as amount
         from refunds where tenant_id=$1 and original_sale_id=$2 order by id`,
        [s.f.a.tenantId, saleId],
      )
      const returns = await s.rows(
        'select id from sales where tenant_id=$1 and return_against=$2 order by id',
        [s.f.a.tenantId, saleId],
      )
      const gl = await glRows(s, saleId)
      const detailRes = await saleGet(
        new NextRequest('http://localhost/api/sales/' + saleId),
        { params: Promise.resolve({ id: saleId }) },
      )
      expect(detailRes.status).toBe(200)
      const detail = await detailRes.json() as {
        id: string
        subtotal: string
        total: string
        serviceAmount: string
        totalPaid: string
        balanceDue: string
        refundableMoneyTotal: string
        returns: unknown[]
        items: Array<{ id: string; lineKind?: string | null; total: string }>
      }
      return {
        sale, items, payments, refunds, returns, gl,
        detail: {
          id: detail.id,
          subtotal: detail.subtotal,
          total: detail.total,
          serviceAmount: detail.serviceAmount,
          totalPaid: detail.totalPaid,
          balanceDue: detail.balanceDue,
          refundableMoneyTotal: detail.refundableMoneyTotal,
          returns: detail.returns,
          items: detail.items.map((item) => ({
            id: item.id, lineKind: item.lineKind ?? null, total: item.total,
          })),
        },
      }
    }

    const beforeA = await invoiceSnapshot(invoiceA.id)
    const beforeB = await invoiceSnapshot(invoiceB.id)
    expect(beforeA.sale).toMatchObject({
      subtotal: '4.000', service_base: '4.000', service_amount: '0.400',
      tip_amount: '0.200', restaurant_added_tip: '0.200', restaurant_allocated_tip: '0.000',
      total: '4.600', paid_amount: '4.600',
    })
    expect(beforeB.sale).toMatchObject({
      subtotal: '3.000', service_base: '3.000', service_amount: '0.300',
      total: '3.300', paid_amount: '3.300',
    })
    expect(toMinor(beforeB.detail.refundableMoneyTotal, CURRENCY)).toBe(BigInt(3300))
    expect(beforeB.refunds).toEqual([])
    expect(beforeB.returns).toEqual([])

    const originalServiceA = (await serviceLines(s, invoiceA.id))[0]
    const lineA = await goodsLine(s, invoiceA.id)
    const returnRes = await returnOf(s, invoiceA.id, lineA, 1, { refundAmount: '4.400' })
    expect(returnRes.status).toBe(200)
    const returned = await returnRes.json() as { id: string; total: string; refundAmount: number }
    expect(returned).toMatchObject({ total: '4.400', refundAmount: 4.4 })

    expect(await returnRow(s, returned.id)).toMatchObject({
      subtotal: '4.000', service_base: '4.000', service_amount: '0.400',
      total: '4.400', return_against: invoiceA.id,
    })
    const [returnTips] = await s.rows(
      `select coalesce(tip_amount, 0)::text as tip_amount,
         coalesce(restaurant_added_tip, 0)::text as restaurant_added_tip
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    expect(toMinor(String(returnTips.tip_amount), CURRENCY)).toBe(BigInt(0))
    expect(toMinor(String(returnTips.restaurant_added_tip), CURRENCY)).toBe(BigInt(0))
    expect(await serviceLines(s, returned.id)).toEqual([
      expect.objectContaining({
        line_kind: 'service_charge', total: '-0.400', original_sale_item_id: originalServiceA.id,
      }),
    ])

    const returnPayments = await s.rows(
      `select sale_id, method, amount::text as amount, voided_at
       from payments where tenant_id=$1 and sale_id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    expect(returnPayments).toEqual([
      { sale_id: returned.id, method: 'cash', amount: '-4.400', voided_at: null },
    ])
    const retainedCashMinor = [...beforeA.payments, ...returnPayments].reduce(
      (total, row) => total + toMinor(String(row.amount), CURRENCY),
      BigInt(0),
    )
    expect(retainedCashMinor).toBe(BigInt(200))

    const refundGl = await glRows(s, returned.id, 'refund')
    expect(refundGl.filter((row) => row.line_kind === 'service_charge')).toEqual([
      expect.objectContaining({ debit: '0.400', credit: '0.000' }),
    ])
    expect(refundGl.filter((row) => row.line_kind === 'goods')).toEqual([
      expect.objectContaining({ debit: '4.000', credit: '0.000' }),
    ])
    expect(refundGl.filter((row) => row.account_id === s.f.accounts.accounts.cash)).toEqual([
      expect.objectContaining({ debit: '0.000', credit: '4.400' }),
    ])

    const afterA = await invoiceSnapshot(invoiceA.id)
    expect(afterA.sale).toEqual(beforeA.sale)
    expect(afterA.items).toEqual(beforeA.items)
    expect(afterA.payments).toEqual(beforeA.payments)
    expect(afterA.gl).toEqual(beforeA.gl)
    expect(afterA.refunds).toEqual([
      { sale_id: returned.id, original_sale_id: invoiceA.id, method: 'cash', amount: '4.400' },
    ])
    expect(afterA.returns).toEqual([{ id: returned.id }])

    const afterB = await invoiceSnapshot(invoiceB.id)
    expect(afterB).toEqual(beforeB)
  })

  it('excludes the service line from merchandise selection and return items (AC-032/AC-038)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Selectable 4', '4.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '4.000' }] })
    const invoice = await settle(s, order)
    const detail = await (await saleGet(
      new NextRequest('http://localhost/api/sales/' + invoice.id),
      { params: Promise.resolve({ id: invoice.id }) },
    )).json() as { items: Array<{ itemName: string; lineKind?: string | null }>; serviceAmount: string }
    expect(detail.items.map((item) => item.itemName)).toEqual(['Selectable 4'])
    expect(detail.items.every((item) => item.lineKind !== 'service_charge')).toBe(true)
    expect(detail.serviceAmount).toBe('0.400')
    const all = await allLines(s, invoice.id)
    expect(all).toHaveLength(2)
    expect(all.find((line) => line.line_kind === 'service_charge')).toMatchObject({ item_name: 'Service charge' })
  })

  it('caps mixed tender refunds at the tender amount and splits a valid return (AC-033)', async () => {
    const s = splitScenario()
    await ensureCardMode(s)
    const dish = await createDish(s, 'Mixed 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order, {
      payments: [{ method: 'cash', amount: '3.000' }, { method: 'card', amount: '8.000' }],
    })
    const line = await goodsLine(s, invoice.id)
    const overCap = await returnOf(s, invoice.id, line, 4, {
      refundTenders: [{ method: 'cash', amount: '4.400' }],
    })
    expect(overCap.status).toBe(400)
    expect(await overCap.json()).toMatchObject({ code: 'REFUND_SPLIT_OVER_CAP' })
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
    const accepted = await returnOf(s, invoice.id, line, 4, {
      refundTenders: [{ method: 'cash', amount: '3.000' }, { method: 'card', amount: '1.400' }],
    })
    expect(accepted.status).toBe(200)
    const returned = await accepted.json() as { id: string; refundAmount: number }
    expect(returned.refundAmount).toBe(4.4)
    const refunds = await s.rows(
      'select method, amount from refunds where original_sale_id=$1 order by amount',
      [invoice.id],
    )
    expect(refunds).toEqual([
      { method: 'card', amount: '1.400' },
      { method: 'cash', amount: '3.000' },
    ])
    expect((await returnRow(s, returned.id)).service_amount).toBe('0.400')
  })

  it('restores loyalty redemption on a full return while reversing the stored service (AC-034)', async () => {
    const s = splitScenario()
    await ensureLoyaltyTier(s)
    const dish = await createDish(s, 'Loyal 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    await s.rows('update restaurant_orders set customer_id=$1 where id=$2', [s.f.member.id, order.orderId])
    const invoice = await settle(s, order, {
      customerId: s.f.member.id,
      loyaltyPointsRedeemed: 200,
      total: '9.000',
      payments: [{ method: 'cash', amount: '9.000' }],
    })
    const line = await goodsLine(s, invoice.id)
    const [memberBefore] = await s.rows('select loyalty_points from customers where id=$1', [s.f.member.id])
    const loyaltyBefore = await s.rows(
      'select id, sale_id, type, points, balance_after from loyalty_transactions where tenant_id=$1 and customer_id=$2 order by id',
      [s.f.a.tenantId, s.f.member.id],
    )
    const glBefore = await s.rows(
      'select id, voucher_type, voucher_id, account_id, debit, credit from gl_entries where tenant_id=$1 order by id',
      [s.f.a.tenantId],
    )
    const overCap = await returnOf(s, invoice.id, line, 1, {
      customerId: s.f.member.id,
      refundTenders: [{ method: 'cash', amount: '9.001' }],
    })
    expect(overCap.status).toBe(400)
    expect(await overCap.json()).toMatchObject({ code: 'REFUND_SPLIT_OVER_CAP' })
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
    expect(await s.rows('select id from refunds where original_sale_id=$1', [invoice.id])).toEqual([])
    expect(await s.rows('select loyalty_points from customers where id=$1', [s.f.member.id])).toEqual([memberBefore])
    expect(await s.rows(
      'select id, sale_id, type, points, balance_after from loyalty_transactions where tenant_id=$1 and customer_id=$2 order by id',
      [s.f.a.tenantId, s.f.member.id],
    )).toEqual(loyaltyBefore)
    expect(await s.rows(
      'select id, voucher_type, voucher_id, account_id, debit, credit from gl_entries where tenant_id=$1 order by id',
      [s.f.a.tenantId],
    )).toEqual(glBefore)
    const response = await returnOf(s, invoice.id, line, 1, { customerId: s.f.member.id })
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; refundAmount: number; total: string }
    expect(returned.refundAmount).toBe(9)
    expect(returned.total).toBe('9.000')
    expect(await returnRow(s, returned.id)).toMatchObject({
      subtotal: '10.000', service_amount: '1.000', total: '9.000',
    })
    expect(await s.rows("select points from loyalty_transactions where sale_id=$1 and type='restore'", [returned.id]))
      .toEqual([{ points: 200 }])
    const [customer] = await s.rows('select loyalty_points from customers where id=$1', [s.f.member.id])
    expect(Number(customer.loyalty_points)).toBe(1000)
  })

  it('refuses a cashier without processReturns with 403 before writing', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Perm 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: s.f.cashier, tenantId: s.f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    try {
      const response = await returnOf(s, invoice.id, line, 1)
      expect(response.status).toBe(403)
      expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue({ user: OWNER_SESSION() })
    }
  })

  it('keeps a removed service at zero on settlement and on return (AC-036)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Removed 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const removal = await removalRequest(order.orderId, { expectedUpdatedAt: order.updatedAt, reason: 'Guest complaint' })
    expect(removal.status).toBe(200)
    const removed = await removal.json() as {
      updatedAt: string; total: string;
      serviceCharge: { amount: string; base: string; removalId: string; removed: boolean }
    }
    expect(removed).toMatchObject({
      total: '10.000', serviceCharge: { amount: '0.000', base: '10.000', removed: true },
    })
    const soldOrder: TestOrder = {
      ...order, updatedAt: removed.updatedAt, total: removed.total,
      serviceAmount: '0.000', serviceBase: removed.serviceCharge.base,
      serviceRemovalId: removed.serviceCharge.removalId,
    }
    const invoice = await settle(s, soldOrder)
    expect(await serviceLines(s, invoice.id)).toEqual([])
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string; refundAmount: number }
    expect(returned).toMatchObject({ total: '10.000', refundAmount: 10 })
    expect(Number((await returnRow(s, returned.id)).service_amount ?? 0)).toBe(0)
    expect(await serviceLines(s, returned.id)).toEqual([])
    const activities = await s.rows(
      `select id from activity_logs where tenant_id=$1 and entity_id=$2
         and metadata->>'event'='service_charge_removed'`,
      [s.f.a.tenantId, order.orderId],
    )
    expect(activities).toHaveLength(1)
  })

  it('still refunds the commercial service when posting is disabled and flags the return', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    try {
      const dish = await createDish(s, 'Disabled 10', '1.000')
      const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
      const invoice = await settle(s, order)
      expect(await glRows(s, invoice.id, 'sale')).toEqual([])
      const line = await goodsLine(s, invoice.id)
      const response = await returnOf(s, invoice.id, line, 4)
      expect(response.status).toBe(200)
      const returned = await response.json() as { id: string; total: string; refundAmount: number }
      expect(returned).toMatchObject({ total: '4.400', refundAmount: 4.4 })
      expect(await returnRow(s, returned.id)).toMatchObject({
        service_amount: '0.400', service_return_posting_basis: 'posting_disabled',
        service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        service_posting_evidence_status: 'missing',
      })
      expect(await glRows(s, returned.id, 'refund')).toEqual([])
      const activities = await exceptionActivities(s, returned.id)
      expect(activities).toHaveLength(1)
      expect(activities[0].metadata).toMatchObject({
        marker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        evidenceStatus: 'missing', postingBasis: 'posting_disabled', autoPostSales: false,
        originalServiceAmount: '1.000', refundedServiceAmount: '0.400',
      })
    } finally {
      await setAutoPost(s, true)
    }
  })

  it('posts the refund on the current income mapping when the original posting is missing', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    try {
      const dish = await createDish(s, 'Fallback 10', '1.000')
      const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
      const invoice = await settle(s, order)
      await setAutoPost(s, true)
      const line = await goodsLine(s, invoice.id)
      const response = await returnOf(s, invoice.id, line, 4)
      expect(response.status).toBe(200)
      const returned = await response.json() as { id: string }
      expect(await returnRow(s, returned.id)).toMatchObject({
        service_return_posting_basis: 'current_income_mapping',
        service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        service_posting_evidence_status: 'missing',
      })
      expect(await glRows(s, invoice.id, 'sale')).toEqual([])
      const refund = await glRows(s, returned.id, 'refund')
      expect(refund).toContainEqual(expect.objectContaining({
        account_id: s.f.accounts.accounts.income, debit: '0.400', credit: '0.000', line_kind: 'service_charge',
      }))
      expect(refund).toContainEqual(expect.objectContaining({
        account_id: s.f.accounts.accounts.income, debit: '4.000', credit: '0.000', line_kind: 'goods',
      }))
      expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    } finally {
      await setAutoPost(s, true)
    }
  })

  it('flags an unusable original posting and still posts the refund', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Unusable 10', '1.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    await s.rows(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id,
         voucher_number, line_kind, remarks)
       values ($1,'2026-12-18',$2,'0.000','1.000','sale',$3,'DUP-SERVICE','service_charge','Duplicate service') `,
      [s.f.a.tenantId, s.f.accounts.accounts.income, invoice.id],
    )
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('4.400')
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'unusable',
      service_return_posting_basis: 'current_income_mapping',
    })
    const activities = await exceptionActivities(s, returned.id)
    expect(activities).toHaveLength(1)
    expect(activities[0].metadata).toMatchObject({ evidenceStatus: 'unusable' })
  })

  it('replays an idempotent retry without a second return, service line or refund', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Replay 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const key = crypto.randomUUID()
    const first = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(first.status).toBe(200)
    const firstBody = await first.json() as { id: string }
    const retry = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(retry.status).toBe(200)
    expect((await retry.json()).id).toBe(firstBody.id)
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toHaveLength(1)
    expect(await serviceLines(s, firstBody.id)).toHaveLength(1)
    expect(await s.rows('select id from refunds where original_sale_id=$1', [invoice.id])).toHaveLength(1)
  })

  it('returns a service-less sale with no service reversal line or exception', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Plain 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }], rateBps: 0 })
    const invoice = await settle(s, order)
    expect(await serviceLines(s, invoice.id)).toEqual([])
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string; refundAmount: number }
    expect(returned).toMatchObject({ total: '10.000', refundAmount: 10 })
    expect(await serviceLines(s, returned.id)).toEqual([])
    expect(Number((await returnRow(s, returned.id)).service_amount ?? 0)).toBe(0)
    expect((await returnRow(s, returned.id)).service_posting_exception).toBeNull()
  })

  it('labels the returned merchandise line as goods and keeps its original line link', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Linked 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await allLines(s, returned.id)
    expect(lines.find((row) => row.line_kind === 'goods')).toMatchObject({
      item_id: line.item_id,
      original_sale_item_id: line.id,
      quantity: '-4.000',
      line_kind: 'goods',
    })
    expect(lines.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      original_sale_item_id: (await serviceLines(s, invoice.id))[0].id,
    })
  })

  it('does not add a service reversal when the original sale had no service', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'NoService2', '6.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '6.000' }], snapshot: false })
    const invoice = await settle(s, order, { serviceAmount: undefined, serviceBase: undefined, serviceRateBps: undefined, servicePolicyRevision: undefined })
    expect(await serviceLines(s, invoice.id)).toEqual([])
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('6.000')
    expect(await serviceLines(s, returned.id)).toEqual([])
  })

  it('allows a branch-scoped manager to refund only 4.400 for a 4.000 split invoice with 0.400 service and 0.200 tip while leaving the sibling invoice unchanged (AC-032/U03)', async () => {
    const s = splitScenario()
    const itemA = await createDish(s, 'Mgr Split Tip A 4', '4.000')
    const itemB = await createDish(s, 'Mgr Split Sibling B 3', '3.000')
    const order = await createOrder(s, {
      items: [
        { itemId: itemA.itemId, itemName: itemA.itemName, unitPrice: '4.000' },
        { itemId: itemB.itemId, itemName: itemB.itemName, unitPrice: '3.000' },
      ],
    })
    const saved = await confirmSplit(s, order, {
      mode: 'item', parts: [
        { partNo: 1, lines: [{ restaurantOrderItemId: order.items[0].id, quantity: '1' }] },
        { partNo: 2, lines: [{ restaurantOrderItemId: order.items[1].id, quantity: '1' }] },
      ],
    })
    const [partA, partB] = saved.split.parts
    expect(partA).toMatchObject({ subtotal: '4.000', serviceAmount: '0.400', tipAmount: '0.000', total: '4.400' })
    expect(partB).toMatchObject({ subtotal: '3.000', serviceAmount: '0.300', tipAmount: '0.000', total: '3.300' })

    const soldA = await sellPart(s, order, partA, saved, {
      total: '4.600', amountPaid: '4.600', additionalTipAmount: '0.200',
    })
    expect(soldA.status).toBe(200)
    const invoiceA = await soldA.json() as { id: string; updatedAt: string }
    saved.updatedAt = invoiceA.updatedAt

    const soldB = await sellPart(s, order, partB, saved)
    expect(soldB.status).toBe(200)
    const invoiceB = await soldB.json() as { id: string }

    async function invoiceSnapshot(saleId: string) {
      const [sale] = await s.rows(
        `select id, invoice_no, restaurant_order_id, restaurant_bill_part_id, status,
           created_by, pos_opening_entry_id,
           subtotal, total, paid_amount, tip_amount, service_amount, service_base,
           service_rate_bps, service_policy_revision, restaurant_added_tip, restaurant_allocated_tip
         from sales where tenant_id=$1 and id=$2`,
        [s.f.a.tenantId, saleId],
      )
      const items = await allLines(s, saleId)
      const payments = await s.rows(
        `select sale_id, method, amount::text as amount, voided_at
         from payments where tenant_id=$1 and sale_id=$2 order by id`,
        [s.f.a.tenantId, saleId],
      )
      const refunds = await s.rows(
        `select sale_id, original_sale_id, method, amount::text as amount, processed_by
         from refunds where tenant_id=$1 and original_sale_id=$2 order by id`,
        [s.f.a.tenantId, saleId],
      )
      const returns = await s.rows(
        'select id from sales where tenant_id=$1 and return_against=$2 order by id',
        [s.f.a.tenantId, saleId],
      )
      const gl = await glRows(s, saleId)
      const detailRes = await saleGet(
        new NextRequest('http://localhost/api/sales/' + saleId),
        { params: Promise.resolve({ id: saleId }) },
      )
      expect(detailRes.status).toBe(200)
      const detail = await detailRes.json() as {
        id: string
        subtotal: string
        total: string
        serviceAmount: string
        totalPaid: string
        balanceDue: string
        refundableMoneyTotal: string
        returns: unknown[]
        items: Array<{ id: string; lineKind?: string | null; total: string }>
      }
      return {
        sale, items, payments, refunds, returns, gl,
        detail: {
          id: detail.id,
          subtotal: detail.subtotal,
          total: detail.total,
          serviceAmount: detail.serviceAmount,
          totalPaid: detail.totalPaid,
          balanceDue: detail.balanceDue,
          refundableMoneyTotal: detail.refundableMoneyTotal,
          returns: detail.returns,
          items: detail.items.map((item) => ({
            id: item.id, lineKind: item.lineKind ?? null, total: item.total,
          })),
        },
      }
    }

    const beforeA = await invoiceSnapshot(invoiceA.id)
    const beforeB = await invoiceSnapshot(invoiceB.id)
    expect(beforeA.sale).toMatchObject({
      created_by: s.f.cashier, pos_opening_entry_id: s.f.openings[0].id,
      subtotal: '4.000', service_base: '4.000', service_amount: '0.400',
      tip_amount: '0.200', restaurant_added_tip: '0.200', restaurant_allocated_tip: '0.000',
      total: '4.600', paid_amount: '4.600',
    })
    expect(beforeB.sale).toMatchObject({
      created_by: s.f.cashier, pos_opening_entry_id: s.f.openings[0].id,
      subtotal: '3.000', service_base: '3.000', service_amount: '0.300',
      total: '3.300', paid_amount: '3.300',
    })
    expect(toMinor(beforeB.detail.refundableMoneyTotal, CURRENCY)).toBe(BigInt(3300))
    expect(beforeB.refunds).toEqual([])
    expect(beforeB.returns).toEqual([])

    const originalServiceA = (await serviceLines(s, invoiceA.id))[0]
    const lineA = await goodsLine(s, invoiceA.id)
    const { manager, returned } = await withBranchManagerReturnActor(s, async (actor) => {
      const returnRes = await returnOf(s, invoiceA.id, lineA, 1, {
        refundAmount: '4.400',
        posOpeningEntryId: actor.shiftId,
      })
      expect(returnRes.status).toBe(200)
      return {
        manager: actor,
        returned: await returnRes.json() as { id: string; total: string; refundAmount: number },
      }
    })
    expect(returned).toMatchObject({ total: '4.400', refundAmount: 4.4 })

    expect(await returnRow(s, returned.id)).toMatchObject({
      subtotal: '4.000', service_base: '4.000', service_amount: '0.400',
      total: '4.400', return_against: invoiceA.id,
    })
    const [returnActor] = await s.rows(
      `select created_by, pos_opening_entry_id
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    expect(returnActor).toEqual({
      created_by: manager.id,
      pos_opening_entry_id: manager.shiftId,
    })
    const returnActivities = await s.rows(
      `select action, entity_type, entity_id, user_id
       from activity_logs
       where tenant_id=$1 and entity_type='sale' and entity_id=$2 and action='create'`,
      [s.f.a.tenantId, returned.id],
    )
    expect(returnActivities).toEqual([
      { action: 'create', entity_type: 'sale', entity_id: returned.id, user_id: manager.id },
    ])
    const [returnTips] = await s.rows(
      `select coalesce(tip_amount, 0)::text as tip_amount,
         coalesce(restaurant_added_tip, 0)::text as restaurant_added_tip
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    expect(toMinor(String(returnTips.tip_amount), CURRENCY)).toBe(BigInt(0))
    expect(toMinor(String(returnTips.restaurant_added_tip), CURRENCY)).toBe(BigInt(0))
    expect(await serviceLines(s, returned.id)).toEqual([
      expect.objectContaining({
        line_kind: 'service_charge', total: '-0.400', original_sale_item_id: originalServiceA.id,
      }),
    ])

    const returnPayments = await s.rows(
      `select sale_id, method, amount::text as amount, voided_at, received_by, pos_opening_entry_id
       from payments where tenant_id=$1 and sale_id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    expect(returnPayments).toEqual([
      {
        sale_id: returned.id, method: 'cash', amount: '-4.400', voided_at: null,
        received_by: manager.id, pos_opening_entry_id: manager.shiftId,
      },
    ])
    const retainedCashMinor = [...beforeA.payments, ...returnPayments].reduce(
      (total, row) => total + toMinor(String(row.amount), CURRENCY),
      BigInt(0),
    )
    expect(retainedCashMinor).toBe(BigInt(200))

    const refundGl = await glRows(s, returned.id, 'refund')
    expect(refundGl.filter((row) => row.line_kind === 'service_charge')).toEqual([
      expect.objectContaining({ debit: '0.400', credit: '0.000' }),
    ])
    expect(refundGl.filter((row) => row.line_kind === 'goods')).toEqual([
      expect.objectContaining({ debit: '4.000', credit: '0.000' }),
    ])
    expect(refundGl.filter((row) => row.account_id === s.f.accounts.accounts.cash)).toEqual([
      expect.objectContaining({ debit: '0.000', credit: '4.400' }),
    ])

    const afterA = await invoiceSnapshot(invoiceA.id)
    expect(afterA.sale).toEqual(beforeA.sale)
    expect(afterA.items).toEqual(beforeA.items)
    expect(afterA.payments).toEqual(beforeA.payments)
    expect(afterA.gl).toEqual(beforeA.gl)
    expect(afterA.refunds).toEqual([
      {
        sale_id: returned.id, original_sale_id: invoiceA.id, method: 'cash',
        amount: '4.400', processed_by: manager.id,
      },
    ])
    expect(afterA.returns).toEqual([{ id: returned.id }])

    const afterB = await invoiceSnapshot(invoiceB.id)
    expect(afterB).toEqual(beforeB)
  })

  it('allows a branch-scoped manager to restore loyalty redemption on a full return while reversing the stored service and refusing 9.001 (AC-034)', async () => {
    const s = splitScenario()
    await ensureLoyaltyTier(s)
    const dish = await createDish(s, 'Mgr Loyal 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    await s.rows('update restaurant_orders set customer_id=$1 where id=$2', [s.f.member.id, order.orderId])
    const invoice = await settle(s, order, {
      customerId: s.f.member.id,
      loyaltyPointsRedeemed: 200,
      total: '9.000',
      payments: [{ method: 'cash', amount: '9.000' }],
    })
    const [originActor] = await s.rows(
      `select created_by, pos_opening_entry_id
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(originActor).toEqual({
      created_by: s.f.cashier,
      pos_opening_entry_id: s.f.openings[0].id,
    })
    const line = await goodsLine(s, invoice.id)
    const [memberBefore] = await s.rows('select loyalty_points from customers where id=$1', [s.f.member.id])
    const loyaltyBefore = await s.rows(
      'select id, sale_id, type, points, balance_after from loyalty_transactions where tenant_id=$1 and customer_id=$2 order by id',
      [s.f.a.tenantId, s.f.member.id],
    )
    const glBefore = await s.rows(
      'select id, voucher_type, voucher_id, account_id, debit, credit from gl_entries where tenant_id=$1 order by id',
      [s.f.a.tenantId],
    )
    const { manager, returned } = await withBranchManagerReturnActor(s, async (actor) => {
      const overCap = await returnOf(s, invoice.id, line, 1, {
        customerId: s.f.member.id,
        posOpeningEntryId: actor.shiftId,
        refundTenders: [{ method: 'cash', amount: '9.001' }],
      })
      expect(overCap.status).toBe(400)
      expect(await overCap.json()).toMatchObject({ code: 'REFUND_SPLIT_OVER_CAP' })
      expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
      expect(await s.rows('select id from refunds where original_sale_id=$1', [invoice.id])).toEqual([])
      expect(await s.rows('select loyalty_points from customers where id=$1', [s.f.member.id])).toEqual([memberBefore])
      expect(await s.rows(
        'select id, sale_id, type, points, balance_after from loyalty_transactions where tenant_id=$1 and customer_id=$2 order by id',
        [s.f.a.tenantId, s.f.member.id],
      )).toEqual(loyaltyBefore)
      expect(await s.rows(
        'select id, voucher_type, voucher_id, account_id, debit, credit from gl_entries where tenant_id=$1 order by id',
        [s.f.a.tenantId],
      )).toEqual(glBefore)
      const response = await returnOf(s, invoice.id, line, 1, {
        customerId: s.f.member.id,
        posOpeningEntryId: actor.shiftId,
      })
      expect(response.status).toBe(200)
      return {
        manager: actor,
        returned: await response.json() as { id: string; refundAmount: number; total: string },
      }
    })
    expect(returned.refundAmount).toBe(9)
    expect(returned.total).toBe('9.000')
    expect(await returnRow(s, returned.id)).toMatchObject({
      subtotal: '10.000', service_amount: '1.000', total: '9.000',
    })
    const [returnActor] = await s.rows(
      `select created_by, pos_opening_entry_id
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    expect(returnActor).toEqual({
      created_by: manager.id,
      pos_opening_entry_id: manager.shiftId,
    })
    const [originAfter] = await s.rows(
      `select created_by, pos_opening_entry_id
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(originAfter).toEqual(originActor)
    expect(await s.rows(
      `select action, entity_type, entity_id, user_id
       from activity_logs
       where tenant_id=$1 and entity_type='sale' and entity_id=$2 and action='create'`,
      [s.f.a.tenantId, returned.id],
    )).toEqual([
      { action: 'create', entity_type: 'sale', entity_id: returned.id, user_id: manager.id },
    ])
    expect(await s.rows(
      `select sale_id, method, amount::text as amount, voided_at, received_by, pos_opening_entry_id
       from payments where tenant_id=$1 and sale_id=$2`,
      [s.f.a.tenantId, returned.id],
    )).toEqual([
      {
        sale_id: returned.id, method: 'cash', amount: '-9.000', voided_at: null,
        received_by: manager.id, pos_opening_entry_id: manager.shiftId,
      },
    ])
    expect(await s.rows(
      `select sale_id, original_sale_id, method, amount::text as amount, processed_by
       from refunds where tenant_id=$1 and original_sale_id=$2`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([
      {
        sale_id: returned.id, original_sale_id: invoice.id, method: 'cash',
        amount: '9.000', processed_by: manager.id,
      },
    ])
    expect(await s.rows("select points from loyalty_transactions where sale_id=$1 and type='restore'", [returned.id]))
      .toEqual([{ points: 200 }])
    const [customer] = await s.rows('select loyalty_points from customers where id=$1', [s.f.member.id])
    expect(Number(customer.loyalty_points)).toBe(1000)
  })
})
