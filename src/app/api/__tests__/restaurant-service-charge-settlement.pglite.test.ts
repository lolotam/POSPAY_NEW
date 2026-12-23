/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as postSale } from '../sales/route'
import { GET as getSale } from '../sales/[id]/route'

beforeEach(async () => {
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',
    [f.a.tenantId, f.a1.line.itemId])
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1250,
      service_charge_revision=1, service_charge_updated_at=now() where id=$1`, [f.a.tenantId],
  )
})

function saleRequest(body: object, key = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      'X-PosPay-Error-Contract': '1',
    },
    body: JSON.stringify(body),
  })
}

async function createDineInBill() {
  const tableId = crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)",
    [tableId, f.a.tenantId, tableId])
  const response = await createOrder(request('restaurant-orders', 'POST', {
    tableId, orderType: 'dine_in', posOpeningEntryId: f.openings[0].id,
    items: [{ itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 1, unitPrice: '1.250' }],
  }))
  expect(response.status).toBe(200)
  const bill = await response.json()
  const item = bill.items[0]
  const body = {
    restaurantOrderId: bill.id,
    orderType: 'dine_in',
    expectedUpdatedAt: bill.updatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.openings[0].id,
    cartItems: [{
      restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
      quantity: 1, unitPrice: '1.250', total: '1.250', modifiers: [],
      discount: '0.000', taxAmount: '0.000',
    }],
    subtotal: '1.250', discount: '0.000', tax: '0.000', tipAmount: '0.000',
    total: '1.406',
    serviceAmount: '0.156', serviceBase: '1.250', serviceRateBps: 1250,
    servicePolicyRevision: '1',
    payments: [{ method: 'cash', amount: '1.500' }],
  }
  return { bill, item, body }
}

async function salesOf(orderId: string) {
  const { rows } = await pg.query<{ id: string }>(
    'select id from sales where tenant_id=$1 and restaurant_order_id=$2', [f.a.tenantId, orderId],
  )
  return rows.map(row => row.id)
}

describe('service charge settlement', () => {
  it('persists the accepted service header, goods lines and one service line', async () => {
    const { bill, body } = await createDineInBill()
    const response = await postSale(saleRequest(body))
    expect(response.status).toBe(200)
    const { id } = await response.json()
    const { rows: [sale] } = await pg.query<{
      total: string; change_amount: string; service_policy_revision: number;
      service_rate_bps: number; service_base: string; service_amount: string;
    }>(`select total, change_amount, service_policy_revision, service_rate_bps,
         service_base, service_amount from sales where id=$1`, [id])
    expect(sale).toEqual({
      total: '1.406', change_amount: '0.094', service_policy_revision: 1,
      service_rate_bps: 1250, service_base: '1.250', service_amount: '0.156',
    })
    const lines = await pg.query<{ line_kind: string | null; item_id: string | null; item_name: string; total: string; service_eligible_base: string | null }>(
      `select line_kind, item_id, item_name, total, service_eligible_base
       from sale_items where sale_id=$1 order by line_kind nulls last`, [id],
    )
    expect(lines.rows).toHaveLength(2)
    expect(lines.rows.find(row => row.line_kind === 'service_charge')).toMatchObject({
      line_kind: 'service_charge', item_id: null, item_name: 'Service charge',
      total: '0.156', service_eligible_base: null,
    })
    expect(lines.rows.find(row => row.line_kind === 'goods')).toMatchObject({
      line_kind: 'goods', item_id: f.a1.line.itemId, total: '1.250', service_eligible_base: '1.250',
    })
    const detail = await getSale(new NextRequest('http://localhost/api/sales/' + id),
      { params: Promise.resolve({ id }) })
    expect(detail.status).toBe(200)
    expect(await detail.json()).toMatchObject({ total: '1.406', serviceAmount: '0.156' })
    expect((await salesOf(bill.id))).toEqual([id])
  })

  it('replays an idempotent retry without writing a second service line', async () => {
    const { body } = await createDineInBill()
    const key = crypto.randomUUID()
    const first = await postSale(saleRequest(body, key))
    expect(first.status).toBe(200)
    const { id } = await first.json()
    const retry = await postSale(saleRequest(body, key))
    expect(retry.status).toBe(200)
    expect((await retry.json()).id).toBe(id)
    const count = await pg.query<{ count: string }>(
      "select count(*)::text as count from sale_items where sale_id=$1 and line_kind='service_charge'", [id],
    )
    expect(count.rows[0].count).toBe('1')
  })

  it('refuses a forged or mismatched service amount before writing anything', async () => {
    const { bill, body } = await createDineInBill()
    const forged = await postSale(saleRequest({ ...body, serviceAmount: '0.200' }))
    expect(forged.status).toBe(409)
    expect(await forged.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    const baseForged = await postSale(saleRequest({ ...body, serviceBase: '9.999' }))
    expect(baseForged.status).toBe(409)
    expect(await baseForged.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    const rateForged = await postSale(saleRequest({ ...body, serviceRateBps: 1000 }))
    expect(rateForged.status).toBe(409)
    const revisionForged = await postSale(saleRequest({ ...body, servicePolicyRevision: '2' }))
    expect(revisionForged.status).toBe(409)
    const removedForged = await postSale(saleRequest({ ...body, serviceRemovalId: crypto.randomUUID() }))
    expect(removedForged.status).toBe(409)
    const withoutServiceTotal = await postSale(saleRequest({
      ...body, total: '1.250', payments: [{ method: 'cash', amount: '1.250' }],
      serviceAmount: undefined, serviceBase: undefined, serviceRateBps: undefined, servicePolicyRevision: undefined,
    }))
    expect(withoutServiceTotal.status).toBe(409)
    expect(await withoutServiceTotal.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    expect(await salesOf(bill.id)).toEqual([])
    const stillOpen = await pg.query<{ sale_id: string | null }>(
      'select sale_id from restaurant_orders where id=$1', [bill.id],
    )
    expect(stillOpen.rows).toEqual([{ sale_id: null }])

    // AC-016: accepted 11.000 bill (10.000 food + 1.000 service at 10%).
    await enableTenPercentPolicy()
    const ac016 = await createTenKwdOrder({ orderType: 'dine_in' })
    const financialCounts = async () => {
      const { rows: [counts] } = await pg.query<{
        sales: number; sale_items: number; payments: number; stock_movements: number; gl_entries: number;
      }>(
        `select
           (select count(*)::int from sales where tenant_id=$1) as sales,
           (select count(*)::int from sale_items where tenant_id=$1) as sale_items,
           (select count(*)::int from payments where tenant_id=$1) as payments,
           (select count(*)::int from stock_movements where tenant_id=$1) as stock_movements,
           (select count(*)::int from gl_entries where tenant_id=$1) as gl_entries`,
        [f.a.tenantId],
      )
      return counts
    }
    const countsBefore = await financialCounts()
    for (const payload of [
      { ...ac016.body, serviceAmount: '0.999' },
      { ...ac016.body, total: '10.999', payments: [{ method: 'cash', amount: '10.999' }] },
      { ...ac016.body, total: '10.000', payments: [{ method: 'cash', amount: '10.000' }] },
    ]) {
      const response = await postSale(saleRequest(payload))
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    }
    expect(await salesOf(ac016.bill.id)).toEqual([])
    expect(await financialCounts()).toEqual(countsBefore)
    const ac016Order = await pg.query<{ sale_id: string | null; service_amount: string; total: string }>(
      'select sale_id, service_amount, total from restaurant_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, ac016.bill.id],
    )
    expect(ac016Order.rows).toEqual([{ sale_id: null, service_amount: '1.000', total: '11.000' }])
  })

  it('refuses a positive service amount on an unrelated takeaway order', async () => {
    const { bill } = await import('@/lib/db/test-support/kitchen-settlement')
    const body = await bill()
    const response = await postSale(saleRequest({ ...body, serviceAmount: '0.156' }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
    expect(await salesOf(body.restaurantOrderId)).toEqual([])
  })

  it('keeps the service out of inventory and product quantities', async () => {
    const { body } = await createDineInBill()
    const stockBefore = await pg.query<{ current_stock: string }>(
      `select coalesce(sum(current_stock),0)::text as current_stock from warehouse_stock
       where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
      [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId],
    )
    const response = await postSale(saleRequest(body))
    expect(response.status).toBe(200)
    const { id } = await response.json()
    const productLines = await pg.query<{ item_id: string | null; quantity: string }>(
      'select item_id, quantity from sale_items where sale_id=$1', [id],
    )
    expect(productLines.rows.filter(row => row.item_id !== null)).toEqual([
      { item_id: f.a1.line.itemId, quantity: '1.000' },
    ])
    expect(productLines.rows.filter(row => row.item_id === null)).toHaveLength(1)
    const stockAfter = await pg.query<{ current_stock: string }>(
      `select coalesce(sum(current_stock),0)::text as current_stock from warehouse_stock
       where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
      [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId],
    )
    expect(stockAfter.rows[0].current_stock).toBe(stockBefore.rows[0].current_stock)
  })
})

type IneligibleOrderType = 'takeaway' | 'delivery' | 'drive_through'

async function enableTenPercentPolicy() {
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1000,
      service_charge_revision=1, service_charge_updated_at=now() where id=$1`, [f.a.tenantId],
  )
}

