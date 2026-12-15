/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {lateCash} from '@/lib/db/test-support/offline-late'
import * as schema from '@/lib/db/schema'
import {drizzle} from 'drizzle-orm/pglite'
import {ledger} from '@/lib/db/test-support/offline-ledger'
it.each([true,false])('posts the sale and only the evidenced adjustment when enabled = %s',async enabled=>{
 const f=await commands('2.375')
 try{
   const config=await ledger(f,enabled)
   const {reconcile,snapshot,before}=await lateCash(f,'3.000')
   const response=await reconcile()
   const result=await response.json()
   expect([response.status,result]).toEqual([200,expect.objectContaining({autoPostSales:enabled,adjustmentVoucherId:enabled?expect.any(String):null})])
   await f.pg.query('update accounting_settings set auto_post_sales=not auto_post_sales where tenant_id=$1',[f.a.tenantId])
   expect(await (await reconcile()).json()).toEqual(result)
   const sales=await f.pg.query("select id from gl_entries where tenant_id=$1 and voucher_id=$2 and voucher_type='sale'",[f.a.tenantId,result.saleId])
   if(enabled)expect(sales.rows.length).toBeGreaterThanOrEqual(2)
   else expect(sales.rows).toHaveLength(0)
   const adjustment=await f.pg.query("select account_id,debit,credit from gl_entries where tenant_id=$1 and voucher_type='offline_cash_adjustment' order by debit desc",[f.a.tenantId])
   expect(adjustment.rows).toEqual(enabled?[
    {account_id:config.accounts.cashOverShort,debit:'3.000',credit:'0.000'},
    {account_id:config.accounts.cash,debit:'0.000',credit:'3.000'}]:[])
   expect(await snapshot()).toEqual(before)
   expect((await f.pg.query('select id from gl_entries where tenant_id=$1',[f.b.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)
it('rolls back a missing original GL recognition, required posting failure and reconciliation failure',async()=>{
 const f=await commands('2.375')
 try{
   await ledger(f,false)
   const {reconcile}=await lateCash(f)
   const tenant=[f.a.tenantId]
   await f.pg.query('update accounting_settings set auto_post_sales=true where tenant_id=$1',tenant)
   expect((await reconcile()).status).toBe(409)
   await f.pg.query('update accounting_settings set auto_post_sales=false where tenant_id=$1',tenant)
   await f.pg.exec("alter table pos_offline_action_events add constraint simulated_failure check (event_type<>'late_sale_reconciled') not valid")
   expect((await reconcile()).status).toBeGreaterThanOrEqual(400)
   for(const table of ['sales','gl_entries','payments'])expect((await f.pg.query('select id from '+table+' where tenant_id=$1',tenant)).rows).toEqual([])
   expect((await f.pg.query("select state,unresolved_amount from pos_offline_reviews where tenant_id=$1",tenant)).rows).toEqual([{state:'open',unresolved_amount:'4.750'}])
 }finally{await f.pg.close()}
},120000)

it('propagates a required null result and a thrown posting through the real transaction',async()=>{
 const f=await commands('2.375')
 try{
   const {postLateSaleToGL}=await import('../auto-post')
   const {PostingRequiredError}=await import('../post-if-enabled')
   await ledger(f,true)
   const db=drizzle(f.pg,{schema})
   const evidence={decisionId:crypto.randomUUID(),closingEntryId:crypto.randomUUID(),cashAlreadyCounted:'0.000',previouslyCounted:'0.000'}
   const run=(post:()=>Promise<string[]|null>)=>db.transaction(tx=>postLateSaleToGL(tx,f.a.tenantId,evidence,post))
   await expect(run(async()=>null)).rejects.toThrow(PostingRequiredError)
   await expect(run(async()=>{throw Error('forced posting error')})).rejects.toThrow('forced posting error')
   expect((await f.pg.query('select id from gl_entries where tenant_id=$1',[f.b.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)

it('keeps the original review and stock intact on missing configuration, closed period and inventory failure',async()=>{
 const f=await commands('2.375')
 try{
   const config=await ledger(f,true)
   const {reconcile,before,snapshot}=await lateCash(f)
   const params=[f.a.tenantId]
   const previous=(await f.pg.query('select * from gl_entries where tenant_id=$1 order by id',params)).rows
   const rollback=async()=>{
     const res=await reconcile()
     expect(res.status).toBeGreaterThanOrEqual(400)
     for(const name of ['payments','sales','stock_movements'])expect((await f.pg.query('select id from '+name+' where tenant_id=$1',params)).rows).toEqual([])
     expect((await f.pg.query('select * from gl_entries where tenant_id=$1 order by id',params)).rows).toEqual(previous)
     expect((await f.pg.query('select state,unresolved_amount from pos_offline_reviews where tenant_id=$1',params)).rows).toEqual([{state:'open',unresolved_amount:'4.750'}])
     expect(await snapshot()).toEqual(before)
   }
   await f.pg.query('update accounting_settings set default_cash_over_short_account_id=null where tenant_id=$1',params)
   await rollback()
   await f.pg.query('update accounting_settings set default_cash_over_short_account_id=$2 where tenant_id=$1',[...params,config.accounts.cashOverShort])
   await f.pg.query('update fiscal_years set is_closed=true where tenant_id=$1',params)
   await rollback()
   await f.pg.query('update fiscal_years set is_closed=false where tenant_id=$1',params)
   await f.pg.query('update items set track_stock=true where tenant_id=$1 and id=$2',[...params,f.line.itemId])
   await f.pg.exec('alter table stock_movements add constraint deny_post check(false) not valid')
   await rollback()
   await f.pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',[...params,f.line.itemId])
   expect((await reconcile()).status).toBe(200)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
import {login,call} from '@/lib/db/test-support/offline-fixture'
import {POST as late} from '@/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
it('does not allocate the same submitted overage to two valid late receipts',async()=>{
 const f=await commands('2.375')
 try{
   await ledger(f,true)
   const other=await cashBill(f,3)
   const {decision,reconcile,command}=await lateCash(f)
   expect((await reconcile()).status).toBe(200)
   const tenant=f.a.tenantId
   const request=(command.body as {request:typeof other.request}).request
   const cmd=f.make(4,{...other.common,origin:'online',operation:'sale.create',body:{...command.body,offlineReceiptNo:other.body.offlineReceiptNo,
      checkoutId:crypto.randomUUID(),request:{...request,expectedUpdatedAt:other.order.updatedAt,restaurantOrderId:other.order.id,
       cartItems:[{...request.cartItems[0],restaurantOrderItemId:other.order.items[0].id}]}}})
   login(f.cashier,tenant)
   expect((await attempt(cmd)).status).toBe(409)
   login(f.colleague,tenant,'manager')
   const [r]=(await f.pg.query<{id:string,chain_digest:string}>('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenant,cmd.actionId])).rows
   const decide=(patch:object)=>call(late,{...decision,decisionId:crypto.randomUUID(),chainDigest:r.chain_digest,...patch},{reviewId:r.id})
   const duplicate=await decide({})
   expect([duplicate.status,await duplicate.json()]).toEqual([409,{error:'COUNT_NOT_EVIDENCED'}])
   expect((await decide({cashAlreadyCounted:'0.000',cashReceivedSeparately:'4.750',evidenceReference:'Envelope 2'})).status).toBe(200)
   expect((await f.pg.query("select distinct voucher_id from gl_entries where tenant_id=$1 and voucher_type='offline_cash_adjustment'",[tenant])).rows).toHaveLength(1)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[tenant])).rows).toHaveLength(2)
 }finally{await f.pg.close()}
},120000)

import {prove} from '@/lib/db/test-support/offline-fixture'
import {closeRequest} from '@/lib/db/test-support/shift-checkout'
import {PUT as issue} from '@/app/api/pos/offline/devices/[deviceId]/credit/route'
import {POST as snapshot} from '@/app/api/pos/offline/snapshot/route'
import {POST as close} from '@/app/api/pos-opening-entries/[id]/close/route'
import {POST as reconcile} from '@/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route'

it.each([true,false])('consumes late credit once with no drawer effect and only the configured receivable posting (%s)',async enabled=>{
 const f=await commands()
 const {pg,deviceId,grantId,scope:{tenantId,openingId:id}}=f
 try{
   const config=await ledger(f,enabled)
   const customerId=crypto.randomUUID()
   await pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',2.500)",[tenantId,customerId])
   const assigned=await (await call(issue,{currency:'KWD',settingsRevision:'0',grantId,reason:'Dinner service',
     allocations:[{customerId,amount:'2.500'}]},{deviceId})).json()
   const fresh=await (await call(snapshot,{deviceId,grantId,grant:f.token,openingId:id,
     ...await prove(f.key,{deviceId,purpose:'prepare'})})).json()
   const {order,body,common}=await cashBill(f)
   await pg.query('update restaurant_orders set customer_id=$1 where tenant_id=$2 and id=$3',[customerId,tenantId,order.id])
   const closed=await (await close(closeRequest(id,'100.000'),{params:Promise.resolve({id})})).json()
   const cmd=f.make(2,{...common,snapshotId:fresh.snapshotId,evidence:{manifest:fresh.manifest,prices:fresh.content.prices},
     origin:'online',operation:'sale.create',body:{...body,generationId:assigned.generationId,
       allocationId:assigned.allocations[0].allocationId,cashRetained:'0.000',cashTendered:'0.000',change:'0.000',
       request:{...body.request,customerId,payments:[{method:'credit',amount:'2.500'}]}}})
   expect((await attempt(cmd)).status).toBe(409)
   const [review]=(await pg.query<{id:string,chain_digest:string}>('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,cmd.actionId])).rows
   login(f.colleague,tenantId,'manager')
   const decision={decisionId:crypto.randomUUID(),expectedReviewVersion:'1',chainDigest:review.chain_digest,
     openingEntryId:id,closingEntryId:closed.closingEntry.id,cashAlreadyCounted:'0.000',cashReceivedSeparately:'0.000',
     currency:'KWD',evidenceReference:'Original reservation',reason:'Late invoice'}
   const approve=()=>call(reconcile,decision,{reviewId:review.id})
   const consumption=async()=>(await pg.query('select consumed_amount from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',[tenantId,deviceId])).rows
   if(enabled){
     await pg.query('update accounting_settings set default_receivable_account_id=null where tenant_id=$1',[tenantId])
     expect((await approve()).ok).toBe(false)
     expect(await consumption()).toEqual([{consumed_amount:'0.000'}])
     expect((await pg.query('select id from sales where tenant_id=$1 and customer_id=$2',[tenantId,customerId])).rows).toEqual([])
     await pg.query('update accounting_settings set default_receivable_account_id=$2 where tenant_id=$1',[tenantId,config.accounts.receivable])
   }
   const result=await (await approve()).json()
   expect(result).toMatchObject({tender:'credit',autoPostSales:enabled,saleId:expect.any(String),adjustmentVoucherId:null})
   expect(await (await approve()).json()).toEqual(result)
   expect(await consumption()).toEqual([{consumed_amount:'2.500'}])
   const debit=await pg.query<{account_id:string,debit:string}>('select account_id,debit from gl_entries where tenant_id=$1 and voucher_id=$2 and debit>0',[tenantId,result.saleId])
   expect(debit.rows.filter(row=>[config.accounts.cash,config.accounts.receivable].includes(String(row.account_id))))
     .toEqual(enabled?[{account_id:config.accounts.receivable,debit:'2.500'}]:[])
 }finally{await pg.close()}
},120000)
