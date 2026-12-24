/** @jest-environment node */
import 'fake-indexeddb/auto'
import '@/lib/db/test-support/offline-cash'
import { setup, login, call, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { GET as actionsList } from '@/app/api/pos/offline/actions/route'
import { POST as challenge } from '@/app/api/pos/offline/challenges/route'
import { POST as syncRoute } from '@/app/api/pos/offline/sync/route'
import { closeOpenTableShift as closeShift } from '@/lib/db/test-support/offline-late'
import { POST as reconcileRoute } from '@/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
import { subMoney } from '@/lib/money'
import { partitionKey } from '@/lib/pos/offline/crypto'
import {
  accept, confirmCash, confirmTerminal, prepareCash, prepareTerminal, receipts, restore,
  type Command, type LocalBill, type LocalLine, type QueueContext,
} from '@/lib/pos/offline/queue'
import { quoteCash, type CashRules } from '@/lib/pos/offline/cash'
import { pendingBatch, syncOnce } from '@/lib/pos/offline/sync'
import { billEvidenceDigest, billEvidenceFromBill, parseOfflineServicePolicy, type OfflineServicePolicy } from '@/lib/pos/offline/service-evidence'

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

async function createLocalBill(f: Fixture, db: IDBDatabase, q: QueueContext, quantity = 8) {
  const tableId = await createTable(f)
  const line: LocalLine = { id: crypto.randomUUID(), itemId: f.line.itemId, itemName: 'Hummus', quantity, unitPrice: f.line.unitPrice }
  const bill: LocalBill = { clientOrderId: crypto.randomUUID(), localRevision: 0, orderType: 'dine_in', tableId, items: [line] }
  const saved = await accept(db, q, bill, 'order.create', { orderType: 'dine_in', tableId, items: [line] })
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

/** A synced bill whose server side changed to 12.000 base, 1.200 service and 13.200 payable. */
async function conflictedCashScenario(
  f: Fixture,
  beforeSync?: (context: { saved: LocalBill; server: { id: string; updated_at: string } }) => Promise<void>,
) {
  const client = await registerClient(f)
  const { db, q } = client
  const { saved } = await createLocalBill(f, db, q)
  await syncRounds(db, q)
  const server = await serverOrderOf(f, saved.tail!)
  await f.pg.query("update restaurant_order_items set unit_price='1.500' where tenant_id=$1 and order_id=$2",
    [f.a.tenantId, server.id])
  await f.pg.query('update restaurant_orders set subtotal=12.000, service_base=12.000, service_amount=1.200, total=13.200, updated_at=now() where tenant_id=$1 and id=$2', [f.a.tenantId, server.id])
  const removed = await removeLocal(f, db, q, saved)
  const removalActionId = removed.tail!
  const { prepared } = await settleLocal(f, db, q, removed)
  const saleActionId = prepared.tail!
  await beforeSync?.({ saved, server })
  await syncRounds(db, q, 2)
  return { client, saved, server, removalActionId, saleActionId }
}

async function captureRecoveryEvidence(f: Fixture, clientOrderId: string, serverOrderId: string) {
  const tenantId = f.a.tenantId
  const branchId = f.scope.branchId
  const openingId = f.scope.openingId
  const [order] = (await f.pg.query<{
    sale_id: string | null; subtotal: string; service_base: string | null; service_amount: string | null
    total: string; service_removed_at: Date | null; service_removed_amount: string | null
    service_removal_id: string | null; pending_offline_action_id: string | null
  }>(
    `select sale_id, subtotal, service_base, service_amount, total,
       service_removed_at, service_removed_amount, service_removal_id, pending_offline_action_id
     from restaurant_orders where tenant_id=$1 and id=$2`,
    [tenantId, serverOrderId],
  )).rows
  const orderItems = (await f.pg.query(
    `select item_id, quantity, unit_price
     from restaurant_order_items where tenant_id=$1 and order_id=$2 order by id`,
    [tenantId, serverOrderId],
  )).rows
  const sales = (await f.pg.query(
    `select id, total, service_amount, is_return, status
     from sales where tenant_id=$1 and restaurant_order_id=$2 order by id`,
    [tenantId, serverOrderId],
  )).rows
  const payments = (await f.pg.query(
    `select id, sale_id, amount, method, pos_opening_entry_id, voided_at
     from payments where tenant_id=$1
       and (pos_opening_entry_id=$2 or sale_id in (select id from sales where tenant_id=$1 and restaurant_order_id=$3))
     order by id`,
    [tenantId, openingId, serverOrderId],
  )).rows
  const refunds = (await f.pg.query(
    `select id, sale_id, original_sale_id, amount, method, branch_id
     from refunds where tenant_id=$1 and branch_id=$2 order by id`,
    [tenantId, branchId],
  )).rows
  const paymentAttempts = (await f.pg.query(
    `select id, state, amount, currency, sale_id
     from pos_payment_attempts where tenant_id=$1 and branch_id=$2 and restaurant_order_id=$3 order by id`,
    [tenantId, branchId, serverOrderId],
  )).rows
  const [shift] = (await f.pg.query<{ id: string; status: string }>(
    'select id, status from pos_opening_entries where tenant_id=$1 and id=$2',
    [tenantId, openingId],
  )).rows
  const closings = (await f.pg.query(
    `select id, status, total_sales, total_returns, net_sales, total_transactions
     from pos_closing_entries where tenant_id=$1 and opening_entry_id=$2 order by id`,
    [tenantId, openingId],
  )).rows
  const glEntries = (await f.pg.query(
    `select id, voucher_type, voucher_id, debit, credit
     from gl_entries where tenant_id=$1
       and (voucher_id=$2 or against_voucher_id=$2
         or voucher_id in (select id from sales where tenant_id=$1 and restaurant_order_id=$2))
     order by id`,
    [tenantId, serverOrderId],
  )).rows
  const actions = (await f.pg.query(
    `select id, operation, state, reason_code, pos_opening_entry_id, restaurant_order_id,
       sale_id, amount, cash_retained, currency, offline_receipt_no
     from pos_offline_actions where tenant_id=$1 and client_order_id=$2 order by device_sequence`,
    [tenantId, clientOrderId],
  )).rows
  const reviews = (await f.pg.query(
    `select action_id, state, category, reason_code, original_amount, unresolved_amount,
       currency, result_sale_id, resolved_at
     from pos_offline_reviews where tenant_id=$1 and branch_id=$2
       and action_id in (select id from pos_offline_actions where tenant_id=$1 and client_order_id=$3)
     order by opened_at, id`,
    [tenantId, branchId, clientOrderId],
  )).rows
  const removalAudits = await removalAuditRows(f)
  return { order, orderItems, sales, payments, refunds, paymentAttempts, shift, closings, glEntries, actions, reviews, removalAudits }
}

async function saleRows(f: Fixture, clientOrderId: string) {
  return (await f.pg.query<{ id: string; total: string; service_amount: string | null }>(
    'select s.id,s.total,s.service_amount from sales s join restaurant_orders o on o.tenant_id=s.tenant_id and o.id=s.restaurant_order_id where s.tenant_id=$1 and o.client_order_id=$2',
    [f.a.tenantId, clientOrderId],
  )).rows
}

async function serviceLineRows(f: Fixture, saleId: string) {
  return (await f.pg.query<{ total: string; line_kind: string }>(
    "select total,line_kind from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'",
    [f.a.tenantId, saleId],
  )).rows
}

async function actionRow(f: Fixture, actionId: string) {
  return (await f.pg.query<{
    state: string; reason_code: string | null; result: Record<string, unknown> | null;
    terminal_reference: string | null; restaurant_order_id: string | null;
  }>(
    'select state,reason_code,result,terminal_reference,restaurant_order_id from pos_offline_actions where tenant_id=$1 and id=$2',
    [f.a.tenantId, actionId],
  )).rows[0]
}

async function reviewRow(f: Fixture, actionId: string) {
  return (await f.pg.query<{ id: string; state: string; category: string; reason_code: string | null; chain_digest: string; unresolved_amount: string | null; currency: string | null }>(
    'select id,state,category,reason_code,chain_digest,unresolved_amount,currency from pos_offline_reviews where tenant_id=$1 and action_id=$2 order by opened_at desc limit 1',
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

it('protects the captured cash of a rejected removal with the current server totals and no automatic difference', async () => {
  const f = await serviceCommands()
  const { client, saved, removalActionId, saleActionId } = await conflictedCashScenario(f)
  try {
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED' })
    const state = await restore(client.db, client.q)
    const bill = state.bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    expect(bill).toMatchObject({
      serviceState: 'removal_conflict', serviceRateBps: 1000, serviceBase: '12.000', serviceAmount: '1.200',
      total: '13.200', protectedAttempt: true, paymentId: saleActionId,
      serviceRemoval: {
        reason: 'Guest complaint', removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000',
        rejection: {
          reasonCode: 'SERVICE_CHARGE_BILL_CHANGED', attemptedAmount: '1.000',
          currentService: '1.200', currentTotal: '13.200', currentCurrency: 'KWD',
          capturedAmount: '10.000', reviewRequired: true,
        },
      },
    })
    const localReceipts = await receipts(client.db, client.q)
    expect(localReceipts).toHaveLength(1)
    expect(localReceipts[0]).toMatchObject({ amount: '10.000', request: { total: '10.000', serviceAmount: '0.000' } })
    const removalRow = state.actions.find((action) => action.actionId === removalActionId)!
    expect(removalRow).toMatchObject({ state: 'rejected', serviceRemoval: { reasonCode: 'SERVICE_CHARGE_BILL_CHANGED' } })
    expect(state.actions).toHaveLength(3)
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('holds the dependent collection for review without posting it when the removal is rejected', async () => {
  const f = await serviceCommands()
  let before!: Awaited<ReturnType<typeof captureRecoveryEvidence>>
  const { client, saved, server, removalActionId, saleActionId } = await conflictedCashScenario(
    f,
    async ({ saved: localBill, server: serverOrder }) => {
      before = await captureRecoveryEvidence(f, localBill.clientOrderId, serverOrder.id)
    },
  )
  try {
    expect(before).toMatchObject({
      order: {
        sale_id: null, subtotal: '12.000', service_base: '12.000', service_amount: '1.200',
        total: '13.200', service_removed_at: null, service_removed_amount: null,
        service_removal_id: null, pending_offline_action_id: null,
      },
      orderItems: [{ item_id: f.line.itemId, quantity: 8, unit_price: '1.500' }],
      sales: [],
      payments: [],
      refunds: [],
      paymentAttempts: [],
      shift: { id: f.scope.openingId, status: 'open' },
      closings: [],
      glEntries: [],
      reviews: [],
      removalAudits: [],
    })
    expect(before.actions).toHaveLength(1)
    expect(before.actions[0]).toMatchObject({
      operation: 'order.create', state: 'confirmed', pos_opening_entry_id: f.scope.openingId,
      restaurant_order_id: server.id, sale_id: null, amount: null, cash_retained: null,
    })

    const after = await captureRecoveryEvidence(f, saved.clientOrderId, server.id)
    expect(await actionRow(f, saleActionId)).toMatchObject({ state: 'conflict', reason_code: 'PARENT_REJECTED' })
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED', restaurant_order_id: server.id })
    expect(await reviewRow(f, saleActionId)).toMatchObject({
      state: 'open', category: 'conflict', reason_code: 'PARENT_REJECTED', unresolved_amount: '10.000', currency: 'KWD',
    })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])
    expect(after).toMatchObject({
      order: { ...before.order, pending_offline_action_id: saleActionId },
      orderItems: before.orderItems,
      sales: before.sales,
      payments: before.payments,
      refunds: before.refunds,
      paymentAttempts: before.paymentAttempts,
      shift: before.shift,
      closings: before.closings,
      glEntries: before.glEntries,
      removalAudits: before.removalAudits,
    })
    expect(after.actions).toHaveLength(3)
    expect(after.actions[0]).toEqual(before.actions[0])
    expect(after.actions[1]).toMatchObject({
      id: removalActionId, operation: 'service.remove', state: 'rejected',
      reason_code: 'SERVICE_CHARGE_BILL_CHANGED', pos_opening_entry_id: f.scope.openingId,
      restaurant_order_id: server.id, sale_id: null, amount: null, cash_retained: null,
    })
    expect(after.actions[2]).toMatchObject({
      id: saleActionId, operation: 'sale.create', state: 'conflict',
      reason_code: 'PARENT_REJECTED', pos_opening_entry_id: f.scope.openingId,
      restaurant_order_id: server.id, sale_id: null, amount: '10.000',
      cash_retained: '10.000', currency: 'KWD', offline_receipt_no: expect.stringMatching(/^OFF-/),
    })
    expect(after.reviews).toEqual([{
      action_id: saleActionId, state: 'open', category: 'conflict', reason_code: 'PARENT_REJECTED',
      original_amount: '10.000', unresolved_amount: '10.000', currency: 'KWD',
      result_sale_id: null, resolved_at: null,
    }])
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('keeps a captured terminal payment protected while the removal is rejected', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f, {
    terminalMethods: ['knet'],
    allowedActions: ['order.create', 'line.add', 'line.update', 'sale.create', 'order.complete', 'service.remove', 'payment.verify'],
  })
  const { db, q } = client
  try {
    const { saved } = await createLocalBill(f, db, q)
    await syncRounds(db, q)
    const server = await serverOrderOf(f, saved.tail!)
    await f.pg.query("update restaurant_order_items set unit_price='1.500' where tenant_id=$1 and order_id=$2",
      [f.a.tenantId, server.id])
    await f.pg.query('update restaurant_orders set subtotal=12.000, service_base=12.000, service_amount=1.200, total=13.200, updated_at=now() where tenant_id=$1 and id=$2', [f.a.tenantId, server.id])
    const removed = await removeLocal(f, db, q, saved)
    const removalActionId = removed.tail!
    const quote = quoteCash(removed, rulesFor(f, q.service))
    const pending = await prepareTerminal(db, q, removed, {
      method: 'knet', terminalId: 'T01', businessDate: '2026-12-19', amount: quote.amount, currency: 'KWD',
    }, quote.request)
    const paymentActionId = pending.tail!
    await confirmTerminal(db, q, paymentActionId, {
      method: 'knet', terminalId: 'T01', businessDate: '2026-12-19', amount: quote.amount, currency: 'KWD',
      reference: '00042', approvalShown: false,
    })
    await syncRounds(db, q, 2)
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'rejected', reason_code: 'SERVICE_CHARGE_BILL_CHANGED' })
    const payment = await actionRow(f, paymentActionId)
    expect(payment).toMatchObject({ state: 'conflict', reason_code: 'PAYMENT_VERIFICATION_PENDING', terminal_reference: '00042' })
    expect(await reviewRow(f, paymentActionId)).toMatchObject({
      state: 'open', category: 'terminal', reason_code: 'PAYMENT_VERIFICATION_PENDING',
    })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])
    const state = await restore(db, q)
    const bill = state.bills.find((row) => row.clientOrderId === saved.clientOrderId)!
    expect(bill).toMatchObject({ protectedAttempt: true, paymentId: paymentActionId, serviceState: 'removal_conflict' })
    expect(await removalAuditRows(f)).toEqual([])
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('holds the dependents of a blocked parent locally until the parent settles', () => {
  const base = {
    formatVersion: 1, actionId: 'r1', idempotencyKey: 'k1', deviceSequence: '2', deviceId: 'd1',
    installationId: 'i1', scope: {}, grantId: 'g1', snapshotId: 's1', clientOrderId: 'bill-1',
    origin: 'offline', operation: 'service.remove', dependsOn: ['c1'], capturedAt: '2026-12-19T00:00:00.000Z',
    body: {}, evidence: {}, commandDigest: 'x', deviceProof: 'y',
  }
  type PendingAction = Command & { state: string }
  const blockedRemoval = { ...base, state: 'blocked', reason: 'DEPENDENCY' } as unknown as PendingAction
  const dependentSale = {
    ...base, actionId: 's1', deviceSequence: '3', operation: 'sale.create', dependsOn: ['r1'], state: 'queued',
  } as unknown as PendingAction
  const settledRemoval = {
    ...base, actionId: 'r2', deviceSequence: '4', clientOrderId: 'bill-2', dependsOn: [], state: 'confirmed',
  } as unknown as PendingAction
  const independentOrder = {
    ...base, actionId: 'o1', deviceSequence: '5', clientOrderId: 'bill-3', operation: 'order.create',
    dependsOn: [], state: 'queued',
  } as unknown as PendingAction
  const ready = pendingBatch([blockedRemoval, dependentSale, settledRemoval, independentOrder])
  expect(ready.map((row) => row.actionId)).toEqual(['o1'])
  for (const state of ['confirmed', 'rejected']) {
    const parent = { ...blockedRemoval, actionId: 'c1', deviceSequence: '1', operation: 'order.create', dependsOn: [], state }
    expect(pendingBatch([parent, blockedRemoval, dependentSale]).map(row => row.actionId)).toEqual(['r1', 's1'])
  }
})

it('reconciles a late shift by applying the queued removal in the chain once for 10.000 with zero service', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f)
  const { db, q } = client
  try {
    const { saved } = await createLocalBill(f, db, q)
    await syncRounds(db, q)
    const removed = await removeLocal(f, db, q, saved)
    const removalActionId = removed.tail!
    const { prepared } = await settleLocal(f, db, q, removed)
    const saleActionId = prepared.tail!
    const closingEntryId = await closeShift(f, '0.000')
    await syncOnce(db, q, new AbortController().signal)
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'conflict', reason_code: 'SHIFT_NOT_OPEN' })
    const review = await reviewRow(f, saleActionId)
    expect(review).toMatchObject({ state: 'open', category: 'late_sale', reason_code: 'SHIFT_CLOSED' })
    expect(await saleRows(f, saved.clientOrderId)).toEqual([])

    const reconcile = lateDecision(f, review, closingEntryId, '0.000', '10.000')
    const result = await reconcile.post()
    expect(result.status).toBe(200)
    const output = await result.json()
    expect(output).toMatchObject({
      tender: 'cash', saleId: expect.any(String), openingEntryId: f.scope.openingId, closingEntryId,
      cashAlreadyCounted: '0.000', cashReceivedSeparately: '10.000',
    })
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ id: output.saleId, total: '10.000', service_amount: '0.000' })
    expect(await serviceLineRows(f, sales[0].id)).toEqual([])
    const audits = await removalAuditRows(f)
    expect(audits).toHaveLength(1)
    expect(audits[0].user_id).toBe(f.cashier)
    expect(audits[0].metadata).toMatchObject({ removedAmount: '1.000', beforeTotal: '11.000', afterTotal: '10.000', origin: 'offline' })
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'confirmed', reason_code: null })
    expect((await reviewRow(f, saleActionId)).state).toBe('resolved')
  } finally {
    client.db.close()
    await f.pg.close()
  }
}, 120000)

