/** @jest-environment node */
import { f,pg,bill,drawer } from '@/lib/db/test-support/kitchen-settlement'
import { GET } from '@/app/api/kitchen-orders/[id]/route'
import { authWithCompany } from '@/lib/auth'
import { NextRequest } from 'next/server'

test('authorized settlement documents retain acknowledged withdrawals without mutations',async()=>{
  const body=await bill()
  expect((await drawer(body)).status).toBe(200)
  const {rows:[batch]}=await pg.query<{id:string}>('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])
  const load=()=>GET(new NextRequest('http://localhost/api/kitchen-orders/'+batch.id),{params:Promise.resolve(batch)})
  await pg.query("update branches set kitchen_output='cashier', timezone='Asia/Tokyo' where id=$1",[f.a1.branchId])
  await pg.query(`insert into restaurant_order_item_voids
    (tenant_id,branch_id,restaurant_order_id,restaurant_order_item_id,kitchen_order_item_id,quantity,reason,unit_price,value,voided_by,correction_id,acknowledged_by,acknowledged_at,voided_at)
    select tenant_id,$2,$3,restaurant_order_item_id,id,1,'Wrong dish',1.25,1.25,$4,gen_random_uuid(),$4,now(),now()
    from kitchen_order_items where kitchen_order_id=$1`,[batch.id,f.a1.branchId,body.restaurantOrderId,f.cashier])
  const snapshot=()=>Promise.all(['restaurant_orders','kitchen_orders','kitchen_order_items','restaurant_order_item_voids'].map(async table=>
    (await pg.query('select * from '+table+' order by id')).rows))
  const before=await snapshot()
  expect(await (await load()).json()).toMatchObject({branchTimeZone:'Asia/Tokyo',branchId:f.a1.branchId,outputMode:{kitchen:'cashier'},
    printItems:[{itemName:'Hummus',remainingQuantity:0,voidedQuantity:1}],withdrawals:[{quantity:1,reason:'Wrong dish'}]})
  expect(await snapshot()).toEqual(before)
  for(const [tenantId,id] of [[f.a.tenantId,f.otherBranch],[f.b.tenantId,f.foreign]]){
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId,id,role:'manager'}})
    expect((await load()).status).toBe(404)
  }
})

import {POST as create} from '@/app/api/restaurant-orders/route'
import {POST as send} from '@/app/api/restaurant-orders/[id]/send/route'
import {GET as orderDetail} from '@/app/api/restaurant-orders/[id]/route'
import {request} from '@/lib/db/test-support/kitchen-settlement'

test('rejected, replayed and empty sends cannot create another printable identity',async()=>{
  const response=await create(request('restaurant-orders','POST',{orderType:'takeaway',items:[
    {itemId:f.a1.line.itemId,itemName:'Hummus',quantity:1,unitPrice:'1.250'}]}))
  const {id,updatedAt}=await response.json()
  const params={params:Promise.resolve({id})}
  const key=crypto.randomUUID()
  const submit=(expectedUpdatedAt:string,token:string)=>{
    const req=request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt})
    req.headers.set('Idempotency-Key',token)
    return send(req,params)
  }
  const first=await (await submit(updatedAt,key)).json()
  expect(first.batch.id).toBeTruthy()
  expect((await (await submit(updatedAt,key)).json()).batch.id).toBe(first.batch.id)
  expect((await submit(updatedAt,crypto.randomUUID())).status).toBe(409)
  expect((await (await submit(first.order.updatedAt,crypto.randomUUID())).json()).batch).toBeNull()
  const detail=await orderDetail(new NextRequest('http://localhost/api/restaurant-orders/'+id),params)
  expect((await detail.json()).kitchenOrders).toMatchObject([{id:first.batch.id,withdrawals:[]}])
})

test('first manual print is durable, scoped to the tenant and branch and independent of the device',async()=>{
  const {POST}=await import('@/app/api/kitchen-orders/[id]/print/route')
  const body=await bill()
  expect((await drawer(body)).status).toBe(200)
  const {rows:[{id}]}=await pg.query<{id:string}>('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])
  const branchId=f.a1.branchId
  await pg.query("update branches set kitchen_output='cashier' where id=$1",[branchId])
  const print=(input:object={branchId,screen:'cashier'})=>POST(request('kitchen-orders/'+id+'/print','POST',input),{params:Promise.resolve({id})})
  const actor=(tenantId:string,userId:string,role:string)=>{
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId,id:userId,role,mode:'company',isOwner:role==='owner'}})
  }
  expect((await print({branchId,screen:'cashier',automatic:true,expectedUpdatedAt:'2020-01-01T00:00:00Z'})).status).toBe(409)
  expect((await print({})).status).toBe(400)
  expect((await print({branchId,screen:'kds'})).status).toBe(409)
  expect((await print({branchId:f.a2.branchId,screen:'cashier'})).status).toBe(404)
  actor(f.b.tenantId,f.foreign,'owner')
  expect((await print()).status).toBe(404)
  actor(f.a.tenantId,f.otherBranch,'manager')
  expect((await print()).status).toBe(404)
  const stamp=async()=> (await pg.query('select printed_at,printed_by from kitchen_orders where id=$1',[id])).rows[0]
  expect(await stamp()).toEqual({printed_at:null,printed_by:null})
  actor(f.a.tenantId,f.cashier,'owner')
  expect(await (await print()).json()).toEqual({copy:false})
  const detail=await GET(new NextRequest('http://localhost/api/kitchen-orders/'+id),{params:Promise.resolve({id})})
  expect(detail.status).toBe(200)
  expect(await detail.json()).not.toHaveProperty('printedBy')
  const first=await stamp()
  expect(first).toEqual({printed_at:expect.anything(),printed_by:f.cashier})
  actor(f.a.tenantId,f.colleague,'owner')
  expect(await (await print()).json()).toEqual({copy:true})
  expect(await stamp()).toEqual(first)
})

test('a live automatic claim wins once across users, later manual request is COPY',async()=>{
  const {POST}=await import('@/app/api/kitchen-orders/[id]/print/route')
  const createResult=await create(request('restaurant-orders','POST',{posOpeningEntryId:f.openings[0].id,orderType:'takeaway',items:[
    {itemId:f.a1.line.itemId,itemName:'Hummus',quantity:1,unitPrice:'1.250'}]}))
  const {id:orderId,updatedAt,branchId}=await createResult.json()
  expect([f.a1.branchId,f.a2.branchId]).toContain(branchId)
  const req=request('restaurant-orders/'+orderId+'/send','POST',{expectedUpdatedAt:updatedAt})
  const {batch}=await (await send(req,{params:Promise.resolve({id:orderId})})).json()
  await pg.query("update branches set kitchen_output='cashier' where id=$1",[branchId])
  const ctx={params:Promise.resolve({id:batch.id})}
  const detail=await (await GET(new NextRequest('http://localhost/api/kitchen-orders/'+batch.id),ctx)).json()
  const claim=(extra:object)=>POST(request('kitchen-orders/'+batch.id+'/print','POST',{branchId,screen:'cashier',...extra}),ctx)
  const auto={automatic:true,expectedUpdatedAt:detail.updatedAt}
  expect(await (await claim(auto)).json()).toEqual({copy:false})
  ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId:f.a.tenantId,id:f.colleague,role:'owner',mode:'company',isOwner:true}})
  expect(await (await claim(auto)).json()).toEqual({copy:true})
  expect(await (await claim({})).json()).toEqual({copy:true})
  await pg.query('update kitchen_orders set left_screen_at=now() where id=$1',[batch.id])
  expect((await claim(auto)).status).toBe(409)
})
