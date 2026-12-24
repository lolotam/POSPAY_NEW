/** @jest-environment node */
import 'fake-indexeddb/auto'
import {syncOnce} from '../offline/sync'
import { openStore } from '../offline/store'
import { createVault,installationKey,personalKey,partitionKey } from '../offline/crypto'
import { prepareCash,confirmCash,disposition,accept,restore,sealCommand,submitPortions } from '../offline/queue'
async function setupQueue(){
 const id=()=>crypto.randomUUID()
 const scope={tenantId:id(),userId:id(),branchId:id(),activityId:id(),posProfileId:id(),deviceId:id()}
 const db=await openStore(),installationId=id(),snapshotId=id()
 const {key}=await createVault(scope,await personalKey(scope,new Uint8Array(32)))
 const signing=await installationKey()
 const recovery=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt'])
 const q={scope,installationId,snapshotId,grantId:id(),openingId:id(),warehouseId:id(),membershipId:null,key,signingKey:signing.privateKey,
   recovery:await crypto.subtle.exportKey('jwk',recovery.publicKey),recoveryId:'r',grant:'signed',evidence:{},check:async()=>60000,allowedActions:['order.create','line.update']}
 const tx=db.transaction(['installation','authority'],'readwrite')
 tx.objectStore('installation').put({deviceId:scope.deviceId,counters:{device:0,receipt:0},revision:0},[scope.tenantId,installationId])
 tx.objectStore('authority').put({snapshotId},partitionKey(scope))
 const bill={clientOrderId:id(),localRevision:0,orderType:'takeaway' as const,items:[{id:id(),itemId:id(),quantity:1,unitPrice:'4.750'}]}
 return {id,scope,db,q,bill,recovery}
}

it.each(['order.create','order.update','kitchen.send','kitchen.handoff','order.complete','split','dispatch'])('blocks delivery %s before enqueue',async operation=>{
 const {db,q,bill}=await setupQueue()
 const draft={...bill,orderType:'delivery' as const,deliveryFee:'0.000'}
 await expect(accept(db,q,draft,operation,draft)).rejects.toThrow('DELIVERY_REQUIRES_ONLINE')
 expect(()=>submitPortions(draft)).toThrow('DELIVERY_REQUIRES_ONLINE')
 expect((await restore(db,q)).actions).toEqual([])
 db.close()
})

it.each([false,true])('uploads every accepted sequence through cash review after rejection (intervening line: %s)',async intervening=>{
 const {db,q,bill,scope,id}=await setupQueue()
 q.allowedActions.push('kitchen.send','kitchen.handoff','sale.create','order.complete')
 const context={...q,cashEnabled:true,receiptPrefix:'ABCDE123'}
 const order=await accept(db,context,bill,'order.create',{items:bill.items,orderType:bill.orderType})
 const uploaded:import('../offline/queue').Command[]=[]
 const results=new Map<string,{actionId:string,outcome:string,reason?:string}>()
 const original=global.fetch
 const local=Object.getOwnPropertyDescriptor(global,'localStorage')
 Object.defineProperty(global,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify(partitionKey(scope))}})
 global.fetch=jest.fn(async(url,init)=>{
   if(url==='/api/auth/session')return Response.json({user:{id:scope.userId,tenantId:scope.tenantId}})
   if(String(url).endsWith('/challenges'))return Response.json({challenge:'hello',challengeId:id()})
   if(String(url).endsWith('/sync')){
     const actions:typeof uploaded=JSON.parse(String(init?.body)).actions
     uploaded.push(...actions)
     for(const {actionId,operation} of actions){
       results.set(actionId,actionId===order.tail?{actionId,outcome:'conflict'}:
         {actionId,outcome:operation==='sale.create'?'conflict':'resolved',reason:'PARENT_REJECTED'})
     }
   }
   return Response.json({results:[...results.values()]})
 }) as typeof fetch
 try{
   const run=()=>syncOnce(db,context,new AbortController().signal)
   await run()
   const input=intervening?await accept(db,context,order,'line.update',{id:bill.items[0].id,quantity:1}):order
   const submitted=submitPortions(input)
   const sent=await accept(db,context,submitted.bill,'kitchen.send',submitted.batch)
   const batch=disposition(submitted.batch,'handed')
   const report=await accept(db,context,{...sent,batches:[batch]},'kitchen.handoff',{batchId:batch.batchId,...batch.history[1]})
   const cash=await prepareCash(db,context,report,{request:{cartItems:[],payments:[{method:'cash',amount:'5.000'}],total:'4.750'},
     currency:'KWD',cashTendered:'5.000',change:'0.250',cashRetained:'4.750',amount:'4.750'})
   await confirmCash(db,context,cash.tail!)
   const accepted=(await restore(db,context)).actions
   await run()
   expect(uploaded.map(a=>a.actionId)).toEqual([order.tail])
   results.set(order.tail!,{actionId:order.tail!,outcome:'resolved'})
   await run() // Refresh the rejected order.
   await run() // Upload the line (if present) and send.
   expect(uploaded.at(-1)?.actionId).toBe(sent.tail)
   await run() // Upload the handoff and cash sale.
   const identity=({actionId,deviceSequence,idempotencyKey}:typeof uploaded[number])=>({actionId,deviceSequence,idempotencyKey})
   expect(uploaded.map(identity)).toEqual(accepted.map(identity))
   const saved=(await restore(db,context)).actions
   expect(saved.map(a=>a.state)).toEqual(accepted.map(a=>a.operation==='sale.create'?'conflict':'resolved'))
   expect(saved.at(-1)).toMatchObject({actionId:cash.tail,reason:'PARENT_REJECTED'})
 }finally{
   global.fetch=original
   if(local)Object.defineProperty(global,'localStorage',local)
   else Reflect.deleteProperty(global,'localStorage')
   db.close()
 }
})

