/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { GET as listOrders, POST as createOrder } from '../restaurant-orders/route'
import { GET as getOrder } from '../restaurant-orders/[id]/route'
import { POST as postSale } from '../sales/route'
import { GET as getSale } from '../sales/[id]/route'

// Connected-path pricing evidence for AC-008, AC-011 and AC-012 using the
// existing kitchen-settlement PGlite fixture (without copying a full matrix).

const CURRENCY = 'KWD'

interface SeededPricing {
  exclusiveTemplateId: string
  inclusiveTemplateId: string
  exemptCustomerId: string
}

let seeded!: SeededPricing

async function ensurePricingSeeds(): Promise<SeededPricing> {
  if (seeded) return seeded
  const taxAccountId = crypto.randomUUID()
  const exclusiveTemplateId = crypto.randomUUID()
  const inclusiveTemplateId = crypto.randomUUID()
  const exemptCustomerId = crypto.randomUUID()

  await pg.query(
    `insert into chart_of_accounts
       (id, tenant_id, name, account_number, root_type, account_type, currency, is_active, is_group)
     values ($1,$2,'Sales Tax Payable','2110','liability','tax',$3,true,false)`,
    [taxAccountId, f.a.tenantId, CURRENCY],
  )
  await pg.query(
    `insert into tax_templates (id, tenant_id, name, is_active)
     values ($1,$3,'VAT 5% Exclusive',true), ($2,$3,'VAT 5% Inclusive',true)`,
    [exclusiveTemplateId, inclusiveTemplateId, f.a.tenantId],
  )
  await pg.query(
    `insert into tax_template_items (tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price)
     values ($1,$2,'VAT','5.00',$4,false), ($1,$3,'VAT','5.00',$4,true)`,
    [f.a.tenantId, exclusiveTemplateId, inclusiveTemplateId, taxAccountId],
  )
  await pg.query(
    `insert into customers (id, tenant_id, name, tax_exempt)
     values ($1,$2,'Tax Exempt Guest',true)`,
    [exemptCustomerId, f.a.tenantId],
  )
  seeded = { exclusiveTemplateId, inclusiveTemplateId, exemptCustomerId }
  return seeded
}

async function enableServicePolicy() {
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1000,
       service_charge_revision=1, service_charge_updated_at=now()
     where id=$1`,
    [f.a.tenantId],
  )
}

async function createTable(label: string) {
  const id = crypto.randomUUID()
  await pg.query(
    'insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)',
    [id, f.a.tenantId, label],
  )
  return id
}

async function createDish(name: string, sellingPrice: string, taxTemplateId: string | null) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock, tax_template_id, is_active)
     values ($1,$2,$3,$4,$5,'0.000',false,$6,true)`,
    [id, f.a.tenantId, name, 'PRC-' + id, sellingPrice, taxTemplateId],
  )
  return id
}

async function attachModifier(itemId: string, name: string, price: string) {
  const groupId = crypto.randomUUID()
  const modifierId = crypto.randomUUID()
  await pg.query(
    `insert into modifier_groups (id, tenant_id, name, is_active)
     values ($1,$2,'Extras',true)`,
    [groupId, f.a.tenantId],
  )
  await pg.query(
    `insert into modifiers (id, tenant_id, group_id, name, price, is_active)
     values ($1,$2,$3,$4,$5,true)`,
    [modifierId, f.a.tenantId, groupId, name, price],
  )
  await pg.query(
    `insert into modifier_group_items (tenant_id, modifier_group_id, item_id)
     values ($1,$2,$3)`,
    [f.a.tenantId, groupId, itemId],
  )
  return modifierId
}

function saleRequest(body: object) {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
      'X-PosPay-Error-Contract': '1',
    },
    body: JSON.stringify(body),
  })
}

