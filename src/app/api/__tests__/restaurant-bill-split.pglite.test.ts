/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture, storedOrderVersion } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
let statements=0
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    const connect=clients.connect.bind(clients)
    clients.connect=async()=>{
      const client=await connect()
      const query=client.query.bind(client)
      return {...client,query:(...args:Parameters<typeof query>)=>{statements++;return query(...args)}}
    }
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ ...jest.requireActual('@/lib/auth/resolve-user'), authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedSplitFixture>>
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedSplitFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

beforeEach(() => {
  jest.clearAllMocks()
  const user = { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

import * as roles from '@/lib/auth/roles'
import {NextResponse} from 'next/server'
import { POST } from '../restaurant-orders/[id]/split/route'

function preview(data: Record<string, unknown>, order = f.t7.order) {
  const request = new NextRequest('http://localhost/api/restaurant-orders/' + order.id + '/split', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ action: 'preview', expectedUpdatedAt: order.updatedAt.toISOString(), ...data }),
  })
  return POST(request, { params: Promise.resolve({ id: order.id }) })
}

it.each(['takeRestaurantOrders','createSales'])('requires %s before exposing an allocation',async permission=>{
  const guard=jest.spyOn(roles,'requirePermission').mockImplementation((_,requested)=>
    requested===permission?NextResponse.json({error:'Denied'},{status:403}):null)
  try {
    expect((await preview({mode:'equal',partCount:2})).status).toBe(403)
    expect((await preview({action:'confirm',mode:'equal',partCount:2,previewDigest:'0'.repeat(64)})).status).toBe(403)
  } finally { guard.mockRestore() }
})

it('rejects detached tables and incomplete item allocations without a write',async()=>{
  const {order,parts}=f.t7
  await pg.query('update restaurant_tables set current_order_id=null where id=$1',[order.tableId])
  try {
    expect((await preview({mode:'item',parts})).status).toBe(409)
  } finally {
    await pg.query('update restaurant_tables set current_order_id=$1 where id=$2',[order.id,order.tableId])
  }
  for(const changes of [[parts[0],parts[0]],parts.map(p=>({...p,lines:p.lines.slice(0,1)}))]){
    expect((await preview({mode:'item',parts:changes})).status).toBe(400)
  }
  expect((await pg.query('select id from restaurant_bill_parts where order_id=$1',[order.id])).rows).toEqual([])
})

