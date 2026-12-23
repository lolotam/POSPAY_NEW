/** @jest-environment node */
import 'fake-indexeddb/auto'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { openStore } from '@/lib/pos/offline/store'
import { partitionKey } from '@/lib/pos/offline/crypto'
import { allowedOperations } from '@/lib/pos/offline/grant'
import { quoteBill, quoteCash, type CashRules } from '@/lib/pos/offline/cash'
import { receiptLines } from '@/lib/pos/offline/documents'
import {
  billEvidenceDigest, billEvidenceFromBill, billEvidenceFromOrder, buildOfflineServicePolicy, parseOfflineServicePolicy,
  type OfflineServicePolicy,
} from '@/lib/pos/offline/service-evidence'
import {
  accept, confirmCash, mergeBills, prepareCash, receipts, restore, type LocalBill, type QueueContext, type Stored,
} from '@/lib/pos/offline/queue'

jest.mock('@/lib/db/with-auth-tenant', () => ({ withAuthTenantTransaction: jest.fn() }))

const POLICY: OfflineServicePolicy = {
  version: 1, enabled: true, percentage: '10.00', rateBps: 1000, revision: 1, currency: 'KWD', eligible: true,
}

async function serviceRegister(policy: OfflineServicePolicy | null | undefined = POLICY, extra: Partial<QueueContext> = {}) {
  const base = await localRegister()
  const q: QueueContext = {
    ...base.q,
    allowedActions: ['order.create', 'line.add', 'line.update', 'sale.create', 'order.complete', 'service.remove'],
    receiptPrefix: 'ABCDE123', cashEnabled: true, service: policy, ...extra,
  }
  return { db: base.db, q, bill: base.bill }
}

function serviceBill(overrides: Partial<LocalBill> = {}): LocalBill {
  const itemId = crypto.randomUUID()
  return {
    clientOrderId: crypto.randomUUID(), localRevision: 0, orderType: 'dine_in', tableId: crypto.randomUUID(),
    items: [{ id: crypto.randomUUID(), itemId, quantity: 8, unitPrice: '1.250' }],
    ...overrides,
  }
}

function rulesFor(bill: LocalBill, policy: OfflineServicePolicy | null | undefined, extra: Partial<CashRules> = {}): CashRules {
  return {
    currency: 'KWD', menu: bill.items.map((item) => ({ id: item.itemId, price: '1.250' })),
    links: [], taxes: [], cashTendered: '20.000', service: policy, ...extra,
  }
}

async function removalBody(bill: LocalBill, overrides: Record<string, unknown> = {}) {
  const billEvidence = await billEvidenceDigest(billEvidenceFromBill(bill, {
    base: '10.000', rateBps: 1000, policyRevision: '1', currency: 'KWD',
  }))
  return {
    reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
    serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000',
    localRevision: bill.localRevision, billEvidenceDigest: billEvidence, ...overrides,
  }
}

async function createdBill(db: IDBDatabase, q: QueueContext, bill = serviceBill()) {
  const line = bill.items[0]
  const saved = await accept(db, q, bill, 'order.create', {
    orderType: bill.orderType, tableId: bill.tableId, items: [line],
  })
  return { saved, line }
}

it('blocks offline quotes, collection and removal on a split bill', async () => {
  const { db, q } = await serviceRegister()
  try {
    const { saved } = await createdBill(db, q)
    const quote = quoteCash(saved, rulesFor(saved, POLICY))
    const split = { ...saved, splitMode: 'equal' }
    expect(mergeBills([split], [saved], [], q.snapshotId)).toEqual([])
    expect(() => quoteBill(split, rulesFor(split, POLICY))).toThrow('SPLIT_ALLOCATION_ACTIVE')
    await expect(prepareCash(db, q, split, quote)).rejects.toThrow('SPLIT_ALLOCATION_ACTIVE')
    await expect(accept(db, q, split, 'service.remove', await removalBody(saved)))
      .rejects.toThrow('SERVICE_CHARGE_SPLIT_ACTIVE')
  } finally {
    db.close()
  }
})

it('builds and parses only canonical versioned service policy evidence', () => {
  expect(buildOfflineServicePolicy({
    businessType: 'restaurant', enabled: true, rateBps: 1000, revision: 3, currency: 'KWD',
  })).toEqual({ version: 1, enabled: true, percentage: '10.00', rateBps: 1000, revision: 3, currency: 'KWD', eligible: true })
  expect(buildOfflineServicePolicy({
    businessType: 'restaurant', enabled: false, rateBps: null, revision: 0, currency: 'KWD',
  })).toEqual({ version: 1, enabled: false, percentage: '0.00', rateBps: 0, revision: 0, currency: 'KWD', eligible: true })
  expect(buildOfflineServicePolicy({
    businessType: 'restaurant', enabled: true, rateBps: 1000, revision: 1, currency: 'USD' as 'KWD',
  })).toBeNull()
  expect(buildOfflineServicePolicy({
    businessType: 'restaurant', enabled: true, rateBps: 1000, revision: -1, currency: 'KWD',
  })).toBeNull()
  expect(buildOfflineServicePolicy({
    businessType: 'restaurant', enabled: true, rateBps: 10001, revision: 1, currency: 'KWD',
  })).toBeNull()
  expect(buildOfflineServicePolicy({
    businessType: 'restaurant', enabled: true, rateBps: 10.5, revision: 1, currency: 'KWD',
  })).toBeNull()
  expect(parseOfflineServicePolicy({ ...POLICY })).toEqual(POLICY)
  expect(parseOfflineServicePolicy({ ...POLICY, version: 2 })).toBeNull()
  expect(parseOfflineServicePolicy({ ...POLICY, percentage: '12.50' })).toBeNull()
  expect(parseOfflineServicePolicy({ ...POLICY, enabled: false })).toBeNull()
  expect(parseOfflineServicePolicy({ ...POLICY, extra: true })).toBeNull()
  expect(parseOfflineServicePolicy({ ...POLICY, currency: 'USD' })).toBeNull()
})

it('grants service.remove only to eligible order registers with fresh removal authority', () => {
  expect(allowedOperations(true, true, false, true, true)).toContain('service.remove')
  expect(allowedOperations(true, true, false, true, false)).not.toContain('service.remove')
  expect(allowedOperations(false, true, false, true, true)).toEqual([])
})

it('creates offline dine-in orders with the accepted policy and computes 10% service, cash tender and receipt evidence', async () => {
  const { db, q } = await serviceRegister()
  try {
    const bill = serviceBill()
    const { saved } = await createdBill(db, q, bill)
    expect(saved).toMatchObject({
      serviceState: 'applied', serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD', localRevision: 1,
    })
    const quote = quoteCash(saved, rulesFor(saved, POLICY))
    expect(quote).toMatchObject({ amount: '11.000', cashTendered: '20.000', change: '9.000' })
    expect(quote.request).toMatchObject({
      subtotal: '10.000', total: '11.000', serviceAmount: '1.000', serviceBase: '10.000',
      serviceRateBps: 1000, servicePolicyRevision: '1',
    })
    expect(quote.service).toMatchObject({
      amount: '1.000', base: '10.000', rateBps: 1000, percentage: '10.00', policyRevision: '1',
      currency: 'KWD', removed: false, state: 'applied',
    })
    const prepared = await prepareCash(db, q, saved, quote)
    expect(prepared).toMatchObject({ protectedAttempt: true, localRevision: 2 })
    await confirmCash(db, q, prepared.tail!)
    const [receipt] = await receipts(db, q)
    expect(receipt).toMatchObject({
      amount: '11.000', receiptReference: 'OFF-ABCDE123-00000001',
      request: { serviceAmount: '1.000', serviceRateBps: 1000, servicePolicyRevision: '1' },
    })
    expect(receiptLines(receipt, 'en').map((row) => row.text)).toContain('Service charge (10%) 1.000 KWD')
  } finally {
    db.close()
  }
})

