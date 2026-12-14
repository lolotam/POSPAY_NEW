/** @jest-environment node */
import {bill,drawer,request,pg,f} from '@/lib/db/test-support/kitchen-settlement'
import {PUT,GET} from '../kitchen-orders/[id]/route'
async function ticket(){
 const body=await bill()
 expect((await drawer(body)).status).toBe(200)
 const row=await pg.query<{id:string}>('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])
 const id=row.rows[0].id, ctx={params:Promise.resolve({id})}
 const read=async()=> (await GET(request('kitchen-orders/'+id,'PUT',{}),ctx)).json()
 const act=(action:string,key=crypto.randomUUID())=>{
   const req=request('kitchen-orders/'+id,'PUT',{action})
   req.headers.set('Idempotency-Key',key)
   return PUT(req,ctx)
 }
 expect((await pg.query('select id from kitchen_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 return {id,read,act,body}
}

it('weights progress by portions and departs once on full service',async()=>{
 const {id,act,read,body}=await ticket()
 await pg.query('update restaurant_order_items set quantity=4 where order_id=$1',[body.restaurantOrderId])
 await pg.query('update kitchen_order_items set submitted_quantity=4 where kitchen_order_id=$1',[id])
 expect(await read()).toMatchObject({totalItems:4,pendingItems:4})
 expect(await (await act('all_ready')).json()).toMatchObject({totalItems:4,readyItems:4})
 const served=await (await act('mark_served')).json()
 expect(served).toMatchObject({active:false,servedItems:4,status:'served'})
 expect((await (await act('bump')).json()).leftScreenAt).toBe(served.leftScreenAt)
})

it('bump retains the remaining paid preparation and changes no service status',async()=>{
 const {act,read}=await ticket()
 expect(await (await act('bump')).json()).toMatchObject({active:false,paid:true})
 expect(await read()).toMatchObject({active:false,pendingItems:1,servedItems:0})
})
