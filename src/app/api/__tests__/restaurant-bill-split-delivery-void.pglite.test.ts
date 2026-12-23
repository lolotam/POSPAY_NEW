/** @jest-environment node */
import { NextRequest } from 'next/server'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import { PUT as voidSale } from '../sales/[id]/route'
import { GET as runningBills } from '../restaurant-orders/route'

type Query = (sql: string, args?: unknown[]) => Promise<Record<string, unknown>[]>

/** A part of a bill, with the lines that belong to it. */
type SplitPart = {
  id: string
  partNo: number
  subtotal: string
  total: string
  deliveryFee: string
  lines: Array<{
    id: string
    restaurantOrderItemId: string
    grossAmount: string
    quantityNumerator: string
    quantityDenominator: string
  }>
}

function request(path: string, method = 'GET', data?: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: data && JSON.stringify(data),
  })
}

async function read(response: Response) {
  expect(response.status).toBe(200)
  return response.json()
}

/**
 * A delivery bill of 2.000 with a fee of 0.500, split into two parts of
 * 1.000. The fee of the delivery is split with the parts: every part carries
 * 0.250 of it.
 */
async function deliveryBill(fee = '0.500') {
  const scenario = await freshSplitScenario(false, fee)
  const { rows, t7 } = scenario
  await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [t7.order.id, t7.sources[0].id])
  await rows('update restaurant_order_items set unit_price=1.000, quantity=2 where id=$1', [t7.sources[0].id])
  await rows('update restaurant_orders set subtotal=2.000, total=2.000 where id=$1', [t7.order.id])
  Object.assign(t7.sources[0], { unitPrice: '1.000', quantity: 2 })
  t7.sources.splice(1)
  return scenario
}

/**
 * A delivery bill of two units of a serial numbered item, split into two
 * parts of one unit each. Every part needs a serial number of its own.
 */
async function serialBill() {
  const scenario = await freshSplitScenario(false, '0.500')
  const { rows, t7, f } = scenario
  await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [t7.order.id, t7.sources[0].id])
  await rows('update restaurant_order_items set item_id=$1, item_name=$2, unit_price=1.000, quantity=2 where id=$3',
    [f.serialized.id, f.serialized.name, t7.sources[0].id])
  await rows('update restaurant_orders set subtotal=2.000, total=2.000 where id=$1', [t7.order.id])
  await rows('update warehouse_stock set current_stock=2.000, reserved_stock=0.000 where item_id=$1', [f.serialized.id])
  Object.assign(t7.sources[0], { itemId: f.serialized.id, itemName: f.serialized.name, unitPrice: '1.000', quantity: 2 })
  t7.sources.splice(1)
  return scenario
}

/** The version of the order and the digest of its allocation. */
async function orderState(rows: Query, orderId: string) {
  const [row] = await rows(
    `select to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at, split_allocation_digest
      from restaurant_orders where id=$1`, [orderId])
  return { updatedAt: new Date(String(row.updated_at)).toISOString(), digest: String(row.split_allocation_digest) }
}

/** The parts of the bill, with their lines. */
async function partRows(rows: Query, orderId: string) {
  const parts = await rows(
    'select id, part_no, mode, subtotal, total, delivery_fee from restaurant_bill_parts where order_id=$1 order by part_no',
    [orderId])
  const lines = await rows(
    'select id, part_id, restaurant_order_item_id, gross_amount, quantity_numerator, quantity_denominator'
    + ' from restaurant_bill_part_lines where order_id=$1 order by id', [orderId])
  return parts.map(part => ({
    id: String(part.id),
    part_no: Number(part.part_no),
    mode: String(part.mode),
    subtotal: String(part.subtotal),
    total: String(part.total),
    delivery_fee: String(part.delivery_fee),
    lines: lines.filter(line => line.part_id === part.id),
  }))
}

/** The parts of the bill that are not settled yet: the count of the summary. */
async function unsettledCount(rows: Query, orderId: string) {
  const [row] = await rows(
    `select count(*)::int as count from restaurant_bill_parts p where p.order_id=$1
      and not exists (select 1 from sales s where s.tenant_id=p.tenant_id and s.restaurant_bill_part_id=p.id
        and s.is_return=false)`, [orderId])
  return Number(row.count)
}