it('restart preserves the accepted service evidence and continues the cash collection', async () => {
  const { db, q } = await serviceRegister()
  const bill = serviceBill()
  const { saved } = await createdBill(db, q, bill)
  db.close()
  const reopened = await openStore()
  try {
    const restored = await restore(reopened, q)
    expect(restored.bills).toHaveLength(1)
    expect(restored.bills[0]).toMatchObject({
      serviceState: 'applied', serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD',
    })
    const quote = quoteCash(restored.bills[0], rulesFor(restored.bills[0], POLICY))
    expect(quote).toMatchObject({ amount: '11.000', service: { amount: '1.000', base: '10.000' } })
    expect(restored.actions).toMatchObject([{ operation: 'order.create', state: 'queued' }])
    expect(saved.localRevision).toBe(1)
  } finally {
    reopened.close()
  }
})

it('keeps the bill historical rate after the tenant policy changes to 15%', async () => {
  const { db, q } = await serviceRegister()
  try {
    const bill = serviceBill()
    const { saved } = await createdBill(db, q, bill)
    const changed: OfflineServicePolicy = { ...POLICY, rateBps: 1500, revision: 2, percentage: '15.00' }
    const quote = quoteCash(saved, rulesFor(saved, changed))
    expect(quote).toMatchObject({ amount: '11.000' })
    expect(quote.request).toMatchObject({ serviceAmount: '1.000', serviceRateBps: 1000, servicePolicyRevision: '1' })
  } finally {
    db.close()
  }
})

it('refuses missing or invalid service evidence before local settlement', async () => {
  const { db, q } = await serviceRegister()
  try {
    const legacy = serviceBill({ items: [{ id: crypto.randomUUID(), itemId: crypto.randomUUID(), quantity: 1, unitPrice: '1.250' }] })
    const legacyQuote = quoteBill(legacy, rulesFor(legacy, undefined))
    expect(legacyQuote).toMatchObject({ amount: '1.250' })
    expect(legacyQuote.request).not.toHaveProperty('serviceAmount')
    expect(legacyQuote).not.toHaveProperty('service')

    const bill = serviceBill()
    await expect(accept(db, q, bill, 'order.create', { orderType: 'dine_in', items: [bill.items[0]] }))
      .resolves.toMatchObject({ serviceState: 'applied' })
    const { saved } = await createdBill(db, q, serviceBill())
    expect(() => quoteBill(saved, rulesFor(saved, null))).toThrow('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
    expect(() => quoteBill({ ...saved, serviceCurrency: 'BHD' }, rulesFor(saved, POLICY))).toThrow('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
    expect(() => quoteBill({ ...saved, serviceState: 'removal_conflict' }, rulesFor(saved, POLICY))).toThrow('SERVICE_CHARGE_BILL_CHANGED')
    await expect(accept(db, { ...q, service: null }, serviceBill(), 'order.create', {
      orderType: 'dine_in', items: [serviceBill().items[0]],
    })).rejects.toThrow('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
  } finally {
    db.close()
  }
})

it('durably queues a pending removal with its immutable action, bill projection and recovery envelope', async () => {
  const { db, q } = await serviceRegister()
  try {
    const bill = serviceBill()
    const { saved, line } = await createdBill(db, q, bill)
    const body = await removalBody(saved)
    const next = await accept(db, q, saved, 'service.remove', body)
    expect(next).toMatchObject({
      serviceState: 'pending_removal', serviceAmount: '0.000', serviceBase: '10.000', serviceRateBps: 1000,
      servicePolicyRevision: '1', serviceCurrency: 'KWD', localRevision: 2,
      serviceRemoval: {
        reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        beforeTotal: '11.000', afterTotal: '10.000', pending: true,
      },
    })
    expect(next.tail).toBe(next.serviceRemoval!.actionId)
    expect(next.items).toEqual(saved.items)
    expect(line.id).toBe(saved.items[0].id)
    const state = await restore(db, q)
    expect(state.actions).toHaveLength(2)
    expect(state.actions[1]).toMatchObject({
      operation: 'service.remove', state: 'queued', clientOrderId: saved.clientOrderId,
      scope: { userId: q.scope.userId, branchId: q.scope.branchId, openingId: q.openingId },
      body: expect.objectContaining({
        reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000',
        serviceRateBps: 1000, policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000', localRevision: 1,
      }),
      dependsOn: [saved.tail],
    })
    expect(await receipts(db, q)).toEqual([])
    const quote = quoteCash(state.bills[0], rulesFor(state.bills[0], POLICY))
    expect(quote).toMatchObject({ amount: '10.000' })
    expect(quote.request).toMatchObject({
      subtotal: '10.000', total: '10.000', serviceAmount: '0.000', serviceBase: '10.000',
      serviceRateBps: 1000, servicePolicyRevision: '1', serviceRemovalActionId: next.serviceRemoval!.actionId,
    })
    expect(quote.request).not.toHaveProperty('serviceRemovalId')
    expect(quote.service).toMatchObject({ removed: true, state: 'pending_removal', amount: '0.000' })
  } finally {
    db.close()
  }
})

it.each(['actions', 'bills'] as const)('rolls the removal back and maps storage failure on %s to SERVICE_CHARGE_REMOVAL_NOT_SAVED', async (storeName) => {
  const { db, q } = await serviceRegister()
  try {
    const { saved } = await createdBill(db, q, serviceBill())
    const body = await removalBody(saved)
    const add = IDBObjectStore.prototype.add
    const put = IDBObjectStore.prototype.put
    const addSpy = jest.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, v, k) {
      if (this.name === 'actions' && storeName === 'actions') throw Error('QuotaExceeded')
      return add.call(this, v, k)
    })
    const putSpy = jest.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, v, k) {
      if (this.name === 'bills' && storeName === 'bills') throw Error('QuotaExceeded')
      return put.call(this, v, k)
    })
    try {
      await expect(accept(db, q, saved, 'service.remove', body)).rejects.toThrow('SERVICE_CHARGE_REMOVAL_NOT_SAVED')
    } finally {
      addSpy.mockRestore()
      putSpy.mockRestore()
    }
    const state = await restore(db, q)
    expect(state.actions).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({ serviceState: 'applied', localRevision: 1 })
    expect(state.bills[0].serviceRemoval).toBeUndefined()
  } finally {
    db.close()
  }
})

