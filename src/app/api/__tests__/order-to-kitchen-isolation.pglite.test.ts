/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { POST } from '../restaurant-orders/route'
import { GET } from '../pos-opening-entries/[id]/route'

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
const customer = crypto.randomUUID()
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
  await pg.query("insert into customers(id,tenant_id,name) values ($1,$2,'Foreign')", [customer, f.b.tenantId])
}, 120000)

beforeEach(() => {
  const user = { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

async function create(header: object, line: object) {
  const before = (await pg.query('select id from restaurant_orders order by id')).rows
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ orderType: 'takeaway', posOpeningEntryId: f.openings[0].id, ...header,
      items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: '1.250', modifiers: [], ...line }] }),
  }))
  expect([400, 403, 404]).toContain(response.status)
  expect(JSON.stringify(await response.json())).not.toContain('Foreign')
  expect((await pg.query('select id from restaurant_orders order by id')).rows).toEqual(before)
}

it('rejects a foreign menu item', () => create({}, { itemId: f.b1.line.itemId }))
it('rejects a foreign customer', () => create({ customerId: customer }, {}))
it('rejects a foreign opening', () => create({ posOpeningEntryId: f.openings[3].id }, {}))
it('rejects foreign staff', () => create({ serverId: f.foreign }, {}))

it.each(['template', 'component', 'account'])('rejects foreign tax %s ancestry', async part => {
  const template = crypto.randomUUID()
  const account = crypto.randomUUID()
  const a = f.a.tenantId
  const b = f.b.tenantId
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,'VAT')", [template, part === 'template' ? b : a])
  await pg.query(`insert into chart_of_accounts(id,tenant_id,name,account_number,root_type,account_type)
    values ($1,$2,'VAT',$3,'liability','tax')`, [account, part === 'account' ? b : a, part])
  await pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,account_id)
    values ($1,$2,'VAT',5,$3)`, [part === 'component' ? b : a, template, account])
  await pg.query('update items set tax_template_id=$1 where id=$2 and tenant_id=$3', [template, f.a1.line.itemId, a])
  try {
    await create({}, {})
  } finally {
    await pg.query('update items set tax_template_id=null where id=$1 and tenant_id=$2', [f.a1.line.itemId, a])
  }
})

it.each(['group', 'association'])('rejects foreign modifier %s', async part => {
  const group = crypto.randomUUID()
  const modifier = crypto.randomUUID()
  const a = f.a.tenantId
  const b = f.b.tenantId
  await pg.query("insert into modifier_groups(id,tenant_id,name) values ($1,$2,'Options')", [group, part === 'group' ? b : a])
  await pg.query("insert into modifiers(id,tenant_id,group_id,name) values ($1,$2,$3,'Extra')", [modifier, a, group])
  await pg.query('insert into modifier_group_items(tenant_id,modifier_group_id,item_id) values ($1,$2,$3)',
    [part === 'association' ? b : a, group, f.a1.line.itemId])
  await create({}, { modifiers: [{ id: modifier, name: 'Extra', price: '0.000' }] })
})

async function opening(id: string) {
  const res = await GET(new NextRequest('http://localhost/api/pos-opening-entries/' + id), { params: Promise.resolve({ id }) })
  return { status: res.status, body: await res.json() }
}

it('conceals foreign openings identically to missing openings', async () => {
  const missing = await opening(crypto.randomUUID())
  expect(missing.status).toBe(404)
  expect(await opening(f.openings[3].id)).toEqual(missing)
})

it('keeps foreign registers, warehouses, balances, sales and reconciliation out of detail', async () => {
  const [local, , , foreign] = f.openings
  const closing = crypto.randomUUID()
  await pg.query(`insert into pos_closing_entries(id,tenant_id,entry_number,opening_entry_id,pos_profile_id,user_id,branch_id,opening_time)
    values ($1,$2,'C-1',$3,$4,$5,$6,now())`, [closing, local.tenantId, local.id, local.posProfileId, local.userId, local.branchId])
  await pg.query(`insert into pos_closing_reconciliation(tenant_id,closing_entry_id,payment_method)
    values ($1,$2,'Foreign')`, [foreign.tenantId, closing])
  await pg.query(`insert into pos_opening_balances(tenant_id,opening_entry_id,payment_method)
    values ($1,$2,'Foreign')`, [foreign.tenantId, local.id])
  await pg.query(`insert into sales(tenant_id,branch_id,invoice_no,pos_opening_entry_id)
    values ($1,$2,'Foreign',$3)`, [foreign.tenantId, foreign.branchId, foreign.id])
  const result = await opening(local.id)
  expect(result.status).toBe(200)
  const json = JSON.stringify(result.body)
  for (const value of ['Foreign', foreign.posProfileId, foreign.warehouseId, foreign.tenantId]) {
    expect(json).not.toContain(value)
  }
})
