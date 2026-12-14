/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {call,prove} from '@/lib/db/test-support/offline-fixture'
import {canonical,type Command} from '@/lib/pos/offline/queue'
import {boundary} from '@/lib/pos/offline/sync'
import {POST} from '../pos/offline/sync/route'
import {GET} from '../pos/offline/actions/route'

it('checks frozen ancestry, commits ordered prefixes and permits independent bills',async()=>{
 const f=await commands()
 try{
   const first=f.make()
   const child=f.make(2,{operation:'line.add',clientOrderId:first.clientOrderId,dependsOn:[first.actionId],body:f.line})
   const last=f.make(3)
   const batch=async(actions:Command[],broken=false)=>{
     const chains=[...new Set(actions.map(a=>a.clientOrderId))].map(id=>{
       const header=boundary(actions.filter(a=>a.clientOrderId===id))
       const digest=f.hash(canonical(header))
       return {...header,digest,signature:f.proof(broken?'bad':digest)}
     })
     return call(POST,{formatVersion:1,chains,actions,deviceId:f.deviceId,currentGrantId:f.grantId,...await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})})
   }
   expect((await batch([first],true)).ok).toBe(false)
   expect((await batch(Array(51).fill(first))).ok).toBe(false)
   const res=await batch([first,child,last])
   expect(res.status).toBe(200)
   const {results}=await res.json()
   expect(results.map((r:{outcome:string})=>r.outcome)).toEqual(['confirmed','confirmed','confirmed'])
   expect(results[0].restaurantOrderId).toBe(results[1].restaurantOrderId)
   expect((await (await batch([first])).json()).results[0].outcome).toBe('replayed')
   const list=await GET(new Request('https://kitchen-a.test/api/pos/offline/actions?deviceId='+f.deviceId+'&limit=2',{headers:{host:'kitchen-a.test'}}))
   expect((await list.json()).results).toHaveLength(2)
 }finally{await f.pg.close()}
},120000)
