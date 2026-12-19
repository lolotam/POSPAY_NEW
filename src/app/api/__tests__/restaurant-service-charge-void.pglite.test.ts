/** @jest-environment node */
import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import {
  createDish, createOrder, settle, goodsLine, returnOf, serviceLines, glRows, removalRequest,
  type Scenario, type TestOrder,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { PUT as voidSale } from '../sales/[id]/route'
import { PUT as updateOrder } from '../restaurant-orders/[id]/route'
import { POST as removePost } from '../restaurant-orders/[id]/service-charge/remove/route'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'

function request(path: string, method: string, body?: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
}

async function voidInvoice(saleId: string) {
  return voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
    params: Promise.resolve({ id: saleId }),
  })
}

async function reversalRows(s: Scenario, saleId: string) {
  return s.rows(
    `select account_id, debit, credit, cost_center_id, line_kind, remarks, voucher_number,
       voucher_type
     from gl_entries where tenant_id=$1 and voucher_type='sale' and voucher_id=$2
       and (remarks like 'Reversal:%' or voucher_number like 'REV-%')
     order by line_kind nulls last, debit desc`,
    [s.f.a.tenantId, saleId],
  )
}

async function saleStatus(s: Scenario, saleId: string) {
  const [row] = await s.rows('select status, void_reason from sales where id=$1', [saleId])
  return row
}

