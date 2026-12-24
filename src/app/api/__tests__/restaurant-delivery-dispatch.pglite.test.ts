/** @jest-environment node */
import { NextRequest } from 'next/server'
import { accepted, decide, delivery, destination, read } from '@/lib/db/test-support/accepted-delivery'
import { f, mockPublication, pg, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { invalidatePermissionCache, loadPermissionsForRequest } from '@/lib/auth/permission-cache'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { GET } from '../restaurant-orders/route'
import { POST as quoteDelivery } from '../restaurant-orders/delivery-quote/route'
import { POST as confirmDelivery } from '../restaurant-orders/[id]/confirm-delivery/route'

jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))

type AcceptedOrder = Awaited<ReturnType<typeof accepted>>
type Broadcast = typeof import('@/lib/websocket/broadcast')

function update(id: string, expectedUpdatedAt: string, fields: object, key: string = crypto.randomUUID()) {
  const req = request('restaurant-orders/' + id, 'PUT', { expectedUpdatedAt, ...fields })
  req.headers.set('Idempotency-Key', key)
  return PUT(req, { params: Promise.resolve({ id }) })
}

async function advanceOrderToTerminal(order: AcceptedOrder, terminal: string) {
  const id = order.restaurantOrderId
  const change = (version: string, deliveryStatus: string) => update(id, version, { deliveryStatus })
  const skipStatus = (await change(order.expectedUpdatedAt, 'in_transit')).status
  let version = order.expectedUpdatedAt
  const steps: Array<{
    deliveryStatus: string
    saved: Record<string, unknown>
    replay: Record<string, unknown>
    staleStatus: number
  }> = []
  for (const deliveryStatus of ['dispatched', 'in_transit', terminal]) {
    const key = crypto.randomUUID()
    const send = () => update(id, version, { deliveryStatus, driverName: 'Ali' }, key)
    const saved = await read(await send())
    const replay = await read(await send())
    const staleStatus = (await change(version, deliveryStatus)).status
    steps.push({ deliveryStatus, saved, replay, staleStatus })
    version = saved.updatedAt
  }
  return { id, version, skipStatus, steps }
}

async function withRealBroadcast<T>(fn: (processor: jest.Mock) => Promise<T>) {
  const processor = jest.fn()
  const previous = globalThis.__broadcastProcessor
  const real = jest.requireActual<Broadcast>('@/lib/websocket/broadcast')
  const spy = jest.spyOn(jest.requireMock<Broadcast>('@/lib/websocket/broadcast'), 'logAndBroadcast')
    .mockImplementation(real.logAndBroadcast)
  mockPublication.mockClear()
  jest.mocked(triggerNotification).mockReset()
  jest.mocked(triggerNotification).mockResolvedValue(undefined)
  globalThis.__broadcastProcessor = processor
  try {
    return await fn(processor)
  } finally {
    globalThis.__broadcastProcessor = previous
    spy.mockRestore()
  }
}

it.each(['delivered', 'failed'])('publishes each committed %s transition once and notifies expected events without kitchen orders', async terminal => {
  const order = await accepted()
  await withRealBroadcast(async processor => {
    await advanceOrderToTerminal(order, terminal)
    expect(processor).toHaveBeenCalledTimes(3)
    for (const [message] of processor.mock.calls) {
      expect(message).toStrictEqual({
        tenantId: f.a.tenantId, entityType: 'restaurant-order', action: 'updated',
        id: order.restaurantOrderId, branchIds: [f.a1.branchId], data: undefined,
      })
    }
    expect(jest.mocked(triggerNotification).mock.calls.map(([tenant, event]) => [tenant, event]))
      .toEqual(terminal === 'delivered'
        ? [[f.a.tenantId, 'delivery_dispatched'], [f.a.tenantId, 'delivery_delivered']]
        : [[f.a.tenantId, 'delivery_dispatched']])
    expect((await pg.query('select id from kitchen_orders where restaurant_order_id=$1', [order.restaurantOrderId])).rows).toEqual([])
  })
})

const SIMULATED_COMMIT_FAILURE = 'simulated commit failure'

function hasInjectedCommitFailure(error: unknown): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current)
    if ((current as { message?: unknown }).message === SIMULATED_COMMIT_FAILURE) return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

