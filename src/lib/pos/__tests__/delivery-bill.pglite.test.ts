/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { restaurantOrders } from '@/lib/db/schema'
import { priceBill } from '../restaurant-bill'
import {
  addDeliveryChargeToTotal,
  calculateGovernedDelivery,
} from '../delivery/calc'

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
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null), invalidateStorageCache: jest.fn() }))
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
  const user = {
    id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
  }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

import { POST } from '@/app/api/restaurant-orders/route'

const SALMIYA = { baseFee: '0.750', minimumOrder: '3.000', freeDeliveryFrom: '10.000' } as const

async function configureItem(price: string, taxTemplateId: string | null = null) {
  await pg.query(
    'update items set selling_price=$1, tax_template_id=$2, track_stock=false where tenant_id=$3 and id=$4',
    [price, taxTemplateId, f.a.tenantId, f.a1.line.itemId],
  )
}

async function createOrder(body: object) {
  const response = await POST(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      orderType: 'delivery',
      posOpeningEntryId: f.openings[0].id,
      deliveryAddress: 'Block 2, Street 4',
      deliveryPhone: '00123456',
      ...body,
    }),
  }))
  return { status: response.status, body: await response.json() }
}

async function priceOrder(id: string) {
  const session = (await authWithCompany())!
  return withTenant(session, async (db) => {
    const [order] = await db.select().from(restaurantOrders).where(and(
      eq(restaurantOrders.tenantId, f.a.tenantId),
      eq(restaurantOrders.id, id),
    ))
    if (!order) throw new Error('Order not found')
    const priced = await priceBill(db, order)
    return { order, priced }
  })
}

async function createTaxTemplate(rate: string, includedInPrice = false): Promise<string> {
  const templateId = crypto.randomUUID()
  await pg.query('insert into tax_templates(id,tenant_id,name) values ($1,$2,$3)', [
    templateId, f.a.tenantId, 'VAT ' + rate,
  ])
  await pg.query(
    `insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
     values ($1,$2,'VAT',$3,$4)`,
    [f.a.tenantId, templateId, rate, includedInPrice],
  )
  return templateId
}

