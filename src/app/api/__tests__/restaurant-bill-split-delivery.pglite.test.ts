/** @jest-environment node */
import { NextRequest } from 'next/server'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import { createRestaurantQueue } from '@/lib/pos/restaurant-queue'
import { PUT as updateOrder } from '../restaurant-orders/[id]/route'

async function expectDeliveryFeeConflict(response: Response) {
  const code = 'SPLIT_DELIVERY_FEE'
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code, error: code, issue: { code } })
}

it('refuses to set a delivery fee on an active split through PUT and POS', async () => {
  const { confirm, order, rows } = await freshSplitScenario()
  const { saved, body } = await confirm(undefined, 2)
  const id = body.restaurantOrderId
  const fields = { orderType: 'delivery', deliveryFee: '0.750', deliveryPhone: '55512345' }
  await expectDeliveryFeeConflict(await order({ ...fields, expectedUpdatedAt: saved.updatedAt }))

  const fetchOrder = jest.fn(async (path: Parameters<typeof fetch>[0], init?: RequestInit) => {
    expect(path).toBe('/api/restaurant-orders/' + id)
    expect(init?.method).toBe('PUT')
    const req = new NextRequest('http://localhost' + path, init as ConstructorParameters<typeof NextRequest>[1])
    for (const [key, value] of Object.entries(errorContractHeaders())) req.headers.set(key, value)
    const response = await updateOrder(req, { params: Promise.resolve({ id }) })
    await expectDeliveryFeeConflict(response.clone())
    return response
  })
  const queue = createRestaurantQueue(fetchOrder)
  queue.hydrate({ id, updatedAt: saved.updatedAt, items: [] })
  await expect(queue.header({ deliveryFee: fields.deliveryFee, deliveryPhone: fields.deliveryPhone }))
    .rejects.toThrow('Order refused')
  expect(fetchOrder).toHaveBeenCalledTimes(1)
  expect(await rows('select order_type, delivery_fee from restaurant_orders where id=$1', [id]))
    .toEqual([{ order_type: 'dine_in', delivery_fee: '0.000' }])
  expect(await rows('select id from restaurant_bill_parts where order_id=$1', [id])).toHaveLength(2)
}, 120000)

it('blocks redistribution, fee increases, and collection on a legacy delivery split', async () => {
  const { confirm, f, sale, split, order, collect, partBody, rows } = await freshSplitScenario(true)
  const { body } = await confirm(f.unlimited.id, 3)
  const id = body.restaurantOrderId
  const first = await sale({ ...body, amountPaid: '1.000' })
  expect(first.status).toBe(200)
  const invoice = await first.json()
  const mergeDraft = { expectedUpdatedAt: invoice.updatedAt }
  const preview = await split({ ...mergeDraft, action: 'preview', operation: 'merge_unpaid' })
  expect(preview.status).toBe(200)
  const { previewDigest } = await preview.json()
  const merged = await split({ ...mergeDraft, action: 'merge_unpaid', previewDigest })
  expect(merged.status).toBe(200)
  const remaining = await merged.json()
  const part = partBody(remaining.split.parts[0], remaining.updatedAt, remaining.split.allocationDigest, f.unlimited.id)
  const draft = { expectedUpdatedAt: remaining.updatedAt, mode: 'equal', partCount: 2 }
  const resplit = await split({ ...draft, action: 'preview', operation: 'resplit_unpaid' })
  expect(resplit.status).toBe(200)
  const allocation = await resplit.json()
  const storedParts = () => rows('select * from restaurant_bill_parts where order_id=$1 order by part_no', [id])
  const before = await storedParts()
  const payments = () => rows('select id, amount from payments where sale_id=$1 order by id', [invoice.id])
  const paymentsBefore = await payments()

  // A preexisting delivery split cannot be created through today's schema.
  const [constraint] = await rows(`select pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid='restaurant_orders'::regclass and conname='restaurant_orders_check'`)
  await rows('alter table restaurant_orders drop constraint restaurant_orders_check')
  try {
    await rows("update restaurant_orders set order_type='delivery', delivery_fee=0.750 where id=$1", [id])
    await expectDeliveryFeeConflict(await split({ ...draft, action: 'preview', operation: 'resplit_unpaid' }))
    await expectDeliveryFeeConflict(await split({ ...draft, action: 'resplit_unpaid', previewDigest: allocation.previewDigest }))
    await expectDeliveryFeeConflict(await order({ expectedUpdatedAt: part.expectedUpdatedAt, deliveryFee: '1.000' }))

    await expectDeliveryFeeConflict(await sale(part))
    await expectDeliveryFeeConflict(await order({
      status: 'completed', restaurantBillPartId: part.restaurantBillPartId, expectedUpdatedAt: part.expectedUpdatedAt,
      allocationDigest: part.allocationDigest, posOpeningEntryId: part.posOpeningEntryId,
      total: part.total, payments: [{ method: 'cash', amount: part.total }],
    }))
    for (const operation of ['pos_settlement', 'orders_settlement']) {
      await expectDeliveryFeeConflict(await split({
        action: 'protect_payment', operation, attemptKey: crypto.randomUUID(),
        expectedUpdatedAt: part.expectedUpdatedAt, restaurantBillPartId: part.restaurantBillPartId,
        posOpeningEntryId: part.posOpeningEntryId, allocationDigest: part.allocationDigest,
        currency: 'KWD', allocatedTotal: part.total, total: part.total,
        payments: [{ method: 'knet', amount: part.total, terminalId: 'DELIVERY-SPLIT', businessDate: '2026-12-16' }],
      }))
    }
    await expectDeliveryFeeConflict(await collect(invoice.id, '0.100', crypto.randomUUID(), '0.750'))
    expect(await storedParts()).toEqual(before)
    expect(await payments()).toEqual(paymentsBefore)
    expect(await rows('select id from sales where restaurant_order_id=$1', [id])).toEqual([{ id: invoice.id }])
    expect(await rows('select delivery_fee from restaurant_orders where id=$1', [id])).toEqual([{ delivery_fee: '0.750' }])
  } finally {
    await rows("update restaurant_orders set order_type='dine_in', delivery_fee=0 where id=$1", [id])
    await rows(`alter table restaurant_orders add constraint restaurant_orders_check ${constraint.definition}`)
  }
}, 120000)
