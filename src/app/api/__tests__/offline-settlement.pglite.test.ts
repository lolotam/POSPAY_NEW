/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt,paymentRequest} from '@/lib/db/test-support/offline-cash'
import {POST} from '../sales/route'
import {PUT} from '../restaurant-orders/[id]/route'
import {submit} from '@/lib/db/test-support/offline-commands'
it('holds legacy delivery without blocking the next device sequence',async()=>{
 const f=await commands()
 try{
   const old=f.make(1,{body:{orderType:'delivery',items:[f.line]}})
   expect(await (await submit(old)).json()).toMatchObject({reason:'DELIVERY_REQUIRES_ONLINE'})
   const {pay,order}=await cashBill(f,2)
   await f.pg.query("update restaurant_orders set order_type='delivery' where id=$1",[order.id])
   expect(await (await attempt(pay)).json()).toMatchObject({reason:'DELIVERY_SETTLEMENT_REQUIRES_ONLINE'})
   expect((await submit(f.make(4))).status).toBe(200)
   expect((await f.pg.query('select id from sales')).rows).toEqual([])
   expect((await f.pg.query('select amount from pos_offline_actions where id=$1',[pay.actionId])).rows).toEqual([{amount:'2.500'}])
 }finally{await f.pg.close()}
},120000)

