/** @jest-environment node */
import 'fake-indexeddb/auto'
import {openStore} from '../offline/store'
import {partitionKey} from '../offline/crypto'
import {transfer,clearPartition} from '../offline/recovery'
it('never forwards evidence from another tenant or erases a receipt before final disposition',async()=>{
 const db=await openStore()
 const scope={tenantId:'A',userId:'U',activityId:'R',branchId:'B',deviceId:'D',posProfileId:'P'}
 const key=partitionKey(scope)
 const row={...scope,installationId:'I',publicKeys:{}}
 const tx=db.transaction(['actions','authority'],'readwrite')
 tx.objectStore('actions').put({id:'action',state:'queued',recoveryEnvelope:{grant:'protected'}},[...key,'action'])
 tx.objectStore('authority').put(row,key)
 const send=jest.fn()
 await expect(transfer(db,row,async()=>({tenantId:'other',id:'U'}),send)).rejects.toThrow()
 expect(send).not.toHaveBeenCalled()
 await expect(transfer(db,row,async()=>null,send)).rejects.toThrow()
 await expect(clearPartition(db,row,[],'unverified')).rejects.toThrow()
 const persisted=await new Promise(resolve=>{
  const req=db.transaction('actions').objectStore('actions').get([...key,'action'])
  req.onsuccess=()=>resolve(req.result)
 })
 expect(persisted).toMatchObject({state:'queued'})
 db.close()
})

it.each([null,{tenantId:'B',id:'U'}])('cancels a scheduled transfer after sign-out or company change (%j)',async next=>{
 const db=await openStore()
 const row={tenantId:'A',userId:'U',activityId:'R',branchId:'B',deviceId:'D',posProfileId:'P',installationId:'switch',publicKeys:{}}
 const signingKey=(await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])).privateKey
 const tx=db.transaction(['actions','installation'],'readwrite')
 tx.objectStore('installation').put({signingKey},['A','switch'])
 tx.objectStore('actions').put({id:'action',state:'queued',recoveryEnvelope:{grant:'protected'}},[...partitionKey(row),'action'])
 const session=jest.fn().mockResolvedValueOnce({tenantId:'A',id:'U'}).mockResolvedValueOnce({tenantId:'A',id:'U'}).mockResolvedValue(next)
 const send=jest.fn().mockResolvedValue({challenge:'nonce',challengeId:'id'})
 try{
   await expect(transfer(db,row,session,send)).rejects.toThrow('Register changed')
   expect(send.mock.calls.map(call=>call[0])).toEqual(['quarantine/challenges'])
 }finally{db.close()}
})

import {localRegister} from '@/lib/db/test-support/offline-local'
import {prepareCash,confirmCash,receipts,restore} from '../offline/queue'
it('keeps protected receipt documents distinct from transfer acknowledgements through failed transfer and sign-out',async()=>{
 const {db,bill,q}=await localRegister()
 const context={...q,cashEnabled:true,receiptPrefix:'ABCD1234'}
 const pending=await prepareCash(db,context,bill,{amount:'4.750',currency:'KWD',cashTendered:'5.000',cashRetained:'4.750',
   change:'0.250',request:{cartItems:[],payments:[{method:'cash',amount:'5.000'}],total:'4.750'}})
 await confirmCash(db,context,pending.tail!)
 const [cash]=(await restore(db,context)).actions
 const tx=db.transaction('receipts','readwrite')
 tx.objectStore('receipts').put({ack:'not-final',actionId:cash.actionId,state:'review_pending'},[...partitionKey(q.scope),cash.actionId])
 const row={...q.scope,installationId:q.installationId,publicKeys:{}}
 await expect(transfer(db,row,async()=>null,async()=>{throw Error('Unavailable')})).rejects.toThrow()
 await expect(clearPartition(db,row,[],'unverified')).rejects.toThrow()
 expect(await receipts(db,context)).toMatchObject([{amount:'4.750',receiptReference:'OFF-ABCD1234-00000001'}])
 expect(await receipts(db,{...q,scope:{...q.scope,tenantId:'other'}})).toEqual([])
 expect((await restore(db,q)).actions[0].state).toBe('queued')
 db.close()
})
