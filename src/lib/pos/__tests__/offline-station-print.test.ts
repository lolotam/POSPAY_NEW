/** @jest-environment node */
import 'fake-indexeddb/auto'
// T107 + T112 — Station 5.5 (022-kitchen-stations), phase 11 / US9, slice 5A.
// The offline kitchen ticket of one station, the original print it reserves in
// IndexedDB, and the print history of the device that prints it. A station
// prints an original once: every later presentation of that station is a copy,
// and the other stations of the same batch keep their own original.
import { localRegister } from '@/lib/db/test-support/offline-local'
import {
  DeviceStorageError,
  deviceKey,
  enableStationDevice,
  readDevice,
  readStationDevice,
  resetStationDevice,
  runPortion,
  stationDeviceKey,
  type StationDevicePrintState,
  type StationPrintRequest,
} from '@/lib/print/device-print-state'
import { stationTicketBatch, stationTicketHtml, type DisplayBatch } from '@/lib/pos/offline/documents'
import {
  accept,
  freezeBatch,
  reserveStationOriginal,
  restore,
  submitPortions,
  type FrozenBatch,
  type LocalBatch,
  type LocalBill,
  type QueueContext,
} from '@/lib/pos/offline/queue'
import {
  OFFLINE_KITCHEN_ROUTING_VERSION,
  canPresentStation,
  verifyStationFreezeDigest,
  type History,
  type LocalStationPortion,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { openStore } from '@/lib/pos/offline/store'

const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/
const byText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)
const sortedIds = (values: readonly string[]) => [...values].sort(byText)

/** The print status of every station, by station: each one is on its own. */
function printsOf(batch: { portions?: readonly { stationId: string; print: { status: string } }[] }): Record<string, string> {
  return Object.fromEntries((batch.portions ?? []).map(portion => [portion.stationId, portion.print.status]))
}