it('commits the original bill, sequence, encrypted action and recovery proof together across tabs and restarts',async()=>{
 const {id,scope,db,q,bill,recovery}=await setupQueue()
 const start=()=>accept(db,q,bill,'order.create',{items:bill.items,orderType:bill.orderType})
 const results=await Promise.allSettled([start(),start()])
 expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1)
 const saved=await restore(db,q)
 expect(saved.bills[0]).toMatchObject({...bill,localRevision:1})
 const first=saved.actions[0]
 expect(first.deviceSequence).toBe('1')
 expect(first.actionId).not.toBe(first.idempotencyKey)
 expect(first.deviceProof).toBeTruthy()
 const box=await sealCommand(q,first)
 const raw=await crypto.subtle.decrypt({name:'RSA-OAEP'},recovery.privateKey,Buffer.from(box.wrapped,'base64url'))
 expect(raw.byteLength).toBe(32)
 await expect(accept(db,{...q,check:async()=>0},saved.bills[0],'line.update',{})).rejects.toThrow()
 await expect(accept(db,q,saved.bills[0],'sale.create',{})).rejects.toThrow()
 const change={...saved.bills[0],items:[{...bill.items[0],quantity:2}]}
 const abort=jest.spyOn(IDBObjectStore.prototype,'add').mockImplementationOnce(()=>{throw Error('quota')})
 await expect(accept(db,q,change,'line.update',{id:bill.items[0].id,quantity:2})).rejects.toThrow()
 abort.mockRestore()
 expect((await restore(db,q)).actions).toHaveLength(1)
 await accept(db,q,change,'line.update',{id:bill.items[0].id,quantity:2})
 db.close()
 const reopened=await openStore()
 const next=await restore(reopened,q)
 expect(next.actions[1]).toMatchObject({deviceSequence:'2',dependsOn:[first.actionId]})
 expect(next.bills[0].items[0].quantity).toBe(2)
 expect((await restore(reopened,{...q,scope:{...scope,userId:id()}})).actions).toEqual([])
 const original=global.fetch
 const calls:{challengeId:string,deviceProof:string,chains:unknown[],actions:typeof next.actions}[]=[]
 const local=Object.getOwnPropertyDescriptor(global,'localStorage')
 Object.defineProperty(global,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify(partitionKey(scope))}})
 let race=true
 let refreshed=false
 global.fetch=jest.fn(async(url,init)=>{
   if(url==='/api/auth/session')return Response.json({user:{id:scope.userId,tenantId:scope.tenantId}})
   if(race&&String(url).endsWith('/challenges')){
     race=false
     const store=reopened.transaction('bills','readwrite').objectStore('bills')
     const key=[...partitionKey(scope),bill.clientOrderId]
     const read=store.get(key)
     read.onsuccess=()=>store.put({...read.result,revision:99},key)
   }
   if(String(url).endsWith('/challenges'))return Response.json({challenge:'hello',challengeId:id()})
   if(String(url).includes('/actions?')){
     refreshed=true
     return Response.json({results:next.actions.map(a=>({actionId:a.actionId,outcome:'resolved'})),nextCursor:null})
   }
   calls.push(JSON.parse(String(init?.body)))
   if(calls.length===1)throw Error('lost')
   return Response.json({results:calls[1].actions.map(a=>({actionId:a.actionId,outcome:'conflict'}))})
 }) as typeof fetch
 try{
   const states:string[]=[]
   const run=()=>syncOnce(reopened,q,new AbortController().signal,async()=>{
     states.push((await restore(reopened,q)).actions[0].state)
   })
   await expect(run()).rejects.toThrow()
   expect(calls).toHaveLength(0)
   expect((await restore(reopened,q)).actions[0].manifest).toBeUndefined()
   const store=reopened.transaction('bills','readwrite').objectStore('bills')
   const key=[...partitionKey(scope),bill.clientOrderId]
   const read=store.get(key)
   read.onsuccess=()=>store.put({...read.result,revision:next.bills[0].localRevision},key)
   await expect(run()).rejects.toThrow('lost')
   expect(states).toContain('uploading')
   expect((await restore(reopened,q)).actions[0].state).toBe('unknown')
   await accept(reopened,q,next.bills[0],'line.update',{id:bill.items[0].id,quantity:2})
   await run()
   const {challengeId,deviceProof}=calls[1]
   expect(challengeId).not.toEqual(calls[0].challengeId)
   expect(deviceProof).not.toEqual(calls[0].deviceProof)
   expect(calls[1]).toEqual({...calls[0],challengeId,deviceProof})
   expect(refreshed).toBe(true)
   expect((await restore(reopened,q)).actions.map(a=>a.state)).toEqual(['resolved','resolved','queued'])
 }finally{
   global.fetch=original
   if(local)Object.defineProperty(global,'localStorage',local)
   else Reflect.deleteProperty(global,'localStorage')
 }
 reopened.close()
})

