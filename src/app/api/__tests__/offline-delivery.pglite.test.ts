/** @jest-environment node */
import {setup,login} from '@/lib/db/test-support/offline-fixture'
import {GET} from '../kitchen-orders/route'
import {PUT} from '../kitchen-orders/[id]/route'
import {NextRequest} from 'next/server'
it('recovers departed obligations independently from active preparation and resolves one revision',async()=>{
 const f=await setup()
 const previous=globalThis.__broadcastProcessor
 const delivered=jest.fn()
 globalThis.__broadcastProcessor=delivered
 try{
   const base='https://kitchen-a.test/api/kitchen-orders'
   const get=async(q:string)=>(await GET(new NextRequest(base+'?'+q))).json()
   await f.pg.query('update restaurant_order_items set quantity=5 where tenant_id=$1 and id=$2',[f.a.tenantId,f.a1.line.id])
   const eligible=['unspecified','not_handed','uncertain']
   for(const [i,state] of [...eligible,'handed','resolved'].entries()){
     await f.pg.query(`with batch as (insert into kitchen_orders(tenant_id,restaurant_order_id,batch_no,offline_submitted_at,offline_handoff,offline_handoff_revision,offline_handoff_digest,offline_handoff_at,offline_handoff_by,offline_delivery_required,left_screen_at)
     values ($1,$2,$3,now(),$4,1,repeat('a',64),now(),$5,$6,now()) returning id,tenant_id)
     insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
     select tenant_id,id,$7,1 from batch`,[f.a.tenantId,f.a1.order.id,i+1,state,f.cashier,i<3,f.a1.line.id])
   }
   const initial=await GET(new NextRequest(base+'?activeOnly=true'))
   expect(initial.headers.get('X-Kitchen-Offline-Delivery')).toBe('1')
   const query='offlineDeliveryRequired=true'
   const tickets=await get(query)
   expect(tickets.map((v:{offlineHandoff:string})=>v.offlineHandoff).sort()).toEqual(eligible.sort())
   expect(await get('activeOnly=true')).toEqual([])
   const id=tickets[0].id
   const put=(revision:number)=>PUT(new NextRequest(base+'/'+id,{method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
     body:JSON.stringify({action:'resolve_delivery',revision,reason:'Verified at pass'})}),{params:Promise.resolve({id})})
   expect((await put(2)).status).toBe(409)
   expect(delivered).not.toHaveBeenCalled()
   const resolved=await put(1)
   expect([resolved.status,await resolved.json()]).toEqual([200,expect.objectContaining({offlineDeliveryRequired:false})])
   expect(delivered).toHaveBeenCalledTimes(1)
   expect(delivered).toHaveBeenCalledWith(expect.objectContaining({tenantId:f.a.tenantId,id,
     entityType:'kitchen-order',action:'updated',branchIds:[f.a1.branchId]}))
   expect(await get(query)).toHaveLength(2)
   expect(await get('activeOnly=true')).toEqual([])
   login(f.foreign,f.b.tenantId)
   expect(await get(query)).toEqual([])
 }finally{globalThis.__broadcastProcessor=previous;await f.pg.close()}
},120000)
