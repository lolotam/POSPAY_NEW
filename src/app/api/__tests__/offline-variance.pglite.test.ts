/** @jest-environment node */
import {NextRequest} from 'next/server'
import {commands} from '@/lib/db/test-support/offline-commands'
import {lateCash} from '@/lib/db/test-support/offline-late'
import {login,origin} from '@/lib/db/test-support/offline-fixture'
import {GET as opening} from '../pos-opening-entries/[id]/route'
import {GET as closing} from '../pos-closing-entries/[id]/route'
import {GET as daily} from '../pos-daily-summary/route'
it('keeps the submitted variance separate from M1 across opening, closing, daily and scoped receipt search',async()=>{
 const f=await commands('2.375')
 try{
   const {closingEntryId,reconcile,body}=await lateCash(f)
   const getClose=()=>closing(new NextRequest(origin+'/api/pos-closing-entries/'+closingEntryId),{params:Promise.resolve({id:closingEntryId})})
   expect(await (await getClose()).json()).toMatchObject({totalVariance:4.75,lateSales:[]})
   const result=await (await reconcile()).json()
   login(f.cashier,f.a.tenantId)
   const line={canViewLedger:true,tender:'cash',historicalCashier:f.cashier,decidedBy:f.colleague,capturedAt:expect.any(String),receivedAt:expect.any(String),decidedAt:expect.any(String),amount:'4.750',saleId:result.saleId,offlineReceiptNo:body.offlineReceiptNo,openingEntryId:f.scope.openingId}
   const after=await (await getClose()).json()
   expect(after).toMatchObject({totalVariance:4.75,lateSales:[line]})
   const id=f.scope.openingId
   const screen=await opening(new NextRequest(origin+'/api/pos-opening-entries/'+id),{params:Promise.resolve({id})})
   expect(await screen.json()).toMatchObject({lateSales:[line]})
   // The timestamp without time zone stores UTC. Use the tenant civil day,
   // independent of the PGlite host's local timestamp decoder.
   const {date}=(await f.pg.query<{date:string}>(`select to_char((closing_time at time zone 'UTC') at time zone timezone,'YYYY-MM-DD') as date
     from pos_closing_entries c join tenants t on t.id=c.tenant_id where c.tenant_id=$1 and c.id=$2`,[f.a.tenantId,closingEntryId])).rows[0]
   const summary=await daily(new NextRequest(origin+'/api/pos-daily-summary?date='+date+'&branchId='+f.scope.branchId))
   const dailyResult=await summary.json()
   expect(dailyResult).toMatchObject({lateSales:[line]})
   login(f.foreign,f.b.tenantId)
   expect((await getClose()).status).toBe(404)
 }finally{await f.pg.close()}
},120000)
