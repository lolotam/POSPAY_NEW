/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { AbortWrite } from '@/lib/idempotency'
import { lockBill, readBill, refuse } from '../restaurant-bill'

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

import { POST } from '@/app/api/restaurant-orders/route'

async function expectBillRefusal(operation: () => unknown, body: object) {
  try {
    await operation()
  } catch (error) {
    if (!(error instanceof AbortWrite)) throw error
    expect(error.response.status).toBe(409)
    expect(await error.response.json()).toEqual(body)
    return
  }
  throw new Error('Expected a 409 refusal')
}

it.each([
  ['readBill', readBill],
  ['lockBill', lockBill],
] as const)('%s returns CONFLICT for a stale version', async (_name, read) => {
  const session = (await authWithCompany())!
  const { tenantId, id } = f.a1.order
  const staleVersion = '2000-01-01T00:00:00.000Z'

  await expectBillRefusal(
    () => withTenant(session, db => read(db, tenantId, scopeOf(session), id, staleVersion)),
    { error: 'Order has changed', code: 'CONFLICT' },
  )
})

it('keeps the SHIFT_NOT_OPEN code on a closed-shift refusal', async () => {
  await expectBillRefusal(() => refuse('Shift closed', 409), {
    error: 'Shift closed',
    code: 'SHIFT_NOT_OPEN',
    reason: 'SHIFT_NOT_OPEN',
  })
})

async function create(price: string, header: object = {}, line: object = {}) {
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ orderType: 'takeaway', posOpeningEntryId: f.openings[0].id, ...header,
      items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: price, modifiers: [], ...line }] }),
  }))
  return { status: response.status, body: await response.json() }
}

it.each(['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'])('uses the minor unit of %s for each tax line', async currency => {
  const three = ['KWD', 'BHD', 'OMR'].includes(currency)
  const unit = three ? '0.010' : '0.100'
  const tenant = f.a.tenantId
  const template = crypto.randomUUID()
  await pg.query('update tenants set currency=$1 where id=$2', [currency, tenant])
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,$3)", [template, tenant, currency])
  await pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
    values ($1,$2,'VAT',5,false)`, [tenant, template])
  await pg.query('update items set selling_price=$1,tax_template_id=$2 where tenant_id=$3 and id=$4',
    [unit, template, tenant, f.a1.line.itemId])
  const { status, body } = await create(unit)
  expect(status).toBe(200)
  expect(body.taxAmount).toBe(three ? '0.001' : '0.010')
  expect(body.total).toBe(three ? '0.011' : '0.110')
  expect((await pg.query('select total from restaurant_orders where tenant_id=$1', [f.b.tenantId])).rows)
    .toEqual([{ total: '1.250' }])
})

it('includes VAT once and respects customer exemption, tip and fixed discounts', async () => {
  const tenant = f.a.tenantId
  const customer = crypto.randomUUID()
  const template = crypto.randomUUID()
  await pg.query("update tenants set currency='KWD' where id=$1", [tenant])
  await pg.query("insert into customers(id,tenant_id,name,tax_exempt) values ($1,$2,'Exempt',true)", [customer, tenant])
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,'Included')", [template, tenant])
  await pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
    values ($1,$2,'VAT',5,true)`, [tenant, template])
  await pg.query('update items set selling_price=1.050,tax_template_id=$1 where tenant_id=$2 and id=$3',
    [template, tenant, f.a1.line.itemId])
  const bill = await create('1.050', { tipAmount: '0.100' })
  expect(bill.body).toMatchObject({ taxAmount: '0.050', total: '1.150' })
  const exempt = await create('1.050', { customerId: customer, discountType: 'fixed',
    discountValue: '0.050', discountReason: 'Promotion', tipAmount: '0.100' })
  expect(exempt.body).toMatchObject({ taxAmount: '0.000', total: '1.100', discountAmount: '0.050' })
})

