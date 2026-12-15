/** @jest-environment node */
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
