/** @jest-environment node */
import { isDate } from 'node:util/types'
import { NextRequest } from 'next/server'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as removeServiceChargeRoute } from '../restaurant-orders/[id]/service-charge/remove/route'
import { POST as addItem } from '../restaurant-orders/[id]/items/route'

interface BillJson {
  id: string
  orderNo: string
  updatedAt: string
  subtotal: string
  taxAmount: string
  total: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  serviceCurrency: string | null
  items: Array<{ id: string; itemId: string | null; itemName: string }>
}

interface RemovalRow {
  service_amount: string | null
  service_removed_amount: string | null
  service_removal_id: string | null
  service_removed_at: Date | null
  service_rate_bps: number | null
  service_policy_revision: number | null
  service_currency: string | null
  service_base: string | null
  total: string
}

interface ActivityRow {
  user_id: string | null
  action: string
  entity_type: string
  entity_id: string | null
  entity_name: string | null
  metadata: Record<string, unknown>
}

async function resetPolicy(enabled = true, rateBps: number | null = 1000, revision = 1) {
  await pg.query(
    `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
      service_charge_revision=$3, service_charge_updated_at=now() where id=$4`,
    [enabled, rateBps, revision, f.a.tenantId],
  )
}

async function createBill(quantity = 8): Promise<BillJson> {
  const tableId = crypto.randomUUID()
  await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
    [tableId, f.a.tenantId, tableId])
  const response = await createOrder(request('restaurant-orders', 'POST', {
    tableId,
    orderType: 'dine_in',
    posOpeningEntryId: f.openings[0].id,
    items: [{
      itemId: f.a1.line.itemId, itemName: 'Hummus', quantity, unitPrice: '1.250',
      notes: null, modifiers: [],
    }],
  }))
  if (response.status !== 200) throw new Error('Could not create the bill: ' + response.status)
  return await response.json() as BillJson
}

