/** @jest-environment node */
import {NextRequest} from 'next/server'
import {f,pg} from '@/lib/db/test-support/kitchen-settlement'
import {withdrawal} from '@/lib/db/test-support/kitchen-voids'
import {GET} from '../pos-daily-summary/route'
it('includes both boundaries, even without an opening',async()=>{
 const date='2026-12-12'
 const start=new Date(date+'T00:00:00').getTime()
 for(const delta of [-1,0,1,86399999,86400000])await withdrawal(f.waiter,null,new Date(start+delta),'0.250')
 await pg.query("update restaurant_order_item_voids set voided_at = voided_at + interval '999 microseconds' where voided_at = $1", [new Date(start+86399999).toISOString()])
 const read=async(id:string)=>GET(new NextRequest('http://localhost/api/pos-daily-summary?date='+date+'&branchId='+id))
 expect(await (await read(f.a1.branchId)).json()).toMatchObject({sentItemVoidCount:3,sentItemVoidValue:'0.750'})
 expect(await (await read(f.a2.branchId)).json()).toMatchObject({sentItemVoidCount:0})
 expect((await pg.query('select id from restaurant_order_item_voids where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})

it('keeps daily membership when an overnight opening reference clears',async()=>{
 const opening=await f.a1.open(f.waiter,'A1-night')
 const at=new Date('2024-05-06T01:02:03')
 await pg.query('update pos_opening_entries set opening_time=$1 where id=$2',[new Date(at.getTime()-7200000).toISOString(),opening.id])
 const read=async()=> (await GET(new NextRequest('http://localhost/api/pos-daily-summary?date=2024-05-06'))).json()
 const before=await read()
 await withdrawal(f.waiter,opening.id,at)
 await pg.query('delete from pos_opening_balances where opening_entry_id=$1',[opening.id])
 await pg.query('delete from pos_opening_entries where id=$1',[opening.id])
 const after=await read()
 expect(after).toMatchObject({sentItemVoidCount:1,sentItemVoidValue:'3.250'})
 expect(after.totalSales).toEqual(before.totalSales)
 expect((await pg.query('select pos_opening_entry_id from restaurant_order_item_voids where voided_by=$1 and value=3.250',[f.waiter])).rows).toEqual([{pos_opening_entry_id:null}])
})
