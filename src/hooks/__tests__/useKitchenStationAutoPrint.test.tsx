// T106 — Station 5.5 (022-kitchen-stations), phase 11 / US9, slice 5B. The automatic
// kitchen print of a batch that the routing split between stations.
//
// AC-094 / FR-101: every station portion is its own candidate, with its own baseline,
// reservation, duplicate suppression and server claim. AC-098 / FR-104: a portion that
// existed before a reload, a reconnect, a scope change or a selection change never
// gets a second automatic original. AC-116: a lost claim response keeps the local
// reservation, so nothing repeats automatically and the explicit repeat is a COPY,
// while the sibling station keeps its own original. plan.md 13.3: the reservation is
// bounded to 1024 entries and terminal pruning is scoped to the portion.
//
// Nothing reaches a server: `fetch`, `navigator.locks` and `localStorage` are replaced
// per test and restored in `afterEach`. The jsdom environment of Jest has no fetch API
// (`Response` is undefined), so every answer is an object with what the hooks read.
import { act, render, renderHook, screen } from '@testing-library/react'
import { useContext, type ReactNode } from 'react'
import { useRealtimeData } from '../useRealtimeData'
import { creationEvent, snapshotUrl, startObservation, useKitchenAutoPrint, type PrintCandidateContext } from '../useKitchenAutoPrint'
import { useKitchenTicket } from '../useKitchenTicket'
import { KitchenPrintBaseline, PrintBoundary } from '@/components/restaurant/KitchenPrintBaseline'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { IntlTestProvider } from '@/test-utils/intl'
import { printPrepared } from '@/lib/print/browser-document'
import {
  DeviceStorageError,
  deviceKey,
  readDevice,
  readStationDevice,
  stationDeviceKey,
  type PrintScreen,
  type StationDevicePrintState,
} from '@/lib/print/device-print-state'
import type { KitchenOutput } from '@/lib/print/output-mode'

jest.mock('../useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/lib/print/browser-document', () => ({ printPrepared: jest.fn() }))

// Identifiers keep the shape of a UUID: the print state refuses anything else.
const tenantId = 'a1b2c3d4-0000-4000-8000-000000000001'
const branchId = 'a1b2c3d4-0000-4000-8000-000000000002'
const grill = { id: '11111111-1111-4111-8111-111111111111', portion: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a11', name: 'Grill', nameAr: 'الشواية' }
const drinks = { id: '22222222-2222-4222-8222-222222222222', portion: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a12', name: 'Drinks', nameAr: 'المشروبات' }
const mixed = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a01'
const created = '2026-12-14T10:00:01.000Z'
const SCOPE = 'scope-kitchen-a'
const stamp = '2026-12-14T10:00:00.000Z'
const BOUNDARY = Date.parse(stamp)
const ordersUrl = '/api/kitchen-orders'
const scopedListUrl = snapshotUrl + '&branchId=' + branchId + '&stationId=' + grill.id
const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/

type Portion = {
  id: string
  stationId: string
  active?: boolean
  leftScreenAt?: string | null
  printedAt?: string | null
  deliveryRequired?: boolean
  handoffState?: string | null
  dispatchedAt?: string | null
}
type ListRow = { id: string; branchId: string; createdAt: string; active: boolean; routingVersion?: number; portions?: Portion[] }
type TicketDetail = {
  id: string
  branchId: string
  orderNo: string
  orderType: string
  createdAt: string
  updatedAt: string
  status: string
  active: boolean
  batchNo: number | null
  historical?: boolean
  leftScreenAt?: string | null
  printedAt?: string | null
  routingVersion: 1
  outputMode: { kitchen: KitchenOutput }
  portions: Array<Portion & { stationName: string; stationNameAr: string }>
  printItems: { id: string; itemName: string; remainingQuantity: number; voidedQuantity: number; stationPortionId: string; status: string }[]
}
type Print = (id: string, boundary: number, scope: string, current: () => boolean, target?: PrintCandidateContext) => Promise<void>
type Failure = (error?: unknown) => void
/** `withoutScope`: the answer carries no `X-Kitchen-Scope` header at all, where `''` carries an empty one. */
type ObjectAnswer = { status?: number; body?: unknown; headers?: Record<string, string>; withoutScope?: boolean }
type Answer = number | ObjectAnswer
type Server = {
  list?: (query: URLSearchParams) => Answer
  detail: (batchId: string, stationId: string | null, read: number) => Answer
  claim?: (body: Record<string, unknown>, count: number) => Answer
}

const portion = (station: { id: string; portion: string }, patch: Partial<Portion> = {}): Portion =>
  ({ id: station.portion, stationId: station.id, ...patch })
const batch = (id: string, portions: Portion[] | undefined, patch: Partial<ListRow> = {}): ListRow =>
  ({ id, branchId, createdAt: created, active: true, routingVersion: 1, portions, ...patch })
const grillLine = { id: 'line-grill', itemName: 'Mixed Grill', remainingQuantity: 2, voidedQuantity: 0, stationPortionId: grill.portion, status: 'pending' }
const drinksLine = { id: 'line-drinks', itemName: 'Mint Lemonade', remainingQuantity: 1, voidedQuantity: 0, stationPortionId: drinks.portion, status: 'pending' }
/** What `GET /api/kitchen-orders/[id]` answers: every portion, or only the one a station scoped the read to. */
function detail(id: string, portions: Portion[], patch: Partial<TicketDetail> = {}): TicketDetail {
  const lines = [grillLine, drinksLine].filter(line => portions.some(row => row.id === line.stationPortionId))
  return {
    id, branchId, orderNo: 'RO-000211', orderType: 'takeaway', createdAt: created, updatedAt: '2026-12-14T10:00:02.000Z',
    status: 'pending', active: true, batchNo: 1, routingVersion: 1, outputMode: { kitchen: 'cashier' },
    portions: portions.map(row => ({ ...row,
      stationName: row.stationId === grill.id ? grill.name : drinks.name,
      stationNameAr: row.stationId === grill.id ? grill.nameAr : drinks.nameAr })),
    printItems: lines,
    ...(portions.length === 1 ? { printedAt: portions[0].printedAt ?? null } : {}),
    ...patch,
  }
}
/** A response as the hooks read it. The jsdom environment of Jest has no `Response`. */
function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'X-Server-Time': stamp, 'X-Kitchen-Scope': SCOPE, ...headers }),
    json: async () => body,
  } as Response
}
function respond(answer: Answer): Response {
  if (typeof answer === 'number') return reply({ error: 'refused' }, answer)
  const response = reply('body' in answer ? answer.body : {}, answer.status ?? 200, answer.headers)
  if (answer.withoutScope) response.headers.delete('X-Kitchen-Scope')
  return response
}
/** Answers `fetch` for one test; `afterEach` gives the environment its `fetch` back. */
function serve(route: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetcher = jest.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => route(String(input), init))
  global.fetch = fetcher
  return fetcher
}
type Fetcher = ReturnType<typeof serve>
/** The kitchen reads and claims of one test, counted so that a test can make a later read differ. */
function kitchen(server: Server) {
  let claims = 0
  let reads = 0
  return serve(async (url, init) => {
    if (url.endsWith('/print')) {
      const count = claims++
      return respond(server.claim ? server.claim(JSON.parse(String(init?.body)) as Record<string, unknown>, count) : { body: { copy: false } })
    }
    const [path, search = ''] = url.split('?')
    const query = new URLSearchParams(search)
    if (path !== ordersUrl) return respond(server.detail(path.slice(ordersUrl.length + 1), query.get('stationId'), reads++))
    if (!server.list) throw new Error('Unexpected list read ' + url)
    return respond(server.list(query))
  })
}
const posts = (fetcher: Fetcher) => fetcher.mock.calls
  .filter(([, init]) => init?.method === 'POST')
  .map(([url, init]) => ({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> }))
const readsOf = (fetcher: Fetcher) => fetcher.mock.calls
  .filter(([, init]) => init?.method === undefined)
  .map(([url]) => String(url))
/** Answers the successive snapshots of the active list; the last one stays. */
function snapshots(...frames: Array<Answer | unknown[]>) {
  let reads = 0
  return serve(async url => {
    if (!url.startsWith(ordersUrl + '?')) throw new Error('Unexpected request ' + url)
    const frame = frames[Math.min(reads++, frames.length - 1)]
    return Array.isArray(frame) ? reply(frame) : respond(frame)
  })
}

const priorFetch = global.fetch
const priorLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
/** Web Locks, which jsdom does not implement: a lock is granted at once. */
function lockHub() {
  Object.defineProperty(navigator, 'locks', {
    configurable: true, writable: true, value: { request: async (_name: string, callback: () => unknown) => callback() },
  })
}
const v2 = stationDeviceKey(tenantId, branchId)
const v1 = deviceKey(tenantId, branchId)
/** The print state of this device, as an earlier print of this branch left it. */
function stored(printedPortionIds: string[], enabledFor: PrintScreen | null = 'pos'): StationDevicePrintState {
  const state: StationDevicePrintState = { version: 2, enabledFor, printedBatchIds: [], printedPortionIds }
  localStorage.setItem(v2, JSON.stringify(state))
  return state
}
beforeEach(() => { jest.mocked(printPrepared).mockResolvedValue(true) })
afterEach(() => {
  global.fetch = priorFetch
  if (priorLocks) Object.defineProperty(navigator, 'locks', priorLocks)
  else Reflect.deleteProperty(navigator, 'locks')
  jest.restoreAllMocks()
  // No test reads the subscriptions of the one before it, whatever order Jest runs them in.
  jest.mocked(useRealtimeData).mockClear()
  localStorage.clear()
  jest.mocked(printPrepared).mockReset()
})