async function settleAndRead(input: {
  orderId: string
  orderUpdatedAt: string
  orderLineId: string
  itemId: string
  itemName: string
  unitPrice: string
  modifierIds?: string[]
  customerId?: string
  discount: string
  discountType?: 'fixed' | 'percentage'
  tax: string
  tipAmount: string
  serviceBase: string
  serviceAmount: string
  total: string
}) {
  const saleRes = await postSale(saleRequest({
    restaurantOrderId: input.orderId,
    orderType: 'dine_in',
    expectedUpdatedAt: input.orderUpdatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.openings[0].id,
    ...(input.customerId ? { customerId: input.customerId } : {}),
    cartItems: [{
      restaurantOrderItemId: input.orderLineId,
      itemId: input.itemId,
      name: input.itemName,
      quantity: 1,
      unitPrice: input.unitPrice,
      total: input.unitPrice,
      modifiers: (input.modifierIds ?? []).map(id => ({ id })),
      discount: '0.000',
      taxAmount: input.tax,
    }],
    subtotal: input.unitPrice,
    discount: input.discount,
    ...(input.discountType ? { discountType: input.discountType } : {}),
    tax: input.tax,
    tipAmount: input.tipAmount,
    total: input.total,
    serviceAmount: input.serviceAmount,
    serviceBase: input.serviceBase,
    serviceRateBps: 1000,
    servicePolicyRevision: '1',
    payments: [{ method: 'cash', amount: input.total }],
  }))
  expect(saleRes.status).toBe(200)
  const { id: saleId } = await saleRes.json() as { id: string }

  const { rows: [saleRow] } = await pg.query<{
    subtotal: string; discount_amount: string; tax_amount: string; tip_amount: string
    service_base: string; service_amount: string; service_rate_bps: number; service_policy_revision: number
    total: string; paid_amount: string
  }>(
    `select subtotal, discount_amount, tax_amount, tip_amount,
       service_base, service_amount, service_rate_bps, service_policy_revision,
       total, paid_amount
     from sales where tenant_id=$1 and id=$2`,
    [f.a.tenantId, saleId],
  )
  expect(saleRow).toEqual({
    subtotal: input.unitPrice,
    discount_amount: input.discount,
    tax_amount: input.tax,
    tip_amount: input.tipAmount,
    service_base: input.serviceBase,
    service_amount: input.serviceAmount,
    service_rate_bps: 1000,
    service_policy_revision: 1,
    total: input.total,
    paid_amount: input.total,
  })

  const { rows: saleItems } = await pg.query<{
    line_kind: string | null; item_id: string | null; total: string; service_eligible_base: string | null
  }>(
    `select line_kind, item_id, total, service_eligible_base
     from sale_items where tenant_id=$1 and sale_id=$2`,
    [f.a.tenantId, saleId],
  )
  expect(saleItems.filter(row => row.line_kind === 'goods')).toEqual([{
    line_kind: 'goods',
    item_id: input.itemId,
    total: input.unitPrice,
    service_eligible_base: input.serviceBase,
  }])
  expect(saleItems.filter(row => row.line_kind === 'service_charge')).toEqual([{
    line_kind: 'service_charge',
    item_id: null,
    total: input.serviceAmount,
    service_eligible_base: null,
  }])

  const detailRes = await getSale(
    new NextRequest('http://localhost/api/sales/' + saleId),
    { params: Promise.resolve({ id: saleId }) },
  )
  expect(detailRes.status).toBe(200)
  const detail = await detailRes.json()
  expect(detail).toMatchObject({
    id: saleId,
    subtotal: input.unitPrice,
    discountAmount: input.discount,
    taxAmount: input.tax,
    tipAmount: input.tipAmount,
    serviceBase: input.serviceBase,
    serviceAmount: input.serviceAmount,
    serviceRateBps: 1000,
    servicePolicyRevision: 1,
    total: input.total,
  })
}

beforeEach(async () => {
  await enableServicePolicy()
})

