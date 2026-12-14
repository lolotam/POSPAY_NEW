/** @jest-environment node */
import {bill,drawer,pay,pg,f,PUT,request} from '@/lib/db/test-support/kitchen-settlement'
it.each(['pos','drawer'])('automatically submits at %s settlement once',async writer=>{
 const body=await bill()
 const result=await (writer==='pos'?pay(body):drawer(body))
 expect(result.status).toBe(200)
 expect((await pg.query('select batch_no,left_screen_at from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])).rows)
  .toEqual([{batch_no:1,left_screen_at:null}])
 expect((await pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})
it('cancels pending allocations and records withdrawals',async()=>{
 const body=await bill(),id=body.restaurantOrderId
 const header=crypto.randomUUID()
 await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no) values ($1,$2,$3,1)',[header,f.a.tenantId,id])
 await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,1)',[f.a.tenantId,header,body.cartItems[0].restaurantOrderItemId])
 const res=await PUT(request('restaurant-orders/'+id,'PUT',{expectedUpdatedAt:body.expectedUpdatedAt,status:'cancelled',cancellationReason:'Wrong order'}),{params:Promise.resolve({id})})
 expect(res.status).toBe(200)
 expect((await pg.query('select status from kitchen_order_items where kitchen_order_id=$1',[header])).rows).toEqual([{status:'cancelled'}])
 expect((await pg.query('select quantity from restaurant_order_item_voids where restaurant_order_id=$1',[id])).rows).toEqual([{quantity:1}])
})
it('retires prior dine-in work on completion without marking it served',async()=>{
 const body=await bill(),id=body.restaurantOrderId
 const table=crypto.randomUUID(),header=crypto.randomUUID()
 await pg.query("insert into restaurant_tables(id,tenant_id,name,status,current_order_id) values ($1,$2,'T','occupied',$3)",[table,f.a.tenantId,id])
 await pg.query("update restaurant_orders set order_type='dine_in',table_id=$1 where id=$2",[table,id])
 await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no) values ($1,$2,$3,1)',[header,f.a.tenantId,id])
 await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,1)',[f.a.tenantId,header,body.cartItems[0].restaurantOrderItemId])
 expect((await drawer(body)).status).toBe(200)
 expect((await pg.query('select extract(epoch from left_screen_at)::double precision as epoch from kitchen_orders where id=$1',[header])).rows).toEqual([{epoch:expect.any(Number)}])
 expect((await pg.query('select status from kitchen_order_items where kitchen_order_id=$1',[header])).rows).toEqual([{status:'cancelled'}])
})

describe.each(['pos','drawer'])('%s service matrix',writer=>{
 it.each(['dine_in','takeaway','delivery'])('retires only earlier dine-in work at %s payment',async type=>{
  for(const prior of [0,1,2]){
   const body=await bill(),id=body.restaurantOrderId
   const table=type==='dine_in'?crypto.randomUUID():null
   if(table)await pg.query("insert into restaurant_tables(id,tenant_id,name,status,current_order_id) values ($1,$2,$4,'occupied',$3)",[table,f.a.tenantId,id,table])
   body.orderType=type
   await pg.query('update restaurant_orders set order_type=$1,table_id=$2 where id=$3',[type,table,id])
   if(prior){
    const header=crypto.randomUUID()
    await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no) values ($1,$2,$3,1)',[header,f.a.tenantId,id])
    await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,1)',[f.a.tenantId,header,body.cartItems[0].restaurantOrderItemId])
    if(prior===2){
     await pg.query('update restaurant_order_items set quantity=2 where id=$1',[body.cartItems[0].restaurantOrderItemId])
     await pg.query('update restaurant_orders set subtotal=2.500,total=2.500 where id=$1',[id])
     body.cartItems[0].quantity=2
     body.cartItems[0].total=body.total=body.subtotal=body.payments[0].amount='2.500'
    }
   }
   const response=await (writer==='pos'?pay(body):drawer(body))
   expect(response.status).toBe(200)
   const batches=await pg.query('select batch_no,left_screen_at is null as visible from kitchen_orders where restaurant_order_id=$1 order by batch_no',[id])
   expect(batches.rows).toEqual([{batch_no:1,visible:!prior||!table},...(prior===2?[{batch_no:2,visible:true}]:[])])
   if(table && writer==='pos'){
    expect((await pg.query('select current_order_id from restaurant_tables where id=$1',[table])).rows).toEqual([{current_order_id:id}])
    const sale=await response.json()
    const completed=await PUT(request('restaurant-orders/'+id,'PUT',{status:'completed',skipSaleCreation:true,saleId:sale.id,expectedUpdatedAt:sale.restaurantOrderUpdatedAt}),{params:Promise.resolve({id})})
    expect(completed.status).toBe(200)
   }
   if(table)expect((await pg.query('select current_order_id from restaurant_tables where id=$1',[table])).rows).toEqual([{current_order_id:null}])
  }
 },60000)
 it('refuses unpaid dine-in settlement without a table',async()=>{
  const body=await bill()
  body.orderType='dine_in'
  await pg.query("update restaurant_orders set order_type='dine_in' where id=$1",[body.restaurantOrderId])
  expect((await (writer==='pos'?pay(body):drawer(body))).status).toBe(400)
  expect((await pg.query('select id from sales where restaurant_order_id=$1',[body.restaurantOrderId])).rows).toEqual([])
 })
})

it.each(['takeaway','dine_in'])('freezes a legacy %s allocation at linked completion without sending again',async type=>{
 const body=await bill(),id=body.restaurantOrderId
 if(type==='dine_in'){
   const table=crypto.randomUUID()
   await pg.query("insert into restaurant_tables(id,tenant_id,name,status,current_order_id) values ($1,$2,$4,'occupied',$3)",[table,f.a.tenantId,id,table])
   await pg.query("update restaurant_orders set order_type='dine_in',table_id=$2 where id=$1",[id,table])
   body.orderType=type
 }
 const sale=await (await pay(body)).json()
 expect(sale.id).toBeTruthy()
 // Model a pre-deployment invoice whose restaurant completion was interrupted.
 const batch=await pg.query<{id:string}>('update kitchen_orders set batch_no=null where restaurant_order_id=$1 returning id',[id])
 await pg.query('update kitchen_order_items set submitted_quantity=null where kitchen_order_id=$1',[batch.rows[0].id])
 const complete=()=>PUT(request('restaurant-orders/'+id,'PUT',{status:'completed',skipSaleCreation:true,saleId:sale.id,expectedUpdatedAt:sale.restaurantOrderUpdatedAt}),{params:Promise.resolve({id})})
 expect((await complete()).status).toBe(200)
 const allocations=await pg.query('select i.status,i.legacy_baseline_quantity,b.left_screen_at is null as visible from kitchen_orders b join kitchen_order_items i on i.kitchen_order_id=b.id and i.tenant_id=b.tenant_id where b.restaurant_order_id=$1',[id])
 expect(allocations.rows).toEqual([{legacy_baseline_quantity:1,status:type==='dine_in'?'cancelled':'pending',visible:type!=='dine_in'}])
 expect((await pg.query('select id from kitchen_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})
