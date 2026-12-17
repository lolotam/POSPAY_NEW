/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import {requireQuota} from '@/lib/db/storage-quota'
import { NextRequest,NextResponse } from 'next/server'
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

import { POST as checkout } from '../sales/route'

import { POST as collect } from '../sales/[id]/payments/route'
import { GET as detail } from '../sales/[id]/route'
import { PUT as voidInvoice } from '../sales/[id]/route'

function request(payload:object,method='POST',key=crypto.randomUUID()){
  return new NextRequest('http://localhost/api/sales',{method,headers:{
    'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload)})
}

it('issues one receivable, collects partially, and finishes the other part exactly once',async()=>{
  const {t7,a1,unlimited,openings}=f
  await pg.query('update restaurant_orders set customer_id=$1 where id=$2',[unlimited.id,t7.order.id])
  const data={mode:'item',parts:t7.parts}
  const {previewDigest}=await (await preview(data)).json()
  const saved=await (await preview({...data,action:'confirm',previewDigest})).json()
  function body(index:number,expectedUpdatedAt:string){
    const part=saved.split.parts[index]
    return {restaurantOrderId:t7.order.id,restaurantBillPartId:part.id,allocationDigest:saved.split.allocationDigest,
      orderType:'dine_in',expectedUpdatedAt,customerId:unlimited.id,posOpeningEntryId:openings[0].id,warehouseId:a1.warehouseId,
      subtotal:part.subtotal,total:part.total,paymentMethod:index?'cash':'credit',amountPaid:index?part.total:'0',
      cartItems:t7.parts[index].lines.map(({restaurantOrderItemId,quantity})=>{
        const source=t7.sources.find(s=>s.id===restaurantOrderItemId)!
        return {restaurantOrderItemId,itemId:source.itemId,name:source.itemName,quantity,unitPrice:source.unitPrice,
          total:part.lines.find((l:{restaurantOrderItemId:string})=>l.restaurantOrderItemId===source.id).grossAmount}
      })}
  }
  const first=body(0,saved.updatedAt)
  const key=crypto.randomUUID()
  jest.mocked(requireQuota).mockResolvedValueOnce(NextResponse.json({error:'Unavailable'},{status:503}))
  expect((await checkout(request(first,'POST',key))).status).toBe(503)
  expect((await pg.query('select id from sales where restaurant_order_id=$1',[t7.order.id])).rows).toEqual([])
  const issue=await checkout(request(first,'POST',key))
  expect(issue.status).toBe(200)
  const sale=await issue.json()
  expect((await checkout(request(first,'POST',key))).status).toBe(200)
  expect((await checkout(request({...first,total:'0.001'},'POST',key))).status).toBe(422)
  expect((await checkout(request(first))).status).toBe(409)
  expect((await pg.query('select * from payments where sale_id=$1',[sale.id])).rows).toHaveLength(0)
  const params=Promise.resolve({id:sale.id})
  expect((await voidInvoice(request({voidReason:'probe'},'PUT'),{params})).status).toBe(409)
  expect((await collect(request({method:'cash',amount:'1.000',expectedOutstanding:'3.250'}),{params})).status).toBe(200)
  const read=await detail(new NextRequest('http://localhost/api/sales/'+sale.id),{params})
  expect(await read.json()).toMatchObject({restaurantPartNo:1,balanceDue:'2.250'})
  const table=async()=> (await pg.query('select status from restaurant_tables where id=$1',[t7.order.tableId])).rows[0]
  expect(await table()).toMatchObject({status:'occupied'})
  expect((await preview({action:'undo',expectedUpdatedAt:sale.restaurantOrderUpdatedAt})).status).toBe(409)
  const second=await checkout(request(body(1,sale.restaurantOrderUpdatedAt)))
  expect(second.status).toBe(200)
  expect(await table()).toMatchObject({status:'available'})
  expect(await (await checkout(request(first,'POST',key))).json()).toEqual(sale)
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce(null)
  expect([401,403]).toContain((await checkout(request(first,'POST',key))).status)
  expect((await pg.query('select id from sales where restaurant_order_id=$1',[t7.order.id])).rows).toHaveLength(2)
  expect((await pg.query('select id from kitchen_orders where restaurant_order_id=$1',[t7.order.id])).rows).toHaveLength(1)
  expect((await pg.query('select sum(quantity) q from sale_items where restaurant_order_id=$1',[t7.order.id])).rows).toEqual([{q:'5.000'}])
},120000)