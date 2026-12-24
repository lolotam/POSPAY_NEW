/** @jest-environment node */
import {commands,commandsFor} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
import {call,prove,setup} from '@/lib/db/test-support/offline-fixture'
import {canonical,submitPortions,freezeBatch,disposition,type LocalBill,type Command} from '@/lib/pos/offline/queue'
import {boundary} from '@/lib/pos/offline/sync'
import {POST as sync} from '../pos/offline/sync/route'
import {quoteCash} from '@/lib/pos/offline/cash'
import {fromMinor,toMinor} from '@/lib/money'

it.each([
 ...['KWD','BHD','OMR','SAR','AED','QAR'].map(currency=>({currency,orderType:'takeaway',deliveryFee:'0.000'})),
 {currency:'KWD',orderType:'delivery',deliveryFee:'0.000'},
 {currency:'KWD',orderType:'delivery',deliveryFee:'0.250'},
])('enforces offline settlement for a $currency $orderType bill with fee $deliveryFee',async ({currency,orderType,deliveryFee})=>{
 const seed=await setup()
 try{
   await seed.pg.query('update tenants set currency=$1 where id=$2',[currency,seed.a.tenantId])
   const tenant=seed.a.tenantId,orderId=crypto.randomUUID()
   const discount=fromMinor(BigInt(1),currency)
   // The lower UUID gets the discount. Exclusive tax on 1.240 rounds to 0.12.
   const orderTotal=discount==='0.001'?'2.624':'2.610'
   await seed.pg.query(`insert into restaurant_orders(id,tenant_id,branch_id,order_no,order_type,total,subtotal,
     discount_type,discount_value,discount_amount,discount_reason,tax_amount,delivery_fee)
     values($1,$2,$3,'discount',$4,$5,2.500,'fixed',$6,$6,'QA discount',$7,$8)`,
     [orderId,tenant,seed.openings[0].branchId,orderType,orderTotal,discount,discount==='0.001'?'0.185':'0.180',deliveryFee])
   if(orderType==='delivery')await seed.pg.query(`update restaurant_orders set delivery_policy_state='manual',
     delivery_accepted_at=now(),delivery_decision_revision=1 where id=$1`,[orderId])
   const ids=[crypto.randomUUID(),crypto.randomUUID()].sort().reverse()
   for(const [i,rate] of [5,10].entries()){
     const tax=crypto.randomUUID(),item=crypto.randomUUID()
     await seed.pg.query('insert into tax_templates(id,tenant_id,name) values($1,$2,$3)',[tax,tenant,'VAT'+i])
     await seed.pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
       values($1,$2,'VAT',$3,$4)`,[tenant,tax,rate,i===0])
     await seed.pg.query(`insert into items(id,tenant_id,name,sku,selling_price,cost_price,tax_template_id,track_stock)
       values($1,$2,$3,$3,1.250,0.3,$4,false)`,[item,tenant,'Food'+i,tax])
     await seed.pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
       values($1,$2,$3,$4,$5,1,1.250)`,[ids[i],tenant,orderId,item,'Food'+i])
   }
   const f=await commandsFor(seed)
   const order=f.content.bills.find((b:{id:string})=>b.id===orderId)
   expect(order).toMatchObject({orderType,deliveryFee})
   const bill={...order,clientOrderId:orderId,restaurantOrderId:orderId,localRevision:0,confirmedVersion:order.updatedAt}
   const rules=quoteRules(f,currency,order.discountAmount)
   if(deliveryFee!=='0.000'){
     expect(()=>quoteCash(bill,rules)).toThrow('DELIVERY_SETTLEMENT_REQUIRES_ONLINE')
     return
   }
   const quote=quoteCash(bill,rules)
   expect(toMinor(quote.amount,currency)).toBe(toMinor(orderTotal,currency))
   await syncSale(f,bill,quote)
 }finally{await seed.pg.close()}
},120000)

type Fixture=Awaited<ReturnType<typeof commands>>
function quoteRules(f:Fixture,currency:string,discount:string){
 const {menu,links,taxes,rules}=f.content
 return {menu,links,taxes,currency,discount,cashTendered:'3.000',
   allowDiscountChange:rules.allowDiscountChange,maxDiscountPercent:rules.maxDiscountPercent}
}