describe('offline kitchen ticket of one station (T107)', () => {
  const id = {
    clientOrder: 'a1b2c3d4-0000-4000-8000-000000000001',
    batch: 'e5f6a7b8-0000-4000-8000-000000000002',
    grillStation: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a11',
    drinksStation: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a12',
    grillLine: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a21',
    drinksLine: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a22',
    garlic: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a31',
    extra: 'c3d4e5f6-9d31-4a67-9c1a-1f2e3d4c5a32',
  }
  const submittedAt = '2026-12-26T09:15:00.000Z'
  const reference = 'Order a1b2c3d4 · Batch e5f6a7b8'
  const referenceAr = 'الطلب a1b2c3d4 · الدفعة e5f6a7b8'
  const head = ['Table 12', 'Nour', submittedAt]
  const GRILL = ['2 × Mixed Grill', 'Garlic Sauce', 'Well done']
  const DRINKS = ['1 × Mint Lemonade', 'No ice &lt;extra lemon&gt;']
  /** The price of a line and of the bill travel with it on the device and never reach the paper. */
  const MONEY = { unitPrice: '3.500', modifierPrice: '0.500', subtotal: '8.250', total: '8.250', currency: 'KWD' }
  const PRICES = Object.values(MONEY)

  type OfflineTicket = DisplayBatch & { portions: LocalStationPortion[] }
  type StationOf = Omit<LocalStationPortion, 'stationId' | 'stationName' | 'stationNameAr' | 'items'>
  /** The same line with the money the device keeps for it: the ticket prints neither. */
  const priced = (row: DisplayBatch['items'][number]): DisplayBatch['items'][number] =>
    ({ ...row, ...MONEY, modifiers: row.modifiers.map(modifier => ({ ...modifier, ...MONEY })) })

  function offlineTicket(): OfflineTicket {
    const grillLine = {
      restaurantOrderItemId: id.grillLine, itemName: 'Mixed Grill', quantity: 2, notes: 'Well done',
      modifiers: [{ id: id.garlic, name: 'Garlic Sauce' }],
    }
    const drinksLine = {
      restaurantOrderItemId: id.drinksLine, itemName: 'Mint Lemonade', quantity: 1, notes: 'No ice <extra lemon>',
      modifiers: [{ id: id.extra }],
    }
    const history: History[] = [{ revision: 1, disposition: 'unspecified', reportedAt: submittedAt }]
    const station: StationOf = { isGeneral: false, routingSourceVersion: 1, routingRevision: 4, history, print: { status: 'unclaimed' } }
    return {
      batchId: id.batch, clientOrderId: id.clientOrder, orderType: 'takeaway', submittedAt, tableName: 'Table 12', serverName: 'Nour',
      history, routingVersion: 1, routingRevision: 4,
      items: [priced(grillLine), priced(drinksLine)],
      portions: [
        { ...station, stationId: id.grillStation, stationName: 'Grill <&>', stationNameAr: 'الشواية', items: [grillLine] },
        { ...station, stationId: id.drinksStation, stationName: 'Drinks', stationNameAr: 'المشروبات', items: [drinksLine] },
      ],
      ...MONEY,
    }
  }

  /** The frame of an offline document around its rows; the first row is the reference line. */
  const page = (dir: 'ltr' | 'rtl', title: string, rows: readonly string[]) =>
    '<!doctype html><html dir="' + dir + '"><head><meta charset="utf-8"><title>' + title + '</title>' +
    '<link rel="stylesheet" href="/pos-shell.css"></head><body style="font-family:Pos,sans-serif;overflow-wrap:anywhere">' +
    '<h1>' + title + '</h1><small><bdi>' + rows[0] + '</bdi></small>' +
    rows.slice(1).map(row => '<p><bdi>' + row + '</bdi></p>').join('') + '</body></html>'

  function expectOnly(html: string, present: readonly string[], absent: readonly string[]): void {
    for (const token of present) expect(html).toContain(token)
    for (const token of [...absent, ...PRICES, ...Object.values(id)]) expect(html).not.toContain(token)
    expect(html).not.toMatch(UUID)
  }

  it('prints the ticket of one station only, left to right in English and right to left in Arabic', () => {
    const ticket = offlineTicket()
    const title = 'Kitchen ticket · Grill &lt;&amp;&gt;'
    // The English original of Grill, byte for byte: the station name is escaped in the title.
    expect(stationTicketHtml(ticket, id.grillStation, 'en', false)).toBe(
      '<!doctype html><html dir="ltr"><head><meta charset="utf-8"><title>' + title + '</title>' +
      '<link rel="stylesheet" href="/pos-shell.css"></head><body style="font-family:Pos,sans-serif;overflow-wrap:anywhere">' +
      '<h1>' + title + '</h1><small><bdi>' + reference + '</bdi></small>' +
      '<p><bdi>Takeaway</bdi></p><p><bdi>Table 12</bdi></p><p><bdi>Nour</bdi></p><p><bdi>2026-12-26T09:15:00.000Z</bdi></p>' +
      '<p><bdi>2 × Mixed Grill</bdi></p><p><bdi>Garlic Sauce</bdi></p><p><bdi>Well done</bdi></p></body></html>',
    )
    expectOnly(stationTicketHtml(ticket, id.grillStation, 'en', false), GRILL, DRINKS)
    // The Arabic original of Grill: the recorded Arabic station name and captions, right to left.
    const grillAr = stationTicketHtml(ticket, id.grillStation, 'ar', false)
    expect(grillAr).toBe(page('rtl', 'تذكرة المطبخ · الشواية', [referenceAr, 'سفري', ...head, ...GRILL]))
    expect(grillAr).toContain('<h1>تذكرة المطبخ · الشواية</h1>')
    // The English station name would reach the Arabic paper only as that escaped title. ("Mixed Grill"
    // below the heading is the name of an item, so the bare word cannot be asked to be absent.)
    expect(grillAr).not.toContain('Grill &lt;&amp;&gt;')
    expectOnly(grillAr, GRILL, [...DRINKS, 'Kitchen ticket'])
    // Drinks: an original in English and a copy in Arabic; a modifier without a name keeps its reference.
    expect(stationTicketHtml(ticket, id.drinksStation, 'en', false)).toBe(page('ltr', 'Kitchen ticket · Drinks', [reference, 'Takeaway', ...head, ...DRINKS.slice(0, 1), 'Modifier c3d4e5f6', ...DRINKS.slice(1)]))
    const copy = stationTicketHtml(ticket, id.drinksStation, 'en', true)
    expect(copy).toBe(page('ltr', 'COPY · Kitchen ticket · Drinks', [reference, 'Takeaway', ...head, ...DRINKS.slice(0, 1), 'Modifier c3d4e5f6', ...DRINKS.slice(1)]))
    expect(copy).toContain('<h1>COPY · Kitchen ticket · Drinks</h1>')
    expect(stationTicketHtml(ticket, id.drinksStation, 'ar', true)).toBe(page('rtl', 'نسخة · تذكرة المطبخ · المشروبات', [referenceAr, 'سفري', ...head, ...DRINKS.slice(0, 1), 'إضافة c3d4e5f6', ...DRINKS.slice(1)]))
    expectOnly(copy, DRINKS, [...GRILL, 'الشواية'])
    // A station is found whatever the letter case of its identifier.
    expect(stationTicketHtml(ticket, id.grillStation.toUpperCase(), 'en', false)).toBe(stationTicketHtml(ticket, id.grillStation, 'en', false))
    // A station without an Arabic name keeps its English name on the Arabic ticket.
    const englishOnly = offlineTicket()
    englishOnly.portions[1].stationNameAr = '   '
    expect(stationTicketHtml(englishOnly, id.drinksStation, 'ar', false)).toContain('<h1>تذكرة المطبخ · Drinks</h1>')
  })

  it('scopes the batch to the items of the station and refuses what it cannot prove', () => {
    const ticket = offlineTicket()
    const scoped = stationTicketBatch(ticket, id.drinksStation, 'ar')
    expect(scoped.stationId).toBe(id.drinksStation)
    expect(scoped.stationLabel).toBe('المشروبات')
    expect(scoped.portion).toBe(ticket.portions[1])
    expect(scoped.batch.items.map(item => item.itemName)).toEqual(['Mint Lemonade'])
    expect(scoped.batch).toMatchObject({ batchId: id.batch, clientOrderId: id.clientOrder, tableName: 'Table 12', serverName: 'Nour' })
    // The portions are still those of the whole batch: only the lines are cut down.
    expect(scoped.batch.portions).toBe(ticket.portions)
    expect(stationTicketBatch(ticket, id.grillStation, 'ar').stationLabel).toBe('الشواية')
    expect(stationTicketBatch(ticket, id.grillStation, 'en').stationLabel).toBe('Grill <&>')

    // A batch that was not routed has no station portion to find.
    expect(() => stationTicketBatch({ ...ticket, routingVersion: undefined }, id.grillStation, 'en')).toThrow('Unknown station portion')
    expect(() => stationTicketBatch({ ...ticket, portions: undefined }, id.grillStation, 'en')).toThrow('Unknown station portion')
    expect(() => stationTicketBatch({ ...ticket, portions: [] }, id.grillStation, 'en')).toThrow('Unknown station portion')
    expect(() => stationTicketBatch(ticket, crypto.randomUUID(), 'en')).toThrow('Unknown station portion')
    // A portion whose lines are not on the batch prints nothing.
    const hollow = {
      ...ticket,
      portions: [{ ...ticket.portions[1], items: [{ ...ticket.portions[1].items[0], restaurantOrderItemId: crypto.randomUUID() }] }],
    }
    expect(() => stationTicketBatch(hollow, id.drinksStation, 'en')).toThrow('Empty station portion')
    expect(() => stationTicketHtml(hollow, id.drinksStation, 'en', false)).toThrow('Empty station portion')
    expect(() => stationTicketHtml({ ...ticket, routingVersion: undefined }, id.grillStation, 'en', false)).toThrow('Unknown station portion')
  })
})

