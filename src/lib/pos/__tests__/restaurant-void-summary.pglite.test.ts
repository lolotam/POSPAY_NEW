/** @jest-environment node */
import {f,pg,request} from '@/lib/db/test-support/kitchen-settlement'
import {withdrawal} from '@/lib/db/test-support/kitchen-voids'
import {GET} from '@/app/api/pos-opening-entries/[id]/route'
async function read(id:string){
 const result=await GET(request('pos-opening-entries/'+id,'PUT',{}),{params:Promise.resolve({id})})
 expect(result.status).toBe(200)
 return result.json()
}

it('groups prices by logical correction and original line without multiplying by kitchen batches',async()=>{
 const shift=f.openings[0].id,at=new Date()
 const tea=crypto.randomUUID(),correction=crypto.randomUUID()
 await pg.query("insert into restaurant_order_items(id,tenant_id,order_id,item_name,quantity,unit_price) values($1,$2,$3,'Tea',0,0.250)",[tea,f.a.tenantId,f.a1.order.id])
 await withdrawal(f.cashier,shift,at,'3.250',correction)
 await withdrawal(f.cashier,shift,at,'0.250',correction,tea)
 expect(await read(shift)).toMatchObject({sentItemVoidCount:2,sentItemVoidValue:'3.500',sentItemVoidsByUser:[{userId:f.cashier,userName:'cashier',count:2,value:'3.500'}]})
 await withdrawal(f.cashier,shift,at,'0.250',correction,tea)
 expect(await read(shift)).toMatchObject({sentItemVoidCount:2,sentItemVoidValue:'3.750'})
 expect((await pg.query('select id from restaurant_order_item_voids where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})

it('keeps two actors with the same display name distinct and totals only correction facts',async()=>{
 const {withTenant}=await import('@/lib/db')
 const {authWithCompany}=await import('@/lib/auth')
 const {restaurantVoidSummary}=await import('../restaurant-void-summary')
 const at=new Date('2022-01-02T15:00:00Z')
 await pg.query("update users set full_name='Sam' where id in ($1,$2)",[f.waiter,f.colleague])
 for(const id of [f.waiter,f.colleague])await withdrawal(id,null,at,'0.250')
 const untilExclusive=new Date(at.getTime()+1)
 await withdrawal(f.waiter,null,untilExclusive,'1.000')
 const session=await authWithCompany()
 const result=await withTenant(session!,db=>restaurantVoidSummary(db,f.a.tenantId,'KWD',{from:at,untilExclusive}))
 expect(result).toMatchObject({sentItemVoidValue:'0.500',sentItemVoidCount:2})
 expect(result.sentItemVoidsByUser).toEqual(expect.arrayContaining([f.waiter,f.colleague].map(userId=>({userId,userName:'Sam',value:'0.250',count:1}))))
})
