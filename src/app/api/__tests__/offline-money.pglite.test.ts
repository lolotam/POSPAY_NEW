/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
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
