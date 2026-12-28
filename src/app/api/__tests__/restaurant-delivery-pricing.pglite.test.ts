/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { POST as postSale } from '../sales/route'
import { PUT as updateOrder } from '../restaurant-orders/[id]/route'
import { GET as getShift } from '../pos-opening-entries/[id]/route'

let taxTemplateId: string

beforeAll(async () => {
  taxTemplateId = crypto.randomUUID()
  await pg.query('insert into tax_templates(id,tenant_id,name) values ($1,$2,$3)', [
    taxTemplateId, f.a.tenantId, 'VAT 5%',
  ])
  await pg.query(
    `insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
     values ($1,$2,'VAT',5,false)`,
    [f.a.tenantId, taxTemplateId],
  )
  await pg.query(
    `update items set selling_price=6.000, tax_template_id=$1, track_stock=false
     where tenant_id=$2 and id=$3`,
    [taxTemplateId, f.a.tenantId, f.a1.line.itemId],
  )
})

async function createGovernedAcceptedOrder(options: { tip?: string; status?: string } = {}) {
  const id = crypto.randomUUID()
  const lineId = crypto.randomUUID()
  const tip = options.tip ?? '0.000'
  const headerTotal = tip === '0.000' ? '6.300' : '6.800'
  const decision = {
    schemaVersion: 1,
    policyMode: 'governed',
    currency: 'KWD',
    timeZone: 'Asia/Kuwait',
    areaId: null,
    areaNameAr: 'السالمية',
    areaNameEn: 'Salmiya',
    uncoveredDestination: null,
    policyRevision: 3,
    interval: null,
    eligibleAmount: '6.000',
    minimumOrder: '3.000',
    shortfall: null,
    baseFee: '0.750',
    freeDeliveryFrom: '10.000',
    ordinaryFee: '0.750',
    deliveryFee: '0.750',
    amountDue: '6.750',
    decisionRevision: 1,
    quoteFingerprint: 'test-quote',
    exceptions: [],
  }
  const result = await pg.query<{ updated_at: Date }>(
    `insert into restaurant_orders
       (id,tenant_id,branch_id,order_no,order_type,status,
        subtotal,discount_amount,tax_amount,tip_amount,total,delivery_fee,
        delivery_address,delivery_phone,delivery_status,
        delivery_policy_state,delivery_area_name,delivery_accepted_at,delivery_policy_revision,
        delivery_decision_revision,delivery_eligible_amount,delivery_base_fee,delivery_minimum_order,
        delivery_free_from,delivery_ordinary_fee,delivery_decision,created_by)
     values ($1,$2,$3,$4,'delivery',$5,
        6.000,0,0.300,$6,$7::numeric,0.750,
        'Block 2, Street 4','00123456','pending',
        'accepted','Salmiya',now(),3,
        1,6.000,0.750,3.000,
        10.000,0.750,$8::jsonb,$9)
     returning updated_at AT TIME ZONE 'UTC' AS updated_at`,
    [
      id, f.a.tenantId, f.a1.branchId, id, options.status ?? 'closed',
      tip, headerTotal, JSON.stringify(decision), f.cashier,
    ],
  )
  await pg.query(
    `insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
     values ($1,$2,$3,$4,'Hummus',1,6.000)`,
    [lineId, f.a.tenantId, id, f.a1.line.itemId],
  )
  return { id, lineId, updatedAt: result.rows[0].updated_at.toISOString() }
}

function saleBody(
  order: Awaited<ReturnType<typeof createGovernedAcceptedOrder>>,
  options: { tip?: string; total: string; paymentAmount?: string; discount?: string },
) {
  const tip = options.tip ?? '0.000'
  const discount = options.discount ?? '0.000'
  return {
    restaurantOrderId: order.id,
    orderType: 'delivery',
    expectedUpdatedAt: order.updatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.openings[0].id,
    cartItems: [{
      restaurantOrderItemId: order.lineId,
      itemId: f.a1.line.itemId,
      name: 'Hummus',
      quantity: 1,
      unitPrice: '6.000',
      total: '6.000',
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.300',
    }],
    subtotal: '6.000',
    discount,
    tax: '0.300',
    tipAmount: tip,
    total: options.total,
    payments: [{ method: 'cash', amount: options.paymentAmount ?? '10.000' }],
  }
}

async function expectedCash() {
  const id = f.openings[0].id
  const response = await getShift(
    new NextRequest(`http://localhost/api/pos-opening-entries/${id}`),
    { params: Promise.resolve({ id }) },
  )
  expect(response.status).toBe(200)
  return (await response.json()).paymentMethodBreakdown.expectedAmounts.cash as number
}

