/** @jest-environment node */
import 'fake-indexeddb/auto'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { quoteBill, quoteCash, type CashRules } from '../offline/cash'
import { partitionKey, seal } from '../offline/crypto'
import {
  accept,
  availableCredit,
  canPresent,
  chargeAccount,
  confirmCash,
  confirmTerminal,
  disposition,
  freezeBatch,
  interruptCash,
  prepareCash,
  prepareTerminal,
  recordStationHandoff,
  reserveStationOriginal,
  restore,
  submitPortions,
  type FrozenBatch,
  type LocalBatch,
  type LocalBill,
  type QueueContext,
} from '../offline/queue'
import {
  buildDisabledOfflineKitchenRouting,
  canPresentStation,
  canTransitionReceipt,
  computeStationFreezeDigests,
  deriveBatchAggregateDisposition,
  OFFLINE_KITCHEN_ROUTING_VERSION,
  parseOfflineKitchenRouting,
  transitionStationReceipt,
  validateStationPartition,
  verifyStationFreezeDigest,
  type Handoff,
  type OfflineKitchenRoutingSnapshot,
} from '../offline/station-receipts'
import { openStore } from '../offline/store'
import {
  deliveryQueue,
  deliveryQueueKey,
  record,
  stationPresentationState,
  syncOnce,
} from '../offline/sync'
import { commandSchema, preparedBody } from '@/lib/validation/schemas/offline-pos'

async function stationRegister() {
  const base = await localRegister()
  const { id, scope, db } = base
  const stations = {
    general: id(),
    grill: id(),
    drinks: id(),
  }
  const items = {
    grill: id(),
    drinks: id(),
    general: id(),
    modifier: id(),
  }
  const lines = {
    grill: id(),
    drinks: id(),
    general: id(),
  }
  const routing: OfflineKitchenRoutingSnapshot = {
    version: OFFLINE_KITCHEN_ROUTING_VERSION,
    branchId: scope.branchId,
    enabled: true,
    revision: 3,
    generalStationId: stations.general,
    stations: [
      { id: stations.general, name: 'General', nameAr: 'عام', isGeneral: true },
      { id: stations.grill, name: 'Grill', nameAr: 'مشويات', isGeneral: false },
      { id: stations.drinks, name: 'Drinks', nameAr: 'مشروبات', isGeneral: false },
    ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    routes: [
      { itemId: items.grill, stationId: stations.grill, source: 'item' as const, fallback: false },
      { itemId: items.drinks, stationId: stations.drinks, source: 'category' as const, fallback: false },
      { itemId: items.general, stationId: stations.general, source: 'general' as const, fallback: true },
    ].sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0)),
  }
  const bill: LocalBill = {
    clientOrderId: id(),
    localRevision: 0,
    orderType: 'takeaway',
    items: [
      {
        id: lines.grill,
        itemId: items.grill,
        itemName: 'Mixed Grill',
        quantity: 1,
        unitPrice: '3.500',
        notes: 'Well done',
        modifiers: [{ id: items.modifier, name: 'Garlic Sauce' }],
      },
      {
        id: lines.drinks,
        itemId: items.drinks,
        itemName: 'Mint Tea',
        quantity: 1,
        unitPrice: '1.750',
      },
      {
        id: lines.general,
        itemId: items.general,
        itemName: 'Bottled Water',
        quantity: 1,
        unitPrice: '1.000',
      },
    ],
  }
  const rules: CashRules = {
    currency: 'KWD',
    cashTendered: '10.000',
    menu: [
      { id: items.grill, price: '3.000' },
      { id: items.drinks, price: '1.750' },
      { id: items.general, price: '1.000' },
    ],
    links: [{ itemId: items.grill, id: items.modifier, price: '0.500' }],
    taxes: [],
  }
  const q: QueueContext = {
    ...base.q,
    allowedActions: [
      'order.create',
      'line.update',
      'kitchen.send',
      'kitchen.handoff',
      'sale.create',
      'payment.verify',
      'order.complete',
    ],
    cashEnabled: true,
    terminalMethods: ['card', 'knet'],
    receiptPrefix: 'ABCDE123',
    kitchenRouting: routing,
  }
  return { id, scope, db, q, routing, stations, items, lines, bill, rules }
}