/** Lets every promise chain that uses no timer finish. */
const flush = () => new Promise<void>(resolve => { setTimeout(resolve, 0) })
/** A promise a test opens when it decides to. */
function hold() {
  let release!: () => void
  const opened = new Promise<void>(resolve => { release = resolve })
  return { opened, release }
}
/** A candidate that resolves at once; a test records its arguments. */
const candidate = () => jest.fn<ReturnType<Print>, Parameters<Print>>(async () => undefined)
const never = () => jest.fn((_error?: unknown) => undefined)
const freshBatch = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a03'
const routed = () => batch(mixed, [portion(grill), portion(drinks)])
/**
 * What reaches the browser for one station: `automatic` is `true` for an original the observer printed and
 * `undefined` for a print by hand. The paper carries that station's work only: no sibling line, no price,
 * no identifier of the database.
 */
function expectStationPaper(call: number, title: string, station: string, own: string, sibling: string, copy: boolean, automatic: true | undefined) {
  const [name, html, locale, settings, flag] = jest.mocked(printPrepared).mock.calls[call]
  expect([name, flag]).toEqual([title, automatic])
  expect(locale).toBe('en')
  expect(settings.paperSize).toBe('thermal_80mm')
  expect(html).toContain('<bdi>' + station + '</bdi></strong></div>')
  expect(html).toContain(own)
  expect(html).not.toContain(sibling)
  expect(html.includes('<strong>COPY</strong>')).toBe(copy)
  expect(html).not.toMatch(/\d+\.\d{3}|KWD/)
  expect(html).not.toMatch(UUID)
}
const company: CompanyContext = { tenantId, tenantName: 'Test', tenantSlug: 'test', role: 'owner', businessType: 'restaurant',
  isOwner: true, currency: 'KWD', dateFormat: '', timeFormat: '' }
/** A screen of one restaurant company, with the messages of the `en` locale. */
function scoped({ children }: { children: ReactNode }) {
  return <CompanyContextProvider value={company}><IntlTestProvider>{children}</IntlTestProvider></CompanyContextProvider>
}

describe('startObservation enumerates one candidate per station portion', () => {
  it('emits Grill and Drinks of a mixed routed batch separately, each after the baseline', async () => {
    const printed = candidate()
    const failed = never()
    const refreshed = jest.fn(() => undefined)
    const fetcher = snapshots([], [batch(mixed, [portion(grill), portion(drinks)])])
    const observe = startObservation(branchId, printed, failed, refreshed)
    await observe.poll()
    expect(printed).not.toHaveBeenCalled()
    await observe.poll()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenCalledWith(snapshotUrl, { cache: 'no-store' })
    expect(refreshed).toHaveBeenCalledTimes(2)
    expect(failed).not.toHaveBeenCalled()
    expect(printed).toHaveBeenCalledTimes(2)
    expect(printed.mock.calls.map(row => row[4])).toEqual([
      { stationId: grill.id, portionId: grill.portion, routingVersion: 1 },
      { stationId: drinks.id, portionId: drinks.portion, routingVersion: 1 },
    ])
    for (const [id, boundary, scope, current] of printed.mock.calls) {
      expect([id, boundary, scope]).toEqual([mixed, BOUNDARY, SCOPE])
      expect(current()).toBe(true)
    }
    // The observer keeps no memory of its own: every later snapshot offers the same portions again, and the
    // creation notification offers the batch once more. The durable reservation decides what reaches paper.
    await observe.poll()
    await observe.created(mixed)
    expect(printed).toHaveBeenCalledTimes(5)
    expect(printed.mock.calls.slice(2, 4).map(row => row[4])).toEqual([
      { stationId: grill.id, portionId: grill.portion, routingVersion: 1 },
      { stationId: drinks.id, portionId: drinks.portion, routingVersion: 1 },
    ])
    expect(printed.mock.calls[4]).toHaveLength(4)
    observe.stop()
  })

  it('keeps a legacy ticket one candidate with exactly four arguments on the unscoped URL', async () => {
    const printed = candidate()
    const legacy = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a02'
    const fetcher = snapshots([], [batch(legacy, undefined, { routingVersion: 0 })])
    const observe = startObservation(branchId, printed, never())
    await observe.poll()
    expect(readsOf(fetcher)).toEqual([snapshotUrl])
    await observe.poll()
    expect(readsOf(fetcher)).toEqual([snapshotUrl, snapshotUrl])
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0]).toHaveLength(4)
    expect(printed).toHaveBeenCalledWith(legacy, BOUNDARY, SCOPE, expect.any(Function))
    observe.stop()
  })

  it('polls the scoped URL for a station and emits only the portions of that station', async () => {
    const printed = candidate()
    const failed = never()
    const fetcher = snapshots([], [batch(mixed, [portion(grill), portion(drinks)])])
    const observe = startObservation(branchId, printed, failed, undefined, grill.id)
    await observe.poll()
    await observe.poll()
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedListUrl])
    expect(fetcher).toHaveBeenCalledWith(scopedListUrl, { cache: 'no-store' })
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0]).toEqual([mixed, BOUNDARY, SCOPE, expect.any(Function),
      { stationId: grill.id, portionId: grill.portion, routingVersion: 1 }])
    expect(failed).not.toHaveBeenCalled()
    observe.stop()
  })

  it('keeps a legacy ticket a four-argument candidate inside a station scope', async () => {
    const printed = candidate()
    const legacy = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a02'
    const rows = [batch(legacy, undefined, { routingVersion: 0 })]
    const fetcher = snapshots([], rows)
    const observe = startObservation(branchId, printed, never(), undefined, grill.id)
    await observe.poll()
    expect(printed).not.toHaveBeenCalled()
    await observe.poll()
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedListUrl])
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0]).toHaveLength(4)
    expect(printed).toHaveBeenCalledWith(legacy, BOUNDARY, SCOPE, expect.any(Function))
    observe.stop()
  })

  it('buffers a creation that arrives before the baseline until the snapshot confirms it', async () => {
    const printed = candidate()
    const fetcher = snapshots([batch(mixed, [portion(grill), portion(drinks)])])
    const observe = startObservation(branchId, printed, never())
    // The notification arrives while the first snapshot is still being read.
    const first = observe.poll()
    await observe.created(mixed)
    expect(printed).not.toHaveBeenCalled()
    await first
    expect(readsOf(fetcher)).toEqual([snapshotUrl])
    // The baseline holds the batch, so the buffered notification is historical work (AC-098).
    expect(printed).not.toHaveBeenCalled()
    // A creation that is not on the active snapshot is still a candidate: the fresh read decides.
    await observe.created('5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a03')
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0]).toHaveLength(4)
    // The batch of the baseline stays historical on every later snapshot.
    await observe.poll()
    expect(printed).toHaveBeenCalledTimes(1)
    observe.stop()
  })
})
describe('a historical or ineligible portion never gets an automatic original (AC-098, FR-104)', () => {
  it('holds every portion of the baseline, whatever the later snapshots and notifications say', async () => {
    const printed = candidate()
    const failed = never()
    const fresh = batch(freshBatch, [portion(drinks)])
    snapshots([routed()], [routed()], [routed(), fresh])
    const observe = startObservation(branchId, printed, failed)
    await observe.poll()
    await observe.poll()
    await observe.created(mixed)
    expect(printed).not.toHaveBeenCalled()
    // Work that arrived after the baseline is still offered, portion by portion.
    await observe.poll()
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0]).toEqual([freshBatch, BOUNDARY, SCOPE, expect.any(Function),
      { stationId: drinks.id, portionId: drinks.portion, routingVersion: 1 }])
    expect(failed).not.toHaveBeenCalled()
    observe.stop()
  })

  const ineligible: Array<[string, Partial<Portion>]> = [
    ['that left the screen', { leftScreenAt: '2026-12-14T10:05:00.000Z' }],
    ['made inactive', { active: false }],
    ['printed already', { printedAt: '2026-12-14T10:03:00.000Z' }],
    ['waiting for an offline delivery', { deliveryRequired: true }],
    ['handed over offline and not dispatched', { handoffState: 'handed', dispatchedAt: null }],
    ['uncertain offline and not dispatched', { handoffState: 'uncertain', dispatchedAt: null }],
  ]
  it.each(ineligible)('never prints a portion %s, and leaves its sibling its original', async (_case, patch) => {
    const printed = candidate()
    const failed = never()
    snapshots([], [batch(mixed, [portion(grill, patch), portion(drinks)])])
    const observe = startObservation(branchId, printed, failed)
    await observe.poll()
    await observe.poll()
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0]).toEqual([mixed, BOUNDARY, SCOPE, expect.any(Function),
      { stationId: drinks.id, portionId: drinks.portion, routingVersion: 1 }])
    expect(failed).not.toHaveBeenCalled()
    observe.stop()
  })

  const eligible: Array<[string, Partial<Portion>]> = [
    ['handed over online', { handoffState: 'handed', dispatchedAt: '2026-12-14T10:04:00.000Z' }],
    ['uncertain and dispatched', { handoffState: 'uncertain', dispatchedAt: '2026-12-14T10:04:00.000Z' }],
  ]
  it.each(eligible)('prints both a portion %s and its sibling', async (_case, patch) => {
    const printed = candidate()
    snapshots([], [batch(mixed, [portion(grill, patch), portion(drinks)])])
    const observe = startObservation(branchId, printed, never())
    await observe.poll()
    await observe.poll()
    expect(printed.mock.calls.map(row => row[4]?.portionId)).toEqual([grill.portion, drinks.portion])
    observe.stop()
  })

  const historical: Array<[string, Partial<ListRow>]> = [
    ['created at the boundary', { createdAt: stamp }],
    ['created before the boundary', { createdAt: '2026-12-14T09:00:00.000Z' }],
    ['created at an unreadable time', { createdAt: 'yesterday' }],
    ['that is no longer active', { active: false }],
    ['of another branch', { branchId: 'a1b2c3d4-0000-4000-8000-000000000009' }],
  ]
  it.each(historical)('never prints a batch %s', async (_case, patch) => {
    const printed = candidate()
    const failed = never()
    snapshots([], [batch(mixed, [portion(grill), portion(drinks)], patch)])
    const observe = startObservation(branchId, printed, failed)
    await observe.poll()
    await observe.poll()
    expect(printed).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    observe.stop()
  })
})

