/** @jest-environment node */
import { setup, call, login, pair, enroll, prove } from '@/lib/db/test-support/offline-fixture'
import { GET, POST } from '../pos/offline/devices/route'
import { POST as transition } from '../pos/offline/devices/[deviceId]/transition/route'
import { POST as revoke } from '../pos/offline/devices/[deviceId]/revoke/route'

it('binds enrollment, move and retirement to the original installation, actor and branches',async()=>{
  const f=await setup()
  try {
    const key=pair()
    const target={branchId:f.a2.branchId,posProfileId:f.openings[2].posProfileId}
    const first=await enroll(f,key)
    expect(first.receiptPrefix).toMatch(/^[0-9A-F]{8}$/)
    const second=await enroll(f,pair())
    expect(second.receiptPrefix).not.toBe(first.receiptPrefix)
    const deviceId=first.deviceId
    let host='kitchen-a.test'
  const list=()=>GET(new Request('https://kitchen-a.test/api/pos/offline/devices?branchId='+f.a1.branchId,{headers:{host}}))
    expect((await (await list()).json()).devices).toHaveLength(2)
    login(f.foreign,f.b.tenantId)
  host='kitchen-b.test'
    expect((await (await list()).json()).devices).toHaveLength(0)
    host='kitchen-a.test'
  login(f.waiter,f.a.tenantId,'manager')
    expect((await call(transition,{...target,expectedGrantVersion:1,reason:'Move',...await prove(key,{deviceId,purpose:'prepare'})},{deviceId})).status).toBe(403)
    login(f.cashier,f.a.tenantId)
    const proof=await prove(key,{deviceId,purpose:'prepare'})
    const move={...target,expectedGrantVersion:1,reason:'Move',...proof}
    const retry=crypto.randomUUID()
    await f.pg.query("update pos_offline_devices set storage_gap='{}',last_received_sequence=7 where tenant_id=$1 and id=$2",[f.a.tenantId,deviceId])
    expect((await call(transition,move,{deviceId},retry)).status).toBe(409)
    await f.pg.query("update pos_offline_devices set storage_gap=null where tenant_id=$1 and id=$2",[f.a.tenantId,deviceId])
    const next=await (await call(transition,move,{deviceId},retry)).json()
    expect(next.installationId).toBe(first.installationId)
    expect(next.deviceId).not.toBe(deviceId)
    expect(await (await call(transition,move,{deviceId},retry)).json()).toEqual(next)
    expect((await call(transition,move,{deviceId})).ok).toBe(false)
    expect((await f.pg.query('select last_received_sequence from pos_offline_devices where tenant_id=$1 and id=$2',[f.a.tenantId,next.deviceId])).rows).toEqual([{last_received_sequence:7}])
    const params={deviceId:second.deviceId}
    const body={expectedGrantVersion:1,reason:'Remove'}
    expect((await call(revoke,{...body,expectedGrantVersion:2},params)).status).toBe(409)
    const id=crypto.randomUUID()
    expect((await call(revoke,body,params,id)).status).toBe(200)
    expect((await call(revoke,body,params,id)).status).toBe(200)
    expect((await f.pg.query('select grant_version,public_key from pos_offline_devices where tenant_id=$1 and id=$2',[f.a.tenantId,second.deviceId])).rows[0]).toMatchObject({grant_version:2,public_key:{kty:'EC'}})
    await expect(enroll(f,key)).rejects.toThrow()
    login(f.cashier,f.a.tenantId,'cashier')
    expect((await list()).status).toBe(403)
    expect((await call(POST,{})).ok).toBe(false)
  } finally {await f.pg.close()}
},120000)

import {commands} from '@/lib/db/test-support/offline-commands'
it.each(['revoke','move'])('retires all personal credentials and grants atomically during %s',async op=>{
 const f=await commands()
 try{
   const {deviceId}=f
   const target=op==='move'?{branchId:f.a2.branchId,posProfileId:f.openings[2].posProfileId,...await prove(f.key,{deviceId,purpose:'prepare'})}:{}
   const res=await call(op==='move'?transition:revoke,{...target,expectedGrantVersion:1,reason:'Replace'},{deviceId})
   expect(res.ok).toBe(true)
   for(const table of ['pos_offline_credentials','pos_offline_grants']){
     const query='select revoked_at is not null retired from '+table+' where tenant_id=$1 and device_id=$2'
     expect((await f.pg.query(query,[f.a.tenantId,deviceId])).rows).toEqual([{retired:true}])
     expect((await f.pg.query(query,[f.b.tenantId,deviceId])).rows).toEqual([])
   }
 }finally{await f.pg.close()}
},120000)
