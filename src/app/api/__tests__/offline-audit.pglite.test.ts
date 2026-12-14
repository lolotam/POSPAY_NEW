/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
import {login,origin} from '@/lib/db/test-support/offline-fixture'
import {GET} from '../pos/offline/audit/route'
it('counts actions independently of review and event multiplicity after scoping',async()=>{
 const f=await commands()
 try{
  await submit(f.make())
  await submit(f.make(2,{body:{orderType:'takeaway',items:[{...f.line,itemId:f.b1.line.itemId}]}}))
  let host='kitchen-a.test'
  const list=(suffix='')=>GET(new Request(origin+'/api/pos/offline/audit?branchId='+f.scope.branchId+'&limit=1'+suffix,{headers:{host}}))
  const first=await (await list()).json()
  expect(first.total).toBe(2)
  const second=await (await list('&cursor='+first.nextCursor)).json()
  expect(second.results[0].actionId).not.toBe(first.results[0].actionId)
  const confirmed=await (await list('&state=confirmed')).json()
  expect(confirmed.total).toBe(1)
  expect(confirmed.results[0].events.length).toBeGreaterThan(1)
  login(f.foreign,f.b.tenantId)
  host='kitchen-b.test'
  expect((await (await list()).json()).total).toBe(0)
  host='kitchen-a.test'
  login(f.cashier,f.a.tenantId,'cashier')
  expect((await list()).status).toBe(403)
 }finally{await f.pg.close()}
},120000)
