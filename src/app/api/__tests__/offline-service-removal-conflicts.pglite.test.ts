/** @jest-environment node */
import 'fake-indexeddb/auto'
import '@/lib/db/test-support/offline-cash'
import { NextRequest } from 'next/server'
import { setup, login, call, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { GET as actionsList } from '@/app/api/pos/offline/actions/route'
import { POST as challenge } from '@/app/api/pos/offline/challenges/route'
import { POST as syncRoute } from '@/app/api/pos/offline/sync/route'
import { POST as splitRoute } from '@/app/api/restaurant-orders/[id]/split/route'
import { partitionKey } from '@/lib/pos/offline/crypto'
import { accept, restore, type LocalBill, type LocalLine, type QueueContext } from '@/lib/pos/offline/queue'
import { syncOnce } from '@/lib/pos/offline/sync'
import { billEvidenceDigest, billEvidenceFromBill, parseOfflineServicePolicy } from '@/lib/pos/offline/service-evidence'

async function serviceCommands() {
  const f0 = await setup()
  await f0.pg.query('update tenants set service_charge_enabled=true, service_charge_rate_bps=1000, service_charge_revision=1, service_charge_updated_at=now() where id=$1', [f0.a.tenantId])
  return commandsFor(f0)
}
type Fixture = Awaited<ReturnType<typeof serviceCommands>>

const originalFetch = global.fetch
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
afterEach(() => {
  global.fetch = originalFetch
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

async function createTable(f: Fixture) {
  const id = crypto.randomUUID()
  await f.pg.query('insert into restaurant_tables(id,tenant_id,name) values ($1,$2,$3)', [id, f.a.tenantId, 'T-' + id.slice(0, 8)])
  return id
}

async function createLocalBill(f: Fixture, db: IDBDatabase, q: QueueContext, quantity = 8) {
  const tableId = await createTable(f)
  const line: LocalLine = { id: crypto.randomUUID(), itemId: f.line.itemId, itemName: 'Hummus', quantity, unitPrice: f.line.unitPrice }
  const bill: LocalBill = { clientOrderId: crypto.randomUUID(), localRevision: 0, orderType: 'dine_in', tableId, items: [line] }
  const saved = await accept(db, q, bill, 'order.create', { orderType: 'dine_in', tableId, items: [line] })
  return { bill, line, saved, tableId }
}

async function syncRounds(db: IDBDatabase, q: QueueContext, rounds = 2) {
  for (let i = 0; i < rounds; i++) await syncOnce(db, q, new AbortController().signal)
}

function connectClient(q: QueueContext) {
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => JSON.stringify(partitionKey(q.scope)) }, configurable: true })
  global.fetch = async (path, init) => {
    if (path === '/api/auth/session') return Response.json({ user: { id: q.scope.userId, tenantId: q.scope.tenantId } })
    const url = String(path)
    if (url.includes('/actions?')) return actionsList(new Request(origin + url, { headers: { host: new URL(origin).host } }))
    const body = JSON.parse(String(init?.body)) as object
    if (url.endsWith('/challenges')) return call(challenge, body)
    return call(syncRoute, body)
  }
}

async function registerClient(f: Fixture) {
  const { db, q: local } = await localRegister()
  const { openingId, warehouseId, membershipId, ...scope } = f.scope
  const { installationId, grantId } = f
  const { snapshotId, evidence } = f.make()
  const signingKey = await crypto.subtle.importKey('jwk', f.key.privateKey.export({ format: 'jwk' }), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const [item] = (await f.pg.query<{ name: string }>('update items set track_stock=false where tenant_id=$1 and id=$2 returning name', [scope.tenantId, f.line.itemId])).rows
  const [device] = (await f.pg.query<{ receipt_prefix: string }>('select receipt_prefix from pos_offline_devices where tenant_id=$1 and id=$2', [scope.tenantId, f.deviceId])).rows
  const q: QueueContext = {
    ...local,
    allowedActions: [...local.allowedActions, 'line.add', 'line.update', 'service.remove'],
    snapshotId, evidence, scope, openingId, warehouseId, membershipId, installationId, grantId,
    grant: f.token, signingKey, cashEnabled: true, receiptPrefix: device.receipt_prefix,
    recovery: f.rsa.publicKey.export({ format: 'jwk' }), recoveryId: 'archive',
    service: parseOfflineServicePolicy(f.content.servicePolicy),
  }
  const tx = db.transaction(['installation', 'authority'], 'readwrite')
  tx.objectStore('installation').put({ deviceId: scope.deviceId, counters: { device: 0, receipt: 0 }, revision: 0 }, [scope.tenantId, installationId])
  tx.objectStore('authority').put({ snapshotId }, partitionKey(scope))
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? Error('aborted'))
  })
  connectClient(q)
  return { db, q, item: item.name }
}

