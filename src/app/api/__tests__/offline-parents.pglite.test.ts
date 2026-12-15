/** @jest-environment node */
import {setup,pair,enroll} from '@/lib/db/test-support/offline-fixture'
import {NextRequest} from 'next/server'
import {DELETE as warehouse} from '../warehouses/[id]/route'
import {DELETE as profile} from '../pos-profiles/[id]/route'
import {logAndBroadcast} from '@/lib/websocket/broadcast'
jest.mock('@/lib/websocket/broadcast',()=>({logAndBroadcast:jest.fn()}))

it('refuses deletion before any change or notification for current and retired registers',async()=>{
 const f=await setup()
 try{
   const {deviceId}=await enroll(f,pair())
   const {warehouseId,posProfileId}=f.openings[0]
   const request=new NextRequest('https://kitchen-a.test/api',{method:'DELETE'})
   for(const retired of [false,true]){
     if(retired)await f.pg.query("update pos_offline_devices set revoked_at=now(),revoked_by=enrolled_by,revocation_reason='replace' where tenant_id=$1 and id=$2",[f.a.tenantId,deviceId])
     for(const [route,id] of [[profile,posProfileId],[warehouse,warehouseId]] as const){
       const res=await route(request,{params:Promise.resolve({id})})
       expect([res.status,await res.json()]).toEqual([409,{error:'REGISTER_HISTORY_EXISTS'}])
     }
     expect(logAndBroadcast).not.toHaveBeenCalled()
   }
   expect((await f.pg.query('select id from pos_offline_devices where tenant_id=$1 and id=$2',[f.b.tenantId,deviceId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
