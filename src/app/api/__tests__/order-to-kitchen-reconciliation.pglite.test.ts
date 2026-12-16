/** @jest-environment node */
import {NextRequest} from 'next/server'
import {bill,f,pg} from '@/lib/db/test-support/kitchen-settlement'

import {GET} from '../kitchen-orders/route'
it('returns bounded ordered changes including departures and rejects incomplete tuples',async()=>{
 const {restaurantOrderId:id}=await bill()
 await pg.query("insert into kitchen_orders(tenant_id,restaurant_order_id,batch_no,left_screen_at) select $1,$2,n,now() from generate_series(1,201)n",[f.a.tenantId,id])
 const get=(q:string)=>GET(new NextRequest('http://localhost/api/kitchen-orders?'+q))
 const base=await get('activeOnly=true')
 expect(base.headers.get('X-Server-Time')).toBeTruthy()
 const query='updatedSince='+encodeURIComponent(new Date(Date.now()+10000).toISOString())
 expect((await get(query+'&afterId='+id)).status).toBe(400)
 const ids=new Set<string>()
 let tail=''
 for(const count of [100,100,1]){
   const result=await (await get(query+tail)).json()
   expect(result.data).toHaveLength(count)
   for(const row of result.data){
     expect(row.restaurantOrderId).toBe(id)
     expect(row.active).toBe(false)
     ids.add(row.id)
   }
   tail='&afterId='+result.cursor.id+'&afterUpdatedAt='+encodeURIComponent(result.cursor.updatedAt)
 }
 expect(ids.size).toBe(201)
})

it('finds a late departure stamped nine and a half minutes earlier without disclosing foreign work',async()=>{
 const id=crypto.randomUUID(),foreign=crypto.randomUUID()
 for(const [key,tenant,parent] of [[id,f.a.tenantId,f.a1.order.id],[foreign,f.b.tenantId,f.b1.order.id]]){
  await pg.query("insert into kitchen_orders(id,tenant_id,restaurant_order_id,left_screen_at,updated_at) values ($1,$2,$3,now()-interval '570 seconds',now()-interval '570 seconds')",[key,tenant,parent])
 }
 const cursor=encodeURIComponent(new Date().toISOString())
 const response=await GET(new NextRequest('http://localhost/api/kitchen-orders?departedSince='+cursor))
 const ids=(await response.json()).data.map((row:{id:string})=>row.id)
 expect(ids).toContain(id)
 expect(ids).not.toContain(foreign)
 const future=encodeURIComponent(new Date(Date.now()+60000).toISOString())
 const empty=await GET(new NextRequest('http://localhost/api/kitchen-orders?updatedSince='+future))
 expect(await empty.json()).toEqual(expect.objectContaining({data:[],cursor:null,hasMore:false}))
})

it('changes the observation scope on branch restriction and keeps both reads scoped',async()=>{
 const {authWithCompany}=await import('@/lib/auth')
 const session=await authWithCompany()
 const read=(q:string)=>GET(new NextRequest('http://localhost/api/kitchen-orders?'+q))
 const previous=await read('activeOnly=true')
 const token=previous.headers.get('X-Kitchen-Scope')
 expect(token).toBeTruthy()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:f.waiter,role:'manager',isOwner:false}})
 const active=await read('activeOnly=true')
 const changes=await read('updatedSince='+encodeURIComponent(new Date().toISOString()))
 expect(active.headers.get('X-Kitchen-Scope')).not.toBe(token)
 expect(changes.headers.get('X-Kitchen-Scope')).toBe(active.headers.get('X-Kitchen-Scope'))
})


it('includes exactly the 30s overlap and resumes same-millisecond departures after a lost response', async () => {
  const { restaurantOrderId } = await bill()
  const since = new Date(Date.now() + 120000)
  const edge = new Date(since.getTime() - 30000)
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()].sort()
  for (const [index, id] of ids.entries()) {
    await pg.query(`insert into kitchen_orders
      (id,tenant_id,restaurant_order_id,batch_no,updated_at,left_screen_at)
      values ($1,$2,$3,$4,$5,$5)`, [id,f.a.tenantId,restaurantOrderId,index+1,
      new Date(edge.getTime() - (index === 0 ? 1 : 0)).toISOString()])
  }
  const url = 'http://localhost/api/kitchen-orders?pageSize=1&updatedSince=' + encodeURIComponent(since.toISOString())
  const read = async (tail = '') => (await GET(new NextRequest(url + tail))).json()
  const first = await read()
  expect(first).toMatchObject({ data:[{ id:ids[1], active:false }], hasMore:true })
  const tail = '&afterId=' + first.cursor.id + '&afterUpdatedAt=' + encodeURIComponent(first.cursor.updatedAt)
  await read(tail)
  expect(await read(tail)).toMatchObject({ data:[{ id:ids[2], active:false }], hasMore:false })
  expect((await GET(new NextRequest(url + '&afterUpdatedAt=' + encodeURIComponent(edge.toISOString())))).status).toBe(400)
})
