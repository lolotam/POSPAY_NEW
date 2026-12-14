/** @jest-environment node */
import {request,bill,drawer,pay,f,pg} from '@/lib/db/test-support/kitchen-settlement'
it.each(['pos','drawer'])('stores immutable service and line identity through %s',async writer=>{
 const body=await bill(),id=body.restaurantOrderId
 await pg.query('update restaurant_orders set server_id=$1 where id=$2',[f.cashier,id])
 const response=await (writer==='pos'?pay(body):drawer(body))
 expect(response.status).toBe(200)
 expect((await pg.query('select restaurant_order_no,restaurant_order_type,restaurant_server_name from sales where restaurant_order_id=$1',[id])).rows)
  .toEqual([{restaurant_order_no:id,restaurant_order_type:'takeaway',restaurant_server_name:'cashier'}])
 expect((await pg.query('select restaurant_order_item_id,restaurant_modifiers from sale_items where tenant_id=$1 and sale_id in (select id from sales where tenant_id=$1 and restaurant_order_id=$2)',[f.a.tenantId,id])).rows)
  .toEqual([{restaurant_order_item_id:body.cartItems[0].restaurantOrderItemId,restaurant_modifiers:[]}])
 expect((await pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})

it.each(['pos','drawer'])('retains each duplicate identity and its own instructions on %s replay',async writer=>{
 const body=await bill(),id=body.restaurantOrderId,line=body.cartItems[0],other=crypto.randomUUID()
 const table=crypto.randomUUID()
 await pg.query("insert into restaurant_tables(id,tenant_id,name,status,current_order_id) values ($1,$2,$3,'occupied',$4)",[table,f.a.tenantId,table,id])
 await pg.query("update restaurant_order_items set notes='Plain' where order_id=$1",[id])
 await pg.query("insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price,notes) values ($1,$2,$3,$4,'Hummus',1,1.250,'Hot')",[other,f.a.tenantId,id,line.itemId])
 await pg.query("insert into restaurant_order_items(tenant_id,order_id,item_id,item_name,quantity,unit_price) values ($1,$2,$3,'Removed',0,1.250)",[f.a.tenantId,id,line.itemId])
 await pg.query("update restaurant_orders set order_type='dine_in',table_id=$2,subtotal=2.500,total=2.500 where id=$1",[id,table])
 body.orderType='dine_in'
 body.total=body.subtotal=body.payments[0].amount='2.500'
 Object.assign(line,{notes:'Plain'})
 body.cartItems.unshift({...line,restaurantOrderItemId:other})
 Object.assign(body.cartItems[0],{notes:'Hot'})
 const key=crypto.randomUUID()
 async function settle(){
   const req=writer==='pos'?request('sales','POST',body):request('restaurant-orders/'+id,'PUT',{status:'completed',expectedUpdatedAt:body.expectedUpdatedAt,payments:body.payments})
   req.headers.set('Idempotency-Key',key)
   return writer==='pos'?(await import('../sales/route')).POST(req):(await import('../restaurant-orders/[id]/route')).PUT(req,{params:Promise.resolve({id})})
 }
 expect((await settle()).status).toBe(200)
 await pg.query("update restaurant_tables set name=$1 where id=$2",['New '+table,table])
 expect((await settle()).headers.get('Idempotent-Replay')).toBe('true')
 const rows=await pg.query('select s.restaurant_table_name,s.restaurant_server_name,i.restaurant_order_item_id,i.restaurant_notes,i.total from sale_items i join sales s on s.id=i.sale_id and s.tenant_id=i.tenant_id where s.tenant_id=$1 and s.restaurant_order_id=$2 order by i.restaurant_notes',[f.a.tenantId,id])
 expect(rows.rows).toEqual([[other,'Hot'],[line.restaurantOrderItemId,'Plain']].map(([item,notes])=>({restaurant_table_name:table,restaurant_server_name:null,restaurant_order_item_id:item,restaurant_notes:notes,total:'1.250'})))
 expect((await pg.query('select id from sale_items where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})