it('syncs an edited percentage bill at the 15% cap, rounding half a fils up in KWD',async()=>{
 const seed=await setup()
 try{
   const tenant=seed.a.tenantId,orderId=crypto.randomUUID(),lineId=crypto.randomUUID()
   await seed.pg.query('update pos_profiles set allow_discount_change=true,max_discount_percent=15 where tenant_id=$1 and id=$2',
     [tenant,seed.openings[0].posProfileId])
   await seed.pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',[tenant,seed.a1.line.itemId])
   await seed.pg.query(`insert into restaurant_orders(id,tenant_id,branch_id,order_no,order_type,total,subtotal,
     discount_type,discount_value,discount_amount,discount_reason,tax_amount)
     values($1,$2,$3,'percentage','takeaway',0.446,0.525,'percentage',15,0.079,'QA discount',0)`,
     [orderId,tenant,seed.openings[0].branchId])
   await seed.pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
     select $1,tenant_id,$2,id,name,1,0.525 from items where tenant_id=$3 and id=$4`,[lineId,orderId,tenant,seed.a1.line.itemId])
   const f=await commandsFor(seed,'0.525')
   const order=f.content.bills.find((b:{id:string})=>b.id===orderId)
   const edit=f.make(1,{clientOrderId:orderId,restaurantOrderId:orderId,baseVersion:order.updatedAt,
     operation:'line.update',body:{id:lineId,quantity:2}})
   const bill={...order,clientOrderId:orderId,restaurantOrderId:orderId,confirmedVersion:order.updatedAt,
     localRevision:1,items:[{...order.items[0],quantity:2}]}
   const rules=quoteRules(f,'KWD',order.discountAmount)
   expect(order.discountAmount).toBe('0.079')
   expect(()=>quoteCash({...bill,discountType:'fixed',discountValue:'0.159'},{...rules,discount:'0.159'})).toThrow('Discount not allowed')
   const quote=quoteCash(bill,rules)
   expect(quote.request).toMatchObject({subtotal:'1.050',discount:'0.158',total:'0.892',discountType:'percentage'})
   await syncSale(f,bill,quote,[edit])
   const result=await f.pg.query('select subtotal,discount_amount,total from restaurant_orders where tenant_id=$1 and id=$2',[tenant,orderId])
   expect(result.rows).toEqual([{subtotal:'1.050',discount_amount:'0.158',total:'0.892'}])
 }finally{await seed.pg.close()}
},120000)

async function syncSale(f:Fixture,bill:LocalBill,quote:ReturnType<typeof quoteCash>,edits:Command[]=[]){
   const orderId=bill.clientOrderId,currency=quote.currency
   const {batch}=submitPortions(bill)
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const pay=f.make(edits.length+1,{clientOrderId:orderId,restaurantOrderId:orderId,baseVersion:bill.confirmedVersion,
     dependsOn:edits.map(edit=>edit.actionId),operation:'sale.create',
     body:{...quote,automatic:batch,request:{...quote.request,warehouseId:f.scope.warehouseId,posOpeningEntryId:f.scope.openingId},
       status:'received',offlineReceiptNo:'OFF-'+f.content.receiptPrefix+'-00000001',
       checkoutId:crypto.randomUUID(),startedAt:Date.now(),method:'POST',endpoint:'/api/sales'}})
   const actions=[...edits,{...pay,frozen:await freezeBatch(disposition(batch,'not_handed'),key)}]
   const header=boundary(actions),digest=f.hash(canonical(header))
   const response=await call(sync,{formatVersion:1,actions,chains:[{...header,digest,signature:f.proof(digest)}],
     deviceId:f.deviceId,currentGrantId:f.grantId,...await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})})
   if(!response.ok)throw Error(await response.text())
   expect((await response.json()).results).toEqual(actions.map(()=>expect.objectContaining({outcome:'confirmed'})))
   const sales=await f.pg.query<{total:string}>('select total from sales where tenant_id=$1',[f.a.tenantId])
   expect(sales.rows.map(row=>toMinor(row.total,currency))).toEqual([toMinor(quote.amount,currency)])
}

it('refuses independently changed money before invoicing even after a catalogue change',async()=>{
 const f=await commands()
 try{
   let i=1
   for(const field of ['currency','amount','cashTendered','cashRetained','change','total','subtotal','discount','tax','tipAmount','unitPrice','taxAmount']){
     const {common,body,request}=await cashBill(f,i)
     const patch=field in body?{[field]:field==='currency'?'SAR':'0.001'}:
       {request:field in request?{...request,[field]:'0.001'}:{...request,cartItems:[{...request.cartItems[0],[field]:'0.001'}]}}
     const res=await attempt(f.make(i+1,{...common,operation:'sale.create',body:{...body,...patch}}))
     expect([field,res.status]).toEqual([field,409])
     i+=2
   }
   for(const tenant of [f.a,f.b])expect((await f.pg.query('select id from sales where tenant_id=$1',[tenant.tenantId])).rows).toEqual([])
   const {pay}=await cashBill(f,i)
   await f.pg.query("update items set selling_price='5' where tenant_id=$1 and id=$2",[f.a.tenantId,f.line.itemId])
   expect((await attempt(pay)).status).toBe(200)
 }finally{await f.pg.close()}
},120000)