it('preserves an authorized modifier-inclusive override exactly once', async () => {
  const tenant = f.a.tenantId
  const group = crypto.randomUUID()
  const modifier = crypto.randomUUID()
  await pg.query("update tenants set currency='KWD' where id=$1", [tenant])
  await pg.query('update items set selling_price=1.250,tax_template_id=null where tenant_id=$1 and id=$2', [tenant, f.a1.line.itemId])
  await pg.query('update pos_profiles set allow_rate_change=true where tenant_id=$1', [tenant])
  await pg.query("insert into modifier_groups(id,tenant_id,name) values ($1,$2,'Extras')", [group, tenant])
  await pg.query("insert into modifiers(id,tenant_id,group_id,name,price) values ($1,$2,$3,'Cheese',0.250)", [modifier, tenant, group])
  await pg.query('insert into modifier_group_items(tenant_id,modifier_group_id,item_id) values ($1,$2,$3)', [tenant, group, f.a1.line.itemId])
  const result = await create('1.600', {}, { modifiers: [{ id: modifier, name: 'Cheese', price: '0.250' }] })
  expect(result.body).toMatchObject({ total: '1.600', items: [expect.objectContaining({ unitPrice: '1.600' })] })
})

it('refuses incomplete service shares and a one-fils mismatch', async () => {
  const tenant = f.a.tenantId
  await pg.query("update tenants set currency='KWD' where id=$1", [tenant])
  await pg.query(`update items set kind='service',duration_minutes=30,track_stock=false,track_batches=false,track_serial_numbers=false,
    selling_price=1.250,tax_template_id=null where tenant_id=$1 and id=$2`, [tenant, f.a1.line.itemId])
  const invalid = await create('1.250', {}, { performers: [{ userId: f.cashier, shareBps: 9999 }] })
  const mismatch = await create('1.250', { total: '1.251' }, { performers: [{ userId: f.cashier, shareBps: 10000 }] })
  expect([invalid.status, mismatch.status]).toEqual([400, 400])
})

it('prices a percentage discount on the eligible ordinary lines of a bill that carries a gift card', async () => {
  const tenant = f.a.tenantId
  await pg.query("update tenants set currency='KWD' where id=$1", [tenant])
  await pg.query(`update items set kind='product',duration_minutes=null,track_stock=true,
    selling_price=2.000,tax_template_id=null where tenant_id=$1 and id=$2`, [tenant, f.a1.line.itemId])
  const gift = crypto.randomUUID()
  await pg.query(
    `insert into items (id,tenant_id,name,sku,selling_price,cost_price,is_gift_card,track_stock)
     values ($1,$2,'Gift card',$3,10.999,0,true,false)`,
    [gift, tenant, `GC-${gift.slice(0, 8)}`],
  )
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      discountType: 'percentage',
      discountValue: '10',
      discountReason: 'Promotion',
      items: [
        { itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.000', modifiers: [] },
        { itemId: gift, quantity: 1, unitPrice: '10.999', modifiers: [] },
      ],
    }),
  }))
  const body = await response.json()
  expect(response.status).toBe(200)
  // 10% of the eligible 2.000 of the ordinary line: the face of the gift card
  // is never a base for the discount, so the bill keeps 0.200 and never the
  // 1.300 the whole-subtotal percentage took.
  expect(body).toMatchObject({ discountAmount: '0.200', total: '12.799' })
})

/**
 * The mixed money of the owner decision on a direct restaurant bill: the face
 * 10.999 carries its 5% VAT inside the price, the ordinary line 2.000 carries
 * 5% on top, and the fixed invoice discount of 1.000 reaches the ordinary
 * line alone. The bill prices to 12.049 with 0.050 of exclusive VAT, the same
 * money the checkout of the invoice settles.
 */
