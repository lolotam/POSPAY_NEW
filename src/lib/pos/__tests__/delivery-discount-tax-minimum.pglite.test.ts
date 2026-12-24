/** @jest-environment node */
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { POST } from '@/app/api/restaurant-orders/route'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { restaurantOrders } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { priceBill } from '../restaurant-bill'
import { calculateGovernedDelivery, addDeliveryChargeToTotal } from '../delivery/calc'

it('evaluates delivery minimum and free-delivery threshold on post-discount pre-tax eligible amount', async () => {
  const taxTemplateId = crypto.randomUUID()
  await pg.query(
    'insert into tax_templates(id,tenant_id,name) values($1,$2,$3)',
    [taxTemplateId, f.a.tenantId, 'Exclusive 5%'],
  )
  await pg.query(
    'insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price) values($1,$2,$3,$4,$5)',
    [f.a.tenantId, taxTemplateId, 'VAT 5%', '5', false],
  )
  await pg.query(
    'update items set selling_price=$1, tax_template_id=$2, track_stock=false where tenant_id=$3 and id=$4',
    ['10.500', taxTemplateId, f.a.tenantId, f.a1.line.itemId],
  )

  const res = await POST(request('restaurant-orders', 'POST', {
    orderType: 'delivery',
    posOpeningEntryId: f.openings[0].id,
    deliveryAddress: 'Block 2',
    deliveryPhone: '00123456',
    discountType: 'fixed',
    discountValue: '1.000',
    discountReason: 'Promotion',
    items: [{ itemId: f.a1.line.itemId, quantity: 1, unitPrice: '10.500', modifiers: [] }],
  }))
  expect(res.status).toBe(200)
  const { id } = await res.json() as { id: string }

  const session = await authWithCompany()
  expect(session).not.toBeNull()
  const priced = await withTenant(session!, async (db) => {
    const [order] = await db
      .select()
      .from(restaurantOrders)
      .where(and(eq(restaurantOrders.tenantId, f.a.tenantId), eq(restaurantOrders.id, id)))
    expect(order).toBeDefined()
    return priceBill(db, order)
  })

  expect(priced.currency).toBe('KWD')
  expect(priced.eligibleAmount).toBe('9.500')
  expect(priced.header).toMatchObject({
    taxAmount: '0.475',
    total: '9.975',
  })

  const below = calculateGovernedDelivery({
    currency: priced.currency,
    eligibleAmount: priced.eligibleAmount,
    baseFee: '0.750',
    minimumOrder: '9.501',
    freeDeliveryFrom: '10.000',
  })
  expect(below).toMatchObject({
    minimumMet: false,
    shortfall: '0.001',
  })

  const met = calculateGovernedDelivery({
    currency: priced.currency,
    eligibleAmount: priced.eligibleAmount,
    baseFee: '0.750',
    minimumOrder: '9.500',
    freeDeliveryFrom: '10.000',
  })
  expect(met).toMatchObject({
    minimumMet: true,
    shortfall: null,
    deliveryFee: '0.750',
    freeDeliveryQualified: false,
  })
  if (met.deliveryFee === null) {
    throw new Error('Expected non-null deliveryFee when minimum is met')
  }
  const amountDue = addDeliveryChargeToTotal(priced.header.total, met.deliveryFee, priced.currency)
  expect(amountDue).toBe('10.725')
})