it('reconciling the same late review twice produces no duplicate invoice, collection or removal activity', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f)
  const { db, q } = client
  try {
    const { saved } = await createLocalBill(f, db, q)
    await syncRounds(db, q)
    const removed = await removeLocal(f, db, q, saved)
    const removalActionId = removed.tail!
    const { prepared } = await settleLocal(f, db, q, removed)
    const saleActionId = prepared.tail!
    const closingEntryId = await closeShift(f, '10.000')
    await syncOnce(db, q, new AbortController().signal)
    const review = await reviewRow(f, saleActionId)
    const reconcile = lateDecision(f, review, closingEntryId, '10.000', '10.000')
    const first = await reconcile.post()
    expect(first.status).toBe(200)
    const output = await first.json()
    const repeated = await reconcile.post()
    expect(repeated.status).toBe(200)
    expect(await repeated.json()).toEqual(output)
    const sales = await saleRows(f, saved.clientOrderId)
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ id: output.saleId, total: '10.000' })
    expect(await removalAuditRows(f)).toHaveLength(1)
    expect(await reviewRow(f, saleActionId)).toMatchObject({ state: 'resolved', unresolved_amount: '0.000' })
    expect(await actionRow(f, removalActionId)).toMatchObject({ state: 'confirmed', reason_code: null })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)

