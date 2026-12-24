/** @jest-environment node */
import { NextRequest } from 'next/server'
import {draftRegister} from '@/lib/db/test-support/offline-draft'
import {attempt} from '@/lib/db/test-support/offline-cash'
import {logAndBroadcast,broadcastChange} from '@/lib/websocket/broadcast'
import { GET as listOrders } from '../restaurant-orders/route'
import { GET as getOrder } from '../restaurant-orders/[id]/route'

let f:Awaited<ReturnType<typeof draftRegister>>
beforeAll(async()=>{f=await draftRegister();await f.policy()},120000)
beforeEach(()=>{jest.mocked(logAndBroadcast).mockClear();jest.mocked(broadcastChange).mockClear()})
afterAll(async()=>{await f.pg.close()})

it.each([
 ['restaurant_orders',"client_order_id is null"],
 ['activity_logs',"metadata->>'operation' <> 'delivery.accept'"],
 ['kitchen_orders','false'],
 ['kitchen_order_items','false'],
 ['restaurant_orders','delivery_draft_confirmation is null'],
])('rolls back %s on %s',async(table,condition)=>{
 const d=f.draft()
 const counts=()=>f.query(`select (select count(*) from restaurant_orders) orders,
   (select count(*) from activity_logs) audits,(select count(*) from kitchen_orders) batches,
   (select count(*) from kitchen_order_items) lines`)
 const before=await counts()
 await f.pg.exec('alter table '+table+' add constraint injected check ('+condition+') not valid')
 try{
   const failed=await f.send(d).then(r=>!r.ok,()=>true)
   expect(failed).toBe(true)
   expect(await counts()).toEqual(before)
   expect(logAndBroadcast).not.toHaveBeenCalled()
   expect(broadcastChange).not.toHaveBeenCalled()
 }finally{await f.pg.exec('alter table '+table+' drop constraint injected')}
 expect(await (await f.send(d)).json()).toMatchObject({outcome:'CONFIRMED'})
})

it('recovers exception and original quantities after closure and cache expiry',async()=>{
 const d=f.draft()
 await f.query('update restaurant_delivery_areas set minimum_order=7 where id=$1',[d.destination.areaId])
 const rejected=await (await f.send(d)).json()
 expect(rejected.code).toBe('DELIVERY_MINIMUM_NOT_MET')
 const approved={...d,reviewedQuotationFingerprint:rejected.quoteFingerprint,
   exception:{types:['MINIMUM_NOT_MET'],reason:'Regular customer'}}
 const first=await (await f.send(approved)).json()
 expect(first).toMatchObject({outcome:'CONFIRMED',kitchen:{state:'sent',sentQuantity:2}})
 await f.pg.exec('delete from idempotency_keys')
 await f.policy(true,{mode:'closed'})
 expect(await (await f.send(approved)).json()).toEqual(first)
 expect((await f.send({...approved,localRevision:2})).status).toBe(409)
 expect(await f.query(`select i.submitted_quantity from kitchen_orders k join kitchen_order_items i
   on k.id=i.kitchen_order_id where k.restaurant_order_id=$1`,[first.orderId])).toEqual([{submitted_quantity:2}])
 expect(await f.query("select metadata->>'operation' op from activity_logs where entity_id=$1 order by op",[first.orderId]))
   .toEqual([{op:'delivery.accept'},{op:'delivery.exception'}])
 expect(logAndBroadcast).toHaveBeenCalledTimes(1)
 expect(broadcastChange).toHaveBeenCalledTimes(1)
 expect(await f.query('select id from sales')).toEqual([])
})

