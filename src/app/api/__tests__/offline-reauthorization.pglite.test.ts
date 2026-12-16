/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
import {expectEventLabels} from '@/lib/db/test-support/offline-event-labels'
import {call,prove,login} from '@/lib/db/test-support/offline-fixture'
import {POST} from '../pos/offline/reauthorize/route'
it('requires fresh original sign-in and a distinct prepared grant for an expired command',async()=>{
 const f=await commands()
 async function refused(res:Response,status:number,error='REGISTER_UNAVAILABLE'){
   expect([res.status,(await res.json()).error]).toEqual([status,error])
 }
 try{
   const cmd=f.make()
   const where=[f.scope.tenantId,f.grantId]
   await f.pg.query("update pos_offline_grants set issued_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",where)
   expect((await submit(cmd)).status).toBe(409)
   const body={deviceId:f.deviceId,originalGrantId:f.grantId,currentGrantId:crypto.randomUUID(),actionIds:[cmd.actionId],
     ...await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})}
   expect((await call(POST,body)).status).toBe(403)
   login(f.cashier,f.a.tenantId,'owner',{offlineSignIn:{deviceId:f.deviceId,issuedAt:Date.now(),proof:crypto.randomUUID()}})
   await refused(await call(POST,body),409)
   login(f.foreign,f.b.tenantId)
   await refused(await call(POST,body),403)
   expect((await f.pg.query('select state from pos_offline_actions where tenant_id=$1 and id=$2',[f.scope.tenantId,cmd.actionId])).rows).toEqual([{state:'quarantined'}])
   login(f.cashier,f.a.tenantId,'owner',{offlineSignIn:{deviceId:f.deviceId,issuedAt:Date.now(),proof:crypto.randomUUID()}})
   await f.pg.query(`insert into pos_offline_grants(id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
     select $3,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,$4,permissions,idle_minutes,now()+interval '24 hours'
     from pos_offline_grants where tenant_id=$1 and id=$2`,[...where,body.currentGrantId,f.hash(body.currentGrantId)])
   const retry=async()=>call(POST,{...body,...await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})})
   expect((await retry()).status).toBe(409)
   await f.pg.query('update pos_offline_devices set last_sync_at=now() where tenant_id=$1 and id=$2',[f.scope.tenantId,f.deviceId])
   expect(await (await retry()).json()).toEqual({results:[{actionId:cmd.actionId,outcome:'released'}]})
   await expectEventLabels(f,cmd.actionId,'quarantined','reauthorized')
   expect(await (await retry()).json()).toEqual({results:[{actionId:cmd.actionId,outcome:'already_confirmed'}]})
   expect((await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[f.scope.tenantId,cmd.clientOrderId])).rows).toHaveLength(1)
 }finally{await f.pg.close()}
},120000)

import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
it('protects ten expired payments without creating fresh cash or attributing them to a replacement',async()=>{
 const f=await commands()
 try{
   const payments=[]
   for(let i=1;i<=19;i+=2)payments.push((await cashBill(f,i)).pay)
   await f.pg.query("update pos_offline_grants set issued_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",[f.a.tenantId,f.grantId])
   for(const payment of payments){
     const res=await attempt(payment)
     expect([res.status,(await res.json()).reason]).toEqual([409,'EXPIRED'])
   }
   const rows=await f.pg.query("select id from restaurant_orders where tenant_id=$1 and pending_offline_action_id is not null",[f.a.tenantId])
   expect(rows.rows).toHaveLength(10)
   login(f.colleague,f.a.tenantId)
   expect((await attempt(payments[0])).status).toBe(403)
   for(const tenant of [f.a,f.b])expect((await f.pg.query('select id from sales where tenant_id=$1',[tenant.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},180000)

it('I3 reauthorizes a line before a new bill without upgrading an opening lock',async()=>{
 const f=await commands()
 try{
   const parent=f.make()
   expect((await submit(parent)).status).toBe(200)
   const add=f.make(2,{clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId],operation:'line.add',body:f.line})
   const create=f.make(3)
   const where=[f.a.tenantId,f.grantId]
   await f.pg.query("update pos_offline_grants set issued_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",where)
   for(const cmd of [add,create])expect((await submit(cmd)).status).toBe(409)
   login(f.cashier,f.a.tenantId,'owner',{offlineSignIn:{deviceId:f.deviceId,issuedAt:Date.now(),proof:crypto.randomUUID()}})
   const currentGrantId=crypto.randomUUID()
   await f.pg.query(`insert into pos_offline_grants(id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
     select $3,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,$4,permissions,idle_minutes,now()+interval '24 hours'
     from pos_offline_grants where tenant_id=$1 and id=$2`,[...where,currentGrantId,f.hash(currentGrantId)])
   await f.pg.query('update pos_offline_devices set last_sync_at=now() where tenant_id=$1 and id=$2',[f.a.tenantId,f.deviceId])
   const actionIds=[add.actionId,create.actionId]
   const proof=await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})
   const trace=jest.spyOn(f.pg,'query')
   const reply=await call(POST,{deviceId:f.deviceId,originalGrantId:f.grantId,currentGrantId,actionIds,...proof})
   const sql=trace.mock.calls.map(([query])=>query)
   trace.mockRestore()
   expect(await reply.json()).toEqual({results:actionIds.map(actionId=>({actionId,outcome:'released'}))})
   const first=sql.findIndex(q=>/from "pos_opening_entries".*for /i.test(q))
   expect(sql[first]).toMatch(/order by "pos_opening_entries"."id" asc for no key update/i)
   expect(sql.filter(q=>/from "pos_opening_entries".*for share/i.test(q))).toEqual([])
   expect(first).toBeLessThan(sql.findIndex(q=>q.includes('pos_open_table_bills')))
   expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
