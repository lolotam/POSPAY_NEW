/** @jest-environment node */
import 'fake-indexeddb/auto'
import '@/lib/db/test-support/offline-cash'
import { setup, login, call, prove, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { POST as challenge } from '@/app/api/pos/offline/challenges/route'
import { GET as actionsList } from '@/app/api/pos/offline/actions/route'
import { POST as syncRoute } from '@/app/api/pos/offline/sync/route'
import { PUT as issueCredit } from '@/app/api/pos/offline/devices/[deviceId]/credit/route'
import { POST as snapshotRoute } from '@/app/api/pos/offline/snapshot/route'
import { closeOpenTableShift as closeShift } from '@/lib/db/test-support/offline-late'
import { POST as reconcileRoute } from '@/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
import { POST as rejectRoute } from '@/app/api/pos/offline/reviews/[reviewId]/reject/route'
import { POST as resolveRoute } from '@/app/api/pos/offline/reviews/[reviewId]/resolve/route'
import { GET as reviewsRoute } from '@/app/api/pos/offline/reviews/route'
import { NextRequest } from 'next/server'
import { POST as removeServiceChargeRoute } from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import { subMoney } from '@/lib/money'
import { openStore } from '@/lib/pos/offline/store'
import { partitionKey } from '@/lib/pos/offline/crypto'
import { accept, availableCredit, chargeAccount, confirmCash, prepareCash, receipts, restore, type LocalBill, type LocalLine, type QueueContext } from '@/lib/pos/offline/queue'
import { quoteBill, quoteCash, type CashRules } from '@/lib/pos/offline/cash'
import { receiptLines } from '@/lib/pos/offline/documents'
import { syncOnce } from '@/lib/pos/offline/sync'
import { parseOfflineServicePolicy, billEvidenceDigest, billEvidenceFromBill, type OfflineServicePolicy } from '@/lib/pos/offline/service-evidence'

async function serviceCommands(options: { enabled?: boolean; rateBps?: number | null; revision?: number } = {}) {
  const { enabled = true, revision = 1 } = options
  const rateBps = enabled ? (options.rateBps ?? 1000) : null
  const f0 = await setup()
  await f0.pg.query('update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2, service_charge_revision=$3, service_charge_updated_at=now() where id=$4', [enabled, rateBps, revision, f0.a.tenantId])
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

async function refreshSnapshot(f: Fixture) {
  const response = await call(snapshotRoute, {
    deviceId: f.deviceId, grantId: f.grantId, grant: f.token, openingId: f.scope.openingId,
    ...await prove(f.key, { deviceId: f.deviceId, purpose: 'prepare' }),
  })
  if (!response.ok) throw Error(await response.text())
  const data = await response.json()
  return data as {
    snapshotId: string
    manifest: string
    content: {
      servicePolicy?: unknown
      credit?: QueueContext['credit']
      prices: unknown
      bills: Array<{ id: string; updatedAt: string; items: LocalLine[]; serviceRemovedAt?: string | null; serviceRemovalId?: string | null; serviceRemovedAmount?: string | null; serviceAmount?: string | null; serviceBase?: string | null; serviceRateBps?: number | null; servicePolicyRevision?: number | null; serviceCurrency?: string | null }>
    }
  }
}

function connectClient(q: QueueContext) {
  let loseNext = false
  const connect = (lose = false) => {
    loseNext = lose
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => JSON.stringify(partitionKey(q.scope)) }, configurable: true })
    global.fetch = async (path, init) => {
      if (path === '/api/auth/session') return Response.json({ user: { id: q.scope.userId, tenantId: q.scope.tenantId } })
      const url = String(path)
      if (url.includes('/actions?')) return actionsList(new Request(origin + url, { headers: { host: new URL(origin).host } }))
      const body = JSON.parse(String(init?.body)) as object
      if (url.endsWith('/challenges')) return call(challenge, body)
      const res = await call(syncRoute, body)
      if (!res.ok) throw Error(await res.text())
      if (loseNext) { loseNext = false; throw Error('Lost after commit') }
      return res
    }
  }
  return { connect }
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
  tx.objectStore('authority').put({ snapshotId: q.snapshotId }, partitionKey(scope))
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? Error('aborted'))
  })
  return { db, q, item: item.name, ...connectClient(q) }
}

async function saleRows(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{ id: string; total: string; service_policy_revision: number | null; service_rate_bps: number | null; service_base: string | null; service_amount: string | null; service_removal_id: string | null }>(
    'select s.id,s.total,s.service_policy_revision,s.service_rate_bps,s.service_base,s.service_amount,s.service_removal_id from sales s join restaurant_orders o on o.tenant_id=s.tenant_id and o.id=s.restaurant_order_id where s.tenant_id=$1 and o.client_order_id=$2 order by s.created_at',
    [f.a.tenantId, clientOrderId],
  )).rows
}

async function serviceLineRows(f: Fixture, saleId: string) {
  return (await f.pg.query<{ total: string; line_kind: string }>(
    "select total,line_kind from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'",
    [f.a.tenantId, saleId],
  )).rows
}

async function orderRow(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{ id: string; status: string; total: string; service_policy_revision: number | null; service_rate_bps: number | null; service_base: string | null; service_amount: string | null; service_currency: string | null; service_removed_at: Date | string | null; service_removed_amount: string | null; service_removal_id: string | null; pending_offline_action_id: string | null }>(
    'select id,status,total,service_policy_revision,service_rate_bps,service_base,service_amount,service_currency,service_removed_at,service_removed_amount,service_removal_id,pending_offline_action_id from restaurant_orders where tenant_id=$1 and client_order_id=$2',
    [f.a.tenantId, clientOrderId],
  )).rows[0]
}

async function actionRow(f: Fixture, actionId: string) {
  return (await f.pg.query<{ state: string; reason_code: string | null; restaurant_order_id: string | null; sale_id: string | null }>(
    'select state,reason_code,restaurant_order_id,sale_id from pos_offline_actions where tenant_id=$1 and id=$2',
    [f.a.tenantId, actionId],
  )).rows[0]
}

async function reviewRow(f: Fixture, actionId: string) {
  return (await f.pg.query<{ id: string; state: string; category: string; reason_code: string | null; chain_digest: string; original_amount: string | null; unresolved_amount: string | null; currency: string | null }>(
    'select id,state,category,reason_code,chain_digest,original_amount,unresolved_amount,currency from pos_offline_reviews where tenant_id=$1 and action_id=$2 order by opened_at desc limit 1',
    [f.a.tenantId, actionId],
  )).rows[0]
}

async function removalAuditRows(f: Fixture) {
  return (await f.pg.query<{ user_id: string; metadata: Record<string, unknown> }>(
    "select user_id,metadata from activity_logs where tenant_id=$1 and metadata->>'event'='service_charge_removed' order by created_at",
    [f.a.tenantId],
  )).rows
}