async function serverOrderOf(f: Fixture, actionId: string) {
  const [row] = (await f.pg.query<{ id: string; updated_at: string }>(
    "select result->>'id' as id, result->>'updatedAt' as updated_at from pos_offline_actions where tenant_id=$1 and id=$2",
    [f.a.tenantId, actionId],
  )).rows
  if (!row) throw Error('The creation was not confirmed on the server')
  return row
}

async function removalDigest(bill: Pick<LocalBill, 'clientOrderId' | 'orderType' | 'items'>, base = '10.000', rateBps = 1000, revision = '1') {
  return billEvidenceDigest(billEvidenceFromBill(bill, { base, rateBps, policyRevision: revision, currency: 'KWD' }))
}

async function syncedBill(f: Fixture) {
  const client = await registerClient(f)
  const { db, q } = client
  const { saved } = await createLocalBill(f, db, q)
  await syncRounds(db, q)
  const server = await serverOrderOf(f, saved.tail!)
  return { client, saved, server }
}

function removalCommand(f: Fixture, input: {
  sequence: number
  clientOrderId: string
  restaurantOrderId: string
  baseVersion: string
  dependsOn: string[]
  digest: string
}) {
  return f.make(input.sequence, {
    operation: 'service.remove', clientOrderId: input.clientOrderId, restaurantOrderId: input.restaurantOrderId,
    baseVersion: input.baseVersion, dependsOn: input.dependsOn,
    body: {
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
      serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
      localRevision: 1, billEvidenceDigest: input.digest,
    },
  })
}

async function submitRemoval(f: Fixture, input: Parameters<typeof removalCommand>[1]) {
  const command = removalCommand(f, input)
  const response = await submit(command)
  return { command, response }
}

async function grantOverride(pg: Fixture['pg'], input: { role: string; permissionKey: string; isGranted: boolean; tenantId: string }) {
  const id = crypto.randomUUID()
  await pg.query(
    'insert into role_permission_overrides (id, tenant_id, role, custom_role_id, permission_key, is_granted) values ($1,$2,$3,null,$4,$5)',
    [id, input.tenantId, input.role, input.permissionKey, input.isGranted],
  )
  return id
}

