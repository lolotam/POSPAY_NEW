/** @jest-environment node */
import { commands,commandsFor,submit } from '@/lib/db/test-support/offline-commands'
import {expectEventLabels} from '@/lib/db/test-support/offline-event-labels'
import { cashBill,paymentRequest } from '@/lib/db/test-support/offline-cash'
import { call,login } from '@/lib/db/test-support/offline-fixture'
import { POST as report } from '../pos/offline/terminal-reports/route'
import { POST as sell } from '../sales/route'
import { PUT as close } from '../restaurant-orders/[id]/route'
import { POST as verify } from '../pos/offline/reviews/[reviewId]/verify-payment/route'
import { POST as reject } from '../pos/offline/reviews/[reviewId]/reject/route'
import { GET as audit } from '../pos/offline/audit/route'
import { GET as pending } from '../pos/offline/reviews/route'
import { quoteBill } from '@/lib/pos/offline/cash'
import { disposition, freezeBatch, submitPortions } from '@/lib/pos/offline/queue'
import { canonical } from '@/lib/pos/offline/queue'

it('flags a delayed upload after a finalized date and refuses both competing collections or generic rejection',async()=>{
  const f=await commands()
  try {
    const {order,common,request}=await cashBill(f)
    const body={terminalId:'TERM1',businessDate:'2026-01-01',method:'card',currency:'KWD',amount:'2.500'}
    const closing={decisionId:crypto.randomUUID(),branchId:f.a1.branchId,terminalId:body.terminalId,businessDate:body.businessDate,
      reportReference:'R1',coverageFrom:'2026-01-01T00:00:00Z',coverageTo:'2026-01-02T00:00:00Z',completeCoverageConfirmed:true,
      reviews:[],entries:[],reason:'Confirmed complete'}
    expect((await call(report,closing)).status).toBe(200)
    const cmd=f.make(2,{...common,operation:'payment.verify',body})
    const evidence={...body,reference:'00042',approvalShown:false,capturedAt:new Date(Date.now()+600000).toISOString()}
    cmd.capture={...evidence,method:'card',currency:'KWD',signature:f.proof(f.hash(canonical({commandDigest:cmd.commandDigest,...evidence})))}
    const result=await submit(cmd)
    expect(await result.json()).toMatchObject({reason:'PAYMENT_VERIFICATION_PENDING',terminalMatchState:'unmatched'})
    expect((await submit(cmd)).status).toBe(409)
    const {GET:list}=await import('../restaurant-orders/route')
    const listRequest=paymentRequest('/api/restaurant-orders?running=true',{},crypto.randomUUID())
    const running=await list(new (await import('next/server')).NextRequest(listRequest.url,{headers:listRequest.headers}))
    expect(running.status).toBe(200)
    expect(JSON.stringify(await running.json())).toContain(cmd.actionId)
    const clock=await f.pg.query<{details:object}>("select details from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type='terminal_capture'",[f.a.tenantId,cmd.actionId])
    expect(clock.rows[0].details).toMatchObject({suspectedClockSkew:true})
    const rows=await f.pg.query<{id:string,flagged_at:Date,terminal_match_state:string}>(`select r.id,r.flagged_at,a.terminal_match_state
      from pos_offline_reviews r join pos_offline_actions a on a.id=r.action_id and a.tenant_id=r.tenant_id
      where a.tenant_id=$1 and a.id=$2`,[f.a.tenantId,cmd.actionId])
    expect(rows.rows).toEqual([{id:expect.any(String),flagged_at:expect.anything(),terminal_match_state:'unmatched'}])
    for(const get of [audit,pending]){
      const find=async(reference:string)=> (await get(new Request('https://kitchen-a.test/api/pos/offline/audit?branchId='+f.a1.branchId+'&terminalReference='+reference,{headers:{host:'kitchen-a.test'}}))).json()
      expect((await find('00042')).total).toBe(1)
      expect((await find('42')).total).toBe(0)
    }
    expect((await call(reject,{decisionId:crypto.randomUUID(),expectedReviewVersion:'1',reason:'No receipt'},{reviewId:rows.rows[0].id})).status).toBe(409)
    for(const res of [await sell(paymentRequest('/api/sales',request,crypto.randomUUID())),
      await close(paymentRequest('/api/restaurant-orders/'+order.id,{status:'completed',expectedUpdatedAt:order.updatedAt,payments:request.payments},crypto.randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})]){
      expect(res.status).toBe(409)
      expect((await res.json()).error).toBe('PAYMENT_VERIFICATION_PENDING')
    }
    const reviewId=rows.rows[0].id
    const now=Date.now()
    const correction={...closing,decisionId:crypto.randomUUID(),reportReference:'R2',
      coverageFrom:new Date(now-60000).toISOString(),coverageTo:new Date(now+60000).toISOString(),
      reviews:[{reviewId,expectedReviewVersion:'1'}],entries:[{method:'card',currency:'KWD',amount:'2.500',reference:'00042',outcome:'declined'}]}
    expect((await call(report,correction)).status).toBe(200)
    const event=await f.pg.query<{id:string}>('select id from pos_offline_action_events where tenant_id=$1 and decision_id=$2',[f.a.tenantId,correction.decisionId])
    const decision={decisionId:crypto.randomUUID(),expectedReviewVersion:'2',reportEventId:event.rows[0].id,
      reference:'00042',method:'card',amount:'2.500',currency:'KWD',outcome:'declined',reason:'Confirmed explicit decline'}
    expect((await call(verify,{...decision,outcome:'approved'},{reviewId})).status).toBe(409)
    expect((await call(verify,{...decision,reference:'42'},{reviewId})).status).toBe(409)
    const released=await call(verify,decision,{reviewId})
    expect(released.status).toBe(200)
    await expectEventLabels(f,cmd.actionId,'terminal_declined')
    expect(await (await call(verify,decision,{reviewId})).json()).toEqual(await released.json())
    expect((await f.pg.query('select pending_offline_action_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,order.id])).rows)
      .toEqual([{pending_offline_action_id:null}])
    expect((await f.pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',[f.a.tenantId,order.id])).rows).toEqual([])
  }finally{await f.pg.close()}
},90000)

it.each([
 ['card',undefined,false],['knet',undefined,false],
 ['card','fixed',true],['knet','percentage',true],['card',undefined,true],
] as const)('posts the approved open guest %s once with the original reference and zero cash (%s, automatic %s)',async(method,discountType,automatic)=>{
 const f=await commands()
 try{
   const {common,order}=await cashBill(f)
   const discountReason=discountType?'Lunch offer':undefined
   const discountValue=discountType==='percentage'?'10':discountType?'0.250':'0'
   const amount=discountType?'2.250':'2.500'
   const bill={...order,servicePolicyRevision:order.servicePolicyRevision==null?undefined:String(order.servicePolicyRevision),localRevision:0,restaurantOrderId:order.id,confirmedVersion:order.updatedAt,
     discountType,discountReason,discountValue,discountAmount:discountType?'0.250':'0.000'}
   if(discountType){
     await f.pg.query('update pos_profiles set allow_discount_change=true,max_discount_percent=15 where tenant_id=$1 and id=$2',[f.a.tenantId,f.scope.posProfileId])
     await f.pg.query('update restaurant_orders set discount_type=$3,discount_value=$4,discount_amount=$5,discount_reason=$6,total=$7 where tenant_id=$1 and id=$2',
       [f.a.tenantId,order.id,discountType,discountValue,bill.discountAmount,discountReason,amount])
   }
   const quote=quoteBill(bill,{...f.content,currency:'KWD',...f.content.rules,service:f.content.servicePolicy})
   expect(quote.amount).toBe(amount)
   const request={...quote.request,warehouseId:f.scope.warehouseId,posOpeningEntryId:f.scope.openingId,payments:[]}
   const facts={terminalId:'TERM01',businessDate:'2026-12-15',method,currency:'KWD' as const,amount}
   const batch=automatic?submitPortions(bill).batch:undefined
   const cmd=f.make(2,{...common,origin:automatic?'offline':'online',operation:'payment.verify',body:{...facts,request,automatic:batch}})
   if(batch){
     const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
     cmd.frozen=await freezeBatch(disposition(batch,'handed'),key)
   }
   const evidence={...facts,reference:'000009',approvalShown:true,approvalCode:'0007',capturedAt:new Date().toISOString()}
   cmd.capture={...evidence,signature:f.proof(f.hash(canonical({commandDigest:cmd.commandDigest,...evidence})))}
   const sent=await submit(cmd)
   expect(await sent.json()).toMatchObject({reason:'PAYMENT_VERIFICATION_PENDING',terminalMatchState:'awaiting_report'})
   const reviewId=(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])).rows[0].id
   if(batch)login(f.colleague,f.a.tenantId)
   const entry={method,currency:'KWD',amount,reference:'000009',outcome:'approved'}
   const now=Date.now()
   const input={decisionId:crypto.randomUUID(),branchId:f.a1.branchId,terminalId:facts.terminalId,businessDate:facts.businessDate,
     reportReference:'C1',coverageFrom:new Date(now-30000).toISOString(),coverageTo:new Date(now+30000).toISOString(),
     completeCoverageConfirmed:true,entries:[entry],reviews:[{reviewId,expectedReviewVersion:'1'}],reason:'Reviewed complete report'}
   expect((await call(report,input)).status).toBe(200)
   const reportEventId=(await f.pg.query<{id:string}>('select id from pos_offline_action_events where tenant_id=$1 and decision_id=$2',[f.a.tenantId,input.decisionId])).rows[0].id
   const decision={...entry,decisionId:crypto.randomUUID(),expectedReviewVersion:'2',reportEventId,reason:'Checked against terminal'}
   const sale=()=>f.pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',[f.a.tenantId,order.id])
   expect((await sale()).rows).toHaveLength(0)
   expect((await call(verify,{...decision,amount:'2.501'},{reviewId})).status).toBe(409)
   if(discountType){
     for(const [type,reason] of [[discountType,'Different'],[discountType==='fixed'?'percentage':'fixed',discountReason]]){
       await f.pg.query('update restaurant_orders set discount_type=$3,discount_reason=$4,discount_value=$5 where tenant_id=$1 and id=$2',
         [f.a.tenantId,order.id,type,reason,type==='percentage'?'10':'0.250'])
       const refused=await call(verify,{...decision,decisionId:crypto.randomUUID()},{reviewId})
       expect([refused.status,await refused.json()]).toEqual([409,expect.objectContaining({error:'Bill mismatch'})])
       expect((await sale()).rows).toHaveLength(0)
     }
     await f.pg.query('update restaurant_orders set discount_type=$3,discount_reason=$4,discount_value=$5 where tenant_id=$1 and id=$2',
       [f.a.tenantId,order.id,discountType,discountReason,discountValue])
   }
   const res=await call(verify,decision,{reviewId})
   const result=await res.json()
   expect(result).toMatchObject({outcome:'approved',saleId:expect.any(String)})
   await expectEventLabels(f,cmd.actionId,'terminal_approved')
   expect(await (await call(verify,decision,{reviewId})).json()).toEqual(result)
   if(batch)login(f.cashier,f.a.tenantId)
   expect(await (await submit(cmd)).json()).toMatchObject({saleId:result.saleId,outcome:'approved'})
   const version=result.restaurantOrderUpdatedAt
   if(batch&&cmd.frozen){
     const events=await f.pg.query("select actor_user_id,review_id,details from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type='handoff' order by details->>'revision'",[f.a.tenantId,cmd.actionId])
     const replay=f.make(3,{...common,operation:'kitchen.handoff',baseVersion:version,dependsOn:[cmd.actionId],
       body:{...cmd.frozen.history[1],batchId:batch.batchId}})
     const response=await submit(replay)
     expect({history:events.rows,status:response.status,result:await response.json()}).toMatchObject({
       history:cmd.frozen.history.map(entry=>({actor_user_id:f.cashier,review_id:reviewId,details:{batchId:batch.batchId,...entry}})),
       status:200,result:{batchId:batch.batchId,revision:2}})
   }
   const completion=f.make(batch?4:3,{...common,operation:'order.complete',baseVersion:version,dependsOn:[cmd.actionId],
     body:{saleId:result.saleId,status:'completed',skipSaleCreation:true,expectedUpdatedAt:version}})
   expect((await submit(completion)).status).toBe(200)
   expect((await sale()).rows).toEqual([{id:result.saleId}])
   expect((await f.pg.query('select method,reference,amount from payments where tenant_id=$1 and sale_id=$2',[f.a.tenantId,result.saleId])).rows)
     .toEqual([{method,reference:'000009',amount}])
 }finally{await f.pg.close()}
},90000)

it('keeps incomplete terminal evidence protected and recovers the original once before report matching',async()=>{
 const f=await commands()
 try{
   const {POST:recover}=await import('../pos/offline/reviews/[reviewId]/resolve-preparation/route')
   const {common}=await cashBill(f)
   const facts={terminalId:'TERM01',businessDate:'2026-12-15',method:'card',currency:'KWD',amount:'2.500'}
   const cmd=f.make(2,{...common,operation:'payment.verify',body:facts})
   expect((await submit(cmd)).status).toBe(409)
   const reviewId=(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])).rows[0].id
   const partial={decision:'terminal_operated',decisionId:crypto.randomUUID(),expectedReviewVersion:'1',reason:'Operator confirmed',actionId:cmd.actionId,evidence:'terminal_log',knownTerminalFacts:{reference:'000077'}}
   expect((await call(recover,partial,{reviewId})).status).toBe(200)
   const auditTrail=await f.pg.query<{details:object}>("select details from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type='terminal_recovery'",[f.a.tenantId,cmd.actionId])
   expect(auditTrail.rows[0].details).toMatchObject({knownTerminalFacts:{reference:'000077'},capture:null})
   const recovery={...partial,knownTerminalFacts:undefined,decisionId:crypto.randomUUID(),expectedReviewVersion:'2',terminalCapture:{...facts,reference:'000077',approvalShown:true}}
   expect((await call(recover,recovery,{reviewId})).status).not.toBe(200)
   const complete={...recovery,terminalCapture:{...recovery.terminalCapture,approvalCode:'001'}}
   const record=await call(recover,complete,{reviewId})
   expect(record.status).toBe(200)
   expect(await (await call(recover,complete,{reviewId})).json()).toEqual(await record.json())
   const now=Date.now()
   const input={decisionId:crypto.randomUUID(),branchId:f.a1.branchId,terminalId:facts.terminalId,businessDate:facts.businessDate,
     reportReference:'D1',coverageFrom:new Date(now-30000).toISOString(),coverageTo:new Date(now+30000).toISOString(),
     completeCoverageConfirmed:true,entries:[{reference:'000077',method:'card',currency:'KWD',amount:'2.500',outcome:'declined'}],
     reviews:[{reviewId,expectedReviewVersion:'3'}],reason:'Reviewed complete report'}
   expect(await (await call(report,input)).json()).toMatchObject({matchedDeclined:1})
   const row=(await f.pg.query<{request_body:object,terminal_reference:string}>('select request_body,terminal_reference from pos_offline_actions where tenant_id=$1 and id=$2',[f.a.tenantId,cmd.actionId])).rows[0]
   expect(row.request_body).not.toHaveProperty('capture')
   expect(row.terminal_reference).toBe('000077')
   await expect(f.pg.query("update pos_offline_actions set terminal_reference='other' where tenant_id=$1 and id=$2",[f.a.tenantId,cmd.actionId])).rejects.toThrow()
 }finally{await f.pg.close()}
},90000)

it('flags overlapping retained reports on first receipt and keeps the same pending original on retry',async()=>{
 const f=await commands()
 try{
   const {common}=await cashBill(f)
   const facts={terminalId:'K01',businessDate:'2026-12-12',method:'knet' as const,currency:'KWD' as const,amount:'2.500'}
   const entry={method:facts.method,currency:facts.currency,amount:facts.amount,reference:'00AB',outcome:'approved'}
   const now=Date.now()
   for(const reportReference of ['FINAL1','FINAL2']){
     expect((await call(report,{decisionId:crypto.randomUUID(),branchId:f.a1.branchId,terminalId:facts.terminalId,businessDate:facts.businessDate,
       reportReference,coverageFrom:new Date(now-60000).toISOString(),coverageTo:new Date(now+60000).toISOString(),
       completeCoverageConfirmed:true,reviews:[],entries:[entry],reason:'Reviewed full interval'})).status).toBe(200)
   }
   const cmd=f.make(2,{...common,operation:'payment.verify',body:facts})
   const evidence={...facts,reference:'00aB',approvalShown:false,capturedAt:new Date(0).toISOString()}
   cmd.capture={...evidence,signature:f.proof(f.hash(canonical({commandDigest:cmd.commandDigest,...evidence})))}
   for(let n=0;n<2;n++){
     expect((await submit(cmd)).status).toBe(409)
     for(const get of [pending,audit]){
       const results=await (await get(new Request('https://kitchen-a.test/api/pos/offline/reviews?branchId='+f.a1.branchId+'&terminalReference=00ab',{headers:{host:'kitchen-a.test'}}))).json()
       expect(results.total).toBe(1)
       expect(results.results[0]).toMatchObject({terminalReference:'00aB',terminalMatchState:'inconsistent',
         flaggedAt:expect.any(String),coverage:{reference:expect.any(String)},decisions:[]})
     }
   }
 }finally{await f.pg.close()}
},90000)

it('preserves a preceding POS settlement and subsequent signed terminal evidence without posting another sale',async()=>{
 const f=await commands()
 try{
   const {common,request,order}=await cashBill(f)
   const online=await sell(paymentRequest('/api/sales',request,crypto.randomUUID()))
   expect(online.ok).toBe(true)
   const sale=await online.json()
   const facts={terminalId:'K02',businessDate:'2026-12-12',method:'card' as const,currency:'KWD' as const,amount:'2.500'}
   const cmd=f.make(2,{...common,operation:'payment.verify',body:facts})
   const capture={...facts,reference:'000091',approvalShown:false,capturedAt:new Date().toISOString()}
   cmd.capture={...capture,signature:f.proof(f.hash(canonical({commandDigest:cmd.commandDigest,...capture})))}
   const posted=await submit(cmd)
   expect(posted.status).toBe(409)
   expect(await posted.json()).toMatchObject({terminalMatchState:'awaiting_report',actionId:cmd.actionId})
   expect((await f.pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',[f.a.tenantId,order.id])).rows).toEqual([{id:sale.id}])
   expect((await f.pg.query('select terminal_reference,sale_id from pos_offline_actions where tenant_id=$1 and id=$2',[f.a.tenantId,cmd.actionId])).rows)
     .toEqual([{terminal_reference:'000091',sale_id:null}])
   expect((await f.pg.query('select unresolved_amount from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])).rows)
     .toEqual([{unresolved_amount:'2.500'}])
 }finally{await f.pg.close()}
},90000)

it('keeps cross-branch approvals inconsistent on upload and confirmation without losing other entries',async()=>{
 const f=await commands()
 try {
   const facts={terminalId:'TERM01',businessDate:'2026-12-12',method:'knet' as const,currency:'KWD' as const,amount:'2.500'}
   const entry=(reference:string)=>({method:facts.method,currency:facts.currency,amount:facts.amount,reference,outcome:'approved'})
   const now=Date.now()
   const send=(branchId:string,reportReference:string,reviews:object[]=[])=>call(report,{
     decisionId:crypto.randomUUID(),branchId,terminalId:facts.terminalId,businessDate:facts.businessDate,reportReference,
     coverageFrom:new Date(now-60000).toISOString(),coverageTo:new Date(now+60000).toISOString(),
     completeCoverageConfirmed:true,reviews,entries:reportReference==='RECHECK'?[entry('00001'),entry('00002')]:[entry('00001')],reason:'Complete coverage'})
   const register=async(device:typeof f,n:number,reference:string)=>{
     const {common}=await cashBill(device,n)
     const cmd=device.make(n+1,{...common,operation:'payment.verify',body:facts})
     const evidence={...facts,reference,approvalShown:false,capturedAt:new Date().toISOString()}
     cmd.capture={...evidence,signature:device.proof(device.hash(canonical({commandDigest:cmd.commandDigest,...evidence})))}
     const response=await submit(cmd)
     expect(response.status).toBe(409)
     return {id:cmd.actionId,result:await response.json()}
   }
   expect((await send(f.a1.branchId,'BRANCH1')).status).toBe(200)
   expect((await register(f,1,'00001')).result.terminalMatchState).toBe('matched_approved')
   const other=await commandsFor({...f,a1:f.a2,openings:[f.openings[2]]},'1.250',f.server)
   login(f.otherBranch,f.a.tenantId,'manager')
   expect((await send(f.a1.branchId,'DENIED')).status).toBe(403)
   expect((await send(f.a2.branchId,'BRANCH1')).status).toBe(409)
   expect((await send(f.a2.branchId,'BRANCH2')).status).toBe(200)
   login(f.cashier,f.a.tenantId)
   const competing=await register(other,1,'00001')
   expect(competing.result).toMatchObject({terminalMatchState:'inconsistent',actionId:competing.id})
   const row=await f.pg.query<{id:string,flagged_at:unknown}>('select id,flagged_at from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,competing.id])
   expect(row.rows[0].flagged_at).not.toBeNull()
   const fresh=await register(other,3,'00002')
   const additional=await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,fresh.id])
   login(f.otherBranch,f.a.tenantId,'manager')
   const res=await send(f.a2.branchId,'RECHECK',[row.rows[0],additional.rows[0]].map(r=>({reviewId:r.id,expectedReviewVersion:'1'})))
   expect(res.status).toBe(200)
   expect(await res.json()).toMatchObject({inconsistent:1,matchedApproved:1,reviewed:2})
   expect((await f.pg.query("select branch_id from pos_offline_actions where tenant_id=$1 and terminal_reference_normalized='00001' and terminal_match_state='matched_approved'",[f.a.tenantId])).rows).toEqual([{branch_id:f.a1.branchId}])
 }finally{await f.pg.close()}
},90000)