describe('US4 persisted delivery bill scenarios', () => {
  it('counts a priced modifier once and reprices when an unsent item is removed', async () => {
    const groupId = crypto.randomUUID()
    const modifierId = crypto.randomUUID()
    const saladResult = await pg.query<{ id: string }>(
      `insert into items(tenant_id,name,sku,selling_price,cost_price,track_stock)
       values ($1,'Salad',$2,1.000,0.100,false) returning id`,
      [f.a.tenantId, 'SALAD-' + groupId.slice(0, 8)],
    )
    const saladId = saladResult.rows[0].id
    await configureItem('7.500')
    await pg.query("insert into modifier_groups(id,tenant_id,name) values ($1,$2,'Extras')", [groupId, f.a.tenantId])
    await pg.query('insert into modifiers(id,tenant_id,group_id,name,price) values ($1,$2,$3,$4,1.500)', [
      modifierId, f.a.tenantId, groupId, 'Cheese',
    ])
    await pg.query('insert into modifier_group_items(tenant_id,modifier_group_id,item_id) values ($1,$2,$3)', [
      f.a.tenantId, groupId, f.a1.line.itemId,
    ])

    const created = await createOrder({
      items: [
        { itemId: f.a1.line.itemId, quantity: 1, unitPrice: '9.000', modifiers: [{ id: modifierId }] },
        { itemId: saladId, quantity: 1, unitPrice: '1.000', modifiers: [] },
      ],
    })
    expect(created.status).toBe(200)
    const id = created.body.id as string

    const persisted = await pg.query<{ unit_price: string; modifiers: { id: string; price: string }[] }>(
      'select unit_price, modifiers from restaurant_order_items where tenant_id=$1 and order_id=$2 and item_id=$3',
      [f.a.tenantId, id, f.a1.line.itemId],
    )
    expect(persisted.rows[0]).toMatchObject({
      unit_price: '9.000',
      modifiers: [{ id: modifierId, price: '1.500' }],
    })

    const before = await priceOrder(id)
    expect(before.priced.eligibleAmount).toBe('10.000')
    expect(before.priced.header).toMatchObject({ subtotal: '10.000', discountAmount: '0.000', total: '10.000' })
    const free = calculateGovernedDelivery({
      currency: before.priced.currency,
      eligibleAmount: before.priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(free).toMatchObject({
      freeDeliveryQualified: true,
      deliveryFee: '0.000',
      amountDue: '10.000',
      feeState: 'confirmed_zero',
    })

    await pg.query('delete from restaurant_order_items where tenant_id=$1 and order_id=$2 and item_id=$3', [
      f.a.tenantId, id, saladId,
    ])
    const after = await priceOrder(id)
    expect(after.priced.eligibleAmount).toBe('9.000')
    expect(after.priced.header).toMatchObject({ subtotal: '9.000', discountAmount: '0.000', total: '9.000' })
    const charged = calculateGovernedDelivery({
      currency: after.priced.currency,
      eligibleAmount: after.priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(charged).toMatchObject({
      freeDeliveryQualified: false,
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '9.750',
      feeState: 'confirmed_positive',
    })
  })

  it('derives eligible merchandise after an authorized discount', async () => {
    await configureItem('10.500')
    const created = await createOrder({
      discountType: 'fixed',
      discountValue: '1.000',
      discountReason: 'Promotion',
      items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: '10.500', modifiers: [] }],
    })
    expect(created.status).toBe(200)
    const { priced } = await priceOrder(created.body.id as string)
    expect(priced.header).toMatchObject({
      subtotal: '10.500', discountAmount: '1.000', total: '9.500',
    })
    expect(priced.eligibleAmount).toBe('9.500')
    const result = calculateGovernedDelivery({
      currency: priced.currency,
      eligibleAmount: priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(result).toMatchObject({
      eligibleAmount: '9.500',
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '10.250',
    })
  })

  it('keeps added tax and tip outside eligible merchandise and the delivery fee', async () => {
    const templateId = await createTaxTemplate('5', false)
    await configureItem('9.500', templateId)
    const created = await createOrder({
      tipAmount: '0.500',
      items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: '9.500', modifiers: [] }],
    })
    expect(created.status).toBe(200)
    const { priced } = await priceOrder(created.body.id as string)
    expect(priced.header).toMatchObject({
      subtotal: '9.500', taxAmount: '0.475', total: '10.475',
    })
    expect(priced.eligibleAmount).toBe('9.500')
    const result = calculateGovernedDelivery({
      currency: priced.currency,
      eligibleAmount: priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(result).toMatchObject({
      freeDeliveryQualified: false,
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '10.250',
    })
    expect(addDeliveryChargeToTotal(priced.header.total, '0.750', priced.currency)).toBe('11.225')
  })

  it('does not let a tip satisfy the minimum order', async () => {
    await configureItem('2.500')
    const created = await createOrder({
      tipAmount: '1.000',
      items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.500', modifiers: [] }],
    })
    expect(created.status).toBe(200)
    const { priced } = await priceOrder(created.body.id as string)
    expect(priced.header).toMatchObject({ subtotal: '2.500', total: '3.500' })
    expect(priced.eligibleAmount).toBe('2.500')
    const result = calculateGovernedDelivery({
      currency: priced.currency,
      eligibleAmount: priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(result).toMatchObject({
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      minimumMet: false,
      minimumRefusalCode: 'DELIVERY_MINIMUM_NOT_MET',
      ordinaryFee: '0.750',
    })
  })

  it('keeps free delivery unchanged when loyalty value is redeemed', async () => {
    await configureItem('10.000')
    const customer = await pg.query<{ id: string }>(
      `insert into customers(tenant_id,name,loyalty_points,loyalty_tier)
       values ($1,'Loyalty Guest',200,'bronze') returning id`,
      [f.a.tenantId],
    )
    const customerId = customer.rows[0].id
    await pg.query(
      `insert into loyalty_transactions(tenant_id,customer_id,type,points,balance_after,notes)
       values ($1,$2,'redeem',-200,0,'Redeemed 2.000 KWD of permitted loyalty value')`,
      [f.a.tenantId, customerId],
    )
    const created = await createOrder({
      customerId,
      items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: '10.000', modifiers: [] }],
    })
    expect(created.status).toBe(200)
    const { priced } = await priceOrder(created.body.id as string)
    expect(priced.header).toMatchObject({ subtotal: '10.000', total: '10.000' })
    expect(priced.eligibleAmount).toBe('10.000')
    const result = calculateGovernedDelivery({
      currency: priced.currency,
      eligibleAmount: priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(result).toMatchObject({
      eligibleAmount: '10.000',
      freeDeliveryQualified: true,
      ordinaryFee: '0.000',
      deliveryFee: '0.000',
      amountDue: '10.000',
      feeState: 'confirmed_zero',
    })
  })

  it('prices persisted multi-quantity lines exactly', async () => {
    await configureItem('1.250')
    const created = await createOrder({
      items: [{ itemId: f.a1.line.itemId, quantity: 3, unitPrice: '1.250', modifiers: [] }],
    })
    expect(created.status).toBe(200)
    const { priced } = await priceOrder(created.body.id as string)
    expect(priced.header).toMatchObject({ subtotal: '3.750', total: '3.750' })
    expect(priced.eligibleAmount).toBe('3.750')
    const result = calculateGovernedDelivery({
      currency: priced.currency,
      eligibleAmount: priced.eligibleAmount,
      ...SALMIYA,
    })
    expect(result).toMatchObject({
      minimumMet: true,
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '4.500',
    })
  })
})
