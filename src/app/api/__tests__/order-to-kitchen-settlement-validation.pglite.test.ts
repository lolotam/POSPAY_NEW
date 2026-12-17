/** @jest-environment node */
import {pg,bill,drawer,pay,request,PUT,f,unchanged} from '@/lib/db/test-support/kitchen-settlement'
it.each(['POS','orders'] as const)('uses the saved delivery fee when settling from %s',async writer=>{
 const body=await bill()
 const id=body.restaurantOrderId
 await pg.query("update restaurant_orders set order_type='delivery',status='open' where id=$1",[id])
 body.orderType='delivery'
 const update=(deliveryFee:string)=>PUT(request('restaurant-orders/'+id,'PUT',{
   expectedUpdatedAt:body.expectedUpdatedAt,deliveryAddress:'Block 2',deliveryPhone:'00123456',deliveryFee,
 }),{params:Promise.resolve({id})})
 expect((await update('0.0001')).ok).toBe(false)
 const updated=await update('0.750')
 expect(updated.status).toBe(200)
 const saved=await updated.json()
 expect(saved).toMatchObject({total:'1.250',subtotal:'1.250',deliveryFee:'0.750',deliveryPhone:'00123456'})
 body.expectedUpdatedAt=saved.updatedAt
 if(writer==='POS') {
   expect((await pay(body)).status).toBe(409)
 } else {
   const closed=await PUT(request('restaurant-orders/'+id,'PUT',{status:'closed',expectedUpdatedAt:body.expectedUpdatedAt}),
     {params:Promise.resolve({id})})
   expect(closed.status).toBe(200)
   body.expectedUpdatedAt=(await closed.json()).updatedAt
 }
 body.total=body.payments[0].amount='2.000'
 const result=writer==='POS'?await pay(body):await drawer(body)
 expect(result.status).toBe(200)
 if(writer==='POS') {
   const sale=await result.json()
   const completed=await PUT(request('restaurant-orders/'+id,'PUT',{
     status:'completed',skipSaleCreation:true,saleId:sale.id,expectedUpdatedAt:sale.restaurantOrderUpdatedAt,
   }),{params:Promise.resolve({id})})
   expect(completed.status).toBe(200)
 }
 expect((await pg.query(`select s.subtotal,s.total,o.delivery_fee,o.total as order_total
   from sales s join restaurant_orders o on o.id=s.restaurant_order_id and o.tenant_id=s.tenant_id
   where s.tenant_id=$1 and s.restaurant_order_id=$2`,[f.a.tenantId,id])).rows)
   .toEqual([{subtotal:'1.250',total:'2.000',delivery_fee:'0.750',order_total:'1.250'}])
})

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
