/** @jest-environment node */
import {NextRequest} from 'next/server'
import {commands} from '@/lib/db/test-support/offline-commands'
import {login,origin} from '@/lib/db/test-support/offline-fixture'
import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
import {GET} from '../sales/route'
import {GET as detail} from '../sales/[id]/route'
it('searches escaped original and final references before tenant and branch counts',async()=>{
 const f=await commands()
 try{
   const {pay,body}=await cashBill(f)
   const sale=await (await attempt(pay)).json()
   const search=async(text:string)=> (await GET(new NextRequest(origin+'/api/sales?search='+encodeURIComponent(text)))).json()
   for(const text of [body.offlineReceiptNo,sale.invoiceNo]){
     expect(await search(text)).toMatchObject({pagination:{total:1},data:[{id:sale.id,invoiceNo:sale.invoiceNo,offlineReceiptNo:body.offlineReceiptNo}]})
   }
   for(const text of ['%','_'])expect(await search(text)).toMatchObject({pagination:{total:0},data:[]})
   const get=()=>detail(new NextRequest(origin+'/api/sales/'+sale.id),{params:Promise.resolve({id:sale.id})})
   expect((await get()).status).toBe(200)
   login(f.foreign,f.b.tenantId)
   expect((await get()).status).toBe(404)
   expect(await search(body.offlineReceiptNo)).toMatchObject({pagination:{total:0},data:[]})
   const copy=await f.pg.query<{id:string}>('insert into sales(tenant_id,branch_id,invoice_no,total,offline_receipt_no) select $1,id,$2,1.250,$3 from branches where tenant_id=$1 limit 1 returning id',[f.b.tenantId,'INV-SECOND',body.offlineReceiptNo])
   expect(await search(body.offlineReceiptNo)).toMatchObject({pagination:{total:1},data:[{id:copy.rows[0].id,invoiceNo:'INV-SECOND'}]})
   login(f.cashier,f.a.tenantId)
   expect(await search(body.offlineReceiptNo)).toMatchObject({pagination:{total:1},data:[{id:sale.id}]})
 }finally{await f.pg.close()}
},120000)