function lateDecision(f: Fixture, review: { id: string; chain_digest: string }, closingEntryId: string, counted: string, cashRetained: string) {
  login(f.colleague, f.a.tenantId, 'manager')
  const decision = {
    decisionId: crypto.randomUUID(), expectedReviewVersion: '1', chainDigest: review.chain_digest,
    openingEntryId: f.scope.openingId, closingEntryId, cashAlreadyCounted: counted,
    cashReceivedSeparately: subMoney(cashRetained, counted, 'KWD'), currency: 'KWD',
    evidenceReference: 'Signed drawer count 42', reason: 'Original invoice received after closure',
  }
  return {
    decision,
    post: (patch: object = {}) => call(reconcileRoute, { ...decision, ...patch }, { reviewId: review.id }),
  }
}

async function conflictingRemoval(f: Fixture) {
  const client = await registerClient(f)
  const { db, q } = client
  const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
  client.connect()
  await syncRounds(db, q, 2)
  const order = (await f.pg.query<{ restaurant_order_id: string }>(
    'select restaurant_order_id from pos_offline_actions where tenant_id=$1 and id=$2',
    [f.a.tenantId, saved.tail],
  )).rows[0]
  await f.pg.query('update restaurant_orders set service_rate_bps=1500 where tenant_id=$1 and id=$2', [f.a.tenantId, order.restaurant_order_id])
  const removed = await removeLocal(f, db, q, saved)
  const removalActionId = removed.tail!
  await syncRounds(db, q, 2)
  return { ...client, saved, orderId: order.restaurant_order_id, removed, removalActionId, review: await reviewRow(f, removalActionId) }
}

it('publishes versioned service policy evidence in the offline snapshot', async () => {
  const f = await serviceCommands()
  try {
    expect(f.content.serviceEvidenceVersion).toBe(1)
    expect(parseOfflineServicePolicy(f.content.servicePolicy)).toEqual({
      version: 1, enabled: true, percentage: '10.00', rateBps: 1000, revision: 1, currency: 'KWD', eligible: true,
    })
  } finally {
    await f.pg.close()
  }
}, 120000)