describe('service charge voids and cancellations (US4)', () => {
  it('cancels an unpaid service-bearing order without creating a sale or a posting (AC-035)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Cancel 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await s.rows(
      'select count(*)::int as count from gl_entries where tenant_id=$1',
      [s.f.a.tenantId],
    )
    const response = await updateOrder(
      request('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'cancelled',
        cancellationReason: 'Customer request',
        expectedUpdatedAt: order.updatedAt,
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(200)
    expect(await s.rows('select status from restaurant_orders where id=$1', [order.orderId]))
      .toEqual([{ status: 'cancelled' }])
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    const after = await s.rows(
      'select count(*)::int as count from gl_entries where tenant_id=$1',
      [s.f.a.tenantId],
    )
    expect(after[0].count).toBe(before[0].count)
    expect(await s.rows(
      `select id from activity_logs where tenant_id=$1 and entity_id=$2
         and metadata->>'event' like 'service_charge%'`,
      [s.f.a.tenantId, order.orderId],
    )).toEqual([])
  })

  it('voids a paid service invoice and reverses the typed service exactly once (AC-035)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Void 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const original = await glRows(s, invoice.id, 'sale')
    expect(original.filter((row) => row.line_kind === 'service_charge')).toHaveLength(1)
    expect(original.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      debit: '0.000', credit: '1.000',
    })

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(200)
    expect(await saleStatus(s, invoice.id)).toMatchObject({ status: 'void' })

    const reversals = await reversalRows(s, invoice.id)
    expect(reversals).toHaveLength(original.length)
    const serviceReversal = reversals.filter((row) => row.line_kind === 'service_charge')
    expect(serviceReversal).toHaveLength(1)
    expect(serviceReversal[0]).toMatchObject({ debit: '1.000', credit: '0.000' })
    expect(String(serviceReversal[0].voucher_number)).toMatch(/^REV-/)

    // A repeated void is refused and writes no second reversal.
    const again = await voidInvoice(invoice.id)
    expect(again.status).toBe(400)
    expect(await again.json()).toMatchObject({ issue: { code: 'SALE_ALREADY_VOIDED' } })
    expect(await reversalRows(s, invoice.id)).toHaveLength(original.length)
  })

  it('refuses the void of a linked return and keeps the return and its ledger intact', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Return void 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const returnedResponse = await returnOf(s, invoice.id, line, 4)
    expect(returnedResponse.status).toBe(200)
    const returned = await returnedResponse.json() as { id: string }
    const refundBefore = await glRows(s, returned.id, 'refund')

    const response = await voidInvoice(returned.id)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ issue: { code: 'RETURN_CANNOT_BE_VOIDED' } })
    expect(await saleStatus(s, returned.id)).toMatchObject({ status: 'completed' })
    expect(await glRows(s, returned.id, 'refund')).toEqual(refundBefore)
  })

  it('rolls back the void of a sale that has an active return', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Active return 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const returned = await returnOf(s, invoice.id, line, 4)
    expect(returned.status).toBe(200)
    const saleGlBefore = await glRows(s, invoice.id, 'sale')

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'SALE_HAS_ACTIVE_RETURN' })
    expect(await saleStatus(s, invoice.id)).toMatchObject({ status: 'completed' })
    expect(await glRows(s, invoice.id, 'sale')).toEqual(saleGlBefore)
    expect(await reversalRows(s, invoice.id)).toEqual([])
    expect(await serviceLines(s, invoice.id)).toHaveLength(1)
  })

  it('refuses the void of a dine-in split part with SPLIT_VOID and keeps the part settled (AC-035)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Split void 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const saved = await (async () => {
      const body = { mode: 'equal', partCount: 2 }
      const preview = await splitPost(
        new NextRequest('http://localhost/api/restaurant-orders/' + order.orderId + '/split', {
          method: 'POST',
          headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ ...body, action: 'preview', expectedUpdatedAt: order.updatedAt }),
        }),
        { params: Promise.resolve({ id: order.orderId }) },
      )
      expect(preview.status).toBe(200)
      const plan = await preview.json() as { previewDigest: string }
      const confirm = await splitPost(
        new NextRequest('http://localhost/api/restaurant-orders/' + order.orderId + '/split', {
          method: 'POST',
          headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            ...body, action: 'confirm', expectedUpdatedAt: order.updatedAt, previewDigest: plan.previewDigest,
          }),
        }),
        { params: Promise.resolve({ id: order.orderId }) },
      )
      expect(confirm.status).toBe(200)
      return await confirm.json() as { updatedAt: string; split: { allocationDigest: string; parts: Array<{
        id: string; subtotal: string; total: string; tipAmount: string;
        lines: Array<{ id?: string; restaurantOrderItemId: string; quantityNumerator: string; quantityDenominator: string; grossAmount: string }>
      }> } }
    })()
    const part = saved.split.parts[0]
    const source = order.items[0]
    const saleResponse = await s.sale({
      cartItems: part.lines.map((line) => ({
        restaurantOrderItemId: source.id, itemId: source.itemId, name: source.itemName, unitPrice: source.unitPrice,
        restaurantBillPartLineId: line.id ?? '', total: line.grossAmount,
        quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
      })),
      restaurantOrderId: order.orderId, restaurantBillPartId: part.id,
      expectedUpdatedAt: saved.updatedAt, allocationDigest: saved.split.allocationDigest,
      orderType: order.orderType, warehouseId: s.f.a1.warehouseId, posOpeningEntryId: s.f.openings[0].id,
      paymentMethod: 'cash', subtotal: part.subtotal, total: part.total, amountPaid: part.total,
      tipAmount: part.tipAmount,
    })
    expect(saleResponse.status).toBe(200)
    const invoice = await saleResponse.json() as { id: string }
    const glBefore = await glRows(s, invoice.id, 'sale')

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'SPLIT_VOID' })
    expect(await saleStatus(s, invoice.id)).toMatchObject({ status: 'completed' })
    expect(await glRows(s, invoice.id, 'sale')).toEqual(glBefore)
  })

  it('voids an invoice whose service was removed before settlement without a service reversal (AC-036)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Removed void 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const removal = await removePost(
      removalRequest(order.orderId, { expectedUpdatedAt: order.updatedAt, reason: 'Guest complaint' }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(removal.status).toBe(200)
    const removed = await removal.json() as {
      updatedAt: string; total: string;
      serviceCharge: { amount: string; base: string; removalId: string; removed: boolean }
    }
    const soldOrder: TestOrder = {
      ...order, updatedAt: removed.updatedAt, total: removed.total,
      serviceAmount: '0.000', serviceBase: removed.serviceCharge.base,
      serviceRemovalId: removed.serviceCharge.removalId,
    }
    const invoice = await settle(s, soldOrder)
    expect(await serviceLines(s, invoice.id)).toEqual([])
    const original = await glRows(s, invoice.id, 'sale')
    expect(original.filter((row) => row.line_kind === 'service_charge')).toEqual([])

    const response = await voidInvoice(invoice.id)
    expect(response.status).toBe(200)
    const reversals = await reversalRows(s, invoice.id)
    expect(reversals.filter((row) => row.line_kind === 'service_charge')).toEqual([])
    expect(reversals).toHaveLength(original.length)
    // The original removal activity survives the void.
    expect(await s.rows(
      `select id from activity_logs where tenant_id=$1 and entity_id=$2
         and metadata->>'event'='service_charge_removed'`,
      [s.f.a.tenantId, order.orderId],
    )).toHaveLength(1)
  })

  it('keeps a failed void atomic when the sale does not exist for the tenant', async () => {
    const s = splitScenario()
    const missing = crypto.randomUUID()
    const response = await voidInvoice(missing)
    expect(response.status).toBe(404)
    expect(await reversalRows(s, missing)).toEqual([])
  })
})