it('previews the accepted T7 bill without writing allocation or kitchen records', async () => {
  const data = { mode: 'item', parts: f.t7.parts }
  const first = await preview(data)
  expect(first.status).toBe(200)
  const result = await first.json()
  expect(result).toMatchObject({ preview: true, combinedTotal: '5.250', previewDigest: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(await (await preview(data)).json()).toEqual(result)
  for (const table of ['restaurant_bill_parts', 'kitchen_orders', 'sales']) {
    const key = table === 'restaurant_bill_parts' ? 'order_id' : 'restaurant_order_id'
    expect((await pg.query('select id from ' + table + ' where ' + key + '=$1', [f.t7.order.id])).rows).toEqual([])
  }
})

it('requires the current preview digest, confirms atomically and undoes an unpaid split', async () => {
  const data = { mode: 'equal', partCount: 3 }
  const { previewDigest } = await (await preview(data)).json()
  const wrong = await preview({ ...data, action: 'confirm', previewDigest: '0'.repeat(64) })
  expect(wrong.status).toBe(409)
  const confirmed = await preview({ ...data, action: 'confirm', previewDigest })
  expect(confirmed.status).toBe(200)
  const saved = await confirmed.json()
  expect(saved.split.parts).toHaveLength(3)
  expect((await preview({ ...data, expectedUpdatedAt: saved.updatedAt })).status).toBe(409)
  expect(saved.split.allocationDigest).not.toEqual(previewDigest)
  const undone = await preview({ action: 'undo', expectedUpdatedAt: saved.updatedAt })
  expect(await undone.json()).toMatchObject({ split: null })
  expect((await pg.query('select id from restaurant_bill_parts where order_id=$1', [f.t7.order.id])).rows).toEqual([])
})

it('rejects substituted totals, stale and future versions', async () => {
  const data = { mode: 'equal', partCount: 2 }
  expect((await preview({ ...data, total: '1.000' })).status).toBe(400)
  expect((await preview({ ...data, total: null })).status).toBe(400)
  const currentVersion = await storedOrderVersion(pg, f.t7.order.id)
  for (const delta of [-1000, 1000]) {
    const expectedUpdatedAt = new Date(currentVersion.getTime() + delta).toISOString()
    expect((await preview({ ...data, expectedUpdatedAt })).status).toBe(409)
  }
})


it('previews both 2,000-line boundaries and rejects 51 parts',async()=>{
  for(const draft of [{mode:'equal',partCount:50},{mode:'item',parts:f.maximum.parts}]){
    const result=await preview(draft,f.maximum.order)
    expect(result.status).toBe(200)
    const plan=await result.json()
    expect(plan.parts.flatMap((p:{lines:unknown[]})=>p.lines)).toHaveLength(2000)
    expect(plan.combinedTotal).toBe('100.000')
  }
  expect((await preview({mode:'equal',partCount:51},f.maximum.order)).status).toBe(400)
  expect((await preview({mode:'item',parts:[...f.maximum.parts,f.maximum.parts[0]]},f.maximum.order)).status).toBe(400)
},30000)

it('accepts 200 sources and refuses a 201st before expanding the draft',async()=>{
  const {order,sources}=f.maximum
  const ids=sources.map(l=>l.id)
  const extend=(count:number)=>pg.query(`insert into restaurant_order_items(tenant_id,order_id,item_id,item_name,unit_price,quantity)
    select tenant_id,order_id,item_id,item_name,unit_price,50 from restaurant_order_items
    cross join generate_series(1,$2::int) where id=$1`,[ids[0],count])
  try{
    // One extra item assignment is 2,001 lines even with legal source and part counts.
    await extend(1)
    const extra=await pg.query<{id:string}>('select id from restaurant_order_items where order_id=$1 and not (id=any($2::uuid[]))',[order.id,ids])
    const parts=f.maximum.parts.map((part,i)=>i?part:{...part,lines:[...part.lines,{restaurantOrderItemId:extra.rows[0].id,quantity:'50'}]})
    await pg.query('update restaurant_orders set subtotal=102.5,total=102.5 where id=$1',[order.id])
    expect((await preview({mode:'item',parts},order)).status).toBe(400)
    await extend(159)
    await pg.query('update restaurant_orders set subtotal=500,total=500 where id=$1',[order.id])
    const accepted=await preview({mode:'equal',partCount:10},order)
    expect(accepted.status).toBe(200)
    expect((await accepted.json()).parts[0].lines).toHaveLength(200)
    const draft={mode:'equal',partCount:10,action:'confirm'}
    const again=await preview({mode:'equal',partCount:10},order)
    const {previewDigest}=await again.json()
    await pg.exec(`create function fail_split_lines() returns trigger language plpgsql as $$
      begin raise exception 'line failure'; end $$;
      create trigger fail_lines before insert on restaurant_bill_part_lines for each row execute function fail_split_lines();`)
    try{
      const failure=await preview({...draft,previewDigest},order).catch(()=>null)
      expect(failure?.ok??false).toBe(false)
      expect((await pg.query('select id from restaurant_bill_parts where order_id=$1',[order.id])).rows).toEqual([])
      expect((await pg.query('select split_mode from restaurant_orders where id=$1',[order.id])).rows).toEqual([{split_mode:null}])
    }finally{await pg.exec('drop trigger fail_lines on restaurant_bill_part_lines')}
    await extend(1)
    expect((await preview({mode:'equal',partCount:10},order)).status).toBe(400)
  }finally{
    await pg.query('delete from restaurant_order_items where order_id=$1 and not (id=any($2::uuid[]))',[order.id,ids])
    await pg.query('update restaurant_orders set subtotal=100,total=100 where id=$1',[order.id])
  }
},60000)

// A separate opt-in run keeps timing evidence independent of ordinary CI load.
const benchmark=process.env.SPLIT_BENCHMARK==='1'?it:it.skip
benchmark('100 measured requests per operation and maximum mode',async()=>{
  let expectedUpdatedAt=f.maximum.order.updatedAt.toISOString()
  for(const mode of ['equal','item']){
    const draft=mode==='equal'?{mode,partCount:50}:{mode,parts:f.maximum.parts}
    const samples={preview:[] as number[],confirm:[] as number[],reject:[] as number[]}
    async function measure(op:keyof typeof samples,data:object,warmup:boolean){
      const start=performance.now()
      const before=process.memoryUsage().rss
      statements=0
      const res=await preview({...data,expectedUpdatedAt},f.maximum.order)
      const payload=await res.json()
      const elapsed=performance.now()-start
      const growth=process.memoryUsage().rss-before
      expect(res.status).toBe(op==='reject'?400:200)
      if(!warmup){
        samples[op].push(elapsed)
        expect(statements).toBeLessThanOrEqual({preview:32,confirm:48,reject:16}[op])
        expect(growth).toBeLessThanOrEqual((op==='reject'?32:128)*1024*1024)
      }
      return payload
    }
    for(let i=0;i<=100;i++){
      const {previewDigest}=await measure('preview',draft,i===0)
      const accepted=await measure('confirm',{...draft,action:'confirm',previewDigest},i===0)
      const reset=await preview({action:'undo',expectedUpdatedAt:accepted.updatedAt},f.maximum.order)
      expect(reset.status).toBe(200)
      expectedUpdatedAt=(await reset.json()).updatedAt
      await measure('reject',mode==='equal'?{mode,partCount:51}:{mode,parts:[...f.maximum.parts,f.maximum.parts[0]]},i===0)
    }
    for(const op of ['preview','confirm','reject'] as const){
      expect(samples[op].sort((a,b)=>a-b)[94]).toBeLessThanOrEqual({preview:750,confirm:1500,reject:250}[op])
    }
  }
},1500000)
