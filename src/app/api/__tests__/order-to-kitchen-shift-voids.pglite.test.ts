/** @jest-environment node */
import {f,pg,request} from '@/lib/db/test-support/kitchen-settlement'
import {withdrawal} from '@/lib/db/test-support/kitchen-voids'
import {GET} from '@/app/api/pos-opening-entries/[id]/route'
async function read(id:string){
 const result=await GET(request('pos-opening-entries/'+id,'PUT',{}),{params:Promise.resolve({id})})
 expect(result.status).toBe(200)
 return result.json()
}

it('uses the personal branch opening stamp only',async()=>{
 const [one,two,other]=f.openings
 await withdrawal(f.cashier,one.id,new Date())
 await withdrawal(f.colleague,two.id,new Date(),'0.250')
 await withdrawal(f.waiter,null,new Date())
 expect(await read(one.id)).toMatchObject({sentItemVoidCount:1,sentItemVoidValue:'3.250'})
 expect(await read(two.id)).toMatchObject({sentItemVoidCount:1,sentItemVoidValue:'0.250'})
 expect(await read(other.id)).toMatchObject({sentItemVoidCount:0,sentItemVoidValue:'0.000'})
 expect((await pg.query('select id from restaurant_order_item_voids where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})

it('applies the historical cutoff and replaces a cancelled closing on reclose',async()=>{
 const opening=await f.a1.open(f.waiter,'A1-history')
 const t=Date.now()+5000
 await withdrawal(f.waiter,opening.id,new Date(t),'0.250')
 await withdrawal(f.waiter,opening.id,new Date(t+1),'3.250')
 const close=async(number:string,time:number)=>{
   await pg.query("insert into pos_closing_entries(tenant_id,branch_id,user_id,entry_number,opening_entry_id,pos_profile_id,opening_time,closing_time,status) select tenant_id,branch_id,user_id,$2,id,pos_profile_id,opening_time,$3,'submitted' from pos_opening_entries where id=$1",[opening.id,number,new Date(time).toISOString()])
   await pg.query("update pos_opening_entries set status='closed' where id=$1",[opening.id])
 }
 await close('Close-one',t)
 expect(await read(opening.id)).toMatchObject({sentItemVoidCount:1,sentItemVoidValue:'0.250'})
 await pg.query("update pos_closing_entries set status='cancelled' where opening_entry_id=$1",[opening.id])
 await pg.query("update pos_opening_entries set status='open' where id=$1",[opening.id])
 expect(await read(opening.id)).toMatchObject({sentItemVoidCount:2})
 await close('Close-two',t+100)
 expect(await read(opening.id)).toMatchObject({sentItemVoidCount:2,sentItemVoidValue:'3.500'})
})