describe('a change of scope, authorization or connection cancels candidates and re-baselines', () => {
  const OTHER_SCOPE = { 'X-Kitchen-Scope': 'scope-kitchen-b' }

  it('expires in-flight callbacks on a scope mismatch, drops their late failures and holds the batch as historical', async () => {
    const printed = candidate()
    const failed = never()
    const refreshed = jest.fn(() => undefined)
    const gate = hold()
    printed.mockImplementationOnce(() => gate.opened.then(async () => { throw new Error('late refusal') }))
    snapshots([], { body: [routed()], headers: OTHER_SCOPE }, { body: [routed(), batch(freshBatch, [portion(grill)])], headers: OTHER_SCOPE })
    const observe = startObservation(branchId, printed, failed, refreshed)
    await observe.poll()
    expect(refreshed).toHaveBeenCalledTimes(1)
    const pending = observe.created(mixed)
    expect(printed.mock.calls[0][3]()).toBe(true)
    await observe.poll()
    // The scope of the read changed: the candidate of the former scope is no longer current.
    expect(printed.mock.calls[0][3]()).toBe(false)
    gate.release()
    await pending
    expect(failed).not.toHaveBeenCalled()
    await observe.created(mixed)
    await observe.poll()
    // The batch of the former scope is historical under the new one; work created after it is offered.
    expect(printed).toHaveBeenCalledTimes(2)
    expect(printed.mock.calls[1]).toEqual([freshBatch, BOUNDARY, 'scope-kitchen-b', expect.any(Function),
      { stationId: grill.id, portionId: grill.portion, routingVersion: 1 }])
    observe.stop()
  })

  it.each([401, 403])('fails visibly on %s, expires in-flight callbacks, and treats the recovered snapshot as a new baseline', async status => {
    const printed = candidate()
    const failed = never()
    const gate = hold()
    printed.mockImplementationOnce(() => gate.opened.then(async () => { throw new Error('late refusal') }))
    snapshots([], { status }, [routed()], [routed(), batch(freshBatch, [portion(drinks)])])
    const observe = startObservation(branchId, printed, failed)
    await observe.poll()
    const pending = observe.created(mixed)
    await observe.poll()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(failed.mock.calls[0]).toEqual([])
    expect(printed.mock.calls[0][3]()).toBe(false)
    gate.release()
    await pending
    expect(failed).toHaveBeenCalledTimes(1)
    await observe.poll()
    await observe.created(mixed)
    expect(printed).toHaveBeenCalledTimes(1)
    await observe.poll()
    expect(printed.mock.calls[1][0]).toBe(freshBatch)
    expect(printed.mock.calls[1][4]).toEqual({ stationId: drinks.id, portionId: drinks.portion, routingVersion: 1 })
    observe.stop()
  })

  it('fails visibly on 500 and keeps the boundary, so a candidate that was current still reports its failure', async () => {
    const printed = candidate()
    const failed = never()
    const gate = hold()
    printed.mockImplementationOnce(() => gate.opened.then(async () => { throw new Error('late refusal') }))
    snapshots([], { status: 500 }, [routed()])
    const observe = startObservation(branchId, printed, failed)
    await observe.poll()
    const pending = observe.created(mixed)
    await observe.poll()
    expect(failed.mock.calls).toEqual([[]])
    expect(printed.mock.calls[0][3]()).toBe(true)
    gate.release()
    await pending
    expect(failed).toHaveBeenCalledTimes(2)
    expect(failed.mock.calls[1][0]).toEqual(new Error('late refusal'))
    observe.stop()
  })

  it('suspends on a network failure until a fresh snapshot, which makes the existing work historical (reconnect)', async () => {
    const printed = candidate()
    const failed = never()
    let reads = 0
    serve(async () => {
      if (++reads === 1) throw new TypeError('Failed to fetch')
      return reply([routed()])
    })
    const observe = startObservation(branchId, printed, failed)
    await observe.poll()
    expect(failed.mock.calls).toEqual([[]])
    // Nothing is confirmed while the list is unreadable: the creation waits.
    await observe.created(mixed)
    expect(printed).not.toHaveBeenCalled()
    await observe.poll()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(printed).not.toHaveBeenCalled()
    await observe.created(mixed)
    expect(printed).not.toHaveBeenCalled()
    await observe.created(freshBatch)
    expect(printed.mock.calls.map(row => row[0])).toEqual([freshBatch])
    observe.stop()
  })
})
describe('useKitchenAutoPrint follows the station selection', () => {
  type Selection = { stationId?: string; enabled?: boolean; printed: Print; failed: Failure }
  function useObserver({ stationId, enabled = true, printed, failed }: Selection) {
    useKitchenAutoPrint('screen', branchId, enabled, printed, failed, () => undefined, stationId)
  }
  /** How the hook subscribed: the read it gave the realtime layer, and the options. */
  function subscription() {
    const call = jest.mocked(useRealtimeData).mock.calls.at(-1)
    if (!call) throw new Error('useKitchenAutoPrint did not subscribe')
    return { poll: () => call[0]({ source: 'poll', fresh: false }), options: call[1] }
  }
  const keysOf = () => jest.mocked(useRealtimeData).mock.calls.map(call => call[1].coalesceKey)
  const announce = (id: string) => window.dispatchEvent(new CustomEvent(creationEvent, { detail: id }))

  it('reads a new baseline for Grill, Drinks, All stations and Grill again, and prints no historical portion', async () => {
    const printed = candidate()
    const failed = never()
    const fetcher = snapshots([routed()])
    // The props are those of the selection: a later render may leave the station out.
    const view = renderHook<void, Selection>((props: Selection) => useObserver(props), {
      initialProps: { stationId: grill.id, printed, failed },
    })
    await flush()
    const drinksUrl = snapshotUrl + '&branchId=' + branchId + '&stationId=' + drinks.id
    view.rerender({ stationId: drinks.id, printed, failed })
    await flush()
    view.rerender({ stationId: undefined, printed, failed })
    await flush()
    view.rerender({ stationId: grill.id, printed, failed })
    await flush()
    expect(readsOf(fetcher)).toEqual([scopedListUrl, drinksUrl, snapshotUrl, scopedListUrl])
    expect(keysOf()).toEqual(['kitchen-print-screen-' + grill.id, 'kitchen-print-screen-' + drinks.id, 'kitchen-print-screen', 'kitchen-print-screen-' + grill.id])
    const { options } = subscription()
    expect(options).toMatchObject({ entityType: 'kitchen-order', reconcile: true, requiresCompanyScope: false, enabled: true, refreshOnMount: false })
    // Every selection met the batch in its own baseline: neither route to the hook makes it print.
    announce(mixed)
    options.onKitchenCreation?.({ type: 'kitchen-order', action: 'created', id: mixed, timestamp: Date.now() })
    await subscription().poll()
    await flush()
    expect(printed).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    view.unmount()
  })

  it('expires the candidate in flight when the selection changes, and lets the new selection print only its own new work', async () => {
    const printed = candidate()
    const failed = never()
    const gate = hold()
    printed.mockImplementationOnce(() => gate.opened)
    // Read on mount of the Grill selection, its poll, the read on mount of the Drinks selection, then its poll.
    snapshots([], [routed()], [routed()], [routed(), batch(freshBatch, [portion(grill), portion(drinks)])])
    const view = renderHook((props: Selection) => useObserver(props), {
      initialProps: { stationId: grill.id, printed, failed },
    })
    await flush()
    const inFlight = subscription().poll()
    await flush()
    expect(printed).toHaveBeenCalledTimes(1)
    expect(printed.mock.calls[0][4]).toEqual({ stationId: grill.id, portionId: grill.portion, routingVersion: 1 })
    expect(printed.mock.calls[0][3]()).toBe(true)
    view.rerender({ stationId: drinks.id, printed, failed })
    await flush()
    expect(printed.mock.calls[0][3]()).toBe(false)
    gate.release()
    await inFlight
    await flush()
    expect(failed).not.toHaveBeenCalled()
    announce(mixed)
    await flush()
    expect(printed).toHaveBeenCalledTimes(1)
    await subscription().poll()
    expect(printed).toHaveBeenCalledTimes(2)
    // Of the new batch, the Drinks selection is offered the Drinks portion only.
    expect(printed.mock.calls[1]).toEqual([freshBatch, BOUNDARY, SCOPE, expect.any(Function),
      { stationId: drinks.id, portionId: drinks.portion, routingVersion: 1 }])
    view.unmount()
  })

  it('starts from a fresh baseline after a reload, and forgets the creation listener on unmount', async () => {
    const printed = candidate()
    // Read on the first mount, the read on the second mount, one poll, then the poll that carries the new batch.
    const fetcher = snapshots([routed()], [routed()], [routed()], [routed(), batch(freshBatch, [portion(grill)])])
    const first = renderHook((props: Selection) => useObserver(props), { initialProps: { stationId: grill.id, printed, failed: never() } })
    await flush()
    expect(readsOf(fetcher)).toEqual([scopedListUrl])
    const removed = jest.spyOn(window, 'removeEventListener')
    first.unmount()
    // The listener of the former screen left with it; it is not merely silenced.
    expect(removed).toHaveBeenCalledWith(creationEvent, expect.any(Function))
    announce(freshBatch)
    await flush()
    expect(printed).not.toHaveBeenCalled()
    const second = renderHook((props: Selection) => useObserver(props), { initialProps: { stationId: grill.id, printed, failed: never() } })
    await flush()
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedListUrl])
    await subscription().poll()
    expect(printed).not.toHaveBeenCalled()
    // Work created after the reload is offered once the snapshot carries it.
    await subscription().poll()
    expect(printed.mock.calls.map(row => [row[0], row[4]?.portionId])).toEqual([[freshBatch, grill.portion]])
    second.unmount()
  })

  it('reads nothing while it is disabled', async () => {
    const printed = candidate()
    const fetcher = snapshots([routed()])
    const view = renderHook((props: Selection) => useObserver(props), {
      initialProps: { enabled: false, stationId: grill.id, printed, failed: never() },
    })
    await flush()
    expect(fetcher).not.toHaveBeenCalled()
    expect(subscription().options.enabled).toBe(false)
    announce(mixed)
    await flush()
    expect(fetcher).not.toHaveBeenCalled()
    view.rerender({ enabled: true, stationId: grill.id, printed, failed: never() })
    await flush()
    expect(readsOf(fetcher)).toEqual([scopedListUrl])
    view.unmount()
  })
})
describe('useKitchenTicket prints and claims each station portion on its own', () => {
  const solo = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a04'
  const scopedRead = (id: string, stationId: string) => ordersUrl + '/' + id + '?branchId=' + branchId + '&stationId=' + stationId
  type PrinterProps = { stationId?: string; failed: Failure }
  /** The wiring of `KitchenAutoPrintToggle`: the observer hands every candidate to `useKitchenTicket`. */
  function useStationPrinter({ stationId, failed }: PrinterProps) {
    const ticket = useKitchenTicket()
    useKitchenAutoPrint('printer', branchId, true, (id, baseline, scope, current, target) => ticket({
      tenantId, branchId, screen: 'pos', id, baseline, scope, current, cashierPaper: '80mm', automatic: true,
      stationId: target?.stationId ?? stationId, portionId: target?.portionId, scopeStationId: stationId,
    }), failed, () => undefined, stationId)
    return ticket
  }
  type Ticket = ReturnType<typeof useStationPrinter>
  function mount(stationId?: string) {
    const failed = never()
    const view = renderHook((props: PrinterProps) => useStationPrinter(props), { initialProps: { stationId, failed }, wrapper: scoped })
    return { view, failed }
  }
  const announce = (id: string) => window.dispatchEvent(new CustomEvent(creationEvent, { detail: id }))
  /** A kitchen where every active list is empty and a station read answers with its portion alone. */
  function stationKitchen(answer: (id: string, stationId: string | null) => Answer, claim?: Server['claim']) {
    return kitchen({ list: () => ({ body: [] }), detail: answer, claim })
  }
  const grillRead = (patch: Partial<TicketDetail> = {}): ObjectAnswer => ({ body: detail(mixed, [portion(grill)], patch) })
  const drinksRead = (patch: Partial<TicketDetail> = {}): Answer => ({ body: detail(mixed, [portion(drinks)], patch) })
  const mixedRead = (): Answer => ({ body: detail(mixed, [portion(grill), portion(drinks)]) })
  const claimOf = (station: { id: string; portion: string }): Answer => ({ body: { copy: false, stationId: station.id, portionId: station.portion } })
  const empty = { version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: [] } as const

  it('expands one creation notification into a Drinks original and a Grill original, each read fresh, reserved and claimed alone', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((id, stationId) => {
      if (id !== mixed) return 404
      if (stationId === null) return mixedRead()
      return stationId === grill.id ? grillRead() : drinksRead()
    }, (_body, count) => (count === 0 ? claimOf(drinks) : claimOf(grill)))
    const { failed } = mount()
    await flush()
    announce(mixed)
    await flush()
    expect(failed).not.toHaveBeenCalled()
    expect(readsOf(fetcher)).toEqual([snapshotUrl, ordersUrl + '/' + mixed,
      scopedRead(mixed, drinks.id), scopedRead(mixed, drinks.id), scopedRead(mixed, grill.id), scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([
      { url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: drinks.id, automatic: true, expectedUpdatedAt: '2026-12-14T10:00:02.000Z' } },
      { url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: grill.id, automatic: true, expectedUpdatedAt: '2026-12-14T10:00:02.000Z' } },
    ])
    expectStationPaper(0, 'Kitchen ticket · Drinks', 'Drinks', 'Mint Lemonade', 'Mixed Grill', false, true)
    expectStationPaper(1, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', false, true)
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [drinks.portion, grill.portion] })
    // The same notification again: both portions are reserved here, so nothing is read again or printed again.
    announce(mixed)
    await flush()
    expect(readsOf(fetcher)).toHaveLength(7)
    expect(posts(fetcher)).toHaveLength(2)
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(2)
    expect(failed).not.toHaveBeenCalled()
  })

  it('expands a creation that the realtime layer reports the same way', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((id, stationId) => {
      if (id !== solo) return 404
      if (stationId === null) return { body: detail(solo, [portion(drinks)]) }
      return { body: detail(solo, [portion(drinks)]) }
    }, () => claimOf(drinks))
    const { view } = mount()
    await flush()
    const call = jest.mocked(useRealtimeData).mock.calls.at(-1)
    if (!call) throw new Error('useKitchenAutoPrint did not subscribe')
    call[1].onKitchenCreation?.({ type: 'kitchen-order', action: 'created', id: solo, timestamp: Date.now() })
    await flush()
    expect(readsOf(fetcher)).toEqual([snapshotUrl, ordersUrl + '/' + solo, scopedRead(solo, drinks.id), scopedRead(solo, drinks.id)])
    expectStationPaper(0, 'Kitchen ticket · Drinks', 'Drinks', 'Mint Lemonade', 'Mixed Grill', false, true)
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [drinks.portion] })
    view.unmount()
  })

  it('suppresses a creation for a batch without the selected station on a 404, without a failure', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen(() => 404)
    const { view, failed } = mount(grill.id)
    await flush()
    announce(solo)
    await flush()
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(solo, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    view.unmount()
  })

  it.each([401, 403, 500])('fails visibly when the station read of the batch is refused with %s', async status => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === null ? mixedRead() : status))
    const { view, failed } = mount(grill.id)
    await flush()
    announce(mixed)
    await flush()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(failed.mock.calls[0][0]).toEqual(new Error('Unavailable batch'))
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    view.unmount()
  })

  it('fails closed when the detail read comes back under another scope, and prints by hand all the same', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === null ? mixedRead()
      : { ...grillRead(), headers: { 'X-Kitchen-Scope': 'scope-kitchen-b' } }))
    const { view, failed } = mount(grill.id)
    await flush()
    announce(mixed)
    await flush()
    expect(failed.mock.calls[0][0]).toEqual(new Error('Unavailable batch'))
    expect(posts(fetcher)).toEqual([])
    // A manual print carries no scope to compare with; without a baseline it is a COPY.
    await view.result.current({ id: mixed, branchId, screen: 'pos', current: () => true, cashierPaper: '80mm', stationId: grill.id, portionId: grill.portion })
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    const [title, html, , , automatic] = jest.mocked(printPrepared).mock.calls[0]
    expect([title, automatic]).toEqual(['Kitchen ticket · Grill', undefined])
    expect(html).toContain('<strong>COPY</strong>')
    expect(posts(fetcher)).toHaveLength(1)
    view.unmount()
  })

  /** The candidate the observer hands over for Grill once the portion is chosen: no first read. */
  const grillCandidate: Parameters<Ticket>[0] = { tenantId, branchId, screen: 'pos', id: mixed, current: () => true, baseline: BOUNDARY,
    scope: SCOPE, automatic: true, cashierPaper: '80mm', stationId: grill.id, portionId: grill.portion, scopeStationId: grill.id }
  /** The same ticket by hand, under a baseline that lets an original through. */
  const grillByHand: Parameters<Ticket>[0] = { id: mixed, branchId, screen: 'pos', current: () => true, baseline: BOUNDARY,
    cashierPaper: '80mm', stationId: grill.id, portionId: grill.portion }

  it('reserves the chosen portion before it claims the original, on two fresh reads', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404), () => {
      // The reservation is on this device before the server is asked.
      expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [grill.portion] })
      return claimOf(grill)
    })
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id), scopedRead(mixed, grill.id)])
    expect(posts(fetcher).map(post => post.body)).toEqual([
      { branchId, screen: 'cashier', stationId: grill.id, automatic: true, expectedUpdatedAt: '2026-12-14T10:00:02.000Z' },
    ])
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', false, true)
    view.unmount()
  })

  const stale: Array<[string, (source: TicketDetail) => TicketDetail]> = [
    ['printed in the meantime', source => ({ ...source, printedAt: '2026-12-14T10:03:00.000Z' })],
    ['waiting for an offline delivery', source => ({ ...source, portions: [{ ...source.portions[0], deliveryRequired: true }] })],
    ['uncertain offline and not dispatched', source => ({ ...source, portions: [{ ...source.portions[0], handoffState: 'uncertain', dispatchedAt: null }] })],
    ['departed', source => ({ ...source, leftScreenAt: '2026-12-14T10:05:00.000Z' })],
    ['no longer active', source => ({ ...source, active: false })],
    ['historical', source => ({ ...source, historical: true })],
    ['created before the baseline', source => ({ ...source, createdAt: '2026-12-14T09:00:00.000Z' })],
    ['stamped at an unreadable time', source => ({ ...source, updatedAt: 'not-a-date' })],
    ['served in full', source => ({ ...source, printItems: source.printItems.map(line => ({ ...line, status: 'served' })) })],
    ['without a batch number', source => ({ ...source, batchNo: null })],
  ]
  it.each(stale)('prints and reserves nothing once the fresh read says the portion is %s', async (_case, patch) => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead(patch(detail(mixed, [portion(grill)]))) : 404))
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    view.unmount()
  })

  it('prints and reserves nothing when the station read answers for another batch', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? { body: detail(solo, [portion(grill)]) } : 404))
    const { view, failed } = mount(grill.id)
    await flush()
    await expect(view.result.current(grillCandidate)).rejects.toThrow('Wrong batch')
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    // The observer reports the refusal of the same read, and nothing of it reaches paper.
    announce(mixed)
    await flush()
    expect(failed.mock.calls.map(call => (call[0] as Error).message)).toEqual(['Wrong batch'])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    view.unmount()
  })

  const otherPortion = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a99'
  // [what the station read answers with, its portions, the work it carries with them]
  const foreign: Array<[string, Portion[], TicketDetail['printItems']]> = [
    ['the portion of another station', [portion(drinks)], detail(mixed, [portion(drinks)]).printItems],
    ['another portion of the station, with the work moved to it', [portion(grill, { id: otherPortion })], [{ ...grillLine, stationPortionId: otherPortion }]],
  ]
  it.each(foreign)('prints and reserves nothing when the station read answers with %s instead of the portion it was asked for', async (_case, portions, lines) => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? { body: detail(mixed, portions, { printItems: lines }) } : 404))
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    // By hand the answer is refused as well: the paper must be the portion the operator chose.
    await expect(view.result.current(grillByHand)).rejects.toThrow('Unavailable batch')
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id), scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    view.unmount()
  })

  // Only work that is new and that this device never reserved is an original by hand: the boundary and the
  // reservation are each enough on their own to make the paper a COPY (AC-095).
  const manualEvidence: Array<[string, string, string, string[], boolean]> = [
    ['an original', 'is new work that this device never reserved', created, [], false],
    ['a COPY', 'is new work that this device reserved', created, [grill.portion], true],
    ['a COPY', 'existed at the baseline, although this device reserved nothing', stamp, [], true],
    ['a COPY', 'existed before the baseline, although this device reserved nothing', '2026-12-14T09:59:00.000Z', [], true],
  ]
  it.each(manualEvidence)('prints by hand as %s a portion that %s', async (_paper, _case, createdAt, reserved, copy) => {
    lockHub()
    stored(reserved)
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead({ createdAt }) : 404), () => claimOf(grill))
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillByHand)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', copy, undefined)
    expect(posts(fetcher)).toEqual([{ url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: grill.id } }])
    // Whatever the paper said, the claim reserves the portion on this device: the next repeat is a COPY.
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [grill.portion] })
    view.unmount()
  })

  it('does not invoke the browser when the server says the automatic claim repeats an earlier original', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404),
      () => ({ body: { copy: true, stationId: grill.id, portionId: grill.portion } }))
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    expect(posts(fetcher)).toHaveLength(1)
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [grill.portion] })
    view.unmount()
  })

  it('throws DeviceStorageError before any request when Web Locks are missing, and still prints by hand as a COPY', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, writable: true, value: undefined })
    const state = stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404), () => claimOf(grill))
    const { view, failed } = mount(grill.id)
    await flush()
    const before = fetcher.mock.calls.length
    await expect(view.result.current(grillCandidate)).rejects.toBeInstanceOf(DeviceStorageError)
    expect(fetcher).toHaveBeenCalledTimes(before)
    announce(mixed)
    await flush()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(failed.mock.calls[0][0]).toBeInstanceOf(DeviceStorageError)
    expect(fetcher).toHaveBeenCalledTimes(before)
    expect(localStorage.getItem(v2)).toBe(JSON.stringify(state))
    // By hand there is no coordination to need: the ticket prints, conservatively a COPY, and the state stays.
    await view.result.current(grillByHand)
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    expect(jest.mocked(printPrepared).mock.calls[0].slice(0, 2)).toEqual(['Kitchen ticket · Grill', expect.stringContaining('<strong>COPY</strong>')])
    expect(localStorage.getItem(v2)).toBe(JSON.stringify(state))
    view.unmount()
  })

  it('refuses an automatic print when the lock cannot be taken, without a reservation or a claim, and prints by hand as a COPY', async () => {
    // Web Locks exist, but the browser does not let this screen take the lock.
    Object.defineProperty(navigator, 'locks', {
      configurable: true, writable: true, value: { request: () => Promise.reject(new Error('The document is not fully active')) },
    })
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404), () => claimOf(grill))
    const { view } = mount(grill.id)
    await flush()
    await expect(view.result.current(grillCandidate)).rejects.toBeInstanceOf(DeviceStorageError)
    // The document was read before the lock was asked for; nothing followed it.
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    // By hand the lock is not needed: the ticket prints without coordination, conservatively a COPY.
    await view.result.current(grillByHand)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', true, undefined)
    expect(posts(fetcher)).toEqual([{ url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: grill.id } }])
    view.unmount()
  })

  it('refuses an automatic print, before any request, while the station state of this device cannot be read, and prints by hand as a COPY', async () => {
    lockHub()
    const raw = JSON.stringify({ version: 2, enabledFor: 'pos', printedBatchIds: [], printedPortionIds: {} })
    localStorage.setItem(v2, raw)
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404))
    const { view, failed } = mount(grill.id)
    await flush()
    const before = fetcher.mock.calls.length
    await expect(view.result.current(grillCandidate)).rejects.toBeInstanceOf(DeviceStorageError)
    expect(fetcher).toHaveBeenCalledTimes(before)
    // A creation names no portion, so its read identifies the portion first; the unreadable state stops what follows.
    announce(mixed)
    await flush()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(failed.mock.calls[0][0]).toBeInstanceOf(DeviceStorageError)
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id)])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(localStorage.getItem(v2)).toBe(raw)
    // By hand the unreadable state neither proves nor forbids an original: the ticket is a COPY, and the state is left alone.
    await view.result.current(grillByHand)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', true, undefined)
    expect(localStorage.getItem(v2)).toBe(raw)
    view.unmount()
  })

  it('returns without a request for a portion this device reserved already', async () => {
    lockHub()
    stored([grill.portion])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404))
    const { view } = mount(grill.id)
    await flush()
    const before = fetcher.mock.calls.length
    await view.result.current(grillCandidate)
    expect(fetcher).toHaveBeenCalledTimes(before)
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    view.unmount()
  })

  it('keeps the reservation when the claim response is lost (AC-116): nothing repeats automatically, the repeat by hand is a COPY, and Drinks keeps its original', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((id, stationId) => {
      if (id !== mixed || stationId === null) return 404
      return stationId === grill.id ? grillRead() : drinksRead()
    }, (_body, count) => {
      if (count === 0) throw new TypeError('Failed to fetch')
      return count === 1 ? { body: { copy: true, stationId: grill.id, portionId: grill.portion } } : claimOf(drinks)
    })
    const { view, failed } = mount(grill.id)
    await flush()
    announce(mixed)
    await flush()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(failed.mock.calls[0][0]).toEqual(new TypeError('Failed to fetch'))
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [grill.portion] })
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    // No automatic repeat: the notification names no portion, so one read identifies it; then the reservation
    // of this device stops the candidate before a second claim or a second invocation.
    announce(mixed)
    await flush()
    expect(readsOf(fetcher)).toHaveLength(4)
    expect(posts(fetcher)).toHaveLength(1)
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledTimes(1)
    // The operator asks for Grill again by hand: a COPY.
    await view.result.current(grillByHand)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', true, undefined)
    // The sibling station was not touched by the loss of Grill's response: its original is still its own.
    await view.result.current({ ...grillCandidate, stationId: drinks.id, portionId: drinks.portion })
    expectStationPaper(1, 'Kitchen ticket · Drinks', 'Drinks', 'Mint Lemonade', 'Mixed Grill', false, true)
    expect(posts(fetcher).map(post => [post.body.stationId, post.body.automatic])).toEqual([[grill.id, true], [grill.id, undefined], [drinks.id, true]])
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [grill.portion, drinks.portion] })
    view.unmount()
  })

  it.each([409, 500])('releases only the reservation of the portion whose claim was refused with %s, so that a retry is clean', async status => {
    lockHub()
    stored([drinks.portion])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404),
      (_body, count) => (count === 0 ? status : claimOf(grill)))
    const { view } = mount(grill.id)
    await flush()
    await expect(view.result.current(grillCandidate)).rejects.toMatchObject({ message: 'Print request refused', status })
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [drinks.portion] })
    await view.result.current(grillCandidate)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', false, true)
    expect(posts(fetcher)).toHaveLength(2)
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [drinks.portion, grill.portion] })
    view.unmount()
  })

  it('keeps the reservation when the claim answer is not definite', async () => {
    lockHub()
    stored([drinks.portion])
    stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404), () => ({ body: { copy: 'yes' } }))
    const { view } = mount(grill.id)
    await flush()
    await expect(view.result.current(grillCandidate)).rejects.toThrow('Print request failed')
    expect(readStationDevice(tenantId, branchId)).toEqual({ ...empty, printedPortionIds: [drinks.portion, grill.portion] })
    view.unmount()
  })

  it('leaves the legacy evidence as it was when a claim is refused on a device that only knew the legacy state', async () => {
    lockHub()
    const legacy = { enabledFor: 'pos', printedBatchIds: [freshBatch] }
    localStorage.setItem(v1, JSON.stringify(legacy))
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead() : 404),
      (_body, count) => (count === 0 ? 409 : claimOf(grill)))
    const { view } = mount(grill.id)
    await flush()
    await expect(view.result.current(grillCandidate)).rejects.toMatchObject({ status: 409 })
    expect(localStorage.getItem(v2)).toBeNull()
    expect(readDevice(v1)).toEqual(legacy)
    // The retry carries the legacy batch evidence into the station state.
    await view.result.current(grillCandidate)
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    expect(posts(fetcher)).toHaveLength(2)
    expect(readStationDevice(tenantId, branchId)).toEqual({ version: 2, enabledFor: 'pos', printedBatchIds: [freshBatch], printedPortionIds: [grill.portion] })
    view.unmount()
  })

  it('leaves a portion of another output mode alone for automation, and refuses it by hand', async () => {
    lockHub()
    stored([])
    const fetcher = stationKitchen((_id, stationId) => (stationId === grill.id ? grillRead({ outputMode: { kitchen: 'kds' } }) : 404))
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(empty)
    await expect(view.result.current(grillByHand)).rejects.toThrow('Location changed')
    view.unmount()
  })

  // ---- a full history (1024 entries) makes room for a portion only with proof of departure ----
  const departed = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a21'
  const offline = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a22'
  const fillers = Array.from({ length: 1024 }, () => crypto.randomUUID())
  /** A history of exactly 1024 reserved portions: the given head, then unknown portions. */
  const fullHistory = (head: string[]) => stored([...head, ...fillers.slice(0, 1024 - head.length)])
  const activeList = ordersUrl + '?activeOnly=true&sortOrder=asc&branchId=' + branchId
  const deliveryList = ordersUrl + '?offlineDeliveryRequired=true&branchId=' + branchId
  const activeRows = [{ id: mixed, branchId, portions: [{ id: drinks.portion, stationId: drinks.id }, { id: departed, stationId: grill.id, leftScreenAt: '2026-12-14T10:05:00.000Z' }] }]
  const deliveryRows = [{ id: freshBatch, branchId, portions: [{ id: offline, stationId: drinks.id, deliveryRequired: true, leftScreenAt: '2026-12-14T10:05:00.000Z' }] }]
  /** A kitchen that answers the two lists a full history makes it read; a station read answers with its portion alone. */
  const prunable = (active: Answer, delivery: Answer) => kitchen({
    list: query => (query.get('offlineDeliveryRequired') ? delivery : active),
    detail: (_id, stationId) => (stationId === grill.id ? grillRead() : 404),
  })

  it('makes room in a full history for a new portion by pruning the departed one, never the active sibling (plan.md 13.3)', async () => {
    lockHub()
    fullHistory([drinks.portion, departed])
    // Grill of this batch left the screen while Drinks is still active; another branch lists its own departed portion.
    const fetcher = prunable({ body: [...activeRows,
      { id: mixed, branchId: 'a1b2c3d4-0000-4000-8000-000000000009', portions: [{ id: departed, stationId: grill.id }] },
    ] }, { body: [] })
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    const ids = readStationDevice(tenantId, branchId).printedPortionIds
    expect(ids).toHaveLength(1024)
    expect(ids).toEqual([drinks.portion, ...fillers.slice(0, 1022), grill.portion])
    expect(readsOf(fetcher).slice(-4)).toEqual([scopedRead(mixed, grill.id), scopedRead(mixed, grill.id), activeList, deliveryList])
    expect(posts(fetcher)).toHaveLength(1)
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('never prunes a portion that still waits for its offline delivery', async () => {
    lockHub()
    fullHistory([offline, departed])
    const fetcher = prunable({ body: [] }, { body: deliveryRows })
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    // Only the offline delivery list vouches for the unresolved delivery; it is read, and the portion is kept.
    expect(readsOf(fetcher).slice(-2)).toEqual([activeList, deliveryList])
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual([offline, ...fillers.slice(0, 1022), grill.portion])
    view.unmount()
  })

  it('asks both lists once for a full history, whatever number of entries it has to check', async () => {
    lockHub()
    fullHistory([drinks.portion, departed])
    const fetcher = prunable({ body: activeRows }, { body: [] })
    const { view } = mount(grill.id)
    await flush()
    await view.result.current(grillCandidate)
    expect(readsOf(fetcher).filter(url => url === activeList || url === deliveryList)).toEqual([activeList, deliveryList])
    view.unmount()
  })

  it('fails closed, and changes nothing, when every entry of a full history is still live', async () => {
    lockHub()
    const live = [drinks.portion, offline, ...fillers.slice(0, 1022)]
    const full = fullHistory(live)
    const fetcher = prunable({ body: [{ id: mixed, branchId, portions: live.map(id => ({ id, stationId: drinks.id })) }] }, { body: [] })
    const { view } = mount(grill.id)
    await flush()
    await expect(view.result.current(grillCandidate)).rejects.toBeInstanceOf(DeviceStorageError)
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(full)
    view.unmount()
  })

  const unreadable: Array<[string, string, Answer]> = [
    ['active list is refused with 500', 'activeOnly', 500],
    ['offline delivery list is refused with 500', 'offlineDeliveryRequired', 500],
    ['active list answers with an object', 'activeOnly', { body: { error: 'Failed to fetch kitchen orders' } }],
    ['offline delivery list answers with an object', 'offlineDeliveryRequired', { body: { error: 'Failed to fetch kitchen orders' } }],
  ]
  it.each(unreadable)('fails closed when a full history needs pruning and the %s', async (_case, failing, answer) => {
    lockHub()
    const full = fullHistory([drinks.portion, departed])
    const fetcher = prunable(failing === 'activeOnly' ? answer : { body: activeRows }, failing === 'offlineDeliveryRequired' ? answer : { body: [] })
    const { view } = mount(grill.id)
    await flush()
    // Automatic: an unreadable history proves no departure, so there is no reservation, no claim and no paper.
    await expect(view.result.current(grillCandidate)).rejects.toBeInstanceOf(DeviceStorageError)
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(full)
    // By hand: the ticket still reaches the printer, conservatively a COPY, and the history stays as it was.
    await view.result.current(grillByHand)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', true, undefined)
    expect(posts(fetcher)).toEqual([{ url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: grill.id } }])
    expect(readStationDevice(tenantId, branchId)).toEqual(full)
    view.unmount()
  })

  // ---- a read may answer under a scope of its own: what counts is that it keeps that scope ----
  const UNFILTERED = 'scope-unfiltered'
  const scopeOf = (scope: string): Record<string, string> => ({ 'X-Kitchen-Scope': scope })
  const grillUnder = (scope: string): ObjectAnswer => ({ ...grillRead(), headers: scopeOf(scope) })
  const drinksUnder = (scope: string): ObjectAnswer => ({ body: detail(mixed, [portion(drinks)]), headers: scopeOf(scope) })
  /** The two lists a full history reads, both under the scope of the branch. */
  const branchLists = (query: URLSearchParams): Answer => ({ body: query.get('offlineDeliveryRequired') ? [] : activeRows, headers: scopeOf('scope-branch') })
  /**
   * A kitchen for an observer that prints for every station. The list of the observer and the whole batch answer under
   * the scope of every station, a station read under the scope of that station, and the two lists of a full history
   * under the scope of the branch: each is a scope of its own, and each stays the same on every read. `station` replaces
   * what the read of a station answers, by station and by read.
   */
  function everyStationKitchen(station: Record<string, (read: number) => Answer> = {}, lists: (query: URLSearchParams) => Answer = branchLists) {
    return kitchen({
      list: query => (query.has('branchId') ? lists(query) : { body: [], headers: scopeOf(UNFILTERED) }),
      detail: (id, stationId, read) => {
        if (id !== mixed) return 404
        if (stationId === null) return { body: detail(mixed, [portion(grill), portion(drinks)]), headers: scopeOf(UNFILTERED) }
        if (station[stationId]) return station[stationId](read)
        return stationId === grill.id ? grillUnder('scope-grill') : drinksUnder('scope-drinks')
      },
    })
  }
  /** The candidate of an observer that prints for every station, before a portion is chosen: the whole batch is read once. */
  const everyStation: Parameters<Ticket>[0] = { tenantId, branchId, screen: 'pos', id: mixed, current: () => true, baseline: BOUNDARY,
    scope: UNFILTERED, automatic: true, cashierPaper: '80mm' }
  /** The same candidate once the Grill portion is chosen: the observer has no station of its own, so there is no first read. */
  const unscopedGrill: Parameters<Ticket>[0] = { ...everyStation, stationId: grill.id, portionId: grill.portion }

  it('prints the original of a station under scopes that differ by what was read and stay the same on every read of it', async () => {
    lockHub()
    fullHistory([drinks.portion, departed])
    const fetcher = everyStationKitchen()
    const { view } = mount()
    await flush()
    await view.result.current(everyStation)
    // The whole batch was read once. Drinks is reserved on this device, so its station is not read again; Grill is read twice.
    expect(readsOf(fetcher)).toEqual([snapshotUrl, ordersUrl + '/' + mixed, scopedRead(mixed, grill.id), scopedRead(mixed, grill.id),
      activeList, deliveryList])
    expect(posts(fetcher)).toEqual([
      { url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: grill.id, automatic: true, expectedUpdatedAt: '2026-12-14T10:00:02.000Z' } },
    ])
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', false, true)
    // The lists of the branch vouch for the sibling that is still on the screen and against the portion that left it:
    // the first keeps its place, the second makes room for Grill.
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual([drinks.portion, ...fillers.slice(0, 1022), grill.portion])
    view.unmount()
  })

  it('prints the original of each station under the scope of its own station, read twice under it, when the history has to make room for both', async () => {
    lockHub()
    fullHistory([departed])
    const fetcher = everyStationKitchen()
    const { view } = mount()
    await flush()
    await view.result.current(everyStation)
    // Each station is read twice under its own scope, and each makes room with the lists of the branch, which keep theirs.
    expect(readsOf(fetcher)).toEqual([snapshotUrl, ordersUrl + '/' + mixed,
      scopedRead(mixed, drinks.id), scopedRead(mixed, drinks.id), activeList, deliveryList,
      scopedRead(mixed, grill.id), scopedRead(mixed, grill.id), activeList, deliveryList])
    expect(posts(fetcher).map(post => post.body.stationId)).toEqual([drinks.id, grill.id])
    expectStationPaper(0, 'Kitchen ticket · Drinks', 'Drinks', 'Mint Lemonade', 'Mixed Grill', false, true)
    expectStationPaper(1, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', false, true)
    // The portion that left the screen made room for Drinks; the lists vouch for nothing of the first unknown one,
    // which made room for Grill.
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual([...fillers.slice(1, 1023), drinks.portion, grill.portion])
    view.unmount()
  })

  // [how the second read of the station answers, although the first answered under `scope-grill-a`]
  const drifted: Array<[string, ObjectAnswer]> = [
    ['under another scope', grillUnder('scope-grill-b')],
    ['under an empty scope', { ...grillRead(), headers: { 'X-Kitchen-Scope': '' } }],
    ['without a scope', { ...grillRead(), withoutScope: true }],
  ]
  it.each(drifted)('refuses the automatic print of a station whose read comes back %s the second time: nothing is pruned, reserved, claimed or printed',
    async (_case, second) => {
      lockHub()
      const full = fullHistory([drinks.portion, departed])
      const fetcher = everyStationKitchen({ [grill.id]: (read: number) => (read === 0 ? grillUnder('scope-grill-a') : second) })
      const { view } = mount()
      await flush()
      await expect(view.result.current(unscopedGrill)).rejects.toEqual(new Error('Unavailable batch'))
      // The first read vouched for the scope it answered under. The second read of the same station did not agree with
      // it: that is the work of another scope, refused before the history is even read.
      expect(readsOf(fetcher)).toEqual([snapshotUrl, scopedRead(mixed, grill.id), scopedRead(mixed, grill.id)])
      expect(posts(fetcher)).toEqual([])
      expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
      expect(readStationDevice(tenantId, branchId)).toEqual(full)
      view.unmount()
    })

  // [what makes the two lists of a full history strangers to each other, the active list, the offline delivery list]
  const untrusted: Array<[string, Answer, Answer]> = [
    ['the active list answers under another scope than the offline delivery list', { body: activeRows, headers: scopeOf('scope-branch-a') },
      { body: [], headers: scopeOf('scope-branch-b') }],
    ['the active list answers under an empty scope', { body: activeRows, headers: { 'X-Kitchen-Scope': '' } }, { body: [] }],
    ['the active list answers without a scope', { body: activeRows, withoutScope: true }, { body: [] }],
    ['the offline delivery list answers under an empty scope', { body: activeRows }, { body: [], headers: { 'X-Kitchen-Scope': '' } }],
    ['the offline delivery list answers without a scope', { body: activeRows }, { body: [], withoutScope: true }],
  ]
  it.each(untrusted)('fails closed when a full history needs pruning and %s', async (_case, active, delivery) => {
    lockHub()
    const full = fullHistory([drinks.portion, departed])
    const fetcher = prunable(active, delivery)
    const { view } = mount(grill.id)
    await flush()
    // Automatic: both lists were read, and together they vouch for no single scope, so they prove no departure:
    // no reservation, no claim and no paper.
    await expect(view.result.current(grillCandidate)).rejects.toBeInstanceOf(DeviceStorageError)
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedRead(mixed, grill.id), scopedRead(mixed, grill.id), activeList, deliveryList])
    expect(posts(fetcher)).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(readStationDevice(tenantId, branchId)).toEqual(full)
    // By hand: the ticket still reaches the printer, conservatively a COPY, and the history stays as it was.
    await view.result.current(grillByHand)
    expectStationPaper(0, 'Kitchen ticket · Grill', 'Grill', 'Mixed Grill', 'Mint Lemonade', true, undefined)
    expect(posts(fetcher)).toEqual([{ url: ordersUrl + '/' + mixed + '/print', body: { branchId, screen: 'cashier', stationId: grill.id } }])
    expect(readStationDevice(tenantId, branchId)).toEqual(full)
    view.unmount()
  })
})