describe('offline original print reservation (T107)', () => {
  async function stationRegister() {
    const base = await localRegister()
    const { id, scope } = base
    const stations = { general: id(), grill: id(), drinks: id() }
    const items = { grill: id(), drinks: id(), general: id(), modifier: id() }
    const lines = { grill: id(), drinks: id(), general: id() }
    const routing: OfflineKitchenRoutingSnapshot = {
      version: OFFLINE_KITCHEN_ROUTING_VERSION,
      branchId: scope.branchId,
      enabled: true,
      revision: 5,
      generalStationId: stations.general,
      stations: [
        { id: stations.general, name: 'General', nameAr: 'عام', isGeneral: true },
        { id: stations.grill, name: 'Grill', nameAr: 'الشواية', isGeneral: false },
        { id: stations.drinks, name: 'Drinks', nameAr: 'المشروبات', isGeneral: false },
      ].sort((left, right) => byText(left.id, right.id)),
      routes: [
        { itemId: items.grill, stationId: stations.grill, source: 'item' as const, fallback: false },
        { itemId: items.drinks, stationId: stations.drinks, source: 'category' as const, fallback: false },
        { itemId: items.general, stationId: stations.general, source: 'general' as const, fallback: true },
      ].sort((left, right) => byText(left.itemId, right.itemId)),
    }
    const bill: LocalBill = {
      clientOrderId: id(),
      localRevision: 0,
      orderType: 'takeaway',
      serverName: 'Nour',
      items: [
        { id: lines.grill, itemId: items.grill, itemName: 'Mixed Grill', quantity: 1, unitPrice: '3.500', notes: 'Well done', modifiers: [{ id: items.modifier, name: 'Garlic Sauce' }] },
        { id: lines.drinks, itemId: items.drinks, itemName: 'Mint Lemonade', quantity: 2, unitPrice: '1.250' },
        { id: lines.general, itemId: items.general, itemName: 'Bread', quantity: 1, unitPrice: '1.000' },
      ],
    }
    // The register of the fixture cannot hand a ticket to a station: the station register can.
    const q: QueueContext = { ...base.q, allowedActions: [...base.q.allowedActions, 'kitchen.handoff'], kitchenRouting: routing }
    return { ...base, q, routing, stations, items, lines, bill }
  }

  function portionOf(batch: LocalBatch, stationId: string): LocalStationPortion {
    const portion = batch.portions?.find(row => row.stationId === stationId)
    if (!portion) throw new Error(`The batch has no portion for the station ${stationId}`)
    return portion
  }

  it('reserves the original of one station in IndexedDB and leaves every other station an original', async () => {
    const { db, q, routing, stations, bill } = await stationRegister()
    let reopened: IDBDatabase | undefined
    try {
      const created = await accept(db, q, bill, 'order.create', { orderType: bill.orderType, items: bill.items })
      const submitted = submitPortions(created, routing)
      const batchId = submitted.batch.batchId
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)
      expect(printsOf(sent.batches![0])).toEqual({ [stations.grill]: 'unclaimed', [stations.drinks]: 'unclaimed', [stations.general]: 'unclaimed' })
      expect(canPresentStation(sent.batches![0], stations.grill, false)).toBe(true)

      const reserved = await reserveStationOriginal(db, q, sent, batchId, stations.grill)
      const batch = reserved.batches![0]
      const grill = portionOf(batch, stations.grill)
      expect(grill.print.status).toBe('reserved')
      expect(grill.print.updatedAt).toBe(grill.history.at(-1)!.reportedAt)
      expect(grill.history.map(entry => [entry.revision, entry.disposition])).toEqual([[1, 'unspecified'], [2, 'uncertain']])
      expect(printsOf(batch)).toEqual({ [stations.grill]: 'reserved', [stations.drinks]: 'unclaimed', [stations.general]: 'unclaimed' })
      for (const stationId of [stations.drinks, stations.general]) {
        expect(portionOf(batch, stationId).history.map(entry => [entry.revision, entry.disposition])).toEqual([[1, 'unspecified']])
      }
      expect(canPresentStation(batch, stations.grill, false)).toBe(false)
      expect(canPresentStation(batch, stations.grill, true)).toBe(false)
      expect(canPresentStation(batch, stations.drinks, false)).toBe(true)
      expect(canPresentStation(batch, stations.general, false)).toBe(true)

      // The reserved station prints a copy from now on; its siblings still print originals.
      const copy = stationTicketHtml(batch, stations.grill, 'en', !canPresentStation(batch, stations.grill, false))
      expect(copy).toContain('<h1>COPY · Kitchen ticket · Grill</h1>')
      expect(copy).toContain('<p><bdi>1 × Mixed Grill</bdi></p>')
      expect(copy).not.toContain('Mint Lemonade')
      const original = stationTicketHtml(batch, stations.drinks, 'en', !canPresentStation(batch, stations.drinks, false))
      expect(original).toContain('<h1>Kitchen ticket · Drinks</h1>')
      expect(original).toContain('<p><bdi>2 × Mint Lemonade</bdi></p>')
      expect(original).not.toContain('Mixed Grill')

      // A second original is refused.
      await expect(reserveStationOriginal(db, q, reserved, batchId, stations.grill)).rejects.toThrow('Station print already claimed')
      // A tab that still holds the bill from before the reservation is behind the device: the queue
      // refuses it before it reads a portion.
      await expect(reserveStationOriginal(db, q, sent, batchId, stations.drinks)).rejects.toThrow('Stale bill')
      // A tab that caught up with the bill but kept the portion from before the reservation is
      // refused on the evidence: reserving Drinks may not carry Grill back to unclaimed.
      const reverted: LocalBill = {
        ...reserved,
        batches: reserved.batches!.map(candidate => candidate.batchId === batchId
          ? {
            ...candidate,
            portions: candidate.portions!.map(portion => portion.stationId === stations.grill
              ? portionOf(sent.batches![0], stations.grill)
              : portion),
          }
          : candidate),
      }
      await expect(reserveStationOriginal(db, q, reverted, batchId, stations.drinks)).rejects.toThrow('Invalid receipt transition')
      expect(printsOf((await restore(db, q)).bills[0].batches![0])).toEqual({ [stations.grill]: 'reserved', [stations.drinks]: 'unclaimed', [stations.general]: 'unclaimed' })

      // The reservation outlives a restart of the register, and the other station still earns its own original.
      db.close()
      reopened = await openStore()
      const restored = await restore(reopened, q)
      expect(restored.actions.map(action => action.operation)).toEqual(['order.create', 'kitchen.send', 'kitchen.handoff'])
      const persisted = restored.bills[0].batches![0]
      expect(printsOf(persisted)).toEqual({ [stations.grill]: 'reserved', [stations.drinks]: 'unclaimed', [stations.general]: 'unclaimed' })
      expect(canPresentStation(persisted, stations.grill, false)).toBe(false)
      expect(canPresentStation(persisted, stations.drinks, false)).toBe(true)
      const afterDrinks = await reserveStationOriginal(reopened, q, restored.bills[0], batchId, stations.drinks)
      expect(printsOf(afterDrinks.batches![0])).toEqual({ [stations.grill]: 'reserved', [stations.drinks]: 'reserved', [stations.general]: 'unclaimed' })
      expect(portionOf(afterDrinks.batches![0], stations.grill).print).toEqual(portionOf(persisted, stations.grill).print)
    } finally {
      reopened?.close()
      db.close()
    }
  })

  it('freezes the print status of every station into the evidence of the command', async () => {
    const { db, q, routing, stations, bill } = await stationRegister()
    try {
      const created = await accept(db, q, bill, 'order.create', { orderType: bill.orderType, items: bill.items })
      const submitted = submitPortions(created, routing)
      const sent = await accept(db, q, submitted.bill, 'kitchen.send', submitted.batch)
      const unclaimed = await freezeBatch(sent.batches![0], q.signingKey)
      expect(printsOf(unclaimed)).toEqual({ [stations.grill]: 'unclaimed', [stations.drinks]: 'unclaimed', [stations.general]: 'unclaimed' })
      expect(unclaimed.disposition).toBe('unspecified')

      const reserved = await reserveStationOriginal(db, q, sent, submitted.batch.batchId, stations.grill)
      const batch = reserved.batches![0]
      const frozen = await freezeBatch(batch, q.signingKey)
      expect(frozen.routingVersion).toBe(1)
      expect(frozen.routingRevision).toBe(routing.revision)
      expect(frozen.portions!.map(portion => portion.stationId)).toEqual(sortedIds(Object.values(stations)))
      expect(printsOf(frozen)).toEqual({ [stations.grill]: 'reserved', [stations.drinks]: 'unclaimed', [stations.general]: 'unclaimed' })
      const grill = frozen.portions!.find(portion => portion.stationId === stations.grill)!
      expect(grill.print).toEqual(portionOf(batch, stations.grill).print)
      expect(grill.frozenRevision).toBe(2)
      expect(grill.disposition).toBe('uncertain')
      expect(frozen.frozenRevision).toBe(2)
      // The stations do not agree, so the batch is uncertain rather than handed or not handed.
      expect(frozen.disposition).toBe('uncertain')
      expect(await verifyStationFreezeDigest(batch, frozen)).toBe(true)

      // The print evidence of one station cannot be swapped for the evidence of another, nor invented.
      const swapped: FrozenBatch = {
        ...frozen,
        portions: frozen.portions!.map(portion => portion.stationId === stations.grill
          ? { ...portion, print: { status: 'unclaimed' } }
          : portion.stationId === stations.drinks ? { ...portion, print: { ...grill.print } } : portion),
      }
      expect(await verifyStationFreezeDigest(batch, swapped)).toBe(false)
      const claimed: FrozenBatch = {
        ...frozen,
        portions: frozen.portions!.map(portion => portion.stationId === stations.drinks ? { ...portion, print: { status: 'claimed' } } : portion),
      }
      expect(await verifyStationFreezeDigest(batch, claimed)).toBe(false)
      // The reservation changed the evidence: the ticket as it was sent no longer matches.
      expect(await verifyStationFreezeDigest(sent.batches![0], frozen)).toBe(false)
      expect(await verifyStationFreezeDigest(batch, unclaimed)).toBe(false)
    } finally {
      db.close()
    }
  })
})

