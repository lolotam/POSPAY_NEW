/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {lateCash} from '@/lib/db/test-support/offline-late'
import {login} from '@/lib/db/test-support/offline-fixture'
it.each(['4.750','0.000','3.000'])('M1 preserves the original count and historical owner, counted %s',async counted=>{
 const f=await commands('2.375')
 try{
   const {decision,before,snapshot,reconcile}=await lateCash(f,counted)
   for(const patch of [{openingEntryId:f.openings[1].id},{closingEntryId:crypto.randomUUID()},{chainDigest:'a'.repeat(64)},{cashReceivedSeparately:'8.000'}])
     expect((await reconcile(patch)).status).toBe(409)
   expect((await reconcile({userId:f.colleague})).status).toBe(400)
   login(f.foreign,f.b.tenantId)
   expect((await reconcile()).status).toBe(403)
   login(f.colleague,f.a.tenantId,'manager')
   const res=await reconcile()
   const result=await res.json()
   expect([res.status,result]).toEqual([200,expect.objectContaining({cashAlreadyCounted:counted,cashReceivedSeparately:decision.cashReceivedSeparately,
     adjustmentVoucherId:null,autoPostSales:false,saleId:expect.any(String)})])
   expect(await (await reconcile()).json()).toEqual(result)
   expect((await reconcile({decisionId:crypto.randomUUID()})).status).toBe(409)
   expect((await reconcile({reason:'changed'})).status).toBe(422)
   expect(await snapshot()).toEqual(before)
   expect((await f.pg.query('select id,created_by,pos_opening_entry_id from sales where tenant_id=$1',[f.a.tenantId])).rows)
     .toEqual([{id:result.saleId,created_by:f.cashier,pos_opening_entry_id:f.scope.openingId}])
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

import {submit} from '@/lib/db/test-support/offline-commands'
import {attempt} from '@/lib/db/test-support/offline-cash'
import {call} from '@/lib/db/test-support/offline-fixture'
import {closeRequest} from '@/lib/db/test-support/shift-checkout'
import {POST as close} from '../pos-opening-entries/[id]/close/route'
import {POST as reconcile} from '../pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
import {submitPortions,freezeBatch} from '@/lib/pos/offline/queue'
import {POST as prepare} from '../pos/offline/reviews/[reviewId]/resolve-preparation/route'
import {POST as reject} from '../pos/offline/reviews/[reviewId]/reject/route'
it.each(['received','prepared_uncertain'])('keeps the entire offline chain uncreated until approval, then binds its kitchen ticket and sale atomically (%s)',async status=>{
 const f=await commands()
 try{
   const {tenantId,openingId:id}=f.scope
   await f.pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',[tenantId,f.line.itemId])
   const info=await f.pg.query<{receipt_prefix:string}>('select receipt_prefix from pos_offline_devices where tenant_id=$1 and id=$2',[tenantId,f.deviceId])
   const closed=await (await close(closeRequest(id,'100.000'),{params:Promise.resolve({id})})).json()
   const parent=f.make(1)
   const line=(parent.body as {items:typeof f.line[]}).items[0]
   const name=(await f.pg.query<{name:string}>('select name from items where tenant_id=$1 and id=$2',[tenantId,line.itemId])).rows[0].name
   const {batch}=submitPortions({localRevision:0,orderType:'takeaway',clientOrderId:parent.clientOrderId,items:[{...line,itemName:name}]})
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const payment=f.make(2,{operation:'sale.create',clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId],
     body:{request:{orderType:'takeaway',warehouseId:f.scope.warehouseId,posOpeningEntryId:id,
       cartItems:[{name,itemId:line.itemId,restaurantOrderItemId:line.id,unitPrice:'1.250',quantity:2,total:'2.500',discount:'0.000',taxAmount:'0.000'}],
       total:'2.500',subtotal:'2.500',discount:'0.000',tipAmount:'0.000',tax:'0.000',payments:[{method:'cash',amount:'3.000'}]},
       automatic:batch,currency:'KWD',amount:'2.500',cashRetained:'2.500',cashTendered:'3.000',change:'0.500',status,
       offlineReceiptNo:'OFF-'+info.rows[0].receipt_prefix+'-00000001',checkoutId:crypto.randomUUID(),startedAt:Date.now(),method:'POST',endpoint:'/api/sales'}})
   expect((await submit(parent)).status).toBe(409)
   const secondBatch={...batch,clientOrderId:crypto.randomUUID(),batchId:crypto.randomUUID()}
   const incomplete=f.make(3,{operation:'sale.create',clientOrderId:secondBatch.clientOrderId,dependsOn:[crypto.randomUUID()],
     body:{...payment.body,automatic:secondBatch,status:'received',offlineReceiptNo:'OFF-'+info.rows[0].receipt_prefix+'-00000003'}})
   const held=await attempt({...payment,frozen:await freezeBatch(batch,key)})
   expect(await (await attempt({...incomplete,frozen:await freezeBatch(secondBatch,key)})).json()).toMatchObject({reason:'SHIFT_CLOSED'})
   expect((await held.json()).reason).toBe(status==='received'?'SHIFT_CLOSED':'PAYMENT_VERIFICATION_PENDING')
   const find=async()=> (await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[tenantId,parent.clientOrderId])).rows
   expect(await find()).toHaveLength(0)
   const [review]=(await f.pg.query<{id:string,chain_digest:string}>("select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2",[tenantId,payment.actionId])).rows
   login(f.colleague,tenantId,'manager')
   const [partial]=(await f.pg.query<{id:string,chain_digest:string}>("select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2",[tenantId,incomplete.actionId])).rows
   const denied=await call(reconcile,{decisionId:crypto.randomUUID(),expectedReviewVersion:'1',chainDigest:partial.chain_digest,
     openingEntryId:id,closingEntryId:closed.closingEntry.id,cashAlreadyCounted:'0.000',cashReceivedSeparately:'2.500',
     currency:'KWD',evidenceReference:'Envelope 8',reason:'Missing order'},{reviewId:partial.id})
   expect([denied.status,JSON.stringify(await denied.json())]).toEqual([409,expect.stringContaining('INCOMPLETE_CHAIN')])
   expect(await find()).toHaveLength(0)
   const [parentReview]=(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,parent.actionId])).rows
   const refused=await call(reject,{decisionId:crypto.randomUUID(),expectedReviewVersion:'1',reason:'Invalid dismissal'},{reviewId:parentReview.id})
   expect([refused.status,await refused.json()]).toEqual([409,{error:'FINANCIAL_REVIEW_REQUIRED'}])
   const decision={decisionId:crypto.randomUUID(),expectedReviewVersion:'1',reason:'Drawer evidence'}
   let version='1'
   if(status==='prepared_uncertain'){
     const pending=await call(prepare,{...decision,actionId:payment.actionId,amount:'2.500',currency:'KWD',evidence:'Second count',decision:'cash_received'},{reviewId:review.id})
     expect([pending.status,await pending.json()]).toEqual([200,expect.objectContaining({remainingAmount:'2.500',state:'open',revision:2})])
     expect(await find()).toHaveLength(0)
     version='2'
   }else{
     const awaiting=await call(reject,decision,{reviewId:review.id})
     expect([awaiting.status,await awaiting.json()]).toEqual([200,expect.objectContaining({state:'awaiting_money_disposition',remainingAmount:'2.500'})])
     version='2'
   }
   const res=await call(reconcile,{decisionId:crypto.randomUUID(),expectedReviewVersion:version,chainDigest:review.chain_digest,
     openingEntryId:id,closingEntryId:closed.closingEntry.id,cashAlreadyCounted:'0.000',cashReceivedSeparately:'2.500',
     currency:'KWD',evidenceReference:'Envelope 8',reason:'Counted later'},{reviewId:review.id})
   expect([res.status,await res.json()]).toEqual([200,expect.objectContaining({saleId:expect.any(String)})])
   expect(await find()).toHaveLength(1)
   expect((await f.pg.query('select id from kitchen_orders where tenant_id=$1 and id=$2',[tenantId,batch.batchId])).rows).toHaveLength(1)
 }finally{await f.pg.close()}
},120000)

