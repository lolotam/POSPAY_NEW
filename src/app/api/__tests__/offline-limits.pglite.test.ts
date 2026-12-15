/** @jest-environment node */
import {setup,pair,enroll,call} from '@/lib/db/test-support/offline-fixture'
import {POST} from '../pos/offline/challenges/route'
it('limits ceremonies per trusted client IP and removes only expired challenges',async()=>{
 const f=await setup()
 try{
   const {deviceId}=await enroll(f,pair())
   const issue=()=>call(POST,{deviceId,purpose:'prepare'})
   const first=await issue()
   const {challengeId}=await first.json()
   await f.pg.query("update pos_offline_challenges set expires_at=now()-interval '2 hours' where tenant_id=$1 and id=$2",[f.a.tenantId,challengeId])
   const outside=await f.pg.query<{tenant_id:string,id:string}>(`insert into pos_offline_challenges(tenant_id,branch_id,user_id,purpose,challenge_digest,session_digest,binding,expires_at)
     select tenant_id,branch_id,user_id,'enroll',repeat('a',64),repeat('b',64),'{}',now()+interval '1 hour'
     from pos_opening_entries where (tenant_id=$1 and branch_id=$2) or (tenant_id=$3 and branch_id=$4)
     returning tenant_id,id`,[f.a.tenantId,f.a2.branchId,f.b.tenantId,f.b1.branchId])
   expect(outside.rows).toHaveLength(2)
   for(const row of outside.rows)await f.pg.query("update pos_offline_challenges set expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",[row.tenant_id,row.id])
   const second=await issue()
   expect(second.status).toBe(200)
   expect((await f.pg.query('select id from pos_offline_challenges where tenant_id=$1 and id=$2',[f.a.tenantId,challengeId])).rows).toEqual([])
   for(const row of outside.rows)expect((await f.pg.query('select id from pos_offline_challenges where tenant_id=$1 and id=$2',[row.tenant_id,row.id])).rows).toEqual([{id:row.id}])
   await f.pg.query("update rate_limit_attempts set attempts=1000 where category='offline-challenge'")
   const blocked=await issue()
   expect([blocked.status,await blocked.json()]).toEqual([429,{error:'RATE_LIMITED'}])
   expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
 }finally{await f.pg.close()}
},120000)

import * as rateLimit from '@/lib/auth/rate-limit'
import {commandsFor,commands} from '@/lib/db/test-support/offline-commands'
import {POST as recovery} from '../pos/offline/quarantine/challenges/route'
it('charges malformed routing only to the IP and isolates verified recovery identities',async()=>{
 const f=await commands()
 try{
   const issue=(grant:string)=>issueFrom('192.0.2.37',f.deviceId,grant)
   const counters=async()=> (await f.pg.query<{key:string,category:string,attempts:number}>('select key,category,attempts from rate_limit_attempts where category like $1 order by category',['offline-recovery%'])).rows
   expect((await issue('invalid')).status).toBe(403)
   expect(await counters()).toEqual([expect.objectContaining({category:'offline-recovery-ip',attempts:1})])
   await f.pg.query("insert into rate_limit_attempts(key,category,attempts,first_attempt_at,updated_at) select 'other-'||n,'offline-recovery-grant',120,now(),now() from generate_series(1,4096)n")
   expect((await issue(f.token)).status).toBe(200)
   const key=f.hash(f.deviceId+':'+f.grantId)
   expect((await counters()).find(r=>r.key===key)).toMatchObject({attempts:1})
   await f.pg.query("update rate_limit_attempts set attempts=120 where category='offline-recovery-grant' and key=$1",[key])
   const blocked=await issue(f.token)
   expect([blocked.status,await blocked.json()]).toEqual([429,{error:'RATE_LIMITED'}])
   await f.pg.query("update rate_limit_attempts set attempts=1000 where category='offline-recovery-ip'")
   expect((await issue('invalid')).status).toBe(429)
 }finally{await f.pg.close()}
},120000)