/** The storage of a browser without a browser: three methods, and a switch for every way a write can fail. */
type MemoryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
function memoryStorage() {
  const rows = new Map<string, string>()
  const control: { writes: 'ok' | 'throw' | 'drop'; removes: 'ok' | 'throw' | 'drop' } = { writes: 'ok', removes: 'ok' }
  const api: MemoryStorage = {
    getItem: key => rows.get(key) ?? null,
    setItem: (key, value) => {
      if (control.writes === 'throw') throw new Error('QuotaExceededError')
      if (control.writes === 'drop') return
      rows.set(key, value)
    },
    removeItem: key => {
      if (control.removes === 'throw') throw new Error('QuotaExceededError')
      if (control.removes === 'drop') return
      rows.delete(key)
    },
  }
  return { api, control }
}

/** Web Locks with one holder per name: a request waits for the request before it. */
function lockHub() {
  const tails = new Map<string, Promise<unknown>>()
  const request = jest.fn((name: string, work: () => Promise<unknown>) => {
    const run = (tails.get(name) ?? Promise.resolve()).then(work, work)
    tails.set(name, run.catch(() => undefined))
    return run
  })
  return { request }
}

/** Waits until the awaited step of the code under test was reached, without a clock. */
async function reached(condition: () => boolean): Promise<void> {
  for (let tick = 0; tick < 500 && !condition(); tick += 1) await new Promise<void>(resolve => setTimeout(resolve, 0))
  if (!condition()) throw new Error('The first tab never reached the server stamp')
}