/** The parts of the bill that are not settled yet, with their money. */
async function unsettledParts(rows: Query, orderId: string) {
  return rows(
    `select p.id, p.total, p.delivery_fee from restaurant_bill_parts p where p.order_id=$1
      and not exists (select 1 from sales s where s.tenant_id=p.tenant_id and s.restaurant_bill_part_id=p.id
        and s.is_return=false) order by p.part_no`, [orderId])
}

/** The parts of the confirmed split of the bill. */
async function confirmedSplit(confirm: (customerId?: string, count?: number) => Promise<{
  saved: { updatedAt: string; split: { allocationDigest: string; parts: SplitPart[] } }
}>) {
  const { saved } = await confirm(undefined, 2)
  return saved as unknown as { updatedAt: string; split: { allocationDigest: string; parts: SplitPart[] } }
}

/** The body of a part, with the serial numbers of its lines. */
function withSerials(body: object, serialNumberIds: string[]) {
  const typed = body as unknown as { cartItems: Array<Record<string, unknown>> }
  return { ...typed, cartItems: typed.cartItems.map(line => ({ ...line, serialNumberIds })) }
}

it('replaces a voided delivery part and settles the bill again', async () => {
  const { t7, rows, confirm, partBody, sale } = await deliveryBill()
  const orderId = t7.order.id
  const saved = await confirmedSplit(confirm)
  const [first, second] = saved.split.parts
  expect([first.total, first.deliveryFee]).toEqual(['1.250', '0.250'])
  expect([second.total, second.deliveryFee]).toEqual(['1.250', '0.250'])

  const invoice = await read(await sale(partBody(first, saved.updatedAt, saved.split.allocationDigest)))
  expect(invoice.total).toBe('1.250')

  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)

  // The voided part stays in the history of the bill and the part that
  // replaces it is written in the same transaction.
  const parts = await partRows(rows, orderId)
  expect(parts).toHaveLength(3)
  expect(parts[0].id).toBe(first.id)
  expect(parts[2].total).toBe('1.250')
  expect(parts[2].delivery_fee).toBe('0.250')
  const replacementItems = parts[2].lines.map(line => line.restaurant_order_item_id)
  const voidedItems = parts[0].lines.map(line => line.restaurant_order_item_id)
  expect(replacementItems).toEqual(voidedItems)
  expect(await rows('select status from sales where id=$1', [invoice.id])).toEqual([{ status: 'void' }])

  // The fee of the voided part moves to the part that replaces it: the voided
  // part keeps the fee it carried, because it is the history of the bill.
  expect(parts[0].delivery_fee).toBe('0.250')
  expect(parts[2].delivery_fee).toBe('0.250')
  expect(parts[2].total).toBe(parts[0].total)

  // The fee of the delivery is counted once: the voided invoice is not live.
  const [live] = await rows(
    `select sum(delivery_fee_charged) as fee from sales
      where restaurant_order_id=$1 and status<>'void' and is_return=false`, [orderId])
  expect(live.fee).toBeNull()
  const [voidedFee] = await rows('select delivery_fee_charged from sales where id=$1', [invoice.id])
  expect(voidedFee.delivery_fee_charged).toBe('0.250')

  // The summary of the running bills shows the new part as unsettled and the
  // voided part as neither unsettled nor payable.
  const summary = await read(await runningBills(request('restaurant-orders?running=true')))
  const row = summary.data.find((entry: { id: string }) => entry.id === orderId)
  expect(row.splitSummary).toEqual({ protected: false, partCount: 3, unsettledPartCount: 2 })
  expect(await unsettledCount(rows, orderId)).toBe(2)

  // The new part is collected with the digest the void wrote.
  const state = await orderState(rows, orderId)
  expect(state.digest).not.toBe(saved.split.allocationDigest)
  const replacement = parts[2]
  const replacementBody = partBody({
    id: replacement.id, subtotal: replacement.subtotal, total: replacement.total,
    lines: replacement.lines.map(line => ({
      id: String(line.id), restaurantOrderItemId: String(line.restaurant_order_item_id),
      grossAmount: String(line.gross_amount), quantityNumerator: String(line.quantity_numerator),
      quantityDenominator: String(line.quantity_denominator),
    })),
  }, state.updatedAt, state.digest)
  const replacementInvoice = await read(await sale(replacementBody))
  expect(replacementInvoice.total).toBe('1.250')
  expect(replacementInvoice.restaurantBillPartId).toBe(replacement.id)

  // The other part is collected as well: the bill is settled.
  const afterReplacement = await orderState(rows, orderId)
  const secondBody = partBody({
    id: second.id, subtotal: second.subtotal, total: second.total,
    lines: second.lines.map(line => ({
      id: line.id, restaurantOrderItemId: line.restaurantOrderItemId,
      grossAmount: line.grossAmount, quantityNumerator: line.quantityNumerator,
      quantityDenominator: line.quantityDenominator,
    })),
  }, afterReplacement.updatedAt, afterReplacement.digest)
  await read(await sale(secondBody))

  // The live part sales and the parts that are not settled add up to the bill.
  const [liveSale] = await rows(
    `select sum(total) as total, sum(delivery_fee_charged) as fee from sales
      where restaurant_order_id=$1 and status<>'void' and is_return=false`, [orderId])
  expect(liveSale.total).toBe('2.500')
  expect(liveSale.fee).toBe('0.500')
  expect(await unsettledCount(rows, orderId)).toBe(0)
  expect(await rows('select status from restaurant_orders where id=$1', [orderId]))
    .toEqual([{ status: 'completed' }])
}, 120000)

