/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {expectEventLabels} from '@/lib/db/test-support/offline-event-labels'
import {registerPermissionOverrides,resetPermissionOverrides} from '@/lib/auth/roles'
import * as devices from '@/lib/pos/offline/device'
import {POST as approve} from '../pos/offline/reviews/[reviewId]/approve/route'
import {login,call} from '@/lib/db/test-support/offline-fixture'
import {POST as challenge} from '../pos/offline/quarantine/challenges/route'
import {POST} from '../pos/offline/quarantine/route'
import {POST as reset} from '../pos/offline/devices/[deviceId]/reset/route'
import {POST as status} from '../pos/offline/quarantine/status/route'
import {sealCommand,canonical,type QueueContext} from '@/lib/pos/offline/queue'
it.each([false,true])('accepts revoked historical evidence once without restoring authority or returning business data (manager assigned %s)',async assigned=>{
 const f=await commands()
 async function refused(res:Response,status:number,error='REGISTER_UNAVAILABLE'){
   expect([res.status,(await res.json()).error]).toEqual([status,error])
 }
 try{
   const tenantId=f.a.tenantId
   if(assigned)await f.pg.query('insert into pos_profile_users(tenant_id,pos_profile_id,user_id) values($1,$2,$3)',[tenantId,f.scope.posProfileId,f.colleague])
   const assignments=await f.pg.query('select user_id from pos_profile_users where tenant_id=$1 and pos_profile_id=$2 and user_id=$3',[tenantId,f.scope.posProfileId,f.colleague])
   expect(assignments.rows).toHaveLength(assigned?1:0)
   const account=crypto.randomUUID(),membershipId=crypto.randomUUID()
   await f.pg.query("insert into accounts(id,email,full_name,password_hash) values($1,'original@example.test','Original','test')",[account])
   await f.pg.query("insert into account_tenants(id,tenant_id,account_id,is_active) values($1,$2,$3,true)",[membershipId,tenantId,account])
   await f.pg.query("update users set account_id=$3 where tenant_id=$1 and id=$2",[tenantId,f.cashier,account])
   await f.pg.query("update pos_offline_grants set membership_id=$3 where tenant_id=$1 and id=$2",[tenantId,f.grantId,membershipId])
   const cmd=f.make(1,{scope:{...f.scope,membershipId}})
   await f.pg.query('update account_tenants set is_active=false where tenant_id=$1 and id=$2',[tenantId,membershipId])
   await f.pg.query('update users set is_active=false where tenant_id=$1 and id=$2',[tenantId,f.cashier])
   const signingKey=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const q={scope:f.scope,grant:f.token,recovery:f.rsa.publicKey.export({format:'jwk'}),recoveryId:'archive',signingKey} as unknown as QueueContext
   const box=await sealCommand(q,cmd)
   await f.pg.query("update pos_offline_devices set revoked_at=now(),revocation_reason='retired',revoked_by=enrolled_by where tenant_id=$1 and id=$2",[f.scope.tenantId,f.deviceId])
   const body={grant:f.token,deviceId:f.deviceId}
   async function prepare(items:object[],purpose='quarantine_upload'){
     const requestDigest=f.hash(canonical(items))
     const issue=await call(challenge,{...body,purpose,requestDigest})
     expect(issue.status).toBe(200)
     const {challengeId,challenge:value}=await issue.json()
     return {...body,items,challengeId,challenge:value,deviceProof:f.proof(canonical({challenge:value,purpose,requestDigest}))}
   }
   await refused(await call(challenge,{...body,grant:'invalid',purpose:'quarantine_upload',requestDigest:f.hash('x')}),403)
   await refused(await call(POST,await prepare([{...box,ciphertext:'invalid'}])),403,"INVALID_PROOF")
   await refused(await call(POST,await prepare([box],'quarantine_ack')),403)
   const input=await prepare([box])
   const response=await call(POST,input)
   expect(response.status).toBe(202)
   const {receipts}=await response.json()
   expect(Object.keys(receipts[0]).sort()).toEqual(['actionId','receipt','received'])
   await expectEventLabels(f,cmd.actionId,'quarantined','intake')
   await refused(await call(POST,input),403)
   expect((await (await call(POST,await prepare([box]))).json()).receipts).toEqual(receipts)
   await refused(await call(status,await prepare(receipts,'quarantine_upload')),403)
   login(f.colleague,tenantId,'manager')
   const check=await call(status,await prepare(receipts,'quarantine_ack'))
   const payload=await check.json()
   const pending=payload.results[0]
   expect(pending.state).toBe('review_pending')
   await refused(await call(reset,{acks:[pending.ack],userId:f.cashier},{deviceId:f.deviceId}),409)
   expect((await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[f.scope.tenantId,cmd.clientOrderId])).rows).toEqual([])
   expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
   expect(Object.keys(payload.publicKeys).length).toBeGreaterThan(0)
   const [review]=(await f.pg.query<{id:string,chain_digest:string}>('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,cmd.actionId])).rows
   const approval={decisionId:crypto.randomUUID(),expectedReviewVersion:'1',reason:'Verified archived bill',chainDigest:review.chain_digest}
   await refused(await call(approve,{...approval,chainDigest:'f'.repeat(64)},{reviewId:review.id}),409)
   const binding=jest.spyOn(devices,'locked')
   const accepted=await call(approve,approval,{reviewId:review.id})
   const checks=binding.mock.calls.length
   binding.mockRestore()
   expect(checks).toBe(0)
   const attribution=await f.pg.query(`select o.created_by,r.resolved_by,e.actor_user_id from pos_offline_reviews r
     join pos_offline_action_events e on e.tenant_id=r.tenant_id and e.review_id=r.id
     join restaurant_orders o on o.tenant_id=r.tenant_id and o.client_order_id=$3
     where r.tenant_id=$1 and r.id=$2 and e.decision_id=$4`,[tenantId,review.id,cmd.clientOrderId,approval.decisionId])
   expect(attribution.rows).toEqual([{created_by:f.cashier,resolved_by:f.colleague,actor_user_id:f.colleague}])
   expect([accepted.status,await accepted.json()]).toEqual([200,expect.objectContaining({result:expect.objectContaining({createdBy:f.cashier})})])
   const final=(await (await call(status,await prepare(receipts,'quarantine_ack'))).json()).results[0]
   expect(final.state).toBe('final_disposition_confirmed')
   registerPermissionOverrides({
     getPermissionOverride:(company,role,permission)=>company===tenantId&&role==='manager'&&permission==='manageSales'?false:undefined,
     getCustomRolePermission:null,getCustomRoleBaseRole:null,
   })
   try{
     await refused(await call(reset,{acks:[final.ack],userId:f.cashier},{deviceId:f.deviceId}),403)
   }finally{resetPermissionOverrides()}
   const trace=jest.spyOn(f.pg,'query')
   const done=await call(reset,{acks:[final.ack],userId:f.cashier},{deviceId:f.deviceId})
   const queries=trace.mock.calls.slice()
   trace.mockRestore()
   const cash=queries.findIndex(([sql])=>/pg_advisory_xact_lock\(hashtextextended\(/i.test(sql))
   expect(cash).toBeGreaterThanOrEqual(0)
   expect(queries[cash][1]).toContain(tenantId+':offline-cash:'+cmd.clientOrderId)
   expect(queries.findIndex(([sql])=>/from "pos_offline_devices".*for no key update/i.test(sql))).toBeGreaterThan(cash)
   expect([done.status,await done.json()]).toEqual([200,expect.objectContaining({token:expect.any(String)})])
 }finally{await f.pg.close()}
},120000)

import {cashBill} from '@/lib/db/test-support/offline-cash'
import {submitPortions,freezeBatch} from '@/lib/pos/offline/queue'
it('reviews ten protected cash preparations on a retired device without granting authority to the original user',async()=>{
 const f=await commands()
 try{
   const tenantId=f.a.tenantId
   const signingKey=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const q={scope:f.scope,grant:f.token,recovery:f.rsa.publicKey.export({format:'jwk'}),recoveryId:'archive',signingKey} as unknown as QueueContext
   const boxes=[],invalid=[]
   for(let i=1;i<=19;i+=2){
     const {common,body:payment,order}=await cashBill(f,i)
     const {batch}=submitPortions({...order,localRevision:0})
     const cmd=f.make(i+1,{...common,operation:'sale.create',body:{...payment,automatic:batch}})
     const frozen=await freezeBatch(batch,signingKey)
     if(i===1)invalid.push(await sealCommand(q,{...cmd,frozen:{...frozen,deviceSignature:f.proof('unrelated')}}))
     boxes.push(await sealCommand(q,{...cmd,frozen}))
   }
   await f.pg.query("update users set is_active=false where tenant_id=$1 and id=$2",[tenantId,f.cashier])
   await f.pg.query("update pos_offline_devices set revoked_at=now(),revocation_reason='retired',revoked_by=enrolled_by where tenant_id=$1 and id=$2",[f.scope.tenantId,f.deviceId])
   const body={grant:f.token,deviceId:f.deviceId}
   async function prepare(items:object[],purpose='quarantine_upload'){
     const requestDigest=f.hash(canonical(items))
     const issue=await call(challenge,{...body,purpose,requestDigest})
     expect(issue.status).toBe(200)
     const {challengeId,challenge:value}=await issue.json()
     return {...body,items,challengeId,challenge:value,deviceProof:f.proof(canonical({challenge:value,purpose,requestDigest}))}
   }
   const refused=await call(POST,await prepare(invalid))
   expect([refused.status,await refused.json()]).toEqual([403,{error:'INVALID_PROOF'}])
   const res=await call(POST,await prepare(boxes))
   expect(res.status).toBe(202)
   const {receipts}=await res.json()
   expect(receipts).toHaveLength(10)
   const reviews=await f.pg.query<{id:string,chain_digest:string}>("select id,chain_digest from pos_offline_reviews where tenant_id=$1 and category='quarantine'",[tenantId])
   expect(reviews.rows).toHaveLength(10)
   login(f.colleague,tenantId,'manager')
   const binding=jest.spyOn(devices,'locked')
   for(const review of reviews.rows){
     const decision={decisionId:crypto.randomUUID(),chainDigest:review.chain_digest,expectedReviewVersion:'1',reason:'Physical collection verified'}
     const response=await call(approve,decision,{reviewId:review.id})
     expect([response.status,(await response.json()).remainingAmount]).toEqual([200,'0.000'])
     expect((await call(approve,{...decision,decisionId:crypto.randomUUID()},{reviewId:review.id})).status).toBe(409)
   }
   const checks=binding.mock.calls.length
   binding.mockRestore()
   expect(checks).toBe(0)
   expect((await f.pg.query("select id from pos_offline_reviews where tenant_id=$1 and resolved_by=$2 and state='resolved'",[tenantId,f.colleague])).rows).toHaveLength(10)
   expect((await f.pg.query('select id from sales where tenant_id=$1 and created_by=$2',[tenantId,f.cashier])).rows).toHaveLength(10)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toHaveLength(0)
   const pending=await (await call(status,await prepare(receipts,'quarantine_ack'))).json()
   expect(pending.results.map((a:{state:string})=>a.state)).toEqual(Array(10).fill('review_pending'))
 }finally{await f.pg.close()}
},180000)

it('I3 locks distinct intake openings in order before processing the batch',async()=>{
 const f=await commands()
 try{
   const {tenantId,openingId}=f.scope
   const earlier=crypto.randomUUID()
   await f.pg.query(`insert into pos_opening_entries(id,tenant_id,branch_id,warehouse_id,user_id,pos_profile_id,entry_number,status)
     select $3,tenant_id,branch_id,warehouse_id,user_id,pos_profile_id,'archived','closed' from pos_opening_entries where tenant_id=$1 and id=$2`,[tenantId,openingId,earlier])
   const signingKey=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const q={scope:f.scope,grant:f.token,recovery:f.rsa.publicKey.export({format:'jwk'}),recoveryId:'archive',signingKey} as unknown as QueueContext
   const ids=[openingId,earlier].sort()
   const items=await Promise.all([ids[1],ids[0],ids[1]].map((id,index)=>sealCommand(q,f.make(index+1,{scope:{...f.scope,openingId:id}}))))
   const purpose='quarantine_upload',requestDigest=f.hash(canonical(items))
   const body={grant:f.token,deviceId:f.deviceId}
   const {challengeId,challenge:value}=await (await call(challenge,{...body,purpose,requestDigest})).json()
   const trace=jest.spyOn(f.pg,'query')
   const response=await call(POST,{...body,items,challengeId,challenge:value,deviceProof:f.proof(canonical({challenge:value,purpose,requestDigest}))})
   const queries=trace.mock.calls.slice()
   trace.mockRestore()
   expect(response.status).toBe(202)
   const locks=queries.filter(([sql])=>/from "pos_opening_entries".*for no key update/i.test(sql))
   expect(locks).toHaveLength(1)
   expect(locks[0][0]).toMatch(/order by "pos_opening_entries"."id" asc/i)
   expect(locks[0][1]?.filter(v=>ids.includes(String(v))).sort()).toEqual(ids)
   expect(queries.indexOf(locks[0])).toBeLessThan(queries.findIndex(([sql])=>/insert into "pos_offline_reviews"/i.test(sql)))
   expect((await f.pg.query('select id from pos_offline_reviews where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
