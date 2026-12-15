/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger',()=>({...jest.requireActual('@/lib/ai/error-logger'),logError:jest.fn()}))
import {commands} from '@/lib/db/test-support/offline-commands'
import {call} from '@/lib/db/test-support/offline-fixture'
import {direct} from '@/lib/pos/offline/replay'
it('rolls back a partial create and station reservation while preserving a single scoped review',async()=>{
 const f=await commands()
 try{
   const cmd=f.make(1,{body:{orderType:'delivery',items:[f.line,{...f.line,id:crypto.randomUUID(),itemId:f.b1.line.itemId}]}})
   const send=()=>call(req=>direct(req,'order.create'),{prepared:cmd},{},cmd.idempotencyKey as ReturnType<typeof crypto.randomUUID>)
   for(let n=0;n<2;n++)expect((await send()).status).toBe(409)
   const args=[f.scope.tenantId,cmd.clientOrderId]
   expect((await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',args)).rows).toEqual([])
   expect((await f.pg.query('select revision from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.scope.tenantId,cmd.actionId])).rows).toEqual([{revision:1}])
   expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

import {preparedKitchen,submit} from '@/lib/db/test-support/offline-commands'
import {logAndBroadcast} from '@/lib/websocket/broadcast'
it('rolls back the batch when a submitted allocation is rejected',async()=>{
 const f=await commands()
 try{
   const cmd=await preparedKitchen(f)
   await f.pg.exec("alter table kitchen_order_items add constraint fixture_hold check (submitted_quantity is null) not valid")
   expect((await submit(cmd)).status).toBe(409)
   expect((await f.pg.query('select id from kitchen_orders where tenant_id=$1 and id=$2',[f.a.tenantId,cmd.frozen.batchId])).rows).toEqual([])
   expect(logAndBroadcast).not.toHaveBeenCalled()
 }finally{await f.pg.close()}
},120000)

import * as operations from '@/lib/branches/operations'
import {AbortWrite} from '@/lib/idempotency'
import {NextResponse} from 'next/server'

it.each(['order.create','kitchen.send'])('propagates database failures without holding %s for manager review',async operation=>{
 const f=await commands()
 const resolve=jest.spyOn(operations,'resolveBranch')
 try{
   const cmd=operation==='order.create'?f.make():await preparedKitchen(f)
   for(const code of ['40P01','55P03','57014','40001']){
     const failure=Object.assign(new Error('statement failed'),{code})
     for(const error of [failure,new Error('query failed',{cause:failure}),
       Object.assign(new AbortWrite(NextResponse.json({error:'Unavailable'},{status:409})),{cause:failure})]){
       resolve.mockRejectedValueOnce(error)
       await expect(submit(cmd)).rejects.toBe(error instanceof AbortWrite?failure:error)
       for(const tenant of [f.a,f.b]){
         const args=[tenant.tenantId,cmd.actionId]
         expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1 and id=$2',args)).rows).toEqual([])
         expect((await f.pg.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',args)).rows).toEqual([])
       }
     }
   }
   expect((await submit(cmd)).status).toBe(200)
 }finally{resolve.mockRestore();await f.pg.close()}
},120000)

import {logError} from '@/lib/ai/error-logger'
import {cashBill} from '@/lib/db/test-support/offline-cash'
import * as salesRoute from '../sales/route'
import * as orderRoute from '../restaurant-orders/[id]/route'

it.each(['sale.create','order.complete'])('B1 retries nested 5xx and lock failures for %s without review or pin',async operation=>{
 const f=await commands()
 try{
   const {order,pay,complete}=await cashBill(f)
   const selling=operation==='sale.create'
   const sale=selling?null:await (await submit(pay)).json()
   const cmd=selling?pay:complete(sale.id,sale.restaurantOrderUpdatedAt)
   const clean=async()=>{
     for(const tenant of [f.a,f.b]){
       const args=[tenant.tenantId,cmd.actionId]
       expect((await f.pg.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',args)).rows).toEqual([])
       expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1 and id=$2',args)).rows).toEqual([])
     }
     expect((await f.pg.query('select pending_offline_action_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,order.id])).rows).toEqual([{pending_offline_action_id:null}])
   }
   const unavailable=NextResponse.json({error:'Unavailable'},{status:503})
   const spy=selling?jest.spyOn(salesRoute,'POST').mockResolvedValueOnce(unavailable):jest.spyOn(orderRoute,'PUT').mockResolvedValueOnce(unavailable)
   try{await expect(submit(cmd)).rejects.toThrow('503')}finally{spy.mockRestore()}
   await clean()
   const table=selling?'sales':'restaurant_orders'
   for(const code of ['40P01','55P03','57014','40001']){
     await f.pg.exec(`create or replace function fail_nested() returns trigger language plpgsql as $$
       begin raise exception 'nested lock failure' using errcode='${code}'; end $$;
       create trigger test_nested before ${selling?'insert':'update'} on ${table} for each row execute function fail_nested()`)
     jest.mocked(logError).mockClear()
     await expect(submit(cmd)).rejects.toThrow('Offline settlement failed with HTTP 500')
     expect(jest.mocked(logError).mock.calls.some(([,error])=>{
       const failure=error as {code?:string,cause?:{code?:string}}
       return (failure.cause?.code??failure.code)===code
     })).toBe(true)
     await clean()
     await f.pg.exec(`drop trigger test_nested on ${table}`)
   }
   expect((await submit(cmd)).status).toBe(200)
 }finally{await f.pg.close()}
},120000)

it('B1 keeps a nested stock refusal in review',async()=>{
 const f=await commands()
 try{
   const {pay}=await cashBill(f)
   const {tenantId,warehouseId}=f.scope
   await f.pg.query('update items set track_stock=true where tenant_id=$1 and id=$2',[tenantId,f.line.itemId])
   await f.pg.query('insert into warehouse_stock(tenant_id,item_id,warehouse_id,current_stock) values($1,$2,$3,1)',[tenantId,f.line.itemId,warehouseId])
   const spy=jest.spyOn(salesRoute,'POST')
   try{
     expect((await submit(pay)).status).toBe(409)
     expect((await spy.mock.results[0].value).status).toBe(400)
   }finally{spy.mockRestore()}
   expect((await f.pg.query('select reason_code from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,pay.actionId])).rows).toEqual([{reason_code:expect.stringMatching(/^Insufficient stock/)}])
 }finally{await f.pg.close()}
},120000)
