/** @jest-environment node */
import {setup} from '@/lib/db/test-support/offline-fixture'
import {GET as devices} from '../pos/offline/devices/route'
import {GET as actions} from '../pos/offline/actions/route'
import {GET as reviews} from '../pos/offline/reviews/route'
import {POST as recover} from '../pos/offline/quarantine/challenges/route'
it('uses tenant ownership and the trusted proxy hop for register reads and recovery',async()=>{
 const f=await setup()
 try{
   process.env.NEXT_PUBLIC_BASE_DOMAIN='test'
   process.env.TRUSTED_PROXY_HOPS='1'
   const internal='https://0.0.0.0:3000/api/pos/offline/devices?branchId='+f.a1.branchId
   const good='kitchen-a.test'
   for(const host of ['kitchen-b.test','test','0.0.0.0:3000',good+', kitchen-b.test','']){
     const headers={'x-forwarded-host':host,origin:'https://'+good}
     for(const route of [devices,actions,reviews]){
       const res=await route(new Request(internal,{headers}))
       expect([res.status,await res.json()]).toEqual([403,{error:'REGISTER_UNAVAILABLE'}])
     }
     const res=await recover(new Request(internal,{method:'POST',headers}))
     expect([res.status,await res.json()]).toEqual([403,{error:'REGISTER_UNAVAILABLE'}])
   }
   for(const route of [devices,actions,reviews]){
     const other=await route(new Request(internal,{headers:{host:'kitchen-b.test',origin:'https://kitchen-b.test'}}))
     expect([other.status,await other.json()]).toEqual([403,{error:'REGISTER_UNAVAILABLE'}])
   }
   const headers={'x-forwarded-host':'wrong.test, '+good}
   expect((await devices(new Request(internal,{headers}))).status).toBe(200)
   expect((await devices(new Request('https://'+good+'/api/pos/offline/devices?branchId='+f.a1.branchId))).status).toBe(403)
 }finally{await f.pg.close()}
},120000)
