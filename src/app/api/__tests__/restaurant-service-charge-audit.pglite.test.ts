/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, pay, request } from '@/lib/db/test-support/kitchen-settlement'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import {
  assertRemovedBillFinancials,
  type RemovedBillLedgerAccounts,
} from '@/lib/db/test-support/service-charge-removed-financials'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { AbortWrite } from '@/lib/idempotency'
import { removeServiceCharge } from '@/lib/pos/restaurant-service-removal'
import { advanceOrderVersion } from '@/lib/db/test-support/service-charge-fixture'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as removeServiceChargeRoute } from '../restaurant-orders/[id]/service-charge/remove/route'
import { GET as activityLogsRoute } from '../activity-logs/route'

interface BillJson {
  id: string
  orderNo: string
  updatedAt: string
  subtotal: string
  total: string
  serviceAmount: string | null
  serviceBase: string | null
  serviceRateBps: number | null
  servicePolicyRevision: number | null
}

interface ActivityLogJson {
  id: string
  tenantId: string
  userId: string | null
  action: string
  entityType: string
  entityId: string | null
  entityName: string | null
  metadata: Record<string, unknown>
  createdAt: string
  user: { id: string; fullName: string; email: string | null } | null
}

function session(userId: string, role: string) {
  return {
    user: {
      id: userId,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role,
      mode: 'company',
      isOwner: role === 'owner',
      businessType: 'restaurant',
    },
  }
}