it('writes one replacement part when the void of the same invoice is repeated', async () => {
  const { t7, rows, confirm, partBody, sale } = await deliveryBill()
  const orderId = t7.order.id
  const saved = await confirmedSplit(confirm)
  const invoice = await read(await sale(
    partBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest)))

  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)
  expect(await partRows(rows, orderId)).toHaveLength(3)

  // The same void again changes nothing: the invoice is void, so no second
  // part is written.
  const again = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(again.status).toBe(400)
  expect(await again.json()).toMatchObject({ issue: { code: 'SALE_ALREADY_VOIDED' } })
  const parts = await partRows(rows, orderId)
  expect(parts).toHaveLength(3)
  expect(parts.filter(part => part.mode === 'remaining')).toHaveLength(1)
  expect(await unsettledCount(rows, orderId)).toBe(2)
}, 120000)

it('reopens a completed order when the invoice of one of its parts is voided', async () => {
  const { t7, rows, confirm, partBody, sale } = await deliveryBill()
  const orderId = t7.order.id
  const saved = await confirmedSplit(confirm)
  const [first, second] = saved.split.parts

  // Both parts are collected: the order is settled and it is not a running
  // bill any more.
  const invoice = await read(await sale(partBody(first, saved.updatedAt, saved.split.allocationDigest)))
  const afterFirst = await orderState(rows, orderId)
  await read(await sale(partBody(second, afterFirst.updatedAt, afterFirst.digest)))
  expect(await rows('select status from restaurant_orders where id=$1', [orderId]))
    .toEqual([{ status: 'completed' }])

  // The void writes the part that replaces the voided one, so the order owes
  // that money again: it goes back to the state the drawer settles from.
  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)
  expect(await rows('select status from restaurant_orders where id=$1', [orderId]))
    .toEqual([{ status: 'closed' }])

  // The order is a running bill again, with the part that replaces the voided
  // one as the part that is not settled.
  const summary = await read(await runningBills(request('restaurant-orders?running=true')))
  const row = summary.data.find((entry: { id: string }) => entry.id === orderId)
  expect(row.splitSummary).toEqual({ protected: false, partCount: 3, unsettledPartCount: 1 })

  // The part that replaces the voided one is collected: the order is settled
  // again.
  const parts = await partRows(rows, orderId)
  const replacement = parts[2]
  const state = await orderState(rows, orderId)
  const replacementInvoice = await read(await sale(partBody({
    id: replacement.id, subtotal: replacement.subtotal, total: replacement.total,
    lines: replacement.lines.map(line => ({
      id: String(line.id), restaurantOrderItemId: String(line.restaurant_order_item_id),
      grossAmount: String(line.gross_amount), quantityNumerator: String(line.quantity_numerator),
      quantityDenominator: String(line.quantity_denominator),
    })),
  }, state.updatedAt, state.digest)))
  expect(replacementInvoice.total).toBe('1.250')
  expect(await rows('select status from restaurant_orders where id=$1', [orderId]))
    .toEqual([{ status: 'completed' }])
  expect(await unsettledCount(rows, orderId)).toBe(0)
}, 120000)

