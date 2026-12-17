/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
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
let f: Awaited<ReturnType<typeof seedRestaurantFixture>>
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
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
import { POST as create } from '../restaurant-orders/route'

function post(path: string, data: unknown, key: string = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/restaurant-orders' + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(data),
  })
}

function line() {
  return { itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 1, unitPrice: '1.250', notes: 'Half' }
}


import { PUT as change } from '../restaurant-orders/[id]/route'
function update(bill: { id: string, updatedAt: string }, data: object) {
  return change(new NextRequest('http://localhost/api/restaurant-orders/'+bill.id,{
    method:'PUT',headers:{'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
    body:JSON.stringify({expectedUpdatedAt:bill.updatedAt,...data}),
  }),{params:Promise.resolve({id:bill.id})})
}
it('recomputes exemption on assignment and clearing and preserves fee exclusion',async()=>{
  const customerId=crypto.randomUUID(), tax=crypto.randomUUID()
  const tenant=f.a.tenantId
  await pg.query("insert into customers(id,tenant_id,name,tax_exempt) values ($1,$2,'Exempt',true)",[customerId,tenant])
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,'Added')",[tax,tenant])
  await pg.query("insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price) values ($1,$2,'VAT',10,false)",[tenant,tax])
  await pg.query('update items set tax_template_id=$1 where id=$2',[tax,f.a1.line.itemId])
  const bill=await (await create(post('',{items:[line()],orderType:'delivery',posOpeningEntryId:f.openings[0].id}))).json()
  expect(bill.total).toBe('1.375')
  const data={customerId,tipAmount:'0.100',deliveryAddress:'A',deliveryPhone:'123',deliveryNotes:'Gate',deliveryFee:'2.000'}
  const changed=await (await update(bill,data)).json()
  expect(changed).toMatchObject({...data,total:'1.350',taxAmount:'0.000'})
  expect((await update(bill,data)).status).toBe(409)
  const cleared=await (await update(changed,{customerId:null,deliveryNotes:null,deliveryAddress:null,deliveryPhone:null})).json()
  expect(cleared).toMatchObject({customerId:null,deliveryNotes:null,deliveryAddress:null,deliveryPhone:null,total:'1.475'})
  expect((await update(cleared,{discountType:'fixed',discountValue:'0.050'})).status).toBe(400)
  expect((await pg.query('select total from restaurant_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([{total:'1.250'}])
})