import {mergeBills} from '../offline/queue'
it('replaces stale projections only after a newer complete snapshot and retains unsynced changes',()=>{
 const bill={clientOrderId:'bill',orderType:'delivery' as const,items:[],localRevision:2,tail:'op'}
 const server={...bill,restaurantOrderId:'order',orderType:'takeaway' as const,localRevision:0,tail:undefined}
 const confirmed={actionId:'op',clientOrderId:'bill',state:'confirmed',snapshotId:'old'}
 expect(mergeBills([server],[bill],[confirmed],'new')).toEqual([{...server,localRevision:2}])
 expect(mergeBills([],[bill],[confirmed],'new')).toEqual([])
 expect(mergeBills([server],[bill],[confirmed],'old')).toEqual([bill])
 expect(mergeBills([server],[bill],[{...confirmed,state:'unknown'}],'new')).toEqual([bill])
})

import { commandSchema } from '@/lib/validation/schemas/offline-pos'
it('excludes split, settings and return actions from the full offline operation list and rejects them without queueing', async () => {
 const { db, q, bill } = await setupQueue()
 const supportedOperations: readonly string[] = commandSchema.shape.operation.options
 const unsupportedOperations = ['bill.split', 'settings.update', 'sale.return', 'sale.refund']
 const context = { ...q, allowedActions: [...supportedOperations] }
 try {
   expect(supportedOperations).toEqual([
     'order.create', 'order.update', 'line.add', 'line.update', 'line.remove',
     'kitchen.send', 'kitchen.handoff', 'sale.create', 'payment.verify', 'order.complete', 'service.remove',
   ])
   for (const operation of unsupportedOperations) {
     expect(supportedOperations).not.toContain(operation)
     await expect(accept(db, context, bill, operation, {})).rejects.toThrow('Unavailable')
   }
   expect((await restore(db, context)).actions).toHaveLength(0)
   const saved = await accept(db, context, bill, 'order.create', { items: bill.items, orderType: bill.orderType })
   expect(saved.localRevision).toBe(1)
   expect((await restore(db, context)).actions.map(action => action.operation)).toEqual(['order.create'])
 } finally {
   db.close()
 }
})