it('rejects stale tabs and concurrent removals against the same bill and revision', async () => {
  const { db, q } = await serviceRegister()
  try {
    const { saved } = await createdBill(db, q, serviceBill())
    const body = await removalBody(saved)
    const results = await Promise.allSettled([
      accept(db, q, saved, 'service.remove', body),
      accept(db, q, saved, 'service.remove', body),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(rejected?.reason).toBeInstanceOf(Error)
    expect((rejected?.reason as Error).message).toMatch(/^SERVICE_CHARGE_(BILL_CHANGED|ALREADY_REMOVED)$/)
    const state = await restore(db, q)
    expect(state.actions.filter((action) => action.operation === 'service.remove')).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({ serviceState: 'pending_removal', localRevision: 2 })

    const refreshed = state.bills[0]
    await expect(accept(db, q, refreshed, 'service.remove', await removalBody(refreshed, {
      localRevision: refreshed.localRevision,
    }))).rejects.toThrow('SERVICE_CHARGE_ALREADY_REMOVED')
  } finally {
    db.close()
  }
})

it('validates removal reasons and immutable removal evidence locally', async () => {
  const { db, q } = await serviceRegister()
  try {
    const { saved } = await createdBill(db, q, serviceBill())
    const base = await removalBody(saved)
    await expect(accept(db, q, saved, 'service.remove', { ...base, reason: '   ' }))
      .rejects.toThrow('SERVICE_CHARGE_REASON_REQUIRED')
    await expect(accept(db, q, saved, 'service.remove', { ...base, reason: 12 }))
      .rejects.toThrow('SERVICE_CHARGE_REASON_INVALID')
    await expect(accept(db, q, saved, 'service.remove', { ...base, reason: 'x'.repeat(501) }))
      .rejects.toThrow('SERVICE_CHARGE_REASON_INVALID')
    await expect(accept(db, q, saved, 'service.remove', { ...base, removedAmount: '0.900' }))
      .rejects.toThrow('SERVICE_CHARGE_MISMATCH')
    await expect(accept(db, q, saved, 'service.remove', { ...base, billEvidenceDigest: '0'.repeat(64) }))
      .rejects.toThrow('SERVICE_CHARGE_MISMATCH')
    await expect(accept(db, q, saved, 'service.remove', { ...base, afterTotal: '9.000' }))
      .rejects.toThrow('SERVICE_CHARGE_MISMATCH')
    await expect(accept(db, q, saved, 'service.remove', { ...base, currency: 'BHD' }))
      .rejects.toThrow('SERVICE_CHARGE_MISMATCH')
    await expect(accept(db, q, { ...saved, serviceCurrency: 'BHD' }, 'service.remove', base))
      .rejects.toThrow('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
    await expect(accept(db, q, saved, 'service.remove', { ...base, serviceRateBps: 1500 }))
      .rejects.toThrow('SERVICE_CHARGE_MISMATCH')
    const state = await restore(db, q)
    expect(state.actions).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({ serviceState: 'applied', localRevision: 1 })
  } finally {
    db.close()
  }
})

it('refuses unauthorized, ineligible, protected, suspended and not-applied removals locally', async () => {
  const { db, q } = await serviceRegister()
  try {
    const { saved } = await createdBill(db, q, serviceBill())
    const body = await removalBody(saved)
    await expect(accept(db, { ...q, allowedActions: q.allowedActions.filter((action) => action !== 'service.remove') },
      saved, 'service.remove', body)).rejects.toThrow('SERVICE_CHARGE_REMOVAL_FORBIDDEN')
    await expect(accept(db, q, { ...saved, protectedAttempt: true }, 'service.remove', body))
      .rejects.toThrow('PAYMENT_VERIFICATION_PENDING')
    await expect(accept(db, q, { ...saved, orderType: 'takeaway' }, 'service.remove', body))
      .rejects.toThrow('SERVICE_CHARGE_INELIGIBLE')
    await expect(accept(db, { ...q, service: { ...POLICY, eligible: false } }, saved, 'service.remove', body))
      .rejects.toThrow('SERVICE_CHARGE_INELIGIBLE')
    await expect(accept(db, q, serviceBill({ items: saved.items }), 'service.remove', body))
      .rejects.toThrow('SERVICE_CHARGE_NOT_APPLIED')
    await expect(accept(db, { ...q, service: null }, saved, 'service.remove', body))
      .rejects.toThrow('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['authority'], 'readwrite')
      tx.objectStore('authority').put({ snapshotId: q.snapshotId, suspended: true }, partitionKey(q.scope))
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error ?? Error('aborted'))
    })
    await expect(accept(db, q, saved, 'service.remove', body)).rejects.toThrow('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
    const state = await restore(db, q)
    expect(state.actions).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({ serviceState: 'applied' })
  } finally {
    db.close()
  }
})

it('recomputes service after later line edits, persists pending removal through edits and keeps removal immutable', async () => {
  const { db, q } = await serviceRegister()
  try {
    const bill = serviceBill()
    const { saved } = await createdBill(db, q, bill)
    const extra = { id: crypto.randomUUID(), itemId: bill.items[0].itemId, quantity: 1, unitPrice: '1.250', itemName: 'Hummus' }
    const edited = await accept(db, q, { ...saved, items: [...saved.items, extra] }, 'line.add', extra)
    expect(edited).toMatchObject({ serviceState: 'applied', serviceRateBps: 1000, servicePolicyRevision: '1', localRevision: 2 })
    const editedQuote = quoteCash(edited, rulesFor(edited, POLICY))
    expect(editedQuote).toMatchObject({ amount: '12.375' })
    expect(editedQuote.request).toMatchObject({
      subtotal: '11.250', total: '12.375', serviceAmount: '1.125', serviceBase: '11.250',
      serviceRateBps: 1000, servicePolicyRevision: '1',
    })
    await expect(accept(db, q, saved, 'service.remove', await removalBody(saved)))
      .rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')
    const billEvidenceDigestText = await billEvidenceDigest(billEvidenceFromBill(edited, {
      base: '11.250', rateBps: 1000, policyRevision: '1', currency: 'KWD',
    }))
    const removal = await accept(db, q, edited, 'service.remove', {
      reason: '  Guest complaint  ', removedAmount: '1.125', currency: 'KWD', serviceBase: '11.250',
      serviceRateBps: 1000, policyRevision: '1', beforeTotal: '12.375', afterTotal: '11.250',
      localRevision: edited.localRevision, billEvidenceDigest: billEvidenceDigestText,
    })
    expect(removal).toMatchObject({
      serviceState: 'pending_removal', serviceAmount: '0.000', localRevision: 3,
      serviceRemoval: { reason: 'Guest complaint', removedAmount: '1.125', beforeTotal: '12.375', afterTotal: '11.250', pending: true },
    })
    const added = { ...extra, id: crypto.randomUUID() }
    const later = await accept(db, q, { ...removal, items: [...removal.items, added] }, 'line.add', added)
    expect(later).toMatchObject({ serviceState: 'pending_removal', serviceRemoval: { removedAmount: '1.125' }, localRevision: 4 })
    const laterQuote = quoteCash(later, rulesFor(later, POLICY))
    expect(laterQuote).toMatchObject({ amount: '12.500' })
    expect(laterQuote.request).toMatchObject({ serviceAmount: '0.000', serviceBase: '12.500', total: '12.500' })
    expect(laterQuote.request).toHaveProperty('serviceRemovalActionId', removal.serviceRemoval!.actionId)
    const state = await restore(db, q)
    const removalAction = state.actions.find((action) => action.operation === 'service.remove')
    expect(removalAction).toMatchObject({
      body: expect.objectContaining({ removedAmount: '1.125', afterTotal: '11.250', localRevision: 2 }),
    })
  } finally {
    db.close()
  }
})

it('handles pending removal and removed receipts with correct service evidence', async () => {
  const { db, q } = await serviceRegister()
  try {
    const appliedBase = serviceBill()
    const applied = await accept(db, q, appliedBase, 'order.create', {
      orderType: 'dine_in', tableId: appliedBase.tableId, items: [appliedBase.items[0]],
    })
    const appliedPrepared = await prepareCash(db, q, applied, quoteCash(applied, rulesFor(applied, POLICY)))
    await confirmCash(db, q, appliedPrepared.tail!)
    const pendingBase = serviceBill()
    const pendingCreated = await accept(db, q, pendingBase, 'order.create', {
      orderType: 'dine_in', tableId: pendingBase.tableId, items: [pendingBase.items[0]],
    })
    const pendingRemoved = await accept(db, q, pendingCreated, 'service.remove', await removalBody(pendingCreated))
    expect(pendingRemoved).toMatchObject({
      serviceState: 'pending_removal', serviceAmount: '0.000', serviceBase: '10.000', localRevision: 2,
    })
    const pendingPrepared = await prepareCash(db, q, pendingRemoved, quoteCash(pendingRemoved, rulesFor(pendingRemoved, POLICY)))
    await confirmCash(db, q, pendingPrepared.tail!)
    const all = await receipts(db, q)
    expect(all).toHaveLength(2)
    const appliedReceipt = all.find((row) => row.clientOrderId === applied.clientOrderId)!
    expect(appliedReceipt.receiptReference).toBe('OFF-ABCDE123-00000001')
    expect(appliedReceipt.request).toMatchObject({
      serviceAmount: '1.000', serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: '1',
    })
    expect(receiptLines(appliedReceipt, 'en').map((row) => row.text)).toContain('Service charge (10%) 1.000 KWD')
    const pendingReceipt = all.find((row) => row.clientOrderId === pendingRemoved.clientOrderId)!
    expect(pendingReceipt.receiptReference).toBe('OFF-ABCDE123-00000002')
    expect(pendingReceipt.request).toHaveProperty('serviceRemovalActionId', pendingRemoved.serviceRemoval!.actionId)
    expect(pendingReceipt.request).toMatchObject({ serviceAmount: '0.000', total: '10.000' })
    expect(receiptLines(pendingReceipt, 'en').some(row => row.text.startsWith('Service charge'))).toBe(false)
    const removedBill: LocalBill = {
      ...pendingBase, localRevision: 1, serviceState: 'removed', serviceRateBps: 1000, servicePolicyRevision: '1',
      serviceCurrency: 'KWD', serviceBase: '10.000', serviceAmount: '0.000',
      serviceRemovalId: '12345678-1234-4234-8234-123456789012',
    }
    const removedQuote = quoteCash(removedBill, rulesFor(removedBill, POLICY))
    expect(removedQuote).toMatchObject({
      amount: '10.000',
      service: { removed: true, state: 'removed', removalId: '12345678-1234-4234-8234-123456789012', amount: '0.000' },
    })
    expect(removedQuote.request).toMatchObject({
      serviceAmount: '0.000', serviceBase: '10.000', total: '10.000',
      serviceRemovalId: '12345678-1234-4234-8234-123456789012',
    })
    expect(removedQuote.request).not.toHaveProperty('serviceRemovalActionId')
    const synthetic = {
      ...pendingReceipt,
      request: {
        ...pendingReceipt.request,
        serviceRemovalActionId: undefined,
        serviceRemovalId: removedBill.serviceRemovalId ?? undefined,
      },
    }
    expect(receiptLines(synthetic, 'en').some(row => row.text.startsWith('Service charge'))).toBe(false)
  } finally {
    db.close()
  }
})

it('treats takeaway and non-restaurant policies as zero service without blocking cash', async () => {
  const { db, q } = await serviceRegister()
  try {
    const takeaway = serviceBill({ orderType: 'takeaway', tableId: undefined })
    const { saved } = await createdBill(db, q, takeaway)
    expect(saved.serviceState).toBeUndefined()
    expect(saved).toMatchObject({ serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD' })
    const quote = quoteCash(saved, rulesFor(saved, POLICY))
    expect(quote).toMatchObject({ amount: '10.000' })
    expect(quote.request).toMatchObject({ serviceAmount: '0.000', serviceBase: '0.000' })
    expect(quote.service).toMatchObject({ removed: false, state: 'applied', amount: '0.000' })

    const nonRestaurant = { ...POLICY, eligible: false }
    const { db: db2, q: q2 } = await serviceRegister(nonRestaurant)
    try {
      const bill = serviceBill()
      const line = bill.items[0]
      const legacy = await accept(db2, q2, bill, 'order.create', { orderType: 'dine_in', tableId: bill.tableId, items: [line] })
      expect(legacy.serviceState).toBeUndefined()
      expect(legacy.serviceRateBps).toBeUndefined()
      const legacyQuote = quoteCash(legacy, rulesFor(legacy, nonRestaurant))
      expect(legacyQuote).toMatchObject({ amount: '10.000' })
      expect(legacyQuote.request).not.toHaveProperty('serviceAmount')
    } finally {
      db2.close()
    }
  } finally {
    db.close()
  }
})

it('maps pre-transaction storage budget rejection during service.remove to SERVICE_CHARGE_REMOVAL_NOT_SAVED without partial state', async () => {
  const { db, q } = await serviceRegister()
  interface InstallationSnapshot {
    deviceId: string
    revision: number
    counters: { device: number; receipt: number }
    bytes?: number
    count?: number
  }
  const readInstallation = () =>
    new Promise<InstallationSnapshot>((resolve, reject) => {
      const req = db.transaction('installation').objectStore('installation').get([q.scope.tenantId, q.installationId])
      req.onsuccess = () => resolve(req.result as InstallationSnapshot)
      req.onerror = () => reject(req.error)
    })
  try {
    const { saved } = await createdBill(db, q, serviceBill())
    const quoteBefore = quoteCash(saved, rulesFor(saved, POLICY))
    expect(quoteBefore).toMatchObject({ amount: '11.000', service: { amount: '1.000', base: '10.000', removed: false, state: 'applied' } })
    const installBefore = await readInstallation()
    expect(installBefore.revision).toBe(1)
    expect(installBefore.counters).toEqual({ device: 1, receipt: 0 })
    expect(installBefore.count).toBe(1)
    expect(installBefore.bytes).toBeGreaterThan(0)
    const body = await removalBody(saved)

    const navDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const estimate = jest.fn(async () => ({ quota: 4 * 1024 * 1024, usage: 0 }))
    const onLine = Boolean(globalThis.navigator?.onLine)
    const originalTransaction = db.transaction.bind(db)
    let writeTransactions = 0
    const txSpy = jest.spyOn(db, 'transaction').mockImplementation((...args) => {
      if (args[1] === 'readwrite') writeTransactions += 1
      return originalTransaction(...args)
    })
    let removalError: unknown
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { onLine, storage: { estimate } },
      })
      try {
        await accept(db, q, saved, 'service.remove', body)
      } catch (error) {
        removalError = error
      }
    } finally {
      txSpy.mockRestore()
      if (navDescriptor) Object.defineProperty(globalThis, 'navigator', navDescriptor)
      else delete (globalThis as unknown as { navigator?: unknown }).navigator
    }

    expect(estimate).toHaveBeenCalledTimes(1)
    expect(removalError).toBeInstanceOf(Error)
    expect(writeTransactions).toBe(0)

    const state = await restore(db, q)
    expect(state.actions).toHaveLength(1)
    expect(state.actions[0]).toMatchObject({ actionId: saved.tail, operation: 'order.create', state: 'queued' })
    expect(state.bills).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({
      clientOrderId: saved.clientOrderId,
      serviceState: 'applied',
      localRevision: 1,
      tail: saved.tail,
    })
    expect(state.bills[0].serviceRemoval).toBeUndefined()
    expect(await receipts(db, q)).toEqual([])

    const quoteAfter = quoteCash(state.bills[0], rulesFor(state.bills[0], POLICY))
    expect(quoteAfter).toMatchObject({ amount: '11.000', service: { amount: '1.000', base: '10.000', removed: false, state: 'applied' } })

    const installAfter = await readInstallation()
    expect(installAfter).toMatchObject({
      deviceId: installBefore.deviceId,
      revision: installBefore.revision,
      counters: installBefore.counters,
      bytes: installBefore.bytes,
      count: installBefore.count,
    })

    // Keep the exact error-code assertion last so integrity checks run first and expose the actual thrown message on failure.
    expect((removalError as Error).message).toBe('SERVICE_CHARGE_REMOVAL_NOT_SAVED')
  } finally {
    db.close()
  }
})

interface EstimateFailureInstallSnapshot {
  deviceId: string
  revision: number
  counters: { device: number; receipt: number }
  bytes?: number
  count?: number
}

async function expectSafeEstimateFailure(buildStorage: () => { storage: Record<string, unknown>; estimate?: jest.Mock }) {
  const { db, q } = await serviceRegister()
  const readInstallation = () =>
    new Promise<EstimateFailureInstallSnapshot>((resolve, reject) => {
      const req = db.transaction('installation').objectStore('installation').get([q.scope.tenantId, q.installationId])
      req.onsuccess = () => resolve(req.result as EstimateFailureInstallSnapshot)
      req.onerror = () => reject(req.error)
    })
  try {
    const { saved } = await createdBill(db, q, serviceBill())
    const quoteBefore = quoteCash(saved, rulesFor(saved, POLICY))
    expect(quoteBefore).toMatchObject({ amount: '11.000', service: { amount: '1.000', base: '10.000', removed: false, state: 'applied' } })
    const installBefore = await readInstallation()
    expect(installBefore.revision).toBe(1)
    expect(installBefore.counters).toEqual({ device: 1, receipt: 0 })
    expect(installBefore.count).toBe(1)
    expect(installBefore.bytes).toBeGreaterThan(0)
    const body = await removalBody(saved)

    const navDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const onLine = Boolean(globalThis.navigator?.onLine)
    const { storage, estimate } = buildStorage()
    let storageReads = 0
    const originalTransaction = db.transaction.bind(db)
    let writeTransactions = 0
    const txSpy = jest.spyOn(db, 'transaction').mockImplementation((...args) => {
      if (args[1] === 'readwrite') writeTransactions += 1
      return originalTransaction(...args)
    })
    let removalError: unknown
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          onLine,
          get storage() {
            storageReads += 1
            return storage
          },
        },
      })
      try {
        await accept(db, q, saved, 'service.remove', body)
      } catch (error) {
        removalError = error
      }
    } finally {
      txSpy.mockRestore()
      if (navDescriptor) Object.defineProperty(globalThis, 'navigator', navDescriptor)
      else delete (globalThis as unknown as { navigator?: unknown }).navigator
    }

    expect(storageReads).toBe(1)
    if (estimate) expect(estimate).toHaveBeenCalledTimes(1)
    expect(removalError).toBeInstanceOf(Error)
    expect(writeTransactions).toBe(0)

    const state = await restore(db, q)
    expect(state.actions).toHaveLength(1)
    expect(state.actions[0]).toMatchObject({ actionId: saved.tail, operation: 'order.create', state: 'queued' })
    expect(state.bills).toHaveLength(1)
    expect(state.bills[0]).toMatchObject({
      clientOrderId: saved.clientOrderId,
      serviceState: 'applied',
      localRevision: 1,
      tail: saved.tail,
    })
    expect(state.bills[0].serviceRemoval).toBeUndefined()
    expect(await receipts(db, q)).toEqual([])

    const quoteAfter = quoteCash(state.bills[0], rulesFor(state.bills[0], POLICY))
    expect(quoteAfter).toMatchObject({ amount: '11.000', service: { amount: '1.000', base: '10.000', removed: false, state: 'applied' } })

    const installAfter = await readInstallation()
    expect(installAfter).toMatchObject({
      deviceId: installBefore.deviceId,
      revision: installBefore.revision,
      counters: installBefore.counters,
      bytes: installBefore.bytes,
      count: installBefore.count,
    })

    // Keep the exact error-code assertion last so integrity checks run first and expose the actual thrown error on failure.
    expect((removalError as Error).message).toBe('SERVICE_CHARGE_REMOVAL_NOT_SAVED')
  } finally {
    db.close()
  }
}