import {cashBill} from '@/lib/db/test-support/offline-cash'
import {canonical} from '@/lib/pos/offline/queue'
import {POST as report} from '../pos/offline/terminal-reports/route'
import {ledger} from '@/lib/db/test-support/offline-ledger'
it.each([['card',true],['card',false],['knet',true],['knet',false]] as const)('requires a matched %s report before historical settlement and preserves the reference (posting %s)',async(method,enabled)=>{
 const f=await commands()
 try{
   const config=await ledger(f,enabled)
   const bank=crypto.randomUUID()
   await f.pg.query(`insert into chart_of_accounts(tenant_id,id,name,account_number,root_type,account_type,currency)
     values($1,$2,'Electronic','1250','asset','bank','KWD')`,[f.a.tenantId,bank])
   await f.pg.query('update accounting_settings set default_bank_account_id=$2 where tenant_id=$1',[f.a.tenantId,bank])
   const {tenantId,openingId:id}=f.scope
   const parent=f.make(1)
   const line=(parent.body as {items:typeof f.line[]}).items[0]
   await f.pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',[tenantId,line.itemId])
   const name=(await f.pg.query<{name:string}>('select name from items where tenant_id=$1 and id=$2',[tenantId,line.itemId])).rows[0].name
   const {batch}=submitPortions({localRevision:0,orderType:'takeaway',clientOrderId:parent.clientOrderId,items:[{...line,itemName:name}]})
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const existing=enabled?undefined:await cashBill(f)
   const common=existing?.common??{clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId]}
   const request=existing?.request??{orderType:'takeaway',warehouseId:f.scope.warehouseId,posOpeningEntryId:id,
     cartItems:[{name,itemId:line.itemId,restaurantOrderItemId:line.id,unitPrice:'1.250',quantity:2,total:'2.500',discount:'0.000',taxAmount:'0.000',modifiers:[]}],
     total:'2.500',subtotal:'2.500',discount:'0.000',tipAmount:'0.000',tax:'0.000'}
   const closed=await (await close(closeRequest(id,'100.000'),{params:Promise.resolve({id})})).json()
   const facts={terminalId:'TERM01',businessDate:'2026-12-15',method,currency:'KWD' as const,amount:'2.500'}
   if(!existing)expect((await submit(parent)).status).toBe(409)
   const cmd=f.make(2,{...common,origin:existing?'online':'offline',operation:'payment.verify',
     body:{...facts,request:{...request,payments:[]},automatic:existing?undefined:batch}})
   if(!existing)cmd.frozen=await freezeBatch(batch,key)
   const evidence={...facts,reference:'000009',approvalShown:true,approvalCode:'0007',capturedAt:new Date().toISOString()}
   cmd.capture={...evidence,signature:f.proof(f.hash(canonical({commandDigest:cmd.commandDigest,...evidence})))}
   expect(await (await submit(cmd)).json()).toMatchObject({reason:'PAYMENT_VERIFICATION_PENDING'})
   const [review]=(await f.pg.query<{id:string,chain_digest:string}>('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,cmd.actionId])).rows
   const reviewId=review.id
   login(f.colleague,tenantId,'manager')
   const decision={decisionId:crypto.randomUUID(),chainDigest:review.chain_digest,openingEntryId:id,
     closingEntryId:closed.closingEntry.id,cashAlreadyCounted:'0.000',cashReceivedSeparately:'0.000',
     currency:'KWD',evidenceReference:'Signed merchant report',reason:'Confirmed historical sale'}
   const submitLate=(expectedReviewVersion:string)=>call(reconcile,{...decision,expectedReviewVersion},{reviewId})
   expect((await submitLate('1')).status).toBe(409)
   const now=Date.now()
   expect((await call(report,{decisionId:crypto.randomUUID(),branchId:f.a1.branchId,terminalId:facts.terminalId,
     businessDate:facts.businessDate,reportReference:'C1',coverageFrom:new Date(now-30000).toISOString(),
     coverageTo:new Date(now+30000).toISOString(),completeCoverageConfirmed:true,
     entries:[{method,currency:'KWD',amount:'2.500',reference:'000009',outcome:'approved'}],
     reviews:[{reviewId,expectedReviewVersion:'1'}],reason:'Reviewed complete report'})).status).toBe(200)
   expect((await call(reconcile,{...decision,expectedReviewVersion:'2',cashAlreadyCounted:'0.001'},{reviewId})).status).toBe(409)
   if(!existing)expect((await f.pg.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[tenantId,parent.clientOrderId])).rows).toEqual([])
   if(enabled&&method==='card'){
     await f.pg.query('update accounting_settings set default_bank_account_id=null where tenant_id=$1',[tenantId])
     expect((await submitLate('2')).ok).toBe(false)
     expect((await f.pg.query('select id from sales where tenant_id=$1',[tenantId])).rows).toHaveLength(0)
     await f.pg.query('update accounting_settings set default_bank_account_id=$2 where tenant_id=$1',[tenantId,bank])
   }
   const response=await submitLate('2')
   const result=await response.json()
   expect([response.status,result]).toEqual([200,expect.objectContaining({saleId:expect.any(String),tender:method})])
   await f.pg.query('update accounting_settings set auto_post_sales=not auto_post_sales where tenant_id=$1',[tenantId])
   expect(await (await submitLate('2')).json()).toEqual(result)
   const debits=await f.pg.query<{account_id:string,debit:string}>('select account_id,debit from gl_entries where tenant_id=$1 and voucher_id=$2 and debit>0',[tenantId,result.saleId])
   expect(debits.rows.filter(row=>row.account_id===bank||row.account_id===config.accounts.cash)).toEqual(enabled?[{account_id:bank,debit:'2.500'}]:[])
   expect((await f.pg.query('select method,reference,amount from payments where tenant_id=$1 and sale_id=$2',[tenantId,result.saleId])).rows)
     .toEqual([{method,reference:'000009',amount:'2.500'}])
 }finally{await f.pg.close()}
},120000)
