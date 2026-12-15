/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
import {login,call} from '@/lib/db/test-support/offline-fixture'
import {POST as prepare} from '../pos/offline/reviews/[reviewId]/resolve-preparation/route'
import {POST as dispose} from '../pos/offline/reviews/[reviewId]/money-disposition/route'
import {POST as reject} from '../pos/offline/reviews/[reviewId]/reject/route'
it('keeps competing money protected, requires physical evidence and releases only the matching guard once',async()=>{
 const f=await commands()
 try{
   const {body,common,order}=await cashBill(f)
   const uncertain=f.make(2,{...common,operation:'sale.create',body:{...body,status:'prepared_uncertain'}})
   const extra=f.make(3,{...common,operation:'sale.create',body:{...body,offlineReceiptNo:body.offlineReceiptNo.slice(0,-1)+'2'}})
   for(const command of [uncertain,extra])expect((await attempt(command)).status).toBe(409)
   const review=async(id:string)=>({reviewId:(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,id])).rows[0].id})
   const one=await review(uncertain.actionId),two=await review(extra.actionId)
   const decision={decisionId:crypto.randomUUID(),expectedReviewVersion:'1',reason:'Drawer counted with witness'}
   const evidence={...decision,actionId:uncertain.actionId,evidence:'Two signed counts',decision:'still_uncertain',amount:'2.500',currency:'KWD'}
   login(f.foreign,f.b.tenantId)
   expect((await call(prepare,evidence,one)).status).toBe(403)
   login(f.waiter,f.a.tenantId,'cashier')
   expect((await call(prepare,evidence,one)).status).toBe(403)
   login(f.colleague,f.a.tenantId)
   const held=await call(prepare,evidence,one)
   expect([held.status,await held.json()]).toEqual([200,expect.objectContaining({remainingAmount:'2.500',revision:2})])
   const rejected=await call(reject,{...decision,decisionId:crypto.randomUUID()},two)
   expect([rejected.status,await rejected.json()]).toEqual([200,expect.objectContaining({state:'awaiting_money_disposition',remainingAmount:'2.500'})])
   const release={...evidence,decisionId:crypto.randomUUID(),expectedReviewVersion:'2',decision:'no_cash'}
   const first=await call(prepare,release,one)
   const original=await first.json()
   expect([first.status,original]).toEqual([200,expect.objectContaining({state:'resolved',remainingAmount:'0.000'})])
   expect(await (await call(prepare,release,one)).json()).toEqual(original)
   expect((await call(prepare,{...release,reason:'changed'},one)).status).toBe(422)
   const invalid={...release,decisionId:crypto.randomUUID(),actionId:extra.actionId,decision:'refund',referenceId:crypto.randomUUID()}
   expect((await call(dispose,invalid,two)).status).toBe(409)
   expect((await f.pg.query('select pending_offline_action_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,order.id])).rows).toEqual([{pending_offline_action_id:extra.actionId}])
   for(const tenant of [f.a,f.b])expect((await f.pg.query('select id from sales where tenant_id=$1',[tenant.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)
it('uses a second manager to confirm the original preparation and historical cashier once',async()=>{
 const f=await commands()
 try{
   const {body,common}=await cashBill(f)
   const action=f.make(2,{...common,origin:'online',operation:'sale.create',body:{...body,status:'prepared_uncertain'}})
   await attempt(action)
   const {id}=(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,action.actionId])).rows[0]
   login(f.colleague,f.a.tenantId)
   const data={actionId:action.actionId,decision:'cash_received',decisionId:crypto.randomUUID(),expectedReviewVersion:'1',amount:'2.500',
     currency:'KWD',reason:'Cash physically verified',evidence:'Verified drawer count'}
   const res=await call(prepare,data,{reviewId:id})
   expect([res.status,await res.json()]).toEqual([200,expect.objectContaining({remainingAmount:'0.000',state:'resolved'})])
   expect((await call(prepare,data,{reviewId:id})).status).toBe(200)
   expect((await f.pg.query('select created_by,offline_receipt_no from sales where tenant_id=$1',[f.a.tenantId])).rows).toEqual([{created_by:f.cashier,offline_receipt_no:body.offlineReceiptNo}])
 }finally{await f.pg.close()}
},120000)

it('binds a protected preparation received before its offline parent exists',async()=>{
 const f=await commands()
 try{
   const {body}=await cashBill(f)
   const parent=f.make(4)
   const draft=f.make(5,{operation:'sale.create',clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId],
     body:{...body,request:{...body.request,restaurantOrderId:undefined,expectedUpdatedAt:undefined},status:'prepared_uncertain'}})
   const reply=await attempt(draft)
   expect([reply.status,(await reply.json()).reason]).toEqual([409,'PAYMENT_VERIFICATION_PENDING'])
   const {submit}=await import('@/lib/db/test-support/offline-commands')
   const bill=await (await submit(parent)).json()
   const rows=await f.pg.query('select pending_offline_action_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,bill.id])
   expect(rows.rows).toEqual([{pending_offline_action_id:draft.actionId}])
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

it('applies two verified partial cash refunds once, keeps a duplicate reference out and preserves the paid bill',async()=>{
 const f=await commands()
 try{
   const {pay,body,common,order}=await cashBill(f)
   const {id:sale}=await (await attempt(pay)).json()
   const extra=f.make(3,{...common,origin:'online',operation:'sale.create',body:{...body,offlineReceiptNo:body.offlineReceiptNo.slice(0,-1)+'3'}})
   expect((await attempt(extra)).status).toBe(409)
   const {tenantId,branchId}=f.scope
   const [review]=(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,extra.actionId])).rows
   const params={reviewId:review.id}
   const refund=async(n:number)=>{
     const id=crypto.randomUUID()
     await f.pg.query(`with returned as (
       insert into sales(tenant_id,branch_id,invoice_no,total,paid_amount,is_return,return_against,original_branch_id,status,created_by)
       values($1,$2,$3,-1.250,-1.250,true,$4,$2,'completed',$5) returning id)
       insert into refunds(tenant_id,branch_id,sale_id,original_sale_id,amount,method,id,processed_by)
       select $1,$2,id,$4,1.250,'cash',$6,$5 from returned`,[tenantId,branchId,'RET-'+n,sale,f.colleague,id])
     return id
   }
   const first={actionId:extra.actionId,decisionId:crypto.randomUUID(),expectedReviewVersion:'1',currency:'KWD',amount:'1.250',
     decision:'refund',referenceId:await refund(1),reason:'Excess cash returned',evidence:'Verified receipt 1'}
   login(f.colleague,tenantId)
   const apply=(patch:object={})=>call(dispose,{...first,...patch},params)
   const response=await apply()
   const result=await response.json()
   expect([response.status,result]).toEqual([200,expect.objectContaining({disposedAmount:'1.250',remainingAmount:'1.250',revision:2})])
   expect(await (await apply()).json()).toEqual(result)
   // A paid bill already has a sale. Its extra cash remains protected by the review, without displacing that sale.
   const guard=async()=> (await f.pg.query('select sale_id,pending_offline_action_id from restaurant_orders where tenant_id=$1 and id=$2',[tenantId,order.id])).rows
   expect(await guard()).toEqual([{sale_id:sale,pending_offline_action_id:null}])
   expect((await f.pg.query('select unresolved_amount from pos_offline_reviews where tenant_id=$1 and id=$2',[tenantId,review.id])).rows).toEqual([{unresolved_amount:'1.250'}])
   const next={decisionId:crypto.randomUUID(),expectedReviewVersion:'2'}
   const duplicate=await apply(next)
   expect([duplicate.status,await duplicate.json()]).toEqual([409,{error:'REFERENCE_USED'}])
   const second=await apply({...next,referenceId:await refund(2),evidence:'Verified receipt 2'})
   expect(await second.json()).toMatchObject({state:'resolved',remainingAmount:'0.000',disposedAmount:'2.500'})
   expect(await guard()).toEqual([{sale_id:sale,pending_offline_action_id:null}])
   expect((await f.pg.query('select id from refunds where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
