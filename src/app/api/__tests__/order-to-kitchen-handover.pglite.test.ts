/** @jest-environment node */
import {NextRequest} from 'next/server'
import {bill,f,pg} from '@/lib/db/test-support/kitchen-settlement'

import {GET} from '../restaurant-orders/[id]/route'
it('returns the original server and accepted line after catalogue changes',async()=>{
 const body=await bill(),id=body.restaurantOrderId
 await pg.query("update restaurant_orders set server_id=$1 where id=$2",[f.cashier,id])
 await pg.query("update items set selling_price=9 where id=$1",[body.cartItems[0].itemId])
 const read=(id:string)=>GET(new NextRequest('http://localhost/api/restaurant-orders/'+id),{params:Promise.resolve({id})})
 expect(await (await read(id)).json()).toMatchObject({id,serverName:'cashier',paid:false,items:[{id:body.cartItems[0].restaurantOrderItemId,unitPrice:'1.250',unsentQuantity:1}]})
 expect((await read(f.b1.order.id)).status).toBe(404)
})
