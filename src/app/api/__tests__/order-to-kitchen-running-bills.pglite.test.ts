/** @jest-environment node */
import {NextRequest} from 'next/server'
import {bill,f,pg} from '@/lib/db/test-support/kitchen-settlement'

import {GET} from '../restaurant-orders/route'
it('filters terminal, empty and foreign bills before counting',async()=>{
 const {restaurantOrderId:id}=await bill()
 const list=async()=> (await GET(new NextRequest('http://localhost/api/restaurant-orders?running=true&orderType=takeaway'))).json()
 expect((await list()).data).toEqual(expect.arrayContaining([expect.objectContaining({id,paid:false})]))
 await pg.query("update restaurant_orders set status='cancelled' where id=$1",[id])
 const result=await list()
 expect(result.data.map((r:{id:string})=>r.id)).not.toContain(id)
 expect(result.data.map((r:{id:string})=>r.id)).not.toContain(f.b1.order.id)
 expect(result.pagination.total).toEqual(result.data.length)
})