async function createTenKwdOrder(options: {
  orderType: 'dine_in' | IneligibleOrderType
  deliveryFee?: string
  tipAmount?: string
  customerId?: string
  posOpeningEntryId?: string
}) {
  const posOpeningEntryId = options.posOpeningEntryId ?? f.openings[0].id
  let tableId: string | undefined
  if (options.orderType === 'dine_in') {
    tableId = crypto.randomUUID()
    await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
      [tableId, f.a.tenantId, tableId])
  }
  const response = await createOrder(request('restaurant-orders', 'POST', {
    ...(tableId ? { tableId } : {}),
    orderType: options.orderType,
    posOpeningEntryId,
    ...(options.deliveryFee !== undefined ? { deliveryFee: options.deliveryFee } : {}),
    ...(options.tipAmount !== undefined ? { tipAmount: options.tipAmount } : {}),
    ...(options.customerId ? { customerId: options.customerId } : {}),
    items: [{ itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 8, unitPrice: '1.250' }],
  }))
  expect(response.status).toBe(200)
  const bill = await response.json()
  const item = bill.items[0]
  const tipAmount = options.tipAmount ?? '0.000'
  const serviceEligible = options.orderType === 'dine_in'
  const serviceAmount = serviceEligible ? '1.000' : '0.000'
  const serviceBase = serviceEligible ? '10.000' : '0.000'
  const settlementTotal = options.orderType === 'delivery' && options.deliveryFee === '1.500'
    ? '11.500'
    : options.tipAmount === '0.500'
      ? '11.500'
      : serviceEligible ? '11.000' : '10.000'
  const body = {
    restaurantOrderId: bill.id,
    orderType: options.orderType,
    expectedUpdatedAt: bill.updatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId,
    ...(options.customerId ? { customerId: options.customerId } : {}),
    cartItems: [{
      restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
      quantity: 8, unitPrice: '1.250', total: '10.000', modifiers: [],
      discount: '0.000', taxAmount: '0.000',
    }],
    subtotal: '10.000', discount: '0.000', tax: '0.000', tipAmount,
    total: settlementTotal,
    serviceAmount, serviceBase, serviceRateBps: 1000, servicePolicyRevision: '1',
    payments: [{ method: 'cash', amount: settlementTotal }],
  }
  return { bill, body }
}