it('shares the delivery fee of the bill among the parts that are not settled after a void', async () => {
  const { t7, rows, confirm, partBody, sale, order } = await deliveryBill()
  const orderId = t7.order.id
  const saved = await confirmedSplit(confirm)
  const invoice = await read(await sale(
    partBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest)))
  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)

  // The fee of the voided part is not live any more: the whole fee of the
  // delivery is shared by the two parts that are not settled.
  const state = await orderState(rows, orderId)
  const raised = await order({ expectedUpdatedAt: state.updatedAt, deliveryFee: '0.800' })
  expect(raised.status).toBe(200)
  const raisedParts = await unsettledParts(rows, orderId)
  expect(raisedParts.map(part => [String(part.delivery_fee), String(part.total)])).toEqual([
    ['0.400', '1.400'], ['0.400', '1.400'],
  ])

  // The parts that are not settled and the live invoices add up to the bill
  // with its delivery: 1.400 + 1.400 = 2.000 + 0.800.
  const [live] = await rows(
    `select coalesce(sum(total),0) as total from sales
      where restaurant_order_id=$1 and status<>'void' and is_return=false`, [orderId])
  expect(Number(live.total) + raisedParts.reduce((sum, part) => sum + Number(part.total), 0)).toBeCloseTo(2.800, 3)

  // The fee can be lowered as well: the fee of the voided part is never
  // counted twice.
  const afterRaise = await orderState(rows, orderId)
  const lowered = await order({ expectedUpdatedAt: afterRaise.updatedAt, deliveryFee: '0.200' })
  expect(lowered.status).toBe(200)
  const loweredParts = await unsettledParts(rows, orderId)
  expect(loweredParts.map(part => [String(part.delivery_fee), String(part.total)])).toEqual([
    ['0.100', '1.100'], ['0.100', '1.100'],
  ])
}, 120000)

it('refuses the void of the invoice of a part of a table bill', async () => {
  const { t7, rows, confirm, partBody, sale } = await freshSplitScenario()
  const orderId = t7.order.id
  const saved = await confirmedSplit(confirm)
  const invoice = await read(await sale(
    partBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest)))

  // A part of a table bill is not voided: the table owns the money of the
  // bill and no part replaces the voided one.
  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(409)
  expect(await voided.json()).toMatchObject({ error: 'SPLIT_VOID' })
  expect(await partRows(rows, orderId)).toHaveLength(2)
  expect(await rows('select status from sales where id=$1', [invoice.id])).toEqual([{ status: 'completed' }])
}, 120000)

it('does not price the bill again when the invoice of a part is voided', async () => {
  const { t7, rows, confirm, sale, f } = await deliveryBill()
  const orderId = t7.order.id
  const customer = f.unlimited
  const { saved, body } = await confirm(customer.id, 2)
  const invoice = await read(await sale(body))

  // The customer of the bill is archived after the invoice was issued: the
  // void of the part does not read the customer again, because the money of
  // the invoice is the money the invoice carries.
  await rows('update customers set archived_at=now(), archived_by=(select u.id from users u where u.tenant_id=customers.tenant_id limit 1) where id=$1', [customer.id])
  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)
  const parts = await partRows(rows, orderId)
  expect(parts).toHaveLength(3)
  expect(parts[2].total).toBe('1.250')
  expect(saved.split.allocationDigest).toBeTruthy()
}, 120000)

