/** @jest-environment node */
import 'fake-indexeddb/auto'
import '@/lib/db/test-support/offline-cash'
import { insertPendingServicePart } from '@/lib/db/test-support/service-charge-fixture'
import { NextRequest } from 'next/server'
import { setup, login, call, prove, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { GET as actionsList } from '@/app/api/pos/offline/actions/route'
import { POST as challenge } from '@/app/api/pos/offline/challenges/route'
import { POST as syncRoute } from '@/app/api/pos/offline/sync/route'
import { POST as snapshotRoute } from '@/app/api/pos/offline/snapshot/route'
import { POST as splitRoute } from '@/app/api/restaurant-orders/[id]/split/route'
import { POST as removeServiceChargeRoute } from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import { PUT as updateOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { partitionKey } from '@/lib/pos/offline/crypto'
import { accept, restore, type LocalBill, type LocalLine, type QueueContext } from '@/lib/pos/offline/queue'
import { syncOnce } from '@/lib/pos/offline/sync'
import { billEvidenceDigest, billEvidenceFromBill, parseOfflineServicePolicy } from '@/lib/pos/offline/service-evidence'
import { offlineLabels } from '@/lib/pos/offline/labels'
import errorsEn from '../../../../messages/en/errors.json'
import errorsAr from '../../../../messages/ar/errors.json'
import posEn from '../../../../messages/en/pos.json'
import posAr from '../../../../messages/ar/pos.json'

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
  snapshot?: { snapshotId: string; evidence: { prices: string; manifest: string } }
}) {
  return f.make(input.sequence, {
    ...input.snapshot,
    operation: 'service.remove', clientOrderId: input.clientOrderId, restaurantOrderId: input.restaurantOrderId,
    baseVersion: input.baseVersion, dependsOn: input.dependsOn,
    body: {
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
      serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
      localRevision: input.snapshot ? 0 : 1, billEvidenceDigest: input.digest,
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
    split_mode: string | null; updated_at: string;
  }>(
    `select id,status,total,service_amount,service_rate_bps,service_removed_at,service_removed_amount,service_removal_id,split_mode,to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.US') as updated_at from restaurant_orders where tenant_id=$1 and client_order_id=$2`,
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
  return (await f.pg.query<{ id: string; user_id: string; created_at: string; metadata: Record<string, unknown> }>(
    `select id,user_id,to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS.US') as created_at,metadata from activity_logs where tenant_id=$1 and metadata->>'event'='service_charge_removed' order by created_at,id`,
    [f.a.tenantId],
  )).rows
}

function expectActionableReason(code: string, expectedEn: string, expectedAr: string) {
  const en = offlineLabels('en')
  const ar = offlineLabels('ar')
  expect(expectedEn.trim().length).toBeGreaterThan(0)
  expect(expectedAr.trim().length).toBeGreaterThan(0)
  expect(en.reason(code)).toBe(expectedEn)
  expect(en.reason(code)).not.toBe(en.t('review'))
  expect(en.reason(code)).not.toBe(code)
  expect(ar.reason(code)).toBe(expectedAr)
  expect(ar.reason(code)).not.toBe(ar.t('review'))
  expect(ar.reason(code)).not.toBe(code)
}

async function removeOnlineAsManager(f: Fixture, orderId: string, expectedUpdatedAt: string, reason: string) {
  await f.pg.query(
    "update users set role='manager', custom_role_id=null where tenant_id=$1 and id=$2",
    [f.a.tenantId, f.colleague],
  )
  login(f.colleague, f.a.tenantId, 'manager')
  try {
    const response = await removeServiceChargeRoute(
      new NextRequest(origin + '/api/restaurant-orders/' + orderId + '/service-charge/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ expectedUpdatedAt, reason }),
      }),
      { params: Promise.resolve({ id: orderId }) },
    )
    expect(response.status).toBe(200)
    return await response.json() as {
      id: string
      updatedAt: string
      total: string
      serviceCharge: { percentage: string; base: string; amount: string; removed: true; removalId: string }
    }
  } finally {
    login(f.cashier, f.a.tenantId)
  }
}

async function removalActionCount(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{ count: string }>(
    'select count(*)::text as count from pos_offline_actions where tenant_id=$1 and client_order_id=$2 and operation=$3',
    [f.a.tenantId, clientOrderId, 'service.remove'],
  )).rows[0].count
}

async function editOrderItemQuantityAsManager(
  f: Fixture,
  input: { orderId: string; itemId: string; expectedUpdatedAt: string; quantity: number },
) {
  await f.pg.query(
    "update users set role='manager', custom_role_id=null where tenant_id=$1 and id=$2",
    [f.a.tenantId, f.colleague],
  )
  login(f.colleague, f.a.tenantId, 'manager')
  try {
    const response = await updateOrderItemRoute(
      new NextRequest(
        origin + '/api/restaurant-orders/' + input.orderId + '/items/' + input.itemId,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            expectedUpdatedAt: input.expectedUpdatedAt,
            quantity: input.quantity,
          }),
        },
      ),
      { params: Promise.resolve({ id: input.orderId, itemId: input.itemId }) },
    )
    expect(response.status).toBe(200)
    return await response.json() as {
      updatedAt: string
      subtotal: string
      serviceAmount: string
      total: string
    }
  } finally {
    login(f.cashier, f.a.tenantId)
  }
}

