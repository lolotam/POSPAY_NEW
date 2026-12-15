/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {call,login} from '@/lib/db/test-support/offline-fixture'
import {broadcastChange} from '@/lib/websocket/broadcast'
import {direct} from '@/lib/pos/offline/replay'
it('recovers immutable first-online and offline commands through ordinary cleanup and day 30',async()=>{
 const f=await commands()
 try{
   const cmd=f.make(1,{origin:'online'})
   const send=(action:object)=>call(req=>direct(req,'order.create'),{prepared:action},{},cmd.idempotencyKey as ReturnType<typeof crypto.randomUUID>)
   const first=await send(cmd)
   expect(first.status).toBe(200)
   const saved=await first.json()
   expect(saved.clientOrderId).toBe(cmd.clientOrderId)
   await f.pg.query('delete from idempotency_keys where tenant_id=$1',[f.scope.tenantId])
   for(const days of [0,1,3,30]){
     await f.pg.query("update pos_offline_devices set last_sync_at=now()-$1*interval '1 day' where tenant_id=$2 and id=$3",[days,f.scope.tenantId,f.deviceId])
     for(let i=0;i<25;i++)expect(await (await send(cmd)).json()).toEqual(saved)
   }
   expect(broadcastChange).toHaveBeenCalledTimes(1)
   expect(broadcastChange).toHaveBeenCalledWith(f.scope.tenantId,'restaurant-order','created',saved.id,undefined,{branchIds:[f.scope.branchId]})
   expect((await send({...cmd,body:{}})).ok).toBe(false)
   expect((await send({actionId:cmd.actionId})).ok).toBe(false)
   expect((await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[f.scope.tenantId,cmd.clientOrderId])).rows).toHaveLength(1)
   login(f.foreign,f.b.tenantId)
   expect((await send(cmd)).ok).toBe(false)
 }finally{await f.pg.close()}
},120000)

import {preparedKitchen,submit} from '@/lib/db/test-support/offline-commands'
import {logAndBroadcast} from '@/lib/websocket/broadcast'
it('recovers the original kitchen batch without sending the preparation hint twice',async()=>{
 const f=await commands()
 try{
   const cmd=await preparedKitchen(f)
   const first=await submit(cmd)
   expect(first.status).toBe(200)
   const value=await first.json()
   await f.pg.query('delete from idempotency_keys where tenant_id=$1',[f.a.tenantId])
   const now=Date.now()
   const time=jest.spyOn(Date,'now').mockReturnValue(now+30*86400000)
   try{
     for(let i=0;i<100;i++)expect(await (await submit(cmd)).json()).toEqual(value)
   }finally{time.mockRestore()}
   expect(logAndBroadcast).toHaveBeenCalledTimes(1)
   expect(logAndBroadcast).toHaveBeenCalledWith(f.a.tenantId,'kitchen-order','created',cmd.frozen.batchId,
     {branchIds:[f.scope.branchId]},{restaurantOrderId:cmd.restaurantOrderId})
 }finally{await f.pg.close()}
},120000)
