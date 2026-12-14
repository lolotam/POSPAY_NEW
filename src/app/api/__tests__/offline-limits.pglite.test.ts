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