function sortedIds(values: readonly string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

function expectPartitionRejected(
  batch: LocalBatch,
  routing: OfflineKitchenRoutingSnapshot,
  bill: LocalBill,
): void {
  const itemMap = new Map(bill.items.map(item => [item.id, item.itemId]))
  expect(validateStationPartition(batch, routing, itemMap).ok).toBe(false)
  expect(preparedBody.safeParse({ operation: 'kitchen.send', body: batch }).success).toBe(false)
}

function installStorageEnv(scope: QueueContext['scope']): () => void {
  const originalFetch = global.fetch
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => JSON.stringify(partitionKey(scope)) },
  })
  return () => {
    global.fetch = originalFetch
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

describe('offline station receipts & durability (T086)', () => {
  it('partitions KWD 6.250 cleanly into disjoint sorted station portions and rejects invalid partitions (AC-080)', async () => {
    const { db, routing, stations, lines, bill, id } = await stationRegister()
    try {
      expect(parseOfflineKitchenRouting(routing)).toEqual(routing)
      const { batch, bill: sentBill } = submitPortions(bill, routing)

      expect(batch.routingVersion).toBe(1)
      expect(batch.routingRevision).toBe(routing.revision)
      expect(batch.portions).toHaveLength(3)
      const portions = batch.portions!
      expect(portions.map(p => p.stationId)).toEqual(
        sortedIds([stations.general, stations.grill, stations.drinks]),
      )

      const grillPortion = portions.find(p => p.stationId === stations.grill)!
      expect(grillPortion.items).toEqual([
        {
          restaurantOrderItemId: lines.grill,
          itemName: 'Mixed Grill',
          quantity: 1,
          notes: 'Well done',
          modifiers: [{ id: grillPortion.items[0].modifiers[0].id, name: 'Garlic Sauce' }],
        },
      ])
      const drinksPortion = portions.find(p => p.stationId === stations.drinks)!
      expect(drinksPortion.items.map(i => i.restaurantOrderItemId)).toEqual([lines.drinks])
      const generalPortion = portions.find(p => p.stationId === stations.general)!
      expect(generalPortion.items.map(i => i.restaurantOrderItemId)).toEqual([lines.general])

      for (const portion of portions) {
        expect(portion.history).toEqual([
          { revision: 1, disposition: 'unspecified', reportedAt: batch.submittedAt },
        ])
        expect(portion.print).toEqual({ status: 'unclaimed' })
      }
      expect(sentBill.items.every(i => i.sentQuantity === i.quantity)).toBe(true)

      expect(preparedBody.safeParse({ operation: 'kitchen.send', body: batch }).success).toBe(true)

      // Negative partition checks via both validateStationPartition and preparedBody.safeParse.
      expectPartitionRejected({ ...batch, portions: [portions[0], { ...portions[0] }] }, routing, bill)
      expectPartitionRejected({ ...batch, portions: portions.slice(0, 2) }, routing, bill)
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map((p, idx) =>
            idx === 0 ? { ...p, items: [...p.items, portions[1].items[0]] } : p,
          ),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map((p, idx) =>
            idx === 0
              ? {
                  ...p,
                  items: p.items.map(item => ({ ...item, restaurantOrderItemId: id() })),
                }
              : p,
          ),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map(p =>
            p.stationId === stations.grill
              ? { ...p, items: p.items.map(item => ({ ...item, quantity: 2 })) }
              : p,
          ),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map(p =>
            p.stationId === stations.grill
              ? { ...p, items: p.items.map(item => ({ ...item, notes: 'Tampered' })) }
              : p,
          ),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map(p =>
            p.stationId === stations.grill
              ? {
                  ...p,
                  items: p.items.map(item => ({
                    ...item,
                    modifiers: item.modifiers.map(mod => ({ ...mod, name: 'Tampered' })),
                  })),
                }
              : p,
          ),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map(p => ({ ...p, routingRevision: routing.revision + 1 })),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          routingRevision: undefined,
          portions: undefined,
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map((p, idx) =>
            idx === 0
              ? {
                  ...p,
                  history: [{ revision: 1, disposition: 'handed', reportedAt: batch.submittedAt }],
                }
              : p,
          ),
        },
        routing,
        bill,
      )
      expectPartitionRejected(
        {
          ...batch,
          portions: portions.map((p, idx) =>
            idx === 0
              ? {
                  ...p,
                  history: [
                    { revision: 1, disposition: 'unspecified', reportedAt: '2020-01-01T00:00:00.000Z' },
                  ],
                }
              : p,
          ),
        },
        routing,
        bill,
      )
    } finally {
      db.close()
    }
  })

  it('preserves legacy v0 behavior for omitted or disabled routing snapshots (AC-087)', async () => {
    const { db, q, scope, routing, bill } = await stationRegister()
    try {
      const disabled = buildDisabledOfflineKitchenRouting(scope.branchId, 0)
      const omitted = submitPortions(bill)
      const off = submitPortions(bill, disabled)

      for (const candidate of [omitted.batch, off.batch]) {
        expect(candidate.routingVersion).toBeUndefined()
        expect(candidate.routingRevision).toBeUndefined()
        expect(candidate.portions).toBeUndefined()
        const frozen = await freezeBatch(candidate, q.signingKey)
        expect(frozen.routingVersion).toBeUndefined()
        expect(frozen.routingRevision).toBeUndefined()
        expect(frozen.portions).toBeUndefined()
        expect(canPresent(candidate, false)).toBe(true)
        expect(canPresent(candidate, true)).toBe(false)
      }

      const v1 = submitPortions(bill, routing).batch
      expect(canPresent(v1, false)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('transitions station receipts independently while preserving sibling references and blocking illegal transitions (AC-081)', async () => {
    const { db, q, routing, stations, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)

      const basePortions = submitted.batch.portions!
      const baseGrill = basePortions.find(p => p.stationId === stations.grill)!
      const baseDrinks = basePortions.find(p => p.stationId === stations.drinks)!
      const baseGeneral = basePortions.find(p => p.stationId === stations.general)!

      expect(deriveBatchAggregateDisposition(basePortions)).toBe('unspecified')

      const afterGrill = disposition(submitted.batch, 'handed', stations.grill)
      expect(afterGrill.portions!.find(p => p.stationId === stations.drinks)).toBe(baseDrinks)
      expect(afterGrill.portions!.find(p => p.stationId === stations.general)).toBe(baseGeneral)
      expect(afterGrill.history).toEqual([submitted.batch.history[0]])

      const afterDrinks = disposition(afterGrill, 'not_handed', stations.drinks)
      expect(afterDrinks.portions!.find(p => p.stationId === stations.grill)).toBe(
        afterGrill.portions!.find(p => p.stationId === stations.grill),
      )
      expect(afterDrinks.portions!.find(p => p.stationId === stations.general)).toBe(baseGeneral)
      expect(afterDrinks.history).toEqual([submitted.batch.history[0]])
      expect(deriveBatchAggregateDisposition(afterDrinks.portions!)).toBe('uncertain')

      const allHanded = disposition(
        disposition(afterGrill, 'handed', stations.drinks),
        'handed',
        stations.general,
      )
      expect(deriveBatchAggregateDisposition(allHanded.portions!)).toBe('handed')

      const allNotHanded = disposition(
        disposition(
          disposition(submitted.batch, 'not_handed', stations.grill),
          'not_handed',
          stations.drinks,
        ),
        'not_handed',
        stations.general,
      )
      expect(deriveBatchAggregateDisposition(allNotHanded.portions!)).toBe('not_handed')

      // Illegal transitions.
      expect(() => disposition(afterGrill, 'not_handed', stations.grill)).toThrow(
        'Invalid receipt transition',
      )
      expect(() => disposition(afterGrill, 'uncertain', stations.grill)).toThrow(
        'Invalid receipt transition',
      )
      expect(() => disposition(afterGrill, 'handed', stations.grill)).toThrow(
        'Invalid receipt transition',
      )
      const uncertainDrinks = disposition(submitted.batch, 'uncertain', stations.drinks)
      expect(() => disposition(uncertainDrinks, 'not_handed', stations.drinks)).toThrow(
        'Invalid receipt transition',
      )
      expect(canTransitionReceipt('unspecified', 'unspecified')).toBe(false)
      expect(canTransitionReceipt('not_handed', 'unspecified')).toBe(false)
      expect(canTransitionReceipt('handed', 'unspecified')).toBe(false)
      expect(canTransitionReceipt('resolved', 'handed')).toBe(false)
      expect(canTransitionReceipt('resolved', 'not_handed')).toBe(false)
      expect(canTransitionReceipt('resolved', 'uncertain')).toBe(false)
      expect(() =>
        transitionStationReceipt(submitted.batch, baseGrill.stationId, 'unspecified' as Handoff),
      ).toThrow('Invalid receipt transition')
      expect(() => disposition(submitted.batch, 'handed')).toThrow('Station required')

      await expect(
        recordStationHandoff(db, q, sent, submitted.batch.batchId, stations.grill, 'handed', 99),
      ).rejects.toThrow('Delivery changed')
    } finally {
      db.close()
    }
  })

  it('tracks independent original print reservations and per-station presentation state (AC-081)', async () => {
    const { db, q, routing, stations, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)

      const reservedBill = await reserveStationOriginal(
        db,
        q,
        sent,
        submitted.batch.batchId,
        stations.grill,
      )
      const reservedBatch = reservedBill.batches![0]
      const grillPortion = reservedBatch.portions!.find(p => p.stationId === stations.grill)!
      const drinksPortion = reservedBatch.portions!.find(p => p.stationId === stations.drinks)!
      const generalPortion = reservedBatch.portions!.find(p => p.stationId === stations.general)!

      expect(grillPortion.print.status).toBe('reserved')
      expect(grillPortion.history.at(-1)).toMatchObject({ revision: 2, disposition: 'uncertain' })
      expect(drinksPortion.print.status).toBe('unclaimed')
      expect(drinksPortion.history).toHaveLength(1)
      expect(generalPortion.print.status).toBe('unclaimed')
      expect(generalPortion.history).toHaveLength(1)

      expect(canPresentStation(reservedBatch, stations.grill, false)).toBe(false)
      expect(canPresentStation(reservedBatch, stations.drinks, false)).toBe(true)
      expect(canPresentStation(reservedBatch, stations.drinks, true)).toBe(false)

      const states = stationPresentationState(
        [
          { operation: 'kitchen.send', body: submitted.batch, state: 'queued' },
          {
            operation: 'kitchen.handoff',
            body: {
              batchId: submitted.batch.batchId,
              stationId: stations.drinks,
              routingVersion: 1,
            },
            state: 'queued',
          },
        ],
        [reservedBill],
      )
      expect(states[submitted.batch.batchId]).toEqual({
        [stations.grill]: 'reserved',
        [stations.drinks]: 'copy',
        [stations.general]: 'original',
      })
    } finally {
      db.close()
    }
  })

  it('computes and verifies station freeze digests and validates routed command schemas (AC-114)', async () => {
    const { db, q, routing, stations, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      const afterGrill = disposition(submitted.batch, 'handed', stations.grill)
      const afterDrinks = disposition(afterGrill, 'not_handed', stations.drinks)
      const frozen = await freezeBatch(afterDrinks, q.signingKey)

      expect(frozen.routingVersion).toBe(1)
      expect(frozen.routingRevision).toBe(routing.revision)
      expect(frozen.portions).toHaveLength(3)
      expect(frozen.portions!.map(p => p.stationId)).toEqual(
        sortedIds([stations.general, stations.grill, stations.drinks]),
      )
      expect(await verifyStationFreezeDigest(afterDrinks, frozen)).toBe(true)

      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          routingVersion: undefined,
        }),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          routingRevision: undefined,
        }),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          routingRevision: frozen.routingRevision! + 1,
        }),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          portions: frozen.portions!.map((p, idx) =>
            idx === 0 ? { ...p, itemIds: [crypto.randomUUID()] } : p,
          ),
        }),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(
          {
            ...afterDrinks,
            portions: afterDrinks.portions!.map(p =>
              p.stationId === stations.general
                ? {
                    ...p,
                    history: [
                      { revision: 1, disposition: 'unspecified', reportedAt: p.history[0].reportedAt },
                      { revision: 2, disposition: 'handed', reportedAt: new Date().toISOString() },
                    ],
                  }
                : p,
            ),
          },
          frozen,
        ),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          portions: frozen.portions!.map((p, idx) =>
            idx === 0 ? { ...p, print: { status: 'claimed' } } : p,
          ),
        }),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          disposition: 'handed',
        }),
      ).toBe(false)

      // Order-independent freeze digests.
      const originalDigests = await computeStationFreezeDigests(afterDrinks)
      const reorderedDigests = await computeStationFreezeDigests({
        ...afterDrinks,
        portions: [...afterDrinks.portions!].reverse(),
      })
      expect(reorderedDigests.evidenceDigest).toBe(originalDigests.evidenceDigest)
      expect(reorderedDigests.historyDigest).toBe(originalDigests.historyDigest)

      // Missing or tampered frozen.history fails verification.
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          history: undefined,
        }),
      ).toBe(false)
      expect(
        await verifyStationFreezeDigest(afterDrinks, {
          ...frozen,
          history: [{ revision: 1, disposition: 'handed', reportedAt: afterDrinks.submittedAt }],
        }),
      ).toBe(false)

      // Batch-level history must stay single-entry revision-1 unspecified.
      expect(
        validateStationPartition({ ...submitted.batch, history: [] }),
      ).toEqual({ ok: false, reason: 'HISTORY_INVALID' })
      expect(
        validateStationPartition({
          ...submitted.batch,
          history: [
            ...submitted.batch.history,
            { revision: 2, disposition: 'handed', reportedAt: new Date().toISOString() },
          ],
        }),
      ).toEqual({ ok: false, reason: 'HISTORY_INVALID' })

      // Validate routed kitchen.send and kitchen.handoff via commandSchema.
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)
      const handed = await recordStationHandoff(
        db,
        q,
        sent,
        submitted.batch.batchId,
        stations.grill,
        'handed',
        1,
      )
      expect(handed.localRevision).toBe(3)
      const actions = (await restore(db, q)).actions
      const sendCmd = actions.find(a => a.operation === 'kitchen.send')!
      const handoffCmd = actions.find(a => a.operation === 'kitchen.handoff')!
      const sanitize = (cmd: typeof sendCmd) => {
        const copy = { ...cmd } as Record<string, unknown>
        delete copy.state
        delete copy.reason
        delete copy.manifest
        delete copy.settledSnapshot
        delete copy.serviceRemoval
        copy.evidence = { manifest: 'm', prices: 'p' }
        return copy
      }
      expect(commandSchema.safeParse(sanitize(sendCmd)).success).toBe(true)
      expect(commandSchema.safeParse(sanitize(handoffCmd)).success).toBe(true)

      const unpaired = sanitize(handoffCmd)
      unpaired.body = {
        ...(handoffCmd.body as Record<string, unknown>),
        routingVersion: undefined,
      }
      expect(commandSchema.safeParse(unpaired).success).toBe(false)
    } finally {
      db.close()
    }
  })

  it('persists routed handoffs across restarts and rolls back atomically on IndexedDB write failures (AC-089)', async () => {
    const { db, q, routing, stations, bill, rules } = await stationRegister()
    let reopened: IDBDatabase | undefined
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)

      // (a) Abort during routed kitchen.send.
      const addSpySend = jest.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(() => {
        throw new Error('quota')
      })
      await expect(accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)).rejects.toThrow()
      addSpySend.mockRestore()
      expect((await restore(db, q)).actions).toHaveLength(1)
      expect((await restore(db, q)).bills[0].batches).toBeUndefined()

      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)

      // (b) Abort during recordStationHandoff.
      const addSpyHandoff = jest.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(() => {
        throw new Error('quota')
      })
      await expect(
        recordStationHandoff(db, q, sent, submitted.batch.batchId, stations.grill, 'handed', 1),
      ).rejects.toThrow()
      addSpyHandoff.mockRestore()
      expect((await restore(db, q)).actions).toHaveLength(2)
      expect(
        (await restore(db, q)).bills[0].batches![0].portions!.find(p => p.stationId === stations.grill)!
          .history,
      ).toHaveLength(1)

      const afterGrill = await recordStationHandoff(
        db,
        q,
        sent,
        submitted.batch.batchId,
        stations.grill,
        'handed',
        1,
      )
      await recordStationHandoff(
        db,
        q,
        afterGrill,
        submitted.batch.batchId,
        stations.drinks,
        'not_handed',
        1,
      )

      db.close()
      reopened = await openStore()
      const restored = await restore(reopened, q)
      expect(restored.actions.map(a => a.operation)).toEqual([
        'order.create',
        'kitchen.send',
        'kitchen.handoff',
        'kitchen.handoff',
      ])
      const batch = restored.bills[0].batches![0]
      expect(batch.portions!.find(p => p.stationId === stations.grill)!.history.at(-1)).toMatchObject({
        revision: 2,
        disposition: 'handed',
      })
      expect(batch.portions!.find(p => p.stationId === stations.drinks)!.history.at(-1)).toMatchObject({
        revision: 2,
        disposition: 'not_handed',
      })
      expect(batch.portions!.find(p => p.stationId === stations.general)!.history.at(-1)).toMatchObject({
        revision: 1,
        disposition: 'unspecified',
      })

      // (c) Abort during prepareCash with routed automatic batch.
      const freshBill: LocalBill = {
        ...bill,
        clientOrderId: crypto.randomUUID(),
        localRevision: 0,
        items: bill.items.map(item => ({ ...item, id: crypto.randomUUID(), sentQuantity: undefined })),
      }
      const freshCreated = await accept(reopened, q, freshBill, 'order.create', {
        orderType: freshBill.orderType,
        items: freshBill.items,
      })
      const quote = quoteCash(freshCreated, rules)
      const countBefore = (await restore(reopened, q)).actions.length
      const addSpyCash = jest.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(() => {
        throw new Error('quota')
      })
      await expect(prepareCash(reopened, q, freshCreated, quote)).rejects.toThrow()
      addSpyCash.mockRestore()
      const afterAbort = await restore(reopened, q)
      expect(afterAbort.actions).toHaveLength(countBefore)
      const persistedFresh = afterAbort.bills.find(b => b.clientOrderId === freshBill.clientOrderId)!
      expect(persistedFresh.protectedAttempt).toBeUndefined()
      expect(persistedFresh.batches).toBeUndefined()
    } finally {
      reopened?.close()
      db.close()
    }
  })

  it('commits cash, terminal and credit payments atomically with routed automatic batches (AC-089)', async () => {
    const { db, q, routing, bill, rules, id } = await stationRegister()
    try {
      const makeFresh = (customerId?: string): LocalBill => ({
        ...bill,
        clientOrderId: id(),
        localRevision: 0,
        ...(customerId ? { customerId } : {}),
        items: bill.items.map(item => ({ ...item, id: id(), sentQuantity: undefined })),
      })

      // Cash.
      const cashOrder = makeFresh()
      const cashCreated = await accept(db, q, cashOrder, 'order.create', {
        orderType: cashOrder.orderType,
        items: cashOrder.items,
      })
      const cashQuote = quoteCash(cashCreated, rules)
      expect(cashQuote.amount).toBe('6.250')
      const cashPrepared = await prepareCash(db, q, cashCreated, cashQuote)
      await confirmCash(db, q, cashPrepared.tail!)

      // Terminal.
      const termOrder = makeFresh()
      const termCreated = await accept(db, q, termOrder, 'order.create', {
        orderType: termOrder.orderType,
        items: termOrder.items,
      })
      const termQuote = quoteBill(termCreated, rules)
      const termPrepared = await prepareTerminal(
        db,
        q,
        termCreated,
        {
          method: 'card',
          terminalId: 'TERM-1',
          businessDate: '2026-12-26',
          currency: 'KWD',
          amount: termQuote.amount,
        },
        termQuote.request,
      )
      await confirmTerminal(db, q, termPrepared.tail!, {
        method: 'card',
        terminalId: 'TERM-1',
        businessDate: '2026-12-26',
        currency: 'KWD',
        amount: termQuote.amount,
        reference: 'REF-1001',
        approvalShown: true,
        approvalCode: '123456',
      })

      // Credit.
      const customerId = id()
      const qCredit: QueueContext = {
        ...q,
        customerIds: [customerId],
        credit: {
          generationId: id(),
          currency: 'KWD',
          deviceCap: '50.000',
          assignments: [{ allocationId: id(), customerId, amount: '20.000' }],
        },
      }
      const creditOrder = makeFresh(customerId)
      const creditCreated = await accept(db, qCredit, creditOrder, 'order.create', {
        orderType: creditOrder.orderType,
        customerId,
        items: creditOrder.items,
      })
      const creditQuote = quoteBill(creditCreated, rules)
      await chargeAccount(db, qCredit, creditCreated, creditQuote)

      expect((await availableCredit(db, qCredit)).customers[customerId]).toBe('13.750')

      const saved = await restore(db, q)
      for (const actionId of [cashPrepared.tail!, termPrepared.tail!]) {
        const action = saved.actions.find(a => a.actionId === actionId)!
        expect(action.frozen?.routingVersion).toBe(1)
        expect(action.frozen?.portions).toHaveLength(3)
        expect(action.frozen?.routingRevision).toBe(routing.revision)
      }
      const creditAction = saved.actions.find(
        a => a.operation === 'sale.create' && a.clientOrderId === creditOrder.clientOrderId,
      )!
      expect(creditAction.frozen?.routingVersion).toBe(1)
      expect(creditAction.frozen?.portions).toHaveLength(3)
      const creditBill = saved.bills.find(b => b.clientOrderId === creditOrder.clientOrderId)!
      expect(creditBill.batches).toHaveLength(1)
    } finally {
      db.close()
    }
  })

  it.each(['cash', 'terminal'] as const)(
    'recovers interrupted prepared_uncertain %s action with routed automatic batch via syncOnce (AC-089)',
    async method => {
      const { db, q, scope, bill, rules, id } = await stationRegister()
      const restoreEnv = installStorageEnv(scope)
      try {
        const created = await accept(db, q, bill, 'order.create', {
          orderType: bill.orderType,
          items: bill.items,
        })
        const prepared =
          method === 'cash'
            ? await prepareCash(db, q, created, quoteCash(created, rules))
            : await prepareTerminal(
                db,
                q,
                created,
                {
                  method: 'card',
                  terminalId: 'TERM-1',
                  businessDate: '2026-12-26',
                  currency: 'KWD',
                  amount: quoteBill(created, rules).amount,
                },
                quoteBill(created, rules).request,
              )
        // Simulate interruption before confirmCash/confirmTerminal attaches the batch to bill.batches.
        interruptCash(q, prepared.tail!)
        expect((await restore(db, q)).bills[0].batches).toBeUndefined()

        const uploaded: Array<{
          actionId: string
          operation: string
          body: { automatic?: LocalBatch }
          frozen?: FrozenBatch
        }> = []
        global.fetch = jest.fn(async (url, init) => {
          if (url === '/api/auth/session') {
            return Response.json({ user: { id: scope.userId, tenantId: scope.tenantId } })
          }
          if (String(url).endsWith('/challenges')) {
            return Response.json({ challenge: 'nonce', challengeId: id() })
          }
          if (String(url).includes('/actions?')) {
            return Response.json({ results: [], nextCursor: null })
          }
          const payload = JSON.parse(String(init?.body)) as { actions: typeof uploaded }
          uploaded.push(...payload.actions)
          return Response.json({
            results: payload.actions.map(a => ({
              actionId: a.actionId,
              outcome: 'confirmed',
              saleId: id(),
              restaurantOrderId: id(),
              updatedAt: new Date().toISOString(),
            })),
          })
        }) as typeof fetch

        await syncOnce(db, q, new AbortController().signal)
        const payment = uploaded.find(a => a.actionId === prepared.tail)!
        expect(payment).toBeDefined()
        expect(payment.frozen?.routingVersion).toBe(1)
        expect(payment.frozen?.portions).toHaveLength(3)
        expect(
          await verifyStationFreezeDigest(payment.body.automatic!, payment.frozen!),
        ).toBe(true)
      } finally {
        restoreEnv()
        db.close()
      }
    },
  )

  it('handles competing-tab handoffs, sibling tampering, stale-freeze races and fails closed on missing/tampered batches (AC-114)', async () => {
    const { db, q, scope, routing, stations, bill, id } = await stationRegister()
    const restoreEnv = installStorageEnv(scope)
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)

      // Simultaneous handoffs from 2 tabs on the same bill/revision -> exactly 1 wins.
      const raced = await Promise.allSettled([
        recordStationHandoff(db, q, sent, submitted.batch.batchId, stations.grill, 'handed', 1),
        recordStationHandoff(db, q, sent, submitted.batch.batchId, stations.drinks, 'not_handed', 1),
      ])
      expect(raced.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      expect(raced.filter(r => r.status === 'rejected')).toHaveLength(1)

      const winnerBill = (await restore(db, q)).bills[0]
      const winnerPortions = winnerBill.batches![0].portions!
      const movedCount = winnerPortions.filter(p => p.history.length === 2).length
      expect(movedCount).toBe(1)

      // Direct accept attempting to mutate sibling portion or rewrite prior history fails.
      const winnerBatch = winnerBill.batches![0]
      const targetId = winnerPortions.find(p => p.history.length === 1)!.stationId
      const validNext = transitionStationReceipt(winnerBatch, targetId, 'handed')
      const targetEntry = validNext.portions!.find(p => p.stationId === targetId)!.history.at(-1)!

      const mutatedSibling: LocalBatch = {
        ...validNext,
        portions: validNext.portions!.map(p =>
          p.stationId !== targetId
            ? { ...p, print: { status: 'claimed' } }
            : p,
        ),
      }
      await expect(
        accept(
          db,
          q,
          { ...winnerBill, batches: [mutatedSibling] },
          'kitchen.handoff',
          { batchId: winnerBatch.batchId, stationId: targetId, routingVersion: 1, ...targetEntry },
        ),
      ).rejects.toThrow('Invalid receipt transition')

      // Stale revision (rev 3 vs stored rev 1) reports 'Delivery changed' before history prefix checks.
      const rewrittenHistory = transitionStationReceipt(
        transitionStationReceipt(winnerBatch, targetId, 'not_handed'),
        targetId,
        'handed',
      )
      const rewrittenEntry = rewrittenHistory.portions!
        .find(p => p.stationId === targetId)!
        .history.at(-1)!
      await expect(
        accept(
          db,
          q,
          { ...winnerBill, batches: [rewrittenHistory] },
          'kitchen.handoff',
          { batchId: winnerBatch.batchId, stationId: targetId, routingVersion: 1, ...rewrittenEntry },
        ),
      ).rejects.toThrow('Delivery changed')

      // Stale-freeze race in syncOnce: bill revision changes mid-/challenges.
      let syncCalls = 0
      global.fetch = jest.fn(async (url, init) => {
        if (url === '/api/auth/session') {
          return Response.json({ user: { id: scope.userId, tenantId: scope.tenantId } })
        }
        if (String(url).endsWith('/challenges')) {
          const store = db.transaction('bills', 'readwrite').objectStore('bills')
          const key = [...partitionKey(scope), bill.clientOrderId]
          const req = store.get(key)
          req.onsuccess = () => store.put({ ...req.result, revision: 99 }, key)
          return Response.json({ challenge: 'nonce', challengeId: id() })
        }
        if (String(url).includes('/actions?')) {
          return Response.json({ results: [], nextCursor: null })
        }
        syncCalls += 1
        const payload = JSON.parse(String(init?.body)) as { actions: Array<{ actionId: string }> }
        return Response.json({
          results: payload.actions.map(a => ({ actionId: a.actionId, outcome: 'confirmed' })),
        })
      }) as typeof fetch

      await expect(syncOnce(db, q, new AbortController().signal)).rejects.toThrow()
      expect(syncCalls).toBe(0)
      expect((await restore(db, q)).actions[0].manifest).toBeUndefined()

      // Competing manifest race in record() when manifest or uploading already exists.
      const firstActionId = (await restore(db, q)).actions[0].actionId
      const box = await seal(scope, 'manifest:' + bill.clientOrderId, q.key, JSON.stringify({}))
      await record(db, q, [{ actionId: firstActionId, outcome: 'uploading' }], new Map([[firstActionId, box]]))
      await expect(
        record(db, q, [{ actionId: firstActionId, outcome: 'uploading' }], new Map([[firstActionId, box]])),
      ).rejects.toThrow()

      // Sync fails closed when persisted routed kitchen.send batch is missing.
      const missingDb = await stationRegister()
      try {
        const mCreated = await accept(missingDb.db, missingDb.q, missingDb.bill, 'order.create', {
          orderType: missingDb.bill.orderType,
          items: missingDb.bill.items,
        })
        const mSub = submitPortions(mCreated, missingDb.routing)
        await accept(missingDb.db, missingDb.q, mSub.bill, 'kitchen.send', mSub.batch)
        // Overwrite bill projection with empty batches to simulate missing persisted batch.
        const stripped = await seal(
          missingDb.scope,
          'bill:' + missingDb.bill.clientOrderId,
          missingDb.q.key,
          JSON.stringify({ ...mSub.bill, localRevision: 2, batches: [] }),
        )
        const tx = missingDb.db.transaction('bills', 'readwrite')
        const bKey = [...partitionKey(missingDb.scope), missingDb.bill.clientOrderId]
        const readBill = tx.objectStore('bills').get(bKey)
        readBill.onsuccess = () => tx.objectStore('bills').put({ ...readBill.result, record: stripped }, bKey)
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
        })
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          value: { getItem: () => JSON.stringify(partitionKey(missingDb.scope)) },
        })
        global.fetch = jest.fn(async url => {
          if (url === '/api/auth/session') {
            return Response.json({ user: { id: missingDb.scope.userId, tenantId: missingDb.scope.tenantId } })
          }
          return Response.json({ results: [], nextCursor: null })
        }) as typeof fetch
        await expect(syncOnce(missingDb.db, missingDb.q, new AbortController().signal)).rejects.toThrow(
          'Incomplete handoff history',
        )

        // Tampered station revision also fails closed.
        const tampered = await seal(
          missingDb.scope,
          'bill:' + missingDb.bill.clientOrderId,
          missingDb.q.key,
          JSON.stringify({
            ...mSub.bill,
            localRevision: 2,
            batches: [{ ...mSub.batch, routingRevision: mSub.batch.routingRevision! + 1 }],
          }),
        )
        const tx2 = missingDb.db.transaction('bills', 'readwrite')
        const readBill2 = tx2.objectStore('bills').get(bKey)
        readBill2.onsuccess = () =>
          tx2.objectStore('bills').put({ ...readBill2.result, record: tampered }, bKey)
        await new Promise<void>((resolve, reject) => {
          tx2.oncomplete = () => resolve()
          tx2.onabort = () => reject(tx2.error)
        })
        await expect(syncOnce(missingDb.db, missingDb.q, new AbortController().signal)).rejects.toThrow(
          'Incomplete handoff history',
        )

        const writeTamperedBill = async (record: Awaited<ReturnType<typeof seal>>) => {
          const txNext = missingDb.db.transaction('bills', 'readwrite')
          const readNext = txNext.objectStore('bills').get(bKey)
          readNext.onsuccess = () =>
            txNext.objectStore('bills').put({ ...readNext.result, record }, bKey)
          await new Promise<void>((resolve, reject) => {
            txNext.oncomplete = () => resolve()
            txNext.onabort = () => reject(txNext.error)
          })
        }

        // Tampered persisted stationName (passes validateStationPartition without live routing) fails closed.
        const tamperedStationName = await seal(
          missingDb.scope,
          'bill:' + missingDb.bill.clientOrderId,
          missingDb.q.key,
          JSON.stringify({
            ...mSub.bill,
            localRevision: 2,
            batches: [
              {
                ...mSub.batch,
                portions: mSub.batch.portions!.map(p =>
                  p.stationId === missingDb.stations.grill
                    ? { ...p, stationName: 'Tampered Grill' }
                    : p,
                ),
              },
            ],
          }),
        )
        await writeTamperedBill(tamperedStationName)
        await expect(syncOnce(missingDb.db, missingDb.q, new AbortController().signal)).rejects.toThrow(
          'Incomplete handoff history',
        )

        // Tampered itemName/quantity consistently across batch.items and portion.items fails closed.
        const tamperedItem = await seal(
          missingDb.scope,
          'bill:' + missingDb.bill.clientOrderId,
          missingDb.q.key,
          JSON.stringify({
            ...mSub.bill,
            localRevision: 2,
            batches: [
              {
                ...mSub.batch,
                items: mSub.batch.items.map(i =>
                  i.restaurantOrderItemId === missingDb.lines.grill
                    ? { ...i, itemName: 'Tampered Grill Item', quantity: 2 }
                    : i,
                ),
                portions: mSub.batch.portions!.map(p =>
                  p.stationId === missingDb.stations.grill
                    ? {
                        ...p,
                        items: p.items.map(i =>
                          i.restaurantOrderItemId === missingDb.lines.grill
                            ? { ...i, itemName: 'Tampered Grill Item', quantity: 2 }
                            : i,
                        ),
                      }
                    : p,
                ),
              },
            ],
          }),
        )
        await writeTamperedBill(tamperedItem)
        await expect(syncOnce(missingDb.db, missingDb.q, new AbortController().signal)).rejects.toThrow(
          'Incomplete handoff history',
        )
      } finally {
        missingDb.db.close()
      }
    } finally {
      restoreEnv()
      db.close()
    }
  })

  it('rejects history prefix rewrite at matching revision, target label mutation, and print.status downgrade', async () => {
    const { db, q, routing, stations, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)
      const batchId = submitted.batch.batchId

      // Prefix rewrite at matching revision = storedLast.revision + 1 (rev 3 vs stored rev 2).
      const afterNotHanded = await recordStationHandoff(
        db,
        q,
        sent,
        batchId,
        stations.grill,
        'not_handed',
        1,
      )
      const notHandedBatch = afterNotHanded.batches![0]
      const handedNext = transitionStationReceipt(notHandedBatch, stations.grill, 'handed')
      const handedEntry = handedNext.portions!
        .find(p => p.stationId === stations.grill)!
        .history.at(-1)!
      const rewrittenPrefixBatch: LocalBatch = {
        ...handedNext,
        portions: handedNext.portions!.map(p =>
          p.stationId === stations.grill
            ? {
                ...p,
                history: p.history.map((entry, idx) =>
                  idx === 1
                    ? { ...entry, reportedAt: new Date(Date.parse(entry.reportedAt) + 1000).toISOString() }
                    : entry,
                ),
              }
            : p,
        ),
      }
      await expect(
        accept(
          db,
          q,
          { ...afterNotHanded, batches: [rewrittenPrefixBatch] },
          'kitchen.handoff',
          { batchId, stationId: stations.grill, routingVersion: 1, ...handedEntry },
        ),
      ).rejects.toThrow('Invalid receipt transition')

      // Mutating target stationName on kitchen.handoff is rejected.
      const generalNext = transitionStationReceipt(notHandedBatch, stations.general, 'handed')
      const generalEntry = generalNext.portions!
        .find(p => p.stationId === stations.general)!
        .history.at(-1)!
      const renamedTargetBatch: LocalBatch = {
        ...generalNext,
        portions: generalNext.portions!.map(p =>
          p.stationId === stations.general ? { ...p, stationName: 'Tampered General' } : p,
        ),
      }
      await expect(
        accept(
          db,
          q,
          { ...afterNotHanded, batches: [renamedTargetBatch] },
          'kitchen.handoff',
          { batchId, stationId: stations.general, routingVersion: 1, ...generalEntry },
        ),
      ).rejects.toThrow('Invalid receipt transition')

      // Downgrading print.status from reserved back to unclaimed on kitchen.handoff is rejected.
      const reserved = await reserveStationOriginal(db, q, afterNotHanded, batchId, stations.drinks)
      const drinksNext = transitionStationReceipt(reserved.batches![0], stations.drinks, 'handed')
      const drinksEntry = drinksNext.portions!
        .find(p => p.stationId === stations.drinks)!
        .history.at(-1)!
      const downgradedPrintBatch: LocalBatch = {
        ...drinksNext,
        portions: drinksNext.portions!.map(p =>
          p.stationId === stations.drinks ? { ...p, print: { status: 'unclaimed' } } : p,
        ),
      }
      await expect(
        accept(
          db,
          q,
          { ...reserved, batches: [downgradedPrintBatch] },
          'kitchen.handoff',
          { batchId, stationId: stations.drinks, routingVersion: 1, ...drinksEntry },
        ),
      ).rejects.toThrow('Invalid receipt transition')
    } finally {
      db.close()
    }
  })

  it('allows station handoff continuity after routing snapshot re-prepare removes the station', async () => {
    const { db, q, routing, stations, items, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)

      const reconfigured: OfflineKitchenRoutingSnapshot = {
        ...routing,
        revision: 4,
        stations: routing.stations.filter(s => s.id !== stations.grill),
        routes: routing.routes.map(r =>
          r.itemId === items.grill
            ? { ...r, stationId: stations.drinks, source: 'category' as const, fallback: false }
            : r,
        ),
      }
      const qNext: QueueContext = { ...q, kitchenRouting: reconfigured }
      const handed = await recordStationHandoff(
        db,
        qNext,
        sent,
        submitted.batch.batchId,
        stations.grill,
        'handed',
        1,
      )
      expect(
        handed.batches![0].portions!.find(p => p.stationId === stations.grill)!.history.at(-1),
      ).toMatchObject({ revision: 2, disposition: 'handed' })
    } finally {
      db.close()
    }
  })

  it('fails closed on kitchen.send when kitchenRouting snapshot is disabled', async () => {
    const { db, q, scope, routing, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', {
        orderType: bill.orderType,
        items: bill.items,
      })
      const submitted = submitPortions(created, routing)
      await expect(
        accept(
          db,
          { ...q, kitchenRouting: buildDisabledOfflineKitchenRouting(scope.branchId, 3) },
          submitted.bill,
          'kitchen.send',
          submitted.batch,
        ),
      ).rejects.toThrow('Invalid station partition')
    } finally {
      db.close()
    }
  })

  it('enforces strict invariants in parseOfflineKitchenRouting', async () => {
    const { db, routing, stations } = await stationRegister()
    try {
      expect(
        parseOfflineKitchenRouting({
          ...routing,
          routes: routing.routes.map(r =>
            r.source === 'general' ? { ...r, fallback: false } : r,
          ),
        }),
      ).toBeNull()
      expect(
        parseOfflineKitchenRouting({
          ...routing,
          routes: routing.routes.map(r =>
            r.source === 'general' ? { ...r, stationId: stations.grill, fallback: true } : r,
          ),
        }),
      ).toBeNull()
      expect(
        parseOfflineKitchenRouting({
          ...routing,
          routes: routing.routes.map(r =>
            r.stationId === stations.grill
              ? { ...r, stationId: stations.grill.toUpperCase() }
              : r,
          ),
        }),
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  it('keeps distinct stations separate in deliveryQueue and never reopens delivered stations', () => {
    const batchId = 'batch-1'
    const rows = [
      {
        id: batchId,
        kitchenOrderId: batchId,
        portionId: 'p-grill',
        stationId: 's-grill',
        offlineDeliveryRequired: true,
        offlineHandoffRevision: 2,
      },
      {
        id: batchId,
        kitchenOrderId: batchId,
        portionId: 'p-drinks',
        stationId: 's-drinks',
        offlineDeliveryRequired: false,
        offlineHandoffRevision: 2,
      },
      {
        id: batchId,
        kitchenOrderId: batchId,
        portionId: 'p-general',
        stationId: 's-general',
        offlineDeliveryRequired: true,
        offlineHandoffRevision: 1,
      },
    ]

    expect(rows.map(deliveryQueueKey)).toEqual(['portion:p-grill', 'portion:p-drinks', 'portion:p-general'])
    expect(
      deliveryQueueKey({ id: 'x', kitchenOrderId: batchId, stationId: 's-grill' }),
    ).toBe('batch:batch-1:station:s-grill')
    expect(deliveryQueueKey({ id: 'legacy-1' })).toBe('legacy-1')

    const merged = deliveryQueue([
      ...rows,
      // Stale lower revision attempting to reopen Drinks.
      { ...rows[1], offlineDeliveryRequired: true, offlineHandoffRevision: 1 },
      // Equal revision attempting to reopen Drinks.
      { ...rows[1], offlineDeliveryRequired: true, offlineHandoffRevision: 2 },
    ])
    expect(merged.outstanding).toHaveLength(2)
    expect(merged.history).toHaveLength(1)
    expect(merged.history[0].portionId).toBe('p-drinks')

    // Legacy rows without portionId/stationId still deduplicate by id.
    const legacy = deliveryQueue([
      { id: 'leg-1', offlineDeliveryRequired: true, offlineHandoffRevision: 1 },
      { id: 'leg-1', offlineDeliveryRequired: false, offlineHandoffRevision: 2 },
      { id: 'leg-1', offlineDeliveryRequired: true, offlineHandoffRevision: 2 },
    ])
    expect(legacy.outstanding).toEqual([])
    expect(legacy.history).toHaveLength(1)
  })
})
