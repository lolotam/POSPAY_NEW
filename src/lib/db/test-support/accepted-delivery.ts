import { f, pg, request } from './kitchen-settlement'
import { POST as quote } from '@/app/api/restaurant-orders/delivery-quote/route'
import { POST as confirm } from '@/app/api/restaurant-orders/[id]/confirm-delivery/route'
import { POST as send } from '@/app/api/restaurant-orders/[id]/send/route'
import { addMoney } from '@/lib/money'

const areaId = crypto.randomUUID()
export const destination = { areaId, address: 'Block 2', phone: '00123456' }

beforeAll(async () => {
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  const hours = Object.fromEntries(days.map(day => [day, {
    mode: 'periods', periods: [{ open: '10:00', close: '23:00' }],
  }]))
  await pg.query("update branches set timezone='Asia/Kuwait' where id=$1", [f.a1.branchId])
  await pg.query(`insert into restaurant_delivery_policies
    (tenant_id,branch_id,is_active,revision,weekly_hours,activated_at,updated_by)
    values ($1,$2,true,3,$3,now(),$4)`, [f.a.tenantId, f.a1.branchId, JSON.stringify(hours), f.cashier])
  await pg.query(`insert into restaurant_delivery_areas
    (id,tenant_id,branch_id,name_ar,name_en,normalized_name_ar,normalized_name_en,fee,is_active)
    values ($1,$2,$3,'السالمية','Salmiya','السالمية','salmiya',0.750,true)`,
  [areaId, f.a.tenantId, f.a1.branchId])
})

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-20T19:29Z'), doNotFake: [
    'hrtime','nextTick','performance','queueMicrotask','setImmediate','clearImmediate',
    'setInterval','clearInterval','setTimeout','clearTimeout',
  ] })
  await pg.query(`update restaurant_delivery_areas set fee=0.750,is_active=true,
    name_en='Salmiya',free_delivery_from=null where id=$1`, [areaId])
})
afterEach(() => { jest.useRealTimers() })

export async function read(response: Response) {
  expect(response.status).toBe(200)
  return response.json()
}

export async function delivery(state: 'draft' | 'historical' | 'unclassified' = 'draft', fee = '0.500') {
  const id = crypto.randomUUID()
  const lineId = crypto.randomUUID()
  const itemId = f.a1.line.itemId
  await pg.query('update items set track_stock=false,selling_price=6 where id=$1', [itemId])
  const { rows: [row] } = await pg.query<{ updated_at: Date }>(`insert into restaurant_orders
    (id,tenant_id,branch_id,order_no,order_type,status,subtotal,total,delivery_policy_state,
     delivery_fee,delivery_status,created_by,delivery_area_id,delivery_address,delivery_phone)
    values ($1,$2,$3,$4,'delivery','open',6,6,$5,$6,'pending',$7,$8,'Block 2','00123456')
    returning updated_at AT TIME ZONE 'UTC' AS updated_at`, [id, f.a.tenantId, f.a1.branchId, id, state,
    state === 'draft' ? null : fee, f.cashier, state === 'draft' ? areaId : null])
  await pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
    values ($1,$2,$3,$4,'Hummus',1,6)`, [lineId, f.a.tenantId, id, itemId])
  const total = addMoney('6.000', state === 'draft' ? '0.750' : fee, 'KWD')
  return { restaurantOrderId: id, orderType: 'delivery', expectedUpdatedAt: row.updated_at.toISOString(),
    warehouseId: f.a1.warehouseId, posOpeningEntryId: f.openings[0].id,
    cartItems: [{ restaurantOrderItemId: lineId, itemId, name: 'Hummus', quantity: 1,
      unitPrice: '6.000', total: '6.000', modifiers: [], discount: '0.000', taxAmount: '0.000' }],
    subtotal: '6.000', discount: '0.000', tax: '0.000', tipAmount: '0.000',
    total, payments: [{ method: 'cash', amount: total }] }
}

export type Delivery = Awaited<ReturnType<typeof delivery>>

export async function decide(body: Delivery, target = destination) {
  const id = body.restaurantOrderId
  const q = await read(await quote(request('restaurant-orders/delivery-quote', 'POST',
    { orderId: id, destination: target })))
  return confirm(request('restaurant-orders/' + id + '/confirm-delivery', 'POST', {
    expectedUpdatedAt: body.expectedUpdatedAt, destination: target,
    quotationFingerprint: q.quoteFingerprint, reviewedDeliveryFee: q.deliveryFee,
  }), { params: Promise.resolve({ id }) })
}

export async function accepted() {
  const body = await delivery()
  const saved = await read(await decide(body))
  return { ...body, expectedUpdatedAt: saved.updatedAt as string }
}

export function submit(body: Delivery) {
  const id = body.restaurantOrderId
  return send(request('restaurant-orders/' + id + '/send', 'POST', {
    expectedUpdatedAt: body.expectedUpdatedAt,
  }), { params: Promise.resolve({ id }) })
}
