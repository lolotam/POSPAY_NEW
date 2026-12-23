/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request, PUT } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { storedOrderVersion } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { POST as createOrder, GET as listOrders } from '../restaurant-orders/route'
import { POST as addOrderItem } from '../restaurant-orders/[id]/items/route'
import { DELETE as removeOrderItem, PUT as updateOrderItem } from '../restaurant-orders/[id]/items/[itemId]/route'
import { POST as resumeOrder } from '../restaurant-orders/[id]/resume/route'

async function resetPolicy(enabled = true, rateBps: number | null = 1250, revision = 1) {
  await pg.query(
    `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
      service_charge_revision=$3, service_charge_updated_at=now() where id=$4`,
    [enabled, rateBps, revision, f.a.tenantId],
  )
}

beforeEach(async () => {
  await resetPolicy()
})

function line(overrides: Record<string, unknown> = {}) {
  return {
    itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 1, unitPrice: '1.250',
    notes: null, modifiers: [], ...overrides,
  }
}

async function table() {
  const id = crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)", [id, f.a.tenantId, id])
  return id
}

async function create(body: object) {
  return await createOrder(request('restaurant-orders', 'POST', body))
}

async function createDish(name: string, unitPrice: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,'0.000',false)`,
    [id, f.a.tenantId, name, 'ORD-' + id, unitPrice],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function withWaiter<T>(fn: () => Promise<T>): Promise<T> {
  const previous = await pg.query<{ role: string }>('select role from users where id=$1', [f.waiter])
  const previousRole = previous.rows[0].role
  await pg.query("update users set role='waiter' where id=$1", [f.waiter])
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: f.waiter,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'waiter',
      mode: 'company',
      isOwner: false,
      businessType: 'restaurant',
    },
  })
  try {
    return await fn()
  } finally {
    await pg.query('update users set role=$1 where id=$2', [previousRole, f.waiter])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.cashier,
        tenantId: f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role: 'owner',
        mode: 'company',
        isOwner: true,
        businessType: 'restaurant',
      },
    })
  }
}

async function orderSnapshot(orderId: string) {
  const order = await pg.query(
    `select subtotal, service_policy_revision, service_rate_bps, service_base,
       service_amount, service_currency, total, updated_at
     from restaurant_orders where tenant_id=$1 and id=$2`,
    [f.a.tenantId, orderId],
  )
  const items = await pg.query(
    `select id, item_id, quantity
     from restaurant_order_items where tenant_id=$1 and order_id=$2 order by id`,
    [f.a.tenantId, orderId],
  )
  return { order: order.rows[0], items: items.rows }
}

describe('order service snapshot lifecycle', () => {
  it('captures the policy on first save and prices the service into the header', async () => {
    const tableId = await table()
    const response = await create({
      tableId, orderType: 'dine_in', posOpeningEntryId: f.openings[0].id, items: [line()],
    })
    expect(response.status).toBe(200)
    const bill = await response.json()
    expect(bill).toMatchObject({
      subtotal: '1.250', taxAmount: '0.000', total: '1.406',
      servicePolicyRevision: 1, serviceRateBps: 1250, serviceBase: '1.250',
      serviceAmount: '0.156', serviceCurrency: 'KWD',
    })
    const rows = await pg.query(
      `select service_policy_revision, service_rate_bps, service_base, service_amount, service_currency
       from restaurant_orders where id=$1`, [bill.id],
    )
    expect(rows.rows).toEqual([{
      service_policy_revision: 1, service_rate_bps: 1250,
      service_base: '1.250', service_amount: '0.156', service_currency: 'KWD',
    }])
  })

  it('keeps the accepted snapshot while later edits recompute at the frozen rate', async () => {
    const tableId = await table()
    const bill = await (await create({
      tableId, orderType: 'dine_in', posOpeningEntryId: f.openings[0].id, items: [line()],
    })).json()
    await resetPolicy(true, 1500, 2)
    const changed = await PUT(request('restaurant-orders/' + bill.id, 'PUT', {
      expectedUpdatedAt: bill.updatedAt, tipAmount: '0.100',
    }), { params: Promise.resolve({ id: bill.id }) })
    expect(changed.status).toBe(200)
    const edited = await changed.json()
    expect(edited).toMatchObject({
      servicePolicyRevision: 1, serviceRateBps: 1250, serviceBase: '1.250',
      serviceAmount: '0.156', serviceCurrency: 'KWD', total: '1.506', tipAmount: '0.100',
    })
    const stale = await PUT(request('restaurant-orders/' + bill.id, 'PUT', {
      expectedUpdatedAt: bill.updatedAt, tipAmount: '0.200',
    }), { params: Promise.resolve({ id: bill.id }) })
    expect(stale.status).toBe(409)
    const policy = await (await listOrders(new NextRequest('http://localhost/api/restaurant-orders?status=all'))).json()
    expect(policy).toMatchObject({
      servicePolicy: { enabled: true, percentage: '15.00', rateBps: 1500, revision: 2 },
    })
  })

  it('records a zero-service snapshot for takeaway orders and preserves it on resume', async () => {
    const bill = await (await create({
      orderType: 'takeaway', posOpeningEntryId: f.openings[0].id, items: [line()],
    })).json()
    expect(bill).toMatchObject({
      total: '1.250', servicePolicyRevision: 1, serviceRateBps: 1250,
      serviceBase: '0.000', serviceAmount: '0.000', serviceCurrency: 'KWD',
    })
    const resumed = await resumeOrder(
      request('restaurant-orders/' + bill.id + '/resume', 'POST', {
        expectedUpdatedAt: bill.updatedAt, branchId: f.a1.branchId,
      }),
      { params: Promise.resolve({ id: bill.id }) },
    )
    expect(resumed.status).toBe(200)
    const result = await resumed.json()
    expect(result.id).toBe(bill.id)
    expect(result.updatedAt).not.toBe(bill.updatedAt)
    const rows = await pg.query(
      `select service_policy_revision, service_rate_bps, service_base, service_amount,
        service_currency, total from restaurant_orders where id=$1`, [bill.id],
    )
    expect(rows.rows).toEqual([{
      service_policy_revision: 1, service_rate_bps: 1250, service_base: '0.000',
      service_amount: '0.000', service_currency: 'KWD', total: '1.250',
    }])
  })

  it('leaves a legacy order without snapshot service on edits', async () => {
    const legacyId = f.a1.order.id
    const expectedUpdatedAt = (await storedOrderVersion(pg, legacyId)).toISOString()
    const changed = await PUT(request('restaurant-orders/' + legacyId, 'PUT', {
      expectedUpdatedAt, tipAmount: '0.050',
    }), { params: Promise.resolve({ id: legacyId }) })
    expect(changed.status).toBe(200)
    const edited = await changed.json()
    expect(edited.total).toBe('1.300')
    expect(edited.servicePolicyRevision).toBeNull()
    expect(edited.serviceAmount).toBeNull()
    const rows = await pg.query(
      `select service_policy_revision, service_amount from restaurant_orders where id=$1`, [legacyId],
    )
    expect(rows.rows).toEqual([{ service_policy_revision: null, service_amount: null }])
  })

  it('accepts a disabled policy snapshot without charging service', async () => {
    await resetPolicy(false, null, 4)
    const tableId = await table()
    const bill = await (await create({
      tableId, orderType: 'dine_in', posOpeningEntryId: f.openings[0].id, items: [line()],
    })).json()
    expect(bill).toMatchObject({
      total: '1.250', servicePolicyRevision: 4, serviceRateBps: 0,
      serviceBase: '1.250', serviceAmount: '0.000', serviceCurrency: 'KWD',
    })
  })

  it('keeps a 10% snapshot at 1.200 when a waiter adds 2.000 after raising policy to 15%, while a new 12.000 order charges 1.800 (AC-017)', async () => {
    await resetPolicy(true, 1000, 1)
    const dish = await createDish('AC017 Plate', '2.000')
    const createRes = await create({
      tableId: await table(),
      orderType: 'dine_in',
      posOpeningEntryId: f.openings[0].id,
      items: [{ itemId: dish.itemId, itemName: dish.itemName, quantity: 5, unitPrice: '2.000', notes: null, modifiers: [] }],
    })
    expect(createRes.status).toBe(200)
    const bill = await createRes.json()
    expect(bill).toMatchObject({
      subtotal: '10.000', servicePolicyRevision: 1, serviceRateBps: 1000,
      serviceBase: '10.000', serviceAmount: '1.000', serviceCurrency: 'KWD', total: '11.000',
    })

    await resetPolicy(true, 1500, 2)
    const updated = await withWaiter(async () => {
      const addRes = await addOrderItem(
        request('restaurant-orders/' + bill.id + '/items', 'POST', {
          itemId: dish.itemId,
          itemName: dish.itemName,
          quantity: 1,
          unitPrice: '2.000',
          notes: null,
          modifiers: [],
          expectedUpdatedAt: bill.updatedAt,
        }),
        { params: Promise.resolve({ id: bill.id }) },
      )
      expect(addRes.status).toBe(200)
      return await addRes.json()
    })
    expect(updated).toMatchObject({
      subtotal: '12.000', servicePolicyRevision: 1, serviceRateBps: 1000,
      serviceBase: '12.000', serviceAmount: '1.200', serviceCurrency: 'KWD', total: '13.200',
    })
    const savedOrder = (await orderSnapshot(bill.id)).order
    expect(savedOrder).toMatchObject({
      subtotal: '12.000', service_policy_revision: 1, service_rate_bps: 1000,
      service_base: '12.000', service_amount: '1.200', service_currency: 'KWD', total: '13.200',
    })

    const freshRes = await create({
      tableId: await table(),
      orderType: 'dine_in',
      posOpeningEntryId: f.openings[0].id,
      items: [{ itemId: dish.itemId, itemName: dish.itemName, quantity: 6, unitPrice: '2.000', notes: null, modifiers: [] }],
    })
    expect(freshRes.status).toBe(200)
    const freshBill = await freshRes.json()
    expect(freshBill).toMatchObject({
      subtotal: '12.000', servicePolicyRevision: 2, serviceRateBps: 1500,
      serviceBase: '12.000', serviceAmount: '1.800', serviceCurrency: 'KWD', total: '13.800',
    })
    const freshRow = (await orderSnapshot(freshBill.id)).order
    expect(freshRow).toMatchObject({
      subtotal: '12.000', service_policy_revision: 2, service_rate_bps: 1500,
      service_base: '12.000', service_amount: '1.800', service_currency: 'KWD', total: '13.800',
    })
  })

  it('recomputes service to 0.600 and total to 6.600 when a waiter removes 4.000 from a 10.000 order and refuses stale edits with 409 CONFLICT (AC-029)', async () => {
    await resetPolicy(true, 1000, 1)
    const dish6 = await createDish('AC029 Main 6', '6.000')
    const dish4 = await createDish('AC029 Side 4', '4.000')
    const createRes = await create({
      tableId: await table(),
      orderType: 'dine_in',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: dish6.itemId, itemName: dish6.itemName, quantity: 1, unitPrice: '6.000', notes: null, modifiers: [] },
        { itemId: dish4.itemId, itemName: dish4.itemName, quantity: 1, unitPrice: '4.000', notes: null, modifiers: [] },
      ],
    })
    expect(createRes.status).toBe(200)
    const bill = await createRes.json()
    expect(bill).toMatchObject({
      subtotal: '10.000', servicePolicyRevision: 1, serviceRateBps: 1000,
      serviceBase: '10.000', serviceAmount: '1.000', serviceCurrency: 'KWD', total: '11.000',
    })
    const billItems = bill.items as Array<{ id: string; itemId: string }>
    const line4 = billItems.find((item) => item.itemId === dish4.itemId)
    const line6 = billItems.find((item) => item.itemId === dish6.itemId)
    expect(line4).toBeTruthy()
    expect(line6).toBeTruthy()

    await withWaiter(async () => {
      const removedRes = await removeOrderItem(
        request('restaurant-orders/' + bill.id + '/items/' + line4!.id, 'DELETE', {
          expectedUpdatedAt: bill.updatedAt,
        }),
        { params: Promise.resolve({ id: bill.id, itemId: line4!.id }) },
      )
      expect(removedRes.status).toBe(200)
      const edited = await removedRes.json()
      expect(edited).toMatchObject({
        subtotal: '6.000', servicePolicyRevision: 1, serviceRateBps: 1000,
        serviceBase: '6.000', serviceAmount: '0.600', serviceCurrency: 'KWD', total: '6.600',
      })
      const afterRemoval = await orderSnapshot(bill.id)
      expect(afterRemoval.order).toMatchObject({
        subtotal: '6.000', service_policy_revision: 1, service_rate_bps: 1000,
        service_base: '6.000', service_amount: '0.600', service_currency: 'KWD', total: '6.600',
      })

      const staleRes = await updateOrderItem(
        request('restaurant-orders/' + bill.id + '/items/' + line6!.id, 'PUT', {
          expectedUpdatedAt: bill.updatedAt,
          quantity: 0,
        }),
        { params: Promise.resolve({ id: bill.id, itemId: line6!.id }) },
      )
      expect(staleRes.status).toBe(409)
      expect(await staleRes.json()).toMatchObject({ code: 'CONFLICT' })
      expect(await orderSnapshot(bill.id)).toEqual(afterRemoval)
    })
  })
})
