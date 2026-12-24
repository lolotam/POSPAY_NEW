/** @jest-environment node */
import { accepted, delivery, destination, read, submit } from '@/lib/db/test-support/accepted-delivery'
import { drawer, f, pay, pg, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { POST as split } from '../restaurant-orders/[id]/split/route'
import { GET as detail } from '../sales/[id]/route'
import { authWithCompany } from '@/lib/auth'
import { NextRequest } from 'next/server'

const late = ['19:30', '19:59', '20:00', '20:10']
describe.each(late)('settlement at %s UTC', time => {
  it.each(['rename', 'disable', 'tariff', 'free', 'sent'])('keeps accepted terms after %s', async change => {
    const body = await accepted()
    const id = body.restaurantOrderId
    if (change === 'sent') body.expectedUpdatedAt = (await read(await submit(body))).order.updatedAt
    await pg.query(`update restaurant_delivery_areas set name_en=$2,is_active=$3,fee=$4,
      free_delivery_from=$5 where id=$1`, [destination.areaId, change === 'rename' ? 'New' : 'Salmiya',
      change !== 'disable', change === 'tariff' ? '1.250' : '0.750', change === 'free' ? '5.000' : null])
    jest.setSystemTime(Date.parse('2026-12-20T' + time + 'Z'))
    const sale = await read(await pay(body))
    const saved = await read(await detail(new NextRequest('http://localhost/api/sales/' + sale.id),
      { params: Promise.resolve({ id: sale.id }) }))
    expect(saved).toMatchObject({ total: '6.750', restaurantDeliveryFee: '0.750',
      restaurantDelivery: { area: 'Salmiya', address: 'Block 2', acceptedAt: '2026-12-20T19:29:00.000Z' } })
    expect((await pg.query(`select delivery_decision_revision,delivery_fee from restaurant_orders
      where tenant_id=$1 and id=$2`, [f.a.tenantId, id])).rows)
      .toEqual([{ delivery_decision_revision: 1, delivery_fee: '0.750' }])
  })
})

describe.each(['0.000', '0.001', '0.500', '0.751', '1.250'])('historical fee %s', fee => {
  it.each(['sent', 'split', 'dispatch', 'drawer', 'returned'])('preserves history through %s', async action => {
    const body = await delivery('historical', fee)
    const id = body.restaurantOrderId
    const ctx = { params: Promise.resolve({ id }) }
    const version = { expectedUpdatedAt: body.expectedUpdatedAt }
    jest.setSystemTime(Date.parse('2026-12-20T20:10Z'))
    if (action === 'split') {
      const proposal = { ...version, mode: 'equal', partCount: 3 }
      const post = (data: object) => split(request('restaurant-orders/' + id + '/split', 'POST', data), ctx)
      const preview = await read(await post({ ...proposal, action: 'preview' }))
      await read(await post({ ...proposal, action: 'confirm', previewDigest: preview.previewDigest }))
      expect((await pg.query('select sum(delivery_fee) fee from restaurant_bill_parts where order_id=$1',
        [id])).rows).toEqual([{ fee }])
    } else if (action === 'dispatch') {
      await read(await PUT(request('restaurant-orders/' + id, 'PUT', {
        ...version, deliveryStatus: 'dispatched', driverName: 'Ali',
      }), ctx))
    } else {
      if (action === 'sent') body.expectedUpdatedAt = (await read(await submit(body))).order.updatedAt
      if (action === 'drawer') {
        body.expectedUpdatedAt = (await read(await PUT(request('restaurant-orders/' + id, 'PUT',
          { ...version, status: 'closed' }), ctx))).updatedAt
        await read(await drawer(body))
      } else await read(await pay(body))
      const { rows: [sale] } = await pg.query<{ id: string; delivery_fee_charged: string }>(
        'select id,delivery_fee_charged from sales where restaurant_order_id=$1', [id])
      expect(sale.delivery_fee_charged).toBe(fee)
      if (action === 'returned') {
        const { rows: [line] } = await pg.query<{ id: string }>('select id from sale_items where sale_id=$1', [sale.id])
        const refund = await read(await pay({ warehouseId: body.warehouseId, posOpeningEntryId: body.posOpeningEntryId,
          isReturn: true, returnAgainst: sale.id, refundMethod: 'cash', refundAmount: body.total,
          subtotal: '6.000', total: '6.000', discount: '0.000', tax: '0.000',
          cartItems: [{ originalSaleItemId: line.id, itemId: body.cartItems[0].itemId,
            name: 'Hummus', quantity: -1, unitPrice: '6.000' }] }))
        expect((await pg.query('select amount from refunds where sale_id=$1', [refund.id])).rows)
          .toEqual([{ amount: body.total }])
      }
    }
    expect((await pg.query(`select delivery_policy_state,delivery_area_id,delivery_area_name,delivery_fee
      from restaurant_orders where id=$1`, [id])).rows).toEqual([{
      delivery_policy_state: 'historical', delivery_area_id: null, delivery_area_name: null, delivery_fee: fee,
    }])
  })
})

it('does not infer history from a backdated unclassified order', async () => {
  const body = await delivery('unclassified')
  await pg.query("update restaurant_orders set created_at='2020-01-01' where id=$1", [body.restaurantOrderId])
  expect((await pay(body)).status).toBe(409)
  expect((await pg.query('select id from sales where restaurant_order_id=$1', [body.restaurantOrderId])).rows).toEqual([])
})

it('conceals the saved delivery destination from a second tenant', async () => {
  const sale = await read(await pay(await accepted()))
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce({ user: {
    id: f.foreign, role: 'owner', tenantId: f.b.tenantId, tenantSlug: 'kitchen-b',
    mode: 'company', isOwner: true, businessType: 'restaurant',
  } })
  const res = await detail(new NextRequest('http://localhost/api/sales/' + sale.id),
    { params: Promise.resolve({ id: sale.id }) })
  expect(res.status).toBe(404)
  expect(await res.text()).not.toMatch(/Salmiya|Block 2/)
})