function removalRequest(orderId: string, body: unknown, key?: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key ?? crypto.randomUUID()
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function remove(orderId: string, body: unknown, key?: string | null) {
  return removeServiceChargeRoute(
    removalRequest(orderId, body, key),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function orderRow(orderId: string): Promise<RemovalRow> {
  const { rows } = await pg.query<RemovalRow>(
    `select service_amount, service_removed_amount, service_removal_id, service_removed_at,
      service_rate_bps, service_policy_revision, service_currency, service_base, total
     from restaurant_orders where id=$1`,
    [orderId],
  )
  return rows[0]
}

async function removalActivities(orderId: string): Promise<ActivityRow[]> {
  const { rows } = await pg.query<ActivityRow>(
    `select user_id, action, entity_type, entity_id, entity_name, metadata
     from activity_logs
     where tenant_id=$1 and entity_id=$2 and metadata->>'event'='service_charge_removed'`,
    [f.a.tenantId, orderId],
  )
  return rows
}

beforeEach(async () => {
  jest.clearAllMocks()
  await resetPolicy()
})

describe('online service charge removal route', () => {
  it('removes the whole service with a trimmed reason, advances the version and records the activity', async () => {
    const bill = await createBill()
    expect(bill).toMatchObject({
      subtotal: '10.000', serviceBase: '10.000', serviceAmount: '1.000',
      serviceRateBps: 1000, servicePolicyRevision: 1, serviceCurrency: 'KWD', total: '11.000',
    })

    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: '  Guest complaint  ',
    })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({
      id: bill.id,
      serviceCharge: {
        percentage: '10.00', base: '10.000', amount: '0.000', removed: true,
      },
      total: '10.000',
    })
    expect(typeof result.serviceCharge.removalId).toBe('string')
    expect(result.updatedAt).not.toBe(bill.updatedAt)

    const row = await orderRow(bill.id)
    expect(row).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: result.serviceCharge.removalId,
      service_rate_bps: 1000, service_policy_revision: 1, service_currency: 'KWD',
      service_base: '10.000', total: '10.000',
    })
    expect(isDate(row.service_removed_at)).toBe(true)
    expect(Number.isFinite(row.service_removed_at?.getTime())).toBe(true)

    const activities = await removalActivities(bill.id)
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({
      user_id: f.cashier, action: 'update', entity_type: 'restaurant_order',
      entity_id: bill.id, entity_name: bill.orderNo,
    })
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_removed',
      removalId: result.serviceCharge.removalId,
      branchId: f.a1.branchId,
      currency: 'KWD',
      removedAmount: '1.000',
      reason: 'Guest complaint',
      beforeTotal: '11.000',
      afterTotal: '10.000',
      policyRevision: '1',
    })
  })

  it('refuses missing, blank, non-string and over-long reasons without touching the bill', async () => {
    const bill = await createBill()
    const cases: Array<{ body: unknown; status: number; code: string }> = [
      { body: { expectedUpdatedAt: bill.updatedAt }, status: 400, code: 'SERVICE_CHARGE_REASON_REQUIRED' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: '   ' }, status: 400, code: 'SERVICE_CHARGE_REASON_REQUIRED' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: 12 }, status: 400, code: 'SERVICE_CHARGE_REASON_INVALID' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: 'x'.repeat(501) }, status: 400, code: 'SERVICE_CHARGE_REASON_INVALID' },
    ]
    for (const entry of cases) {
      const response = await remove(bill.id, entry.body)
      expect(response.status).toBe(entry.status)
      expect(await response.json()).toMatchObject({ code: entry.code })
    }
    // Missing and malformed idempotency keys are refused before any write.
    const missingKey = await remove(bill.id, { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }, null)
    expect(missingKey.status).toBe(400)
    const invalidKey = await remove(bill.id, { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }, 'not-a-uuid')
    expect(invalidKey.status).toBe(400)

    const row = await orderRow(bill.id)
    expect(row).toMatchObject({
      service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
      service_removed_at: null, total: '11.000',
    })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses every manual override and restoration field in the body', async () => {
    const bill = await createBill()
    const overrides = [
      { serviceAmount: '0.000' },
      { removedAmount: '0.500' },
      { removalId: crypto.randomUUID() },
      { actorId: f.colleague },
      { branchId: f.a1.branchId },
      { restore: true },
      { removed: false },
      { unknown: 'value' },
    ]
    for (const extra of overrides) {
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint', ...extra,
      })
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
    }
    const row = await orderRow(bill.id)
    expect(row).toMatchObject({ service_amount: '1.000', service_removal_id: null, total: '11.000' })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses a bill whose accepted service is zero', async () => {
    await resetPolicy(false, null, 4)
    const bill = await createBill()
    expect(bill.serviceAmount).toBe('0.000')
    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Nothing charged',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_NOT_APPLIED' })
    const row = await orderRow(bill.id)
    expect(row).toMatchObject({ service_amount: '0.000', service_removal_id: null })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses a stale expected version with CONFLICT and keeps the bill unchanged', async () => {
    const bill = await createBill()
    const stale = new Date(Date.parse(bill.updatedAt) - 1000).toISOString()
    const response = await remove(bill.id, {
      expectedUpdatedAt: stale, reason: 'Guest complaint',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'CONFLICT' })
    const row = await orderRow(bill.id)
    expect(row).toMatchObject({
      service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
      service_removed_at: null, total: '11.000',
    })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('attributes the accepted removal to the authenticated actor and refuses roles without the permission', async () => {
    const bill = await createBill()
    const otherBill = await createBill()
    await pg.query("update users set role='cashier' where id=$1", [f.waiter])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    try {
      expect(bill.serviceAmount).toBe('1.000')
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(200)
      const activities = await removalActivities(bill.id)
      expect(activities).toHaveLength(1)
      expect(activities[0].user_id).toBe(f.waiter)

      // A role that lost the effective permission is refused without a result.
      await pg.query("update users set role='waiter' where id=$1", [f.waiter])
      ;(authWithCompany as jest.Mock).mockResolvedValue({
        user: {
          id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
          role: 'waiter', mode: 'company', isOwner: false, businessType: 'restaurant',
        },
      })
      const refused = await remove(otherBill.id, {
        expectedUpdatedAt: otherBill.updatedAt, reason: 'Guest complaint',
      })
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
      expect((await orderRow(otherBill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(otherBill.id)).toEqual([])
    } finally {
      await pg.query("update users set role='manager' where id=$1", [f.waiter])
    }
  })

  it('checks fresh order access for removal and replay after revocation', async () => {
    const first = await createBill()
    const other = await createBill()
    const tenantId = f.a.tenantId
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.waiter, tenantId, tenantSlug: 'kitchen-a',
        role: 'manager', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    const key = crypto.randomUUID()
    const retry = () => remove(first.id, { expectedUpdatedAt: first.updatedAt, reason: 'Delay' }, key)
    expect((await retry()).status).toBe(200)
    const override = crypto.randomUUID()
    await pg.query(
      "insert into role_permission_overrides (id,tenant_id,role,permission_key,is_granted) values ($1,$2,'manager','takeRestaurantOrders',false)",
      [override, tenantId],
    )
    try {
      const fresh = await remove(other.id, { expectedUpdatedAt: other.updatedAt, reason: 'Delay' })
      for (const response of [fresh, await retry()]) {
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
      }
      expect((await orderRow(other.id)).service_amount).toBe('1.000')
      expect(await removalActivities(other.id)).toHaveLength(0)
      expect(await removalActivities(first.id)).toHaveLength(1)
    } finally {
      await pg.query('delete from role_permission_overrides where id=$1', [override])
    }
  })

  it('replays an identical authorized retry without a second removal and refuses changed content', async () => {
    const bill = await createBill()
    const key = crypto.randomUUID()
    const body = { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }
    const first = await remove(bill.id, body, key)
    expect(first.status).toBe(200)
    const result = await first.json()

    const replay = await remove(bill.id, body, key)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(result)
    expect(await removalActivities(bill.id)).toHaveLength(1)

    const changed = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Another reason',
    }, key)
    expect(changed.status).toBe(422)

    // A fresh key against an accepted removed bill never removes twice.
    const fresh = await remove(bill.id, body, crypto.randomUUID())
    expect(fresh.status).toBe(409)
    expect(await fresh.json()).toMatchObject({ code: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expect(await removalActivities(bill.id)).toHaveLength(1)
  })

  it('keeps the accepted removal across later additions and refuses restoration', async () => {
    const bill = await createBill()
    const removed = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(removed.status).toBe(200)
    const result = await removed.json()

    const added = await addItem(request('restaurant-orders/' + bill.id + '/items', 'POST', {
      expectedUpdatedAt: result.updatedAt,
      itemId: f.a1.line.itemId,
      itemName: 'Hummus',
      quantity: 1,
      unitPrice: '1.250',
      modifiers: [],
    }), { params: Promise.resolve({ id: bill.id }) })
    expect(added.status).toBe(200)
    const afterAddition = await orderRow(bill.id)
    expect(afterAddition).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: result.serviceCharge.removalId, total: '11.250',
    })
    expect(await removalActivities(bill.id)).toHaveLength(1)

    // A fresh command after the addition still answers ALREADY_REMOVED.
    const again = await remove(bill.id, {
      expectedUpdatedAt: result.updatedAt, reason: 'Guest complaint',
    })
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ code: 'SERVICE_CHARGE_ALREADY_REMOVED' })

    // A restoration body is refused, and the stored marker is immutable.
    const restore = await remove(bill.id, {
      expectedUpdatedAt: result.updatedAt, reason: 'Restore', restore: true,
    })
    expect(restore.status).toBe(403)
    expect(await restore.json()).toMatchObject({ code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
    await expect(pg.query(
      `update restaurant_orders set service_removal_id=null, service_removed_at=null,
        service_removed_amount=null, service_amount='1.000' where id=$1`,
      [bill.id],
    )).rejects.toThrow(/RESTAURANT_SERVICE_REMOVAL_IMMUTABLE/)
    await expect(pg.query(
      "update restaurant_orders set service_amount='1.000' where id=$1", [bill.id],
    )).rejects.toThrow(/RESTAURANT_SERVICE_REMOVAL_IMMUTABLE/)
    expect(await removalActivities(bill.id)).toHaveLength(1)
  })
})
