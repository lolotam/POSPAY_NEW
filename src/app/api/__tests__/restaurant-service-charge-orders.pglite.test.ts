/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request, PUT } from '@/lib/db/test-support/kitchen-settlement'
import { POST as createOrder, GET as listOrders } from '../restaurant-orders/route'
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
      service_policy_revision: '1', service_rate_bps: 1250,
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
      service_policy_revision: '1', service_rate_bps: 1250, service_base: '0.000',
      service_amount: '0.000', service_currency: 'KWD', total: '1.250',
    }])
  })

  it('leaves a legacy order without snapshot service on edits', async () => {
    const legacyId = f.a1.order.id
    const version = await pg.query<{ u: string }>(
      `select to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') as u from restaurant_orders where id=$1`,
      [legacyId],
    )
    const expectedUpdatedAt = new Date(version.rows[0].u).toISOString()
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
})
