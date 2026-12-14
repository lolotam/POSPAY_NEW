/** @jest-environment node */
import {bill,drawer,pg,f,request,unchanged} from '@/lib/db/test-support/kitchen-settlement'
import {GET} from '../kitchen-orders/route'
import {PUT} from '../kitchen-orders/[id]/route'
it('hides empty headers and allows a paid retained ticket to leave without service',async()=>{
 const body=await bill(),id=body.restaurantOrderId
 await pg.query('insert into kitchen_orders(tenant_id,restaurant_order_id) values ($1,$2)',[f.a.tenantId,id])
 const active=async()=> (await GET(new (await import('next/server')).NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'))).json()
 expect(await active()).toEqual([])
 expect((await drawer(body)).status).toBe(200)
 const tickets=await active()
 expect(tickets).toMatchObject([{paid:true,batchNo:1,items:[{quantity:1}]}])
 const ticket=tickets[0].id
 const bump=()=>PUT(request('kitchen-orders/'+ticket,'PUT',{action:'bump'}),{params:Promise.resolve({id:ticket})})
 const first=await (await bump()).json()
 expect(first.leftScreenAt).toBeTruthy()
 expect((await (await bump()).json()).leftScreenAt).toEqual(first.leftScreenAt)
 expect(await active()).toEqual([])
 expect((await pg.query('select status from kitchen_order_items where kitchen_order_id=$1',[ticket])).rows).toEqual([{status:'pending'}])
 await unchanged(crypto.randomUUID())
})
