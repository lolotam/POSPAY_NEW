/** @jest-environment node */
import 'fake-indexeddb/auto'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { quoteBill, quoteCash, type CashRules } from '../offline/cash'
import { partitionKey } from '../offline/crypto'
import {
  accept,
  activePreparation,
  automaticBatch,
  availableCredit,
  chargeAccount,
  confirmCash,
  confirmTerminal,
  interruptCash,
  prepareCash,
  prepareTerminal,
  receipts,
  restore,
  submitPortions,
  type FrozenBatch,
  type LocalBatch,
  type LocalBill,
  type QueueContext,
} from '../offline/queue'
import {
  buildDisabledOfflineKitchenRouting,
  OFFLINE_KITCHEN_ROUTING_VERSION,
  verifyStationFreezeDigest,
  type OfflineKitchenRoutingSnapshot,
} from '../offline/station-receipts'
import { openStore, requestValue } from '../offline/store'
import { syncOnce } from '../offline/sync'

async function settlementRegister() {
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
  const customerId = id()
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
    customerIds: [customerId],
    credit: {
      generationId: id(),
      currency: 'KWD',
      deviceCap: '50.000',
      assignments: [{ allocationId: id(), customerId, amount: '20.000' }],
    },
    kitchenRouting: routing,
  }
  const makeFreshBill = (assignedCustomerId?: string): LocalBill => ({
    ...bill,
    clientOrderId: id(),
    localRevision: 0,
    ...(assignedCustomerId ? { customerId: assignedCustomerId } : {}),
    items: bill.items.map(item => ({ ...item, id: id(), sentQuantity: undefined })),
  })
  return { id, scope, db, q, routing, stations, items, lines, bill, rules, customerId, makeFreshBill }
}