it('settles confirmed zero once without resending',async()=>{
 await f.policy(false)
 const d={...f.draft(),policyMode:'manual',feeProvenance:'manual',manualFee:'0.000',provisionalFee:'0.000',provisionalTotal:'6.000'}
 const result=await (await f.send(d)).json()
 expect(result.outcome).toBe('CONFIRMED')
 const [line]=await f.query('select id,item_name from restaurant_order_items where order_id=$1',[result.orderId])
 const request={restaurantOrderId:result.orderId,expectedUpdatedAt:result.updatedAt,orderType:'delivery',
   warehouseId:d.warehouseId,posOpeningEntryId:d.posOpeningEntryId,total:'6.000',subtotal:'6.000',discount:'0.000',tax:'0.000',
   tipAmount:'0.000',payments:[{method:'cash',amount:'6.000'}],cartItems:[{restaurantOrderItemId:line.id,
     itemId:f.line.itemId,name:line.item_name,quantity:2,unitPrice:'3.000',total:'6.000',modifiers:[],discount:'0.000',taxAmount:'0.000'}]}
 const pay=f.make(1,{clientOrderId:d.clientOrderId,operation:'sale.create',restaurantOrderId:result.orderId,
   baseVersion:result.updatedAt,body:{request,currency:'KWD',amount:'6.000',cashRetained:'6.000',cashTendered:'6.000',
   change:'0.000',status:'received',offlineReceiptNo:'OFF-'+f.content.receiptPrefix+'-00000001',
   checkoutId:crypto.randomUUID(),startedAt:Date.now(),method:'POST',endpoint:'/api/sales'}})
 expect((await attempt(pay)).status).toBe(200)
 expect((await attempt(pay)).status).toBe(200)
 expect(await (await f.send(d)).json()).toEqual(result)
 expect(await f.query('select id from kitchen_orders where restaurant_order_id=$1',[result.orderId])).toHaveLength(1)
 expect(await f.query('select id from sales')).toHaveLength(1)
})

it('omits internal draft confirmation fields from list and detail order projections', async () => {
  await f.policy()
  const d = f.draft()
  // The earlier exception scenario leaves minimum_order = 7 on the shared area.
  await f.query('update restaurant_delivery_areas set minimum_order=null where id=$1', [d.destination.areaId])
  const confirmed = await (await f.send(d)).json() as { outcome: string; orderId: string }
  expect(confirmed).toMatchObject({ outcome: 'CONFIRMED' })

  const [stored] = await f.query(
    'select delivery_draft_confirmation from restaurant_orders where id=$1',
    [confirmed.orderId],
  )
  expect(stored?.delivery_draft_confirmation).toMatchObject({
    outcome: 'CONFIRMED',
    orderId: confirmed.orderId,
    requestFingerprint: expect.any(String),
    operationId: expect.any(String),
  })

  const listRes = await listOrders(new NextRequest('http://localhost/api/restaurant-orders?page=1&pageSize=50'))
  expect(listRes.status).toBe(200)
  const listText = await listRes.text()
  const listBody = JSON.parse(listText) as { data: Array<Record<string, unknown>> }
  const listed = listBody.data.find((row) => row.id === confirmed.orderId)
  expect(listed).toBeDefined()
  expect(listed).not.toHaveProperty('deliveryDraftConfirmation')
  expect(listed).not.toHaveProperty('requestFingerprint')
  expect(listed).not.toHaveProperty('operationId')
  expect(listText).not.toContain('deliveryDraftConfirmation')
  expect(listText).not.toContain('requestFingerprint')
  expect(listText).not.toContain('operationId')

  const detailRes = await getOrder(
    new NextRequest('http://localhost/api/restaurant-orders/' + confirmed.orderId),
    { params: Promise.resolve({ id: confirmed.orderId }) },
  )
  expect(detailRes.status).toBe(200)
  const detailText = await detailRes.text()
  const detailBody = JSON.parse(detailText) as Record<string, unknown>
  expect(detailBody).not.toHaveProperty('deliveryDraftConfirmation')
  expect(detailBody).not.toHaveProperty('requestFingerprint')
  expect(detailBody).not.toHaveProperty('operationId')
  expect(detailText).not.toContain('deliveryDraftConfirmation')
  expect(detailText).not.toContain('requestFingerprint')
  expect(detailText).not.toContain('operationId')
})
