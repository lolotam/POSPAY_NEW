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