async function serviceLineRows(saleId: string) {
  const { rows } = await pg.query<{
    line_kind: string | null; item_id: string | null; item_name: string;
    quantity: string; total: string; service_eligible_base: string | null;
  }>(
    `select line_kind, item_id, item_name, quantity, total, service_eligible_base
     from sale_items where tenant_id=$1 and sale_id=$2 order by line_kind nulls last`,
    [f.a.tenantId, saleId],
  )
  return rows
}

describe('service charge settlement contract matrix (AC-010, AC-018, AC-019)', () => {
  beforeEach(async () => {
    await enableTenPercentPolicy()
  })

  it.each([
    { orderType: 'takeaway' as const, deliveryFee: undefined, settlementTotal: '10.000', storedDeliveryFee: null },
    { orderType: 'delivery' as const, deliveryFee: '1.500', settlementTotal: '11.500', storedDeliveryFee: '1.500' },
    { orderType: 'drive_through' as const, deliveryFee: undefined, settlementTotal: '10.000', storedDeliveryFee: null },
  ])('AC-010/018/019: keeps $orderType at zero service and refuses positive service (AC-010)', async (testCase) => {
    const { bill, body } = await createTenKwdOrder({
      orderType: testCase.orderType,
      deliveryFee: testCase.deliveryFee,
    })
    expect(bill).toMatchObject({
      orderType: testCase.orderType,
      subtotal: '10.000',
      servicePolicyRevision: 1,
      serviceRateBps: 1000,
      serviceBase: '0.000',
      serviceAmount: '0.000',
      deliveryFee: testCase.deliveryFee ?? '0.000',
      total: '10.000',
    })

    const refused = await postSale(saleRequest({ ...body, serviceAmount: '1.000' }))
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
    expect(await salesOf(bill.id)).toEqual([])

    const settled = await postSale(saleRequest(body))
    expect(settled.status).toBe(200)
    const { id: saleId } = await settled.json() as { id: string }
    const { rows: [sale] } = await pg.query<{
      subtotal: string; total: string; delivery_fee_charged: string | null;
      service_policy_revision: number; service_rate_bps: number;
      service_base: string; service_amount: string;
    }>(
      `select subtotal, total, delivery_fee_charged, service_policy_revision,
         service_rate_bps, service_base, service_amount
       from sales where tenant_id=$1 and id=$2`, [f.a.tenantId, saleId],
    )
    expect(sale).toEqual({
      subtotal: '10.000',
      total: testCase.settlementTotal,
      delivery_fee_charged: testCase.storedDeliveryFee,
      service_policy_revision: 1,
      service_rate_bps: 1000,
      service_base: '0.000',
      service_amount: '0.000',
    })
    const lines = await serviceLineRows(saleId)
    expect(lines).toEqual([{
      line_kind: 'goods',
      item_id: f.a1.line.itemId,
      item_name: 'Hummus',
      quantity: '8.000',
      total: '10.000',
      service_eligible_base: '0.000',
    }])
  })

  async function assertEquivalentPosAndOrdersSettlement(posOpeningEntryId: string) {
    const pos = await createTenKwdOrder({ orderType: 'dine_in', tipAmount: '0.500', posOpeningEntryId })
    const orders = await createTenKwdOrder({ orderType: 'dine_in', tipAmount: '0.500', posOpeningEntryId })

    const posRes = await postSale(saleRequest(pos.body))
    expect(posRes.status).toBe(200)
    const { id: posSaleId } = await posRes.json() as { id: string }

    const closedRes = await PUT(
      request('restaurant-orders/' + orders.bill.id, 'PUT', {
        status: 'closed', expectedUpdatedAt: orders.bill.updatedAt,
      }),
      { params: Promise.resolve({ id: orders.bill.id }) },
    )
    expect(closedRes.status).toBe(200)
    const closed = await closedRes.json() as { updatedAt: string }

    const completedRes = await PUT(
      request('restaurant-orders/' + orders.bill.id, 'PUT', {
        status: 'completed', expectedUpdatedAt: closed.updatedAt,
        payments: [{ method: 'cash', amount: '11.500' }],
      }),
      { params: Promise.resolve({ id: orders.bill.id }) },
    )
    expect(completedRes.status).toBe(200)

    expect(await salesOf(pos.bill.id)).toEqual([posSaleId])
    const orderSaleIds = await salesOf(orders.bill.id)
    expect(orderSaleIds).toHaveLength(1)
    const ordersSaleId = orderSaleIds[0]

    const readEvidence = async (saleId: string) => {
      const { rows: [row] } = await pg.query(
        `select subtotal, discount_amount, tax_amount, tip_amount, total, paid_amount,
           change_amount, status, service_policy_revision, service_rate_bps,
           service_base, service_amount, service_removal_id
         from sales where tenant_id=$1 and id=$2`, [f.a.tenantId, saleId],
      )
      return row
    }
    const expectedHeader = {
      subtotal: '10.000',
      discount_amount: '0.000',
      tax_amount: '0.000',
      tip_amount: '0.500',
      total: '11.500',
      paid_amount: '11.500',
      change_amount: '0.000',
      status: 'completed',
      service_policy_revision: 1,
      service_rate_bps: 1000,
      service_base: '10.000',
      service_amount: '1.000',
      service_removal_id: null,
    }
    const posEvidence = await readEvidence(posSaleId)
    const ordersEvidence = await readEvidence(ordersSaleId)
    expect(posEvidence).toEqual(expectedHeader)
    expect(ordersEvidence).toEqual(posEvidence)

    const expectedLines = [
      {
        line_kind: 'goods', item_id: f.a1.line.itemId, item_name: 'Hummus',
        quantity: '8.000', total: '10.000', service_eligible_base: '10.000',
      },
      {
        line_kind: 'service_charge', item_id: null, item_name: 'Service charge',
        quantity: '1.000', total: '1.000', service_eligible_base: null,
      },
    ]
    expect(await serviceLineRows(posSaleId)).toEqual(expectedLines)
    expect(await serviceLineRows(ordersSaleId)).toEqual(expectedLines)
    return { posSaleId, ordersSaleId }
  }

  it('AC-010/018/019: settles equivalent 11.500 bills through POS and Orders with identical evidence (AC-018)', async () => {
    await assertEquivalentPosAndOrdersSettlement(f.openings[0].id)
  })

  it('AC-018: settles equivalent 11.500 bills through POS and Orders as a real cashier role with default permissions', async () => {
    const emailTag = crypto.randomUUID()
    const { rows: [cashierUser] } = await pg.query<{
      id: string; role: string; custom_role_id: string | null; access_mode: string
    }>(
      `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
       values ($1, 'Real Cashier', $2, 'fixture', 'cashier', 'company')
       returning id, role, custom_role_id, access_mode`,
      [f.a.tenantId, `real-cashier-${emailTag}@kitchen-a.test`],
    )
    expect(cashierUser).toMatchObject({ role: 'cashier', custom_role_id: null, access_mode: 'company' })
    const { rows: overrides } = await pg.query(
      `select id from role_permission_overrides where tenant_id=$1 and role='cashier'`,
      [f.a.tenantId],
    )
    expect(overrides).toEqual([])

    const cashierShift = await f.a1.open(cashierUser.id, 'A1-C' + emailTag.slice(0, 8))
    const previousSession = {
      user: {
        id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
      },
    }
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: cashierUser.id, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    try {
      const { posSaleId, ordersSaleId } = await assertEquivalentPosAndOrdersSettlement(cashierShift.id)
      const { rows: attribution } = await pg.query<{
        id: string; created_by: string | null; pos_opening_entry_id: string | null
      }>(
        `select id, created_by, pos_opening_entry_id
         from sales where tenant_id=$1 and id=any($2::uuid[])`,
        [f.a.tenantId, [posSaleId, ordersSaleId]],
      )
      expect(attribution).toHaveLength(2)
      expect(attribution).toEqual(expect.arrayContaining([
        { id: posSaleId, created_by: cashierUser.id, pos_opening_entry_id: cashierShift.id },
        { id: ordersSaleId, created_by: cashierUser.id, pos_opening_entry_id: cashierShift.id },
      ]))
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(previousSession)
    }
  })

  it.each([
    {
      label: '20.000 cash -> 9.000 change',
      needsCustomer: false,
      payments: [{ method: 'cash', amount: '20.000' }],
      paidAmount: '11.000',
      cashTendered: '20.000',
      changeAmount: '9.000',
      status: 'completed',
      balanceDue: '0.000',
      paymentRows: [{ method: 'cash', amount: '20.000', applied_amount: '11.000' }],
    },
    {
      label: '5.000 cash + 6.000 card',
      needsCustomer: false,
      payments: [{ method: 'cash', amount: '5.000' }, { method: 'card', amount: '6.000' }],
      paidAmount: '11.000',
      cashTendered: '5.000',
      changeAmount: '0.000',
      status: 'completed',
      balanceDue: '0.000',
      paymentRows: [
        { method: 'card', amount: '6.000', applied_amount: '6.000' },
        { method: 'cash', amount: '5.000', applied_amount: '5.000' },
      ],
    },
    {
      label: '5.000 cash + 6.000 receivable',
      needsCustomer: true,
      payments: [{ method: 'cash', amount: '5.000' }, { method: 'credit', amount: '6.000' }],
      paidAmount: '5.000',
      cashTendered: '5.000',
      changeAmount: '0.000',
      status: 'partial',
      balanceDue: '6.000',
      paymentRows: [{ method: 'cash', amount: '5.000', applied_amount: '5.000' }],
    },
  ])('AC-010/018/019: settles an 11.000 dine-in invoice with $label (AC-019)', async (testCase) => {
    let customerId: string | undefined
    if (testCase.needsCustomer) {
      customerId = crypto.randomUUID()
      await pg.query(
        `insert into customers (id, tenant_id, name, credit_limit, balance)
         values ($1, $2, 'Authorized Credit Guest', '10.000', '0.000')`,
        [customerId, f.a.tenantId],
      )
    }
    const { body } = await createTenKwdOrder({ orderType: 'dine_in', customerId })
    const response = await postSale(saleRequest({ ...body, payments: testCase.payments }))
    expect(response.status).toBe(200)
    const { id: saleId } = await response.json() as { id: string }

    const { rows: [sale] } = await pg.query<{
      total: string; paid_amount: string; cash_tendered: string; change_amount: string;
      status: string; service_amount: string;
    }>(
      `select total, paid_amount, cash_tendered, change_amount, status, service_amount
       from sales where tenant_id=$1 and id=$2`, [f.a.tenantId, saleId],
    )
    expect(sale).toEqual({
      total: '11.000',
      paid_amount: testCase.paidAmount,
      cash_tendered: testCase.cashTendered,
      change_amount: testCase.changeAmount,
      status: testCase.status,
      service_amount: '1.000',
    })

    const paymentDb = await pg.query<{ method: string; amount: string; applied_amount: string | null }>(
      `select method, amount, applied_amount from payments
       where tenant_id=$1 and sale_id=$2`, [f.a.tenantId, saleId],
    )
    expect(paymentDb.rows).toHaveLength(testCase.paymentRows.length)
    expect(paymentDb.rows).toEqual(expect.arrayContaining(testCase.paymentRows))

    const serviceLines = (await serviceLineRows(saleId)).filter((row) => row.line_kind === 'service_charge')
    expect(serviceLines).toHaveLength(1)
    expect(serviceLines[0]).toMatchObject({ total: '1.000', item_id: null })

    const detail = await getSale(new NextRequest('http://localhost/api/sales/' + saleId),
      { params: Promise.resolve({ id: saleId }) })
    expect(detail.status).toBe(200)
    expect(await detail.json()).toMatchObject({
      total: '11.000',
      status: testCase.status,
      balanceDue: testCase.balanceDue,
      serviceAmount: '1.000',
    })
  })

  it.each([
    {
      label: 'missing cash shift returns 400 OPEN_SHIFT_REQUIRED',
      role: 'cashier' as const,
      orderType: 'dine_in' as const,
      deliveryFee: undefined,
      shiftMode: 'none' as const,
      expectedStatus: 400,
      expectedBody: { code: 'OPEN_SHIFT_REQUIRED' },
      expectedOrder: { status: 'open', sale_id: null, service_base: '10.000', service_amount: '1.000', total: '11.000' },
    },
    {
      label: 'closed cash shift returns 409 SHIFT_NOT_OPEN',
      role: 'cashier' as const,
      orderType: 'dine_in' as const,
      deliveryFee: undefined,
      shiftMode: 'closed' as const,
      expectedStatus: 409,
      expectedBody: { reason: 'SHIFT_NOT_OPEN' },
      expectedOrder: { status: 'open', sale_id: null, service_base: '10.000', service_amount: '1.000', total: '11.000' },
    },
    {
      label: 'chef lacking createSales returns 403',
      role: 'chef' as const,
      orderType: 'dine_in' as const,
      deliveryFee: undefined,
      shiftMode: 'none' as const,
      expectedStatus: 403,
      expectedBody: { error: 'Insufficient permissions' },
      expectedOrder: { status: 'open', sale_id: null, service_base: '10.000', service_amount: '1.000', total: '11.000' },
    },
    {
      label: 'waiter settling delivery returns 403 ORDER_TYPE_NOT_ALLOWED',
      role: 'waiter' as const,
      orderType: 'delivery' as const,
      deliveryFee: '1.500',
      shiftMode: 'none' as const,
      expectedStatus: 403,
      expectedBody: { code: 'ORDER_TYPE_NOT_ALLOWED' },
      // Per AC-010, delivery orders carry zero service charge and keep deliveryFee separate.
      expectedOrder: { status: 'open', sale_id: null, service_base: '0.000', service_amount: '0.000', total: '10.000' },
    },
  ])('AC-020: $label without creating a sale or payment', async (testCase) => {
    const tag = crypto.randomUUID()
    const { rows: [actor] } = await pg.query<{ id: string }>(
      `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
       values ($1, $2, $3, 'fixture', $4, 'company')
       returning id`,
      [f.a.tenantId, `AC-020 ${testCase.role}`, `ac020-${testCase.role}-${tag}@kitchen-a.test`, testCase.role],
    )
    const { rows: overrides } = await pg.query(
      'select id from role_permission_overrides where tenant_id=$1 and role=$2',
      [f.a.tenantId, testCase.role],
    )
    expect(overrides).toEqual([])

    let posOpeningEntryId: string | undefined
    if (testCase.shiftMode === 'closed') {
      const closedShift = await f.a1.open(actor.id, 'A1-CL-' + tag.slice(0, 8))
      await pg.query(
        `update pos_opening_entries set status='closed' where tenant_id=$1 and id=$2`,
        [f.a.tenantId, closedShift.id],
      )
      posOpeningEntryId = closedShift.id
    }

    const { bill, body } = await createTenKwdOrder({
      orderType: testCase.orderType,
      deliveryFee: testCase.deliveryFee,
    })
    const snapshotCounts = async () => {
      const { rows: [counts] } = await pg.query<{
        sales: number; sale_items: number; payments: number;
        refunds: number; stock_movements: number; gl_entries: number;
      }>(
        `select
           (select count(*)::int from sales where tenant_id=$1) as sales,
           (select count(*)::int from sale_items where tenant_id=$1) as sale_items,
           (select count(*)::int from payments where tenant_id=$1) as payments,
           (select count(*)::int from refunds where tenant_id=$1) as refunds,
           (select count(*)::int from stock_movements where tenant_id=$1) as stock_movements,
           (select count(*)::int from gl_entries where tenant_id=$1) as gl_entries`,
        [f.a.tenantId],
      )
      return counts
    }
    const readOrder = async () => {
      const { rows: [row] } = await pg.query<{
        status: string; sale_id: string | null; service_base: string; service_amount: string; total: string;
      }>(
        `select status, sale_id, service_base, service_amount, total
         from restaurant_orders where tenant_id=$1 and id=$2`,
        [f.a.tenantId, bill.id],
      )
      return row
    }
    const trackedShiftIds = posOpeningEntryId ? [f.openings[0].id, posOpeningEntryId] : [f.openings[0].id]
    const readBalances = async () => {
      const { rows } = await pg.query<{ opening_entry_id: string; payment_method: string; opening_amount: string }>(
        `select opening_entry_id, payment_method, opening_amount
         from pos_opening_balances where tenant_id=$1 and opening_entry_id=any($2::uuid[])
         order by opening_entry_id, payment_method`,
        [f.a.tenantId, trackedShiftIds],
      )
      return rows
    }

    const countsBefore = await snapshotCounts()
    const orderBefore = await readOrder()
    const balancesBefore = await readBalances()
    expect(orderBefore).toEqual(testCase.expectedOrder)

    const previousSession = {
      user: {
        id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
      },
    }
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: actor.id, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: testCase.role, mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    try {
      const response = await postSale(saleRequest({ ...body, posOpeningEntryId }))
      expect(response.status).toBe(testCase.expectedStatus)
      expect(await response.json()).toMatchObject(testCase.expectedBody)
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(previousSession)
    }

    expect(await salesOf(bill.id)).toEqual([])
    expect(await snapshotCounts()).toEqual(countsBefore)
    expect(await readOrder()).toEqual(orderBefore)
    expect(await readBalances()).toEqual(balancesBefore)
  })

  it('R01/AC-018: matches invoice, lines, payment, typed GL classification and balance between POS and Orders in an isolated tenant', async () => {
    const suffix = '-r01-' + crypto.randomUUID().slice(0, 8)
    const iso = await seedRestaurantFixture(pg, suffix)
    await pg.query(
      'update items set track_stock=false where tenant_id=$1 and id=$2',
      [iso.a.tenantId, iso.a1.line.itemId],
    )
    await pg.query(
      `update tenants set service_charge_enabled=true, service_charge_rate_bps=1000,
         service_charge_revision=1, service_charge_updated_at=now() where id=$1`,
      [iso.a.tenantId],
    )
    const isoLedger = await ledger({ pg, a: iso.a }, true, 'KWD')
    const openingId = iso.openings[0].id
    const previousSession = {
      user: {
        id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
      },
    }

    type ParityGlRow = {
      voucher_type: string
      account_id: string
      debit: string
      credit: string
      line_kind: string | null
      cost_center_id: string | null
      party_type: string | null
      party_id: string | null
    }
    const cmpText = (a: string | null, b: string | null) => {
      const left = a ?? '\uffff'
      const right = b ?? '\uffff'
      return left < right ? -1 : left > right ? 1 : 0
    }
    const compareGlRows = (a: ParityGlRow, b: ParityGlRow) =>
      cmpText(a.voucher_type, b.voucher_type) ||
      cmpText(a.line_kind, b.line_kind) ||
      cmpText(a.account_id, b.account_id) ||
      cmpText(a.debit, b.debit) ||
      cmpText(a.credit, b.credit) ||
      cmpText(a.cost_center_id, b.cost_center_id) ||
      cmpText(a.party_type, b.party_type) ||
      cmpText(a.party_id, b.party_id)

    async function createIsoTenKwdBill() {
      const tableId = crypto.randomUUID()
      await pg.query(
        'insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
        [tableId, iso.a.tenantId, tableId],
      )
      const orderRes = await createOrder(request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: openingId,
        tipAmount: '0.500',
        items: [{ itemId: iso.a1.line.itemId, itemName: 'Hummus', quantity: 8, unitPrice: '1.250' }],
      }))
      expect(orderRes.status).toBe(200)
      const bill = await orderRes.json()
      const item = bill.items[0]
      const body = {
        restaurantOrderId: bill.id,
        orderType: 'dine_in',
        expectedUpdatedAt: bill.updatedAt,
        warehouseId: iso.a1.warehouseId,
        posOpeningEntryId: openingId,
        cartItems: [{
          restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
          quantity: 8, unitPrice: '1.250', total: '10.000', modifiers: [],
          discount: '0.000', taxAmount: '0.000',
        }],
        subtotal: '10.000', discount: '0.000', tax: '0.000', tipAmount: '0.500',
        total: '11.500',
        serviceAmount: '1.000', serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: '1',
        payments: [{ method: 'cash', amount: '11.500' }],
      }
      return { bill, body }
    }

    let posBillId: string
    let ordersBillId: string
    let posSaleId: string
    let ordersSaleId: string
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: iso.cashier, tenantId: iso.a.tenantId, tenantSlug: 'kitchen-a' + suffix,
        role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
      },
    })
    try {
      const pos = await createIsoTenKwdBill()
      const orders = await createIsoTenKwdBill()
      posBillId = pos.bill.id
      ordersBillId = orders.bill.id

      const posRes = await postSale(saleRequest(pos.body))
      expect(posRes.status).toBe(200)
      ;({ id: posSaleId } = await posRes.json() as { id: string })

      const closedRes = await PUT(
        request('restaurant-orders/' + ordersBillId, 'PUT', {
          status: 'closed', expectedUpdatedAt: orders.bill.updatedAt,
        }),
        { params: Promise.resolve({ id: ordersBillId }) },
      )
      expect(closedRes.status).toBe(200)
      const closed = await closedRes.json() as { updatedAt: string }

      const completedRes = await PUT(
        request('restaurant-orders/' + ordersBillId, 'PUT', {
          status: 'completed', expectedUpdatedAt: closed.updatedAt,
          payments: [{ method: 'cash', amount: '11.500' }],
        }),
        { params: Promise.resolve({ id: ordersBillId }) },
      )
      expect(completedRes.status).toBe(200)

      const isoSalesOf = async (orderId: string) => {
        const { rows } = await pg.query<{ id: string }>(
          'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
          [iso.a.tenantId, orderId],
        )
        return rows.map((row) => row.id)
      }
      expect(await isoSalesOf(posBillId)).toEqual([posSaleId])
      const orderSaleIds = await isoSalesOf(ordersBillId)
      expect(orderSaleIds).toHaveLength(1)
      ordersSaleId = orderSaleIds[0]
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(previousSession)
    }

    const readIsoHeader = async (saleId: string) => {
      const { rows: [row] } = await pg.query(
        `select subtotal, discount_amount, tax_amount, tip_amount, total, paid_amount,
           change_amount, status, service_policy_revision, service_rate_bps,
           service_base, service_amount, service_removal_id
         from sales where tenant_id=$1 and id=$2`,
        [iso.a.tenantId, saleId],
      )
      return row
    }
    const readIsoLines = async (saleId: string) => {
      const { rows } = await pg.query(
        `select line_kind, item_id, item_name, quantity, total, service_eligible_base
         from sale_items where tenant_id=$1 and sale_id=$2 order by line_kind nulls last`,
        [iso.a.tenantId, saleId],
      )
      return rows
    }
    const readIsoPayments = async (saleId: string) => {
      const { rows } = await pg.query(
        `select branch_id, pos_opening_entry_id, method, amount, applied_amount
         from payments where tenant_id=$1 and sale_id=$2
         order by method, amount, applied_amount nulls last, id`,
        [iso.a.tenantId, saleId],
      )
      return rows
    }
    const readIsoGl = async (saleId: string) => {
      const { rows } = await pg.query<ParityGlRow>(
        `select voucher_type, account_id, debit, credit, line_kind,
           cost_center_id, party_type, party_id
         from gl_entries where tenant_id=$1 and voucher_id=$2`,
        [iso.a.tenantId, saleId],
      )
      return [...rows].sort(compareGlRows)
    }
    const readIsoGlBalance = async (saleId: string) => {
      const { rows: [row] } = await pg.query<{
        debit: string; credit: string; balanced: boolean; positive: boolean
      }>(
        `select coalesce(sum(debit), 0::numeric)::numeric(18,3)::text as debit,
           coalesce(sum(credit), 0::numeric)::numeric(18,3)::text as credit,
           coalesce(sum(debit), 0::numeric) = coalesce(sum(credit), 0::numeric) as balanced,
           coalesce(sum(debit), 0::numeric) > 0::numeric as positive
         from gl_entries where tenant_id=$1 and voucher_id=$2`,
        [iso.a.tenantId, saleId],
      )
      return row
    }

    const expectedHeader = {
      subtotal: '10.000',
      discount_amount: '0.000',
      tax_amount: '0.000',
      tip_amount: '0.500',
      total: '11.500',
      paid_amount: '11.500',
      change_amount: '0.000',
      status: 'completed',
      service_policy_revision: 1,
      service_rate_bps: 1000,
      service_base: '10.000',
      service_amount: '1.000',
      service_removal_id: null,
    }
    const posHeader = await readIsoHeader(posSaleId)
    const ordersHeader = await readIsoHeader(ordersSaleId)
    expect(posHeader).toEqual(expectedHeader)
    expect(ordersHeader).toEqual(posHeader)

    const expectedLines = [
      {
        line_kind: 'goods', item_id: iso.a1.line.itemId, item_name: 'Hummus',
        quantity: '8.000', total: '10.000', service_eligible_base: '10.000',
      },
      {
        line_kind: 'service_charge', item_id: null, item_name: 'Service charge',
        quantity: '1.000', total: '1.000', service_eligible_base: null,
      },
    ]
    const posLines = await readIsoLines(posSaleId)
    const ordersLines = await readIsoLines(ordersSaleId)
    expect(posLines).toEqual(expectedLines)
    expect(ordersLines).toEqual(posLines)

    const expectedPayments = [{
      branch_id: iso.a1.branchId,
      pos_opening_entry_id: openingId,
      method: 'cash',
      amount: '11.500',
      applied_amount: '11.500',
    }]
    const posPayments = await readIsoPayments(posSaleId)
    const ordersPayments = await readIsoPayments(ordersSaleId)
    expect(posPayments).toHaveLength(1)
    expect(ordersPayments).toHaveLength(1)
    expect(posPayments).toEqual(expectedPayments)
    expect(ordersPayments).toEqual(posPayments)

    // Compare economic GL rows without volatile IDs while preserving multiplicity.
    // Do not hardcode tip revenue placement or non-stock COGS rules not mandated by spec 019.
    const posGl = await readIsoGl(posSaleId)
    const ordersGl = await readIsoGl(ordersSaleId)
    expect(posGl.length).toBeGreaterThan(0)
    expect(ordersGl.length).toBeGreaterThan(0)
    expect(ordersGl).toEqual(posGl)

    expect(posGl.filter((row) => row.line_kind === 'service_charge')).toEqual([{
      voucher_type: 'sale',
      account_id: isoLedger.accounts.income,
      debit: '0.000',
      credit: '1.000',
      line_kind: 'service_charge',
      cost_center_id: null,
      party_type: null,
      party_id: null,
    }])

    const goodsRows = posGl.filter((row) => row.line_kind === 'goods')
    expect(goodsRows).toHaveLength(1)
    expect(goodsRows[0]).toMatchObject({
      voucher_type: 'sale',
      account_id: isoLedger.accounts.income,
      debit: '0.000',
      line_kind: 'goods',
      cost_center_id: null,
      party_type: null,
      party_id: null,
    })
    expect(goodsRows[0].credit).toMatch(/^\d+\.\d{3}$/)
    expect(BigInt(goodsRows[0].credit.replace('.', '')) > BigInt(0)).toBe(true)

    expect(posGl.filter((row) => row.account_id === isoLedger.accounts.cash)).toEqual([{
      voucher_type: 'sale',
      account_id: isoLedger.accounts.cash,
      debit: '11.500',
      credit: '0.000',
      line_kind: null,
      cost_center_id: null,
      party_type: null,
      party_id: null,
    }])

    const posBalance = await readIsoGlBalance(posSaleId)
    const ordersBalance = await readIsoGlBalance(ordersSaleId)
    expect(posBalance).toMatchObject({ balanced: true, positive: true })
    expect(posBalance.debit).toBe(posBalance.credit)
    expect(ordersBalance).toEqual(posBalance)

    // Shared test tenants must stay free of ledger rows seeded by this isolated case.
    expect((await pg.query('select id from accounting_settings where tenant_id=$1', [f.a.tenantId])).rows).toEqual([])
    expect((await pg.query('select id from gl_entries where tenant_id=$1', [f.a.tenantId])).rows).toEqual([])
  })
})
