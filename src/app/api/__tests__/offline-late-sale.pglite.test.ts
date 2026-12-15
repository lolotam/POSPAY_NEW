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