it.each<readonly [string, () => { storage: Record<string, unknown>; estimate?: jest.Mock }]>([
  ['rejected promise', () => {
    const estimate = jest.fn(async () => { throw Error('estimate rejected') })
    return { storage: { estimate }, estimate }
  }],
  ['synchronous throw', () => {
    const estimate = jest.fn(() => { throw Error('estimate threw synchronously') })
    return { storage: { estimate }, estimate }
  }],
  ['storage object without estimate', () => ({ storage: {} })],
])('maps storage estimate failure (%s) during service.remove to SERVICE_CHARGE_REMOVAL_NOT_SAVED without partial state', async (_label, buildStorage) => {
  await expectSafeEstimateFailure(buildStorage)
})

it('accepts service.remove for an unmodified 3-decimal SAR snapshot bill and rejects a 2-decimal mutated copy', async () => {
  const sarPolicy: OfflineServicePolicy = { ...POLICY, currency: 'SAR' }
  const snapshotBill: LocalBill = {
    clientOrderId: crypto.randomUUID(),
    localRevision: 0,
    tail: undefined,
    restaurantOrderId: crypto.randomUUID(),
    confirmedVersion: '2026-12-15T10:00:00.000Z',
    orderType: 'dine_in',
    tableId: crypto.randomUUID(),
    items: [{ id: crypto.randomUUID(), itemId: crypto.randomUUID(), quantity: 1, unitPrice: '10.000' }],
    serviceState: 'applied',
    serviceRateBps: 1000,
    servicePolicyRevision: '1',
    serviceCurrency: 'SAR',
    serviceBase: '10.000',
    serviceAmount: '1.000',
    serviceRemovalId: null,
  }
  const { db, q } = await serviceRegister(sarPolicy, {
    snapshotBills: new Map([[snapshotBill.clientOrderId, snapshotBill]]),
  })
  try {
    const expectedDigest = await billEvidenceDigest(billEvidenceFromBill(snapshotBill, {
      base: '10.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
    }))
    const sarBody = {
      reason: 'Guest complaint',
      removedAmount: '1.00',
      currency: 'SAR',
      serviceBase: '10.00',
      serviceRateBps: 1000,
      policyRevision: '1',
      beforeTotal: '11.00',
      afterTotal: '10.00',
      localRevision: 0,
      billEvidenceDigest: expectedDigest,
    }
    await expect(
      accept(db, q, { ...snapshotBill, serviceAmount: '1.00', serviceBase: '10.00' }, 'service.remove', sarBody),
    ).rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')

    const next = await accept(db, q, snapshotBill, 'service.remove', sarBody)
    expect(next).toMatchObject({
      serviceState: 'pending_removal',
      serviceAmount: '0.00',
      serviceBase: '10.00',
      serviceCurrency: 'SAR',
      localRevision: 1,
      serviceRemoval: expect.objectContaining({
        removedAmount: '1.00',
        currency: 'SAR',
        beforeTotal: '11.00',
        afterTotal: '10.00',
        pending: true,
      }),
    })

    const state = await restore(db, q)
    expect(state.actions).toHaveLength(1)
    expect(state.actions[0]).toMatchObject({ operation: 'service.remove', dependsOn: [] })
  } finally {
    db.close()
  }
})