describe('US4 server delivery pricing and settlement', () => {
  it.each(['0.250', '0.000'])(
    'rejects an inconsistent governed fee %s with DELIVERY_FEE_MISMATCH',
    async (fee) => {
      const order = await createGovernedAcceptedOrder({ status: 'open' })
      const response = await updateOrder(request('restaurant-orders/' + order.id, 'PUT', {
        expectedUpdatedAt: order.updatedAt,
        deliveryAddress: 'Block 2, Street 4',
        deliveryPhone: '00123456',
        deliveryFee: fee,
      }), { params: Promise.resolve({ id: order.id }) })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'DELIVERY_FEE_MISMATCH' })
      expect((await pg.query(
        'select delivery_fee from restaurant_orders where tenant_id=$1 and id=$2',
        [f.a.tenantId, order.id],
      )).rows).toEqual([{ delivery_fee: '0.750' }])
    },
  )

  it('accepts the unchanged governed fee on the order header update', async () => {
    const order = await createGovernedAcceptedOrder({ status: 'open' })
    const response = await updateOrder(request('restaurant-orders/' + order.id, 'PUT', {
      expectedUpdatedAt: order.updatedAt,
      deliveryAddress: 'Block 2, Street 4',
      deliveryPhone: '00123456',
      deliveryFee: '0.750',
    }), { params: Promise.resolve({ id: order.id }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ deliveryFee: '0.750', total: '6.300' })
  })

  it('rejects an inconsistent settlement total without creating a sale', async () => {
    const order = await createGovernedAcceptedOrder()
    const before = await expectedCash()
    const response = await postSale(request('sales', 'POST', saleBody(order, { total: '7.000' })))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'Bill mismatch' })
    expect((await pg.query(
      'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
      [f.a.tenantId, order.id],
    )).rows).toEqual([])
    expect((await pg.query(
      'select status, total, delivery_fee from restaurant_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, order.id],
    )).rows).toEqual([{ status: 'closed', total: '6.300', delivery_fee: '0.750' }])
    expect(await expectedCash()).toBe(before)
  })

  it('settles KWD 6.300 plus KWD 0.750 delivery with KWD 10.000 cash and KWD 2.950 change', async () => {
    const order = await createGovernedAcceptedOrder()
    const before = await expectedCash()
    const response = await postSale(request('sales', 'POST', saleBody(order, { total: '7.050' })))
    expect(response.status).toBe(200)
    const { id } = await response.json() as { id: string }
    const sale = (await pg.query(
      `select subtotal,tax_amount,total,change_amount,delivery_fee_charged
       from sales where tenant_id=$1 and id=$2`,
      [f.a.tenantId, id],
    )).rows[0]
    expect(sale).toMatchObject({
      subtotal: '6.000',
      tax_amount: '0.300',
      total: '7.050',
      change_amount: '2.950',
      delivery_fee_charged: '0.750',
    })
    expect(Number((await expectedCash()) - before).toFixed(3)).toBe('7.050')
  })

  it('includes a KWD 0.500 tip in the KWD 7.550 settlement and change', async () => {
    const order = await createGovernedAcceptedOrder({ tip: '0.500' })
    const before = await expectedCash()
    const response = await postSale(request('sales', 'POST', saleBody(order, {
      tip: '0.500', total: '7.550',
    })))
    expect(response.status).toBe(200)
    const { id } = await response.json() as { id: string }
    const sale = (await pg.query(
      `select total,change_amount,delivery_fee_charged
       from sales where tenant_id=$1 and id=$2`,
      [f.a.tenantId, id],
    )).rows[0]
    expect(sale).toMatchObject({
      total: '7.550',
      change_amount: '2.450',
      delivery_fee_charged: '0.750',
    })
    expect(Number((await expectedCash()) - before).toFixed(3)).toBe('7.550')
  })
})
describe('SAL-P06-GIFT: the governed delivery pricing refuses discounts on gift issuance', () => {
  it('rejects a discount on a governed delivery order whose line issues the gift card', async () => {
    const giftItemId = crypto.randomUUID()
    await pg.query(`insert into items (id, tenant_id, name, sku, selling_price, cost_price, is_gift_card, track_stock)
      values ($1,$2,'Pricing gift card','DG-PRICING',6.000,0,true,false)`, [giftItemId, f.a.tenantId])
    const orderId = crypto.randomUUID()
    const lineId = crypto.randomUUID()
    const { rows: [order] } = await pg.query<{ updated_at: Date }>(`insert into restaurant_orders
      (id,tenant_id,branch_id,order_no,order_type,status,delivery_status,delivery_policy_state,delivery_accepted_at,
       delivery_decision_revision,delivery_fee,customer_id,discount_value,discount_amount,subtotal,tax_amount,total,created_by)
      values ($1,$2,$3,$4,'delivery','closed','pending','manual',now(),1,0.750,null,0.750,0.750,6.000,0.000,6.000,$5)
      returning updated_at AT TIME ZONE 'UTC' AS updated_at`,
      [orderId, f.a.tenantId, f.a1.branchId, orderId, f.cashier])
    await pg.query(`insert into restaurant_order_items (id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values ($1,$2,$3,$4,'Pricing gift card',1,6.000)`, [lineId, f.a.tenantId, orderId, giftItemId])

    const response = await postSale(request('sales', 'POST', {
      restaurantOrderId: orderId,
      orderType: 'delivery',
      expectedUpdatedAt: order.updated_at.toISOString(),
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      cartItems: [{ restaurantOrderItemId: lineId, itemId: giftItemId, name: 'Pricing gift card',
        quantity: 1, unitPrice: '6.000', total: '6.000', modifiers: [], discount: '0.000', taxAmount: '0.000' }],
      subtotal: '6.000', discount: '0.750', tax: '0.000', total: '6.000',
      payments: [{ method: 'cash', amount: '6.000' }],
    }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'DISCOUNT_EXCEEDS_REGULAR_NET' })
    const sales = await pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',
      [f.a.tenantId, orderId])
    expect(sales.rows).toEqual([])
  })
})