async function seedTaxedMixedBill() {
  const tenant = f.a.tenantId
  const inclusiveTemplate = crypto.randomUUID()
  const exclusiveTemplate = crypto.randomUUID()
  await pg.query("update tenants set currency='KWD' where id=$1", [tenant])
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,'VAT 5 inclusive')",
    [inclusiveTemplate, tenant])
  await pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
    values ($1,$2,'VAT',5,true)`, [tenant, inclusiveTemplate])
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,'VAT 5 exclusive')",
    [exclusiveTemplate, tenant])
  await pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
    values ($1,$2,'VAT',5,false)`, [tenant, exclusiveTemplate])
  await pg.query(`update items set kind='product',duration_minutes=null,track_stock=true,
    selling_price=2.000,tax_template_id=$1 where tenant_id=$2 and id=$3`,
  [exclusiveTemplate, tenant, f.a1.line.itemId])
  const gift = crypto.randomUUID()
  await pg.query(
    `insert into items (id,tenant_id,name,sku,selling_price,cost_price,is_gift_card,track_stock,tax_template_id)
     values ($1,$2,'Gift card',$3,10.999,0,true,false,$4)`,
    [gift, tenant, `GC-${gift.slice(0, 8)}`, inclusiveTemplate],
  )
  return gift
}

it('prices a fixed 1.000 discount of a taxed gift card and a taxed ordinary line to a 12.049 bill', async () => {
  const gift = await seedTaxedMixedBill()
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      discountType: 'fixed',
      discountValue: '1.000',
      discountReason: 'Promotion',
      items: [
        { itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.000', modifiers: [] },
        { itemId: gift, quantity: 1, unitPrice: '10.999', modifiers: [] },
      ],
    }),
  }))
  const body = await response.json()
  expect(response.status).toBe(200)
  // The discount lands on the ordinary line alone: 12.999 - 1.000 of net plus
  // its 0.050 of exclusive VAT, while the embedded 0.524 of the face stays
  // inside the face and the document tax reports both parts.
  expect(body).toMatchObject({ discountAmount: '1.000', taxAmount: '0.574', total: '12.049' })
})

it('refuses a fixed discount above the eligible ordinary net of a taxed mixed bill', async () => {
  const gift = await seedTaxedMixedBill()
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      discountType: 'fixed',
      discountValue: '2.500',
      discountReason: 'Promotion',
      items: [
        { itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.000', modifiers: [] },
        { itemId: gift, quantity: 1, unitPrice: '10.999', modifiers: [] },
      ],
    }),
  }))
  const body = await response.json()
  expect(response.status).toBe(400)
  expect(body).toMatchObject({ code: 'DISCOUNT_EXCEEDS_REGULAR_NET' })
})

/**
 * Sol R6 P2 / Neon R6 P3: two equal ordinary lines of 0.011 under a 0.001
 * invoice discount. The bill accepts the mill on line B alone — the exact
 * shares `invoiceDiscountShares` hands to the return engine — so the bill
 * and a later return agree down to the fil.
 */
it('prices two equal 0.011 lines under a 0.001 discount to a 0.021 bill', async () => {
  const tenant = f.a.tenantId
  await pg.query("update tenants set currency='KWD' where id=$1", [tenant])
  await pg.query(`update items set kind='product',duration_minutes=null,track_stock=true,
    selling_price=0.011,tax_template_id=null where tenant_id=$1 and id=$2`, [tenant, f.a1.line.itemId])
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      discountType: 'fixed',
      discountValue: '0.001',
      discountReason: 'Promotion',
      items: [
        { itemId: f.a1.line.itemId, quantity: 1, unitPrice: '0.011', modifiers: [] },
        { itemId: f.a1.line.itemId, quantity: 1, unitPrice: '0.011', modifiers: [] },
      ],
    }),
  }))
  const body = await response.json()
  expect(response.status).toBe(200)
  // The bill carries the whole mill of the discount on one line alone: the
  // total is 0.022 - 0.001 = 0.021, and the shares it accepted are the ones
  // `invoiceDiscountShares` computes — the same allocator the return engine
  // reads, so a later return of either line agrees down to the fil.
  expect(body).toMatchObject({ discountAmount: '0.001', taxAmount: '0.000', total: '0.021' })
})