it('collects the part that replaces a voided part with the serial number the void handed back', async () => {
  const { t7, rows, confirm, partBody, sale, f } = await serialBill()
  const orderId = t7.order.id
  const secondSerial = crypto.randomUUID()
  await rows(
    `insert into item_serial_numbers(id, tenant_id, warehouse_id, item_id, serial_number, status)
      values($1,$2,$3,$4,'SPLIT-002','available')`,
    [secondSerial, f.a.tenantId, f.a1.warehouseId, f.serialized.id])
  const saved = await confirmedSplit(confirm)
  const [first, second] = saved.split.parts

  // The first part is collected with the first serial number of the item.
  const invoice = await read(await sale(
    withSerials(partBody(first, saved.updatedAt, saved.split.allocationDigest), [f.serial.id])))
  expect(invoice.total).toBe('1.250')

  // The void of the part hands the serial number back to the split: it is
  // reserved again for the part that replaces the voided one.
  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)
  const [serial] = await rows('select status from item_serial_numbers where id=$1', [f.serial.id])
  expect(serial.status).toBe('reserved')
  const [stock] = await rows('select reserved_stock from warehouse_stock where item_id=$1', [f.serialized.id])
  expect(String(stock.reserved_stock)).toBe('2.000')

  // The part that replaces the voided one is collected with the serial number
  // the void handed back.
  const parts = await partRows(rows, orderId)
  const replacement = parts[2]
  const state = await orderState(rows, orderId)
  const replacementInvoice = await read(await sale(withSerials(partBody({
    id: replacement.id, subtotal: replacement.subtotal, total: replacement.total,
    lines: replacement.lines.map(line => ({
      id: String(line.id), restaurantOrderItemId: String(line.restaurant_order_item_id),
      grossAmount: String(line.gross_amount), quantityNumerator: String(line.quantity_numerator),
      quantityDenominator: String(line.quantity_denominator),
    })),
  }, state.updatedAt, state.digest), [f.serial.id])))
  expect(replacementInvoice.total).toBe('1.250')

  // The sibling part keeps the serial number of its own: the bill is settled
  // and nothing is reserved any more.
  const afterReplacement = await orderState(rows, orderId)
  await read(await sale(withSerials(partBody(second, afterReplacement.updatedAt, afterReplacement.digest),
    [secondSerial])))
  const [reserved] = await rows('select reserved_stock from warehouse_stock where item_id=$1', [f.serialized.id])
  expect(String(reserved.reserved_stock)).toBe('0.000')
  expect(await unsettledCount(rows, orderId)).toBe(0)
}, 120000)

/**
 * The unit of a paid part goes back to the stock and another split reserves
 * it. The ledger of the reservations is written directly, because the flows
 * of the app never hand a reserved unit to another split on their own: the
 * ledger is the record of what happened to the unit, and the split reads it.
 */
