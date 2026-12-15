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
async function table(status='available',active=true) {
  const id = crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name,status,is_active,server_id) values ($1,$2,$3,$4,$5,$6)",
    [id,f.a.tenantId,id,status,active,f.waiter])
  return id
}
async function claim(tableId:string) {
  return create(post('',{orderType:'dine_in',tableId,items:[line()],posOpeningEntryId:f.openings[0].id}))
}
it.each(['available','reserved'])('claims %s with the first line and inherits the server',async status=>{
  const tableId=await table(status)
  expect((await create(post('',{orderType:'dine_in',tableId,items:[]}))).status).toBe(400)
  const bill=await (await claim(tableId)).json()
  expect(bill.serverId).toBe(f.waiter)
  expect((await claim(tableId)).status).toBe(409)
  expect((await pg.query('select current_order_id from restaurant_tables where id=$1',[tableId])).rows).toEqual([{current_order_id:bill.id}])
})
it('refuses inactive, occupied and foreign tables',async()=>{
  const foreign=crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name) values ($1,$2,'Other')",[foreign,f.b.tenantId])
  for(const id of [await table('available',false),await table('occupied'),foreign]) {
    expect([404,409]).toContain((await claim(id)).status)
  }
})
it.each(['pending','confirmed','cancelled','tomorrow','foreign'])('restores %s reservation on release',async status=>{
  const tableId=await table()
  const bill=await (await claim(tableId)).json()
  await pg.query(`insert into reservations(tenant_id,table_id,reservation_date,reservation_time,status)
    values ($1,$2,(now() at time zone (select timezone from tenants where id=$1))::date + $3::integer,'12:00',$4)`,
    [status==='foreign'?f.b.tenantId:f.a.tenantId,tableId,status==='tomorrow'?1:0,['tomorrow','foreign'].includes(status)?'confirmed':status])
  expect((await update(bill,{orderType:'takeaway',tableId:null})).status).toBe(200)
  expect((await pg.query('select current_order_id,status from restaurant_tables where id=$1',[tableId])).rows)
    .toEqual([{current_order_id:null,status:['pending','confirmed'].includes(status)?'reserved':'available'}])
})
// The route reads the day in the zone of the tenant. Pick a zone whose date
// differs from the UTC date at the current clock (the late-UTC window that
// failed CI): today and tomorrow must follow the tenant day, not UTC.
// PGlite's now() does not follow Jest's fake Date, so the zone is picked from
// the database clock itself: +14 after 12:00 UTC, -12 before it.
it.each(['today','tomorrow'])('reads %s in the tenant zone when it differs from UTC',async when=>{
  const [{hour}]=(await pg.query<{hour:number}>("select extract(hour from now() at time zone 'UTC')::int as hour")).rows
  const zone=hour>=12?'Pacific/Kiritimati':'Etc/GMT+12'
  const [{timezone:old}]=(await pg.query<{timezone:string}>('select timezone from tenants where id=$1',[f.a.tenantId])).rows
  await pg.query('update tenants set timezone=$2 where id=$1',[f.a.tenantId,zone])
  try {
    const [{differs}]=(await pg.query<{differs:boolean}>(
      'select (now() at time zone $1)::date <> (now() at time zone \'UTC\')::date as differs',[zone])).rows
    expect(differs).toBe(true)
    const tableId=await table()
    const bill=await (await claim(tableId)).json()
    await pg.query(`insert into reservations(tenant_id,table_id,reservation_date,reservation_time,status)
      values ($1,$2,(now() at time zone $3)::date + $4::integer,'12:00','confirmed')`,
      [f.a.tenantId,tableId,zone,when==='tomorrow'?1:0])
    expect((await update(bill,{orderType:'takeaway',tableId:null})).status).toBe(200)
    expect((await pg.query('select status from restaurant_tables where id=$1',[tableId])).rows)
      .toEqual([{status:when==='today'?'reserved':'available'}])
  } finally {
    await pg.query('update tenants set timezone=$2 where id=$1',[f.a.tenantId,old])
  }
})
it('allows layout only on a claimed table',async()=>{
  const {PUT,DELETE}=await import('../restaurant-tables/[id]/route')
  const id=await table()
  await claim(id)
  const ctx={params:Promise.resolve({id})}
  expect((await PUT(post('',{positionX:123}),ctx)).status).toBe(200)
  expect((await PUT(post('',{status:'available'}),ctx)).status).toBe(409)
  expect((await DELETE(post('',{}),ctx)).status).toBe(409)
})