it('recovers the first online checkout and its linked completion after day 30 without another sale',async()=>{
 const f=await commands()
 try{
   const {pay,complete,order,body,common}=await cashBill(f)
   const first=await attempt(pay)
   const sale=await first.json()
   expect([first.status,sale]).toEqual([200,expect.objectContaining({id:expect.any(String),invoiceNo:expect.any(String),restaurantOrderUpdatedAt:expect.any(String),offlineReceiptNo:body.offlineReceiptNo})])
   const money=await f.pg.query('select s.cash_tendered,s.change_amount,s.pos_opening_entry_id,p.amount,p.applied_amount from sales s join payments p on p.tenant_id=s.tenant_id and p.sale_id=s.id where s.tenant_id=$1 and s.id=$2',[f.a.tenantId,sale.id])
   expect(money.rows).toEqual([{cash_tendered:'3.000',change_amount:'0.500',pos_opening_entry_id:f.scope.openingId,amount:'3.000',applied_amount:'2.500'}])
   const finish=complete(sale.id,sale.restaurantOrderUpdatedAt)
   const closed=await attempt(finish)
   expect([closed.status,await closed.json()]).toEqual([200,expect.objectContaining({status:'completed'})])
   await f.pg.query('delete from idempotency_keys where tenant_id=$1',[f.a.tenantId])
   const clock=jest.spyOn(Date,'now').mockReturnValue(Date.now()+30*86400000)
   try{
     expect(await (await attempt(pay)).json()).toEqual(sale)
     expect((await attempt(finish)).status).toBe(200)
   }finally{clock.mockRestore()}
   const changed=f.make(2,{...common,operation:'sale.create',body:{...body,amount:'1.250'},actionId:pay.actionId,idempotencyKey:pay.idempotencyKey})
   expect((await attempt(changed)).status).toBe(409)
   expect((await f.pg.query('select s.id,p.method from sales s join payments p on p.tenant_id=s.tenant_id and p.sale_id=s.id where s.tenant_id=$1 and s.restaurant_order_id=$2',[f.a.tenantId,order.id])).rows).toEqual([{id:sale.id,method:'cash'}])
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
it('blocks both connected writers after a cash preparation without collecting twice',async()=>{
 const f=await commands()
 try{
   const {body,order,request,common}=await cashBill(f)
   const interrupted=f.make(2,{...common,operation:'sale.create',body:{...body,status:'prepared_uncertain'}})
   const held=await attempt(interrupted)
   expect([held.status,await held.json()]).toEqual([409,expect.objectContaining({reason:'PAYMENT_VERIFICATION_PENDING'})])
   const pos=await POST(paymentRequest('/api/sales',request,crypto.randomUUID()))
   const drawer=await PUT(paymentRequest('/api/restaurant-orders/'+order.id,{status:'completed',payments:request.payments,expectedUpdatedAt:order.updatedAt},crypto.randomUUID(),'PUT'),{params:Promise.resolve({id:order.id})})
   for(const reply of [pos,drawer])expect([reply.status,(await reply.json()).error]).toEqual([409,'PAYMENT_VERIFICATION_PENDING'])
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.a.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)

it('protects duplicate references, mismatched receipt ownership and absent dependencies',async()=>{
 const f=await commands()
 try{
   const {pay,body,common}=await cashBill(f)
   expect((await attempt(pay)).status).toBe(200)
   const send=(sequence:number,patch:object,extra={})=>attempt(f.make(sequence,{...common,...extra,operation:'sale.create',body:{...body,...patch}}))
   const duplicate=await send(3,{})
   expect([duplicate.status,(await duplicate.json()).error]).toEqual([409,'RECEIPT_CONFLICT'])
   const missing=await send(4,{offlineReceiptNo:body.offlineReceiptNo.slice(0,-1)+'2'},{dependsOn:[crypto.randomUUID()]})
   expect([missing.status,(await missing.json()).reason]).toEqual([409,'DEPENDENCY'])
   const other=await send(5,{offlineReceiptNo:'OFF-FFFFFFFF-00000003'})
   expect([other.status,(await other.json()).error]).toEqual([409,'INVALID_RECEIPT'])
   const competing=await send(6,{offlineReceiptNo:body.offlineReceiptNo.slice(0,-1)+'4'})
   expect(competing.status).toBe(409)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.a.tenantId])).rows).toHaveLength(1)
 }finally{await f.pg.close()}
},120000)

it('denies unsupported methods and a removed cash profile with zero financial effects',async()=>{
 const f=await commands()
 try{
   const {common,body}=await cashBill(f)
   for(const method of ['credit','card','gift_card','bank_transfer']){
     const res=await attempt(f.make(2,{...common,operation:'sale.create',body:{...body,request:{...body.request,payments:[{method,amount:'2.500'}]}}}))
     expect([res.status,(await res.json()).error]).toEqual([403,'CASH_ONLY'])
   }
   await f.pg.query("delete from pos_profile_payment_methods where tenant_id=$1 and pos_profile_id=$2 and payment_method='cash'",[f.a.tenantId,f.scope.posProfileId])
   const held=await attempt(f.make(2,{...common,operation:'sale.create',body}))
   expect([held.status,(await held.json()).reason]).toEqual([409,'CASH_DISABLED'])
   for(const tenant of [f.a,f.b])expect((await f.pg.query('select id from sales where tenant_id=$1',[tenant.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

import {ledger} from '@/lib/db/test-support/offline-ledger'
import {drizzle} from 'drizzle-orm/pglite'
import * as schema from '@/lib/db/schema'
import {toMinor} from '@/lib/money'
it('retains one tip, invoice, recipe, sale voucher and inventory effect through 100 repeats',async()=>{
 const f=await commands()
 try{
   await ledger(f,true)
   const {common,body,request,order}=await cashBill(f)
   const db=drizzle(f.pg,{schema})
   const {tenantId,warehouseId}=f.scope
   const itemId=f.line.itemId
   const [ingredient]=await db.insert(schema.items).values({tenantId,name:'Tahini',sku:'T',costPrice:'0.200',sellingPrice:'0.500',trackStock:true}).returning()
   await f.pg.query('update items set track_stock=true where tenant_id=$1 and id=$2',[tenantId,itemId])
   await db.insert(schema.warehouseStock).values([itemId,ingredient.id].map(id=>({tenantId,itemId:id,warehouseId,currentStock:'100.000'})))
   const [recipe]=await db.insert(schema.recipes).values({tenantId,itemId,name:'Hummus',isActive:true}).returning()
   await db.insert(schema.recipeIngredients).values({tenantId,recipeId:recipe.id,ingredientItemId:ingredient.id,quantity:'0.2500',unit:'kg'})
   await f.pg.query("update restaurant_orders set tip_amount=0.100,total=2.600 where tenant_id=$1 and id=$2",[tenantId,order.id])
   const cmd=f.make(2,{...common,origin:'online',operation:'sale.create',body:{...body,amount:'2.600',cashRetained:'2.600',change:'0.400',
      request:{...request,tipAmount:'0.100',total:'2.600'}}})
   const res=await attempt(cmd)
   const result=await res.json()
   expect([res.status,result]).toEqual([200,expect.objectContaining({id:expect.any(String)})])
   const completion=f.make(3,{...common,operation:'order.complete',baseVersion:result.restaurantOrderUpdatedAt,dependsOn:[cmd.actionId],
      body:{saleId:result.id,status:'completed',skipSaleCreation:true,expectedUpdatedAt:result.restaurantOrderUpdatedAt}})
   const closed=await attempt(completion)
   const finished=await closed.json()
   expect([closed.status,finished]).toEqual([200,expect.objectContaining({status:'completed'})])
   const effects=async()=>Promise.all(['sales','sale_items','payments','stock_movements','warehouse_stock','gl_entries'].map(async table=>
      (await f.pg.query('select * from '+table+' where tenant_id=$1 order by id',[tenantId])).rows))
   const before=await effects()
   expect(before[0]).toMatchObject([{id:result.id,invoice_no:result.invoiceNo,tip_amount:'0.100',total:'2.600'}])
   expect(before[2]).toMatchObject([{applied_amount:'2.600'}])
   expect(before[4]).toEqual(expect.arrayContaining([expect.objectContaining({item_id:itemId,current_stock:'98.000'}),expect.objectContaining({item_id:ingredient.id,current_stock:'99.500'})]))
   const gl=before[5] as {credit:string,debit:string}[]
   expect(gl.length).toBeGreaterThan(1)
   expect(gl.reduce((sum,row)=>sum+toMinor(row.debit,'KWD')-toMinor(row.credit,'KWD'),BigInt(0))).toBe(BigInt(0))
   await f.pg.query('delete from idempotency_keys where tenant_id=$1',[tenantId])
   for(let i=0;i<100;i++){
     expect(await (await attempt(cmd)).json()).toEqual(result)
     expect(await (await attempt(completion)).json()).toEqual(finished)
   }
   expect(await effects()).toEqual(before)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},180000)