it('creates a dine-in offline order at 10% and quotes 1.000 service on 10.000 base', async () => {
  const f = await serviceCommands()
  const { db, q } = await registerClient(f)
  try {
    const { saved, line } = await createLocalBill(f, db, q, 'dine_in', 8)
    expect(saved).toMatchObject({
      serviceState: 'applied', serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD', localRevision: 1,
    })
    const quote = quoteCash(saved, rulesFor(f, q.service))
    expect(quote).toMatchObject({ amount: '11.000', cashRetained: '11.000', change: '9.000' })
    expect(quote.request).toMatchObject({
      subtotal: '10.000', total: '11.000', serviceAmount: '1.000', serviceBase: '10.000',
      serviceRateBps: 1000, servicePolicyRevision: '1',
    })
    const prepared = await prepareCash(db, q, saved, quote)
    expect(prepared).toMatchObject({ protectedAttempt: true, localRevision: 2 })
    await confirmCash(db, q, prepared.tail!)
    const [receipt] = await receipts(db, q)
    expect(receipt).toMatchObject({
      amount: '11.000', request: { serviceAmount: '1.000', serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: '1' },
    })
    expect(receiptLines(receipt, 'en').map((row) => row.text)).toContain('Service charge (10%) 1.000 KWD')
    expect(line.quantity).toBe(8)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('restores an accepted offline bill and its service evidence after a restart', async () => {
  const f = await serviceCommands()
  const { db, q } = await registerClient(f)
  const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
  db.close()
  const reopened = await openStore()
  try {
    const state = await restore(reopened, q)
    expect(state.bills).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({
      serviceState: 'applied', serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD',
    })
    const quote = quoteCash(state.bills[0], rulesFor(f, q.service))
    expect(quote).toMatchObject({ amount: '11.000', service: { amount: '1.000', base: '10.000' } })
    expect(state.actions).toHaveLength(1)
    expect(saved.localRevision).toBe(1)
  } finally {
    reopened.close()
    await f.pg.close()
  }
}, 120000)

it('syncs one credit invoice including service', async () => {
  const f = await serviceCommands()
  const customerId = crypto.randomUUID()
  try {
    await f.pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',10.000)", [f.a.tenantId, customerId])
    const issued = await call(issueCredit, {
      currency: 'KWD', settingsRevision: '0', grantId: f.grantId, reason: 'Dinner service',
      allocations: [{ customerId, amount: '10.000' }],
    }, { deviceId: f.deviceId })
    expect(issued.ok).toBe(true)
    const fresh = await refreshSnapshot(f)
    const { db, q, connect } = await registerClient(f, {
      snapshotId: fresh.snapshotId, credit: fresh.content.credit, customerIds: [customerId],
      evidence: { manifest: fresh.manifest, prices: fresh.content.prices },
    })
    try {
      const header = { orderType: 'dine_in' as const, tableId: await createTable(f), customerId,
        items: [{ ...f.line, itemName: 'Hummus', quantity: 4 }] }
      const bill = await accept(db, q, { ...header, clientOrderId: crypto.randomUUID(), localRevision: 0 }, 'order.create', header)
      const sale = await chargeAccount(db, q, bill, quoteBill(bill, rulesFor(f, q.service)))
      expect((await availableCredit(db, q)).remaining).toBe('4.500')
      expect(await receipts(db, q)).toMatchObject([{ amount: '5.500', request: { serviceAmount: '0.500' } }])
      connect()
      await syncRounds(db, q)
      expect(await actionRow(f, sale.tail!)).toMatchObject({ state: 'confirmed' })
      expect(await saleRows(f, bill.clientOrderId)).toMatchObject([{ total: '5.500', service_amount: '0.500' }])
      expect((await f.pg.query('select consumed_amount from pos_offline_credit_allocations where tenant_id=$1 and customer_id=$2',
        [f.a.tenantId, customerId])).rows).toEqual([{ consumed_amount: '5.500' }])
    } finally {
      db.close()
    }
  } finally {
    await f.pg.close()
  }
}, 120000)

it('removes service as the first snapshot edit', async () => {
  const f = await serviceCommands()
  try {
    const id = f.a1.order.id
    await f.pg.query(`update restaurant_orders set order_type='dine_in', table_id=$1, service_rate_bps=1000,
      service_policy_revision=1, service_currency='KWD', service_base=1.250, service_amount=0.125, total=1.375
      where tenant_id=$2 and id=$3`, [await createTable(f), f.a.tenantId, id])
    const fresh = await refreshSnapshot(f)
    const row = fresh.content.bills.find(b => b.id === id)!
    const bill: LocalBill = {
      clientOrderId: id, restaurantOrderId: id, confirmedVersion: row.updatedAt, localRevision: 0,
      orderType: 'dine_in', items: row.items, serviceState: 'applied', serviceRateBps: row.serviceRateBps,
      servicePolicyRevision: String(row.servicePolicyRevision), serviceCurrency: row.serviceCurrency,
      serviceAmount: row.serviceAmount!, serviceBase: row.serviceBase!,
    }
    const { db, q, connect } = await registerClient(f, {
      snapshotId: fresh.snapshotId, snapshotBills: new Map([[id, bill]]),
      evidence: { manifest: fresh.manifest, prices: fresh.content.prices },
    })
    try {
      await expect(removeLocal(f, db, q, { ...bill, confirmedVersion: new Date(0).toISOString() }))
        .rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')
      const removed = await removeLocal(f, db, q, bill)
      expect(removed).toMatchObject({ localRevision: 1, serviceState: 'pending_removal', serviceAmount: '0.000' })
      await expect(removeLocal(f, db, q, bill)).rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')
      expect((await restore(db, q)).actions).toMatchObject([{ dependsOn: [], baseVersion: row.updatedAt }])
      connect()
      await syncRounds(db, q)
      expect(await actionRow(f, removed.tail!)).toMatchObject({ state: 'confirmed', restaurant_order_id: id })
      expect(await removalAuditRows(f)).toHaveLength(1)
    } finally {
      db.close()
    }
  } finally {
    await f.pg.close()
  }
}, 120000)

it('settles the original 10% historical rate after the tenant policy changes to 15%', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    const { quote } = await settleLocal(f, db, q, saved)
    expect(quote).toMatchObject({ amount: '11.000', service: { rateBps: 1000, amount: '1.000' } })
    await f.pg.query('update tenants set service_charge_rate_bps=1500, service_charge_revision=2, service_charge_updated_at=now() where id=$1', [f.a.tenantId])
    connect()
    await syncRounds(db, q, 3)
    expect((await f.pg.query(
      "select details from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type='service_policy_diff'",
      [f.a.tenantId, saved.tail!],
    )).rows).toMatchObject([{ details: {
      captured: { enabled: true, rateBps: 1000, revision: 1 },
      current: { enabled: true, rateBps: 1500, revision: 2 },
    } }])
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({
      total: '11.000', service_policy_revision: 1, service_rate_bps: 1000, service_base: '10.000', service_amount: '1.000',
    })
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({
      total: '11.000', service_policy_revision: 1, service_rate_bps: 1000, service_base: '10.000', service_amount: '1.000',
    })
    const lines = await serviceLineRows(f, sales[0].id)
    expect(lines).toEqual([{ total: '1.000', line_kind: 'service_charge' }])
    const actions = (await f.pg.query<{ operation: string; state: string }>('select operation,state from pos_offline_actions where tenant_id=$1 and client_order_id=$2', [f.a.tenantId, saved.clientOrderId])).rows
    expect(actions.map(row => row.operation).sort()).toEqual(['order.complete', 'order.create', 'sale.create'])
    expect(actions.filter((row) => row.operation === 'sale.create')).toHaveLength(1)
    expect(actions.every((row) => row.state === 'confirmed')).toBe(true)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('uses a fresh snapshot at 15% revision 2 for a newly replayed order', async () => {
  const f = await serviceCommands()
  try {
    await f.pg.query('update tenants set service_charge_rate_bps=1500, service_charge_revision=2, service_charge_updated_at=now() where id=$1', [f.a.tenantId])
    const fresh = await refreshSnapshot(f)
    expect(parseOfflineServicePolicy(fresh.content.servicePolicy)).toEqual({
      version: 1, enabled: true, percentage: '15.00', rateBps: 1500, revision: 2, currency: 'KWD', eligible: true,
    })
    const tableId = await createTable(f)
    const lineId = crypto.randomUUID()
    const command = f.make(1, {
      snapshotId: fresh.snapshotId,
      evidence: { prices: fresh.content.prices, manifest: fresh.manifest },
      body: { orderType: 'dine_in', tableId, items: [{ id: lineId, itemId: f.line.itemId, quantity: 8, unitPrice: f.line.unitPrice }] },
    })
    const response = await submit(command)
    expect(response.status).toBe(200)
    const order = await response.json()
    expect(order).toMatchObject({
      servicePolicyRevision: 2, serviceRateBps: 1500, serviceBase: '10.000', serviceAmount: '1.500', total: '11.500',
    })
    const stored = await orderRow(f, command.clientOrderId)
    expect(stored).toMatchObject({
      service_policy_revision: 2, service_rate_bps: 1500, service_base: '10.000', service_amount: '1.500', total: '11.500',
    })
  } finally {
    await f.pg.close()
  }
}, 120000)

it('replays a committed removal and cash sale exactly once after a lost sync response', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    const removed = await removeLocal(f, db, q, saved)
    const { prepared } = await settleLocal(f, db, q, removed)
    const saleActionId = prepared.tail!
    connect(true)
    await expect(syncOnce(db, q, new AbortController().signal)).rejects.toThrow('Lost after commit')
    expect((await restore(db, q)).actions.find(a => a.actionId === saleActionId)?.state).toBe('unknown')
    expect((await actionRow(f, saleActionId)).state).toBe('confirmed')
    await syncRounds(db, q, 3)
    expect((await actionRow(f, saleActionId)).state).toBe('confirmed')
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '10.000', service_amount: '0.000' })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
    expect(await receipts(db, q)).toHaveLength(1)
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata).toMatchObject({
      removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000', reason: 'Guest complaint', origin: 'offline',
    })
    const state = await restore(db, q)
    expect(state.actions.every((action) => action.state === 'confirmed')).toBe(true)
    const bill = state.bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    expect(bill).toMatchObject({ serviceState: 'removed', serviceAmount: '0.000' })
    expect(bill.serviceRemovalId).toEqual(audits[0].metadata.removalId)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('returns a confirmed removal in a fresh snapshot and settles it at 10.000 without a duplicate removal', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    const removed = await removeLocal(f, db, q, saved)
    connect()
    await syncRounds(db, q, 2)
    const removalActionId = removed.tail!
    expect((await actionRow(f, removalActionId)).state).toBe('confirmed')
    const fresh = await refreshSnapshot(f)
    const orderId = (await actionRow(f, removalActionId)).restaurant_order_id
    const bill = fresh.content.bills.find((row) => row.id === orderId)
    expect(bill).toMatchObject({ serviceAmount: '0.000', serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: 1, serviceCurrency: 'KWD' })
    expect(bill?.serviceRemovedAt).toEqual(expect.any(String))
    expect(bill?.serviceRemovedAmount).toBe('1.000')
    expect(bill?.serviceRemovalId).toEqual(expect.any(String))
    const restoredBill = (await restore(db, q)).bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    expect(restoredBill).toMatchObject({ serviceState: 'removed', serviceAmount: '0.000', serviceRemovalId: bill?.serviceRemovalId })
    const { quote } = await settleLocal(f, db, q, restoredBill)
    expect(quote).toMatchObject({
      amount: '10.000', service: { removed: true, state: 'removed', amount: '0.000', removalId: bill?.serviceRemovalId },
    })
    await syncRounds(db, q, 3)
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '10.000', service_amount: '0.000', service_removal_id: bill?.serviceRemovalId })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata.removalId).toBe(bill?.serviceRemovalId)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('rounds fractional service half up to 0.125 on a 1.250 bill and stores one service line', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 1)
    const { quote } = await settleLocal(f, db, q, saved)
    expect(quote).toMatchObject({ amount: '1.375', change: '18.625', service: { base: '1.250', amount: '0.125' } })
    connect()
    await syncRounds(db, q, 3)
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '1.375', service_base: '1.250', service_amount: '0.125', service_rate_bps: 1000 })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([{ total: '0.125', line_kind: 'service_charge' }])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('settles two independent offline bills with their own service evidence once each', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const first = await createLocalBill(f, db, q, 'dine_in', 8)
    const second = await createLocalBill(f, db, q, 'dine_in', 1)
    await settleLocal(f, db, q, first.saved)
    await settleLocal(f, db, q, second.saved)
    connect()
    await syncRounds(db, q, 3)
    const firstSales = await saleRows(f, first.saved.clientOrderId)
    const secondSales = await saleRows(f, second.saved.clientOrderId)
    expect(firstSales).toHaveLength(1)
    expect(secondSales).toHaveLength(1)
    expect(firstSales[0]).toMatchObject({ total: '11.000', service_amount: '1.000' })
    expect(secondSales[0]).toMatchObject({ total: '1.375', service_amount: '0.125' })
    expect(await serviceLineRows(f, firstSales[0].id)).toHaveLength(1)
    expect(await serviceLineRows(f, secondSales[0].id)).toHaveLength(1)
    expect(await receipts(db, q)).toHaveLength(2)
    const states = (await f.pg.query<{ state: string }>('select state from pos_offline_actions where tenant_id=$1', [f.a.tenantId])).rows
    expect(states.every((row) => row.state === 'confirmed')).toBe(true)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('settles takeaway offline cash with zero service and no service_charge line', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'takeaway', 8)
    expect(saved.serviceState).toBeUndefined()
    expect(saved).toMatchObject({ serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD' })
    const { quote } = await settleLocal(f, db, q, saved)
    expect(quote).toMatchObject({ amount: '10.000', service: { amount: '0.000', base: '0.000', rateBps: 1000 } })
    expect(quote.request).toMatchObject({ serviceAmount: '0.000', serviceBase: '0.000', serviceRateBps: 1000, servicePolicyRevision: '1' })
    connect()
    await syncRounds(db, q, 3)
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({ total: '10.000', service_rate_bps: 1000, service_policy_revision: 1, service_amount: '0.000', service_base: '0.000' })
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '10.000', service_amount: '0.000', service_base: '0.000', service_rate_bps: 1000, service_policy_revision: 1 })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('settles a disabled service policy at zero with its captured revision', async () => {
  const f = await serviceCommands({ enabled: false, revision: 2 })
  const { db, q, connect } = await registerClient(f)
  try {
    expect(parseOfflineServicePolicy(f.content.servicePolicy)).toEqual({
      version: 1, enabled: false, percentage: '0.00', rateBps: 0, revision: 2, currency: 'KWD', eligible: true,
    })
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    expect(saved).toMatchObject({ serviceState: 'applied', serviceRateBps: 0, servicePolicyRevision: '2' })
    const { quote } = await settleLocal(f, db, q, saved)
    expect(quote).toMatchObject({ amount: '10.000', service: { amount: '0.000', base: '10.000', rateBps: 0, policyRevision: '2' } })
    expect(quote.request).toMatchObject({ serviceAmount: '0.000', serviceBase: '10.000', serviceRateBps: 0, servicePolicyRevision: '2' })
    connect()
    await syncRounds(db, q, 3)
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '10.000', service_amount: '0.000', service_base: '10.000', service_rate_bps: 0, service_policy_revision: 2 })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('settles the seeded legacy order without a service snapshot at zero service', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const order = f.content.bills.find((row: { id: string }) => row.id === f.a1.order.id) as {
      id: string; updatedAt: string; orderType: 'takeaway'; items: Array<{ id: string; itemId: string; quantity: number; unitPrice: string }>;
      servicePolicyRevision: null; serviceRateBps: null; serviceBase: null; serviceAmount: null; serviceCurrency: null;
    }
    expect(order).toMatchObject({
      id: f.a1.order.id, orderType: 'takeaway', servicePolicyRevision: null, serviceRateBps: null, serviceBase: null,
      serviceAmount: null, serviceCurrency: null,
    })
    const { servicePolicyRevision: _legacyPolicyRevision, serviceRateBps: _legacyRateBps, serviceBase: _legacyBase,
      serviceAmount: _legacyAmount, serviceCurrency: _legacyCurrency, ...legacyFields } = order
    const legacy: LocalBill = { ...legacyFields, clientOrderId: order.id, restaurantOrderId: order.id, localRevision: 0, confirmedVersion: order.updatedAt }
    expect(legacy.serviceState).toBeUndefined()
    expect(legacy.serviceRateBps).toBeUndefined()
    const quote = quoteCash(legacy, rulesFor(f, q.service))
    expect(quote.amount).toBe('1.250')
    expect(quote.request).not.toHaveProperty('serviceAmount')
    expect(quote).not.toHaveProperty('service')
    await settleLocal(f, db, q, legacy)
    connect()
    await syncRounds(db, q, 2)
    const sales = (await f.pg.query<{ total: string; service_amount: string | null; service_base: string | null }>(
      'select total,service_amount,service_base from sales where tenant_id=$1 and restaurant_order_id=$2',
      [f.a.tenantId, f.a1.order.id],
    )).rows
    expect(sales).toHaveLength(1)
    expect(sales[0]).toEqual({ total: '1.250', service_amount: null, service_base: null })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('recomputes service after an offline quantity edit and settles the revised total', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved, line } = await createLocalBill(f, db, q, 'dine_in', 8)
    const edited = await accept(db, q, { ...saved, items: [{ ...line, quantity: 9 }] }, 'line.update', { id: line.id, quantity: 9 })
    const quote = quoteCash(edited, rulesFor(f, q.service))
    expect(quote).toMatchObject({ amount: '12.375', service: { base: '11.250', amount: '1.125' } })
    expect(quote.request).toMatchObject({ subtotal: '11.250', total: '12.375', serviceAmount: '1.125', serviceBase: '11.250' })
    const prepared = await prepareCash(db, q, edited, quote)
    await confirmCash(db, q, prepared.tail!)
    connect()
    await syncRounds(db, q, 3)
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({ total: '12.375', service_base: '11.250', service_amount: '1.125' })
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '12.375', service_base: '11.250', service_amount: '1.125' })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([{ total: '1.125', line_kind: 'service_charge' }])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('confirms an offline removal and cash sale with original operator, device, reason and origin audit', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    const removed = await removeLocal(f, db, q, saved)
    const removalActionId = removed.tail!
    connect()
    await syncRounds(db, q, 2)
    expect((await actionRow(f, removalActionId)).state).toBe('confirmed')
    const restoredBill = (await restore(db, q)).bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    const { quote } = await settleLocal(f, db, q, restoredBill)
    expect(quote).toMatchObject({ amount: '10.000', service: { amount: '0.000', removed: true } })
    await syncRounds(db, q, 3)
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].user_id).toBe(f.cashier)
    const meta = audits[0].metadata
    expect(meta).toMatchObject({
      event: 'service_charge_removed', reason: 'Guest complaint', removedAmount: '1.000', beforeTotal: '11.000',
      afterTotal: '10.000', currency: 'KWD', branchId: f.scope.branchId, policyRevision: '1',
      origin: 'offline', offlineActionId: removalActionId, deviceId: f.deviceId,
    })
    expect(meta.capturedAt).toEqual(expect.any(String))
    const removalId = meta.removalId
    expect(removalId).toEqual(expect.any(String))
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({
      total: '10.000', service_amount: '0.000', service_removed_amount: '1.000', service_removal_id: removalId,
      service_rate_bps: 1000, service_policy_revision: 1, service_base: '10.000',
    })
    expect(order.service_removed_at).not.toBeNull()
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ total: '10.000', service_amount: '0.000', service_removal_id: removalId })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
    const [receipt] = await receipts(db, q)
    expect(receiptLines(receipt, 'en').some(row => row.text.startsWith('Service charge'))).toBe(false)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('holds a tampered 0.900 service sale for manager review and keeps the local receipt visible', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    connect()
    await syncRounds(db, q, 1)
    const quote = quoteCash(saved, rulesFor(f, q.service))
    const tampered = { ...quote, request: { ...quote.request, serviceAmount: '0.900' } }
    const prepared = await prepareCash(db, q, saved, tampered)
    await confirmCash(db, q, prepared.tail!)
    const saleActionId = prepared.tail!
    await syncRounds(db, q, 2)
    const action = await actionRow(f, saleActionId)
    expect(action).toMatchObject({ state: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH' })
    const review = await reviewRow(f, saleActionId)
    expect(review).toMatchObject({ state: 'open', category: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH', original_amount: '11.000', unresolved_amount: '11.000', currency: 'KWD' })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])
    const allReceipts = await receipts(db, q)
    expect(allReceipts).toHaveLength(1)
    expect(allReceipts[0]).toMatchObject({ amount: '11.000', request: { serviceAmount: '0.900', total: '11.000' } })
    expect(receiptLines(allReceipts[0], 'en').map((row) => row.text)).toContain('Service charge (10%) 0.900 KWD')
    const state = await restore(db, q)
    expect(state.bills.find((row) => row.clientOrderId === saved.clientOrderId)).toMatchObject({ serviceState: 'applied', protectedAttempt: true })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('holds a tampered 12.000 total sale for manager review as SERVICE_CHARGE_MISMATCH', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    connect()
    await syncRounds(db, q, 1)
    const quote = quoteCash(saved, rulesFor(f, q.service))
    const tampered = { ...quote, request: { ...quote.request, total: '12.000' } }
    const prepared = await prepareCash(db, q, saved, tampered)
    await confirmCash(db, q, prepared.tail!)
    const saleActionId = prepared.tail!
    await syncRounds(db, q, 2)
    expect(await actionRow(f, saleActionId)).toMatchObject({ state: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH' })
    const review = await reviewRow(f, saleActionId)
    expect(review).toMatchObject({ state: 'open', category: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH', currency: 'KWD' })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])
    const [receipt] = await receipts(db, q)
    expect(receipt).toMatchObject({ amount: '11.000', request: { total: '12.000', serviceAmount: '1.000' } })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('holds an offline removal changed by a server rate update as a mismatch conflict with current totals', async () => {
  const f = await serviceCommands()
  const client = await conflictingRemoval(f)
  try {
    const { db, q, saved, removalActionId, review } = client
    expect(review).toMatchObject({ state: 'open', category: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH' })
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH' })
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({
      total: '11.000', service_rate_bps: 1500, service_amount: '1.000', service_base: '10.000',
      service_removed_amount: null, service_removal_id: null,
    })
    expect(order.service_removed_at).toBeNull()
    const bill = (await restore(db, q)).bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    expect(bill).toMatchObject({
      serviceState: 'removal_conflict', serviceRateBps: 1500, serviceBase: '10.000', serviceAmount: '1.500',
      servicePolicyRevision: '1', serviceCurrency: 'KWD', total: '11.500',
      serviceRemoval: {
        reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', beforeTotal: '11.000', afterTotal: '10.000',
        rejection: {
          reasonCode: 'SERVICE_CHARGE_MISMATCH', attemptedAmount: '1.000', currentService: '1.500',
          currentTotal: '11.500', currentCurrency: 'KWD', currentRateBps: 1500, currentServiceBase: '10.000',
          currentPolicyRevision: '1', reviewRequired: true,
        },
      },
    })
    expect(bill.serviceRemoval?.rejection?.updatedAt).toEqual(expect.any(String))
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('lets a manager reject a conflicting removal review without mutating the server bill', async () => {
  const f = await serviceCommands()
  const client = await conflictingRemoval(f)
  try {
    const { saved, removalActionId, review } = client
    login(f.colleague, f.a.tenantId, 'manager')
    const decisionId = crypto.randomUUID()
    const response = await call(rejectRoute, { decisionId, expectedReviewVersion: '1', reason: 'Bill must be reviewed at the register' }, { reviewId: review.id })
    expect(response.status).toBe(200)
    const output = await response.json()
    expect(output).toMatchObject({ decision: 'reject', decisionId, reviewId: review.id, actionId: removalActionId })
    const action = await actionRow(f, removalActionId)
    expect(action).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_MISMATCH' })
    const stored = (await f.pg.query<{ result: Record<string, unknown> }>('select result from pos_offline_actions where tenant_id=$1 and id=$2', [f.a.tenantId, removalActionId])).rows[0]
    expect(stored.result).toMatchObject({ reasonCode: 'SERVICE_CHARGE_MISMATCH', decision: { decision: 'reject', decisionId } })
    expect((await reviewRow(f, removalActionId)).state).toBe('resolved')
    const order = await orderRow(f, saved.clientOrderId)
    expect(order).toMatchObject({ service_rate_bps: 1500, service_removed_amount: null, service_removal_id: null })
    expect(order.service_removed_at).toBeNull()
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('lists only reject for a removal review and refuses a non-reject resolution', async () => {
  const f = await serviceCommands()
  const client = await conflictingRemoval(f)
  try {
    const { removalActionId, review } = client
    login(f.colleague, f.a.tenantId, 'manager')
    const list = await reviewsRoute(new Request(origin + '/api/pos/offline/reviews?branchId=' + f.scope.branchId, { headers: { host: new URL(origin).host, origin } }))
    expect(list.status).toBe(200)
    const page = await list.json()
    const row = page.results.find((item: { actionId: string }) => item.actionId === removalActionId)
    expect(row).toMatchObject({ actionId: removalActionId, operation: 'service.remove', decisions: ['reject'] })
    const response = await call(resolveRoute, {
      decisionId: crypto.randomUUID(), expectedReviewVersion: '1', reason: 'Accept the saved action', decision: 'accept_valid_action',
    }, { reviewId: review.id })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toBe('FINANCIAL_REVIEW_REQUIRED')
    expect((await actionRow(f, removalActionId)).state).toBe('conflict')
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('holds a removed-service sale after shift close and reconciles it once for 10.000 with zero service', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    await removeLocal(f, db, q, saved)
    connect()
    await syncRounds(db, q, 2)
    const restoredBill = (await restore(db, q)).bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    const { prepared } = await settleLocal(f, db, q, restoredBill)
    const saleActionId = prepared.tail!
    const closingEntryId = await closeShift(f, '10.000')
    await syncOnce(db, q, new AbortController().signal)
    expect(await actionRow(f, saleActionId)).toMatchObject({ state: 'conflict', reason_code: 'SHIFT_CLOSED' })
    const review = await reviewRow(f, saleActionId)
    expect(review).toMatchObject({ state: 'open', category: 'late_sale', reason_code: 'SHIFT_CLOSED' })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])
    const reconcile = lateDecision(f, review, closingEntryId, '10.000', '10.000')
    const result = await reconcile.post()
    expect(result.status).toBe(200)
    const output = await result.json()
    expect(output).toMatchObject({ tender: 'cash', saleId: expect.any(String), openingEntryId: f.scope.openingId, closingEntryId, cashAlreadyCounted: '10.000' })
    const repeated = await reconcile.post()
    expect(repeated.status).toBe(200)
    expect(await repeated.json()).toEqual(output)
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ id: output.saleId, total: '10.000', service_amount: '0.000' })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
    const resolved = await reviewRow(f, saleActionId)
    expect(resolved).toMatchObject({ state: 'resolved', unresolved_amount: '0.000' })
    expect((await actionRow(f, saleActionId)).state).toBe('confirmed')
    expect(await removalAuditRows(f)).toHaveLength(1)
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('reconciles a late 10% service sale with its original service line and total', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    connect()
    await syncRounds(db, q, 2)
    const current = (await restore(db, q)).bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    const { prepared } = await settleLocal(f, db, q, current)
    const saleActionId = prepared.tail!
    const closingEntryId = await closeShift(f, '11.000')
    await syncOnce(db, q, new AbortController().signal)
    expect(await actionRow(f, saleActionId)).toMatchObject({ state: 'conflict', reason_code: 'SHIFT_CLOSED' })
    const review = await reviewRow(f, saleActionId)
    expect(review).toMatchObject({ state: 'open', category: 'late_sale', reason_code: 'SHIFT_CLOSED' })
    const reconcile = lateDecision(f, review, closingEntryId, '11.000', '11.000')
    const result = await reconcile.post()
    expect(result.status).toBe(200)
    const output = await result.json()
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({
      id: output.saleId, total: '11.000', service_policy_revision: 1, service_rate_bps: 1000,
      service_base: '10.000', service_amount: '1.000', service_removal_id: null,
    })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([{ total: '1.000', line_kind: 'service_charge' }])
    expect((await orderRow(f, saved.clientOrderId)).service_amount).toBe('1.000')
    expect((await reviewRow(f, saleActionId)).state).toBe('resolved')
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('replays an identical direct removal command with the same result and one audit row', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f)
  try {
    const { db, q, connect } = client
    const { saved, line } = await createLocalBill(f, db, q, 'dine_in', 8)
    const orderActionId = saved.tail!
    connect()
    await syncRounds(db, q, 2)
    const order = (await f.pg.query<{ id: string; updated_at: string }>(
      "select result->>'id' as id, result->>'updatedAt' as updated_at from pos_offline_actions where tenant_id=$1 and id=$2",
      [f.a.tenantId, orderActionId],
    )).rows[0]
    const billEvidence = await billEvidenceDigest(billEvidenceFromBill(saved, { base: '10.000', rateBps: 1000, policyRevision: '1', currency: 'KWD' }))
    const body = {
      reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000', serviceRateBps: 1000,
      policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000', localRevision: 1, billEvidenceDigest: billEvidence,
    }
    const command = f.make(2, {
      operation: 'service.remove', clientOrderId: saved.clientOrderId, restaurantOrderId: order.id,
      baseVersion: order.updated_at, dependsOn: [orderActionId], body,
    })
    const first = await submit(command)
    expect(first.status).toBe(200)
    const firstResult = await first.json()
    expect(firstResult).toMatchObject({
      id: order.id, total: '10.000',
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true, removalId: expect.any(String) },
      removal: { removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000', policyRevision: '1', currency: 'KWD' },
    })
    const second = await submit(command)
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual(firstResult)
    expect(await removalAuditRows(f)).toHaveLength(1)
    expect(line.quantity).toBe(8)
    const row = await orderRow(f, saved.clientOrderId)
    expect(row).toMatchObject({ total: '10.000', service_amount: '0.000', service_removal_id: firstResult.serviceCharge.removalId })
    expect(row.service_removed_at).not.toBeNull()
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('settles an online-removed bill from verified snapshot evidence at 10.000 without a duplicate removal (AC-052)', async () => {
  const f = await serviceCommands()
  const id = f.a1.order.id
  const tableId = await createTable(f)
  await f.pg.query('update restaurant_order_items set quantity=8 where tenant_id=$1 and order_id=$2', [f.a.tenantId, id])
  await f.pg.query(
    `update restaurant_orders set order_type='dine_in', table_id=$1, subtotal=10.000, service_rate_bps=1000,
      service_policy_revision=1, service_currency='KWD', service_base=10.000, service_amount=1.000, total=11.000
      where tenant_id=$2 and id=$3`,
    [tableId, f.a.tenantId, id],
  )
  const beforeSnapshot = await refreshSnapshot(f)
  const beforeUpdatedAt = beforeSnapshot.content.bills.find((b) => b.id === id)!.updatedAt
  let removedOnline: {
    id: string
    updatedAt: string
    total: string
    serviceCharge: { percentage: string; base: string; amount: string; removed: true; removalId: string }
  }
  await f.pg.query("update users set role='manager', custom_role_id=null where tenant_id=$1 and id=$2", [f.a.tenantId, f.colleague])
  login(f.colleague, f.a.tenantId, 'manager')
  try {
    const response = await removeServiceChargeRoute(
      new NextRequest(origin + '/api/restaurant-orders/' + id + '/service-charge/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ expectedUpdatedAt: beforeUpdatedAt, reason: 'Guest complaint' }),
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(response.status).toBe(200)
    removedOnline = await response.json()
  } finally {
    login(f.cashier, f.a.tenantId)
  }
  try {
    const removalId = removedOnline.serviceCharge.removalId
    expect(removedOnline).toMatchObject({
      id, total: '10.000',
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true, removalId: expect.any(String) },
    })
    const auditsAfterOnline = await removalAuditRows(f)
    expect(auditsAfterOnline).toHaveLength(1)
    expect(auditsAfterOnline[0].user_id).toBe(f.colleague)
    expect(auditsAfterOnline[0].metadata).toMatchObject({
      event: 'service_charge_removed', removalId, removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000',
      reason: 'Guest complaint', currency: 'KWD', branchId: f.scope.branchId, policyRevision: '1',
    })
    expect(auditsAfterOnline[0].metadata.origin).toBeUndefined()

    const fresh = await refreshSnapshot(f)
    const row = fresh.content.bills.find((b) => b.id === id)!
    expect(row).toMatchObject({
      serviceAmount: '0.000', serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: 1,
      serviceCurrency: 'KWD', serviceRemovedAmount: '1.000', serviceRemovalId: removalId,
    })
    expect(row.serviceRemovedAt).toEqual(expect.any(String))

    const bill: LocalBill = {
      clientOrderId: id, restaurantOrderId: id, confirmedVersion: row.updatedAt, localRevision: 0,
      orderType: 'dine_in', tableId, items: row.items,
      serviceState: 'removed', serviceRateBps: row.serviceRateBps,
      servicePolicyRevision: String(row.servicePolicyRevision), serviceCurrency: row.serviceCurrency,
      serviceBase: row.serviceBase!, serviceAmount: row.serviceAmount!, serviceRemovalId: row.serviceRemovalId ?? null,
      serviceRemoval: {
        removedAmount: row.serviceRemovedAmount!, currency: row.serviceCurrency!,
        removalId, confirmed: true, capturedAt: row.serviceRemovedAt!,
      },
    }
    const { db, q, connect } = await registerClient(f, {
      snapshotId: fresh.snapshotId, snapshotBills: new Map([[id, bill]]),
      evidence: { manifest: fresh.manifest, prices: fresh.content.prices },
    })
    try {
      const { quote, prepared } = await settleLocal(f, db, q, bill)
      const saleActionId = prepared.tail!
      expect(quote).toMatchObject({
        amount: '10.000', change: '10.000',
        service: { removed: true, state: 'removed', amount: '0.000', removalId },
      })
      connect()
      await syncRounds(db, q, 3)
      expect(await actionRow(f, saleActionId)).toMatchObject({ state: 'confirmed', restaurant_order_id: id })
      const sales = (await f.pg.query<{ id: string; total: string; service_policy_revision: number | null; service_rate_bps: number | null; service_base: string | null; service_amount: string | null; service_removal_id: string | null }>(
        'select id,total,service_policy_revision,service_rate_bps,service_base,service_amount,service_removal_id from sales where tenant_id=$1 and restaurant_order_id=$2 order by created_at',
        [f.a.tenantId, id],
      )).rows
      expect(sales).toHaveLength(1)
      expect(sales[0]).toMatchObject({
        total: '10.000', service_policy_revision: 1, service_rate_bps: 1000,
        service_base: '10.000', service_amount: '0.000', service_removal_id: removalId,
      })
      expect(await serviceLineRows(f, sales[0].id)).toEqual([])
      const order = (await f.pg.query<{ total: string; service_policy_revision: number | null; service_rate_bps: number | null; service_base: string | null; service_amount: string | null; service_removed_amount: string | null; service_removal_id: string | null; service_removed_at: Date | string | null }>(
        'select total,service_policy_revision,service_rate_bps,service_base,service_amount,service_removed_amount,service_removal_id,service_removed_at from restaurant_orders where tenant_id=$1 and id=$2',
        [f.a.tenantId, id],
      )).rows[0]
      expect(order).toMatchObject({
        total: '10.000', service_policy_revision: 1, service_rate_bps: 1000,
        service_base: '10.000', service_amount: '0.000', service_removed_amount: '1.000', service_removal_id: removalId,
      })
      expect(order.service_removed_at).not.toBeNull()
      expect(await removalAuditRows(f)).toEqual(auditsAfterOnline)
      const removalActions = (await f.pg.query<{ count: string }>(
        "select count(*)::text as count from pos_offline_actions where tenant_id=$1 and client_order_id=$2 and operation='service.remove'",
        [f.a.tenantId, id],
      )).rows[0].count
      expect(removalActions).toBe('0')
      const [receipt] = await receipts(db, q)
      expect(receipt).toMatchObject({ amount: '10.000', request: { total: '10.000', serviceAmount: '0.000', serviceRemovalId: removalId } })
      expect(receiptLines(receipt, 'en').some((line) => line.text.startsWith('Service charge'))).toBe(false)
    } finally {
      db.close()
    }
  } finally {
    await f.pg.close()
  }
}, 120000)

it('holds an offline cash sale claiming an unproven service removal for manager review (AC-052)', async () => {
  const f = await serviceCommands()
  const { db, q, connect } = await registerClient(f)
  try {
    const { saved } = await createLocalBill(f, db, q, 'dine_in', 8)
    connect()
    await syncRounds(db, q, 1)
    const orderBefore = await orderRow(f, saved.clientOrderId)
    expect(orderBefore).toMatchObject({ total: '11.000', service_amount: '1.000', service_removal_id: null })
    expect(orderBefore.service_removed_at).toBeNull()

    const forgedRemovalId = crypto.randomUUID()
    const unproven: LocalBill = {
      ...saved, serviceState: 'removed', serviceAmount: '0.000', serviceRemovalId: forgedRemovalId,
    }
    const quote = quoteCash(unproven, rulesFor(f, q.service))
    expect(quote).toMatchObject({
      amount: '10.000', cashRetained: '10.000', change: '10.000',
      service: { removed: true, state: 'removed', amount: '0.000', removalId: forgedRemovalId },
    })
    expect(quote.request).toMatchObject({
      total: '10.000', serviceAmount: '0.000', serviceRemovalId: forgedRemovalId,
    })

    const prepared = await prepareCash(db, q, saved, quote)
    await confirmCash(db, q, prepared.tail!)
    const saleActionId = prepared.tail!
    await syncRounds(db, q, 2)

    expect(await actionRow(f, saleActionId)).toMatchObject({
      state: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH', sale_id: null,
    })
    expect(await reviewRow(f, saleActionId)).toMatchObject({
      state: 'open', category: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH',
      original_amount: '10.000', unresolved_amount: '10.000', currency: 'KWD',
    })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])
    const orderAfter = await orderRow(f, saved.clientOrderId)
    expect(orderAfter).toMatchObject({
      status: 'open', total: '11.000', service_amount: '1.000', service_removal_id: null,
      pending_offline_action_id: saleActionId,
    })
    expect(orderAfter.service_removed_at).toBeNull()
    expect(await removalAuditRows(f)).toEqual([])
    const [receipt] = await receipts(db, q)
    expect(receipt).toMatchObject({
      amount: '10.000', request: { total: '10.000', serviceAmount: '0.000', serviceRemovalId: forgedRemovalId },
    })
    const state = await restore(db, q)
    expect(state.bills.find((row) => row.clientOrderId === saved.clientOrderId)).toMatchObject({
      serviceState: 'applied', protectedAttempt: true,
    })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('holds a legacy 10.000 cash collection without service fields for review against a new 11.000 dine-in order (U04/FR-034/FR-037)', async () => {
  const f = await serviceCommands()
  const id = f.a1.order.id
  const tableId = await createTable(f)
  await f.pg.query('update restaurant_order_items set quantity=8 where tenant_id=$1 and order_id=$2', [f.a.tenantId, id])
  await f.pg.query(
    `update restaurant_orders set order_type='dine_in', table_id=$1, subtotal=10.000, service_rate_bps=1000,
      service_policy_revision=1, service_currency='KWD', service_base=10.000, service_amount=1.000, total=11.000
      where tenant_id=$2 and id=$3`,
    [tableId, f.a.tenantId, id],
  )
  const fresh = await refreshSnapshot(f)
  const row = fresh.content.bills.find((b) => b.id === id)!
  expect(row).toMatchObject({
    id, serviceRateBps: 1000, servicePolicyRevision: 1, serviceBase: '10.000',
    serviceAmount: '1.000', serviceCurrency: 'KWD',
  })
  const legacy: LocalBill = {
    clientOrderId: id, restaurantOrderId: id, confirmedVersion: row.updatedAt,
    localRevision: 0, orderType: 'dine_in', tableId, items: row.items,
  }
  const { db, q, connect } = await registerClient(f, {
    snapshotId: fresh.snapshotId,
    snapshotBills: new Map([[id, legacy]]),
    evidence: { manifest: fresh.manifest, prices: fresh.content.prices },
    service: undefined,
  })
  try {
    const readOrderById = async () => (await f.pg.query<{
      status: string; total: string; service_policy_revision: number | null; service_rate_bps: number | null;
      service_base: string | null; service_amount: string | null; service_currency: string | null;
      service_removed_at: Date | string | null; service_removed_amount: string | null;
      service_removal_id: string | null; pending_offline_action_id: string | null;
    }>(
      `select status, total, service_policy_revision, service_rate_bps, service_base, service_amount,
         service_currency, service_removed_at, service_removed_amount, service_removal_id, pending_offline_action_id
       from restaurant_orders where tenant_id=$1 and id=$2`,
      [f.a.tenantId, id],
    )).rows[0]

    const serviceKeys = ['serviceAmount', 'serviceBase', 'serviceRateBps', 'servicePolicyRevision', 'serviceRemovalId'] as const
    const quote = quoteCash(legacy, rulesFor(f, undefined))
    expect(quote).toMatchObject({
      amount: '10.000', cashRetained: '10.000', cashTendered: '20.000', change: '10.000',
    })
    expect(quote).not.toHaveProperty('service')
    for (const key of serviceKeys) expect(quote.request).not.toHaveProperty(key)

    const prepared = await prepareCash(db, q, legacy, quote)
    await confirmCash(db, q, prepared.tail!)
    const saleActionId = prepared.tail!
    connect()
    await syncRounds(db, q, 2)

    const actionBeforeRetry = (await f.pg.query<{
      state: string; reason_code: string | null; restaurant_order_id: string | null; sale_id: string | null;
      amount: string; cash_retained: string; currency: string; request_body: Parameters<typeof submit>[0];
    }>(
      `select state, reason_code, restaurant_order_id, sale_id, amount, cash_retained, currency, request_body
       from pos_offline_actions where tenant_id=$1 and id=$2`,
      [f.a.tenantId, saleActionId],
    )).rows[0]
    expect(actionBeforeRetry).toMatchObject({
      state: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH', restaurant_order_id: id, sale_id: null,
      amount: '10.000', cash_retained: '10.000', currency: 'KWD',
    })
    const storedRequest = (actionBeforeRetry.request_body.body as { request: Record<string, unknown> }).request
    for (const key of serviceKeys) expect(storedRequest).not.toHaveProperty(key)

    const review = await reviewRow(f, saleActionId)
    expect(review).toMatchObject({
      state: 'open', category: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH',
      original_amount: '10.000', unresolved_amount: '10.000', currency: 'KWD',
    })
    expect((await f.pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2', [f.a.tenantId, id])).rows).toEqual([])
    expect((await f.pg.query('select id from payments where tenant_id=$1', [f.a.tenantId])).rows).toEqual([])
    const orderAfter = await readOrderById()
    expect(orderAfter).toMatchObject({
      status: 'open', total: '11.000', service_policy_revision: 1, service_rate_bps: 1000,
      service_base: '10.000', service_amount: '1.000', service_currency: 'KWD',
      service_removed_amount: null, service_removal_id: null, pending_offline_action_id: saleActionId,
    })
    expect(orderAfter.service_removed_at).toBeNull()
    expect(await removalAuditRows(f)).toEqual([])

    const retried = await submit(actionBeforeRetry.request_body)
    expect(retried.status).toBe(409)
    expect(await retried.json()).toMatchObject({
      actionId: saleActionId, outcome: 'conflict', restaurantOrderId: id, reason: 'SERVICE_CHARGE_MISMATCH',
    })
    expect((await f.pg.query<{ count: string }>(
      "select count(*)::text as count from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type='retry'",
      [f.a.tenantId, saleActionId],
    )).rows[0].count).toBe('1')
    expect((await f.pg.query(
      'select id, state, reason_code, restaurant_order_id, sale_id, amount, cash_retained, currency from pos_offline_actions where tenant_id=$1 and id=$2',
      [f.a.tenantId, saleActionId],
    )).rows).toEqual([{
      id: saleActionId, state: 'conflict', reason_code: 'SERVICE_CHARGE_MISMATCH', restaurant_order_id: id,
      sale_id: null, amount: '10.000', cash_retained: '10.000', currency: 'KWD',
    }])
    expect((await f.pg.query(
      'select id, state, original_amount, unresolved_amount, currency from pos_offline_reviews where tenant_id=$1 and action_id=$2',
      [f.a.tenantId, saleActionId],
    )).rows).toEqual([{
      id: review.id, state: 'open', original_amount: '10.000', unresolved_amount: '10.000', currency: 'KWD',
    }])
    expect((await f.pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2', [f.a.tenantId, id])).rows).toEqual([])
    expect((await f.pg.query('select id from payments where tenant_id=$1', [f.a.tenantId])).rows).toEqual([])
    expect(await readOrderById()).toEqual(orderAfter)
    expect(await removalAuditRows(f)).toEqual([])

    const allReceipts = await receipts(db, q)
    expect(allReceipts).toHaveLength(1)
    expect(allReceipts[0]).toMatchObject({ amount: '10.000', request: { total: '10.000' } })
    for (const key of serviceKeys) expect(allReceipts[0].request).not.toHaveProperty(key)
    const state = await restore(db, q)
    expect(state.bills.find((b) => b.clientOrderId === id)).toMatchObject({ protectedAttempt: true })
    expect(state.actions.find((a) => a.actionId === saleActionId)).toMatchObject({
      state: 'conflict', reason: 'SERVICE_CHARGE_MISMATCH',
    })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)