function split(orderId: string, body: object) {
  return splitRoute(
    new NextRequest(origin + '/api/restaurant-orders/' + orderId + '/split', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function confirmSplit(bill: { id: string; updatedAt: string }, partCount = 2) {
  const draft = { mode: 'equal', partCount }
  const preview = await split(bill.id, { ...draft, action: 'preview', expectedUpdatedAt: bill.updatedAt })
  expect(preview.status).toBe(200)
  const { previewDigest } = await preview.json() as { previewDigest: string }
  const confirmed = await split(bill.id, { ...draft, action: 'confirm', expectedUpdatedAt: bill.updatedAt, previewDigest })
  expect(confirmed.status).toBe(200)
  return await confirmed.json() as { updatedAt: string }
}

async function insertPartSale(f: Fixture, orderId: string, partNo: number, total: string) {
  const saleId = crypto.randomUUID()
  await f.pg.query(
    `insert into sales (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
       restaurant_order_type, restaurant_part_no, restaurant_part_count, restaurant_part_mode,
       restaurant_allocated_total, restaurant_allocated_tip, restaurant_added_tip,
       restaurant_loyalty_reduction, restaurant_receipt_evidence, status, is_return, total, paid_amount,
       payment_method, created_by)
     values ($1,$2,$3,$4,$5,$6,'dine_in',$7,2,'equal',$8,0,0,0,'{}'::jsonb,'pending',false,$8,'0.000','credit',$9)`,
    [saleId, f.a.tenantId, 'INV-' + saleId, f.scope.branchId, orderId, 'OFF-' + saleId.slice(0, 8), partNo, total, f.cashier],
  )
  return saleId
}

async function insertWholeSale(f: Fixture, orderId: string, input: {
  paidAmount: string
  status: 'pending' | 'partial' | 'completed'
  paymentMethod: 'cash' | 'credit'
  total: string
}) {
  const saleId = crypto.randomUUID()
  await f.pg.query(
    `insert into sales (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
       restaurant_order_type, subtotal, total, paid_amount, status, is_return, payment_method, created_by)
     values ($1,$2,$3,$4,$5,$6,'dine_in',$7,$8,$9,$10,false,$11,$12)`,
    [saleId, f.a.tenantId, 'INV-' + saleId, f.scope.branchId, orderId, 'OFF-' + saleId.slice(0, 8),
      input.total, input.total, input.paidAmount, input.status, input.paymentMethod, f.cashier],
  )
  return saleId
}

async function insertAttempt(f: Fixture, orderId: string, state: string, amount: string) {
  const attemptId = crypto.randomUUID()
  await f.pg.query(
    `insert into pos_payment_attempts
       (id, tenant_id, branch_id, restaurant_order_id, attempt_key, actor, terms, amount, currency, state)
     values ($1,$2,$3,$4,$5,$6,'{}'::jsonb,$7,'KWD',$8)`,
    [attemptId, f.a.tenantId, f.scope.branchId, orderId, crypto.randomUUID(), f.cashier, amount, state],
  )
  return attemptId
}

async function orderRow(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{
    id: string; status: string; total: string; service_amount: string | null; service_rate_bps: number | null;
    service_removed_at: Date | string | null; service_removed_amount: string | null; service_removal_id: string | null;
  }>(
    'select id,status,total,service_amount,service_rate_bps,service_removed_at,service_removed_amount,service_removal_id from restaurant_orders where tenant_id=$1 and client_order_id=$2',
    [f.a.tenantId, clientOrderId],
  )).rows[0]
}

async function actionRow(f: Fixture, actionId: string) {
  return (await f.pg.query<{ state: string; reason_code: string | null; result: Record<string, unknown> | null }>(
    'select state,reason_code,result from pos_offline_actions where tenant_id=$1 and id=$2',
    [f.a.tenantId, actionId],
  )).rows[0]
}

async function reviewRows(f: Fixture, actionId: string) {
  return (await f.pg.query<{ state: string; category: string; reason_code: string | null }>(
    'select state,category,reason_code from pos_offline_reviews where tenant_id=$1 and action_id=$2',
    [f.a.tenantId, actionId],
  )).rows
}

async function removalAuditRows(f: Fixture) {
  return (await f.pg.query<{ user_id: string; metadata: Record<string, unknown> }>(
    "select user_id,metadata from activity_logs where tenant_id=$1 and metadata->>'event'='service_charge_removed' order by created_at",
    [f.a.tenantId],
  )).rows
}

async function removalActionCount(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{ count: string }>(
    'select count(*)::text as count from pos_offline_actions where tenant_id=$1 and client_order_id=$2 and operation=$3',
    [f.a.tenantId, clientOrderId, 'service.remove'],
  )).rows[0].count
}

it('rejects an equal-total version change as SERVICE_CHARGE_BILL_CHANGED with the current evidence', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const digest = await removalDigest(saved)
    const command = removalCommand(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest,
    })
    await f.pg.query(
      "update restaurant_orders set discount_type='fixed', discount_value='1.000', discount_reason='Promo', total='10.000', updated_at=now() where tenant_id=$1 and id=$2",
      [f.a.tenantId, server.id],
    )
    const response = await submit(command)
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_BILL_CHANGED' })
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_BILL_CHANGED',
      attempted: { removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000' },
      current: { serviceAmount: '1.000', total: '10.000', currency: 'KWD' },
    })
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '10.000', service_amount: '1.000', service_removed_amount: null,
    })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('refuses an active unpaid split, then accepts a fresh removal after the split is undone', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const confirmed = await confirmSplit({ id: server.id, updatedAt: server.updated_at })
    const digest = await removalDigest(saved)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest,
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_SPLIT_ACTIVE',
      current: { splitMode: 'equal', serviceAmount: '1.000' },
    })
    expect(await removalAuditRows(f)).toEqual([])

    const undone = await split(server.id, { action: 'undo', expectedUpdatedAt: confirmed.updatedAt })
    expect(undone.status).toBe(200)
    const after = await undone.json() as { updatedAt: string; split: string | null }
    expect(after.split).toBeNull()

    const retry = await submitRemoval(f, {
      sequence: 3, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: after.updatedAt, dependsOn: [saved.tail!], digest,
    })
    expect(retry.response.status).toBe(200)
    await retry.response.json()
    expect(await removalAuditRows(f)).toHaveLength(1)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '10.000', service_amount: '0.000', service_removed_amount: '1.000',
    })
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('2')
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('refuses an issued split with the payment refusal before the split refusal', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const confirmed = await confirmSplit({ id: server.id, updatedAt: server.updated_at })
    const { rows: parts } = await f.pg.query<{ part_no: number }>(
      'select part_no from restaurant_bill_parts where tenant_id=$1 and order_id=$2 order by part_no asc limit 1',
      [f.a.tenantId, server.id],
    )
    const saleId = await insertPartSale(f, server.id, parts[0].part_no, '5.500')
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    const issued = (await f.pg.query<{ id: string; status: string }>(
      'select id,status from sales where tenant_id=$1 and id=$2',
      [f.a.tenantId, saleId],
    )).rows[0]
    expect(issued).toMatchObject({ id: saleId, status: 'pending' })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ service_removed_amount: null })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each([
  { label: 'an invoice on account', paidAmount: '0.000', status: 'pending' as const, paymentMethod: 'credit' as const },
  { label: 'a partial collection', paidAmount: '2.000', status: 'partial' as const, paymentMethod: 'cash' as const },
  { label: 'a completed payment', paidAmount: '11.000', status: 'completed' as const, paymentMethod: 'cash' as const },
])('refuses the removal after $label with SERVICE_CHARGE_PAYMENT_STARTED', async (scenario) => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const saleId = await insertWholeSale(f, server.id, { ...scenario, total: '11.000' })
    if (scenario.status === 'completed') {
      await f.pg.query("update restaurant_orders set status='completed', sale_id=$1, updated_at=now() where tenant_id=$2 and id=$3",
        [saleId, f.a.tenantId, server.id])
    }
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    const sale = (await f.pg.query<{ id: string; status: string; paid_amount: string }>(
      'select id,status,paid_amount from sales where tenant_id=$1 and id=$2',
      [f.a.tenantId, saleId],
    )).rows[0]
    expect(sale).toMatchObject({ id: saleId, status: scenario.status, paid_amount: scenario.paidAmount })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ service_removed_amount: null, service_removal_id: null })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each(['pending', 'review', 'approved'] as const)('refuses the removal while a payment attempt is protected in the %s state', async (state) => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await insertAttempt(f, server.id, state, '11.000')
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'PAYMENT_VERIFICATION_PENDING' })
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'PAYMENT_VERIFICATION_PENDING',
      current: { protectedPayment: true, serviceAmount: '1.000', total: '11.000' },
    })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('refuses the removal while a bill part holds a protected attempt key', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const confirmed = await confirmSplit({ id: server.id, updatedAt: server.updated_at })
    await f.pg.query(
      'update restaurant_bill_parts set pending_attempt_key=$1 where tenant_id=$2 and order_id=$3',
      ['protected-key', f.a.tenantId, server.id],
    )
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ outcome: 'rejected', reason: 'PAYMENT_VERIFICATION_PENDING' })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ service_removed_amount: null })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each(['cancelled', 'closed'] as const)('refuses the removal of a %s bill with SERVICE_CHARGE_BILL_CLOSED', async (status) => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query('update restaurant_orders set status=$1, updated_at=now() where tenant_id=$2 and id=$3',
      [status, f.a.tenantId, server.id])
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_BILL_CLOSED' })
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_BILL_CLOSED',
      current: { status, serviceAmount: '1.000' },
    })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ service_removed_amount: null })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('holds the removal as a conflict when the branch shift is closed', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query("update pos_opening_entries set status='closed' where tenant_id=$1 and branch_id=$2 and status='open'",
      [f.a.tenantId, f.scope.branchId])
    const { command, response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'conflict', reason: 'Shift closed' })
    expect(await reviewRows(f, command.actionId)).toEqual([{ state: 'open', category: 'conflict', reason_code: 'Shift closed' }])
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('hides a stored order type the granted operator may not take without any disclosure', async () => {
  const f = await serviceCommands()
  await f.pg.query("update users set role='waiter', custom_role_id=null where id=$1", [f.cashier])
  await grantOverride(f.pg, { role: 'waiter', permissionKey: 'removeServiceCharge', isGranted: true, tenantId: f.a.tenantId })
  login(f.cashier, f.a.tenantId, 'waiter')
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query("update restaurant_orders set order_type='delivery', table_id=null where tenant_id=$1 and id=$2", [f.a.tenantId, server.id])
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('0')
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('fails closed on a revoked offline grant without recording a command', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query('update pos_offline_grants set revoked_at=now() where tenant_id=$1 and id=$2', [f.a.tenantId, f.grantId])
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(403)
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('0')
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rejects a removal of a bill already removed elsewhere and shows the accepted zero-service state', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const removalId = crypto.randomUUID()
    await f.pg.query(
      'update restaurant_orders set service_removed_at=now(), service_removal_id=$1, service_removed_amount=$2, service_amount=$3, total=$4 where tenant_id=$5 and id=$6',
      [removalId, '1.000', '0.000', '10.000', f.a.tenantId, server.id],
    )
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_ALREADY_REMOVED',
      current: { removed: true, removalId, serviceAmount: '0.000', total: '10.000' },
    })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ service_removal_id: removalId })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('classifies an active split before a changed version so the cashier sees the actionable refusal', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const confirmed = await confirmSplit({ id: server.id, updatedAt: server.updated_at })
    await f.pg.query('update restaurant_orders set updated_at=now() where tenant_id=$1 and id=$2', [f.a.tenantId, server.id])
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('restores the conflicted bill projection through the local sync with the rejection evidence', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query(
      "update restaurant_order_items set unit_price='1.500' where tenant_id=$1 and order_id=$2",
      [f.a.tenantId, server.id],
    )
    await f.pg.query('update restaurant_orders set updated_at=now() where tenant_id=$1 and id=$2', [f.a.tenantId, server.id])
    const removed = await accept(client.db, client.q, saved, 'service.remove', {
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
      serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
      localRevision: saved.localRevision,
      billEvidenceDigest: await removalDigest(saved),
    })
    const removalActionId = removed.tail!
    await syncRounds(client.db, client.q, 2)
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED' })
    const state = await restore(client.db, client.q)
    expect(state.bills.find((row) => row.clientOrderId === saved.clientOrderId)).toMatchObject({
      serviceState: 'removal_conflict', serviceBase: '12.000', serviceAmount: '1.200', total: '13.200',
      serviceRemoval: {
        reason: 'Guest complaint', removedAmount: '1.000',
        rejection: {
          reasonCode: 'SERVICE_CHARGE_BILL_CHANGED', attemptedAmount: '1.000',
          currentService: '1.200', currentTotal: '13.200', currentCurrency: 'KWD',
        },
      },
    })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)