it('clears stale snapshot service amounts on line edits so a subsequent service.remove succeeds', async () => {
  const sarPolicy: OfflineServicePolicy = { ...POLICY, currency: 'SAR' }
  const snapshotBill: LocalBill = {
    clientOrderId: crypto.randomUUID(),
    localRevision: 0,
    tail: undefined,
    restaurantOrderId: crypto.randomUUID(),
    confirmedVersion: '2026-12-15T10:00:00.000Z',
    orderType: 'dine_in',
    tableId: crypto.randomUUID(),
    items: [{ id: crypto.randomUUID(), itemId: crypto.randomUUID(), quantity: 1, unitPrice: '10.000' }],
    serviceState: 'applied',
    serviceRateBps: 1000,
    servicePolicyRevision: '1',
    serviceCurrency: 'SAR',
    serviceBase: '10.000',
    serviceAmount: '1.000',
    serviceRemovalId: null,
  }
  const { db, q } = await serviceRegister(sarPolicy, {
    snapshotBills: new Map([[snapshotBill.clientOrderId, snapshotBill]]),
  })
  try {
    const extra = {
      id: crypto.randomUUID(),
      itemId: snapshotBill.items[0].itemId,
      quantity: 1,
      unitPrice: '10.00',
    }
    const edited = await accept(db, q, { ...snapshotBill, items: [...snapshotBill.items, extra] }, 'line.add', extra)
    expect(edited.localRevision).toBe(1)
    expect(edited.serviceAmount).toBeUndefined()
    expect(edited.serviceBase).toBeUndefined()
    expect(edited.serviceState).toBe('applied')
    expect(edited.serviceRateBps).toBe(1000)
    expect(edited.serviceCurrency).toBe('SAR')
    expect(q.snapshotBills?.get(snapshotBill.clientOrderId)).toMatchObject({
      serviceAmount: '1.000',
      serviceBase: '10.000',
    })

    const sarRemovalBody = {
      reason: 'Guest complaint',
      removedAmount: '2.00',
      currency: 'SAR',
      serviceBase: '20.00',
      serviceRateBps: 1000,
      policyRevision: '1',
      beforeTotal: '22.00',
      afterTotal: '20.00',
      localRevision: 1,
      billEvidenceDigest: await billEvidenceDigest(billEvidenceFromBill(edited, {
        base: '20.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
      })),
    }
    await expect(accept(db, q, { ...edited, serviceAmount: '1.000', serviceBase: '10.000' }, 'service.remove', sarRemovalBody))
      .rejects.toThrow('SERVICE_CHARGE_MISMATCH')
    const removed = await accept(db, q, edited, 'service.remove', sarRemovalBody)
    expect(removed).toMatchObject({
      serviceState: 'pending_removal',
      serviceAmount: '0.00',
      serviceBase: '20.00',
      serviceCurrency: 'SAR',
      localRevision: 2,
      serviceRemoval: expect.objectContaining({
        removedAmount: '2.00',
        currency: 'SAR',
        beforeTotal: '22.00',
        afterTotal: '20.00',
        pending: true,
      }),
    })

    const state = await restore(db, q)
    expect(state.actions).toHaveLength(2)
    expect(state.actions[0]).toMatchObject({ operation: 'line.add' })
    expect(state.actions[1]).toMatchObject({ operation: 'service.remove', dependsOn: [edited.tail] })
  } finally {
    db.close()
  }
})

