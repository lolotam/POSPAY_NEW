/** @jest-environment node */
import {sendBatch,retryDelay} from '../offline/sync'
import 'fake-indexeddb/auto'
import {localRegister} from '@/lib/db/test-support/offline-local'
import {accept,restore,prepareCash} from '../offline/queue'
import {quoteCash} from '../offline/cash'
import {partitionKey} from '../offline/crypto'
import {listDrafts,saveDraft,discardDraft} from '../offline/delivery-drafts'
import {openStore} from '../offline/store'
import {syncOnce} from '../offline/sync'

it.each(['lost','no proof','wrong key','wrong quantity'])('reconciles %s without blocking uploads',async fault=>{
 const {db,q:base,id,bill}=await localRegister()
 const q={...base,deliveryAllowed:true}
 const first=await saveDraft(db,q,'KWD',{destination:{},items:[{itemId:bill.items[0].itemId,unitPrice:'4.750',quantity:1}],
   policyMode:'manual',policyRevision:null,manualFee:'0.000',feeProvenance:'manual',provisionalFee:'0.000',provisionalTotal:'4.750'})
 await accept(db,q,bill,'order.create',{orderType:'takeaway',items:bill.items})
 const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),original=global.fetch
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify(partitionKey(q.scope))}})
 const requests:unknown[]=[]
 const now=new Date().toISOString()
 const sent={outcome:'CONFIRMED',orderId:id(),orderNo:'RO-1',currency:'KWD',deliveryFee:'0.000',amountDue:'4.750',
   clientOrderId:first.id,acceptedAt:now,updatedAt:now,kitchen:{state:'sent',batchId:id(),sentQuantity:1}}
 global.fetch=async(path,init)=>{
   if(path==='/api/auth/session')return Response.json({user:{id:q.scope.userId,tenantId:q.scope.tenantId}})
   if(String(path).includes('/actions?'))return Response.json({results:[]})
   const body=JSON.parse(String(init?.body))
   if(String(path).endsWith('/challenges'))return Response.json({challenge:'nonce',challengeId:id()})
   if(body.actions)return Response.json({results:[{actionId:body.actions[0].actionId,outcome:'confirmed'}]})
   requests.push(body.draft)
   if(requests.length===1&&fault==='lost')throw Error('offline')
   const patch=requests.length>1?{}:fault==='no proof'?{kitchen:null}:fault==='wrong key'?{clientOrderId:id()}:
     {kitchen:{...sent.kitchen,sentQuantity:2}}
   return Response.json({...sent,...patch},{headers:{'X-Draft-Revision':'1','X-Draft-Key':first.id}})
 }
 try{
   await syncOnce(db,q,new AbortController().signal)
   expect((await restore(db,q)).actions).toMatchObject([{deviceSequence:'1',state:'confirmed'}])
   const [pending]=await listDrafts(db,q)
   expect(pending.state).toBe('RETRY_PENDING')
   await expect(discardDraft(db,q,pending)).rejects.toThrow()
   await syncOnce(db,q,new AbortController().signal)
   db.close()
   const restart=await openStore()
   expect(await listDrafts(restart,q)).toMatchObject([{state:'CONFIRMED_SENT',sent}])
   await syncOnce(restart,q,new AbortController().signal)
   expect(requests).toEqual([first.request,first.request])
   const order={...bill,clientOrderId:first.id,orderType:'delivery' as const,deliveryFee:'0.000',
     restaurantOrderId:sent.orderId,confirmedVersion:now,deliveryEvidence:{version:now,fee:'0.000'},
     items:bill.items.map(item=>({...item,sentQuantity:item.quantity}))}
   const quote=quoteCash(order,{currency:'KWD',menu:[{id:order.items[0].itemId,price:'4.750'}],cashTendered:'5.000',links:[],taxes:[]})
   await prepareCash(restart,{...q,cashEnabled:true,receiptPrefix:'ABCDE123'},order,quote)
   expect((await restore(restart,q)).actions.map(a=>a.operation).sort()).toEqual(['order.create','sale.create'])
   expect(await listDrafts(restart,q)).toMatchObject([{state:'CONFIRMED_SENT',sent}])
   restart.close()
 }finally{
   global.fetch=original
   if(saved)Object.defineProperty(globalThis,'localStorage',saved)
   else Reflect.deleteProperty(globalThis,'localStorage')
   db.close()
 }
})

