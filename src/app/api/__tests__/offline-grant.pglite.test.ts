/** @jest-environment node */
import { setup,login,enroll,pair,call,prove } from '@/lib/db/test-support/offline-fixture'
import { POST } from '../pos/offline/grants/route'
import {POST as download} from '../pos/offline/snapshot/route'
import {POST as resolveGap} from '../pos/offline/devices/[deviceId]/resolve-gap/route'
import {POST as confirm} from '../pos/offline/ready/route'
import { GET as access } from '../pos/offline/devices/[deviceId]/access/route'
import { grantWindow } from '@/lib/pos/offline/grant'
async function denied(res:Response,status:number,error:string){
 expect([res.status,await res.json()]).toEqual([status,{error}])
}
it('rejects refresh, stale or foreign sign-in and grants without a verified personal assertion',async()=>{
 const f=await setup()
 try{
   const key=pair()
   const {deviceId}=await enroll(f,key)
   const proof=crypto.randomUUID()
   const fresh={deviceId,proof,issuedAt:Date.now()}
   expect(grantWindow(fresh,deviceId,proof,Date.now())).toBe(true)
   expect(grantWindow(fresh,deviceId,proof,fresh.issuedAt+300000)).toBe(false)
   expect(grantWindow(fresh,crypto.randomUUID(),proof,Date.now())).toBe(false)
   expect(grantWindow(undefined,deviceId,proof,Date.now())).toBe(false)
   login(f.cashier,f.a.tenantId,'owner',{offlineSignIn:fresh})
   const body={deviceId,credentialId:crypto.randomUUID(),signInProof:proof,...await prove(key,{deviceId,purpose:'grant_issue'})}
   await denied(await call(POST,body),409,'UNLOCK_UNAVAILABLE')
   login(f.foreign,f.b.tenantId)
   await denied(await call(POST,body),403,'REGISTER_UNAVAILABLE')
   login(f.cashier,f.a.tenantId)
   await denied(await call(POST,body),403,'FRESH_SIGN_IN_REQUIRED')
   expect((await f.pg.query('select id from pos_offline_grants')).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

import { generateKeyPairSync,createHash,sign } from 'node:crypto'
import { isoCBOR } from '@simplewebauthn/server/helpers'
import { origin } from '@/lib/db/test-support/offline-fixture'
import { POST as issue } from '../pos/offline/challenges/route'
import { POST as register } from '../pos/offline/credentials/route'
import { POST as verify } from '../pos/offline/credentials/[credentialId]/verify/route'
import { signedPayload } from '@/lib/pos/offline/credential'
import { invalidatePermissionCache,loadPermissionsForRequest } from '@/lib/auth/permission-cache'

async function runGrantScenario(options:{role?:'owner'|'cashier';orderEntry?:true;withdrawTakeOrders?:boolean;check?:'stored'|'claims'}={}){
 const role=options.role??'owner'
 const f=await setup()
 try{
   const key=pair(),personal=pair(),server=pair()
   process.env.POS_OFFLINE_SIGNING_ID='current'
   process.env.POS_OFFLINE_SIGNING_KEY=server.privateKey.export({format:'pem',type:'pkcs8'}).toString()
   process.env.POS_OFFLINE_PUBLIC_KEYS=JSON.stringify({current:server.jwk})
   process.env.POS_OFFLINE_RECOVERY_ID='archive'
   process.env.POS_OFFLINE_RECOVERY_PUBLIC=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({format:'pem',type:'spki'}).toString()
   const {deviceId}=await enroll(f,key)
   const proof=crypto.randomUUID()
   if(role==='cashier')await f.pg.query("update users set role='cashier' where tenant_id=$1 and id=$2",[f.a.tenantId,f.cashier])
   login(f.cashier,f.a.tenantId,role,{offlineSignIn:{deviceId,proof,issuedAt:Date.now()},...(role==='cashier'?{businessType:'restaurant'}:{})})
   if(role==='cashier'){
     invalidatePermissionCache(f.a.tenantId)
     expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
   }
   const hash=(s:Buffer|string)=>createHash('sha256').update(s).digest()
   const id=hash('fixture credential')
   const common={id:id.toString('base64url'),rawId:id.toString('base64url'),type:'public-key'}
   const rp=hash('kitchen-a.test')
   async function ceremony(purpose:string,type:string){
     const data=await (await call(issue,{deviceId,purpose})).json()
     const client=Buffer.from(JSON.stringify({type,origin,challenge:data.challenge}))
     const deviceProof=sign('sha256',Buffer.from(data.challenge),{key:key.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
     return {client,options:data.options,body:{deviceId,challengeId:data.challengeId,challenge:data.challenge,deviceProof}}
   }
   const reg=await ceremony('credential_register','webauthn.create')
   const cose=isoCBOR.encode(new Map<number,unknown>([[1,2],[3,-7],[-1,1],[-2,new Uint8Array(Buffer.from(personal.jwk.x!,'base64url'))],[-3,new Uint8Array(Buffer.from(personal.jwk.y!,'base64url'))]]))
   const authData=Buffer.concat([rp,Buffer.from([69,0,0,0,0]),Buffer.alloc(16),Buffer.from([0,32]),id,cose])
   const attestationObject=Buffer.from(isoCBOR.encode(new Map<string,unknown>([['fmt','none'],['attStmt',new Map()],['authData',new Uint8Array(authData)]]))).toString('base64url')
   const registrationBody={...reg.body,response:{...common,clientExtensionResults:{prf:{enabled:true}},
     response:{attestationObject,clientDataJSON:reg.client.toString('base64url')}}}
   const disabled=await ceremony('credential_register','webauthn.create')
   await denied(await call(register,{...disabled.body,response:{...registrationBody.response,clientExtensionResults:{prf:{enabled:false}},
     response:{attestationObject,clientDataJSON:disabled.client.toString('base64url')}}}),409,'UNLOCK_UNAVAILABLE')
   const registration=await call(register,registrationBody)
   expect(registration.status).toBe(201)
   const {credentialId}=await registration.json()
   expect((await (await call(register,registrationBody)).json()).credentialId).toBe(credentialId)
   await denied(await call(issue,{deviceId,purpose:'credential_register',replace:credentialId}),403,'UNLOCK_UNAVAILABLE')
   for(const invalid of ['origin','rp','challenge','uv','counter','signature','handle']){
     const attempt=await ceremony('credential_assert','webauthn.get')
     const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:invalid==='origin'?'https://kitchen-b.test':origin,
       challenge:invalid==='challenge'?hash('different').toString('base64url'):attempt.body.challenge}))
     const bytes=Buffer.concat([invalid==='rp'?hash('kitchen-b.test'):rp,Buffer.from([invalid==='uv'?1:5,0,0,0,invalid==='counter'?0:2])])
     const sig=sign('sha256',Buffer.concat([bytes,hash(client)]),invalid==='signature'?key.privateKey:personal.privateKey)
     const assertionBody={...attempt.body,wrapVerified:true,response:{...common,clientExtensionResults:{},response:{
       signature:sig.toString('base64url'),userHandle:invalid==='handle'?common.id:reg.options.user.id,
       clientDataJSON:client.toString('base64url'),authenticatorData:bytes.toString('base64url')}}}
     if(invalid==='counter')await f.pg.query('update pos_offline_credentials set sign_count=1 where tenant_id=$1 and id=$2',[f.a.tenantId,credentialId])
     await denied(await call(verify,assertionBody,{credentialId}),403,'CREDENTIAL_BINDING_INVALID')
     expect((await f.pg.query('select consumed_at from pos_offline_challenges where tenant_id=$1 and id=$2',[f.a.tenantId,attempt.body.challengeId])).rows).toEqual([{consumed_at:null}])
     await denied(await call(verify,assertionBody,{credentialId}),403,'CHALLENGE_INVALID')
     await denied(await call(POST,{deviceId,credentialId,signInProof:proof,...await prove(key,{deviceId,purpose:'grant_issue'})}),403,'UNLOCK_UNAVAILABLE')
   }
   const assertion=await ceremony('credential_assert','webauthn.get')
   const auth=Buffer.concat([rp,Buffer.from([5,0,0,0,3])])
   const signature=sign('sha256',Buffer.concat([auth,hash(assertion.client)]),personal.privateKey).toString('base64url')
   const payload={...assertion.body,wrapVerified:true,response:{...common,clientExtensionResults:{},response:{
     signature,userHandle:reg.options.user.id,clientDataJSON:assertion.client.toString('base64url'),authenticatorData:auth.toString('base64url')}}}
   const checked=await call(verify,payload,{credentialId})
   expect(checked.status).toBe(200)
   await denied(await call(verify,payload,{credentialId}),403,'CHALLENGE_INVALID')
   const current=(id?:string)=>access(new Request(origin+'/api/pos/offline/devices/'+deviceId+'/access',{headers:{host:'kitchen-a.test',...(id?{'X-Offline-Grant':id}:{})}}),{params:Promise.resolve({deviceId})})
   expect((await current()).ok).toBe(true)
   const replacement=await call(issue,{deviceId,purpose:'credential_register',replace:credentialId})
   expect(replacement.status).toBe(200)
   expect((await replacement.json()).options.excludeCredentials[0].id).toBe(common.id)
   const grant=async()=>call(POST,{deviceId,credentialId,signInProof:proof,...(options.orderEntry?{orderEntry:true}:{}),...await prove(key,{deviceId,purpose:'grant_issue'})})
   if(options.withdrawTakeOrders){
     await f.pg.query(
       `insert into role_permission_overrides (id, tenant_id, role, custom_role_id, permission_key, is_granted)
        values ($1,$2,'cashier',null,'takeRestaurantOrders',false)`,
       [crypto.randomUUID(),f.a.tenantId],
     )
   }
   const res=await grant()
   expect(res.status).toBe(201)
   const data=await res.json()
   const claims=await signedPayload<{iat:number,exp:number,allowedActions:string[]}>(data.grant,data.publicKeys,'offline-pos',origin)
   if(role==='cashier'){
     if(options.check!=='claims'){
       const [stored]=(await f.pg.query('select permissions from pos_offline_grants where tenant_id=$1 and id=$2',[f.a.tenantId,data.grantId])).rows as Array<{permissions:string[]}>
       expect(Array.isArray(stored?.permissions)).toBe(true)
       if(options.withdrawTakeOrders)expect(stored.permissions).not.toContain('service.remove')
       else expect(stored.permissions).toContain('service.remove')
     }
     if(options.check!=='stored'){
       expect(Array.isArray(claims.allowedActions)).toBe(true)
       if(options.withdrawTakeOrders)expect(claims.allowedActions).not.toContain('service.remove')
       else expect(claims.allowedActions).toContain('service.remove')
     }
     return
   }
   expect(data.recoveryKey.kty).toBe('RSA')
   expect((await current(data.grantId)).status).toBe(200)
   await denied(await current(crypto.randomUUID()),403,'REGISTER_UNAVAILABLE')
   expect(claims.exp-claims.iat).toBe(86400)
   expect(claims).toMatchObject({tenantId:f.a.tenantId,userId:f.cashier,deviceId,credentialId,idleMinutes:5,allowedActions:[]})
   await denied(await grant(),403,'FRESH_SIGN_IN_REQUIRED')
   await f.pg.query("update users set is_active=false where tenant_id=$1 and id=$2",[f.a.tenantId,f.cashier])
   expect((await call(issue,{deviceId,purpose:'prepare'})).status).toBe(403)
   expect((await current()).status).toBe(403)
   await f.pg.query("update users set is_active=true where tenant_id=$1 and id=$2",[f.a.tenantId,f.cashier])
   const base={deviceId,grantId:data.grantId,grant:data.grant,openingId:f.openings[0].id}
   const request={...base,...await prove(key,{deviceId,purpose:'prepare'})}
   await denied(await call(download,{...request,openingId:f.openings[3].id}),409,'OPEN_SHIFT_REQUIRED')
   const snapshot=await call(download,request)
   expect(snapshot.status).toBe(200)
   const {snapshotId,manifest,content}=await snapshot.json()
   expect(content.menu.length).toBeGreaterThan(0)
   expect(content.menu.some((item:{id:string})=>item.id===f.b1.line.itemId)).toBe(false)
   expect(content.tenantId).toBe(f.a.tenantId)
   const ready={...base,snapshotId,manifest,counters:{device:0,receipt:0},checks:{shell:true,storage:true,credential:true,secure:true},
     ...await prove(key,{deviceId,purpose:'sync'})}
   const storage=await call(confirm,{...ready,checks:{...ready.checks,storage:false}})
   expect([storage.status,await storage.json()]).toEqual([400,{error:'Validation failed',
     details:[{field:'checks.storage',message:'Invalid input: expected true'}]}])
   const requestId=crypto.randomUUID()
   const confirmed=await call(confirm,ready,{},requestId)
   expect(confirmed.status).toBe(200)
   expect(await (await call(confirm,ready,{},requestId)).json()).toEqual(await confirmed.json())
   const mismatch={...ready,counters:{device:4,receipt:0},...await prove(key,{deviceId,purpose:'sync'})}
   expect((await call(confirm,mismatch)).status).toBe(409)
   const [gap]=(await f.pg.query('select storage_gap from pos_offline_devices where tenant_id=$1 and id=$2',[f.a.tenantId,deviceId])).rows
   expect(gap).toMatchObject({storage_gap:{reason:'COUNTER_MISMATCH'}})
   expect((await call(download,request)).status).toBe(409)
   const restore={decision:'restore',decisionId:crypto.randomUUID(),gapId:(gap as {storage_gap:{gapId:string}}).storage_gap.gapId,
     reason:'Verified',evidence:'Restored sealed journal',counters:ready.counters,proof:await prove(key,{deviceId,purpose:'prepare'})}
   await denied(await call(resolveGap,{...restore,counters:mismatch.counters},{deviceId}),409,'REGISTER_UNAVAILABLE')
   expect((await call(resolveGap,restore,{deviceId})).status).toBe(200)
   await denied(await current(data.grantId),403,'REGISTER_UNAVAILABLE')
   await denied(await call(download,{...base,...await prove(key,{deviceId,purpose:'prepare'})}),403,'REGISTER_UNAVAILABLE')
   await f.pg.transaction(async tx=>{
     await tx.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',[f.a.tenantId,deviceId])
     await tx.query(`with buyer as (insert into customers(tenant_id,name) values ($1,'Original grant') returning id)
       insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
       select d.tenant_id,d.branch_id,d.id,d.active_generation_id,$3,b.id,0,'KWD',5,8,5,d.enrolled_by
       from pos_offline_devices d cross join buyer b where d.tenant_id=$1 and d.id=$2`,[f.a.tenantId,deviceId,data.grantId])
   })
   const reserved=async()=> (await f.pg.query('select state,released_amount,archived_by from pos_offline_credit_allocations where tenant_id=$1 and grant_id=$2',[f.a.tenantId,data.grantId])).rows
   const replaceProof=await prove(key,{deviceId,purpose:'credential_register',replace:credentialId})
   const nextClient=Buffer.from(JSON.stringify({type:'webauthn.create',origin,challenge:replaceProof.challenge}))
   const nextId=hash('replacement credential')
   const next=pair().jwk
   const nextCose=isoCBOR.encode(new Map<number,unknown>([[1,2],[3,-7],[-1,1],[-2,new Uint8Array(Buffer.from(next.x!,'base64url'))],[-3,new Uint8Array(Buffer.from(next.y!,'base64url'))]]))
   const nextData=Buffer.concat([authData.subarray(0,55),nextId,nextCose])
   const attestation=isoCBOR.encode(new Map<string,unknown>([['fmt','none'],['attStmt',new Map()],['authData',new Uint8Array(nextData)]]))
   const replaceBody={deviceId,...replaceProof,response:{...registrationBody.response,id:nextId.toString('base64url'),rawId:nextId.toString('base64url'),
     response:{attestationObject:Buffer.from(attestation).toString('base64url'),clientDataJSON:nextClient.toString('base64url')}}}
   await denied(await call(register,replaceBody),409,'UNLOCK_UNAVAILABLE')
   await denied(await call(register,{...replaceBody,wrapVerified:true}),403,'CHALLENGE_INVALID')
   const renewed=await prove(key,{deviceId,purpose:'credential_register',replace:credentialId})
   const renewedClient=Buffer.from(JSON.stringify({type:'webauthn.create',origin,challenge:renewed.challenge}))
   const newRegistration={...replaceBody,...renewed,wrapVerified:true,response:{...replaceBody.response,
     response:{...replaceBody.response.response,clientDataJSON:renewedClient.toString('base64url')}}}
   expect(await reserved()).toEqual([{state:'active',released_amount:'0.000',archived_by:null}])
   expect((await call(register,newRegistration)).status).toBe(201)
   expect(await reserved()).toEqual([{state:'released',released_amount:'5.000',archived_by:f.cashier}])
   const history=await f.pg.query('select version, revoked_at is null as active from pos_offline_credentials where tenant_id=$1 and device_id=$2 order by version',[f.a.tenantId,deviceId])
   expect(history.rows).toEqual([{version:1,active:false},{version:2,active:true}])
   expect((await f.pg.query('select id from pos_offline_grants where tenant_id=$1',[f.a.tenantId])).rows).toHaveLength(1)
 }finally{await f.pg.close()}
}
it('issues one bounded grant after actual ES256 registration and assertion, never a second from the same login',async()=>{
 await runGrantScenario()
},120000)
it('does not persist service.remove when a cashier loses takeRestaurantOrders before grant issuance',async()=>{
 await runGrantScenario({role:'cashier',orderEntry:true,withdrawTakeOrders:true,check:'stored'})
},120000)
it('does not advertise service.remove in grant claims when a cashier loses takeRestaurantOrders before grant issuance',async()=>{
 await runGrantScenario({role:'cashier',orderEntry:true,withdrawTakeOrders:true,check:'claims'})
},120000)
it('persists and advertises service.remove for an eligible cashier with orderEntry',async()=>{
 await runGrantScenario({role:'cashier',orderEntry:true})
},120000)
it('includes settlement only on prepared order grants with cash',async()=>{
 const {allowedOperations}=await import('@/lib/pos/offline/grant')
 expect(allowedOperations(true,true)).toEqual(expect.arrayContaining(['sale.create','order.complete']))
 expect(allowedOperations(true,false)).not.toContain('sale.create')
 expect(allowedOperations(false,true)).toEqual([])
 // The money operations leave the register of a person who may not take the
 // money: the waiter whose company took createSales from his role keeps the
 // orders and the kitchen, and never the sale.
 expect(allowedOperations(true,true,true,false)).toEqual(['order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff'])
})
