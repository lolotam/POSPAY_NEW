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
   const second=await issue()
   expect(second.status).toBe(200)
   expect((await f.pg.query('select id from pos_offline_challenges where tenant_id=$1 and id=$2',[f.a.tenantId,challengeId])).rows).toEqual([])
   expect((await f.pg.query('select id from pos_offline_challenges where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
   await f.pg.query("update rate_limit_attempts set attempts=1000 where category='offline-challenge'")
   const blocked=await issue()
   expect([blocked.status,await blocked.json()]).toEqual([429,{error:'RATE_LIMITED'}])
   expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
 }finally{await f.pg.close()}
},120000)

import {commands} from '@/lib/db/test-support/offline-commands'
import {POST as recovery} from '../pos/offline/quarantine/challenges/route'
it('charges malformed routing only to the IP and isolates verified recovery identities',async()=>{
 const f=await commands()
 try{
   const issue=(grant:string)=>call(recovery,{deviceId:f.deviceId,grant,purpose:'quarantine_upload',requestDigest:f.hash('evidence')})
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