function sortedIds(values: readonly string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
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

async function snapshotStores(db: IDBDatabase, scope: QueueContext['scope'], installationId: string) {
  const tx = db.transaction(['actions', 'bills', 'installation', 'allowances', 'receipts'])
  const [actions, bills, installation, allowances, receiptRows] = await Promise.all([
    requestValue<unknown[]>(tx.objectStore('actions').getAll()),
    requestValue<unknown[]>(tx.objectStore('bills').getAll()),
    requestValue<{ revision: number; counters: { device: number; receipt: number }; debitedGeneration?: string }>(
      tx.objectStore('installation').get([scope.tenantId, installationId]),
    ),
    requestValue<unknown[]>(tx.objectStore('allowances').getAll()),
    requestValue<unknown[]>(tx.objectStore('receipts').getAll()),
  ])
  return {
    actionsCount: actions.length,
    billsCount: bills.length,
    installationRevision: installation.revision,
    deviceCounter: installation.counters.device,
    receiptCounter: installation.counters.receipt,
    debitedGeneration: installation.debitedGeneration,
    allowancesCount: allowances.length,
    receiptsCount: receiptRows.length,
  }
}

function routingFlipContext(
  q: QueueContext,
  initial: OfflineKitchenRoutingSnapshot,
  after: OfflineKitchenRoutingSnapshot | undefined,
): QueueContext {
  let reads = 0
  const clone: QueueContext = { ...q }
  Object.defineProperty(clone, 'kitchenRouting', {
    configurable: true,
    enumerable: true,
    get() {
      reads += 1
      return reads === 1 ? initial : after
    },
  })
  return clone
}

describe('offline station settlement (T089 client/unit)', () => {
  it('preserves routed v1 batches and exact KWD 6.250 quotes across cash, credit and terminal flows', async () => {
    const { db, q, routing, stations, bill, rules, customerId, makeFreshBill } =
      await settlementRegister()
    try {
      const expectedStations = sortedIds([stations.general, stations.grill, stations.drinks])
      const directAuto = automaticBatch(bill, routing)!
      expect(directAuto.routingVersion).toBe(1)
      expect(directAuto.routingRevision).toBe(routing.revision)
      expect(directAuto.portions?.map(p => p.stationId)).toEqual(expectedStations)

      // Cash prepare + confirm.
      const cashCreated = await accept(db, q, makeFreshBill(), 'order.create', {
        orderType: 'takeaway',
        items: bill.items,
      })
      const cashQuote = quoteCash(cashCreated, rules)
      expect(cashQuote).toMatchObject({
        currency: 'KWD',
        amount: '6.250',
        cashTendered: '10.000',
        cashRetained: '6.250',
        change: '3.750',
      })
      const cashPrepared = await prepareCash(db, q, cashCreated, cashQuote)
      const cashConfirmedBill = await confirmCash(db, q, cashPrepared.tail!)
      expect(cashConfirmedBill.batches).toHaveLength(1)
      expect(cashConfirmedBill.batches![0].routingVersion).toBe(1)
      expect(cashConfirmedBill.batches![0].portions?.map(p => p.stationId)).toEqual(expectedStations)

      const storedReceipts = await receipts(db, q)
      expect(storedReceipts).toHaveLength(1)
      expect(storedReceipts[0]).toMatchObject({ amount: '6.250', currency: 'KWD' })

      // Credit chargeAccount.
      const creditBillInput = makeFreshBill(customerId)
      const creditCreated = await accept(db, q, creditBillInput, 'order.create', {
        orderType: 'takeaway',
        customerId,
        items: creditBillInput.items,
      })
      const creditQuote = quoteBill(creditCreated, rules)
      expect(creditQuote).toMatchObject({ currency: 'KWD', amount: '6.250' })
      const creditCharged = await chargeAccount(db, q, creditCreated, creditQuote)
      expect(creditCharged.batches).toHaveLength(1)
      expect(creditCharged.batches![0].routingVersion).toBe(1)
      expect((await availableCredit(db, q)).customers[customerId]).toBe('13.750')

      // Terminal prepare + confirm.
      const termBillInput = makeFreshBill()
      const termCreated = await accept(db, q, termBillInput, 'order.create', {
        orderType: 'takeaway',
        items: termBillInput.items,
      })
      const termQuote = quoteBill(termCreated, rules)
      expect(termQuote).toMatchObject({ currency: 'KWD', amount: '6.250' })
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
      const confirmedTerminal = await confirmTerminal(db, q, termPrepared.tail!, {
        method: 'card',
        terminalId: 'TERM-1',
        businessDate: '2026-12-26',
        currency: 'KWD',
        amount: termQuote.amount,
        reference: 'REF-6250',
        approvalShown: true,
        approvalCode: '654321',
      })
      const termBody = confirmedTerminal.body as { amount: string; automatic?: LocalBatch }
      expect(termBody.amount).toBe('6.250')
      expect(termBody.automatic?.routingVersion).toBe(1)
      expect(confirmedTerminal.frozen?.routingVersion).toBe(1)
      expect(
        await verifyStationFreezeDigest(termBody.automatic!, confirmedTerminal.frozen!),
      ).toBe(true)

      const saved = await restore(db, q)
      for (const action of saved.actions.filter(a => a.operation === 'sale.create' || a.operation === 'payment.verify')) {
        const body = action.body as { amount: string; automatic?: LocalBatch }
        expect(body.amount).toBe('6.250')
        expect(body.automatic?.routingVersion).toBe(1)
        expect(body.automatic?.routingRevision).toBe(routing.revision)
        expect(action.frozen?.portions?.map(p => p.stationId)).toEqual(expectedStations)
        expect(await verifyStationFreezeDigest(body.automatic!, action.frozen!)).toBe(true)
      }
    } finally {
      db.close()
    }
  })

  it('rolls back actions, bills, installation, allowances and receipts atomically on quota failure (AC-089)', async () => {
    const { db, scope, q, rules, customerId, makeFreshBill } = await settlementRegister()
    const originalPut = IDBObjectStore.prototype.put
    try {
      const cashInput = makeFreshBill()
      const cashCreated = await accept(db, q, cashInput, 'order.create', {
        orderType: 'takeaway',
        items: cashInput.items,
      })
      const termInput = makeFreshBill()
      const termCreated = await accept(db, q, termInput, 'order.create', {
        orderType: 'takeaway',
        items: termInput.items,
      })
      const creditInput = makeFreshBill(customerId)
      const creditCreated = await accept(db, q, creditInput, 'order.create', {
        orderType: 'takeaway',
        customerId,
        items: creditInput.items,
      })

      const failInstallationPut = () =>
        jest.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
          this: IDBObjectStore,
          value: unknown,
          key?: IDBValidKey,
        ) {
          if (this.name === 'installation') {
            throw new DOMException('Quota exceeded', 'QuotaExceededError')
          }
          return originalPut.call(this, value, key)
        })

      // 1) prepareCash quota abort on the final write (installation) rolls back all stores.
      const beforeCash = await snapshotStores(db, scope, q.installationId)
      const cashSpy = failInstallationPut()
      await expect(prepareCash(db, q, cashCreated, quoteCash(cashCreated, rules))).rejects.toThrow()
      cashSpy.mockRestore()
      expect(await snapshotStores(db, scope, q.installationId)).toEqual(beforeCash)

      // 2) prepareTerminal quota abort rolls back all stores.
      const beforeTerm = await snapshotStores(db, scope, q.installationId)
      const termQuote = quoteBill(termCreated, rules)
      const termSpy = failInstallationPut()
      await expect(
        prepareTerminal(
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
        ),
      ).rejects.toThrow()
      termSpy.mockRestore()
      expect(await snapshotStores(db, scope, q.installationId)).toEqual(beforeTerm)

      // 3) chargeAccount quota abort after allowances.put, receipts.add, actions.add, bills.put
      //    rolls back all five stores atomically.
      const beforeCredit = await snapshotStores(db, scope, q.installationId)
      const creditSpy = failInstallationPut()
      await expect(
        chargeAccount(db, q, creditCreated, quoteBill(creditCreated, rules)),
      ).rejects.toThrow()
      creditSpy.mockRestore()
      expect(await snapshotStores(db, scope, q.installationId)).toEqual(beforeCredit)
      expect((await availableCredit(db, q)).customers[customerId]).toBe('20.000')

      const restored = await restore(db, q)
      for (const clientOrderId of [
        cashInput.clientOrderId,
        termInput.clientOrderId,
        creditInput.clientOrderId,
      ]) {
        const bill = restored.bills.find(b => b.clientOrderId === clientOrderId)!
        expect(bill.protectedAttempt).toBeUndefined()
        expect(bill.paymentId).toBeUndefined()
        expect(bill.batches).toBeUndefined()
      }
    } finally {
      db.close()
    }
  })

  it('fails closed in accept() when routing is disabled/missing for automatic batches and when routed kitchen.handoff omits reportedAt', async () => {
    const { db, scope, q, routing, stations, bill, rules, customerId, makeFreshBill } =
      await settlementRegister()
    try {
      const disabled = buildDisabledOfflineKitchenRouting(scope.branchId, routing.revision)
      const cashInput = makeFreshBill()
      const cashCreated = await accept(db, q, cashInput, 'order.create', {
        orderType: 'takeaway',
        items: cashInput.items,
      })
      const cashQuote = quoteCash(cashCreated, rules)

      for (const fallback of [disabled, undefined] as const) {
        const flipped = routingFlipContext(q, routing, fallback)
        await expect(prepareCash(db, flipped, cashCreated, cashQuote)).rejects.toThrow(
          'Invalid station partition',
        )
      }

      const termInput = makeFreshBill()
      const termCreated = await accept(db, q, termInput, 'order.create', {
        orderType: 'takeaway',
        items: termInput.items,
      })
      const termQuote = quoteBill(termCreated, rules)
      for (const fallback of [disabled, undefined] as const) {
        const flipped = routingFlipContext(q, routing, fallback)
        await expect(
          prepareTerminal(
            db,
            flipped,
            termCreated,
            {
              method: 'card',
              terminalId: 'TERM-1',
              businessDate: '2026-12-26',
              currency: 'KWD',
              amount: termQuote.amount,
            },
            termQuote.request,
          ),
        ).rejects.toThrow('Invalid station partition')
      }

      const creditInput = makeFreshBill(customerId)
      const creditCreated = await accept(db, q, creditInput, 'order.create', {
        orderType: 'takeaway',
        customerId,
        items: creditInput.items,
      })
      await expect(
        chargeAccount(db, routingFlipContext(q, routing, undefined), creditCreated, quoteBill(creditCreated, rules)),
      ).rejects.toThrow('Invalid station partition')

      const beforeHandoffCount = (await restore(db, q)).actions.length

      // Routed kitchen.handoff missing reportedAt must be rejected (queue.ts Slice 4A LOW guard).
      const sendInput = makeFreshBill()
      const sendCreated = await accept(db, q, sendInput, 'order.create', {
        orderType: 'takeaway',
        items: sendInput.items,
      })
      const submitted = submitPortions(sendCreated, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)
      const actionsAfterSend = (await restore(db, q)).actions.length
      expect(actionsAfterSend).toBe(beforeHandoffCount + 2)

      await expect(
        accept(db, q, sent, 'kitchen.handoff', {
          batchId: submitted.batch.batchId,
          stationId: stations.grill,
          routingVersion: 1,
          revision: 2,
          disposition: 'handed',
        }),
      ).rejects.toThrow('Invalid receipt transition')

      await expect(
        accept(db, q, sent, 'kitchen.handoff', {
          batchId: submitted.batch.batchId,
          stationId: stations.grill,
          routingVersion: 1,
          revision: 2,
          disposition: 'handed',
          reportedAt: 12345,
        }),
      ).rejects.toThrow('Invalid receipt transition')

      expect((await restore(db, q)).actions).toHaveLength(actionsAfterSend)
      expect(bill.items).toHaveLength(3)
    } finally {
      db.close()
    }
  })

  it.each(['cash', 'terminal'] as const)(
    'preserves routed automatic batch and freeze digest across reopen and syncOnce for interrupted prepared_uncertain %s',
    async method => {
      const { db, q, scope, routing, bill, rules, id } = await settlementRegister()
      const restoreEnv = installStorageEnv(scope)
      let reopened: IDBDatabase | undefined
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

        const paymentActionId = prepared.tail!
        expect(activePreparation(q, paymentActionId)).toBe(true)
        interruptCash(q, paymentActionId)
        expect(activePreparation(q, paymentActionId)).toBe(false)

        // Simulate restart/tab close and reopen IndexedDB.
        db.close()
        reopened = await openStore()

        const restoredBeforeSync = await restore(reopened, q)
        const pendingAction = restoredBeforeSync.actions.find(a => a.actionId === paymentActionId)!
        expect(pendingAction.state).toBe('prepared_uncertain')
        expect((pendingAction.body as { automatic?: LocalBatch }).automatic?.routingVersion).toBe(1)
        expect(restoredBeforeSync.bills[0].batches).toBeUndefined()

        const uploaded: Array<{
          actionId: string
          operation: string
          body: { amount?: string; automatic?: LocalBatch }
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
            results: payload.actions.map(action => ({
              actionId: action.actionId,
              outcome: 'confirmed',
              saleId: id(),
              restaurantOrderId: id(),
              updatedAt: new Date().toISOString(),
            })),
          })
        }) as typeof fetch

        await syncOnce(reopened, q, new AbortController().signal)

        const payment = uploaded.find(action => action.actionId === paymentActionId)!
        expect(payment).toBeDefined()
        expect(payment.body.amount).toBe('6.250')
        expect(payment.body.automatic?.routingVersion).toBe(1)
        expect(payment.body.automatic?.routingRevision).toBe(routing.revision)
        expect(payment.frozen?.routingVersion).toBe(1)
        expect(payment.frozen?.routingRevision).toBe(routing.revision)
        expect(payment.frozen?.portions).toHaveLength(3)
        expect(await verifyStationFreezeDigest(payment.body.automatic!, payment.frozen!)).toBe(true)

        const restoredAfterSync = await restore(reopened, q)
        expect(restoredAfterSync.actions.some(a => a.operation === 'order.complete')).toBe(true)
      } finally {
        restoreEnv()
        reopened?.close()
        db.close()
      }
    },
  )
})
