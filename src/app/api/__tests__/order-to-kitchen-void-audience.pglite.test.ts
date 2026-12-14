/** @jest-environment node */
import {f,pg,request} from '@/lib/db/test-support/kitchen-settlement'
import {withdrawal} from '@/lib/db/test-support/kitchen-voids'
import {GET} from '@/app/api/pos-opening-entries/[id]/route'
async function read(id:string){
 const result=await GET(request('pos-opening-entries/'+id,'PUT',{}),{params:Promise.resolve({id})})
 expect(result.status).toBe(200)
 return result.json()
}

it('does not discover another tenant opening while returning authorized colleague totals',async()=>{
 const id=f.openings[1].id
 await withdrawal(f.colleague,id,new Date())
 expect((await read(id)).sentItemVoidsByUser).toMatchObject([{userId:f.colleague}])
 const foreign=f.openings[3].id
 const res=await GET(request('pos-opening-entries/'+foreign,'PUT',{}),{params:Promise.resolve({id:foreign})})
 expect(res.status).toBe(404)
 expect((await pg.query('select id from restaurant_order_item_voids where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})

it('allows a cashier same-branch detail but restricts colleague listing and close',async()=>{
 const {authWithCompany}=await import('@/lib/auth')
 const {GET:list}=await import('../pos-opening-entries/route')
 const {POST:close}=await import('../pos-opening-entries/[id]/close/route')
 const {closeRequest}=await import('@/lib/db/test-support/shift-checkout')
 await pg.query("update users set role='cashier' where tenant_id=$1 and id=$2",[f.a.tenantId,f.cashier])
 const session=await authWithCompany()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,role:'cashier',isOwner:false}})
 const id=f.openings[1].id
 expect(await read(id)).toMatchObject({sentItemVoidCount:1})
 const rows=await (await list(request('pos-opening-entries?status=open','PUT',{}))).json()
 expect(rows.length).toBeGreaterThan(0)
 expect(rows.every((row:{userId:string})=>row.userId===f.cashier)).toBe(true)
 expect((await close(closeRequest(id,'100.000'),{params:Promise.resolve({id})})).status).toBe(403)
})

it.each([
 ['owner',200],['manager',200],['sales_manager',403],['chef',403],['waiter',200],
] as const)('checks register, current createSales and ownership separately for %s',async(role,status)=>{
 const {authWithCompany}=await import('@/lib/auth')
 const {POST:close}=await import('../pos-opening-entries/[id]/close/route')
 const {closeRequest}=await import('@/lib/db/test-support/shift-checkout')
 const actor=await f.a.actor('audience-'+role)
 await pg.query('update users set role=$1 where id=$2 and tenant_id=$3',[role,actor,f.a.tenantId])
 const session=await authWithCompany()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:actor,role,isOwner:role==='owner'}})
 const owner=role==='waiter'||role==='chef'?actor:f.colleague
 const opening=await f.a1.open(owner,'access-'+role)
 const id=opening.id,ctx={params:Promise.resolve({id})}
 await withdrawal(owner,id,new Date(),'0.250')
 expect(await read(id)).toMatchObject({sentItemVoidCount:1})
 if(role==='manager'){
   const wrong=await close(request('pos-opening-entries/'+id+'/close','POST',{posProfileId:f.openings[0].posProfileId,actualAmounts:[{paymentMethod:'cash',amount:'100.000'}]}),ctx)
   expect(wrong.status).toBe(409)
   expect(await wrong.json()).toMatchObject({reason:'PROFILE_MISMATCH'})
 }
 const result=await close(closeRequest(id,'100.000'),ctx)
 expect(result.status).toBe(status)
 if(status===200)expect((await result.json()).summary).toMatchObject({sentItemVoidValue:'0.250',sentItemVoidCount:1})
 expect((await pg.query('select status from pos_opening_entries where id=$1 and tenant_id=$2',[f.openings[3].id,f.b.tenantId])).rows).toEqual([{status:'open'}])
})
it('conceals openings outside the branch even with manager authority',async()=>{
 const {authWithCompany}=await import('@/lib/auth')
 const session=await authWithCompany()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:f.waiter,role:'manager',isOwner:false}})
 const id=f.openings[2].id
 expect((await GET(request('pos-opening-entries/'+id,'PUT',{}),{params:Promise.resolve({id})})).status).toBe(404)
})
