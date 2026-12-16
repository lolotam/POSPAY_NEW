/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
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

import { POST } from '../restaurant-orders/[id]/split/route'

function preview(data: Record<string, unknown>, order = f.t7.order) {
  const request = new NextRequest('http://localhost/api/restaurant-orders/' + order.id + '/split', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ action: 'preview', expectedUpdatedAt: order.updatedAt.toISOString(), ...data }),
  })
  return POST(request, { params: Promise.resolve({ id: order.id }) })
}

import { PUT as closeOrder } from '../restaurant-orders/[id]/route'
import { POST as checkout } from '../sales/route'

it.each([
  [105, '0.0005', '0.000', '2.948'],
  [29, '0.0100', '0.000', '2.710'],
  [310, '0.0100', '0.200', '0.100'],
] as const)('ordinary and split share %i point redemption', async (points, factor, tipAmount, total) => {
  const fixture = await seedSplitFixtureForCase()
  const { member, program, t7, a1, openings } = fixture
  await pg.query('update loyalty_programs set conversion_factor=$1 where id=$2', [factor, program.id])
  await pg.query('update restaurant_orders set customer_id=$1 where id=$2', [member.id,t7.order.id])
  const [burger] = t7.sources
  const data = {mode:'item',parts:[
    {partNo:1,lines:[{restaurantOrderItemId:burger.id,quantity:'1'}]},
    {partNo:2,lines:t7.sources.slice(1).map(line=>({restaurantOrderItemId:line.id,quantity:String(line.quantity)}))}
  ]}
  const {previewDigest}=await (await preview(data)).json()
  const saved=await (await preview({...data,action:'confirm',previewDigest})).json()
  const body={customerId:member.id,warehouseId:a1.warehouseId,posOpeningEntryId:openings[0].id,
    cartItems:[{itemId:burger.itemId,name:burger.itemName,quantity:1,unitPrice:'3.000',total:'3.000',restaurantOrderItemId:burger.id}],
    subtotal:'3.000',tax:'0.000',total,amountPaid:total,paymentMethod:'cash',loyaltyPointsRedeemed:points,tipAmount}
  const send=(payload:object,key=crypto.randomUUID())=>checkout(new NextRequest('http://localhost/api/sales',{
    method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload)}))
  const session=await authWithCompany()
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce({...session,user:{...session!.user,businessType:'retail'}})
  const ordinary=await send(body)
  expect(ordinary.status).toBe(200)
  const split={...body,restaurantOrderId:t7.order.id,orderType:'dine_in',expectedUpdatedAt:saved.updatedAt,
    restaurantBillPartId:saved.split.parts[0].id,allocationDigest:saved.split.allocationDigest}
  const key=crypto.randomUUID()
  expect((await send(split,key)).status).toBe(200)
  expect((await send(split,key)).status).toBe(200)
  const result=await pg.query("select s.total,l.points from sales s join loyalty_transactions l on l.sale_id=s.id where l.type='redeem' and s.customer_id=$1",[member.id])
  expect(result.rows).toEqual(Array(2).fill({total,points:-points}))
},120000)

it('Orders applies the same 52 fils and replays without a second withdrawal',async()=>{
  const {member,program,t7,openings}=await seedSplitFixtureForCase()
  await pg.query('update loyalty_programs set conversion_factor=$1 where id=$2',['0.0005',program.id])
  await pg.query("update restaurant_orders set customer_id=$1,status='closed' where id=$2",[member.id,t7.order.id])
  const draft={mode:'item',parts:t7.parts}
  const {previewDigest}=await (await preview(draft)).json()
  const {updatedAt,split}=await (await preview({...draft,action:'confirm',previewDigest})).json()
  const key=crypto.randomUUID()
  const send=()=>closeOrder(new NextRequest('http://localhost/api/restaurant-orders/'+t7.order.id,{
    method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({status:'completed',restaurantBillPartId:split.parts[0].id,expectedUpdatedAt:updatedAt,
      allocationDigest:split.allocationDigest,total:'3.198',loyaltyPointsRedeemed:105,
      posOpeningEntryId:openings[0].id,payments:[{method:'cash',amount:'3.198'}]})
  }),{params:Promise.resolve({id:t7.order.id})})
  expect((await send()).status).toBe(200)
  expect((await send()).status).toBe(200)
  expect((await pg.query("select points from loyalty_transactions where customer_id=$1 and type='redeem'",[member.id])).rows)
    .toEqual([{points:-105}])
},120000)

