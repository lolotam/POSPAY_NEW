/** @jest-environment node */
import {bill,drawer,pg,PUT,request,unchanged} from '@/lib/db/test-support/kitchen-settlement'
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
