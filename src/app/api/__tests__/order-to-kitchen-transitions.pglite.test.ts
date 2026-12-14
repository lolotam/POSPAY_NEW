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

it('rejects a direct shortcut and keeps departure terminal',async()=>{
 const {read,act,id}=await ticket()
 const {PUT:prepare}=await import('../kitchen-orders/[id]/items/[itemId]/route')
 const itemId=(await read()).items[0].id
 const set=(status:string)=>prepare(request('kitchen-orders/'+id,'PUT',{status,expectedStatus:'pending',expectedRemainingQuantity:1}),{params:Promise.resolve({id,itemId})})
 expect((await set('ready')).status).toBe(400)
 expect((await act('all_ready')).status).toBe(200)
 expect((await act('mark_served')).status).toBe(200)
 expect((await set('preparing')).status).toBe(409)
 expect(await read()).toMatchObject({status:'served',active:false})
})

it('requires current remaining work before a legal preparation transition',async()=>{
 const {read,id,act}=await ticket()
 const {PUT:prepare}=await import('../kitchen-orders/[id]/items/[itemId]/route')
 const itemId=(await read()).items[0].id
 const set=(expectedStatus:string,status:string,expectedRemainingQuantity=1)=>prepare(request('kitchen-orders/'+id,'PUT',{status,expectedStatus,expectedRemainingQuantity}),{params:Promise.resolve({id,itemId})})
 expect((await set('pending','preparing',2)).status).toBe(409)
 expect((await set('pending','preparing')).status).toBe(200)
 expect((await set('preparing','ready')).status).toBe(200)
 expect((await act('bump')).status).toBe(200)
 expect((await set('ready','served')).status).toBe(409)
 expect((await read()).items[0].status).toBe('ready')
})