describe('station-aware device print state (T112)', () => {
  const tenant = crypto.randomUUID()
  const branch = crypto.randomUUID()
  const v1 = deviceKey(tenant, branch)
  const v2 = stationDeviceKey(tenant, branch)
  const grill = crypto.randomUUID()
  const drinks = crypto.randomUUID()
  const legacyBatch = crypto.randomUUID()
  let storage: ReturnType<typeof memoryStorage>
  let locks: ReturnType<typeof lockHub>
  let original: { localStorage: PropertyDescriptor | undefined; locks: PropertyDescriptor | undefined }

  // Node has no localStorage and its navigator is shared by every file of the worker: both are put back after each test.
  beforeEach(() => {
    storage = memoryStorage()
    locks = lockHub()
    original = {
      localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
      locks: Object.getOwnPropertyDescriptor(navigator, 'locks'),
    }
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage.api })
    Object.defineProperty(navigator, 'locks', { configurable: true, writable: true, value: locks })
  })
  afterEach(() => {
    if (original.locks) Object.defineProperty(navigator, 'locks', original.locks)
    else Reflect.deleteProperty(navigator, 'locks')
    if (original.localStorage) Object.defineProperty(globalThis, 'localStorage', original.localStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })

  const state = () => readStationDevice(tenant, branch)
  const save = (next: StationDevicePrintState) => localStorage.setItem(v2, JSON.stringify(next))
  /** A bucket of distinct lowercase identifiers: a bucket holds at most 1024. */
  const bucket = (prefix: string) => Array.from({ length: 1024 }, (_value, index) => prefix + String(index).padStart(12, '0'))
  const ticket = (createdAt = 20) => ({ createdAt, invoke: jest.fn(async (_copy: boolean) => true) })
  function request(overrides: Partial<StationPrintRequest> = {}): StationPrintRequest {
    return {
      tenantId: tenant, branchId: branch, id: grill, screen: 'pos', automatic: true, current: () => true,
      prepare: async () => ticket(), terminal: async () => false, mark: async () => false,
      ...overrides,
    }
  }

  it('scopes the key per tenant and branch and prints nothing until a screen is enabled', async () => {
    expect(v2).toBe('pospay:kitchen-print:v2:' + tenant + ':' + branch)
    expect(v2).not.toBe(v1)
    expect(v1).toBe('pospay:kitchen-print:v1:' + tenant + ':' + branch)
    expect(stationDeviceKey(crypto.randomUUID(), branch)).not.toBe(v2)
    expect(stationDeviceKey(tenant, crypto.randomUUID())).not.toBe(v2)
    expect(() => stationDeviceKey('invalid', branch)).toThrow('Invalid print scope')
    expect(() => stationDeviceKey(tenant, '5B0F4C62-9D31-4A67-9C1A-1F2E3D4C5B03')).toThrow('Invalid print scope')
    expect(state()).toEqual({ version: 2, enabledFor: null, printedBatchIds: [], printedPortionIds: [] })
    const mark = jest.fn(async () => false)
    await runPortion(request({ mark }))
    expect(mark).not.toHaveBeenCalled()
    await enableStationDevice(tenant, branch, 'kds')
    await runPortion(request({ mark }))
    expect(mark).not.toHaveBeenCalled()
    await enableStationDevice(tenant, branch, 'pos')
    await runPortion(request({ id: 'not-an-identifier', mark }))
    await runPortion(request({ current: () => false, mark }))
    expect(mark).not.toHaveBeenCalled()
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [] })

    await runPortion(request({ mark }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [grill] })
    expect(locks.request).toHaveBeenCalledWith(v2, expect.any(Function))
    // The station history is written to its own key: the legacy key is never touched.
    expect(localStorage.getItem(v1)).toBeNull()
  })

  it('inherits the legacy history of the single kitchen and never rewrites it', async () => {
    const legacy = { enabledFor: 'pos', printedBatchIds: [legacyBatch] }
    localStorage.setItem(v1, JSON.stringify(legacy))
    expect(state()).toEqual({ version: 2, ...legacy, printedPortionIds: [] })
    // A batch that the single kitchen already printed is not printed again.
    const legacyMark = jest.fn(async () => false)
    await runPortion(request({ kind: 'batch', id: legacyBatch, mark: legacyMark }))
    expect(legacyMark).not.toHaveBeenCalled()
    await runPortion(request())
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [grill] })
    expect(readDevice(v1)).toEqual(legacy)
    expect(localStorage.getItem(v1)).toBe(JSON.stringify(legacy))
  })

  type Damaged = { label: string; refusal: 'syntax' | 'invalid' | 'oversized'; legacy?: string; station?: string }
  const valid = JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [] })
  const DAMAGED: readonly Damaged[] = [
    { label: 'legacy text that is not JSON', refusal: 'syntax', legacy: 'bad' },
    { label: 'a legacy state without its fields', refusal: 'invalid', legacy: '{}' },
    { label: 'a legacy state with one batch twice', refusal: 'invalid', legacy: JSON.stringify({ enabledFor: 'pos', printedBatchIds: [legacyBatch, legacyBatch] }) },
    { label: 'oversized legacy state', refusal: 'oversized', legacy: ' '.repeat(42001) },
    { label: 'station text that is not JSON', refusal: 'invalid', station: 'bad' },
    { label: 'a station state that is null', refusal: 'invalid', station: 'null' },
    { label: 'a station state without its four fields', refusal: 'invalid', station: '{}' },
    { label: 'a station state of another version', refusal: 'invalid', station: JSON.stringify({ version: 1, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [] }) },
    { label: 'a station state for an unknown screen', refusal: 'invalid', station: JSON.stringify({ version: 2, enabledFor: 'kitchen', printedBatchIds: [], printedPortionIds: [] }) },
    { label: 'a station state with one portion twice', refusal: 'invalid', station: JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [grill, grill] }) },
    { label: 'a station state with an identifier that is not one', refusal: 'invalid', station: JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: ['bad'] }) },
    { label: 'a station state with a foreign field', refusal: 'invalid', station: JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [], extra: 1 }) },
    { label: 'a station state without its portion bucket', refusal: 'invalid', station: JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [] }) },
    { label: 'a station state with a bucket over its capacity', refusal: 'invalid', station: JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: Array.from({ length: 1025 }, () => grill) }) },
    { label: 'oversized station state', refusal: 'oversized', station: valid.padEnd(86001, ' ') },
  ]
  const REFUSAL = { syntax: SyntaxError, invalid: 'Invalid print state', oversized: 'Oversized print state' }

  it.each(DAMAGED)('fails closed on $label', async seed => {
    const key = 'legacy' in seed ? v1 : v2
    const raw = seed.legacy ?? seed.station ?? ''
    localStorage.setItem(key, raw)
    expect(() => state()).toThrow(REFUSAL[seed.refusal])
    // An automatic print sends nothing to the server.
    const mark = jest.fn(async () => false)
    await expect(runPortion(request({ mark }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).not.toHaveBeenCalled()
    // A manual print still prints, as a copy, and leaves the damaged evidence as it found it.
    const invoke = jest.fn(async (_copy: boolean) => true)
    await runPortion(request({ automatic: false, baseline: 1, mark, prepare: async () => ({ createdAt: 20, invoke }) }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith(true)
    expect(localStorage.getItem(key)).toBe(raw)
    expect(localStorage.getItem(key === v1 ? v2 : v1)).toBeNull()
  })

  it('accepts a history that is full in both buckets and refuses one byte past the limit', () => {
    const full: StationDevicePrintState = { version: 2, enabledFor: 'pos', printedBatchIds: bucket('10000000-0000-4000-8000-'), printedPortionIds: bucket('20000000-0000-4000-8000-') }
    const raw = JSON.stringify(full)
    // A full history still fits: the limit leaves room for a few hundred more identifiers.
    expect(raw.length).toBeGreaterThan(79000)
    expect(raw.length).toBeLessThan(86000)
    localStorage.setItem(v2, raw)
    expect(state()).toEqual(full)
    localStorage.setItem(v2, raw.padEnd(86000, ' '))
    expect(state()).toEqual(full)
    localStorage.setItem(v2, raw.padEnd(86001, ' '))
    expect(() => state()).toThrow('Oversized print state')
  })

  it('lets one tab at a time read the history: the second tab of the same portion prints nothing', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    let release: (repeated: boolean) => void = (_repeated: boolean) => undefined
    const firstMark = jest.fn(() => new Promise<boolean>(resolve => { release = resolve }))
    const secondMark = jest.fn(async () => false)
    const firstPrint = ticket()
    const secondPrint = ticket()
    const first = runPortion(request({ mark: firstMark, prepare: async () => firstPrint }))
    const second = runPortion(request({ mark: secondMark, prepare: async () => secondPrint }))
    // The first tab holds the lock and has reserved the portion; the second tab is waiting for the lock.
    await reached(() => firstMark.mock.calls.length === 1)
    expect(state().printedPortionIds).toEqual([grill])
    // Three requests of the one lock so far: the enablement, the first tab, and the second tab waiting behind it.
    expect(locks.request).toHaveBeenCalledTimes(3)
    expect(secondMark).not.toHaveBeenCalled()
    release(false)
    await Promise.all([first, second])
    expect(firstPrint.invoke).toHaveBeenCalledWith(false)
    expect(secondMark).not.toHaveBeenCalled()
    expect(secondPrint.invoke).not.toHaveBeenCalled()
    expect(state().printedPortionIds).toEqual([grill])
  })

  it('lets one tab at a time read the history: the second tab of a manual print prints a copy', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    let release: (repeated: boolean) => void = (_repeated: boolean) => undefined
    const firstMark = jest.fn(() => new Promise<boolean>(resolve => { release = resolve }))
    const secondMark = jest.fn(async () => false)
    const firstPrint = ticket()
    const secondPrint = ticket()
    const manual = { automatic: false, baseline: 1 } as const
    const first = runPortion(request({ ...manual, mark: firstMark, prepare: async () => firstPrint }))
    const second = runPortion(request({ ...manual, mark: secondMark, prepare: async () => secondPrint }))
    await reached(() => firstMark.mock.calls.length === 1)
    release(false)
    await Promise.all([first, second])
    expect(firstPrint.invoke).toHaveBeenCalledWith(false)
    expect(secondMark).toHaveBeenCalledTimes(1)
    expect(secondPrint.invoke).toHaveBeenCalledWith(true)
    // One original, however many tabs asked.
    expect(state().printedPortionIds).toEqual([grill])
  })

  it('keeps the reservation of a station when the answer of the server is lost (AC-116)', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    const mark = jest.fn(async () => false).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(runPortion(request({ mark }))).rejects.toThrow('Failed to fetch')
    expect(state().printedPortionIds).toEqual([grill])
    // An automatic repeat is prevented: the server may already have stamped the ticket.
    await runPortion(request({ mark }))
    expect(mark).toHaveBeenCalledTimes(1)
    // A manual repeat prints, as a copy: it is never a second original.
    const copy = ticket(2)
    await runPortion(request({ automatic: false, baseline: 1, mark, prepare: async () => copy }))
    expect(mark).toHaveBeenCalledTimes(2)
    expect(copy.invoke).toHaveBeenCalledWith(true)
    // The other station of the batch keeps its own original.
    const siblingPrint = ticket()
    const siblingMark = jest.fn(async () => false)
    await runPortion(request({ id: drinks, mark: siblingMark, prepare: async () => siblingPrint }))
    expect(siblingMark).toHaveBeenCalledTimes(1)
    expect(siblingPrint.invoke).toHaveBeenCalledWith(false)
    expect(state().printedPortionIds).toEqual([grill, drinks])
  })

  it.each([400, 409, 500])('lets a definite HTTP %i release only the reservation this attempt added', async status => {
    await enableStationDevice(tenant, branch, 'pos')
    const earlier = crypto.randomUUID()
    save({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [earlier, drinks] })
    const mark = jest.fn(async () => false).mockRejectedValueOnce(Object.assign(new Error('refused'), { status }))
    await expect(runPortion(request({ mark }))).rejects.toThrow('refused')
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [earlier, drinks] })
    // A definite refusal permits a fresh retry.
    await runPortion(request({ mark }))
    expect(mark).toHaveBeenCalledTimes(2)
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [earlier, drinks, grill] })
    // The refusal of a portion that was already recorded never removes earlier evidence.
    const recorded = jest.fn(async () => false).mockRejectedValueOnce(Object.assign(new Error('refused'), { status }))
    await expect(runPortion(request({ id: earlier, automatic: false, baseline: 1, mark: recorded, prepare: async () => ticket(2) }))).rejects.toThrow('refused')
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [earlier, drinks, grill] })
  })

  /** The histories a device can hold when a print starts: the station key, the legacy key alone, or nothing. */
  type DeviceHistory = 'the station key' | 'the legacy key alone' | 'no history'
  async function holdHistory(history: DeviceHistory): Promise<void> {
    if (history === 'the station key') await enableStationDevice(tenant, branch, 'pos')
    if (history === 'the legacy key alone') localStorage.setItem(v1, JSON.stringify({ enabledFor: 'pos', printedBatchIds: [] }))
  }
  /** Every way the reservation of a manual print can fail before the server is asked, on every history. `asks`: how many stored portions the server is asked about on the way. */
  const UNRESERVED: ReadonlyArray<{ history: DeviceHistory; failure: string; makeItFail: () => void; asks: number }> = [
    { history: 'the station key', failure: 'a storage write that throws', makeItFail: () => { storage.control.writes = 'throw' }, asks: 0 },
    { history: 'the station key', failure: 'a storage write that is dropped', makeItFail: () => { storage.control.writes = 'drop' }, asks: 0 },
    { history: 'the legacy key alone', failure: 'a storage write that throws', makeItFail: () => { storage.control.writes = 'throw' }, asks: 0 },
    { history: 'the legacy key alone', failure: 'a storage write that is dropped', makeItFail: () => { storage.control.writes = 'drop' }, asks: 0 },
    { history: 'no history', failure: 'a storage write that throws', makeItFail: () => { storage.control.writes = 'throw' }, asks: 0 },
    { history: 'no history', failure: 'a storage write that is dropped', makeItFail: () => { storage.control.writes = 'drop' }, asks: 0 },
    { history: 'the station key', failure: 'a portion history that is full of live portions', makeItFail: () => { save({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: bucket('10000000-0000-4000-8000-') }) }, asks: 1024 },
  ]
  const RESERVE_FAILURES = UNRESERVED.flatMap(row => [409, 500].map(status => ({ ...row, status })))

  it.each(RESERVE_FAILURES)('gives a manual print that reserved nothing ($failure on $history) the refusal of the server itself: HTTP $status', async ({ history, makeItFail, asks, status }) => {
    await holdHistory(history)
    makeItFail()
    const stationKey = localStorage.getItem(v2)
    const legacyKey = localStorage.getItem(v1)
    const refused = Object.assign(new Error('refused'), { status })
    const mark = jest.fn(async () => false).mockRejectedValueOnce(refused)
    const terminal = jest.fn(async (_candidate: string) => false)
    const print = ticket(2)
    // Nothing was reserved, so there is nothing to put back: the answer is the refusal of the server, never a storage failure.
    const answer = await runPortion(request({ automatic: false, baseline: 1, prepare: async () => print, terminal, mark }))
      .then(() => undefined, (error: unknown) => error)
    expect(answer).toBe(refused)
    expect(mark).toHaveBeenCalledTimes(1)
    expect(terminal).toHaveBeenCalledTimes(asks)
    expect(print.invoke).not.toHaveBeenCalled()
    // Every key is as the print found it.
    expect(localStorage.getItem(v2)).toBe(stationKey)
    expect(localStorage.getItem(v1)).toBe(legacyKey)
  })

  it.each([409, 500])('leaves no station key behind when the legacy history lent its own and the server refuses with HTTP %i', async status => {
    const legacy = JSON.stringify({ enabledFor: 'pos', printedBatchIds: [legacyBatch] })
    localStorage.setItem(v1, legacy)
    expect(localStorage.getItem(v2)).toBeNull()
    const mark = jest.fn(async () => false).mockRejectedValueOnce(Object.assign(new Error('refused'), { status }))
    await expect(runPortion(request({ mark }))).rejects.toThrow('refused')
    // The reservation reached the storage under the station key: putting it back leaves the device as the print found it.
    expect(mark).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(v2)).toBeNull()
    expect(localStorage.getItem(v1)).toBe(legacy)
    // The legacy history still lends itself to the next print.
    const print = ticket()
    await runPortion(request({ mark, prepare: async () => print }))
    expect(print.invoke).toHaveBeenCalledWith(false)
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [grill] })
    expect(localStorage.getItem(v1)).toBe(legacy)
  })

  it.each([
    ['throws', 'throw'],
    ['drops', 'drop'],
  ] as const)('keeps the legacy key intact and reports a storage failure when the station key written over it cannot be taken back: the removal %s', async (_label, failure) => {
    const legacy = JSON.stringify({ enabledFor: 'pos', printedBatchIds: [legacyBatch] })
    localStorage.setItem(v1, legacy)
    const mark = jest.fn(async () => false).mockRejectedValueOnce(Object.assign(new Error('refused'), { status: 409 }))
    // Taking the reservation back is the only removal of the print.
    storage.control.removes = failure
    await expect(runPortion(request({ mark }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(v1)).toBe(legacy)
    // The reservation stays on record: a device that cannot take its write back does not lose the evidence.
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [grill] })
  })

  it('prunes only a verified departure of its own bucket when the portion history is full', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    const ids = [drinks, ...bucket('10000000-0000-4000-8000-').slice(0, 1023)]
    const departed = ids[1]
    save({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: ids })
    const terminal = jest.fn(async (_candidate: string) => false)
    const mark = jest.fn(async () => false)
    // Every recorded portion is still live: nothing is evicted and nothing is sent to the server.
    await expect(runPortion(request({ mark, terminal }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).not.toHaveBeenCalled()
    expect(terminal).toHaveBeenCalledTimes(1024)
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: ids })
    // A manual print over a full history is a copy; it evicts nobody.
    const copy = ticket(2)
    await runPortion(request({ automatic: false, baseline: 1, mark, terminal, prepare: async () => copy }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(copy.invoke).toHaveBeenCalledWith(true)
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: ids })
    // One verified departure makes room. The live sibling keeps its place and the other bucket is not read.
    const verifying = jest.fn(async (candidate: string) => candidate === departed)
    await runPortion(request({ mark, terminal: verifying }))
    expect(verifying.mock.calls.map(([candidate]) => candidate)).toEqual(ids.slice(0, 2))
    expect(state()).toEqual({
      version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [ids[0], ...ids.slice(2), grill],
    })
  })

  it('keeps the batch history in its own bucket when a batch is recorded or pruned', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    const ids = bucket('30000000-0000-4000-8000-')
    const departed = ids[1023]
    const newBatch = '40000000-0000-4000-8000-000000000001'
    save({ version: 2, enabledFor: 'pos', printedBatchIds: ids, printedPortionIds: [grill, drinks] })
    const terminal = jest.fn(async (_candidate: string) => false)
    const mark = jest.fn(async () => false)
    await expect(runPortion(request({ kind: 'batch', id: newBatch, mark, terminal }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).not.toHaveBeenCalled()
    expect(terminal.mock.calls.map(([candidate]) => candidate)).toEqual(ids)
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: ids, printedPortionIds: [grill, drinks] })
    await runPortion(request({ kind: 'batch', id: newBatch, mark, terminal: async candidate => candidate === departed }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(state()).toEqual({
      version: 2, enabledFor: 'pos', printedBatchIds: [...ids.slice(0, 1023), newBatch], printedPortionIds: [grill, drinks],
    })
  })

  it.each([
    ['throws', 'throw'],
    ['drops', 'drop'],
  ] as const)('lets a storage write that %s block the server stamp and make a manual print a copy', async (_label, failure) => {
    await enableStationDevice(tenant, branch, 'pos')
    const untouched = localStorage.getItem(v2)
    storage.control.writes = failure
    const mark = jest.fn(async () => false)
    await expect(runPortion(request({ mark }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).not.toHaveBeenCalled()
    expect(localStorage.getItem(v2)).toBe(untouched)
    const copy = ticket(2)
    await runPortion(request({ automatic: false, baseline: 1, mark, prepare: async () => copy }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(copy.invoke).toHaveBeenCalledWith(true)
    expect(localStorage.getItem(v2)).toBe(untouched)
  })

  it('refuses an automatic print where Web Locks are missing and prints a manual one as a copy', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const mark = jest.fn(async () => false)
    await expect(runPortion(request({ mark }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).not.toHaveBeenCalled()
    const copy = ticket(2)
    await runPortion(request({ automatic: false, baseline: 1, mark, prepare: async () => copy }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(copy.invoke).toHaveBeenCalledWith(true)
    expect(state().printedPortionIds).toEqual([])
  })

  it('refuses an automatic print when the Web Lock is denied and asks the server once by hand', async () => {
    await enableStationDevice(tenant, branch, 'pos')
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: () => Promise.reject(new Error('SecurityError')) } })
    const mark = jest.fn(async () => false)
    await expect(runPortion(request({ mark }))).rejects.toBeInstanceOf(DeviceStorageError)
    expect(mark).not.toHaveBeenCalled()
    const copy = ticket(2)
    await runPortion(request({ automatic: false, baseline: 1, mark, prepare: async () => copy }))
    expect(mark).toHaveBeenCalledTimes(1)
    expect(copy.invoke).toHaveBeenCalledWith(true)
    expect(state().printedPortionIds).toEqual([])
  })

  it('enables a screen without losing either bucket and resets both the station and the legacy key', async () => {
    localStorage.setItem(v1, JSON.stringify({ enabledFor: 'kds', printedBatchIds: [legacyBatch] }))
    save({ version: 2, enabledFor: null, printedBatchIds: [legacyBatch], printedPortionIds: [grill, drinks] })
    await enableStationDevice(tenant, branch, 'pos')
    expect(state()).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [legacyBatch], printedPortionIds: [grill, drinks] })
    expect(readDevice(v1)).toEqual({ enabledFor: 'kds', printedBatchIds: [legacyBatch] })
    await resetStationDevice(tenant, branch)
    expect(localStorage.getItem(v2)).toBeNull()
    expect(localStorage.getItem(v1)).toBeNull()
    expect(state()).toEqual({ version: 2, enabledFor: null, printedBatchIds: [], printedPortionIds: [] })
    expect(locks.request).toHaveBeenCalledWith(v2, expect.any(Function))
    // A reset device prints nothing until a screen is enabled again.
    const mark = jest.fn(async () => false)
    await runPortion(request({ mark }))
    expect(mark).not.toHaveBeenCalled()
  })

  it('reports an enablement or a reset that did not reach the storage instead of pretending the device changed', async () => {
    storage.control.writes = 'drop'
    await expect(enableStationDevice(tenant, branch, 'pos')).rejects.toThrow('Print state unavailable')
    storage.control.writes = 'throw'
    await expect(enableStationDevice(tenant, branch, 'pos')).rejects.toThrow('QuotaExceededError')
    expect(state()).toEqual({ version: 2, enabledFor: null, printedBatchIds: [], printedPortionIds: [] })
    storage.control.writes = 'ok'
    await enableStationDevice(tenant, branch, 'pos')
    storage.control.removes = 'drop'
    await expect(resetStationDevice(tenant, branch)).rejects.toThrow('Print state reset failed')
    storage.control.removes = 'throw'
    await expect(resetStationDevice(tenant, branch)).rejects.toThrow('QuotaExceededError')
    expect(state().enabledFor).toBe('pos')
    storage.control.removes = 'ok'
    await resetStationDevice(tenant, branch)
    expect(state().enabledFor).toBeNull()
  })
})
