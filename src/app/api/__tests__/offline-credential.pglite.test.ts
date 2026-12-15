/** @jest-environment node */
import { setup,login,enroll,pair,call } from '@/lib/db/test-support/offline-fixture'
import { POST } from '../pos/offline/credentials/route'
import { POST as challenge } from '../pos/offline/challenges/route'
async function denied(res:Response,status:number,error:string){
 expect([res.status,(await res.json()).error]).toEqual([status,error])
}
it('restricts personal registration to the authenticated original installation and rejects invalid evidence',async()=>{
 const f=await setup()
 try{
   const {deviceId}=await enroll(f,pair())
   const body={deviceId,purpose:'credential_register'}
   expect((await call(challenge,body)).status).toBe(403)
   login(f.cashier,f.a.tenantId,'owner',{offlineSignIn:{deviceId,issuedAt:Date.now(),proof:crypto.randomUUID()}})
   const options=await (await call(challenge,body)).json()
   expect(options.options).toMatchObject({rp:{id:'kitchen-a.test'},authenticatorSelection:{userVerification:'required'},pubKeyCredParams:[{type:'public-key',alg:-7}]})
   await denied(await call(POST,{deviceId,challengeId:options.challengeId,response:{id:'invalid'}}),400,'Validation failed')
   login(f.foreign,f.b.tenantId)
   await denied(await call(challenge,body),403,'REGISTER_UNAVAILABLE')
   expect((await f.pg.query('select id from pos_offline_credentials')).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
