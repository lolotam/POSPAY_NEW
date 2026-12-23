/** @jest-environment node */
import 'fake-indexeddb/auto'
import '@/lib/db/test-support/offline-cash'
import { setup, login, call, prove, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { GET as actionsList } from '@/app/api/pos/offline/actions/route'
import { POST as challenge } from '@/app/api/pos/offline/challenges/route'
import { POST as syncRoute } from '@/app/api/pos/offline/sync/route'
import { closeRequest } from '@/lib/db/test-support/shift-checkout'
import { POST as closeShift } from '../pos-opening-entries/[id]/close/route'
import { POST as reconcile } from '../pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
import { fromMinor, subMoney, toMinor } from '@/lib/money'
import { openStore } from '@/lib/pos/offline/store'
import { partitionKey } from '@/lib/pos/offline/crypto'
import { accept, confirmCash, prepareCash, restore, type LocalBill, type LocalLine, type QueueContext } from '@/lib/pos/offline/queue'
import { quoteCash, type CashRules } from '@/lib/pos/offline/cash'
import { syncOnce } from '@/lib/pos/offline/sync'
import { billEvidenceDigest, billEvidenceFromBill, parseOfflineServicePolicy, type OfflineServicePolicy } from '@/lib/pos/offline/service-evidence'
import { offlineLabels } from '@/lib/pos/offline/labels'
import errorsEn from '../../../../messages/en/errors.json'
import errorsAr from '../../../../messages/ar/errors.json'
import posEn from '../../../../messages/en/pos.json'
import posAr from '../../../../messages/ar/pos.json'

// The removal activity belongs to the removal transaction: the flag makes the
// activity write fail so the test can prove the rollback and the safe retry.
let mockFailRemovalAudit = false
jest.mock('@/lib/utils/activity-log', () => {
  const actual = jest.requireActual('@/lib/utils/activity-log') as Record<string, unknown>
  return {
    ...actual,
    logActivityTx: async (...args: unknown[]) => {
      if (mockFailRemovalAudit) {
        const input = args[1] as { metadata?: { event?: string } } | undefined
        if (input?.metadata?.event === 'service_charge_removed') throw Error('activity storage unavailable')
      }
      return (actual.logActivityTx as (...a: unknown[]) => Promise<unknown>)(...args)
    },
  }
})

async function serviceCommands(options: { enabled?: boolean; rateBps?: number | null; revision?: number; priceMinor?: bigint } = {}) {
  const { enabled = true, revision = 1, priceMinor } = options
  const rateBps = enabled ? (options.rateBps ?? 1000) : null
  const f0 = await setup()
  await f0.pg.query('update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2, service_charge_revision=$3, service_charge_updated_at=now() where id=$4', [enabled, rateBps, revision, f0.a.tenantId])
  return commandsFor(f0, priceMinor === undefined ? undefined : fromMinor(priceMinor, 'KWD'))
}
type Fixture = Awaited<ReturnType<typeof serviceCommands>>

const originalFetch = global.fetch
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
afterEach(() => {
  global.fetch = originalFetch
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

function rulesFor(f: Fixture, service: OfflineServicePolicy | null | undefined, extra: Partial<CashRules> = {}): CashRules {
  return {
    currency: 'KWD', cashTendered: '20.000', menu: [{ id: f.line.itemId, price: f.line.unitPrice }],
    links: [], taxes: [], ...(service !== undefined ? { service } : {}), ...extra,
  }
}

async function createTable(f: Fixture) {
  const id = crypto.randomUUID()
  await f.pg.query('insert into restaurant_tables(id,tenant_id,name) values ($1,$2,$3)', [id, f.a.tenantId, 'T-' + id.slice(0, 8)])
  return id
}

async function createLocalBill(f: Fixture, db: IDBDatabase, q: QueueContext, orderType: 'dine_in' | 'takeaway', quantity = 8) {
  const tableId = orderType === 'dine_in' ? await createTable(f) : undefined
  const line: LocalLine = { id: crypto.randomUUID(), itemId: f.line.itemId, itemName: 'Hummus', quantity, unitPrice: f.line.unitPrice }
  const bill: LocalBill = { clientOrderId: crypto.randomUUID(), localRevision: 0, orderType, ...(tableId ? { tableId } : {}), items: [line] }
  const body = orderType === 'dine_in'
    ? { orderType, tableId, items: [line] }
    : { orderType, items: [line] }
  const saved = await accept(db, q, bill, 'order.create', body)
  return { bill, line, saved, tableId }
}

async function removeLocal(f: Fixture, db: IDBDatabase, q: QueueContext, bill: LocalBill, reason = 'Guest complaint') {
  const quote = quoteCash(bill, rulesFor(f, q.service))
  if (!quote.service) throw Error('No service on bill')
  const base = quote.service.base
  const amount = quote.service.amount
  const currency = quote.service.currency
  const revision = quote.service.policyRevision
  const rateBps = quote.service.rateBps
  if (revision === null) throw Error('Missing service revision')
  const body = {
    reason, removedAmount: amount, currency, serviceBase: base, serviceRateBps: rateBps, policyRevision: revision,
    beforeTotal: quote.amount, afterTotal: subMoney(quote.amount, amount, currency),
    localRevision: bill.localRevision,
    billEvidenceDigest: await billEvidenceDigest(billEvidenceFromBill(bill, { base, rateBps, policyRevision: revision, currency })),
  }
  return accept(db, q, bill, 'service.remove', body)
}

async function settleLocal(f: Fixture, db: IDBDatabase, q: QueueContext, bill: LocalBill) {
  const quote = quoteCash(bill, rulesFor(f, q.service))
  const prepared = await prepareCash(db, q, bill, quote)
  const paid = await confirmCash(db, q, prepared.tail!)
  return { quote, prepared, paid }
}

async function syncRounds(db: IDBDatabase, q: QueueContext, rounds = 3) {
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

async function registerClient(f: Fixture, overrides: Partial<QueueContext> = {}) {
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
    ...overrides,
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

interface DirectRemovalInput {
  sequence: number
  clientOrderId: string
  restaurantOrderId?: string
  baseVersion?: string
  dependsOn: string[]
  reason?: unknown
  removedAmount?: string
  serviceBase?: string
  beforeTotal?: string
  afterTotal?: string
  policyRevision?: string
  localRevision?: number
  digest?: string
}

function removalCommand(f: Fixture, input: DirectRemovalInput) {
  const body = {
    reason: input.reason ?? 'Guest complaint',
    removedAmount: input.removedAmount ?? '1.000',
    currency: 'KWD',
    serviceBase: input.serviceBase ?? '10.000',
    serviceRateBps: 1000,
    policyRevision: input.policyRevision ?? '1',
    beforeTotal: input.beforeTotal ?? '11.000',
    afterTotal: input.afterTotal ?? '10.000',
    localRevision: input.localRevision ?? 1,
    billEvidenceDigest: input.digest ?? '0'.repeat(64),
  }
  const command = f.make(input.sequence, {
    operation: 'service.remove',
    clientOrderId: input.clientOrderId,
    restaurantOrderId: input.restaurantOrderId,
    baseVersion: input.baseVersion,
    dependsOn: input.dependsOn,
    body,
  })
  return { command, body }
}

async function directRemoval(f: Fixture, input: DirectRemovalInput) {
  const { command, body } = removalCommand(f, input)
  const response = await submit(command)
  return { command, response, body }
}

async function grantOverride(pg: Fixture['pg'], input: { role: string; permissionKey: string; isGranted: boolean; tenantId: string }) {
  const id = crypto.randomUUID()
  await pg.query(
    'insert into role_permission_overrides (id, tenant_id, role, custom_role_id, permission_key, is_granted) values ($1,$2,$3,null,$4,$5)',
    [id, input.tenantId, input.role, input.permissionKey, input.isGranted],
  )
  return id
}

/** A synced bill with its confirmed server order id and version. */
async function syncedBill(f: Fixture) {
  const client = await registerClient(f)
  const { db, q } = client
  const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
  await syncRounds(db, q, 2)
  const server = await serverOrderOf(f, saved.tail!)
  return { client, saved, server }
}

async function orderRow(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{
    id: string; status: string; total: string; service_policy_revision: number | null; service_rate_bps: number | null;
    service_base: string | null; service_amount: string | null; service_removed_at: Date | string | null;
    service_removed_amount: string | null; service_removal_id: string | null; updated_at: string;
  }>(
    `select id,status,total,service_policy_revision,service_rate_bps,service_base,service_amount,service_removed_at,service_removed_amount,service_removal_id,to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.US') as updated_at from restaurant_orders where tenant_id=$1 and client_order_id=$2`,
    [f.a.tenantId, clientOrderId],
  )).rows[0]
}

async function actionRow(f: Fixture, actionId: string) {
  return (await f.pg.query<{ state: string; reason_code: string | null; restaurant_order_id: string | null; result: Record<string, unknown> | null }>(
    'select state,reason_code,restaurant_order_id,result from pos_offline_actions where tenant_id=$1 and id=$2',
    [f.a.tenantId, actionId],
  )).rows[0]
}

async function actionEvents(f: Fixture, actionId: string) {
  return (await f.pg.query<{ event_type: string }>(
    'select event_type from pos_offline_action_events where tenant_id=$1 and action_id=$2 order by recorded_at',
    [f.a.tenantId, actionId],
  )).rows.map((row) => row.event_type)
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

function storedState(row: { state: string } | undefined): string {
  if (!row) throw Error('The action row is missing')
  return row.state
}

async function removalActionCount(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{ count: string }>(
    'select count(*)::text as count from pos_offline_actions where tenant_id=$1 and client_order_id=$2 and operation=$3',
    [f.a.tenantId, clientOrderId, 'service.remove'],
  )).rows[0].count
}

it('confirms an unchanged offline removal synchronized twice with the original operator attribution', async () => {
  const f = await serviceCommands()
  const { client, saved } = await syncedBill(f)
  try {
    const removed = await removeLocal(f, client.db, client.q, saved)
    const removalActionId = removed.tail!
    const syncBodies: Array<Record<string, unknown> & { actions?: Array<{ actionId?: string }> }> = []
    const previousFetch = global.fetch
    global.fetch = async (path, init) => {
      const url = String(path)
      if (url.endsWith('/sync') && init?.body) {
        syncBodies.push(JSON.parse(String(init.body)) as Record<string, unknown> & { actions?: Array<{ actionId?: string }> })
      }
      return previousFetch(path, init)
    }
    try {
      await syncRounds(client.db, client.q, 2)
    } finally {
      global.fetch = previousFetch
    }
    const removalBatch = syncBodies.find((payload) => payload.actions?.some((action) => action.actionId === removalActionId))
    if (!removalBatch) throw Error('Removal sync batch was not captured')
    expect((await actionRow(f, removalActionId)).state).toBe('confirmed')
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].user_id).toBe(f.cashier)
    expect(audits[0].metadata).toMatchObject({
      event: 'service_charge_removed', removalId: expect.any(String), branchId: f.scope.branchId,
      currency: 'KWD', removedAmount: '1.000', reason: 'Guest complaint',
      beforeTotal: '11.000', afterTotal: '10.000', policyRevision: '1',
      origin: 'offline', offlineActionId: removalActionId, deviceId: f.deviceId,
    })
    expect(typeof audits[0].metadata.capturedAt).toBe('string')
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({
      total: '10.000', service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: audits[0].metadata.removalId, service_rate_bps: 1000, service_policy_revision: 1,
    })
    expect(order.service_removed_at).not.toBeNull()

    const replayProof = await prove(f.key, { deviceId: f.deviceId, purpose: 'sync' })
    const replayResponse = await call(syncRoute, { ...removalBatch, ...replayProof })
    expect(replayResponse.status).toBe(200)
    const replayed = await replayResponse.json() as { results: Array<Record<string, unknown>> }
    expect(replayed.results.find((row) => row.actionId === removalActionId)).toMatchObject({
      outcome: 'replayed',
      reason: null,
      serviceRemoval: { confirmed: true, removalId: audits[0].metadata.removalId },
    })
    expect(await removalAuditRows(f)).toEqual(audits)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(order)
    expect(await actionEvents(f, removalActionId)).toEqual(expect.arrayContaining(['received', 'confirmed', 'recovered']))

    const state = await restore(client.db, client.q)
    expect(state.actions.find((action) => action.actionId === removalActionId)).toMatchObject({
      state: 'confirmed', operation: 'service.remove',
      serviceRemoval: { confirmed: true, removalId: audits[0].metadata.removalId, removedAmount: '1.000', afterTotal: '10.000' },
    })
    expect(state.bills[0]).toMatchObject({ serviceState: 'removed', serviceAmount: '0.000', serviceRemovalId: audits[0].metadata.removalId })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('stores the removal command with actor, bill, amount, currency, reason and evidence on the action row', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const digest = await removalDigest(saved)
    const { command } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest,
    })
    const row = (await f.pg.query<{
      user_id: string; client_order_id: string; operation: string; amount: string | null; currency: string | null;
      captured_at: Date | string; device_sequence: string; state: string; command_digest: string; request_body: Record<string, unknown>;
    }>('select user_id,client_order_id,operation,amount,currency,captured_at,device_sequence,state,command_digest,request_body from pos_offline_actions where tenant_id=$1 and id=$2', [f.a.tenantId, command.actionId])).rows[0]
    expect(row).toMatchObject({
      user_id: f.cashier, client_order_id: saved.clientOrderId, operation: 'service.remove',
      amount: null, currency: null, state: 'confirmed', command_digest: command.commandDigest,
    })
    expect(row.captured_at).toEqual(new Date(command.capturedAt))
    expect(row.request_body).toMatchObject({ operation: 'service.remove', scope: { userId: f.cashier, branchId: f.scope.branchId } })
    expect(row.request_body.body).toMatchObject({
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
      serviceBase: '10.000', serviceRateBps: 1000, policyRevision: '1',
      beforeTotal: '11.000', afterTotal: '10.000', billEvidenceDigest: digest,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each(['waiter', 'chef'] as const)('refuses a fresh %s role with SERVICE_CHARGE_REMOVAL_FORBIDDEN and commits nothing', async (role) => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query('update users set role=$1, custom_role_id=null where id=$2', [role, f.cashier])
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
    expectActionableReason('SERVICE_CHARGE_REMOVAL_FORBIDDEN', errorsEn.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN, errorsAr.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN)
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('0')
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
    })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('accepts a removal for a waiter explicitly granted the permission with valid prepared evidence', async () => {
  const f = await serviceCommands()
  await f.pg.query("update users set role='waiter', custom_role_id=null where id=$1", [f.cashier])
  await grantOverride(f.pg, { role: 'waiter', permissionKey: 'removeServiceCharge', isGranted: true, tenantId: f.a.tenantId })
  login(f.cashier, f.a.tenantId, 'waiter')
  const { client, saved, server } = await syncedBill(f)
  try {
    const { response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({
      id: server.id, total: '10.000',
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true, removalId: expect.any(String) },
    })
    expect(await removalAuditRows(f)).toHaveLength(1)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '10.000', service_amount: '0.000' })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('refuses a removal after the current permission is revoked before its first application', async () => {
  const f = await serviceCommands()
  await f.pg.query("update users set role='manager', custom_role_id=null where id=$1", [f.cashier])
  login(f.cashier, f.a.tenantId, 'manager')
  const { client, saved, server } = await syncedBill(f)
  try {
    await grantOverride(f.pg, { role: 'manager', permissionKey: 'removeServiceCharge', isGranted: false, tenantId: f.a.tenantId })
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
    expectActionableReason('SERVICE_CHARGE_REMOVAL_FORBIDDEN', errorsEn.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN, errorsAr.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
    })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('holds collected cash when removal permission is revoked', async () => {
  const f = await serviceCommands()
  const { client, saved } = await syncedBill(f)
  const { db, q } = client
  try {
    const removed = await removeLocal(f, db, q, saved)
    const { prepared } = await settleLocal(f, db, q, removed)
    await f.pg.query("update users set role='manager' where id=$1", [f.cashier])
    await grantOverride(f.pg, { role: 'manager', permissionKey: 'removeServiceCharge', isGranted: false, tenantId: f.a.tenantId })
    const orderBefore = await orderRow(f, saved.clientOrderId)
    await syncRounds(db, q)
    const reasonCode = 'SERVICE_CHARGE_REMOVAL_FORBIDDEN'
    expect(await actionRow(f, removed.tail!)).toMatchObject({ state: 'rejected', reason_code: reasonCode })
    expectActionableReason(reasonCode, errorsEn.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN, errorsAr.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN)
    const local = await restore(db, q)
    expect(local.actions.find(a => a.actionId === removed.tail!)?.serviceRemoval).toEqual({ reasonCode, restricted: true })
    expect(await actionRow(f, prepared.tail!)).toMatchObject({ state: 'conflict', reason_code: 'PARENT_REJECTED' })
    expectActionableReason('PARENT_REJECTED', posEn.offlineLabels.parent, posAr.offlineLabels.parent)
    expect(await reviewRows(f, prepared.tail!)).toMatchObject([{ state: 'open', reason_code: 'PARENT_REJECTED' }])
    expect(local.bills[0]).toMatchObject({ protectedAttempt: true, serviceRemoval: {
      rejection: { restricted: true, reviewRequired: true, capturedAmount: '10.000' },
    } })
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '11.000', service_removed_at: null })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('keeps the pending removal durable across a register restart and confirms it on reconnect', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f)
  const { db, q } = client
  const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
  const removed = await removeLocal(f, db, q, saved)
  const removalActionId = removed.tail!
  db.close()
  const reopened = await openStore()
  try {
    const restored = await restore(reopened, q)
    expect(restored.bills[0]).toMatchObject({
      serviceState: 'pending_removal', serviceAmount: '0.000', localRevision: 2,
      serviceRemoval: { reason: 'Guest complaint', removedAmount: '1.000', pending: true },
    })
    expect(restored.actions.find((action) => action.actionId === removalActionId)).toMatchObject({
      operation: 'service.remove', state: 'queued',
    })
    connectClient(q)
    await syncRounds(reopened, q, 2)
    expect((await actionRow(f, removalActionId)).state).toBe('confirmed')
    expect(await removalAuditRows(f)).toHaveLength(1)
    const confirmed = await restore(reopened, q)
    expect(confirmed.bills[0]).toMatchObject({ serviceState: 'removed', serviceAmount: '0.000' })
  } finally {
    reopened.close()
    await f.pg.close()
  }
}, 120000)

it.each([false, true])('reconciles a late removal without locking open shifts (another shift open: %s)', async otherOpen => {
  const f = await serviceCommands()
  const { db, q } = await registerClient(f)
  try {
    const { tenantId, openingId } = f.scope
    const { saved } = await createLocalBill(f, db, q, 'dine_in')
    const removed = await removeLocal(f, db, q, saved)
    const { prepared } = await settleLocal(f, db, q, removed)
    const close = (id: string) => closeShift(closeRequest(id, '100.000'), { params: Promise.resolve({ id }) })
    const closed = await close(openingId)
    expect(closed.status).toBe(200)
    const { closingEntry } = await closed.json()
    if (!otherOpen) {
      login(f.colleague, tenantId)
      expect((await close(f.openings[1].id)).status).toBe(200)
      login(f.cashier, tenantId)
    }

    // The creation conflicts on the closed shift, so removal waits for its parent.
    await expect(syncOnce(db, q, new AbortController().signal)).rejects.toThrow('Incomplete')
    expect(await actionRow(f, removed.tail!)).toMatchObject({ state: 'blocked' })
    expect(await actionRow(f, prepared.tail!)).toMatchObject({ reason_code: 'SHIFT_CLOSED' })
    const [review] = (await f.pg.query<{ id: string; chain_digest: string }>(
      'select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',
      [tenantId, prepared.tail!],
    )).rows
    login(f.colleague, tenantId, 'manager')
    const decision = {
      decisionId: crypto.randomUUID(), expectedReviewVersion: '1', chainDigest: review.chain_digest,
      openingEntryId: openingId, closingEntryId: closingEntry.id, currency: 'KWD',
      cashAlreadyCounted: '0.000', cashReceivedSeparately: '10.000',
      evidenceReference: 'Envelope 8', reason: 'Collected before closing',
    }
    const approve = () => call(reconcile, decision, { reviewId: review.id })
    const queries = jest.spyOn(f.pg, 'query')
    const response = await approve()
    const statements = queries.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' '))
    queries.mockRestore()
    const shift = statements.findIndex(sql => /pos_opening_entries.*for no key update/i.test(sql))
    const branch = statements.findIndex(sql => sql.includes('pos_open_table_bills'))
    const order = statements.findIndex(sql => /restaurant_orders.*for update/i.test(sql))
    expect(shift).toBeGreaterThanOrEqual(0)
    expect(branch).toBeGreaterThan(shift)
    expect(order).toBeGreaterThan(branch)
    expect(statements.slice(branch)).not.toContainEqual(expect.stringMatching(/pos_opening_entries.*for share/i))

    const result = await response.json()
    expect([response.status, result]).toEqual([200, expect.objectContaining({ saleId: expect.any(String) })])
    expect(await (await approve()).json()).toEqual(result)
    expect(await actionRow(f, removed.tail!)).toMatchObject({ state: 'confirmed' })
    expect(await removalAuditRows(f)).toMatchObject([{ user_id: f.cashier }])
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '10.000', service_removed_amount: '1.000' })
    expect((await f.pg.query(
      'select id,pos_opening_entry_id,total,service_amount from sales where tenant_id=$1', [tenantId],
    )).rows).toEqual([{ id: result.saleId, pos_opening_entry_id: openingId, total: '10.000', service_amount: '0.000' }])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('replays creation, removal, edit and settlement into one 12.000 invoice with one removal event and no service revenue', async () => {
  const f = await serviceCommands({ priceMinor: BigInt(2000) })
  const acct = await ledger(f, true)
  const { db, q } = await registerClient(f)
  let activeDb = db
  try {
    const { saved, line } = await createLocalBill(f, activeDb, q, 'dine_in', 5)
    expect(line.unitPrice).toBe('2.000')
    const removed = await removeLocal(f, activeDb, q, saved)
    expect(removed).toMatchObject({ serviceState: 'pending_removal', serviceAmount: '0.000' })
    const added = {
      id: crypto.randomUUID(), itemId: line.itemId, itemName: 'Hummus', quantity: 1, unitPrice: line.unitPrice,
    }
    const edited = await accept(activeDb, q, { ...removed, items: [...removed.items, added] }, 'line.add', added)
    expect(edited).toMatchObject({ serviceState: 'pending_removal', localRevision: 3 })

    // Reopen the isolated synthetic local store before settling 12.000 cash.
    activeDb.close()
    activeDb = await openStore()
    const restored = await restore(activeDb, q)
    expect(restored.bills).toHaveLength(1)
    expect(restored.bills[0]).toMatchObject({
      clientOrderId: saved.clientOrderId,
      serviceState: 'pending_removal',
      serviceAmount: '0.000',
      localRevision: 3,
      tail: edited.tail,
    })
    expect(restored.bills[0].items).toHaveLength(2)
    expect(restored.actions.map((action) => ({
      actionId: action.actionId,
      operation: action.operation,
      state: action.state,
      dependsOn: action.dependsOn,
    }))).toEqual([
      { actionId: saved.tail, operation: 'order.create', state: 'queued', dependsOn: [] },
      { actionId: removed.tail, operation: 'service.remove', state: 'queued', dependsOn: [saved.tail] },
      { actionId: edited.tail, operation: 'line.add', state: 'queued', dependsOn: [removed.tail] },
    ])

    const { quote, prepared } = await settleLocal(f, activeDb, q, restored.bills[0])
    expect(quote).toMatchObject({ amount: '12.000', cashRetained: '12.000', change: '8.000', service: { amount: '0.000' } })
    await syncRounds(activeDb, q, 3)
    const actions = (await f.pg.query<{ id: string; operation: string; state: string; depends_on: string[] }>(
      'select id,operation,state,depends_on from pos_offline_actions where tenant_id=$1 and client_order_id=$2 order by device_sequence',
      [f.a.tenantId, saved.clientOrderId],
    )).rows
    expect(actions).toEqual([
      { id: saved.tail, operation: 'order.create', state: 'confirmed', depends_on: [] },
      { id: removed.tail, operation: 'service.remove', state: 'confirmed', depends_on: [saved.tail] },
      { id: edited.tail, operation: 'line.add', state: 'confirmed', depends_on: [removed.tail] },
      { id: prepared.tail, operation: 'sale.create', state: 'confirmed', depends_on: [edited.tail] },
      { id: expect.any(String), operation: 'order.complete', state: 'confirmed', depends_on: [prepared.tail] },
    ])
    const sales = (await f.pg.query<{ id: string; total: string; service_amount: string | null }>(
      'select s.id,s.total,s.service_amount from sales s join restaurant_orders o on o.tenant_id=s.tenant_id and o.id=s.restaurant_order_id where s.tenant_id=$1 and o.client_order_id=$2',
      [f.a.tenantId, saved.clientOrderId],
    )).rows
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '12.000', service_amount: '0.000' })
    const payments = (await f.pg.query<{ method: string; amount: string; applied_amount: string; voided_at: Date | null }>(
      'select method,amount,applied_amount,voided_at from payments where tenant_id=$1 and sale_id=$2',
      [f.a.tenantId, sales[0].id],
    )).rows
    expect(payments).toEqual([
      { method: 'cash', amount: '20.000', applied_amount: '12.000', voided_at: null },
    ])
    expect((await f.pg.query<{ count: string }>(
      "select count(*)::text as count from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'",
      [f.a.tenantId, sales[0].id],
    )).rows[0].count).toBe('0')

    // Auto-posting is enabled via offline-ledger: assert a balanced sale voucher with no service revenue line.
    const glRows = (await f.pg.query<{ account_id: string; line_kind: string | null; debit: string; credit: string }>(
      `select account_id,line_kind,debit,credit from gl_entries
       where tenant_id=$1 and voucher_type='sale' and voucher_id=$2`,
      [f.a.tenantId, sales[0].id],
    )).rows
    expect(glRows.length).toBeGreaterThanOrEqual(2)
    expect(glRows.reduce((sum, row) => sum + toMinor(row.debit, 'KWD') - toMinor(row.credit, 'KWD'), BigInt(0))).toBe(BigInt(0))
    expect(glRows.filter((row) => row.line_kind === 'service_charge')).toEqual([])
    expect(glRows.filter((row) => row.line_kind === 'goods')).toEqual([
      { account_id: acct.accounts.income, line_kind: 'goods', debit: '0.000', credit: '12.000' },
    ])
    const cashRows = glRows.filter((row) => row.account_id === acct.accounts.cash)
    expect(cashRows).toHaveLength(2)
    expect(cashRows.map((row) => ({
      account_id: row.account_id,
      debit: row.debit,
      credit: row.credit,
    }))).toEqual(expect.arrayContaining([
      { account_id: acct.accounts.cash, debit: '20.000', credit: '0.000' },
      { account_id: acct.accounts.cash, debit: '0.000', credit: '8.000' },
    ]))
    expect(cashRows.reduce((sum, row) => sum + toMinor(row.debit, 'KWD') - toMinor(row.credit, 'KWD'), BigInt(0)))
      .toBe(toMinor('12.000', 'KWD'))

    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata).toMatchObject({
      event: 'service_charge_removed',
      removedAmount: '1.000',
      origin: 'offline',
      offlineActionId: removed.tail,
    })
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '12.000', service_amount: '0.000', service_removed_amount: '1.000' })
  } finally {
    activeDb.close()
    await f.pg.close()
  }
}, 120000)

it('accepts a policy-only tenant change against unchanged frozen bill evidence', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query('update tenants set service_charge_rate_bps=1500, service_charge_revision=2, service_charge_updated_at=now() where id=$1', [f.a.tenantId])
    const { response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(200)
    await response.json()
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata).toMatchObject({ policyRevision: '1', removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000' })
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '10.000', service_amount: '0.000', service_rate_bps: 1000, service_policy_revision: 1,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('holds an amount-mismatched removal for review with the current authorized totals', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved), removedAmount: '0.900', afterTotal: '10.100',
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; actionId: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'conflict', reason: 'SERVICE_CHARGE_MISMATCH' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_MISMATCH, errorsAr.codes.SERVICE_CHARGE_MISMATCH)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_MISMATCH',
      attempted: { removedAmount: '0.900', currency: 'KWD', beforeTotal: '11.000', afterTotal: '10.100' },
      current: { serviceAmount: '1.000', total: '11.000', currency: 'KWD', removed: false },
    })
    expect(await reviewRows(f, outcome.actionId)).toEqual([{ state: 'open', category: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH' }])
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

it('holds a removal whose bill evidence digest no longer verifies as SERVICE_CHARGE_MISMATCH', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: 'f'.repeat(64),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'conflict', reason: 'SERVICE_CHARGE_MISMATCH' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_MISMATCH, errorsAr.codes.SERVICE_CHARGE_MISMATCH)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_MISMATCH',
      current: { serviceAmount: '1.000', total: '11.000', removed: false },
    })
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '11.000', service_amount: '1.000' })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('returns COMMAND_CHANGED when a used command identity is replayed with changed content', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const { command } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect((await actionRow(f, command.actionId)).state).toBe('confirmed')
    const actionAfterFirst = await actionRow(f, command.actionId)
    const eventsAfterFirst = await actionEvents(f, command.actionId)
    const auditsAfterFirst = await removalAuditRows(f)
    expect(auditsAfterFirst).toHaveLength(1)
    const orderAfterFirst = await orderRow(f, saved.clientOrderId)
    const changed = { ...command, body: { ...command.body, reason: 'A different reason' } }
    const response = await submit(changed)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'COMMAND_CHANGED' })
    expect(await removalAuditRows(f)).toEqual(auditsAfterFirst)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderAfterFirst)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '10.000', service_amount: '0.000' })

    // Re-signed replay changing only removedAmount must also fail at reserve() on digest mismatch.
    const changedAmount = f.make(Number(command.deviceSequence), {
      actionId: command.actionId,
      idempotencyKey: command.idempotencyKey,
      capturedAt: command.capturedAt,
      operation: 'service.remove',
      clientOrderId: saved.clientOrderId,
      restaurantOrderId: server.id,
      baseVersion: server.updated_at,
      dependsOn: [saved.tail!],
      evidence: command.evidence,
      body: { ...command.body, removedAmount: '0.900' },
    })
    expect(changedAmount.commandDigest).not.toBe(command.commandDigest)
    const amountResponse = await submit(changedAmount)
    expect(amountResponse.status).toBe(409)
    expect(await amountResponse.json()).toMatchObject({ error: 'COMMAND_CHANGED' })
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('1')
    expect(await actionRow(f, command.actionId)).toEqual(actionAfterFirst)
    expect(await actionEvents(f, command.actionId)).toEqual(eventsAfterFirst)
    expect(await removalAuditRows(f)).toEqual(auditsAfterFirst)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderAfterFirst)
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('returns COMMAND_CHANGED when an idempotency key is reused with a new action identity', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const { command } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    const auditsAfterFirst = await removalAuditRows(f)
    expect(auditsAfterFirst).toHaveLength(1)
    const orderAfterFirst = await orderRow(f, saved.clientOrderId)
    const reused = f.make(3, {
      operation: 'service.remove', clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], body: command.body,
      idempotencyKey: command.idempotencyKey, actionId: crypto.randomUUID(),
    })
    const response = await submit(reused)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'COMMAND_CHANGED' })
    expect(await removalActionCount(f, saved.clientOrderId)).toBe('1')
    expect(await removalAuditRows(f)).toEqual(auditsAfterFirst)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderAfterFirst)
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('recovers the recorded outcome of an identical confirmed replay with one audit and a recovered event', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(200)
    const first = await response.json() as { serviceCharge: { removalId: string } }
    const auditsAfterFirst = await removalAuditRows(f)
    expect(auditsAfterFirst).toHaveLength(1)
    const orderAfterFirst = await orderRow(f, saved.clientOrderId)
    const replayed = await submit(command)
    expect(replayed.status).toBe(200)
    expect(await replayed.json()).toEqual(first)
    expect(await removalAuditRows(f)).toEqual(auditsAfterFirst)
    expect(await actionEvents(f, command.actionId)).toEqual(expect.arrayContaining(['received', 'confirmed', 'recovered']))
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderAfterFirst)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '10.000', service_amount: '0.000', service_removal_id: first.serviceCharge.removalId,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rejects a removal whose bill changed on the server and recovers the identical rejected replay', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const digest = await removalDigest(saved)
    const command = f.make(2, {
      operation: 'service.remove', clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      body: {
        reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
        serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
        localRevision: 1, billEvidenceDigest: digest,
      },
    })
    await f.pg.query('update restaurant_orders set updated_at=now() where tenant_id=$1 and id=$2', [f.a.tenantId, server.id])
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const first = await submit(command)
    expect(first.status).toBe(409)
    const outcome = await first.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_BILL_CHANGED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_BILL_CHANGED, errorsAr.codes.SERVICE_CHARGE_BILL_CHANGED)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_BILL_CHANGED',
      attempted: { removedAmount: '1.000', currency: 'KWD' },
      current: { serviceAmount: '1.000', total: '11.000', currency: 'KWD' },
    })
    expect(typeof (outcome.serviceRemoval.current as { updatedAt?: string }).updatedAt).toBe('string')
    const second = await submit(command)
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual(outcome)
    const stored = await actionRow(f, command.actionId)
    expect(stored).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED' })
    expect(await reviewRows(f, command.actionId)).toEqual([])
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each(['rejected', 'conflict'])('restricts %s removal replay after order access changes', async state => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    if (state === 'rejected') {
      await f.pg.query("update restaurant_orders set updated_at=updated_at+interval '1 second' where id=$1", [server.id])
    }
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!], digest: await removalDigest(saved),
      ...(state === 'conflict' ? { removedAmount: '0.900', afterTotal: '10.100' } : {}),
    })
    const expectedCode = state === 'rejected' ? 'SERVICE_CHARGE_BILL_CHANGED' : 'SERVICE_CHARGE_MISMATCH'
    const first = await response.json()
    expect(first).toMatchObject({ outcome: state, reason: expectedCode, serviceRemoval: { current: { total: '11.000' } } })
    expectActionableReason(expectedCode, errorsEn.codes[expectedCode], errorsAr.codes[expectedCode])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await removalAuditRows(f)).toEqual([])
    expect(JSON.stringify(first)).not.toContain('Guest complaint')
    const events = await f.pg.query('select details from pos_offline_action_events where tenant_id=$1 and action_id=$2',
      [f.a.tenantId, command.actionId])
    expect(JSON.stringify(events.rows)).not.toContain('Guest complaint')
    await f.pg.query("update users set role='manager' where id=$1", [f.cashier])
    await grantOverride(f.pg, { role: 'manager', permissionKey: 'takeRestaurantOrders', isGranted: false, tenantId: f.a.tenantId })
    const retry = await submit(command)
    expect(retry.status).toBe(403)
    expect(await retry.json()).toMatchObject({ error: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
    expectActionableReason('SERVICE_CHARGE_REMOVAL_FORBIDDEN', errorsEn.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN, errorsAr.codes.SERVICE_CHARGE_REMOVAL_FORBIDDEN)
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await removalAuditRows(f)).toEqual([])
    const page = await (await fetch('/api/pos/offline/actions?deviceId=' + f.deviceId)).json()
    expect(page.results.find((r: { actionId: string }) => r.actionId === command.actionId).serviceRemoval)
      .toEqual({ reasonCode: first.reason, restricted: true })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('blocks a removal whose creation predecessor is unknown and accepts it in order once the creation lands', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f)
  try {
    const tableId = await createTable(f)
    const line: LocalLine = { id: crypto.randomUUID(), itemId: f.line.itemId, itemName: 'Hummus', quantity: 8, unitPrice: f.line.unitPrice }
    const clientOrderId = crypto.randomUUID()
    const digest = await removalDigest({ clientOrderId, orderType: 'dine_in', items: [line] })
    const creation = f.make(1, {
      clientOrderId,
      body: { orderType: 'dine_in', tableId, items: [line] },
    })
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId, dependsOn: [creation.actionId], digest,
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ outcome: 'blocked', reason: 'DEPENDENCY' })
    expect(await reviewRows(f, command.actionId)).toEqual([])
    expect(await removalAuditRows(f)).toEqual([])
    expect((await f.pg.query<{ count: string }>(
      'select count(*)::text as count from restaurant_orders where tenant_id=$1 and client_order_id=$2',
      [f.a.tenantId, clientOrderId],
    )).rows[0].count).toBe('0')

    const created = await submit(creation)
    expect(created.status).toBe(200)
    const order = await created.json() as { id: string; servicePolicyRevision: number; serviceRateBps: number; serviceAmount: string; total: string }
    expect(order).toMatchObject({ servicePolicyRevision: 1, serviceRateBps: 1000, serviceAmount: '1.000', total: '11.000' })

    const applied = await submit(command)
    expect(applied.status).toBe(200)
    const result = await applied.json() as { id: string; total: string; serviceCharge: { removalId: string } }
    expect(result).toMatchObject({
      id: order.id, total: '10.000',
      serviceCharge: { amount: '0.000', removed: true, removalId: expect.any(String) },
    })
    expect(await removalAuditRows(f)).toHaveLength(1)
    expect(await orderRow(f, clientOrderId)).toMatchObject({
      total: '10.000', service_amount: '0.000', service_removed_amount: '1.000', service_removal_id: result.serviceCharge.removalId,
    })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rolls the removal back when the audit write fails and allows a safe retry of the original command', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command } = removalCommand(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    mockFailRemovalAudit = true
    await expect(submit(command)).rejects.toThrow('activity storage unavailable')
    mockFailRemovalAudit = false
    expect((await f.pg.query<{ count: string }>(
      'select count(*)::text as count from pos_offline_actions where tenant_id=$1 and id=$2',
      [f.a.tenantId, command.actionId],
    )).rows[0].count).toBe('0')
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '11.000', service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
    })

    const retry = await submit(command)
    expect(retry.status).toBe(200)
    const result = await retry.json() as { total: string; serviceCharge: { removalId: string } }
    expect(result).toMatchObject({ total: '10.000', serviceCharge: { removed: true, removalId: expect.any(String) } })
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata.removedAmount).toBe('1.000')
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({
      total: '10.000', service_amount: '0.000', service_removal_id: result.serviceCharge.removalId,
    })
  } finally {
    mockFailRemovalAudit = false
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rejects a removal of a bill whose frozen service rate no longer applies a charge', async () => {
  const f = await serviceCommands({ enabled: false })
  const { client, saved, server } = await syncedBill(f)
  try {
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_NOT_APPLIED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_NOT_APPLIED, errorsAr.codes.SERVICE_CHARGE_NOT_APPLIED)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_NOT_APPLIED',
      current: { serviceAmount: '0.000', total: '10.000' },
    })
    expect(storedState(await actionRow(f, command.actionId))).toBe('rejected')
    expect(await removalAuditRows(f)).toEqual([])
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await orderRow(f, saved.clientOrderId)).toMatchObject({ total: '10.000', service_removed_amount: null })
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('rejects a removal of an already removed bill and shows the accepted zero-service state', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const removalId = crypto.randomUUID()
    await f.pg.query(
      'update restaurant_orders set service_removed_at=now(), service_removal_id=$1, service_removed_amount=$2, service_amount=$3, total=$4 where tenant_id=$5 and id=$6',
      [removalId, '1.000', '0.000', '10.000', f.a.tenantId, server.id],
    )
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string; serviceRemoval: Record<string, unknown> }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expectActionableReason(outcome.reason, errorsEn.codes.SERVICE_CHARGE_ALREADY_REMOVED, errorsAr.codes.SERVICE_CHARGE_ALREADY_REMOVED)
    expect(outcome.serviceRemoval).toMatchObject({
      reasonCode: 'SERVICE_CHARGE_ALREADY_REMOVED',
      current: { removed: true, removalId, serviceAmount: '0.000', total: '10.000' },
    })
    expect(storedState(await actionRow(f, command.actionId))).toBe('rejected')
    expect(await orderRow(f, saved.clientOrderId)).toEqual(orderBefore)
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it.each([
  ['', 'SERVICE_CHARGE_REASON_REQUIRED'],
  ['   ', 'SERVICE_CHARGE_REASON_REQUIRED'],
  ['x'.repeat(501), 'SERVICE_CHARGE_REASON_INVALID'],
  [12, 'SERVICE_CHARGE_REASON_INVALID'],
] as const)('rejects a removal with the reason refusal of an invalid reason before any financial change', async (reason, code) => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved), reason,
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'rejected', reason: code })
    expectActionableReason(code, errorsEn.codes[code], errorsAr.codes[code])
    expect(storedState(await actionRow(f, command.actionId))).toBe('rejected')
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

it('quarantines a removal whose offline authority has expired without any financial effect', async () => {
  const f = await serviceCommands()
  const { client, saved, server } = await syncedBill(f)
  try {
    await f.pg.query("update pos_offline_grants set issued_at=now()-interval '2 hours', expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2", [f.a.tenantId, f.grantId])
    const orderBefore = await orderRow(f, saved.clientOrderId)
    const { command, response } = await directRemoval(f, {
      sequence: 2, clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      digest: await removalDigest(saved),
    })
    expect(response.status).toBe(409)
    const outcome = await response.json() as { outcome: string; reason: string }
    expect(outcome).toMatchObject({ outcome: 'quarantined', reason: 'EXPIRED' })
    expectActionableReason(outcome.reason, errorsEn.codes.OFFLINE_EXPIRED, errorsAr.codes.OFFLINE_EXPIRED)
    expect(storedState(await actionRow(f, command.actionId))).toBe('quarantined')
    expect(await reviewRows(f, command.actionId)).toEqual([{ state: 'open', category: 'quarantine', reason_code: 'EXPIRED' }])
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
