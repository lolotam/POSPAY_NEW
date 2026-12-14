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