it('rechecks protected wallet balance, program and active tier before applying an approval',async()=>{
  const {member,t7,program,openings}=await seedSplitFixtureForCase()
  await pg.query('update restaurant_orders set customer_id=$1 where id=$2',[member.id,t7.order.id])
  const draft={mode:'item',parts:t7.parts}
  const {previewDigest}=await (await preview(draft)).json()
  const {updatedAt,split}=await (await preview({...draft,action:'confirm',previewDigest})).json()
  const part=split.parts[0]
  const attemptKey=crypto.randomUUID()
  const leg={terminalId:'TERM01',businessDate:'2026-12-16'}
  const total='2.960'
  const shared={restaurantBillPartId:part.id,allocationDigest:split.allocationDigest,total,attemptKey,
    loyaltyPointsRedeemed:29,posOpeningEntryId:openings[0].id}
  const protection=await preview({...shared,action:'protect_payment',operation:'pos_settlement',
    allocatedTotal:part.total,expectedUpdatedAt:updatedAt,currency:'KWD',payments:[{...leg,method:'knet',amount:total}]})
  expect(protection.status).toBe(200)
  const evidence=await POST(new NextRequest('http://localhost/api/restaurant-orders/'+t7.order.id+'/split',{
    method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
    body:JSON.stringify({action:'record_terminal_evidence',attemptKey,expectedAttemptRevision:1,legIndex:0,...leg,
      actualAmount:total,reference:'0042',currency:'KWD',outcome:'approved',capturedAt:'2026-12-16T10:00:00Z'})
  }),{params:Promise.resolve({id:t7.order.id})})
  expect(evidence.status).toBe(200)
  const receipt=await evidence.json()
  const send=()=>checkout(new NextRequest('http://localhost/api/sales',{method:'POST',
    headers:{'Content-Type':'application/json','Idempotency-Key':attemptKey},body:JSON.stringify({...shared,
      intentDigest:receipt.intentDigest,expectedUpdatedAt:receipt.updatedAt,orderType:'dine_in',restaurantOrderId:t7.order.id,
      customerId:member.id,subtotal:part.subtotal,payments:[{method:'knet',amount:total,reference:'0042'}],
      cartItems:t7.parts[0].lines.map(({restaurantOrderItemId})=>{
        const line=t7.sources.find(s=>s.id===restaurantOrderItemId)!
        return {restaurantOrderItemId,itemId:line.itemId,name:line.itemName,quantity:1,unitPrice:line.unitPrice,total:line.unitPrice}
      })})}))
  await pg.query('update customers set loyalty_points=28 where id=$1',[member.id])
  expect((await send()).status).toBe(400)
  await pg.query('update customers set loyalty_points=1000 where id=$1',[member.id])
  await pg.query('update loyalty_programs set conversion_factor=0.0200 where id=$1',[program.id])
  expect((await send()).status).toBe(409)
  await pg.query('update loyalty_programs set conversion_factor=0.0100 where id=$1',[program.id])
  await pg.query("insert into loyalty_tiers(tenant_id,name,tier,earn_rate,redeem_rate) values($1,'Changed','bronze',1,2)",[f.a.tenantId])
  expect((await send()).status).toBe(409)
  expect((await pg.query('select id from sales where customer_id=$1',[member.id])).rows).toHaveLength(0)
},120000)

async function seedSplitFixtureForCase(){
  await pg.close()
  pg=await createMigratedPglite()
  f=await seedSplitFixture(pg)
  ;(authWithCompany as jest.Mock).mockResolvedValue({user:{id:f.cashier,tenantId:f.a.tenantId,tenantSlug:'kitchen-a',
    role:'owner',mode:'company',isOwner:true,businessType:'restaurant'}})
  return f
}