async function runWithFinalizationFailure(options: { tolerateRejection: boolean }) {
  const order = await accepted()
  const id = order.restaurantOrderId
  const before = await pg.query<{
    delivery_status: string
    driver_name: string | null
    updated_at: Date
  }>(
    "select delivery_status, driver_name, updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where tenant_id=$1 and id=$2",
    [f.a.tenantId, id],
  )
  const key = crypto.randomUUID()
  const send = () => update(id, order.expectedUpdatedAt, { deliveryStatus: 'dispatched', driverName: 'Ali' }, key)
  const hook = 'fail_delivery_dispatch_commit_once'

  return withRealBroadcast(async processor => {
    await pg.query(`drop trigger if exists ${hook} on idempotency_keys`)
    await pg.query(`
      create or replace function ${hook}() returns trigger language plpgsql as $$
      begin
        if OLD.status = 'in_progress'
           and NEW.status = 'done'
           and NEW.tenant_id = '${f.a.tenantId}'::uuid
           and NEW.scope = 'restaurant.delivery'
           and NEW.key = '${key}'::uuid then
          raise exception '${SIMULATED_COMMIT_FAILURE}';
        end if;
        return NEW;
      end $$;
    `)
    await pg.query(`
      create trigger ${hook} before update on idempotency_keys
        for each row execute function ${hook}();
    `)
    let failed: Response | undefined
    try {
      failed = await send()
    } catch (error) {
      if (!options.tolerateRejection || !hasInjectedCommitFailure(error)) throw error
    } finally {
      await pg.query(`drop trigger if exists ${hook} on idempotency_keys`)
      await pg.query(`drop function if exists ${hook}()`)
    }

    const afterRollback = await pg.query<{
      delivery_status: string
      driver_name: string | null
      updated_at: Date
    }>(
      "select delivery_status, driver_name, updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where tenant_id=$1 and id=$2",
      [f.a.tenantId, id],
    )
    const doneRows = (await pg.query(
      "select status from idempotency_keys where tenant_id=$1 and scope='restaurant.delivery' and key=$2 and status='done'",
      [f.a.tenantId, key],
    )).rows
    const publicationCallsDuringFailure = processor.mock.calls.slice()
    const mockPubCallsDuringFailure = mockPublication.mock.calls.length
    const notificationsDuringFailure = jest.mocked(triggerNotification).mock.calls.map(([tenant, event]) => [tenant, event])

    const retried = await read(await send())
    const replay = await read(await send())
    const afterRetry = await pg.query<{ delivery_status: string; driver_name: string | null }>(
      'select delivery_status, driver_name from restaurant_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, id],
    )
    return {
      id,
      failed,
      beforeUpdatedAt: before.rows[0].updated_at.toISOString(),
      afterRollback: afterRollback.rows,
      doneRows,
      publicationCallsDuringFailure,
      mockPubCallsDuringFailure,
      notificationsDuringFailure,
      retried,
      replay,
      afterRetry: afterRetry.rows,
      processorCalls: processor.mock.calls.slice(),
      mockPubCalls: mockPublication.mock.calls.length,
      notificationEvents: jest.mocked(triggerNotification).mock.calls.map(([tenant, event]) => [tenant, event]),
    }
  })
}

it('returns a controlled 500 response when idempotency finalization fails', async () => {
  const result = await runWithFinalizationFailure({ tolerateRejection: false })
  expect(result.failed?.status).toBe(500)
})

it('rolls back delivery state and deferred effects when idempotency finalization fails and emits once on retry', async () => {
  const result = await runWithFinalizationFailure({ tolerateRejection: true })
  expect(result.afterRollback).toHaveLength(1)
  expect(result.afterRollback[0].delivery_status).toBe('pending')
  expect(result.afterRollback[0].driver_name).toBeNull()
  expect(result.afterRollback[0].updated_at.toISOString()).toBe(result.beforeUpdatedAt)
  expect(result.doneRows).toEqual([])
  expect(result.publicationCallsDuringFailure).toEqual([])
  expect(result.mockPubCallsDuringFailure).toBe(0)
  expect(result.notificationsDuringFailure).toEqual([])
  expect(result.retried).toMatchObject({
    id: result.id, deliveryStatus: 'dispatched', driverName: 'Ali',
    deliveryFee: '0.750', deliveryDecisionRevision: 1,
  })
  expect(result.replay).toEqual(result.retried)
  expect(result.afterRetry).toEqual([{ delivery_status: 'dispatched', driver_name: 'Ali' }])
  expect(result.processorCalls).toHaveLength(1)
  expect(result.processorCalls[0][0]).toStrictEqual({
    tenantId: f.a.tenantId, entityType: 'restaurant-order', action: 'updated',
    id: result.id, branchIds: [f.a1.branchId], data: undefined,
  })
  expect(result.mockPubCalls).toBe(0)
  expect(result.notificationEvents).toEqual([[f.a.tenantId, 'delivery_dispatched']])
})

let permissionsDirty = false

afterEach(async () => {
  if (!permissionsDirty) return
  permissionsDirty = false
  await pg.query("update users set role='owner' where tenant_id=$1 and id=$2", [f.a.tenantId, f.cashier])
  await pg.query('delete from role_permission_overrides where tenant_id=$1', [f.a.tenantId])
  invalidatePermissionCache(f.a.tenantId)
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
})

function listOrders(params: Record<string, string | number>) {
  const search = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
  return GET(new NextRequest('http://localhost/api/restaurant-orders?' + search.toString()))
}

function dispatchBoard(params: Record<string, string | number>) {
  return listOrders({ dispatch: 'true', ...params })
}

async function setSessionUser(user: {
  id: string
  tenantId: string
  tenantSlug: string
  role: string
  mode: 'company' | 'scoped'
}) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      ...user,
      customRoleId: null,
      businessType: 'restaurant',
      isOwner: user.role === 'owner',
    },
  })
}

async function asRole(role: string, overrides: Array<[string, string, boolean]> = []) {
  permissionsDirty = true
  await pg.query('update users set role=$1 where tenant_id=$2 and id=$3', [role, f.a.tenantId, f.cashier])
  await pg.query('delete from role_permission_overrides where tenant_id=$1', [f.a.tenantId])
  for (const [targetRole, permissionKey, isGranted] of overrides) {
    await pg.query(
      'insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,$2,$3,$4)',
      [f.a.tenantId, targetRole, permissionKey, isGranted],
    )
  }
  invalidatePermissionCache(f.a.tenantId)
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
  await setSessionUser({
    id: f.cashier,
    tenantId: f.a.tenantId,
    tenantSlug: 'kitchen-a',
    role,
    mode: 'company',
  })
}

