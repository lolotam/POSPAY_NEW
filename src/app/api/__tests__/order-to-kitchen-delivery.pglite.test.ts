/** @jest-environment node */
import {bill,drawer,pg,PUT,request,unchanged} from '@/lib/db/test-support/kitchen-settlement'

it('saves delivery fees through the header and refuses changing the fee during completion', async () => {
  const body = await bill()
  const id = body.restaurantOrderId
  const params = Promise.resolve({ id })
  const { rows: [order] } = await pg.query<{ updated_at: Date }>(
    "update restaurant_orders set order_type='delivery', status='open' where id=$1 returning updated_at AT TIME ZONE 'UTC' AS updated_at", [id],
  )
  const saved = await PUT(request('restaurant-orders/' + id, 'PUT', {
    expectedUpdatedAt: order.updated_at.toISOString(), deliveryFee: '0.750',
  }), { params })
  expect(saved.status).toBe(200)
  const header = await saved.json()
  expect(header).toMatchObject({ deliveryFee: '0.750', total: '1.250' })

  const refused = await drawer({ ...body, expectedUpdatedAt: header.updatedAt }, { deliveryFee: '1.000' })
  expect(refused.status).toBe(400)
  await unchanged(id)
  expect((await pg.query('select delivery_fee from restaurant_orders where id=$1', [id])).rows)
    .toEqual([{ delivery_fee: '0.750' }])
})

it.each(['delivered','failed'])('permits paid delivery progression to %s and no later change',async status=>{
 const body=await bill(),id=body.restaurantOrderId
 await pg.query("update restaurant_orders set order_type='delivery',delivery_status='pending' where id=$1",[id])
 let result=await drawer(body)
 expect(result.status).toBe(200)
 for(const deliveryStatus of ['dispatched','in_transit',status]){
   const {updatedAt}=await result.json()
   const change={deliveryStatus,expectedUpdatedAt:updatedAt,driverName:'Driver',driverPhone:'12345678'}
   result=await PUT(request('restaurant-orders/'+id,'PUT',change),{params:Promise.resolve({id})})
   expect(result.status).toBe(200)
   const accepted=await result.clone().json()
   expect(accepted.deliveryStatus).toBe(deliveryStatus)
   expect(Date.parse(accepted.updatedAt)).toBeGreaterThan(Date.parse(updatedAt))
   if(deliveryStatus==='delivered')expect(accepted.actualDeliveryTime).toBeTruthy()
 }
 const {updatedAt}=await result.json()
 expect((await PUT(request('restaurant-orders/'+id,'PUT',{expectedUpdatedAt:updatedAt,deliveryStatus:'pending'}),{params:Promise.resolve({id})})).status).toBe(409)
 await unchanged(crypto.randomUUID())
})