describe('restaurant service charge connected pricing (AC-008/AC-011/AC-012)', () => {
  it.each([
    ['fixed', '2.000'],
    ['percentage', '20'],
  ] as const)(
    'prices 9.000 food + 1.000 modifier, %s discount (%s), 10%% service, 5%% exclusive tax and 0.500 tip to 9.700 (AC-008/AC-011)',
    async (discountType, discountValue) => {
      const { exclusiveTemplateId } = await ensurePricingSeeds()
      const itemName = 'Grilled Dish ' + discountType
      const itemId = await createDish(itemName, '9.000', exclusiveTemplateId)
      const modifierId = await attachModifier(itemId, 'Extra Sauce', '1.000')
      const tableId = await createTable('Table P-' + discountType)

      const orderRes = await createOrder(request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: f.openings[0].id,
        discountType,
        discountValue,
        tipAmount: '0.500',
        items: [{
          itemId,
          itemName,
          quantity: 1,
          unitPrice: '10.000',
          notes: null,
          modifiers: [{ id: modifierId }],
        }],
      }))
      expect(orderRes.status).toBe(200)
      const order = await orderRes.json() as {
        id: string; updatedAt: string; items: Array<{ id: string }>
      }
      expect(order).toMatchObject({
        subtotal: '10.000',
        discountAmount: '2.000',
        taxAmount: '0.400',
        serviceBase: '8.000',
        serviceAmount: '0.800',
        serviceRateBps: 1000,
        servicePolicyRevision: 1,
        serviceCurrency: CURRENCY,
        tipAmount: '0.500',
        total: '9.700',
      })

      const orderGetRes = await getOrder(
        new NextRequest('http://localhost/api/restaurant-orders/' + order.id),
        { params: Promise.resolve({ id: order.id }) },
      )
      expect(orderGetRes.status).toBe(200)
      expect(await orderGetRes.json()).toMatchObject({
        id: order.id,
        subtotal: '10.000',
        discountAmount: '2.000',
        taxAmount: '0.400',
        serviceBase: '8.000',
        serviceAmount: '0.800',
        serviceRateBps: 1000,
        servicePolicyRevision: 1,
        tipAmount: '0.500',
        total: '9.700',
      })

      if (discountType === 'fixed') {
        // AC-009: read the open dine-in bill from running orders and order detail
        // under a second authorized session (f.waiter, branch-scoped manager on A1)
        // before settlement, reusing the fixed-discount 9.700 bill only.
        expect(f.waiter).not.toBe(f.cashier)
        const expectedComponents = {
          id: order.id,
          orderType: 'dine_in',
          tableId,
          subtotal: '10.000',
          discountAmount: '2.000',
          taxAmount: '0.400',
          serviceBase: '8.000',
          serviceAmount: '0.800',
          serviceRateBps: 1000,
          servicePolicyRevision: 1,
          serviceCurrency: CURRENCY,
          tipAmount: '0.500',
          total: '9.700',
          paid: false,
          saleId: null,
        }
        const creatorSession = {
          user: {
            id: f.cashier,
            tenantId: f.a.tenantId,
            tenantSlug: 'kitchen-a',
            role: 'owner',
            mode: 'company',
            isOwner: true,
            businessType: 'restaurant',
          },
        }
        const otherSession = {
          user: {
            id: f.waiter,
            tenantId: f.a.tenantId,
            tenantSlug: 'kitchen-a',
            role: 'manager',
            mode: 'scoped',
            isOwner: false,
            businessType: 'restaurant',
          },
        }
        const authMock = authWithCompany as jest.Mock
        authMock.mockResolvedValue(otherSession)
        try {
          const runningRes = await listOrders(
            new NextRequest('http://localhost/api/restaurant-orders?running=true&pageSize=100'),
          )
          expect(runningRes.status).toBe(200)
          const runningBody = await runningRes.json() as {
            data: Array<{ id: string; items: Array<{ id: string }> } & Record<string, unknown>>
            servicePolicy: unknown
          }
          expect(runningBody.servicePolicy).toEqual({
            enabled: true,
            percentage: '10.00',
            rateBps: 1000,
            revision: 1,
          })
          const runningOrder = runningBody.data.find(row => row.id === order.id)
          expect(runningOrder).toBeDefined()
          expect(runningOrder).toMatchObject(expectedComponents)
          expect(runningOrder?.items.map(item => item.id)).toEqual([order.items[0].id])

          const otherDetailRes = await getOrder(
            new NextRequest('http://localhost/api/restaurant-orders/' + order.id),
            { params: Promise.resolve({ id: order.id }) },
          )
          expect(otherDetailRes.status).toBe(200)
          const otherDetail = await otherDetailRes.json() as {
            id: string; items: Array<{ id: string }>
          } & Record<string, unknown>
          expect(otherDetail).toMatchObject(expectedComponents)
          expect(otherDetail.items.map(item => item.id)).toEqual([order.items[0].id])
        } finally {
          authMock.mockResolvedValue(creatorSession)
        }
      }

      await settleAndRead({
        orderId: order.id,
        orderUpdatedAt: order.updatedAt,
        orderLineId: order.items[0].id,
        itemId,
        itemName,
        unitPrice: '10.000',
        modifierIds: [modifierId],
        discount: '2.000',
        discountType,
        tax: '0.400',
        tipAmount: '0.500',
        serviceBase: '8.000',
        serviceAmount: '0.800',
        total: '9.700',
      })
    },
    120000,
  )

  it('enforces existing POS profile discount limits on a charged restaurant order (AC-011)', async () => {
    const { exclusiveTemplateId } = await ensurePricingSeeds()
    const itemId = await createDish('Limited Discount Dish', '9.000', exclusiveTemplateId)
    const modifierId = await attachModifier(itemId, 'Extra Topping', '1.000')
    const tableId = await createTable('Table P-limit')

    const { rows: [opening] } = await pg.query<{ pos_profile_id: string }>(
      'select pos_profile_id from pos_opening_entries where tenant_id=$1 and id=$2',
      [f.a.tenantId, f.openings[0].id],
    )
    const { rows: [previousProfile] } = await pg.query<{
      allow_discount_change: boolean; max_discount_percent: string
    }>(
      'select allow_discount_change, max_discount_percent from pos_profiles where tenant_id=$1 and id=$2',
      [f.a.tenantId, opening.pos_profile_id],
    )
    await pg.query(
      `update pos_profiles set allow_discount_change=true, max_discount_percent='10.00'
       where tenant_id=$1 and id=$2`,
      [f.a.tenantId, opening.pos_profile_id],
    )

    try {
      const refused = await createOrder(request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: f.openings[0].id,
        discountType: 'percentage',
        discountValue: '20',
        items: [{
          itemId,
          itemName: 'Limited Discount Dish',
          quantity: 1,
          unitPrice: '10.000',
          notes: null,
          modifiers: [{ id: modifierId }],
        }],
      }))
      expect(refused.status).toBe(403)
      const { rows } = await pg.query(
        'select id from restaurant_orders where tenant_id=$1 and table_id=$2',
        [f.a.tenantId, tableId],
      )
      expect(rows).toEqual([])
    } finally {
      await pg.query(
        `update pos_profiles set allow_discount_change=$1, max_discount_percent=$2
         where tenant_id=$3 and id=$4`,
        [previousProfile.allow_discount_change, previousProfile.max_discount_percent, f.a.tenantId, opening.pos_profile_id],
      )
    }
  }, 120000)

  it.each([
    { mode: 'exclusive', price: '10.000', tax: '0.500', total: '11.500' },
    { mode: 'inclusive', price: '10.500', tax: '0.500', total: '11.500' },
    { mode: 'exempt', price: '10.000', tax: '0.000', total: '11.000' },
  ] as const)(
    'excludes $mode tax from the 10%% service base across order and sale (AC-012)',
    async ({ mode, price, tax, total }) => {
      const seeds = await ensurePricingSeeds()
      const templateId = mode === 'inclusive' ? seeds.inclusiveTemplateId : seeds.exclusiveTemplateId
      const customerId = mode === 'exempt' ? seeds.exemptCustomerId : undefined
      const itemName = 'Tax Dish ' + mode
      const itemId = await createDish(itemName, price, templateId)
      const tableId = await createTable('Table T-' + mode)

      const orderRes = await createOrder(request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: f.openings[0].id,
        ...(customerId ? { customerId } : {}),
        items: [{
          itemId,
          itemName,
          quantity: 1,
          unitPrice: price,
          notes: null,
          modifiers: [],
        }],
      }))
      expect(orderRes.status).toBe(200)
      const order = await orderRes.json() as {
        id: string; updatedAt: string; items: Array<{ id: string }>
      }
      expect(order).toMatchObject({
        subtotal: price,
        discountAmount: '0.000',
        taxAmount: tax,
        serviceBase: '10.000',
        serviceAmount: '1.000',
        serviceRateBps: 1000,
        servicePolicyRevision: 1,
        serviceCurrency: CURRENCY,
        tipAmount: '0.000',
        total,
      })

      const orderGetRes = await getOrder(
        new NextRequest('http://localhost/api/restaurant-orders/' + order.id),
        { params: Promise.resolve({ id: order.id }) },
      )
      expect(orderGetRes.status).toBe(200)
      expect(await orderGetRes.json()).toMatchObject({
        id: order.id,
        subtotal: price,
        taxAmount: tax,
        serviceBase: '10.000',
        serviceAmount: '1.000',
        total,
      })

      await settleAndRead({
        orderId: order.id,
        orderUpdatedAt: order.updatedAt,
        orderLineId: order.items[0].id,
        itemId,
        itemName,
        unitPrice: price,
        customerId,
        discount: '0.000',
        tax,
        tipAmount: '0.000',
        serviceBase: '10.000',
        serviceAmount: '1.000',
        total,
      })
    },
    120000,
  )
})
