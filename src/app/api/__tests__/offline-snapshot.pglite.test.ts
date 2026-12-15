/** @jest-environment node */
import {commandsFor} from '@/lib/db/test-support/offline-commands'
import {call,setup,enroll,pair,login,prove} from '@/lib/db/test-support/offline-fixture'
import {POST as snapshot} from '../pos/offline/snapshot/route'
import {POST as ready} from '../pos/offline/ready/route'
import {POST as resolve} from '../pos/offline/devices/[deviceId]/resolve-gap/route'
import {GET} from '../pos/offline/devices/route'

it('conceals foreign openings and protects the original storage gap against unauthorized decisions',async()=>{
 const f=await setup()
 try{
  const key=pair(),{deviceId}=await enroll(f,key)
  const input={deviceId,openingId:f.openings[3].id,grantId:crypto.randomUUID(),...await prove(key,{deviceId,purpose:'prepare'})}
  expect((await call(snapshot,input)).ok).toBe(false)
  expect((await call(ready,input)).ok).toBe(false)
  const gapId=crypto.randomUUID()
  await f.pg.query('update pos_offline_devices set storage_gap=$1 where tenant_id=$2 and id=$3',[{gapId,server:{device:1,receipt:0}},f.a.tenantId,deviceId])
  let host='kitchen-a.test'
  const list=async()=> (await GET(new Request('https://kitchen-a.test/api/pos/offline/devices?branchId='+f.a1.branchId,{headers:{host}}))).json()
  expect((await list()).devices[0].storageGap.gapId).toBe(gapId)
  const body={gapId,decisionId:crypto.randomUUID(),decision:'retire',reason:'Confirmed loss',evidence:'Manager checklist'}
  login(f.foreign,f.b.tenantId)
  host='kitchen-b.test'
  expect((await list()).devices).toEqual([])
  expect((await call(resolve,body,{deviceId})).ok).toBe(false)
  host='kitchen-a.test'
  login(f.cashier,f.a.tenantId)
  expect((await call(resolve,body,{deviceId})).status).toBe(200)
  expect((await call(resolve,body,{deviceId})).status).toBe(200)
  expect((await list()).devices[0].status).toBe('retired')
 }finally{await f.pg.close()}
},120000)

it('downloads the register snapshot under a shared opening lock',async()=>{
 const f=await setup()
 try{
   const trace=jest.spyOn(f.pg,'query')
   const {content}=await commandsFor(f)
   const opening=trace.mock.calls.find(([sql])=>/from "pos_opening_entries".*for /i.test(sql))
   trace.mockRestore()
   expect(opening?.[0]).toMatch(/for share/i)
   expect(content.shift.entryNumber).toBe('A1-1')
 }finally{await f.pg.close()}
},120000)
