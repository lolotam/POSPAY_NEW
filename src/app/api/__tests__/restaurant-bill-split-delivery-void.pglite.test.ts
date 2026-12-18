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

/** The version of the order and the digest of its allocation. */
async function orderState(rows: Query, orderId: string) {
  const [row] = await rows(
    `select to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.MS') as updated_at, split_allocation_digest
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

/** The parts of the confirmed split of the bill. */
async function confirmedSplit(confirm: (customerId?: string, count?: number) => Promise<{
  saved: { updatedAt: string; split: { allocationDigest: string; parts: SplitPart[] } }
}>) {
  const { saved } = await confirm(undefined, 2)
  return saved as unknown as { updatedAt: string; split: { allocationDigest: string; parts: SplitPart[] } }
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
  const [live] = await rows(
    `select sum(total) as total, sum(delivery_fee_charged) as fee from sales
      where restaurant_order_id=$1 and status<>'void' and is_return=false`, [orderId])
  expect(live.total).toBe('2.500')
  expect(live.fee).toBe('0.500')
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

it('moves the fee of the voided part to the part that replaces it', async () => {
  const { t7, rows, confirm, partBody, sale } = await deliveryBill()
  const orderId = t7.order.id
  const saved = await confirmedSplit(confirm)
  const invoice = await read(await sale(
    partBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest)))
  expect(invoice.deliveryFeeCharged).toBe('0.250')

  await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: invoice.id }),
  })

  const parts = await partRows(rows, orderId)
  // The voided part keeps the fee it carried: it is the history of the bill.
  expect(parts[0].delivery_fee).toBe('0.250')
  // The part that replaces it carries the same fee.
  expect(parts[2].delivery_fee).toBe('0.250')
  expect(parts[2].total).toBe(parts[0].total)

  // The fee of the delivery is counted once: the voided invoice is not live.
  const [live] = await rows(
    `select sum(delivery_fee_charged) as fee from sales
      where restaurant_order_id=$1 and status<>'void' and is_return=false`, [orderId])
  expect(live.fee).toBeNull()
  const [voided] = await rows('select delivery_fee_charged from sales where id=$1', [invoice.id])
  expect(voided.delivery_fee_charged).toBe('0.250')
}, 120000)