it('retains unknown results through 20 interruptions and backs off without duplicating actions',async()=>{
 const ids=['one','two']
 const transport=jest.fn().mockRejectedValue(Error('connection'))
 for(let i=0;i<20;i++)expect(await sendBatch(ids,transport)).toEqual({one:'unknown',two:'unknown'})
 expect(transport).toHaveBeenCalledTimes(20)
 expect(await sendBatch(ids,async()=>[{actionId:'two',outcome:'confirmed'}])).toEqual({one:'unknown',two:'confirmed'})
 expect([0,1,2,3,4,5,6].map(i=>retryDelay(i,0,0))).toEqual([1000,2000,4000,8000,16000,30000,30000])
 expect(retryDelay(2,70,0)).toBe(70000)
})

import {pendingBatch} from '../offline/sync'

function kitchenChain(state:string){
 return [
   {actionId:'send',operation:'kitchen.send',body:{batchId:'B'},state,dependsOn:[]},
   {actionId:'report',operation:'kitchen.handoff',body:{batchId:'B'},state:'queued',
     dependsOn:['send'],idempotencyKey:'original'}
 ] as Parameters<typeof pendingBatch>[0]
}

it('replays the original handoff after acceptance of the batch',()=>{
 const rows=kitchenChain('confirmed')
 expect(pendingBatch(rows)).toEqual([{actionId:'report',operation:'kitchen.handoff',
   body:{batchId:'B'},dependsOn:['send'],idempotencyKey:'original'}])
})

it.each(['queued','conflict','blocked'])('holds the handoff while the send is %s',state=>{
 const rows=kitchenChain(state)
 expect(pendingBatch(rows).map(a=>a.actionId)).not.toContain('report')
})

it('uploads the original handoff after a decline and stops retrying once the server resolves it',()=>{
 const rows=kitchenChain('confirmed')
 rows[1].dependsOn=['payment']
 rows.splice(1,0,{...rows[0],actionId:'payment',operation:'payment.verify',body:{},state:'resolved',dependsOn:['send']})
 expect(pendingBatch(rows)).toMatchObject([{actionId:'report',idempotencyKey:'original',dependsOn:['payment']}])
 rows[2]={...rows[2],state:'resolved',reason:'PARENT_REJECTED'}
 expect(pendingBatch(rows)).toEqual([])
})

it('blocks descendants only, preserving original IDs after lost replies',()=>{
 const rows=[{actionId:'a',state:'conflict',dependsOn:[]},{actionId:'b',state:'queued',dependsOn:['a']},
 {actionId:'c',state:'uploading',dependsOn:[]}]
 expect(pendingBatch(rows as Parameters<typeof pendingBatch>[0])).toEqual([{actionId:'c',dependsOn:[]}])
})

import {deliveryQueue} from '../offline/sync'
it('reconciles 30 original batches after missed, delayed and repeated notifications without reopening departures',()=>{
 const rows=Array.from({length:30},(_,n)=>({id:String(n),offlineDeliveryRequired:n%3===0,
   offlineHandoffRevision:2,active:false,leftScreenAt:'2026-12-14',offlineHandoff:n%3===0?'uncertain':'handed'}))
 const recovered=deliveryQueue([...rows,...rows,...rows.map(row=>({...row,offlineDeliveryRequired:true,offlineHandoffRevision:1}))])
 expect(recovered.outstanding).toHaveLength(10)
 expect(recovered.history).toHaveLength(20)
 expect(recovered.outstanding.every(row=>!row.active)).toBe(true)
 expect(deliveryQueue([]).outstanding).toEqual([])
})

import {presentationState} from '../offline/sync'
it('protects originals during upload and keeps frozen retries as copies',()=>{
 const send={operation:'kitchen.send',body:{batchId:'B'},state:'queued'}
 expect(presentationState([send]).B).toBe('original')
 expect(presentationState([{...send,state:'uploading'}]).B).toBe('uploading')
 expect(presentationState([{...send,manifest:'signed'}]).B).toBe('copy')
 expect(presentationState([{...send,state:'confirmed'}]).B).toBe('confirmed')
})

it('retries blocked descendants once their parent is resolved',()=>{
 const rows=[{actionId:'p',state:'resolved',dependsOn:[]},{actionId:'c',state:'blocked',dependsOn:['p']},
 {actionId:'k',state:'queued',dependsOn:['c']},{actionId:'other',state:'queued',dependsOn:[]}]
 expect(pendingBatch(rows as Parameters<typeof pendingBatch>[0]).map(row=>row.actionId)).toEqual(['c','k','other'])
})
