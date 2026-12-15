/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
import {submitPortions,freezeBatch,disposition} from '@/lib/pos/offline/queue'
import {logAndBroadcast} from '@/lib/websocket/broadcast'
import {login} from '@/lib/db/test-support/offline-fixture'
import {GET} from '../kitchen-orders/route'
import {PUT} from '../kitchen-orders/[id]/route'
import {NextRequest} from 'next/server'
it('recovers departed obligations independently from active preparation and resolves one revision',async()=>{
 const f=await commands()
 const real=jest.requireActual<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
 const previous=globalThis.__broadcastProcessor
 const delivered=jest.fn()
 globalThis.__broadcastProcessor=delivered
 try{
   const base='https://kitchen-a.test/api/kitchen-orders'
   const get=async(q:string)=>(await GET(new NextRequest(base+'?'+q))).json()
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const eligible=['unspecified','not_handed','uncertain']
   let id=''
   for(const [i,state] of (['unspecified','not_handed','uncertain','handed'] as const).entries()){
     const parent=f.make(2*i+1)
     const order=await (await submit(parent)).json()
     const {batch}=submitPortions({...order,localRevision:0})
     const frozen=await freezeBatch(state==='unspecified'?batch:disposition(batch,state),key)
     const cmd=f.make(2*i+2,{operation:'kitchen.send',body:batch,clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId]})
     expect((await submit({...cmd,frozen})).status).toBe(200)
     if(i===0)id=batch.batchId
     await f.pg.query('update kitchen_orders set left_screen_at=now() where tenant_id=$1 and id=$2',[f.a.tenantId,batch.batchId])
   }
   delivered.mockClear()
   jest.mocked(logAndBroadcast).mockImplementation(real.logAndBroadcast)
   const initial=await GET(new NextRequest(base+'?activeOnly=true'))
   expect(initial.headers.get('X-Kitchen-Offline-Delivery')).toBe('1')
   const query='offlineDeliveryRequired=true'
   const tickets=await get(query)
   expect(tickets.map((v:{offlineHandoff:string})=>v.offlineHandoff).sort()).toEqual(eligible.sort())
   expect(await get('activeOnly=true')).toEqual([])
   expect(tickets.some((row:{id:string})=>row.id===id)).toBe(true)
   const put=(revision:number)=>PUT(new NextRequest(base+'/'+id,{method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
     body:JSON.stringify({action:'resolve_delivery',revision,reason:'Verified at pass'})}),{params:Promise.resolve({id})})
   expect((await put(2)).status).toBe(409)
   expect(delivered).not.toHaveBeenCalled()
   const resolved=await put(1)
   expect([resolved.status,await resolved.json()]).toEqual([200,expect.objectContaining({offlineDeliveryRequired:false})])
   expect(delivered).toHaveBeenCalledTimes(1)
   expect(delivered).toHaveBeenCalledWith(expect.objectContaining({tenantId:f.a.tenantId,id,
     entityType:'kitchen-order',action:'updated',branchIds:[f.a1.branchId]}))
   expect(await get(query)).toHaveLength(2)
   expect((await get('activeOnly=false')).find((row:{id:string})=>row.id===id).offlineHandoff).toBe('resolved')
   expect(await get('activeOnly=true')).toEqual([])
   login(f.foreign,f.b.tenantId)
   expect(await get(query)).toEqual([])
 }finally{globalThis.__broadcastProcessor=previous;await f.pg.close()}
},120000)

import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
it('recovers the required delivery subset after 30 automatic settlements and repeated uploads',async()=>{
 const f=await commands()
 try{
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const pending=[]
   for(let i=0;i<30;i++){
     const {order,body,common}=await cashBill(f,2*i+1)
     const {batch}=submitPortions({...order,localRevision:0})
     const frozen=await freezeBatch(i%3===0?disposition(batch,'handed'):batch,key)
     const pay=f.make(2*i+2,{...common,operation:'sale.create',body:{...body,automatic:batch}})
     const cmd={...pay,frozen}
     const res=await attempt(cmd)
     expect([i,res.status]).toEqual([i,200])
     expect(await (await attempt(cmd)).json()).toEqual(await res.json())
     if(i%3!==0)pending.push(batch.batchId)
   }
   const tickets=await (await GET(new NextRequest('https://kitchen-a.test/api/kitchen-orders?offlineDeliveryRequired=true'))).json()
   expect(tickets.map((row:{id:string})=>row.id).sort()).toEqual(pending.sort())
   expect((await f.pg.query('select id from kitchen_orders where tenant_id=$1',[f.a.tenantId])).rows).toHaveLength(30)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},180000)