async function resetPolicy() {
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1000,
      service_charge_revision=1, service_charge_updated_at=now() where id=$1`,
    [f.a.tenantId],
  )
}

async function createBill(): Promise<BillJson> {
  const tableId = crypto.randomUUID()
  await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
    [tableId, f.a.tenantId, tableId])
  const response = await createOrder(request('restaurant-orders', 'POST', {
    tableId,
    orderType: 'dine_in',
    posOpeningEntryId: f.openings[0].id,
    items: [{
      itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 8, unitPrice: '1.250',
      notes: null, modifiers: [],
    }],
  }))
  if (response.status !== 200) throw new Error('Could not create the bill: ' + response.status)
  return await response.json() as BillJson
}

function removeRequest(orderId: string, body: unknown, key = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

function remove(orderId: string, body: unknown, key = crypto.randomUUID()) {
  return removeServiceChargeRoute(
    removeRequest(orderId, body, key),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function removalActivities(orderId: string) {
  const { rows } = await pg.query<{
    id: string; user_id: string | null; action: string; entity_type: string;
    entity_id: string | null; entity_name: string | null; metadata: Record<string, unknown>;
  }>(`select id, user_id, action, entity_type, entity_id, entity_name, metadata
      from activity_logs where tenant_id=$1 and entity_id=$2
      and metadata->>'event'='service_charge_removed'`, [f.a.tenantId, orderId])
  return rows
}

async function orderService(orderId: string) {
  const { rows } = await pg.query<{
    service_amount: string | null; service_removal_id: string | null;
    service_removed_amount: string | null; total: string
  }>(`select service_amount, service_removal_id, service_removed_amount, total
      from restaurant_orders where id=$1`, [orderId])
  return rows[0]
}

/** Captures the refusal of the shared transition without letting it escape. */
async function offlineRemoval(input: Parameters<typeof removeServiceCharge>[1]) {
  try {
    const outcome = await withTenant(
      { user: { id: f.cashier, tenantId: f.a.tenantId } },
      (db) => removeServiceCharge(db, input),
    )
    return { ok: true as const, outcome }
  } catch (error) {
    if (error instanceof AbortWrite) {
      return { ok: false as const, error }
    }
    throw error
  }
}

let ledgerAccounts!: RemovedBillLedgerAccounts

async function expectRemovedBillFinancials(
  orderId: string,
  expected: { subtotal: string; removedAmount: string; removalId: string; lineCount: number },
) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.cashier, 'owner'))
  await assertRemovedBillFinancials(
    {
      pg,
      tenantId: f.a.tenantId,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      accounts: ledgerAccounts,
      pay,
    },
    { orderId, ...expected },
  )
}

beforeAll(async () => {
  const created = await ledger({ pg, a: f.a }, true, 'KWD')
  ledgerAccounts = {
    income: created.accounts.income,
    cash: created.accounts.cash,
    receivable: created.accounts.receivable,
    cogs: created.accounts.cogs,
    stock: created.accounts.stock,
  }
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2', [
    f.a.tenantId, f.a1.line.itemId,
  ])
})

beforeEach(async () => {
  jest.clearAllMocks()
  await resetPolicy()
  ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.cashier, 'owner'))
})

describe('service charge removal activity integrity', () => {
  it('rolls the bill back when the successful activity cannot be written, then retries with the same key', async () => {
    const bill = await createBill()
    await pg.exec(`
      create or replace function fail_service_charge_activity() returns trigger language plpgsql as $$
      begin
        if NEW.metadata->>'event' = 'service_charge_removed' then
          raise exception 'audit unavailable';
        end if;
        return NEW;
      end $$;
      create trigger fail_service_charge_activity before insert on activity_logs
        for each row execute function fail_service_charge_activity();
    `)
    const key = crypto.randomUUID()
    try {
      const failed = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      }, key)
      expect(failed.status).toBe(500)
      expect(await orderService(bill.id)).toMatchObject({
        service_amount: '1.000', service_removal_id: null,
        service_removed_amount: null, total: '11.000',
      })
      expect(await removalActivities(bill.id)).toEqual([])
      // The failed key reservation rolled back with the bill.
      const keys = await pg.query(
        "select key from idempotency_keys where tenant_id=$1 and key=$2", [f.a.tenantId, key],
      )
      expect(keys.rows).toEqual([])
    } finally {
      await pg.exec('drop trigger if exists fail_service_charge_activity on activity_logs')
      await pg.exec('drop function if exists fail_service_charge_activity()')
    }

    const retried = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    }, key)
    expect(retried.status).toBe(200)
    const retriedBody = await retried.json() as { serviceCharge: { removalId: string } }
    expect(await removalActivities(bill.id)).toHaveLength(1)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: retriedBody.serviceCharge.removalId,
      lineCount: 1,
    })
  })

  it('shows only the tenant rows of the activity log to an authorized company viewer', async () => {
    const bill = await createBill()
    const beforeRemovalMs = Date.now()
    const removed = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    const afterRemovalMs = Date.now()
    expect(removed.status).toBe(200)
    const removedBody = await removed.json() as { serviceCharge: { removalId: string } }

    // A row of the other tenant with the same entity id never crosses over.
    await pg.query(
      `insert into activity_logs (tenant_id, user_id, action, entity_type, entity_id, metadata)
       values ($1, $2, 'update', 'restaurant_order', $3, '{"event":"service_charge_removed"}'::jsonb)`,
      [f.b.tenantId, f.foreign, bill.id],
    )

    ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.cashier, 'owner'))
    const response = await activityLogsRoute(new NextRequest(
      'http://localhost/api/activity-logs?entityType=restaurant_order&limit=100',
    ))
    expect(response.status).toBe(200)
    const body = await response.json() as { logs: ActivityLogJson[] }
    expect(body.logs.every((log) => log.tenantId === f.a.tenantId)).toBe(true)
    const matching = body.logs.filter(
      (log) => log.entityId === bill.id && log.metadata.event === 'service_charge_removed',
    )
    expect(matching).toHaveLength(1)
    expect(matching[0]).toMatchObject({
      action: 'update',
      entityType: 'restaurant_order',
      entityId: bill.id,
      entityName: bill.orderNo,
      userId: f.cashier,
      metadata: {
        event: 'service_charge_removed',
        removedAmount: '1.000',
        reason: 'Guest complaint',
        currency: 'KWD',
        beforeTotal: '11.000',
        afterTotal: '10.000',
      },
      user: { id: f.cashier, fullName: 'cashier', email: expect.stringContaining('@kitchen-a.test') },
    })

    // Verify the authorized API timestamp matches the committed removal event
    // without relying on host timezone, Date realm identity, or artificial waits.
    expect(typeof matching[0].createdAt).toBe('string')
    expect(matching[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    const activityCreatedAtMs = Date.parse(matching[0].createdAt)
    expect(Number.isFinite(activityCreatedAtMs)).toBe(true)

    const { rows: [orderTiming] } = await pg.query<{ service_removed_at: Date }>(
      'select service_removed_at from restaurant_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, bill.id],
    )
    const { rows: [activityTiming] } = await pg.query<{ created_at_ms_iso: string }>(
      `select to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at_ms_iso
       from activity_logs where tenant_id=$1 and id=$2`,
      [f.a.tenantId, matching[0].id],
    )
    expect(matching[0].createdAt).toBe(activityTiming.created_at_ms_iso)
    const serviceRemovedAtMs = Date.prototype.getTime.call(orderTiming.service_removed_at)
    expect(Number.isFinite(serviceRemovedAtMs)).toBe(true)
    expect(serviceRemovedAtMs).toBeGreaterThanOrEqual(beforeRemovalMs)
    expect(serviceRemovedAtMs).toBeLessThanOrEqual(afterRemovalMs)
    expect(activityCreatedAtMs).toBeGreaterThanOrEqual(beforeRemovalMs - 1000)
    expect(activityCreatedAtMs).toBeLessThanOrEqual(serviceRemovedAtMs + 1000)

    // A scoped viewer is refused the company screen.
    ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.otherBranch, 'manager'))
    const scoped = await activityLogsRoute(new NextRequest(
      'http://localhost/api/activity-logs?entityType=restaurant_order',
    ))
    expect(scoped.status).toBe(403)

    // A role without viewActivityLogs is refused the log.
    ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.waiter, 'cashier'))
    const forbidden = await activityLogsRoute(new NextRequest(
      'http://localhost/api/activity-logs?entityType=restaurant_order',
    ))
    expect(forbidden.status).toBe(403)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: removedBody.serviceCharge.removalId,
      lineCount: 1,
    })
  })

  it('refuses to disclose a stored success to an actor whose permission was revoked', async () => {
    const bill = await createBill()
    await pg.query("update users set role='cashier' where id=$1", [f.waiter])
    const cashier = {
      user: {
        id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    }
    ;(authWithCompany as jest.Mock).mockResolvedValue(cashier)
    let overrideId: string | null = null
    try {
      const key = crypto.randomUUID()
      const body = { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }
      const accepted = await remove(bill.id, body, key)
      expect(accepted.status).toBe(200)
      const stored = await accepted.json()

      overrideId = crypto.randomUUID()
      await pg.query(
        `insert into role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
         values ($1, $2, 'cashier', 'removeServiceCharge', false)`,
        [overrideId, f.a.tenantId],
      )
      const revoked = await remove(bill.id, body, key)
      expect(revoked.status).toBe(403)
      const revokedBody = await revoked.json()
      expect(revokedBody).toEqual({ error: 'Forbidden', code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
      expect(JSON.stringify(revokedBody)).not.toContain(String(stored.serviceCharge.removalId))
      expect(await removalActivities(bill.id)).toHaveLength(1)
      expect((await orderService(bill.id)).service_removal_id).toBe(stored.serviceCharge.removalId)

      // Restoring the grant lets the authorized retry recover the same result.
      await pg.query('delete from role_permission_overrides where id=$1', [overrideId])
      overrideId = null
      const replayed = await remove(bill.id, body, key)
      expect(replayed.status).toBe(200)
      expect(replayed.headers.get('Idempotent-Replay')).toBe('true')
      expect(await replayed.json()).toEqual(stored)
      expect(await removalActivities(bill.id)).toHaveLength(1)
      await expectRemovedBillFinancials(bill.id, {
        subtotal: '10.000',
        removedAmount: '1.000',
        removalId: String(stored.serviceCharge.removalId),
        lineCount: 1,
      })
    } finally {
      if (overrideId) {
        await pg.query('delete from role_permission_overrides where id=$1', [overrideId])
      }
      await pg.query("update users set role='manager' where id=$1", [f.waiter])
    }
  })

  it('attributes a verified offline-origin removal to the original operator and rejects mismatches', async () => {
    const bill = await createBill()
    const origin = {
      actionId: crypto.randomUUID(),
      deviceId: 'device-7',
      capturedAt: '2026-12-19T10:00:00.000Z',
    }
    const expected = {
      removedAmount: '1.000',
      currency: 'KWD',
      serviceBase: '10.000',
      serviceRateBps: 1000,
      policyRevision: String(bill.servicePolicyRevision),
      beforeTotal: '11.000',
      afterTotal: '10.000',
    }

    // Mismatched captured evidence is refused before any write.
    const mismatch = await offlineRemoval({
      tenantId: f.a.tenantId, actorId: f.colleague, orderId: bill.id, scope: { mode: 'company' },
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint', mode: 'offline',
      origin, expected: { ...expected, removedAmount: '2.000' },
    })
    expect(mismatch.ok).toBe(false)
    if (!mismatch.ok) {
      expect(mismatch.error.response.status).toBe(409)
      expect(await mismatch.error.response.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    }
    expect((await orderService(bill.id)).service_removal_id).toBeNull()
    expect(await removalActivities(bill.id)).toEqual([])

    const accepted = await offlineRemoval({
      tenantId: f.a.tenantId, actorId: f.colleague, orderId: bill.id, scope: { mode: 'company' },
      expectedUpdatedAt: bill.updatedAt, reason: 'Offline guest complaint', mode: 'offline',
      origin, expected,
    })
    expect(accepted.ok).toBe(true)
    if (!accepted.ok) throw accepted.error
    expect(accepted.outcome.result).toMatchObject({
      id: bill.id,
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true },
      total: '10.000',
    })
    const activities = await removalActivities(bill.id)
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({
      user_id: f.colleague,
      action: 'update',
      entity_type: 'restaurant_order',
      entity_id: bill.id,
      entity_name: bill.orderNo,
    })
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_removed',
      removalId: accepted.outcome.result.serviceCharge.removalId,
      removedAmount: '1.000',
      reason: 'Offline guest complaint',
      beforeTotal: '11.000',
      afterTotal: '10.000',
      policyRevision: '1',
      origin: 'offline',
      offlineActionId: origin.actionId,
      deviceId: 'device-7',
      capturedAt: '2026-12-19T10:00:00.000Z',
    })

    // A different transport cannot create a second successful removal.
    const onlineAgain = await remove(bill.id, {
      expectedUpdatedAt: accepted.outcome.result.updatedAt, reason: 'Online duplicate',
    })
    expect(onlineAgain.status).toBe(409)
    expect(await onlineAgain.json()).toMatchObject({ code: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expect(await removalActivities(bill.id)).toHaveLength(1)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: accepted.outcome.result.serviceCharge.removalId,
      lineCount: 1,
    })

    // A stale offline command is classified as a changed bill.
    const staleBill = await createBill()
    const changedVersion = await advanceOrderVersion(pg, staleBill.id)
    const stale = await offlineRemoval({
      tenantId: f.a.tenantId, actorId: f.cashier, orderId: staleBill.id, scope: { mode: 'company' },
      expectedUpdatedAt: staleBill.updatedAt, reason: 'Offline guest complaint', mode: 'offline',
      origin, expected: { ...expected, beforeTotal: '11.000', afterTotal: '10.000' },
    })
    expect(changedVersion).not.toBe(staleBill.updatedAt)
    expect(stale.ok).toBe(false)
    if (!stale.ok) {
      expect(stale.error.response.status).toBe(409)
      expect(await stale.error.response.json()).toMatchObject({ code: 'SERVICE_CHARGE_BILL_CHANGED' })
    }
    expect((await orderService(staleBill.id)).service_removal_id).toBeNull()
  })
})
