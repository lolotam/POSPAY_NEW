/** @jest-environment node */
import 'fake-indexeddb/auto'
import {localRegister} from '@/lib/db/test-support/offline-local'
import {completed,openStore,requestValue} from '../offline/store'
import {listDrafts,saveDraft,discardDraft} from '../offline/delivery-drafts'
import {restore,accept} from '../offline/queue'

it('upgrades v1 without retiring financial evidence',async()=>{
 const old=indexedDB.open('pospay-offline',1)
 old.onupgradeneeded=()=>old.result.createObjectStore('receipts').put('retained','prior')
 ;(await requestValue(old)).close()
 const db=await openStore()
 expect(db.version).toBe(2)
 expect(db.objectStoreNames.contains('deliveryDrafts')).toBe(true)
 expect(await requestValue(db.transaction('receipts').objectStore('receipts').get('prior'))).toBe('retained')
 db.close()
})

it('isolates encrypted edits and owns one revision across restart',async()=>{
 const {db,q:base,bill,id}=await localRegister()
 const q={...base,deliveryAllowed:true}
 const input={destination:{address:'secret street'},items:[{itemId:id(),quantity:1,unitPrice:'4.750'}],
   policyMode:null,policyRevision:null,feeProvenance:'unknown' as const,provisionalFee:null,provisionalTotal:null}
 const first=await saveDraft(db,q,'KWD',input)
 const other=await openStore()
 const results=await Promise.allSettled([db,other].map(conn=>saveDraft(conn,q,'KWD',input,first)))
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
 await expect(discardDraft(db,q,first)).rejects.toThrow()
 const rows=await requestValue(db.transaction('deliveryDrafts').objectStore('deliveryDrafts').getAll())
 expect(JSON.stringify(rows)).not.toContain('secret street')
 expect(await listDrafts(other,{...q,scope:{...q.scope,userId:id()}})).toEqual([])
 await expect(accept(db,q,{...bill,clientOrderId:first.id},'order.create',{})).rejects.toThrow()
 const tx=other.transaction('installation','readwrite')
 const store=tx.objectStore('installation'),key=[q.scope.tenantId,q.installationId]
 const read=store.get(key)
 read.onsuccess=()=>store.put({...read.result,writerLease:{until:Date.now()+5000}},key)
 await completed(tx)
 await expect(saveDraft(db,q,'KWD',input)).rejects.toThrow()
 expect((await restore(db,q)).actions).toEqual([])
 db.close();other.close()
 const reopened=await openStore()
 expect(await listDrafts(reopened,q)).toMatchObject([{id:first.id,revision:2,request:{clientOrderId:first.id}}])
 await expect(saveDraft(reopened,{...q,deliveryAllowed:false},'KWD',input)).rejects.toThrow('REGISTER_UNAVAILABLE')
 reopened.close()
})