it('produces identical billEvidenceDigest for 2dp offline unitPrice and 3dp DB unitPrice in SAR without masking sub-minor tampering', async () => {
  const clientOrderId = crypto.randomUUID()
  const serverOrderId = crypto.randomUUID()
  const lineId = crypto.randomUUID()
  const itemId = crypto.randomUUID()

  const offlineBillWith2dp_10_00 = {
    clientOrderId,
    orderType: 'dine_in',
    items: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.00' }],
  }
  const clientDigest = await billEvidenceDigest(billEvidenceFromBill(offlineBillWith2dp_10_00, {
    base: '10.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
  }))
  const serverDigest = await billEvidenceDigest(billEvidenceFromOrder(
    { clientOrderId, id: serverOrderId, orderType: 'dine_in', servicePolicyRevision: 1 },
    {
      lines: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.000' }],
      service: { base: '10.00', rateBps: 1000, policyRevision: 1, currency: 'SAR' },
    },
  ))
  expect(clientDigest).toBe(serverDigest)

  const serviceBase3dpServerDigest = await billEvidenceDigest(billEvidenceFromOrder(
    { clientOrderId, id: serverOrderId, orderType: 'dine_in', servicePolicyRevision: 1 },
    {
      lines: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.000' }],
      service: { base: '10.000', rateBps: 1000, policyRevision: 1, currency: 'SAR' },
    },
  ))
  expect(serviceBase3dpServerDigest).toBe(clientDigest)

  const tamperedDigest = await billEvidenceDigest(billEvidenceFromOrder(
    { clientOrderId, id: serverOrderId, orderType: 'dine_in', servicePolicyRevision: 1 },
    {
      lines: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.004' }],
      service: { base: '10.00', rateBps: 1000, policyRevision: 1, currency: 'SAR' },
    },
  ))
  expect(tamperedDigest).not.toBe(clientDigest)

  const kwdClientDigest = await billEvidenceDigest(billEvidenceFromBill(
    {
      clientOrderId,
      orderType: 'dine_in',
      items: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.000' }],
    },
    { base: '10.000', rateBps: 1000, policyRevision: '1', currency: 'KWD' },
  ))
  const kwdServerDigest = await billEvidenceDigest(billEvidenceFromOrder(
    { clientOrderId, id: serverOrderId, orderType: 'dine_in', servicePolicyRevision: 1 },
    {
      lines: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.000' }],
      service: { base: '10.000', rateBps: 1000, policyRevision: 1, currency: 'KWD' },
    },
  ))
  expect(kwdClientDigest).toBe(kwdServerDigest)

  const kwdTamperedDigest = await billEvidenceDigest(billEvidenceFromOrder(
    { clientOrderId, id: serverOrderId, orderType: 'dine_in', servicePolicyRevision: 1 },
    {
      lines: [{ id: lineId, itemId, quantity: 1, unitPrice: '10.001' }],
      service: { base: '10.000', rateBps: 1000, policyRevision: 1, currency: 'KWD' },
    },
  ))
  expect(kwdTamperedDigest).not.toBe(kwdClientDigest)
})