async function setOrderNo(id: string, orderNo: string, tenantId = f.a.tenantId) {
  await pg.query(
    'update restaurant_orders set order_no=$1 where tenant_id=$2 and id=$3',
    [orderNo, tenantId, id],
  )
  expect(orderNo).not.toBe(id)
  return orderNo
}

function uniquePrefix() {
  return 'DSP-' + crypto.randomUUID().slice(0, 8)
}

async function insertManualOrder(options: {
  tenantId: string
  branchId: string
  createdBy: string
  orderNo: string
  fee: string
  address: string
  phone: string
  driverName?: string | null
  driverPhone?: string | null
}) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_orders
       (id,tenant_id,branch_id,order_no,order_type,status,subtotal,total,
        delivery_policy_state,delivery_accepted_at,delivery_decision_revision,
        delivery_fee,delivery_status,delivery_address,delivery_phone,
        driver_name,driver_phone,created_by)
     values ($1,$2,$3,$4,'delivery','open',6,6,'manual',now(),1,$5,'pending',$6,$7,$8,$9,$10)`,
    [
      id,
      options.tenantId,
      options.branchId,
      options.orderNo,
      options.fee,
      options.address,
      options.phone,
      options.driverName ?? null,
      options.driverPhone ?? null,
      options.createdBy,
    ],
  )
  expect(options.orderNo).not.toBe(id)
  return id
}

async function insertTakeawayOrder(orderNo: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_orders
       (id,tenant_id,branch_id,order_no,order_type,status,subtotal,total,created_by)
     values ($1,$2,$3,$4,'takeaway','open',6,6,$5)`,
    [id, f.a.tenantId, f.a1.branchId, orderNo, f.cashier],
  )
  expect(orderNo).not.toBe(id)
  return id
}

async function createAcceptedFreeOrder(orderNo: string) {
  await pg.query(
    'update restaurant_delivery_areas set free_delivery_from=6.000 where tenant_id=$1 and id=$2',
    [f.a.tenantId, destination.areaId],
  )
  try {
    const order = await delivery()
    const saved = await read(await decide(order))
    await setOrderNo(order.restaurantOrderId, orderNo)
    const confirmation = {
      schemaVersion: 1,
      draftKey: crypto.randomUUID(),
      orderId: order.restaurantOrderId,
      orderNo,
      outcome: 'CONFIRMED',
      kitchen: {
        state: 'sent',
        batchId: crypto.randomUUID(),
        sentQuantity: 1,
        lines: [],
      },
    }
    await pg.query(
      'update restaurant_orders set delivery_draft_confirmation=$1::jsonb where tenant_id=$2 and id=$3',
      [JSON.stringify(confirmation), f.a.tenantId, order.restaurantOrderId],
    )
    return { id: order.restaurantOrderId, updatedAt: saved.updatedAt as string, deliveryFee: saved.deliveryFee as string }
  } finally {
    await pg.query(
      'update restaurant_delivery_areas set free_delivery_from=null where tenant_id=$1 and id=$2',
      [f.a.tenantId, destination.areaId],
    )
  }
}

async function createAcceptedExceptionOrder(orderNo: string, reason: string) {
  const draft = await delivery()
  const quoted = await read(
    await quoteDelivery(request('restaurant-orders/delivery-quote', 'POST', {
      orderId: draft.restaurantOrderId,
      destination,
    })),
  )
  const confirmed = await read(
    await confirmDelivery(
      request('restaurant-orders/' + draft.restaurantOrderId + '/confirm-delivery', 'POST', {
        expectedUpdatedAt: draft.expectedUpdatedAt,
        destination,
        quotationFingerprint: quoted.quoteFingerprint,
        reviewedDeliveryFee: '0.250',
        exception: {
          types: ['FEE_CHANGE'],
          reason,
          newFee: '0.250',
        },
      }),
      { params: Promise.resolve({ id: draft.restaurantOrderId }) },
    ),
  )
  await setOrderNo(draft.restaurantOrderId, orderNo)
  return { id: draft.restaurantOrderId, updatedAt: confirmed.updatedAt as string }
}