it('does not take the unit that another split reserved after the void of a paid part', async () => {
  const scenario = await freshSplitScenario(false, '0.500')
  const { rows, t7, confirm, partBody, sale, f } = scenario
  const orderId = t7.order.id

  // A bill of one unit of a serial numbered item, split into two parts.
  await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [orderId, t7.sources[0].id])
  await rows('update restaurant_order_items set item_id=$1, item_name=$2, unit_price=1.000, quantity=1 where id=$3',
    [f.serialized.id, f.serialized.name, t7.sources[0].id])
  await rows('update restaurant_orders set subtotal=1.000, total=1.000 where id=$1', [orderId])
  await rows('update warehouse_stock set current_stock=2.000, reserved_stock=0.000 where item_id=$1', [f.serialized.id])
  Object.assign(t7.sources[0], { itemId: f.serialized.id, itemName: f.serialized.name, unitPrice: '1.000', quantity: 1 })
  t7.sources.splice(1)

  // The unit of this bill is its own: the unit of the fixture belongs to the
  // other tests of the file.
  const unit = crypto.randomUUID()
  await rows(
    `insert into item_serial_numbers(id, tenant_id, warehouse_id, item_id, serial_number, status)
      values($1,$2,$3,$4,'SPLIT-003','available')`,
    [unit, f.a.tenantId, f.a1.warehouseId, f.serialized.id])

  const saved = await confirmedSplit(confirm)
  const postings = await rows(
    'select part_id, posting_quantity from restaurant_bill_part_lines where order_id=$1', [orderId])
  // A unit cannot be shared between two parts: the part that carries it is
  // the one that is collected.
  const withUnit = saved.split.parts.find(part => postings.some(
    line => line.part_id === part.id && Number(line.posting_quantity) === 1))!

  // The part that carries the unit is collected with it.
  const invoice = await read(await sale(
    withSerials(partBody(withUnit, saved.updatedAt, saved.split.allocationDigest), [unit])))
  expect(invoice.total).toBe('0.750')

  // The void of the part hands the unit back to the split: it is reserved
  // again for the part that replaces the voided one.
  const voided = await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })
  expect(voided.status).toBe(200)
  expect(await rows('select status from item_serial_numbers where id=$1', [unit]))
    .toEqual([{ status: 'reserved' }])

  // The unit goes back to the stock and another split of another bill
  // reserves it: the last movement of the unit belongs to that other split.
  const otherOrder = crypto.randomUUID()
  const otherSource = crypto.randomUUID()
  await rows(
    `insert into restaurant_orders(id, tenant_id, branch_id, order_no, status, order_type, subtotal, total, updated_at)
      values($1,$2,$3,$4,'open','delivery',1.000,1.000,now())`,
    [otherOrder, f.a.tenantId, f.a1.branchId, otherOrder])
  await rows(
    `insert into restaurant_order_items(id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
      values($1,$2,$3,$4,$5,1,1.000)`,
    [otherSource, f.a.tenantId, otherOrder, f.serialized.id, f.serialized.name])
  await rows(
    `insert into serial_number_movements(tenant_id, serial_number_id, from_status, to_status,
        to_warehouse_id, reference_type, reference_id, changed_by, notes, created_at)
      values($1,$2,'reserved','available',$3,'split_reservation',$4,$5,'the unit went back to the stock',now()+interval '1 second')`,
    [f.a.tenantId, unit, f.a1.warehouseId, t7.sources[0].id, f.cashier])
  await rows(
    `insert into serial_number_movements(tenant_id, serial_number_id, from_status, to_status,
        to_warehouse_id, reference_type, reference_id, changed_by, notes, created_at)
      values($1,$2,'available','reserved',$3,'split_reservation',$4,$5,'reserved by another split',now()+interval '2 seconds')`,
    [f.a.tenantId, unit, f.a1.warehouseId, otherSource, f.cashier])

  // The part that replaces the voided one is collected: the unit of the other
  // split is not the unit of this split, so the collection is refused.
  const parts = await partRows(rows, orderId)
  const replacement = parts[2]
  const state = await orderState(rows, orderId)
  const replacementBody = partBody({
    id: replacement.id, subtotal: replacement.subtotal, total: replacement.total,
    lines: replacement.lines.map(line => ({
      id: String(line.id), restaurantOrderItemId: String(line.restaurant_order_item_id),
      grossAmount: String(line.gross_amount), quantityNumerator: String(line.quantity_numerator),
      quantityDenominator: String(line.quantity_denominator),
    })),
  }, state.updatedAt, state.digest)

  const refused = await sale(withSerials(replacementBody, [unit]))
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({ issue: { code: 'SPLIT_SERIAL_UNAVAILABLE' } })

  // The unit of the other split is untouched: it was not sold, and nothing
  // was written for the part.
  expect(await rows('select status from item_serial_numbers where id=$1', [unit]))
    .toEqual([{ status: 'reserved' }])
  expect(await rows('select id from sales where restaurant_bill_part_id=$1', [replacement.id])).toEqual([])
  const [stock] = await rows('select reserved_stock from warehouse_stock where item_id=$1', [f.serialized.id])
  expect(String(stock.reserved_stock)).toBe('1.000')
}, 120000)