it('accepts service.remove on a refreshed snapshot after an earlier local edit settled and rejects unsettled, same-snapshot, or tampered transitions', async () => {
  const sarPolicy: OfflineServicePolicy = { ...POLICY, currency: 'SAR' }
  const snapshotBill: LocalBill = {
    clientOrderId: crypto.randomUUID(),
    localRevision: 0,
    tail: undefined,
    restaurantOrderId: crypto.randomUUID(),
    confirmedVersion: '2026-12-15T10:00:00.000Z',
    orderType: 'dine_in',
    tableId: crypto.randomUUID(),
    items: [{ id: crypto.randomUUID(), itemId: crypto.randomUUID(), quantity: 1, unitPrice: '10.000' }],
    serviceState: 'applied',
    serviceRateBps: 1000,
    servicePolicyRevision: '1',
    serviceCurrency: 'SAR',
    serviceBase: '10.000',
    serviceAmount: '1.000',
    serviceRemovalId: null,
  }
  const { db, q } = await serviceRegister(sarPolicy, {
    snapshotBills: new Map([[snapshotBill.clientOrderId, snapshotBill]]),
  })
  try {
    const extra = {
      id: crypto.randomUUID(),
      itemId: snapshotBill.items[0].itemId,
      quantity: 1,
      unitPrice: '10.00',
    }
    const edited = await accept(db, q, { ...snapshotBill, items: [...snapshotBill.items, extra] }, 'line.add', extra)
    expect(edited.localRevision).toBe(1)
    const previousTail = edited.tail
    if (!previousTail) throw Error('Expected edited.tail after line.add')

    const freshSnapshot: LocalBill = {
      clientOrderId: snapshotBill.clientOrderId,
      localRevision: 0,
      tail: undefined,
      restaurantOrderId: snapshotBill.restaurantOrderId,
      confirmedVersion: '2026-12-15T10:05:00.000Z',
      orderType: 'dine_in',
      tableId: snapshotBill.tableId,
      items: edited.items.map((item) => ({ ...item, unitPrice: '10.000' })),
      serviceState: 'applied',
      serviceRateBps: 1000,
      servicePolicyRevision: '1',
      serviceCurrency: 'SAR',
      serviceBase: '20.000',
      serviceAmount: '2.000',
      serviceRemovalId: null,
    }

    const newSnapshotId = crypto.randomUUID()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('authority', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? Error('authority update aborted'))
      tx.onerror = () => reject(tx.error ?? Error('authority update failed'))
      const store = tx.objectStore('authority')
      const key = partitionKey(q.scope)
      const req = store.get(key)
      req.onsuccess = () => {
        const existing = req.result as Record<string, unknown> | undefined
        store.put({ ...(existing ?? {}), snapshotId: newSnapshotId }, key)
      }
      req.onerror = () => reject(req.error)
    })

    const q2: QueueContext = {
      ...q,
      snapshotId: newSnapshotId,
      snapshotBills: new Map([[freshSnapshot.clientOrderId, freshSnapshot]]),
    }
    const mergedCandidate: LocalBill = { ...freshSnapshot, localRevision: edited.localRevision }
    const sarRemovalBody = {
      reason: 'Guest complaint',
      removedAmount: '2.00',
      currency: 'SAR',
      serviceBase: '20.00',
      serviceRateBps: 1000,
      policyRevision: '1',
      beforeTotal: '22.00',
      afterTotal: '20.00',
      localRevision: 1,
      billEvidenceDigest: await billEvidenceDigest(billEvidenceFromBill(mergedCandidate, {
        base: '20.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
      })),
    }

    const setPreviousActionState = (state: Stored['state'], settledSnapshot?: string) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction('actions', 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error ?? Error('action update aborted'))
        tx.onerror = () => reject(tx.error ?? Error('action update failed'))
        const store = tx.objectStore('actions')
        const key = [...partitionKey(q.scope), previousTail]
        const req = store.get(key)
        req.onsuccess = () => {
          const existing = req.result as Stored | undefined
          if (!existing) {
            tx.abort()
            reject(Error('Expected prior action record'))
            return
          }
          store.put({ ...existing, state, settledSnapshot }, key)
        }
        req.onerror = () => reject(req.error)
      })

    // Guard 1: previous action is still queued (unsettled)
    await expect(accept(db, q2, mergedCandidate, 'service.remove', sarRemovalBody))
      .rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')

    // Guard 2: previous action settled in the same snapshot
    await setPreviousActionState('confirmed', newSnapshotId)
    await expect(accept(db, q2, mergedCandidate, 'service.remove', sarRemovalBody))
      .rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')

    // Happy path setup: previous action settled in the older snapshot
    await setPreviousActionState('confirmed', q.snapshotId)
    const restoredBefore = await restore(db, q2)
    const [mergedBill] = mergeBills([freshSnapshot], restoredBefore.bills, restoredBefore.actions, newSnapshotId)
    expect(mergedBill).toEqual(mergedCandidate)

    // Guard 3: tampered 2-decimal copy of the refreshed snapshot bill
    await expect(accept(db, q2, { ...mergedBill, serviceAmount: '2.00', serviceBase: '20.00' }, 'service.remove', sarRemovalBody))
      .rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')

    // Happy path: service.remove succeeds on the refreshed snapshot
    const removed = await accept(db, q2, mergedBill, 'service.remove', sarRemovalBody)
    expect(removed).toMatchObject({
      serviceState: 'pending_removal',
      serviceAmount: '0.00',
      serviceBase: '20.00',
      serviceCurrency: 'SAR',
      localRevision: 2,
      serviceRemoval: expect.objectContaining({
        removedAmount: '2.00',
        currency: 'SAR',
        beforeTotal: '22.00',
        afterTotal: '20.00',
        pending: true,
      }),
    })

    const restoredAfter = await restore(db, q2)
    const removalAction = restoredAfter.actions.find((action) => action.operation === 'service.remove')
    expect(removalAction).toBeDefined()
    expect(removalAction).toMatchObject({
      operation: 'service.remove',
      state: 'queued',
      dependsOn: [],
      baseVersion: freshSnapshot.confirmedVersion,
    })
  } finally {
    db.close()
  }
})