it('lists eligible deliveries with approved projections, excludes drafts and non-deliveries, searches by orderNo, paginates totals, and keeps terminal history read-only', async () => {
  const prefix = uniquePrefix()
  const auditReason = 'Private dispatch recovery note ' + prefix
  const eta = '2026-12-20T20:30:00.000Z'

  const dispatchedOrder = await accepted()
  const dispatchedOrderNo = await setOrderNo(dispatchedOrder.restaurantOrderId, prefix + '-ACC')
  const dispatchedSaved = await read(await update(dispatchedOrder.restaurantOrderId, dispatchedOrder.expectedUpdatedAt, {
    deliveryStatus: 'dispatched',
    driverName: 'Ali',
    driverPhone: '00112233',
    estimatedDeliveryTime: eta,
  }))

  const freeOrder = await createAcceptedFreeOrder(prefix + '-FREE')
  expect(freeOrder.deliveryFee).toBe('0.000')

  const exceptionOrder = await createAcceptedExceptionOrder(prefix + '-EXC', auditReason)
  const auditRows = await pg.query<{ metadata: { reason?: string } }>(
    `select metadata from activity_logs
       where tenant_id=$1 and entity_type='restaurant_order' and entity_id=$2
         and metadata->>'operation'='delivery.exception'`,
    [f.a.tenantId, exceptionOrder.id],
  )
  expect(auditRows.rows).toHaveLength(1)
  expect(auditRows.rows[0].metadata.reason).toBe(auditReason)

  const manualId = await insertManualOrder({
    tenantId: f.a.tenantId,
    branchId: f.a1.branchId,
    createdBy: f.cashier,
    orderNo: prefix + '-MAN',
    fee: '0.500',
    address: 'Manual St 9',
    phone: '00998877',
    driverName: 'Sami',
    driverPhone: '55443322',
  })

  const historicalOrder = await delivery('historical', '0.500')
  await setOrderNo(historicalOrder.restaurantOrderId, prefix + '-HIS')

  const cancelledOrder = await accepted()
  await setOrderNo(cancelledOrder.restaurantOrderId, prefix + '-CAN')
  await pg.query(
    "update restaurant_orders set status='cancelled' where tenant_id=$1 and id=$2",
    [f.a.tenantId, cancelledOrder.restaurantOrderId],
  )

  const deliveredOrder = await accepted()
  await setOrderNo(deliveredOrder.restaurantOrderId, prefix + '-DEL')
  const deliveredProgress = await advanceOrderToTerminal(deliveredOrder, 'delivered')

  // Negative controls sharing the same orderNo prefix must stay off the dispatch board and out of total.
  const draftOrder = await delivery('draft')
  await setOrderNo(draftOrder.restaurantOrderId, prefix + '-DRF')
  const unclassifiedOrder = await delivery('unclassified', '0.500')
  await setOrderNo(unclassifiedOrder.restaurantOrderId, prefix + '-UNC')
  const takeawayId = await insertTakeawayOrder(prefix + '-TAK')

  const expectedIds = [
    dispatchedOrder.restaurantOrderId,
    freeOrder.id,
    exceptionOrder.id,
    manualId,
    historicalOrder.restaurantOrderId,
    cancelledOrder.restaurantOrderId,
    deliveredOrder.restaurantOrderId,
  ]

  // Search matches orderNo, never the order UUID when orderNo differs from id.
  expect(await read(await dispatchBoard({ search: dispatchedOrder.restaurantOrderId }))).toMatchObject({
    data: [],
    pagination: { total: 0 },
  })
  const byOrderNo = await read(await dispatchBoard({ search: dispatchedOrderNo }))
  expect(byOrderNo.pagination.total).toBe(1)
  expect(byOrderNo.data).toHaveLength(1)
  expect(byOrderNo.data[0].id).toBe(dispatchedOrder.restaurantOrderId)

  // Pagination totals reflect eligible deliveries only across pages with no duplicates.
  const collected: Record<string, unknown>[] = []
  for (const page of [1, 2, 3]) {
    const board = await read(await dispatchBoard({ search: prefix, page, pageSize: 3 }))
    expect(board.pagination).toEqual({
      page,
      pageSize: 3,
      total: expectedIds.length,
      totalPages: 3,
    })
    collected.push(...board.data)
  }
  const returnedIds = collected.map(row => row.id as string)
  expect(new Set(returnedIds).size).toBe(expectedIds.length)
  expect([...returnedIds].sort()).toEqual([...expectedIds].sort())
  for (const excludedId of [draftOrder.restaurantOrderId, unclassifiedOrder.restaurantOrderId, takeawayId]) {
    expect(returnedIds).not.toContain(excludedId)
  }

  // Approved projection: fee, address, area/driver fields, never decision internals or audit reasons.
  const byId = new Map(collected.map(row => [row.id as string, row]))
  for (const row of collected) {
    expect(row).not.toHaveProperty('deliveryDecision')
    expect(row).not.toHaveProperty('deliveryDraftConfirmation')
    expect(JSON.stringify(row)).not.toContain(auditReason)
  }

  expect(byId.get(dispatchedOrder.restaurantOrderId)).toMatchObject({
    id: dispatchedOrder.restaurantOrderId,
    orderNo: dispatchedOrderNo,
    deliveryStatus: 'dispatched',
    driverName: 'Ali',
    driverPhone: '00112233',
    estimatedDeliveryTime: dispatchedSaved.estimatedDeliveryTime,
    deliveryTerms: {
      state: 'accepted',
      policyMode: 'governed',
      areaNameAr: 'السالمية',
      areaNameEn: 'Salmiya',
      address: destination.address,
      phone: destination.phone,
      deliveryFee: '0.750',
    },
  })
  expect(byId.get(freeOrder.id)).toMatchObject({
    id: freeOrder.id,
    deliveryStatus: 'pending',
    deliveryTerms: {
      state: 'accepted',
      policyMode: 'governed',
      areaNameEn: 'Salmiya',
      address: destination.address,
      phone: destination.phone,
      deliveryFee: '0.000',
    },
  })
  expect(byId.get(exceptionOrder.id)).toMatchObject({
    id: exceptionOrder.id,
    deliveryStatus: 'pending',
    deliveryTerms: {
      state: 'accepted',
      policyMode: 'governed',
      areaNameEn: 'Salmiya',
      address: destination.address,
      phone: destination.phone,
      deliveryFee: '0.250',
      exceptions: [{ types: ['FEE_CHANGE'], previousFee: '0.750', newFee: '0.250' }],
    },
  })
  expect(byId.get(manualId)).toMatchObject({
    id: manualId,
    deliveryStatus: 'pending',
    driverName: 'Sami',
    driverPhone: '55443322',
    deliveryTerms: {
      state: 'manual',
      policyMode: 'manual',
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
      address: 'Manual St 9',
      phone: '00998877',
      deliveryFee: '0.500',
    },
  })
  expect(byId.get(historicalOrder.restaurantOrderId)).toMatchObject({
    id: historicalOrder.restaurantOrderId,
    deliveryStatus: 'pending',
    deliveryAddress: 'Block 2',
    deliveryPhone: '00123456',
    deliveryFee: '0.500',
    deliveryTerms: null,
  })
  expect(byId.get(cancelledOrder.restaurantOrderId)).toMatchObject({
    id: cancelledOrder.restaurantOrderId,
    status: 'cancelled',
    deliveryStatus: 'pending',
  })
  const deliveredRow = byId.get(deliveredOrder.restaurantOrderId)!
  expect(deliveredRow).toMatchObject({
    id: deliveredOrder.restaurantOrderId,
    deliveryStatus: 'delivered',
    driverName: 'Ali',
  })
  expect(deliveredRow.actualDeliveryTime).toBeTruthy()

  // Cancelled and terminal history stay visible on the board and reject dispatch edits.
  expect((await update(cancelledOrder.restaurantOrderId, cancelledOrder.expectedUpdatedAt, {
    deliveryStatus: 'dispatched',
    driverName: 'Late',
  })).status).toBe(409)
  expect((await pg.query<{ delivery_status: string; driver_name: string | null }>(
    'select delivery_status,driver_name from restaurant_orders where tenant_id=$1 and id=$2',
    [f.a.tenantId, cancelledOrder.restaurantOrderId],
  )).rows).toEqual([{ delivery_status: 'pending', driver_name: null }])

  expect((await update(deliveredOrder.restaurantOrderId, deliveredProgress.version, {
    deliveryStatus: 'dispatched',
    driverName: 'Late',
  })).status).toBe(409)
  expect((await pg.query<{ delivery_status: string; driver_name: string | null }>(
    'select delivery_status,driver_name from restaurant_orders where tenant_id=$1 and id=$2',
    [f.a.tenantId, deliveredOrder.restaurantOrderId],
  )).rows).toEqual([{ delivery_status: 'delivered', driver_name: 'Ali' }])
})