async function orderItemsRows(f: Fixture, orderId: string) {
  return (await f.pg.query<{ id: string; quantity: number; unit_price: string }>(
    'select id, quantity, unit_price from restaurant_order_items where tenant_id=$1 and order_id=$2 order by id',
    [f.a.tenantId, orderId],
  )).rows
}

async function financialEvidence(f: Fixture, orderId: string) {
  const [orderSales, sales, payments, refunds, glEntries, journalEntries] = await Promise.all([
    f.pg.query<{ count: string }>(
      'select count(*)::text as count from sales where tenant_id=$1 and restaurant_order_id=$2',
      [f.a.tenantId, orderId],
    ),
    f.pg.query<{ count: string }>(
      'select count(*)::text as count from sales where tenant_id=$1',
      [f.a.tenantId],
    ),
    f.pg.query<{ count: string }>(
      'select count(*)::text as count from payments where tenant_id=$1',
      [f.a.tenantId],
    ),
    f.pg.query<{ count: string }>(
      'select count(*)::text as count from refunds where tenant_id=$1',
      [f.a.tenantId],
    ),
    f.pg.query<{ count: string }>(
      'select count(*)::text as count from gl_entries where tenant_id=$1',
      [f.a.tenantId],
    ),
    f.pg.query<{ count: string }>(
      'select count(*)::text as count from journal_entries where tenant_id=$1',
      [f.a.tenantId],
    ),
  ])
  return {
    orderSales: orderSales.rows[0].count,
    sales: sales.rows[0].count,
    payments: payments.rows[0].count,
    refunds: refunds.rows[0].count,
    glEntries: glEntries.rows[0].count,
    journalEntries: journalEntries.rows[0].count,
  }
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
      "update restaurant_orders set updated_at=updated_at+interval '1 second' where tenant_id=$1 and id=$2",
      [f.a.tenantId, server.id],
    )
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const response = await submit(command)
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_BILL_CHANGED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_BILL_CHANGED, errorsAr.codes.SERVICE_CHARGE_BILL_CHANGED)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_BILL_CHANGED',
      attempted: { removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000' },
      current: { serviceAmount: '1.000', total: '11.000', currency: 'KWD' },
    })
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null,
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const digest = await removalDigest(saved)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest,
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_SPLIT_ACTIVE, errorsAr.codes.SERVICE_CHARGE_SPLIT_ACTIVE)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_SPLIT_ACTIVE',
      current: { splitMode: 'equal', serviceAmount: '1.000' },
    })
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await removalAuditRows(f)).toEqual([])

    const undone = await split(server.id, { action: 'undo', expectedUpdatedAt: confirmed.updatedAt })
    expect(undone.status).toBe(200)
    const after = await undone.json() as { updatedAt: string; split: string | null }
    expect(after.split).toBeNull()

    const prepared = await call(snapshotRoute, {
      deviceId: f.deviceId, grantId: f.grantId, grant: f.token, openingId: f.scope.openingId,
      ...await prove(f.key, { deviceId: f.deviceId, purpose: 'prepare' }),
    })
    expect(prepared.status).toBe(200)
    const { snapshotId, manifest, content } = await prepared.json()
    const current = content.bills.find((bill: { id: string }) => bill.id === server.id)
    expect(current).toMatchObject({ updatedAt: after.updatedAt, serviceAmount: '1.000', total: '11.000' })
    const retry = await submitRemoval(f, {
      sequence: 3, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: current.updatedAt, dependsOn: [],
      snapshot: { snapshotId, evidence: { prices: content.prices, manifest } },
      digest: await removalDigest({ ...saved, items: current.items }),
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
    const saleId = await insertPendingServicePart(f.pg, f.a.tenantId, server.id, f.cashier)
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_PAYMENT_STARTED, errorsAr.codes.SERVICE_CHARGE_PAYMENT_STARTED)
    const issued = (await f.pg.query<{ id: string; status: string }>(
      'select id,status from sales where tenant_id=$1 and id=$2',
      [f.a.tenantId, saleId],
    )).rows[0]
    expect(issued).toMatchObject({ id: saleId, status: 'pending' })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ service_removed_amount: null })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each([
  { label: 'an invoice on account', paidAmount: '0.000', expectedReceivable: '11.000', status: 'pending' as const, paymentMethod: 'credit' as const },
  { label: 'a partial collection', paidAmount: '2.000', expectedReceivable: '9.000', status: 'partial' as const, paymentMethod: 'cash' as const },
  { label: 'a 3.000 partial collection (AC-077)', paidAmount: '3.000', expectedReceivable: '8.000', status: 'partial' as const, paymentMethod: 'cash' as const },
  { label: 'a completed payment', paidAmount: '11.000', expectedReceivable: '0.000', status: 'completed' as const, paymentMethod: 'cash' as const },
])('refuses the removal after $label with SERVICE_CHARGE_PAYMENT_STARTED', async (scenario) => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const saleId = await insertWholeSale(f, server.id, { ...scenario, total: '11.000' })
    if (scenario.paidAmount !== '0.000') {
      await f.pg.query(
        `insert into payments
           (tenant_id, sale_id, branch_id, pos_opening_entry_id, amount, method, received_by)
         values ($1,$2,$3,$4,$5,$6,$7)`,
        [f.a.tenantId, saleId, f.scope.branchId, f.scope.openingId,
          scenario.paidAmount, scenario.paymentMethod, f.cashier],
      )
    }
    if (scenario.status === 'completed') {
      await f.pg.query("update restaurant_orders set status='completed', sale_id=$1, updated_at=now() where tenant_id=$2 and id=$3",
        [saleId, f.a.tenantId, server.id])
    }
    const readSaleSettlement = async () => {
      const [saleRows, paymentRows, financials] = await Promise.all([
        f.pg.query<{
          id: string; status: string; total: string; paid_amount: string; receivable: string
        }>(
          `select id, status, total, paid_amount, (total - paid_amount)::numeric(14,3) as receivable
             from sales where tenant_id=$1 and branch_id=$2 and id=$3`,
          [f.a.tenantId, f.scope.branchId, saleId],
        ),
        f.pg.query<{
          id: string; sale_id: string; amount: string; method: string
          pos_opening_entry_id: string | null; voided_at: Date | null
        }>(
          `select id, sale_id, amount, method, pos_opening_entry_id, voided_at
             from payments where tenant_id=$1 and branch_id=$2 and sale_id=$3
             order by sort_order, created_at, id`,
          [f.a.tenantId, f.scope.branchId, saleId],
        ),
        financialEvidence(f, server.id),
      ])
      return { sale: saleRows.rows[0], payments: paymentRows.rows, financials }
    }
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const settlementBefore = await readSaleSettlement()
    expect(settlementBefore.sale).toMatchObject({
      id: saleId,
      status: scenario.status,
      total: '11.000',
      paid_amount: scenario.paidAmount,
      receivable: scenario.expectedReceivable,
    })
    if (scenario.paidAmount === '0.000') {
      expect(settlementBefore.payments).toEqual([])
    } else {
      expect(settlementBefore.payments).toEqual([expect.objectContaining({
        sale_id: saleId,
        amount: scenario.paidAmount,
        method: scenario.paymentMethod,
        pos_opening_entry_id: f.scope.openingId,
        voided_at: null,
      })])
    }
    expect(settlementBefore.financials.orderSales).toBe('1')
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_PAYMENT_STARTED, errorsAr.codes.SERVICE_CHARGE_PAYMENT_STARTED)
    expect(await readSaleSettlement()).toEqual(settlementBefore)
    const sale = (await f.pg.query<{ id: string; status: string; paid_amount: string }>(
      'select id,status,paid_amount from sales where tenant_id=$1 and id=$2',
      [f.a.tenantId, saleId],
    )).rows[0]
    expect(sale).toMatchObject({ id: saleId, status: scenario.status, paid_amount: scenario.paidAmount })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'PAYMENT_VERIFICATION_PENDING' })
    expectActionableReason(outcome.reason, posEn.offlineLabels.payment, posAr.offlineLabels.payment)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'PAYMENT_VERIFICATION_PENDING',
      current: { protectedPayment: true, serviceAmount: '1.000', total: '11.000' },
    })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
      "update restaurant_bill_parts set pending_attempt_key=$1, pending_attempt='{}' where tenant_id=$2 and order_id=$3 and part_no=1",
      [crypto.randomUUID(), f.a.tenantId, server.id],
    )
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ outcome: 'rejected', reason: 'PAYMENT_VERIFICATION_PENDING' })
    expectActionableReason('PAYMENT_VERIFICATION_PENDING', posEn.offlineLabels.payment, posAr.offlineLabels.payment)
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_BILL_CLOSED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_BILL_CLOSED, errorsAr.codes.SERVICE_CHARGE_BILL_CLOSED)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_BILL_CLOSED',
      current: { status, serviceAmount: '1.000' },
    })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command, response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'conflict', reason: 'SHIFT_NOT_OPEN' })
    expect(await reviewRows(f, command.actionId)).toEqual([{ state: 'open', category: 'conflict', reason_code: 'SHIFT_NOT_OPEN' }])
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
    expectActionableReason('ORDER_TYPE_NOT_ALLOWED', posEn.offlineLabels.orderTypeNotAllowed, posAr.offlineLabels.orderTypeNotAllowed)
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('0')
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
    await f.pg.query("update pos_offline_grants set revoked_at=now(), revoked_by=$3, revocation_reason='Register retired' where tenant_id=$1 and id=$2",
      [f.a.tenantId, f.grantId, f.colleague])
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'REGISTER_UNAVAILABLE' })
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('0')
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rejects a removal of a bill already removed elsewhere and preserves the manager removal audit', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const managerRemoval = await removeOnlineAsManager(f, server.id, server.updated_at, 'Manager courtesy')
    const removalId = managerRemoval.serviceCharge.removalId
    const managerAudits = await removalAuditRows(f)
    expect(managerAudits).toHaveLength(1)
    expect(managerAudits[0].user_id).toBe(f.colleague)
    expect(managerAudits[0].user_id).not.toBe(f.cashier)
    expect(managerAudits[0].metadata).toMatchObject({
      event: 'service_charge_removed',
      removalId,
      branchId: f.scope.branchId,
      currency: 'KWD',
      removedAmount: '1.000',
      reason: 'Manager courtesy',
      beforeTotal: '11.000',
      afterTotal: '10.000',
      policyRevision: '1',
    })
    expect(managerAudits[0].metadata.origin).toBeUndefined()
    const orderAfterManager = await orderRow(f, saved.clientOrderId)

    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_ALREADY_REMOVED, errorsAr.codes.SERVICE_CHARGE_ALREADY_REMOVED)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_ALREADY_REMOVED',
      current: { removed: true, removalId, serviceAmount: '0.000', total: '10.000' },
    })
    expect(await removalAuditRows(f)).toEqual(managerAudits)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderAfterManager)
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await submitRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: confirmed.updatedAt, dependsOn: [saved.tail!], digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
    expectActionableReason('SERVICE_CHARGE_SPLIT_ACTIVE', errorsEn.codes.SERVICE_CHARGE_SPLIT_ACTIVE, errorsAr.codes.SERVICE_CHARGE_SPLIT_ACTIVE)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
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
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const removed = await accept(client.db, client.q, saved, 'service.remove', {
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
      serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
      localRevision: saved.localRevision,
      billEvidenceDigest: await removalDigest(saved),
    })
    const removalActionId = removed.tail!
    await syncRounds(client.db, client.q, 2)
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED' })
    expectActionableReason('SERVICE_CHARGE_BILL_CHANGED', errorsEn.codes.SERVICE_CHARGE_BILL_CHANGED, errorsAr.codes.SERVICE_CHARGE_BILL_CHANGED)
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
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rejects a stale offline removal after a real quantity edit is reverted to the same total (AC-076)', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const initialOrder = await orderRow(f, saved.clientOrderId)
    const initialItems = await orderItemsRows(f, server.id)
    expect(initialItems).toHaveLength(1)
    expect(initialItems[0]).toMatchObject({ quantity: 8, unit_price: '1.250' })

    const removed = await accept(client.db, client.q, saved, 'service.remove', {
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
      serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
      localRevision: saved.localRevision,
      billEvidenceDigest: await removalDigest(saved),
    })
    const removalActionId = removed.tail!

    const changed = await editOrderItemQuantityAsManager(f, {
      orderId: server.id,
      itemId: initialItems[0].id,
      expectedUpdatedAt: server.updated_at,
      quantity: 9,
    })
    expect(changed).toMatchObject({ subtotal: '11.250', serviceAmount: '1.125', total: '12.375' })
    expect(changed.updatedAt).not.toBe(server.updated_at)

    const reverted = await editOrderItemQuantityAsManager(f, {
      orderId: server.id,
      itemId: initialItems[0].id,
      expectedUpdatedAt: changed.updatedAt,
      quantity: 8,
    })
    expect(reverted).toMatchObject({ subtotal: '10.000', serviceAmount: '1.000', total: '11.000' })
    expect(reverted.updatedAt).not.toBe(changed.updatedAt)
    expect(reverted.updatedAt).not.toBe(server.updated_at)

    const orderBeforeSync = await orderRow(f, saved.clientOrderId)
    expect(orderBeforeSync.updated_at).not.toBe(initialOrder.updated_at)
    expect(orderBeforeSync).toMatchObject({
      status: 'open',
      total: '11.000',
      service_amount: '1.000',
      service_removed_amount: null,
      service_removal_id: null,
      split_mode: null,
    })
    const itemsBeforeSync = await orderItemsRows(f, server.id)
    expect(itemsBeforeSync).toEqual(initialItems)
    const financialBefore = await financialEvidence(f, server.id)
    expect(financialBefore.orderSales).toBe('0')

    await syncRounds(client.db, client.q, 2)

    const storedAction = await actionRow(f, removalActionId)
    expect(storedAction).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED' })
    expect(storedAction.result).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_BILL_CHANGED',
      serviceRemoval: {
        reasonCode: 'SERVICE_CHARGE_BILL_CHANGED',
        attempted: { removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000' },
        current: {
          serviceBase: '10.000',
          serviceAmount: '1.000',
          serviceRateBps: 1000,
          policyRevision: '1',
          removed: false,
          removalId: null,
          total: '11.000',
          currency: 'KWD',
          status: 'open',
        },
      },
    })
    expect(await reviewRows(f, removalActionId)).toEqual([])
    expectActionableReason(
      'SERVICE_CHARGE_BILL_CHANGED',
      errorsEn.codes.SERVICE_CHARGE_BILL_CHANGED,
      errorsAr.codes.SERVICE_CHARGE_BILL_CHANGED,
    )

    const state = await restore(client.db, client.q)
    const bill = state.bills.find((row) => row.clientOrderId === saved.clientOrderId)
    expect(bill).toMatchObject({
      serviceState: 'removal_conflict',
      serviceBase: '10.000',
      serviceAmount: '1.000',
      total: '11.000',
      serviceRemoval: {
        reason: 'Guest complaint',
        removedAmount: '1.000',
        rejection: {
          reasonCode: 'SERVICE_CHARGE_BILL_CHANGED',
          attemptedAmount: '1.000',
          currentServiceBase: '10.000',
          currentRateBps: 1000,
          currentPolicyRevision: '1',
          currentService: '1.000',
          currentTotal: '11.000',
          currentCurrency: 'KWD',
          reviewRequired: false,
        },
      },
    })
    const refreshedAt = bill?.serviceRemoval?.rejection?.updatedAt
    expect(refreshedAt).toBeDefined()
    expect(Date.parse(refreshedAt!)).toBe(Date.parse(reverted.updatedAt))

    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBeforeSync)
    expect(await orderItemsRows(f, server.id)).toEqual(itemsBeforeSync)
    expect(await removalAuditRows(f)).toEqual([])
    expect(await financialEvidence(f, server.id)).toEqual(financialBefore)
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)