it('keeps an invoice on account intact when it blocks the queued removal', async () => {
  const f = await serviceCommands()
  const client = await registerClient(f)
  const { db, q } = client
  try {
    const { saved } = await createLocalBill(f, db, q)
    await syncRounds(db, q)
    const server = await serverOrderOf(f, saved.tail!)
    const saleId = crypto.randomUUID()
    await f.pg.query(
      `insert into sales (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
         restaurant_order_type, subtotal, total, paid_amount, status, is_return, payment_method, created_by)
       values ($1,$2,$3,$4,$5,$6,'dine_in','11.000','11.000','0.000','pending',false,'credit',$7)`,
      [saleId, f.a.tenantId, 'INV-' + saleId, f.scope.branchId, server.id, 'OFF-' + saleId.slice(0, 8), f.cashier],
    )
    const digest = await billEvidenceDigest(billEvidenceFromBill(saved, { base: '10.000', rateBps: 1000, policyRevision: '1', currency: 'KWD' }))
    const command = f.make(2, {
      operation: 'service.remove', clientOrderId: saved.clientOrderId, restaurantOrderId: server.id,
      baseVersion: server.updated_at, dependsOn: [saved.tail!],
      body: {
        reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
        serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
        localRevision: 1, billEvidenceDigest: digest,
      },
    })
    const response = await submit(command)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ outcome: 'rejected', reason: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    const invoice = (await f.pg.query<{ id: string; status: string; paid_amount: string }>(
      'select id,status,paid_amount from sales where tenant_id=$1 and id=$2',
      [f.a.tenantId, saleId],
    )).rows[0]
    expect(invoice).toMatchObject({ id: saleId, status: 'pending', paid_amount: '0.000' })
    expect(await removalAuditRows(f)).toEqual([])
    const order = (await f.pg.query<{ total: string; service_amount: string | null }>(
      'select total,service_amount from restaurant_orders where tenant_id=$1 and client_order_id=$2',
      [f.a.tenantId, saved.clientOrderId],
    )).rows[0]
    expect(order).toMatchObject({ total: '11.000', service_amount: '1.000' })
  } finally {
    db.close()
    await f.pg.close()
  }
}, 120000)
