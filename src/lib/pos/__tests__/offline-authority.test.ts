/** @jest-environment node */
import { assessAuthority } from '../offline/authority'
const minute=60000
const start=1700000000000
const authority={issuedAt:start,expiresAt:start+1440*minute,lastCompleteSync:start}
const initial={wall:start,mono:0,epoch:'one',elapsed:0}
const tick=(age:number)=>({wall:start+age*minute,mono:age*minute,epoch:'one'})
it.each([[15,'active'],[1379,'active'],[1380,'warning'],[1439,'warning'],[1440,'expired']] as const)(
  'ignores online JWT timeout and enforces signed age at %i minutes',(age,status)=>{
    expect(assessAuthority(authority,initial,tick(age)).status).toBe(status)
  })
it('uses the earliest deadline even after a partial upload or a successful health check',()=>{
  const grant={...authority,expiresAt:start+30*minute}
  expect(assessAuthority(grant,initial,tick(30)).status).toBe('expired')
  const partial={...authority,lastCompleteSync:start-60*minute,healthAt:start+1380*minute,uploadAt:start+1380*minute}
  expect(assessAuthority(partial,initial,tick(1380)).status).toBe('expired')
})
it('suspends after restart, lost continuity, sleep or rollback without lowering high water',()=>{
  const after=assessAuthority(authority,initial,tick(60)).checkpoint!
  for(const now of [{...tick(61),epoch:'two'},tick(59),{...tick(120),mono:61*minute}]){
    const result=assessAuthority(authority,after,now)
    expect(result.status).toBe('uncertain')
    expect(result.checkpoint?.elapsed).toBeGreaterThanOrEqual(60*minute)
  }
  expect(assessAuthority(authority,null,tick(1)).status).toBe('uncertain')
})

import 'fake-indexeddb/auto'
import { openStore, checkpointAuthority } from '../offline/store'
import { partitionKey } from '../offline/crypto'
const scope={tenantId:'a',activityId:'food',branchId:'a1',deviceId:'d',userId:'u',posProfileId:'p'}
it('retains the highest elapsed value and locks uncertainty across transactions',async()=>{
  const db=await openStore()
  const tx=db.transaction('authority','readwrite')
  tx.objectStore('authority').put({elapsedCheckpoints:initial,wrappedDataKey:'intact'},partitionKey(scope))
  expect((await checkpointAuthority(db,scope,authority,tick(60))).status).toBe('active')
  expect((await checkpointAuthority(db,scope,authority,tick(59))).status).toBe('uncertain')
  expect((await checkpointAuthority(db,scope,authority,tick(61))).status).toBe('uncertain')
  const req=db.transaction('authority').objectStore('authority').get(partitionKey(scope))
  await new Promise<void>(resolve=>{req.onsuccess=()=>resolve()})
  expect(req.result).toMatchObject({lockState:'locked',wrappedDataKey:'intact',elapsedCheckpoints:{elapsed:60*minute}})
  db.close()
})
it('refuses other tenders, extra channels and credit even if a caller supplies them with cash',async()=>{
 const {cashOnly}=await import('../offline/authority')
 const cash={method:'cash',amount:'4.750'}
 const request={payments:[cash],total:'4.750'}
 expect(cashOnly(request)).toBe(true)
 for(const method of ['knet','card','bank_transfer','gift_card','credit','advance','terminal']){
   expect(cashOnly({...request,payments:[cash,{...cash,method}]})).toBe(false)
   expect(cashOnly({...request,payments:[{...cash,method}]})).toBe(false)
 }
 for(const field of ['isReturn','giftCardId','loyaltyPointsRedeemed','amountPaid','creditAmount','paymentMethod','paymentLink','customerId'])
   expect(cashOnly({...request,[field]:1})).toBe(false)
})
