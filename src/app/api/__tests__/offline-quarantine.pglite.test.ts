/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {call} from '@/lib/db/test-support/offline-fixture'
import {POST as challenge} from '../pos/offline/quarantine/challenges/route'
import {POST} from '../pos/offline/quarantine/route'
import {POST as reset} from '../pos/offline/devices/[deviceId]/reset/route'
import {POST as status} from '../pos/offline/quarantine/status/route'
import {sealCommand,canonical,type QueueContext} from '@/lib/pos/offline/queue'
it('accepts revoked historical evidence once without restoring authority or returning business data',async()=>{
 const f=await commands()
 try{
   const cmd=f.make()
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
   expect((await call(challenge,{...body,grant:'invalid',purpose:'quarantine_upload',requestDigest:f.hash('x')})).ok).toBe(false)
   expect((await call(POST,await prepare([{...box,ciphertext:'invalid'}]))).ok).toBe(false)
   const input=await prepare([box])
   const response=await call(POST,input)
   expect(response.status).toBe(202)
   const {receipts}=await response.json()
   expect(Object.keys(receipts[0]).sort()).toEqual(['actionId','receipt','received'])
   expect((await call(POST,input)).ok).toBe(false)
   expect((await (await call(POST,await prepare([box]))).json()).receipts).toEqual(receipts)
   const check=await call(status,await prepare(receipts,'quarantine_ack'))
   const pending=(await check.json()).results[0]
   expect(pending.state).toBe('review_pending')
   expect((await call(reset,{acks:[pending.ack],userId:f.cashier},{deviceId:f.deviceId})).ok).toBe(false)
   expect((await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[f.scope.tenantId,cmd.clientOrderId])).rows).toEqual([])
   expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
