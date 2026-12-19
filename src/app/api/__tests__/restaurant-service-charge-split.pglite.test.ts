/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest, NextResponse } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { fromMinor, toMinor } from '@/lib/money'
import * as roles from '@/lib/auth/roles'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'
import { POST as salePost } from '../sales/route'
import { POST as removePost } from '../restaurant-orders/[id]/service-charge/remove/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>
const CURRENCY = 'KWD'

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

interface SavedLine {
  id?: string
  restaurantOrderItemId: string
  quantityNumerator: string
  quantityDenominator: string
  postingQuantity?: string
  grossAmount: string
  discountAmount: string
  taxAmount: string
  total: string
  serviceEligibleBase?: string | null
  allocatedCost?: string | null
}

interface SavedPart {
  id: string
  partNo: number
  mode: string
  subtotal: string
  discountAmount: string
  taxAmount: string
  tipAmount: string
  deliveryFee?: string
  serviceAmount?: string
  total: string
  lines: SavedLine[]
}

interface PreviewSplit {
  preview: true
  combinedTotal: string
  previewDigest: string
  parts: SavedPart[]
}

interface SavedSplit {
  updatedAt: string
  split: { mode: string; currency: string; allocationDigest: string; parts: SavedPart[] }
}

interface SaleResult {
  id: string
  updatedAt: string
  unsettledPartCount: number
}

interface RemovalResult {
  id: string
  updatedAt: string
  total: string
  serviceCharge: {
    percentage: string
    base: string
    amount: string
    removed: boolean
    removalId: string
  }
}

function minor(minorUnits: bigint) {
  return fromMinor(minorUnits, CURRENCY)
}

async function createDish(s: Scenario, name: string, unitPrice: string) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,'0.000',false)`,
    [id, s.f.a.tenantId, name, 'SVC-' + id, unitPrice],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function orderVersion(s: Scenario, orderId: string) {
  const [stamp] = await s.rows(
    `select to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') as u from restaurant_orders where id=$1`,
    [orderId],
  )
  return new Date(String(stamp.u)).toISOString()
}