it('scopes the dispatch board, count and dispatch mutation to the order tenant and branch', async () => {
  const prefix = uniquePrefix()
  const a1Order = await accepted()
  const a1OrderNo = await setOrderNo(a1Order.restaurantOrderId, prefix + '-A1')
  const a1Draft = await delivery('draft')
  await setOrderNo(a1Draft.restaurantOrderId, prefix + '-A1DRF')
  const a2OrderId = await insertManualOrder({
    tenantId: f.a.tenantId,
    branchId: f.a2.branchId,
    createdBy: f.cashier,
    orderNo: prefix + '-A2',
    fee: '0.750',
    address: 'Branch A2 St',
    phone: '00223344',
  })
  const b1OrderId = await insertManualOrder({
    tenantId: f.b.tenantId,
    branchId: f.b1.branchId,
    createdBy: f.foreign,
    orderNo: prefix + '-B1',
    fee: '0.900',
    address: 'Tenant B St',
    phone: '00334455',
  })

  mockPublication.mockClear()
  jest.mocked(triggerNotification).mockClear()

  const a1Single = await read(await dispatchBoard({ search: a1OrderNo }))
  expect(a1Single.pagination.total).toBe(1)
  expect(a1Single.data[0].id).toBe(a1Order.restaurantOrderId)

  const tenantABoard = await read(await dispatchBoard({ search: prefix }))
  expect(tenantABoard.pagination.total).toBe(2)
  expect(tenantABoard.data.map((row: { id: string }) => row.id).sort()).toEqual([a1Order.restaurantOrderId, a2OrderId].sort())

  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
  for (const scenario of [
    {
      user: { id: f.otherBranch, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a', role: 'manager', mode: 'scoped' as const },
      expectedPrefixId: a2OrderId,
    },
    {
      user: { id: f.foreign, tenantId: f.b.tenantId, tenantSlug: 'kitchen-b', role: 'owner', mode: 'company' as const },
      expectedPrefixId: b1OrderId,
    },
  ]) {
    await setSessionUser(scenario.user)
    expect(await read(await dispatchBoard({ search: a1OrderNo }))).toMatchObject({ data: [], pagination: { total: 0 } })
    const scopedBoard = await read(await dispatchBoard({ search: prefix }))
    expect(scopedBoard.pagination.total).toBe(1)
    expect(scopedBoard.data.map((row: { id: string }) => row.id)).toEqual([scenario.expectedPrefixId])
    expect((await update(a1Order.restaurantOrderId, a1Order.expectedUpdatedAt, { deliveryStatus: 'dispatched' })).status).toBe(404)
  }

  expect(mockPublication).not.toHaveBeenCalled()
  expect(triggerNotification).not.toHaveBeenCalled()
})

it('enforces effective dispatch permissions on dispatch=true while preserving draft visibility on ordinary orderType=delivery', async () => {
  const prefix = uniquePrefix()
  const acceptedOrder = await accepted()
  await setOrderNo(acceptedOrder.restaurantOrderId, prefix + '-ACC')
  const draftOrder = await delivery('draft')
  await setOrderNo(draftOrder.restaurantOrderId, prefix + '-DRF')
  const takeawayId = await insertTakeawayOrder(prefix + '-TAK')

  // Authorized dispatch roles succeed even without takeRestaurantOrders.
  const authorizedRoles: Array<[string, Array<[string, string, boolean]>]> = [
    ['chef', [['chef', 'manageRestaurantOrders', true], ['chef', 'takeRestaurantOrders', false]]],
    ['manager', []],
    ['manager', [['manager', 'takeRestaurantOrders', false]]],
    ['owner', []],
  ]
  for (const [role, overrides] of authorizedRoles) {
    await asRole(role, overrides)
    const board = await read(await dispatchBoard({ search: prefix }))
    expect(board.pagination.total).toBe(1)
    expect(board.data.map((row: { id: string }) => row.id)).toEqual([acceptedOrder.restaurantOrderId])
    expect(board.data[0]).not.toHaveProperty('deliveryDecision')
    expect(board.data[0]).not.toHaveProperty('deliveryDraftConfirmation')
  }

  // Cashier without manageRestaurantOrders is denied dispatch=true, yet still reads draft deliveries on normal Orders.
  await asRole('cashier')
  expect((await dispatchBoard({ search: prefix })).status).toBe(403)
  const ordinary = await read(await listOrders({ orderType: 'delivery', search: prefix }))
  expect(ordinary.pagination.total).toBe(2)
  const ordinaryIds = ordinary.data.map((row: { id: string }) => row.id)
  expect([...ordinaryIds].sort()).toEqual([acceptedOrder.restaurantOrderId, draftOrder.restaurantOrderId].sort())
  expect(ordinaryIds).not.toContain(takeawayId)

  // Chef with manageRestaurantOrders revoked is denied dispatch=true.
  await asRole('chef', [['chef', 'manageRestaurantOrders', false]])
  expect((await dispatchBoard({ search: prefix })).status).toBe(403)

  // Waiter and non-delivery roles remain refused even with manageRestaurantOrders.
  const disallowedRoles: Array<[string, Array<[string, string, boolean]>]> = [
    ['waiter', []],
    ['sales_manager', [['sales_manager', 'manageRestaurantOrders', true], ['sales_manager', 'takeRestaurantOrders', true]]],
  ]
  for (const [role, overrides] of disallowedRoles) {
    await asRole(role, overrides)
    const denied = await dispatchBoard({ search: prefix })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  }
})

interface CommercialTermsRow {
  delivery_policy_state: string | null
  delivery_fee: string | null
  delivery_base_fee: string | null
  delivery_ordinary_fee: string | null
  delivery_eligible_amount: string | null
  delivery_minimum_order: string | null
  delivery_free_from: string | null
  delivery_decision_revision: number
  delivery_policy_revision: number | null
  delivery_area_id: string | null
  delivery_area_name: string | null
  delivery_address: string | null
  delivery_phone: string | null
  delivery_notes: string | null
  delivery_accepted_at: Date | null
  delivery_decision: Record<string, unknown> | null
  subtotal: string
  discount_amount: string
  tax_amount: string
  total: string
}

interface DriverStateRow {
  delivery_status: string
  driver_name: string | null
  driver_phone: string | null
  estimated_delivery_time: Date | null
  actual_delivery_time: Date | null
  updated_at: Date
}

async function readCommercialTerms(id: string): Promise<CommercialTermsRow> {
  const { rows } = await pg.query<CommercialTermsRow>(
    `select delivery_policy_state, delivery_fee, delivery_base_fee, delivery_ordinary_fee,
            delivery_eligible_amount, delivery_minimum_order, delivery_free_from,
            delivery_decision_revision, delivery_policy_revision, delivery_area_id,
            delivery_area_name, delivery_address, delivery_phone, delivery_notes,
            delivery_accepted_at, delivery_decision, subtotal, discount_amount, tax_amount, total
       from restaurant_orders where tenant_id=$1 and id=$2`,
    [f.a.tenantId, id],
  )
  expect(rows).toHaveLength(1)
  return rows[0]
}

async function readDriverState(id: string): Promise<DriverStateRow> {
  const { rows } = await pg.query<DriverStateRow>(
    `select delivery_status, driver_name, driver_phone,
            estimated_delivery_time AT TIME ZONE 'UTC' AS estimated_delivery_time,
            actual_delivery_time AT TIME ZONE 'UTC' AS actual_delivery_time,
            updated_at AT TIME ZONE 'UTC' AS updated_at
       from restaurant_orders where tenant_id=$1 and id=$2`,
    [f.a.tenantId, id],
  )
  expect(rows).toHaveLength(1)
  return rows[0]
}

function expectSingleScopedOrderBroadcast(processor: jest.Mock, id: string) {
  expect(processor).toHaveBeenCalledTimes(1)
  expect(processor.mock.calls[0][0]).toStrictEqual({
    tenantId: f.a.tenantId, entityType: 'restaurant-order', action: 'updated',
    id, branchIds: [f.a1.branchId], data: undefined,
  })
  expect(mockPublication).not.toHaveBeenCalled()
}

it('updates driver details without status on a pending accepted delivery, preserves terms and exact ETA ISO, replays idempotently, and refuses stale keys and authority loss', async () => {
  const order = await accepted()
  const id = order.restaurantOrderId
  const termsBefore = await readCommercialTerms(id)
  const eta = '2026-12-20T20:30:00.000Z'
  const fields = { driverName: 'Ali', driverPhone: '00112233', estimatedDeliveryTime: eta }
  const key = crypto.randomUUID()
  const send = () => update(id, order.expectedUpdatedAt, fields, key)

  await withRealBroadcast(async processor => {
    const saved = await read(await send())
    expect(saved).toMatchObject({
      id,
      deliveryStatus: 'pending',
      driverName: 'Ali',
      driverPhone: '00112233',
      estimatedDeliveryTime: eta,
      actualDeliveryTime: null,
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryAreaId: destination.areaId,
      deliveryAreaName: 'Salmiya',
      deliveryAddress: destination.address,
      deliveryPhone: destination.phone,
    })
    expect(saved.estimatedDeliveryTime).toBe(eta)
    expect(await readCommercialTerms(id)).toStrictEqual(termsBefore)
    const afterSave = await readDriverState(id)
    expect(afterSave).toMatchObject({
      delivery_status: 'pending',
      driver_name: 'Ali',
      driver_phone: '00112233',
      actual_delivery_time: null,
    })
    expect(afterSave.estimated_delivery_time?.toISOString()).toBe(saved.estimatedDeliveryTime)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    const replayRes = await send()
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(saved)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    const staleRes = await update(id, order.expectedUpdatedAt, {
      driverName: 'Stale Driver',
      driverPhone: '99990000',
      estimatedDeliveryTime: '2026-12-20T20:45:00.000Z',
    })
    expect(staleRes.status).toBe(409)
    const afterStale = await readDriverState(id)
    expect(afterStale).toMatchObject({
      delivery_status: 'pending',
      driver_name: 'Ali',
      driver_phone: '00112233',
      actual_delivery_time: null,
    })
    expect(afterStale.updated_at.toISOString()).toBe(saved.updatedAt)
    expect(afterStale.estimated_delivery_time?.toISOString()).toBe(saved.estimatedDeliveryTime)
    expect(await readCommercialTerms(id)).toStrictEqual(termsBefore)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    for (const [role, overrides] of [
      ['waiter', []],
      ['manager', [['manager', 'manageRestaurantOrders', false]]],
    ] as Array<[string, Array<[string, string, boolean]>]>) {
      await asRole(role, overrides)
      const denied = await send()
      expect(denied.status).toBe(403)
      expect(denied.headers.get('Idempotent-Replay')).not.toBe('true')
      const deniedBody = await denied.json()
      expect(deniedBody).not.toHaveProperty('driverName')
      expect(deniedBody).not.toHaveProperty('driverPhone')
      expect(deniedBody).not.toHaveProperty('estimatedDeliveryTime')
    }
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()
  })
})

it('updates driver details without status on dispatched and in_transit deliveries without emitting customer notifications', async () => {
  const order = await accepted()
  const id = order.restaurantOrderId
  const termsBefore = await readCommercialTerms(id)
  const dispatchedEta = '2026-12-20T20:30:00.000Z'
  const transitEta = '2026-12-20T20:45:00.000Z'

  await withRealBroadcast(async processor => {
    const dispatched = await read(await update(id, order.expectedUpdatedAt, {
      deliveryStatus: 'dispatched',
      driverName: 'Ali',
    }))
    processor.mockClear()
    mockPublication.mockClear()
    jest.mocked(triggerNotification).mockClear()

    const dispatchedKey = crypto.randomUUID()
    const sendDispatchedDriver = () => update(id, dispatched.updatedAt, {
      driverName: 'Omar',
      driverPhone: '11223344',
      estimatedDeliveryTime: dispatchedEta,
    }, dispatchedKey)

    const dispatchedSaved = await read(await sendDispatchedDriver())
    expect(dispatchedSaved).toMatchObject({
      id,
      deliveryStatus: 'dispatched',
      driverName: 'Omar',
      driverPhone: '11223344',
      estimatedDeliveryTime: dispatchedEta,
      actualDeliveryTime: null,
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
    })
    expect(dispatchedSaved.estimatedDeliveryTime).toBe(dispatchedEta)
    expect(await readCommercialTerms(id)).toStrictEqual(termsBefore)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    const dispatchedReplay = await sendDispatchedDriver()
    expect(dispatchedReplay.status).toBe(200)
    expect(dispatchedReplay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await dispatchedReplay.json()).toEqual(dispatchedSaved)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    expect((await update(id, dispatched.updatedAt, {
      driverName: 'Stale Omar',
    })).status).toBe(409)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    const inTransit = await read(await update(id, dispatchedSaved.updatedAt, {
      deliveryStatus: 'in_transit',
    }))
    expect(inTransit).toMatchObject({ deliveryStatus: 'in_transit', driverName: 'Omar' })
    processor.mockClear()
    mockPublication.mockClear()
    jest.mocked(triggerNotification).mockClear()

    const transitKey = crypto.randomUUID()
    const sendTransitDriver = () => update(id, inTransit.updatedAt, {
      driverPhone: '55667788',
      estimatedDeliveryTime: transitEta,
    }, transitKey)

    const transitSaved = await read(await sendTransitDriver())
    expect(transitSaved).toMatchObject({
      id,
      deliveryStatus: 'in_transit',
      driverName: 'Omar',
      driverPhone: '55667788',
      estimatedDeliveryTime: transitEta,
      actualDeliveryTime: null,
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
    })
    expect(transitSaved.estimatedDeliveryTime).toBe(transitEta)
    expect(await readCommercialTerms(id)).toStrictEqual(termsBefore)
    const afterTransit = await readDriverState(id)
    expect(afterTransit).toMatchObject({
      delivery_status: 'in_transit',
      driver_name: 'Omar',
      driver_phone: '55667788',
      actual_delivery_time: null,
    })
    expect(afterTransit.estimated_delivery_time?.toISOString()).toBe(transitSaved.estimatedDeliveryTime)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    const transitReplay = await sendTransitDriver()
    expect(transitReplay.status).toBe(200)
    expect(transitReplay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await transitReplay.json()).toEqual(transitSaved)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()

    expect((await update(id, inTransit.updatedAt, {
      driverPhone: '99887766',
    })).status).toBe(409)
    const afterStaleTransit = await readDriverState(id)
    expect(afterStaleTransit).toMatchObject({
      delivery_status: 'in_transit',
      driver_name: 'Omar',
      driver_phone: '55667788',
      actual_delivery_time: null,
    })
    expect(afterStaleTransit.updated_at.toISOString()).toBe(transitSaved.updatedAt)
    expectSingleScopedOrderBroadcast(processor, id)
    expect(triggerNotification).not.toHaveBeenCalled()
  })
})

it('refuses invalid ETA on driver-only and dispatch updates without mutating the order or emitting effects', async () => {
  const order = await accepted()
  const id = order.restaurantOrderId
  const before = await readDriverState(id)
  const termsBefore = await readCommercialTerms(id)

  await withRealBroadcast(async processor => {
    expect((await update(id, order.expectedUpdatedAt, {
      driverName: 'Ali',
      driverPhone: '00112233',
      estimatedDeliveryTime: 'invalid',
    })).status).toBe(400)
    expect((await update(id, order.expectedUpdatedAt, {
      deliveryStatus: 'dispatched',
      driverName: 'Ali',
      driverPhone: '00112233',
      estimatedDeliveryTime: 'invalid',
    })).status).toBe(400)

    const after = await readDriverState(id)
    expect(after).toMatchObject({
      delivery_status: 'pending',
      driver_name: null,
      driver_phone: null,
      estimated_delivery_time: null,
      actual_delivery_time: null,
    })
    expect(after.updated_at.toISOString()).toBe(before.updated_at.toISOString())
    expect(await readCommercialTerms(id)).toStrictEqual(termsBefore)
    expect(processor).not.toHaveBeenCalled()
    expect(mockPublication).not.toHaveBeenCalled()
    expect(triggerNotification).not.toHaveBeenCalled()
  })
})

it.each(['delivered', 'failed'])('rejects reopening transitions and driver-only edits after %s is terminal even when the area is inactive', async terminal => {
  const order = await accepted()
  const { id, version } = await advanceOrderToTerminal(order, terminal)
  const driverBefore = await readDriverState(id)
  const termsBefore = await readCommercialTerms(id)

  await pg.query(
    'update restaurant_delivery_areas set is_active=false where tenant_id=$1 and id=$2',
    [f.a.tenantId, destination.areaId],
  )
  try {
    await withRealBroadcast(async processor => {
      expect((await update(id, version, { deliveryStatus: 'dispatched' })).status).toBe(409)
      expect((await update(id, version, {
        driverName: 'Late edit',
        driverPhone: '99999999',
        estimatedDeliveryTime: '2026-12-20T21:00:00.000Z',
      })).status).toBe(409)

      const driverAfter = await readDriverState(id)
      expect(driverAfter).toMatchObject({
        delivery_status: driverBefore.delivery_status,
        driver_name: driverBefore.driver_name,
        driver_phone: driverBefore.driver_phone,
        estimated_delivery_time: null,
      })
      expect(driverAfter.actual_delivery_time?.toISOString() ?? null)
        .toBe(driverBefore.actual_delivery_time?.toISOString() ?? null)
      expect(driverAfter.updated_at.toISOString()).toBe(driverBefore.updated_at.toISOString())
      expect(await readCommercialTerms(id)).toStrictEqual(termsBefore)
      expect(processor).not.toHaveBeenCalled()
      expect(mockPublication).not.toHaveBeenCalled()
      expect(triggerNotification).not.toHaveBeenCalled()
    })
  } finally {
    await pg.query(
      'update restaurant_delivery_areas set is_active=true where tenant_id=$1 and id=$2',
      [f.a.tenantId, destination.areaId],
    )
  }
})