function issueFrom(forwarded:string,deviceId:string,grant:string){
 return recovery(new Request('https://kitchen-a.test/api/pos/offline/quarantine/challenges',{
   method:'POST',headers:{host:'kitchen-a.test',origin:'https://kitchen-a.test','Content-Type':'application/json','x-forwarded-for':forwarded},
   body:JSON.stringify({grant,deviceId,purpose:'quarantine_upload',requestDigest:'a'.repeat(64)})
 }))
}
it('isolates the trusted rightmost IP and retains a verified grant limit across networks',async()=>{
 const f=await commands()
 const hops=process.env.TRUSTED_PROXY_HOPS
 process.env.TRUSTED_PROXY_HOPS='1'
 try{
   const other=await commandsFor(f,'1.250',f.server)
   const a='192.0.2.10', b='192.0.2.20'
   const send=(ip:string)=>issueFrom(ip,f.deviceId,f.token)
   expect((await send(b+', '+a)).status).toBe(200)
   await f.pg.query("update rate_limit_attempts set attempts=599 where category='offline-recovery-ip' and key=$1",[a])
   expect((await issueFrom('192.0.2.99, '+a,f.deviceId,'invalid')).status).toBe(403)
   for(let i=1;i<=3;i++){
     const refused=await issueFrom('198.51.100.'+i+', '+a,f.deviceId,f.token)
     expect([refused.status,await refused.json()]).toEqual([429,{error:'RATE_LIMITED'}])
   }
   const attempts=await f.pg.query("select attempts from rate_limit_attempts where category='offline-recovery-ip' and key=$1",[a])
   expect(attempts.rows).toEqual([{attempts:601}])
   expect((await issueFrom(a+', '+b,other.deviceId,other.token)).status).toBe(200)
   const key=f.hash(f.deviceId+':'+f.grantId)
   await f.pg.query("update rate_limit_attempts set attempts=120 where category='offline-recovery-grant' and key=$1",[key])
   expect((await send(b)).status).toBe(429)
   expect((await send('198.51.100.77')).status).toBe(429)
   expect((await issueFrom(b,other.deviceId,other.token)).status).toBe(200)
 }finally{
   if(hops===undefined)delete process.env.TRUSTED_PROXY_HOPS
   else process.env.TRUSTED_PROXY_HOPS=hops
   await f.pg.close()
 }
},120000)

it('evicts the oldest denial at 4096 without denying an unrelated address',async()=>{
 const limit=jest.spyOn(rateLimit,'consumeRateLimitAttempt').mockResolvedValue({limited:true,attempts:601,retryAfterMs:60000})
 const send=(n:number)=>issueFrom('198.18.'+Math.floor(n/256)+'.'+n%256,'00000000-0000-4000-8000-000000000000','invalid')
 try{
   for(let i=0;i<=4096;i++)expect((await send(i)).status).toBe(429)
   expect(limit).toHaveBeenCalledTimes(4097)
   expect((await send(4096)).status).toBe(429)
   expect(limit).toHaveBeenCalledTimes(4097)
   expect((await send(0)).status).toBe(429)
   expect(limit).toHaveBeenCalledTimes(4098)
   limit.mockResolvedValue({limited:false,attempts:1})
   expect((await send(5000)).status).toBe(403)
 }finally{limit.mockRestore()}
},60000)

it('skips a missing IP without sharing a bucket or losing grant limits',async()=>{
 const f=await commands()
 try{
   const issue=(grant:string)=>call(recovery,{deviceId:f.deviceId,grant,purpose:'quarantine_upload',requestDigest:f.hash('evidence')})
   expect((await issue('invalid')).status).toBe(403)
   expect((await issue(f.token)).status).toBe(200)
   const key=f.hash(f.deviceId+':'+f.grantId)
   expect((await f.pg.query("select key,category,attempts from rate_limit_attempts where category like 'offline-recovery-%'")).rows)
     .toEqual([{key,category:'offline-recovery-grant',attempts:1}])
   await f.pg.query("update rate_limit_attempts set attempts=120 where category='offline-recovery-grant' and key=$1",[key])
   const refused=await issue(f.token)
   expect([refused.status,await refused.json()]).toEqual([429,{error:'RATE_LIMITED'}])
 }finally{await f.pg.close()}
},120000)