async function createOrder(s: Scenario, options: {
  items: Array<{ itemId: string; itemName: string; unitPrice: string; quantity?: number }>
  rateBps?: number
  revision?: number
  snapshot?: boolean
  discountValue?: string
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
  const discountMinor = options.discountValue ? toMinor(options.discountValue, CURRENCY) : BigInt(0)
  const baseMinor = subtotalMinor - discountMinor
  const serviceMinor = snapshot
    ? (baseMinor * BigInt(rateBps) + BigInt(5000)) / BigInt(10000)
    : BigInt(0)
  const totalMinor = baseMinor + serviceMinor + tipMinor
  const orderId = crypto.randomUUID()
  const tableId = crypto.randomUUID()
  const tenantId = s.f.a.tenantId
  const branchId = s.f.a1.branchId
  await s.rows(
    'insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)',
    [tableId, tenantId, orderId],
  )
  await s.rows(
    `insert into restaurant_orders
      (id, tenant_id, branch_id, table_id, order_no, status, order_type, subtotal,
       discount_type, discount_value, discount_amount, tip_amount, total,
       service_policy_revision, service_rate_bps, service_base, service_amount, service_currency)
     values ($1,$2,$3,$4,$5,'open','dine_in',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      orderId, tenantId, branchId, tableId, orderId, minor(subtotalMinor),
      options.discountValue ? 'fixed' : null, options.discountValue ?? null,
      minor(discountMinor), minor(tipMinor), minor(totalMinor),
      snapshot ? revision : null,
      snapshot ? rateBps : null,
      snapshot ? minor(baseMinor) : null,
      snapshot ? minor(serviceMinor) : null,
      snapshot ? CURRENCY : null,
    ],
  )
  await s.rows(
    `update restaurant_tables set status='occupied', current_order_id=$1 where id=$2`,
    [orderId, tableId],
  )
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
    orderId,
    tableId,
    orderType: 'dine_in',
    updatedAt,
    subtotal: minor(subtotalMinor),
    discountAmount: minor(discountMinor),
    tipAmount: minor(tipMinor),
    serviceBase: snapshot ? minor(baseMinor) : minor(BigInt(0)),
    serviceAmount: snapshot ? minor(serviceMinor) : minor(BigInt(0)),
    servicePolicyRevision: snapshot ? revision : null,
    serviceRateBps: snapshot ? rateBps : null,
    serviceRemovalId: null,
    total: minor(totalMinor),
    items,
  }
}

function partsOfItems(...groups: Array<Array<{ line: OrderItem; quantity?: string }>>) {
  return {
    mode: 'item' as const,
    parts: groups.map((group, index) => ({
      partNo: index + 1,
      lines: group.map(entry => ({
        restaurantOrderItemId: entry.line.id,
        quantity: entry.quantity ?? '1',
      })),
    })),
  }
}

function splitCall(orderId: string, body: object) {
  const request = new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/split', {
    method: 'POST',
    headers: {
      ...errorContractHeaders(),
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  })
  return splitPost(request, { params: Promise.resolve({ id: orderId }) })
}

async function previewSplit(order: TestOrder, body: object) {
  const response = await splitCall(order.orderId, {
    ...body,
    action: 'preview',
    expectedUpdatedAt: order.updatedAt,
  })
  expect(response.status).toBe(200)
  return await response.json() as PreviewSplit
}

async function confirmSplit(order: TestOrder, body: object, expectedUpdatedAt = order.updatedAt) {
  const previewResponse = await splitCall(order.orderId, {
    ...body,
    action: 'preview',
    expectedUpdatedAt,
  })
  expect(previewResponse.status).toBe(200)
  const plan = await previewResponse.json() as PreviewSplit
  const confirmed = await splitCall(order.orderId, {
    ...body,
    action: 'confirm',
    expectedUpdatedAt,
    previewDigest: plan.previewDigest,
  })
  expect(confirmed.status).toBe(200)
  return await confirmed.json() as SavedSplit
}

function partBody(
  s: Scenario,
  order: TestOrder,
  part: SavedPart,
  updatedAt: string,
  allocationDigest: string,
  overrides: Record<string, unknown> = {},
) {
  const cartItems = part.lines.map(line => {
    const source = order.items.find(item => item.id === line.restaurantOrderItemId)
    if (!source) throw new Error('Missing order line for split part')
    return {
      restaurantOrderItemId: source.id,
      itemId: source.itemId,
      name: source.itemName,
      unitPrice: source.unitPrice,
      restaurantBillPartLineId: line.id,
      total: line.grossAmount,
      quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
    }
  })
  return {
    cartItems,
    restaurantOrderId: order.orderId,
    restaurantBillPartId: part.id,
    expectedUpdatedAt: updatedAt,
    allocationDigest,
    orderType: order.orderType,
    warehouseId: s.f.a1.warehouseId,
    posOpeningEntryId: s.f.openings[0].id,
    paymentMethod: 'cash',
    subtotal: part.subtotal,
    total: part.total,
    amountPaid: part.total,
    tipAmount: part.tipAmount,
    ...overrides,
  }
}

function saleRequest(body: object) {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      ...errorContractHeaders(),
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  })
}

function sellPart(
  s: Scenario,
  order: TestOrder,
  part: SavedPart,
  updatedAt: string,
  allocationDigest: string,
  overrides: Record<string, unknown> = {},
) {
  return salePost(saleRequest(partBody(s, order, part, updatedAt, allocationDigest, overrides)))
}

function removalRequest(orderId: string, body: object) {
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

function removeCall(orderId: string, body: object) {
  return removePost(removalRequest(orderId, body), { params: Promise.resolve({ id: orderId }) })
}

async function partsRows(s: Scenario, orderId: string) {
  return await s.rows(
    `select id, part_no, mode, subtotal, discount_amount, tip_amount, service_amount, total
     from restaurant_bill_parts where order_id=$1 order by part_no`,
    [orderId],
  )
}

async function partLinesRows(s: Scenario, orderId: string) {
  return await s.rows(
    `select l.part_id, l.restaurant_order_item_id, l.gross_amount, l.discount_amount, l.total,
       l.service_eligible_base, l.quantity_numerator, l.quantity_denominator
     from restaurant_bill_part_lines l
     join restaurant_bill_parts p on p.id = l.part_id
     where l.order_id=$1 order by p.part_no, l.restaurant_order_item_id`,
    [orderId],
  )
}

async function saleRow(s: Scenario, saleId: string) {
  const [row] = await s.rows(
    `select id, total, tip_amount, service_policy_revision, service_rate_bps, service_base,
       service_amount, service_removal_id, restaurant_bill_part_id, restaurant_added_tip,
       restaurant_allocated_tip, restaurant_part_no, restaurant_receipt_evidence
     from sales where id=$1`,
    [saleId],
  )
  return row
}

async function saleItemRows(s: Scenario, saleId: string) {
  return await s.rows(
    `select line_kind, service_eligible_base, item_id, item_name, discount, tax, tax_amount,
       tax_rate, unit_price, total, restaurant_bill_part_id, restaurant_order_item_id,
       restaurant_bill_part_line_id
     from sale_items where sale_id=$1 order by line_kind nulls first, item_name`,
    [saleId],
  )
}

function receiptEvidence(row: Record<string, unknown>) {
  const raw = row.restaurant_receipt_evidence
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>
}

async function salesCount(s: Scenario, orderId: string) {
  const [row] = await s.rows(
    `select count(*)::int as count from sales where restaurant_order_id=$1 and is_return=false`,
    [orderId],
  )
  return Number(row.count)
}

async function invoiceServiceMinor(s: Scenario, orderId: string) {
  const rows = await s.rows(
    `select service_amount from sales where restaurant_order_id=$1 and is_return=false and status<>'void'`,
    [orderId],
  )
  return rows.reduce((total, row) => total + toMinor(String(row.service_amount ?? '0'), CURRENCY), BigInt(0))
}

async function orderServiceRow(s: Scenario, orderId: string) {
  const [row] = await s.rows(
    `select service_amount, service_base, service_rate_bps, service_policy_revision, service_currency,
       service_removed_amount, service_removal_id, total, split_mode,
       to_char(service_removed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') as removed_at
     from restaurant_orders where id=$1`,
    [orderId],
  )
  return row
}

async function removalActivityCount(s: Scenario, orderId: string) {
  const [row] = await s.rows(
    `select count(*)::int as count from activity_logs where tenant_id=$1 and entity_id=$2
       and metadata->>'event'='service_charge_removed'`,
    [s.f.a.tenantId, orderId],
  )
  return Number(row.count)
}

it('splits item service into part shares and writes one invoice-specific service line per part (AC-022)', async () => {
  const s = splitScenario()
  const food = await createDish(s, 'Food 6', '6.000')
  const drink = await createDish(s, 'Food 4', '4.000')
  const order = await createOrder(s, {
    items: [
      { itemId: food.itemId, itemName: food.itemName, unitPrice: '6.000' },
      { itemId: drink.itemId, itemName: drink.itemName, unitPrice: '4.000' },
    ],
  })
  expect(order).toMatchObject({
    subtotal: '10.000', serviceBase: '10.000', serviceAmount: '1.000', total: '11.000',
  })
  const body = partsOfItems([{ line: order.items[0] }], [{ line: order.items[1] }])
  const preview = await previewSplit(order, body)
  expect(preview.combinedTotal).toBe('11.000')
  expect(preview.parts.map(part => part.serviceAmount)).toEqual(['0.600', '0.400'])
  expect(preview.parts.map(part => part.total)).toEqual(['6.600', '4.400'])
  expect(preview.parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['6.000', '4.000'])

  const saved = await confirmSplit(order, body)
  const parts = await partsRows(s, order.orderId)
  expect(parts.map(part => part.service_amount)).toEqual(['0.600', '0.400'])
  expect(parts.map(part => part.total)).toEqual(['6.600', '4.400'])
  expect(parts.map(part => part.mode)).toEqual(['item', 'item'])
  const lines = await partLinesRows(s, order.orderId)
  expect(lines.map(line => line.service_eligible_base)).toEqual(['6.000', '4.000'])

  const firstResponse = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest,
  )
  expect(firstResponse.status).toBe(200)
  const first = await firstResponse.json() as SaleResult
  expect(first.unsettledPartCount).toBe(1)
  const firstSale = await saleRow(s, first.id)
  expect(firstSale).toMatchObject({
    total: '6.600',
    restaurant_bill_part_id: saved.split.parts[0].id,
    restaurant_part_no: 1,
    service_base: '6.000',
    service_amount: '0.600',
    service_removal_id: null,
  })
  expect(String(firstSale.service_policy_revision)).toBe('1')
  expect(Number(firstSale.service_rate_bps)).toBe(1000)
  expect(receiptEvidence(firstSale)).toMatchObject({
    servicePolicyRevision: 1,
    serviceRateBps: 1000,
    serviceBase: '6.000',
    serviceAmount: '0.600',
    serviceRemovalId: null,
    lines: [expect.objectContaining({ serviceEligibleBase: '6.000' })],
  })
  const firstItems = await saleItemRows(s, first.id)
  expect(firstItems).toHaveLength(2)
  expect(firstItems).toContainEqual(expect.objectContaining({
    line_kind: 'goods', service_eligible_base: '6.000', item_id: food.itemId, total: '6.000',
  }))
  expect(firstItems).toContainEqual(expect.objectContaining({
    line_kind: 'service_charge',
    service_eligible_base: null,
    item_id: null,
    item_name: 'Service charge',
    discount: '0.000',
    tax: '0.000',
    tax_amount: '0.000',
    tax_rate: '0.00',
    unit_price: '0.600',
    total: '0.600',
    restaurant_bill_part_id: null,
    restaurant_order_item_id: null,
    restaurant_bill_part_line_id: null,
  }))

  const mismatches: Array<Record<string, unknown>> = [
    { serviceAmount: '0.300' },
    { serviceBase: '3.000' },
    { serviceRateBps: 1250 },
    { servicePolicyRevision: '2' },
    { serviceRemovalId: crypto.randomUUID() },
  ]
  for (const overrides of mismatches) {
    const refused = await sellPart(
      s, order, saved.split.parts[1], first.updatedAt, saved.split.allocationDigest, overrides,
    )
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
  }
  expect(await salesCount(s, order.orderId)).toBe(1)

  const secondResponse = await sellPart(
    s, order, saved.split.parts[1], first.updatedAt, saved.split.allocationDigest,
  )
  expect(secondResponse.status).toBe(200)
  const second = await secondResponse.json() as SaleResult
  expect(second.unsettledPartCount).toBe(0)
  const secondSale = await saleRow(s, second.id)
  expect(secondSale).toMatchObject({
    total: '4.400',
    restaurant_bill_part_id: saved.split.parts[1].id,
    restaurant_part_no: 2,
    service_base: '4.000',
    service_amount: '0.400',
    service_removal_id: null,
  })
  const secondItems = await saleItemRows(s, second.id)
  expect(secondItems).toHaveLength(2)
  expect(secondItems).toContainEqual(expect.objectContaining({
    line_kind: 'goods', service_eligible_base: '4.000', item_id: drink.itemId, total: '4.000',
  }))
  expect(secondItems).toContainEqual(expect.objectContaining({
    line_kind: 'service_charge', item_id: null, unit_price: '0.400', total: '0.400',
  }))
  const unchangedFirst = await saleRow(s, first.id)
  expect(unchangedFirst).toMatchObject({ service_amount: '0.600', total: '6.600' })
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(toMinor('1.000', CURRENCY))
})

it('allocates the odd service fil after the item discount', async () => {
  const s = splitScenario()
  const dish = await createDish(s, 'Shared', '1.005')
  const order = await createOrder(s, { items: [{ ...dish, quantity: 2 }], discountValue: '0.001' })
  const unit = { line: order.items[0] }
  await confirmSplit(order, partsOfItems([unit], [unit]))
  expect((await partLinesRows(s, order.orderId)).map(l => l.service_eligible_base)).toEqual(['1.004', '1.005'])
  expect(await partsRows(s, order.orderId)).toMatchObject([
    { service_amount: '0.100', total: '1.104' },
    { service_amount: '0.101', total: '1.106' },
  ])
})

it('splits a discounted bill on its eligible discounted shares (AC-023)', async () => {
  const s = splitScenario()
  const food = await createDish(s, 'Discounted 6', '6.000')
  const drink = await createDish(s, 'Discounted 4', '4.000')
  const order = await createOrder(s, {
    items: [
      { itemId: food.itemId, itemName: food.itemName, unitPrice: '6.000' },
      { itemId: drink.itemId, itemName: drink.itemName, unitPrice: '4.000' },
    ],
    discountValue: '1.000',
  })
  expect(order).toMatchObject({
    subtotal: '10.000', discountAmount: '1.000', serviceBase: '9.000', serviceAmount: '0.900', total: '9.900',
  })
  const body = partsOfItems([{ line: order.items[0] }], [{ line: order.items[1] }])
  const preview = await previewSplit(order, body)
  expect(preview.combinedTotal).toBe('9.900')
  expect(preview.parts.map(part => part.lines[0].total)).toEqual(['5.400', '3.600'])
  expect(preview.parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['5.400', '3.600'])
  expect(preview.parts.map(part => part.serviceAmount)).toEqual(['0.540', '0.360'])
  expect(preview.parts.map(part => part.total)).toEqual(['5.940', '3.960'])

  const saved = await confirmSplit(order, body)
  const parts = await partsRows(s, order.orderId)
  expect(parts.map(part => part.service_amount)).toEqual(['0.540', '0.360'])
  expect(parts.map(part => part.discount_amount)).toEqual(['0.600', '0.400'])
  expect(parts.map(part => part.total)).toEqual(['5.940', '3.960'])
  const lines = await partLinesRows(s, order.orderId)
  expect(lines.map(line => line.service_eligible_base)).toEqual(['5.400', '3.600'])

  const firstPart = saved.split.parts[0]
  const firstResponse = await sellPart(s, order, firstPart, saved.updatedAt, saved.split.allocationDigest, {
    discount: firstPart.discountAmount,
  })
  expect(firstResponse.status).toBe(200)
  const first = await firstResponse.json() as SaleResult
  const firstSale = await saleRow(s, first.id)
  expect(firstSale).toMatchObject({
    total: '5.940', service_base: '5.400', service_amount: '0.540', service_removal_id: null,
  })
  const firstItems = await saleItemRows(s, first.id)
  expect(firstItems).toContainEqual(expect.objectContaining({
    line_kind: 'goods', service_eligible_base: '5.400', total: '6.000',
  }))
  expect(firstItems).toContainEqual(expect.objectContaining({
    line_kind: 'service_charge', total: '0.540',
  }))

  const secondPart = saved.split.parts[1]
  const secondResponse = await sellPart(s, order, secondPart, first.updatedAt, saved.split.allocationDigest, {
    discount: secondPart.discountAmount,
  })
  expect(secondResponse.status).toBe(200)
  const second = await secondResponse.json() as SaleResult
  const secondSale = await saleRow(s, second.id)
  expect(secondSale).toMatchObject({
    total: '3.960', service_base: '3.600', service_amount: '0.360', service_removal_id: null,
  })
  const secondItems = await saleItemRows(s, second.id)
  expect(secondItems).toContainEqual(expect.objectContaining({
    line_kind: 'goods', service_eligible_base: '3.600', total: '4.000',
  }))
  expect(secondItems).toContainEqual(expect.objectContaining({
    line_kind: 'service_charge', total: '0.360',
  }))
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(toMinor('0.900', CURRENCY))
})

it('divides 10.000 and 1.000 equally among three guests and invoices each share once (AC-024)', async () => {
  const s = splitScenario()
  const dish = await createDish(s, 'Shared 10', '10.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
  })
  const body = { mode: 'equal' as const, partCount: 3 }
  const preview = await previewSplit(order, body)
  expect(preview.combinedTotal).toBe('11.000')
  expect(preview.parts.map(part => part.subtotal)).toEqual(['3.334', '3.333', '3.333'])
  expect(preview.parts.map(part => part.serviceAmount)).toEqual(['0.333', '0.334', '0.333'])
  expect(preview.parts.map(part => part.total)).toEqual(['3.667', '3.667', '3.666'])

  const saved = await confirmSplit(order, body)
  const parts = await partsRows(s, order.orderId)
  expect(parts.map(part => part.service_amount)).toEqual(['0.333', '0.334', '0.333'])
  expect(parts.map(part => part.total)).toEqual(['3.667', '3.667', '3.666'])
  const lines = await partLinesRows(s, order.orderId)
  expect(lines.map(line => line.service_eligible_base)).toEqual(['3.334', '3.333', '3.333'])

  let version = saved.updatedAt
  for (const [index, part] of saved.split.parts.entries()) {
    const response = await sellPart(s, order, part, version, saved.split.allocationDigest)
    expect(response.status).toBe(200)
    const receipt = await response.json() as SaleResult
    expect(receipt.unsettledPartCount).toBe(2 - index)
    version = receipt.updatedAt
  }
  const sales = await s.rows(
    `select restaurant_part_no, service_base, service_amount, total
     from sales where restaurant_order_id=$1 and is_return=false order by restaurant_part_no`,
    [order.orderId],
  )
  expect(sales).toEqual([
    { restaurant_part_no: 1, service_base: '3.334', service_amount: '0.333', total: '3.667' },
    { restaurant_part_no: 2, service_base: '3.333', service_amount: '0.334', total: '3.667' },
    { restaurant_part_no: 3, service_base: '3.333', service_amount: '0.333', total: '3.666' },
  ])
  const invoiceLines = await s.rows(
    `select s.restaurant_part_no, i.line_kind, i.service_eligible_base, i.total, i.item_id
     from sale_items i join sales s on s.id=i.sale_id
     where s.restaurant_order_id=$1 order by s.restaurant_part_no, i.line_kind`,
    [order.orderId],
  )
  expect(invoiceLines).toHaveLength(6)
  for (const [index, expectedBase] of ['3.334', '3.333', '3.333'].entries()) {
    const rows = invoiceLines.filter(row => Number(row.restaurant_part_no) === index + 1)
    expect(rows).toContainEqual(expect.objectContaining({
      line_kind: 'goods', service_eligible_base: expectedBase, item_id: dish.itemId,
    }))
    expect(rows).toContainEqual(expect.objectContaining({
      line_kind: 'service_charge', service_eligible_base: null, item_id: null,
      total: parts[index].service_amount,
    }))
  }
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(toMinor('1.000', CURRENCY))
})

it('keeps the original service allocations when the second guest adds a tip (AC-025)', async () => {
  const s = splitScenario()
  const dish = await createDish(s, 'Shared tip 10', '10.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
  })
  const saved = await confirmSplit(order, { mode: 'equal', partCount: 3 })
  const firstResponse = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest,
  )
  expect(firstResponse.status).toBe(200)
  const first = await firstResponse.json() as SaleResult

  const secondPart = saved.split.parts[1]
  expect(secondPart).toMatchObject({ subtotal: '3.333', serviceAmount: '0.334', total: '3.667' })
  const secondResponse = await sellPart(
    s, order, secondPart, first.updatedAt, saved.split.allocationDigest, {
      total: '3.917',
      amountPaid: '3.917',
      tipAmount: secondPart.tipAmount,
      additionalTipAmount: '0.250',
    },
  )
  expect(secondResponse.status).toBe(200)
  const second = await secondResponse.json() as SaleResult
  expect(second.unsettledPartCount).toBe(1)
  const secondSale = await saleRow(s, second.id)
  expect(secondSale).toMatchObject({
    total: '3.917',
    tip_amount: '0.250',
    restaurant_added_tip: '0.250',
    restaurant_allocated_tip: '0.000',
    service_base: '3.333',
    service_amount: '0.334',
  })
  const secondItems = await saleItemRows(s, second.id)
  expect(secondItems).toContainEqual(expect.objectContaining({
    line_kind: 'goods', service_eligible_base: '3.333', total: '3.333',
  }))
  expect(secondItems).toContainEqual(expect.objectContaining({
    line_kind: 'service_charge', total: '0.334',
  }))

  const partsAfterTip = await partsRows(s, order.orderId)
  expect(partsAfterTip.map(part => part.service_amount)).toEqual(['0.333', '0.334', '0.333'])
  expect(partsAfterTip.map(part => part.total)).toEqual(['3.667', '3.667', '3.666'])

  const thirdResponse = await sellPart(
    s, order, saved.split.parts[2], second.updatedAt, saved.split.allocationDigest,
  )
  expect(thirdResponse.status).toBe(200)
  const third = await thirdResponse.json() as SaleResult
  expect(third.unsettledPartCount).toBe(0)

  const totals = await s.rows(
    `select total from sales where restaurant_order_id=$1 and is_return=false order by restaurant_part_no`,
    [order.orderId],
  )
  expect(totals.map(row => row.total)).toEqual(['3.667', '3.917', '3.666'])
  expect(totals.reduce((sum, row) => sum + toMinor(String(row.total), CURRENCY), BigInt(0)))
    .toBe(toMinor('11.250', CURRENCY))
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(toMinor('1.000', CURRENCY))
  const firstSale = await saleRow(s, first.id)
  expect(firstSale).toMatchObject({ total: '3.667', service_amount: '0.333' })
})

it('requires manageSales for residual redistribution and keeps issued service fixed (AC-026)', async () => {
  const s = splitScenario()
  const food = await createDish(s, 'Manager 6', '6.000')
  const drink = await createDish(s, 'Manager 4', '4.000')
  const order = await createOrder(s, {
    items: [
      { itemId: food.itemId, itemName: food.itemName, unitPrice: '6.000' },
      { itemId: drink.itemId, itemName: drink.itemName, unitPrice: '4.000' },
    ],
  })
  const body = partsOfItems([{ line: order.items[0] }], [{ line: order.items[1] }])
  const saved = await confirmSplit(order, body)
  const firstResponse = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest,
  )
  expect(firstResponse.status).toBe(200)
  const first = await firstResponse.json() as SaleResult
  expect(await saleRow(s, first.id)).toMatchObject({
    total: '6.600', service_amount: '0.600', service_base: '6.000',
  })

  const guard = jest.spyOn(roles, 'requirePermission').mockImplementation((_, permission) =>
    permission === 'manageSales' ? NextResponse.json({ error: 'Denied' }, { status: 403 }) : null)
  try {
    const deniedPreview = await splitCall(order.orderId, {
      action: 'preview', operation: 'resplit_unpaid', mode: 'equal', partCount: 2,
      expectedUpdatedAt: first.updatedAt,
    })
    expect(deniedPreview.status).toBe(403)
    expect(await deniedPreview.json()).toMatchObject({ error: 'SPLIT_MANAGER_REQUIRED' })
    const deniedConfirm = await splitCall(order.orderId, {
      action: 'resplit_unpaid', mode: 'equal', partCount: 2,
      expectedUpdatedAt: first.updatedAt, previewDigest: '0'.repeat(64),
    })
    expect(deniedConfirm.status).toBe(403)
    expect(await deniedConfirm.json()).toMatchObject({ error: 'SPLIT_MANAGER_REQUIRED' })
    const deniedMerge = await splitCall(order.orderId, {
      action: 'preview', operation: 'merge_unpaid', expectedUpdatedAt: first.updatedAt,
    })
    expect(deniedMerge.status).toBe(403)
    expect(await deniedMerge.json()).toMatchObject({ error: 'SPLIT_MANAGER_REQUIRED' })
  } finally {
    guard.mockRestore()
  }

  const previewResponse = await splitCall(order.orderId, {
    action: 'preview', operation: 'resplit_unpaid', mode: 'equal', partCount: 2,
    expectedUpdatedAt: first.updatedAt,
  })
  expect(previewResponse.status).toBe(200)
  const plan = await previewResponse.json() as PreviewSplit
  expect(plan.combinedTotal).toBe('11.000')
  expect(plan.parts.map(part => part.serviceAmount)).toEqual(['0.200', '0.200'])
  expect(plan.parts.map(part => part.total)).toEqual(['2.200', '2.200'])
  expect(plan.parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['2.000', '2.000'])
  const confirmed = await splitCall(order.orderId, {
    action: 'resplit_unpaid', mode: 'equal', partCount: 2,
    expectedUpdatedAt: first.updatedAt, previewDigest: plan.previewDigest,
  })
  expect(confirmed.status).toBe(200)
  const redistributed = await confirmed.json() as SavedSplit

  const parts = await partsRows(s, order.orderId)
  expect(parts.map(part => ({
    part_no: part.part_no, total: part.total, service_amount: part.service_amount,
  }))).toEqual([
    { part_no: 1, total: '6.600', service_amount: '0.600' },
    { part_no: 2, total: '2.200', service_amount: '0.200' },
    { part_no: 3, total: '2.200', service_amount: '0.200' },
  ])
  expect(parts[0].id).toBe(saved.split.parts[0].id)
  const lines = await partLinesRows(s, order.orderId)
  expect(lines.map(line => line.service_eligible_base)).toEqual(['6.000', '2.000', '2.000'])
  expect(await saleRow(s, first.id)).toMatchObject({ service_amount: '0.600', total: '6.600' })

  const remainingService = parts.slice(1)
    .reduce((sum, part) => sum + toMinor(String(part.service_amount), CURRENCY), BigInt(0))
  expect(remainingService).toBe(toMinor('0.400', CURRENCY))

  const settledPart = redistributed.split.parts[0]
  expect(settledPart).toMatchObject({ partNo: 2, subtotal: '2.000', serviceAmount: '0.200', total: '2.200' })
  const settledResponse = await sellPart(
    s, order, settledPart, redistributed.updatedAt, redistributed.split.allocationDigest,
  )
  expect(settledResponse.status).toBe(200)
  const settled = await settledResponse.json() as SaleResult
  const settledSale = await saleRow(s, settled.id)
  expect(settledSale).toMatchObject({
    restaurant_part_no: 2,
    total: '2.200',
    service_base: '2.000',
    service_amount: '0.200',
  })
  const settledItems = await saleItemRows(s, settled.id)
  expect(settledItems).toContainEqual(expect.objectContaining({
    line_kind: 'goods', service_eligible_base: '2.000', total: '2.000',
  }))
  expect(settledItems).toContainEqual(expect.objectContaining({
    line_kind: 'service_charge', total: '0.200',
  }))
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(toMinor('0.800', CURRENCY))
})

it('merges and resplits unpaid parts while issued service stays fixed (AC-026)', async () => {
  const s = splitScenario()
  const dish = await createDish(s, 'Merge 10', '10.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
  })
  const saved = await confirmSplit(order, { mode: 'equal', partCount: 3 })
  const firstResponse = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest,
  )
  expect(firstResponse.status).toBe(200)
  const first = await firstResponse.json() as SaleResult

  const mergePreviewResponse = await splitCall(order.orderId, {
    action: 'preview', operation: 'merge_unpaid', expectedUpdatedAt: first.updatedAt,
  })
  expect(mergePreviewResponse.status).toBe(200)
  const mergePreview = await mergePreviewResponse.json() as PreviewSplit
  expect(mergePreview.combinedTotal).toBe('11.000')
  expect(mergePreview.parts).toHaveLength(1)
  expect(mergePreview.parts[0]).toMatchObject({
    subtotal: '6.666', serviceAmount: '0.667', total: '7.333',
  })
  const mergedResponse = await splitCall(order.orderId, {
    action: 'merge_unpaid', expectedUpdatedAt: first.updatedAt, previewDigest: mergePreview.previewDigest,
  })
  expect(mergedResponse.status).toBe(200)
  const merged = await mergedResponse.json() as SavedSplit

  const mergedParts = await partsRows(s, order.orderId)
  expect(mergedParts.map(part => ({
    part_no: part.part_no, mode: part.mode, subtotal: part.subtotal,
    service_amount: part.service_amount, total: part.total,
  }))).toEqual([
    { part_no: 1, mode: 'equal', subtotal: '3.334', service_amount: '0.333', total: '3.667' },
    { part_no: 2, mode: 'remaining', subtotal: '6.666', service_amount: '0.667', total: '7.333' },
  ])
  expect(mergedParts[0].id).toBe(saved.split.parts[0].id)
  const mergedLines = await partLinesRows(s, order.orderId)
  expect(mergedLines.map(line => line.service_eligible_base)).toEqual(['3.334', '6.666'])

  const resplitPreviewResponse = await splitCall(order.orderId, {
    action: 'preview', operation: 'resplit_unpaid', mode: 'equal', partCount: 2,
    expectedUpdatedAt: merged.updatedAt,
  })
  expect(resplitPreviewResponse.status).toBe(200)
  const resplitPreview = await resplitPreviewResponse.json() as PreviewSplit
  expect(resplitPreview.combinedTotal).toBe('11.000')
  expect(resplitPreview.parts.map(part => part.serviceAmount)).toEqual(['0.334', '0.333'])
  expect(resplitPreview.parts.map(part => part.total)).toEqual(['3.667', '3.666'])
  const resplitResponse = await splitCall(order.orderId, {
    action: 'resplit_unpaid', mode: 'equal', partCount: 2,
    expectedUpdatedAt: merged.updatedAt, previewDigest: resplitPreview.previewDigest,
  })
  expect(resplitResponse.status).toBe(200)
  const resplit = await resplitResponse.json() as SavedSplit

  const finalParts = await partsRows(s, order.orderId)
  expect(finalParts.map(part => ({
    part_no: part.part_no, service_amount: part.service_amount, total: part.total,
  }))).toEqual([
    { part_no: 1, service_amount: '0.333', total: '3.667' },
    { part_no: 2, service_amount: '0.334', total: '3.667' },
    { part_no: 3, service_amount: '0.333', total: '3.666' },
  ])
  expect(finalParts[0].id).toBe(saved.split.parts[0].id)
  expect(finalParts.map(part => part.id)).not.toContain(mergedParts[1].id)
  // The resplit response carries the newly created parts; the issued part
  // above stays in the database with its fixed service.
  expect(finalParts.slice(1).map(part => part.id)).toEqual(resplit.split.parts.map(part => part.id))
  const finalLines = await partLinesRows(s, order.orderId)
  expect(finalLines.map(line => line.service_eligible_base)).toEqual(['3.334', '3.333', '3.333'])
  expect(await saleRow(s, first.id)).toMatchObject({
    total: '3.667', service_amount: '0.333', service_base: '3.334',
  })
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(toMinor('0.333', CURRENCY))
})

it('refuses stale versions, previous digests and changed totals with the existing conflict codes (AC-027)', async () => {
  const s = splitScenario()
  const food = await createDish(s, 'Stale 6', '6.000')
  const drink = await createDish(s, 'Stale 4', '4.000')
  const order = await createOrder(s, {
    items: [
      { itemId: food.itemId, itemName: food.itemName, unitPrice: '6.000' },
      { itemId: drink.itemId, itemName: drink.itemName, unitPrice: '4.000' },
    ],
  })
  const body = partsOfItems([{ line: order.items[0] }], [{ line: order.items[1] }])
  const plan = await previewSplit(order, body)
  await s.rows(
    `update restaurant_orders set tip_amount='1.000', total='12.000',
       updated_at = updated_at + interval '1 minute' where id=$1`,
    [order.orderId],
  )
  const advancedUpdatedAt = await orderVersion(s, order.orderId)
  const stale = await splitCall(order.orderId, {
    ...body, action: 'confirm', expectedUpdatedAt: order.updatedAt, previewDigest: plan.previewDigest,
  })
  expect(stale.status).toBe(409)
  expect(await stale.json()).toMatchObject({ code: 'CONFLICT' })
  expect(await partsRows(s, order.orderId)).toEqual([])

  const changedPreviewResponse = await splitCall(order.orderId, {
    ...body, action: 'preview', expectedUpdatedAt: advancedUpdatedAt,
  })
  expect(changedPreviewResponse.status).toBe(200)
  const changed = await changedPreviewResponse.json() as PreviewSplit
  expect(changed.previewDigest).not.toBe(plan.previewDigest)
  expect(changed.combinedTotal).toBe('12.000')
  expect(changed.parts.map(part => part.serviceAmount)).toEqual(['0.600', '0.400'])
  expect(changed.parts.map(part => part.tipAmount)).toEqual(['0.600', '0.400'])
  expect(changed.parts.map(part => part.total)).toEqual(['7.200', '4.800'])

  const previousDigest = await splitCall(order.orderId, {
    ...body, action: 'confirm', expectedUpdatedAt: advancedUpdatedAt, previewDigest: plan.previewDigest,
  })
  expect(previousDigest.status).toBe(409)
  expect(await previousDigest.json()).toMatchObject({ error: 'SPLIT_PREVIEW_CHANGED' })
  expect(await partsRows(s, order.orderId)).toEqual([])

  const confirmed = await splitCall(order.orderId, {
    ...body, action: 'confirm', expectedUpdatedAt: advancedUpdatedAt, previewDigest: changed.previewDigest,
  })
  expect(confirmed.status).toBe(200)
  const saved = await confirmed.json() as SavedSplit
  const staleDigestSale = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, '0'.repeat(64),
  )
  expect(staleDigestSale.status).toBe(409)
  expect(await staleDigestSale.json()).toMatchObject({ error: 'SPLIT_CHANGED' })
  expect(await salesCount(s, order.orderId)).toBe(0)
  const staleVersionSale = await sellPart(
    s, order, saved.split.parts[0], advancedUpdatedAt, saved.split.allocationDigest,
  )
  expect(staleVersionSale.status).toBe(409)
  expect(await staleVersionSale.json()).toMatchObject({ code: 'CONFLICT' })

  const other = await createOrder(s, {
    items: [{ itemId: drink.itemId, itemName: drink.itemName, unitPrice: '10.000' }],
  })
  await s.rows(
    `update restaurant_orders set total='11.500', updated_at = updated_at + interval '1 minute' where id=$1`,
    [other.orderId],
  )
  const otherVersion = await orderVersion(s, other.orderId)
  const badTotal = await splitCall(other.orderId, {
    mode: 'equal', partCount: 2, action: 'preview', expectedUpdatedAt: otherVersion,
  })
  expect(badTotal.status).toBe(409)
  expect(await badTotal.json()).toMatchObject({ error: 'SPLIT_TOTAL_CHANGED' })
})

it('refuses removal during an active split, then keeps the accepted removal across undo and redistribution (AC-028, AC-060)', async () => {
  const s = splitScenario()
  const dish = await createDish(s, 'Removed 10', '10.000')
  let order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
  })
  const splitBody = { mode: 'equal' as const, partCount: 2 }
  const firstSplit = await confirmSplit(order, splitBody)
  expect((await partsRows(s, order.orderId)).map(part => part.total)).toEqual(['5.500', '5.500'])

  const blocked = await removeCall(order.orderId, {
    expectedUpdatedAt: firstSplit.updatedAt, reason: 'Guest complaint',
  })
  expect(blocked.status).toBe(409)
  expect(await blocked.json()).toMatchObject({ code: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
  expect(await orderServiceRow(s, order.orderId)).toMatchObject({
    service_amount: '1.000', service_removal_id: null, total: '11.000',
  })
  expect(await removalActivityCount(s, order.orderId)).toBe(0)

  const undone = await splitCall(order.orderId, {
    action: 'undo', expectedUpdatedAt: firstSplit.updatedAt,
  })
  expect(undone.status).toBe(200)
  const afterUndo = await undone.json() as { updatedAt: string; split: null }
  expect(afterUndo.split).toBeNull()
  expect(await partsRows(s, order.orderId)).toEqual([])

  const removal = await removeCall(order.orderId, {
    expectedUpdatedAt: afterUndo.updatedAt, reason: 'Guest complaint',
  })
  expect(removal.status).toBe(200)
  const removed = await removal.json() as RemovalResult
  expect(removed).toMatchObject({
    serviceCharge: { base: '10.000', amount: '0.000', removed: true },
    total: '10.000',
  })
  const removalId = removed.serviceCharge.removalId
  order = {
    ...order,
    updatedAt: removed.updatedAt,
    serviceAmount: '0.000',
    serviceRemovalId: removalId,
    total: removed.total,
  }
  expect(await removalActivityCount(s, order.orderId)).toBe(1)
  const removedAtBefore = (await orderServiceRow(s, order.orderId)).removed_at

  const first = await confirmSplit(order, splitBody)
  expect(first.split.parts.map(part => part.serviceAmount)).toEqual(['0.000', '0.000'])
  expect(first.split.parts.map(part => part.total)).toEqual(['5.000', '5.000'])
  expect(first.split.parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['5.000', '5.000'])
  const firstParts = await partsRows(s, order.orderId)
  expect(firstParts.map(part => part.service_amount)).toEqual(['0.000', '0.000'])
  expect(firstParts.map(part => part.total)).toEqual(['5.000', '5.000'])
  const firstLines = await partLinesRows(s, order.orderId)
  expect(firstLines.map(line => line.service_eligible_base)).toEqual(['5.000', '5.000'])

  const undoAgain = await splitCall(order.orderId, {
    action: 'undo', expectedUpdatedAt: first.updatedAt,
  })
  expect(undoAgain.status).toBe(200)
  const afterSecondUndo = await undoAgain.json() as { updatedAt: string; split: null }
  expect(afterSecondUndo.split).toBeNull()
  const preserved = await orderServiceRow(s, order.orderId)
  expect(preserved).toMatchObject({
    service_amount: '0.000',
    service_removed_amount: '1.000',
    service_removal_id: removalId,
    removed_at: removedAtBefore,
  })
  expect(await removalActivityCount(s, order.orderId)).toBe(1)

  const redistributed = await confirmSplit(order, { mode: 'equal', partCount: 3 }, afterSecondUndo.updatedAt)
  expect(redistributed.split.parts.map(part => part.serviceAmount)).toEqual(['0.000', '0.000', '0.000'])
  expect(redistributed.split.parts.map(part => part.total)).toEqual(['3.334', '3.333', '3.333'])

  const wrongRemoval = await sellPart(
    s, order, redistributed.split.parts[0], redistributed.updatedAt, redistributed.split.allocationDigest,
    { serviceRemovalId: crypto.randomUUID() },
  )
  expect(wrongRemoval.status).toBe(409)
  expect(await wrongRemoval.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
  expect(await salesCount(s, order.orderId)).toBe(0)

  let version = redistributed.updatedAt
  const settledTotals: string[] = []
  for (const [index, part] of redistributed.split.parts.entries()) {
    const response = await sellPart(
      s, order, part, version, redistributed.split.allocationDigest,
    )
    expect(response.status).toBe(200)
    const receipt = await response.json() as SaleResult
    expect(receipt.unsettledPartCount).toBe(2 - index)
    version = receipt.updatedAt
    settledTotals.push(part.total)
    const sale = await saleRow(s, receipt.id)
    expect(sale).toMatchObject({
      total: part.total,
      service_base: part.subtotal,
      service_amount: '0.000',
      service_removal_id: removalId,
    })
    expect(String(sale.service_policy_revision)).toBe('1')
    expect(Number(sale.service_rate_bps)).toBe(1000)
    const items = await saleItemRows(s, receipt.id)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      line_kind: 'goods',
      service_eligible_base: part.subtotal,
      total: part.subtotal,
      item_id: dish.itemId,
      restaurant_order_item_id: part.lines[0].restaurantOrderItemId,
    })
    expect(receiptEvidence(sale)).toMatchObject({
      servicePolicyRevision: 1,
      serviceRateBps: 1000,
      serviceBase: part.subtotal,
      serviceAmount: '0.000',
      serviceRemovalId: removalId,
      lines: [expect.objectContaining({ serviceEligibleBase: part.subtotal })],
    })
  }
  const serviceLines = await s.rows(
    `select i.id from sale_items i join sales s on s.id=i.sale_id
     where s.restaurant_order_id=$1 and i.line_kind='service_charge'`,
    [order.orderId],
  )
  expect(serviceLines).toEqual([])
  expect(await salesCount(s, order.orderId)).toBe(3)
  expect(settledTotals).toEqual(['3.334', '3.333', '3.333'])
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(BigInt(0))
  expect(await removalActivityCount(s, order.orderId)).toBe(1)
})

it('refuses removal once a part invoice has issued and keeps both shares fixed (AC-061)', async () => {
  const s = splitScenario()
  const food = await createDish(s, 'Paid 6', '6.000')
  const drink = await createDish(s, 'Paid 4', '4.000')
  const order = await createOrder(s, {
    items: [
      { itemId: food.itemId, itemName: food.itemName, unitPrice: '6.000' },
      { itemId: drink.itemId, itemName: drink.itemName, unitPrice: '4.000' },
    ],
  })
  const body = partsOfItems([{ line: order.items[0] }], [{ line: order.items[1] }])
  const saved = await confirmSplit(order, body)
  const firstResponse = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest,
  )
  expect(firstResponse.status).toBe(200)
  const receipt = await firstResponse.json() as SaleResult

  const blocked = await removeCall(order.orderId, {
    expectedUpdatedAt: receipt.updatedAt, reason: 'Guest complaint',
  })
  expect(blocked.status).toBe(409)
  expect(await blocked.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })
  const parts = await partsRows(s, order.orderId)
  expect(parts.map(part => ({
    total: part.total, service_amount: part.service_amount,
  }))).toEqual([
    { total: '6.600', service_amount: '0.600' },
    { total: '4.400', service_amount: '0.400' },
  ])
  expect(await saleRow(s, receipt.id)).toMatchObject({
    total: '6.600', service_amount: '0.600', service_base: '6.000',
  })
  expect(await orderServiceRow(s, order.orderId)).toMatchObject({
    service_amount: '1.000', service_removal_id: null, total: '11.000',
  })
  expect(await removalActivityCount(s, order.orderId)).toBe(0)
})

it('keeps a legacy bill without a service snapshot on the null shape and refuses service overrides', async () => {
  const s = splitScenario()
  const food = await createDish(s, 'Legacy 6', '6.000')
  const drink = await createDish(s, 'Legacy 4', '4.000')
  const order = await createOrder(s, {
    items: [
      { itemId: food.itemId, itemName: food.itemName, unitPrice: '6.000' },
      { itemId: drink.itemId, itemName: drink.itemName, unitPrice: '4.000' },
    ],
    snapshot: false,
  })
  expect(await orderServiceRow(s, order.orderId)).toMatchObject({
    service_policy_revision: null,
    service_rate_bps: null,
    service_base: null,
    service_amount: null,
    service_currency: null,
    total: '10.000',
  })
  const body = partsOfItems([{ line: order.items[0] }], [{ line: order.items[1] }])
  const preview = await previewSplit(order, body)
  expect(preview.combinedTotal).toBe('10.000')
  expect('serviceAmount' in preview.parts[0]).toBe(false)
  expect(preview.parts.map(part => part.total)).toEqual(['6.000', '4.000'])
  const saved = await confirmSplit(order, body)
  expect('serviceAmount' in saved.split.parts[0]).toBe(false)
  const parts = await partsRows(s, order.orderId)
  expect(parts.map(part => part.service_amount)).toEqual([null, null])
  const lines = await partLinesRows(s, order.orderId)
  expect(lines.map(line => line.service_eligible_base)).toEqual([null, null])

  const firstResponse = await sellPart(
    s, order, saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest,
  )
  expect(firstResponse.status).toBe(200)
  const receipt = await firstResponse.json() as SaleResult
  const sale = await saleRow(s, receipt.id)
  expect(sale).toMatchObject({
    total: '6.000',
    service_policy_revision: null,
    service_rate_bps: null,
    service_base: null,
    service_amount: null,
    service_removal_id: null,
  })
  const items = await saleItemRows(s, receipt.id)
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({
    line_kind: null, service_eligible_base: null, item_id: food.itemId, total: '6.000',
  })

  const ineligible = await sellPart(
    s, order, saved.split.parts[1], receipt.updatedAt, saved.split.allocationDigest,
    { serviceAmount: '0.100' },
  )
  expect(ineligible.status).toBe(400)
  expect(await ineligible.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
  const zeroSubmitted = await sellPart(
    s, order, saved.split.parts[1], receipt.updatedAt, saved.split.allocationDigest,
    { serviceAmount: '0.000' },
  )
  expect(zeroSubmitted.status).toBe(409)
  expect(await zeroSubmitted.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
  const baseSubmitted = await sellPart(
    s, order, saved.split.parts[1], receipt.updatedAt, saved.split.allocationDigest,
    { serviceBase: '4.000' },
  )
  expect(baseSubmitted.status).toBe(409)
  expect(await baseSubmitted.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
  expect(await salesCount(s, order.orderId)).toBe(1)

  const secondResponse = await sellPart(
    s, order, saved.split.parts[1], receipt.updatedAt, saved.split.allocationDigest,
  )
  expect(secondResponse.status).toBe(200)
  const second = await secondResponse.json() as SaleResult
  expect(second.unsettledPartCount).toBe(0)
  const secondSale = await saleRow(s, second.id)
  expect(secondSale).toMatchObject({
    total: '4.000',
    service_policy_revision: null,
    service_rate_bps: null,
    service_base: null,
    service_amount: null,
    service_removal_id: null,
  })
  const secondItems = await saleItemRows(s, second.id)
  expect(secondItems).toHaveLength(1)
  expect(secondItems[0]).toMatchObject({
    line_kind: null, service_eligible_base: null, item_id: drink.itemId, total: '4.000',
  })
  expect(await invoiceServiceMinor(s, order.orderId)).toBe(BigInt(0))
})
