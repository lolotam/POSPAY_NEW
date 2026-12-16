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
  const conflict=await (await list('&state=conflict')).json()
  expect(conflict.results[0].catalog.menu).toEqual([])
  const confirmed=await (await list('&state=confirmed')).json()
  expect(confirmed.results[0].catalog.menu).toEqual([{id:f.line.itemId,name:f.a1.line.itemName}])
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

import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
it('matches either receipt without multiplying a confirmed amount by event count',async()=>{
 const f=await commands()
 try{
   const {pay,body,common}=await cashBill(f)
   const sale=await (await attempt(pay)).json()
   expect(await (await attempt(pay)).json()).toEqual(sale)
   const base=origin+'/api/pos/offline/audit?branchId='+f.scope.branchId+'&openingId='+f.scope.openingId+'&deviceId='+f.deviceId+'&userId='+f.cashier+'&clientOrderId='+common.clientOrderId
   for(const receipt of [body.offlineReceiptNo,sale.invoiceNo]){
     const result=await GET(new Request(base+'&receipt='+encodeURIComponent(receipt),{headers:{host:'kitchen-a.test'}}))
     const report=await result.json()
     expect(report.results[0].events.some((e:{eventType:string})=>e.eventType==='recovered')).toBe(true)
     expect(report).toMatchObject({total:1,totals:[{currency:'KWD',confirmedAmount:'2.500',unresolvedAmount:'0.000'}],results:[{confirmedAmount:'2.500',unresolvedAmount:'0.000',
       offlineReceiptNo:body.offlineReceiptNo,invoiceNo:sale.invoiceNo,capturedAt:expect.any(String),confirmedAt:expect.any(String),receivedAt:expect.any(String)}]})
   }
   login(f.foreign,f.b.tenantId)
   const result=await GET(new Request(base+'&receipt='+body.offlineReceiptNo,{headers:{host:'kitchen-b.test'}}))
   expect((await result.json()).total).toBe(0)
 }finally{await f.pg.close()}
},120000)

import {lateCash} from '@/lib/db/test-support/offline-late'
it('separates unresolved cash and approved late revenue and returns the same event for either receipt',async()=>{
 const f=await commands('2.375')
 try{
   const {reconcile,body,command}=await lateCash(f)
   const query=async(receipt:string)=>{
     const params=new URLSearchParams({receipt,branchId:f.scope.branchId,clientOrderId:command.clientOrderId,
       openingId:f.scope.openingId,userId:f.cashier,deviceId:f.deviceId})
     return (await GET(new Request(origin+'/api/pos/offline/audit?'+params,{headers:{host:'kitchen-a.test'}}))).json()
   }
   expect(await query(body.offlineReceiptNo)).toMatchObject({total:1,totals:[{currency:'KWD',confirmedAmount:'0.000',unresolvedAmount:'4.750'}],results:[{unresolvedAmount:'4.750',confirmedAmount:null}]})
   const result=await (await reconcile()).json()
   expect(await (await reconcile()).json()).toEqual(result)
   for(const receipt of [result.invoiceNo,body.offlineReceiptNo]){
     const report=await query(receipt)
     expect(report).toMatchObject({total:1,totals:[{currency:'KWD',confirmedAmount:'4.750',unresolvedAmount:'0.000'}],results:[{confirmedAmount:'4.750',unresolvedAmount:'0.000',invoiceNo:result.invoiceNo}]})
     expect(report.results[0].events.filter((e:{eventType:string})=>e.eventType==='late_sale_reconciled')).toHaveLength(1)
   }
 }finally{await f.pg.close()}
},120000)
