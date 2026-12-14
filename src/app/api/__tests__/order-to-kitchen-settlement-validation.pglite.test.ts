/** @jest-environment node */
import {pg,bill,pay,f,unchanged} from '@/lib/db/test-support/kitchen-settlement'
it.each(['line','customer','notes','performer','version','duplicate'])('refuses changed %s',async field=>{
 const body=await bill(),line=body.cartItems[0]
 if(field==='line')line.restaurantOrderItemId=f.a2.line.id
 if(field==='customer')Object.assign(body,{customerId:crypto.randomUUID()})
 if(field==='notes')Object.assign(line,{notes:'Changed'})
 if(field==='performer')Object.assign(line,{performers:[{userId:f.waiter,shareBps:10000}]})
 if(field==='version')body.expectedUpdatedAt=new Date(0).toISOString()
 if(field==='duplicate')body.cartItems.push(line)
 expect((await pay(body)).status).toBe(409)
 await unchanged(body.restaurantOrderId)
})

it.each(['swapped','missing','substituted','price','stale'])('refuses %s despite the same total',async mode=>{
 const body=await bill(),id=body.restaurantOrderId,line=body.cartItems[0],other=crypto.randomUUID()
 await pg.query("update restaurant_order_items set notes='No salt' where order_id=$1",[id])
 await pg.query("insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price,notes) values ($1,$2,$3,$4,'Hummus',1,1.250,'Extra salt')",[other,f.a.tenantId,id,line.itemId])
 await pg.query('update restaurant_orders set subtotal=2.500,total=2.500 where id=$1',[id])
 body.total=body.subtotal=body.payments[0].amount='2.500'
 const second={...line,restaurantOrderItemId:other,notes:'Extra salt'}
 Object.assign(line,{notes:'No salt'})
 body.cartItems.push(second)
 if(mode==='swapped'){Object.assign(line,{notes:second.notes});second.notes='No salt'}
 if(mode==='missing'){body.cartItems.pop();line.quantity=2;line.total='2.500'}
 if(mode==='substituted')second.itemId=f.a2.line.itemId
 if(mode==='price'){line.unitPrice=line.total='1.251';second.unitPrice=second.total='1.249'}
 if(mode==='stale')await pg.query("update restaurant_orders set updated_at=updated_at+interval '1 second' where id=$1",[id])
 expect((await pay(body)).status).toBe(409)
 await unchanged(id)
})