describe('KitchenPrintBaseline follows the station selection', () => {
  const listUrl = '/api/kitchen-orders?activeOnly=true&sortOrder=asc'
  const later = '2026-12-14T10:06:00.000Z'
  /** What a screen sees of the boundary: a number once the server time is known, nothing before. */
  function Boundary() {
    const boundary = useContext(PrintBoundary)
    return <output data-testid="boundary">{boundary === undefined ? 'pending' : String(boundary)}</output>
  }
  type Props = { branchId?: string; stationId?: string }
  const tree = (props: Props) => <KitchenPrintBaseline {...props}><Boundary /></KitchenPrintBaseline>
  const shown = () => screen.getByTestId('boundary').textContent
  /** A list read that answers once the test opens its gate. */
  function gate() {
    const held = hold()
    const fetcher = serve(() => held.opened.then(() => reply([])))
    return { ...held, fetcher }
  }
  /** Lets a released read settle inside the act of the test. */
  const settle = async () => { await act(async () => { await flush() }) }

  it.each([
    ['without a branch', {}, listUrl],
    ['for a branch', { branchId }, listUrl + '&branchId=' + branchId],
    ['for one station of a branch', { branchId, stationId: grill.id }, scopedListUrl],
  ] as const)('reads the active list %s once and publishes the server time when it arrives', async (_case, props, url) => {
    const held = gate()
    const view = render(tree(props), { wrapper: scoped })
    await settle()
    expect(shown()).toBe('pending')
    expect(readsOf(held.fetcher)).toEqual([url])
    expect(held.fetcher).toHaveBeenCalledWith(url, { cache: 'no-store' })
    held.release()
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    expect(readsOf(held.fetcher)).toEqual([url])
    view.unmount()
  })

  it('reads again on a change of station and ignores the late answer of the earlier selection', async () => {
    const first = hold()
    const second = hold()
    const fetcher = serve(url => (url.includes(drinks.id) ? second.opened.then(() => reply([]))
      : first.opened.then(() => reply([], 200, { 'X-Server-Time': later }))))
    const view = render(tree({ branchId, stationId: grill.id }), { wrapper: scoped })
    expect(shown()).toBe('pending')
    view.rerender(tree({ branchId, stationId: drinks.id }))
    expect(shown()).toBe('pending')
    expect(readsOf(fetcher)).toEqual([scopedListUrl, listUrl + '&branchId=' + branchId + '&stationId=' + drinks.id])
    first.release()
    await settle()
    // The time of the former selection must not pass for the baseline of the new one.
    expect(shown()).toBe('pending')
    second.release()
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    view.unmount()
  })

  it('reads again on a change of branch, for the same station, and withdraws the boundary of the former branch at once', async () => {
    const other = 'a1b2c3d4-0000-4000-8000-000000000009'
    const fetcher = serve(async url => (url.includes(other) ? reply([]) : reply([], 200, { 'X-Server-Time': later })))
    const view = render(tree({ branchId, stationId: grill.id }), { wrapper: scoped })
    await settle()
    expect(shown()).toBe(String(Date.parse(later)))
    view.rerender(tree({ branchId: other, stationId: grill.id }))
    // The time of the former branch is no evidence for the work of the new one.
    expect(shown()).toBe('pending')
    expect(readsOf(fetcher)).toEqual([scopedListUrl, listUrl + '&branchId=' + other + '&stationId=' + grill.id])
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    view.unmount()
  })

  it('keeps the boundary across a re-render that changes neither the branch nor the station', async () => {
    const fetcher = serve(async () => reply([]))
    const view = render(tree({ branchId, stationId: grill.id }), { wrapper: scoped })
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    view.rerender(tree({ branchId, stationId: grill.id }))
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    expect(readsOf(fetcher)).toEqual([scopedListUrl])
    view.unmount()
  })

  const noEvidence: Array<[string, () => Promise<Response>]> = [
    ['the list read is lost on the network', async () => { throw new TypeError('Failed to fetch') }],
    ['the list is refused with 500 although it carries a server time', async () => reply({ error: 'refused' }, 500)],
    ['the list is refused with 401 although it carries a server time', async () => reply({ error: 'refused' }, 401)],
    ['the list comes without a server time', async () => ({ ...reply([]), headers: new Headers() }) as Response],
    ['the server time is unreadable', async () => reply([], 200, { 'X-Server-Time': 'not-a-date' })],
    ['the server time is empty', async () => reply([], 200, { 'X-Server-Time': '' })],
  ]
  // Without a boundary a ticket by hand is a COPY: the screen fails closed, never in favour of a second original.
  it.each(noEvidence)('stays without a boundary when %s', async (_case, answer) => {
    const fetcher = serve(answer)
    const view = render(tree({ branchId, stationId: grill.id }), { wrapper: scoped })
    await settle()
    expect(shown()).toBe('pending')
    expect(readsOf(fetcher)).toEqual([scopedListUrl])
    view.unmount()
  })

  it('reads for the register screen of a restaurant', async () => {
    const fetcher = serve(async () => reply([]))
    const view = render(<KitchenPrintBaseline register branchId={branchId}><Boundary /></KitchenPrintBaseline>, { wrapper: scoped })
    await settle()
    expect(readsOf(fetcher)).toEqual([listUrl + '&branchId=' + branchId])
    expect(shown()).toBe(String(BOUNDARY))
    view.unmount()
  })

  // Each screen is made inside its test: an element written in an array literal needs a `key` for the linter.
  const blocked: Array<[string, () => ReactNode, boolean]> = [
    ['outside a company', () => tree({ branchId, stationId: grill.id }), false],
    ['that may not read the list', () => <KitchenPrintBaseline branchId={branchId} stationId={grill.id} mayRead={false}><Boundary /></KitchenPrintBaseline>, true],
    ['of a register whose company is not a restaurant', () => <CompanyContextProvider value={{ ...company, businessType: 'retail' }}>
      <KitchenPrintBaseline register branchId={branchId}><Boundary /></KitchenPrintBaseline>
    </CompanyContextProvider>, true],
  ]
  it.each(blocked)('reads nothing on a screen %s', async (_case, makeElement, inCompany) => {
    const fetcher = serve(async () => reply([]))
    const view = render(makeElement(), inCompany ? { wrapper: scoped } : undefined)
    await settle()
    expect(shown()).toBe('pending')
    expect(fetcher).not.toHaveBeenCalled()
    view.unmount()
  })

  it('reads again on a change of company, for the same branch and station, and withdraws the boundary of the former company at once', async () => {
    const other: CompanyContext = { ...company, tenantId: 'a1b2c3d4-0000-4000-8000-000000000009', role: 'cashier' }
    const first = hold()
    const second = hold()
    // Both reads ask for the same list; the first answer belongs to the former company.
    let reads = 0
    const fetcher = serve(() => {
      const read = reads++
      return (read === 0 ? first : second).opened.then(() => reply([], 200, { 'X-Server-Time': read === 0 ? later : stamp }))
    })
    // The company is part of the tree, so that a re-render moves the screen without remounting it.
    const screenOf = (value: CompanyContext) => <CompanyContextProvider value={value}>{tree({ branchId, stationId: grill.id })}</CompanyContextProvider>
    const view = render(screenOf(company))
    first.release()
    await settle()
    expect(shown()).toBe(String(Date.parse(later)))
    view.rerender(screenOf(other))
    expect(shown()).toBe('pending')
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedListUrl])
    second.release()
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    view.unmount()
  })

  it('withdraws the boundary while the screen may not read the list, and ignores what the earlier permission read', async () => {
    const first = hold()
    const second = hold()
    const gates = [first, second]
    let reads = 0
    const fetcher = serve(() => {
      const read = reads++
      return gates[Math.min(read, 1)].opened.then(() => reply([], 200, { 'X-Server-Time': read === 0 ? later : stamp }))
    })
    const screenOf = (mayRead: boolean) => <KitchenPrintBaseline branchId={branchId} stationId={grill.id} mayRead={mayRead}><Boundary /></KitchenPrintBaseline>
    const view = render(screenOf(true), { wrapper: scoped })
    await settle()
    view.rerender(screenOf(false))
    view.rerender(screenOf(true))
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedListUrl])
    // The permission came back while the read it withdrew is still out there: that answer vouches for nothing.
    first.release()
    await settle()
    expect(shown()).toBe('pending')
    second.release()
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    // Without the permission the screen publishes no boundary: a ticket by hand is a COPY.
    view.rerender(screenOf(false))
    expect(shown()).toBe('pending')
    await settle()
    expect(readsOf(fetcher)).toHaveLength(2)
    view.unmount()
  })

  it('publishes only the time of the read that the returned permission asked for, never that of the permission that went', async () => {
    const first = hold()
    const second = hold()
    const gates = [first, second]
    let reads = 0
    const fetcher = serve(() => {
      const read = reads++
      return gates[Math.min(read, 1)].opened.then(() => reply([], 200, { 'X-Server-Time': read === 0 ? later : stamp }))
    })
    const screenOf = (mayRead: boolean) => <KitchenPrintBaseline branchId={branchId} stationId={grill.id} mayRead={mayRead}><Boundary /></KitchenPrintBaseline>
    const view = render(screenOf(true), { wrapper: scoped })
    // The permission is there, its read answered, and the screen publishes that time.
    first.release()
    await settle()
    expect(shown()).toBe(String(Date.parse(later)))
    // The permission goes: the boundary goes with it.
    view.rerender(screenOf(false))
    expect(shown()).toBe('pending')
    // The permission is back while the read it asked for is still out there. The time of the permission that went is
    // no evidence for the work of this one: the screen stays without a boundary until the new read answers.
    view.rerender(screenOf(true))
    expect(readsOf(fetcher)).toEqual([scopedListUrl, scopedListUrl])
    expect(shown()).toBe('pending')
    // Everything that was on its way has landed; only the second read is still out there.
    await settle()
    expect(shown()).toBe('pending')
    second.release()
    await settle()
    expect(shown()).toBe(String(BOUNDARY))
    view.unmount()
  })

  it('ignores an answer that arrives after the screen went away', async () => {
    const held = gate()
    const view = render(tree({ branchId, stationId: grill.id }), { wrapper: scoped })
    view.unmount()
    held.release()
    await settle()
    expect(readsOf(held.fetcher)).toEqual([scopedListUrl])
  })
})