it('allows accept() on a refreshed snapshot after a rejected service.remove and rejects a stale tail settled in an older snapshot', async () => {
  const setActionState = (
    targetDb: IDBDatabase,
    scope: QueueContext['scope'],
    actionId: string,
    state: Stored['state'],
    settledSnapshot?: string,
  ) =>
    new Promise<void>((resolve, reject) => {
      const tx = targetDb.transaction('actions', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? Error('action update aborted'))
      tx.onerror = () => reject(tx.error ?? Error('action update failed'))
      const store = tx.objectStore('actions')
      const key = [...partitionKey(scope), actionId]
      const req = store.get(key)
      req.onsuccess = () => {
        const existing = req.result as Stored | undefined
        if (!existing) {
          tx.abort()
          reject(Error('Expected prior action record'))
          return
        }
        store.put({ ...existing, state, settledSnapshot }, key)
      }
      req.onerror = () => reject(req.error)
    })

  const setAuthoritySnapshot = (
    targetDb: IDBDatabase,
    scope: QueueContext['scope'],
    snapshotId: string,
  ) =>
    new Promise<void>((resolve, reject) => {
      const tx = targetDb.transaction('authority', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? Error('authority update aborted'))
      tx.onerror = () => reject(tx.error ?? Error('authority update failed'))
      const store = tx.objectStore('authority')
      const key = partitionKey(scope)
      const req = store.get(key)
      req.onsuccess = () => {
        const existing = req.result as Record<string, unknown> | undefined
        store.put({ ...(existing ?? {}), snapshotId }, key)
      }
      req.onerror = () => reject(req.error)
    })

  // Part 1: reject a stale tab sending an old tail that was already settled in an older snapshot
  const sarPolicy: OfflineServicePolicy = { ...POLICY, currency: 'SAR' }
  const snapshotBill: LocalBill = {
    clientOrderId: crypto.randomUUID(),
    localRevision: 0,
    tail: undefined,
    restaurantOrderId: crypto.randomUUID(),
    confirmedVersion: '2026-12-15T10:00:00.000Z',
    orderType: 'dine_in',
    tableId: crypto.randomUUID(),
    items: [{ id: crypto.randomUUID(), itemId: crypto.randomUUID(), quantity: 1, unitPrice: '10.000' }],
    serviceState: 'applied',
    serviceRateBps: 1000,
    servicePolicyRevision: '1',
    serviceCurrency: 'SAR',
    serviceBase: '10.000',
    serviceAmount: '1.000',
    serviceRemovalId: null,
  }
  const { db, q } = await serviceRegister(sarPolicy, {
    snapshotBills: new Map([[snapshotBill.clientOrderId, snapshotBill]]),
  })
  try {
    const extra = {
      id: crypto.randomUUID(),
      itemId: snapshotBill.items[0].itemId,
      quantity: 1,
      unitPrice: '10.000',
    }
    const edited = await accept(db, q, { ...snapshotBill, items: [...snapshotBill.items, extra] }, 'line.add', extra)
    expect(edited.localRevision).toBe(1)
    const editedTail = edited.tail
    if (!editedTail) throw Error('Expected edited.tail after line.add')

    await setActionState(db, q.scope, editedTail, 'confirmed', q.snapshotId)

    const snap2 = crypto.randomUUID()
    await setAuthoritySnapshot(db, q.scope, snap2)

    const freshSnapshot: LocalBill = {
      clientOrderId: snapshotBill.clientOrderId,
      localRevision: 0,
      tail: undefined,
      restaurantOrderId: snapshotBill.restaurantOrderId,
      confirmedVersion: '2026-12-15T10:05:00.000Z',
      orderType: 'dine_in',
      tableId: snapshotBill.tableId,
      items: edited.items.map((item) => ({ ...item, unitPrice: '10.000' })),
      serviceState: 'applied',
      serviceRateBps: 1000,
      servicePolicyRevision: '1',
      serviceCurrency: 'SAR',
      serviceBase: '20.000',
      serviceAmount: '2.000',
      serviceRemovalId: null,
    }
    const q2: QueueContext = {
      ...q,
      snapshotId: snap2,
      snapshotBills: new Map([[freshSnapshot.clientOrderId, freshSnapshot]]),
    }
    const bodyForEdited = {
      reason: 'Guest complaint',
      removedAmount: '2.00',
      currency: 'SAR',
      serviceBase: '20.00',
      serviceRateBps: 1000,
      policyRevision: '1',
      beforeTotal: '22.00',
      afterTotal: '20.00',
      localRevision: edited.localRevision,
      billEvidenceDigest: await billEvidenceDigest(billEvidenceFromBill(edited, {
        base: '20.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
      })),
    }

    await expect(accept(db, q2, edited, 'service.remove', bodyForEdited))
      .rejects.toThrow('SERVICE_CHARGE_BILL_CHANGED')
  } finally {
    db.close()
  }

  // Part 2: allow accept() and prepareCash() on a refreshed snapshot after a rejected service.remove
  const { db: db2, q: qA } = await serviceRegister()
  try {
    const { saved: created } = await createdBill(db2, qA)
    const createTail = created.tail
    if (!createTail) throw Error('Expected created.tail after order.create')

    const removalBill = await accept(db2, qA, created, 'service.remove', await removalBody(created))
    const removalTail = removalBill.tail
    if (!removalTail) throw Error('Expected removalBill.tail after service.remove')

    await setActionState(db2, qA.scope, createTail, 'confirmed', qA.snapshotId)
    await setActionState(db2, qA.scope, removalTail, 'rejected', qA.snapshotId)

    const snapB = crypto.randomUUID()
    await setAuthoritySnapshot(db2, qA.scope, snapB)

    const freshAfterReject: LocalBill = {
      clientOrderId: created.clientOrderId,
      restaurantOrderId: crypto.randomUUID(),
      confirmedVersion: '2026-12-15T10:10:00.000Z',
      localRevision: 0,
      orderType: 'dine_in',
      tableId: created.tableId,
      items: created.items,
      serviceState: 'applied',
      serviceRateBps: 1000,
      servicePolicyRevision: '1',
      serviceCurrency: 'KWD',
      serviceBase: '10.000',
      serviceAmount: '1.000',
      serviceRemovalId: null,
    }
    const qB: QueueContext = {
      ...qA,
      snapshotId: snapB,
      snapshotBills: new Map([[freshAfterReject.clientOrderId, freshAfterReject]]),
    }

    const restored = await restore(db2, qB)
    const [mergedAfterReject] = mergeBills([freshAfterReject], restored.bills, restored.actions, snapB)
    expect(mergedAfterReject).toBeDefined()
    expect(mergedAfterReject.tail).toBeUndefined()
    expect(mergedAfterReject.localRevision).toBe(2)

    const extraLine = {
      id: crypto.randomUUID(),
      itemId: created.items[0].itemId,
      quantity: 1,
      unitPrice: '1.250',
    }
    const afterEdit = await accept(
      db2,
      qB,
      { ...mergedAfterReject, items: [...mergedAfterReject.items, extraLine] },
      'line.add',
      extraLine,
    )
    expect(afterEdit.localRevision).toBe(3)
    expect(afterEdit.serviceAmount).toBeUndefined()
    expect(afterEdit.serviceBase).toBeUndefined()

    const restoredAfterEdit = await restore(db2, qB)
    const addAction = restoredAfterEdit.actions.find((action) => action.operation === 'line.add')
    expect(addAction).toBeDefined()
    expect(addAction).toMatchObject({
      dependsOn: [],
      baseVersion: freshAfterReject.confirmedVersion,
    })

    const prepared = await prepareCash(db2, qB, afterEdit, quoteCash(afterEdit, rulesFor(afterEdit, POLICY)))
    expect(prepared.protectedAttempt).toBe(true)
    expect(prepared.localRevision).toBe(4)
  } finally {
    db2.close()
  }
})

it('updates serviceState when order.update converts an offline takeaway bill to dine_in while preserving pending_removal and removed', async () => {
  const { db, q } = await serviceRegister(POLICY, {
    allowedActions: ['order.create', 'line.add', 'line.update', 'order.update', 'sale.create', 'order.complete', 'service.remove'],
  })
  try {
    // Case 1: takeaway -> dine_in -> service.remove -> takeaway preserves pending_removal
    const { saved: takeaway } = await createdBill(db, q, serviceBill({ orderType: 'takeaway', tableId: undefined }))
    expect(takeaway.serviceState).toBeUndefined()
    expect(takeaway.serviceRateBps).toBe(1000)

    const tableId = crypto.randomUUID()
    const dineIn = await accept(
      db,
      q,
      { ...takeaway, orderType: 'dine_in', tableId },
      'order.update',
      { orderType: 'dine_in', tableId },
    )
    expect(dineIn.serviceState).toBe('applied')

    const pending = await accept(db, q, dineIn, 'service.remove', await removalBody(dineIn))
    expect(pending.serviceState).toBe('pending_removal')

    const pendingTakeaway = await accept(
      db,
      q,
      { ...pending, orderType: 'takeaway', tableId: undefined },
      'order.update',
      { orderType: 'takeaway', tableId: null },
    )
    expect(pendingTakeaway.serviceState).toBe('pending_removal')

    // Case 2: dine_in -> takeaway clears applied serviceState while preserving serviceRateBps
    const { saved: dineIn2 } = await createdBill(db, q, serviceBill())
    expect(dineIn2.serviceState).toBe('applied')

    const convertedTakeaway = await accept(
      db,
      q,
      { ...dineIn2, orderType: 'takeaway', tableId: undefined },
      'order.update',
      { orderType: 'takeaway', tableId: null },
    )
    expect(convertedTakeaway.serviceState).toBeUndefined()
    expect(convertedTakeaway.serviceRateBps).toBe(1000)

    // Case 3: removed snapshot bill -> takeaway preserves removed
    const removedSnapshot: LocalBill = {
      clientOrderId: crypto.randomUUID(),
      localRevision: 0,
      tail: undefined,
      restaurantOrderId: crypto.randomUUID(),
      confirmedVersion: '2026-12-15T10:00:00.000Z',
      orderType: 'dine_in',
      tableId: crypto.randomUUID(),
      items: [{ id: crypto.randomUUID(), itemId: crypto.randomUUID(), quantity: 8, unitPrice: '1.250' }],
      serviceState: 'removed',
      serviceAmount: '0.000',
      serviceBase: '10.000',
      serviceRateBps: 1000,
      servicePolicyRevision: '1',
      serviceCurrency: 'KWD',
      serviceRemovalId: crypto.randomUUID(),
    }
    const removedTakeaway = await accept(
      db,
      q,
      { ...removedSnapshot, orderType: 'takeaway', tableId: undefined },
      'order.update',
      { orderType: 'takeaway', tableId: null },
    )
    expect(removedTakeaway.serviceState).toBe('removed')
  } finally {
    db.close()
  }
})
