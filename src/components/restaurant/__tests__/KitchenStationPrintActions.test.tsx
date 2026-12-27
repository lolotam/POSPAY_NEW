// T109 — Station 5.5 (022-kitchen-stations), phase 11 / US9, slice 5B. The print actions of a
// batch that the routing split between stations, on every screen that prints it.
//
// AC-091 / FR-097: a screen offers connected printing only for its output mode. AC-092, AC-093,
// FR-098, FR-099 and FR-103: the cashier prints one document per station and claims each
// original on its own; the station is identified before anything is printed. AC-095 and FR-102:
// a repeat is COPY, and the station that has not printed keeps its first original. AC-096: a
// VOID names its station and prints without a claim. plan.md 13.2: a destination that fails
// never turns the original of its sibling into another original. plan.md 13.4 and AC-118: the
// offline register ticket chooses one station, reserves it before it prints, and every target
// measures 44 × 44 px in both reading directions.
//
// Nothing reaches a server or a printer: `fetch`, `navigator.locks`, `window.open` and
// `localStorage` are replaced per test and restored in `afterEach`. The jsdom environment of
// Jest has no fetch API (`Response` is undefined), so every answer is an object with what the
// components read.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import type { AppLocale } from '@/i18n/config'
import { creationEvent, snapshotUrl } from '@/hooks/useKitchenAutoPrint'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { OfflineTicket } from '@/components/pos/OfflineTicket'
import { renderWithIntl } from '@/test-utils/intl'
import { printPrepared } from '@/lib/print/browser-document'
import { deviceKey, readStationDevice, stationDeviceKey } from '@/lib/print/device-print-state'
import type { KitchenOutput } from '@/lib/print/output-mode'
import type { DisplayBatch } from '@/lib/pos/offline/documents'
import type { Handoff, History, LocalStationItem, LocalStationPortion } from '@/lib/pos/offline/station-receipts'
import { PrintBoundary } from '../KitchenPrintBaseline'
import { KitchenAutoPrintToggle } from '../KitchenAutoPrintToggle'
import { KitchenHistory, KitchenPrintActions, OrderPrintActions } from '../KitchenPrintActions'
import arPrint from '../../../../messages/ar/print.json'
import arRestaurant from '../../../../messages/ar/restaurant.json'
import enPrint from '../../../../messages/en/print.json'
import enRestaurant from '../../../../messages/en/restaurant.json'

jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/lib/print/browser-document', () => ({ printPrepared: jest.fn() }))

const LOCALES = ['en', 'ar'] as const
const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/
const PRICE = /\d+\.\d{3}|KWD/
const ARABIC = /[\u0600-\u06FF]/
// Identifiers keep the shape of a UUID: the print state refuses anything else.
const tenantId = 'a1b2c3d4-0000-4000-8000-000000000001'
const branchId = 'a1b2c3d4-0000-4000-8000-000000000002'
const grill = { id: '11111111-1111-4111-8111-111111111111', portion: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a11', name: 'Grill', nameAr: 'الشواية' }
const drinks = { id: '22222222-2222-4222-8222-222222222222', portion: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a12', name: 'Drinks', nameAr: 'المشروبات' }
const batchId = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a01'
const orderNo = 'RO-000211'
const created = '2026-12-14T10:00:01.000Z'
/** A server time before the batch was created: under this boundary a first print is an original. */
const earlier = Date.parse('2026-12-14T09:00:00.000Z')
const stamp = '2026-12-14T10:00:00.000Z'
const SCOPE = 'scope-kitchen-a'
const ordersUrl = '/api/kitchen-orders'
const detailUrl = ordersUrl + '/' + batchId
const settingsUrl = '/api/print-settings'
const scopedRead = (stationId: string) => detailUrl + '?branchId=' + branchId + '&stationId=' + stationId
/** What the automatic printing reads for its baseline: the branch and the station, when one is selected. */
const baselineUrl = (stationId?: string) => (stationId ? snapshotUrl + '&branchId=' + branchId + '&stationId=' + stationId : snapshotUrl)
const company: CompanyContext = { tenantId, tenantName: 'Test', tenantSlug: 'test', role: 'owner', businessType: 'restaurant',
  isOwner: true, currency: 'KWD', dateFormat: '', timeFormat: '' }

type Station = { id: string; portion: string; name: string; nameAr: string }
type Portion = { id: string; stationId: string; stationName: string; stationNameAr: string; active?: boolean; printedAt?: string | null }
type Line = { id: string; itemName: string; notes?: string | null; modifiers?: { name: string }[] | null; remainingQuantity: number;
  voidedQuantity: number; stationPortionId: string; status: string }
type Withdrawal = { id: string; itemName: string; kitchenOrderItemId: string; quantity: number; reason: string; voidedAt: string;
  stationPortionId?: string | null; stationId?: string | null; stationName?: string | null; stationNameAr?: string | null }
/** What `GET /api/kitchen-orders/[id]` answers: the batch, or the one portion a station scoped the read to. */
type TicketDetail = {
  id: string
  branchId: string
  orderNo: string
  orderType: string
  createdAt: string
  updatedAt: string
  status: string
  active: boolean
  batchNo: number
  routingVersion: 1
  outputMode: { kitchen: KitchenOutput; receipt: 'browser' }
  branchTimeZone: string
  portions: Portion[]
  printItems: Line[]
  withdrawals: Withdrawal[]
  stationPortionId?: string
  stationId?: string
  stationName?: string
  stationNameAr?: string
  printedAt?: string | null
}
type Batch = ComponentProps<typeof KitchenPrintActions>['batch']

const portion = (station: Station, patch: Partial<Portion> = {}): Portion =>
  ({ id: station.portion, stationId: station.id, stationName: station.name, stationNameAr: station.nameAr, ...patch })
const grillLine: Line = { id: 'line-grill', itemName: 'Mixed Grill', notes: 'Medium rare', modifiers: [{ name: 'No onion' }],
  remainingQuantity: 2, voidedQuantity: 0, stationPortionId: grill.portion, status: 'pending' }
const drinksLine: Line = { id: 'line-lemonade', itemName: 'Mint Lemonade', notes: null, modifiers: [],
  remainingQuantity: 1, voidedQuantity: 0, stationPortionId: drinks.portion, status: 'pending' }
const juiceLine: Line = { id: 'line-juice', itemName: 'Juice', notes: null, modifiers: [{ name: 'No sugar' }],
  remainingQuantity: 1, voidedQuantity: 1, stationPortionId: drinks.portion, status: 'preparing' }
/** The KWD 1.250 juice of AC-096, withdrawn after it was submitted. */
const juiceVoid: Withdrawal = { id: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b01', itemName: 'Juice', kitchenOrderItemId: 'line-juice', quantity: 1,
  reason: 'Guest changed the order', voidedAt: '2026-12-14T10:03:00.000Z', stationPortionId: drinks.portion, stationId: drinks.id,
  stationName: drinks.name, stationNameAr: drinks.nameAr }
const steakVoid: Withdrawal = { id: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b02', itemName: 'Mixed Grill', kitchenOrderItemId: 'line-grill', quantity: 1,
  reason: 'Returned to the pass', voidedAt: '2026-12-14T10:04:00.000Z', stationPortionId: grill.portion, stationId: grill.id,
  stationName: grill.name, stationNameAr: grill.nameAr }

function ticket(stationId: string | null, mode: KitchenOutput = 'cashier', id: string = batchId, patch: Partial<TicketDetail> = {}): TicketDetail {
  const stations = stationId === grill.id ? [grill] : stationId === drinks.id ? [drinks] : [grill, drinks]
  const owns = (row: { stationPortionId?: string | null }) => stations.some(station => station.portion === row.stationPortionId)
  const [only] = stations
  return {
    id, branchId, orderNo, orderType: 'takeaway', createdAt: created, updatedAt: '2026-12-14T10:00:02.000Z',
    status: 'pending', active: true, batchNo: 1, routingVersion: 1, outputMode: { kitchen: mode, receipt: 'browser' },
    branchTimeZone: 'Asia/Kuwait', portions: stations.map(station => portion(station)),
    printItems: [grillLine, drinksLine, juiceLine].filter(owns), withdrawals: [juiceVoid, steakVoid].filter(owns),
    ...(stations.length === 1 && only ? { stationPortionId: only.portion, stationId: only.id, stationName: only.name,
      stationNameAr: only.nameAr, printedAt: null } : {}),
    ...patch,
  }
}
/** A routed batch as the cards and the order hand it to the print actions. */
const routed = (patch: Partial<Batch> = {}): Batch => ({ id: batchId, orderNo, batchNo: 1, routingVersion: 1,
  portions: [portion(grill), portion(drinks)], ...patch })

type ObjectAnswer = { status?: number; body?: unknown; headers?: Record<string, string> }
type Answer = number | ObjectAnswer
type Routes = {
  mode?: KitchenOutput
  /** What the active list answers on its n-th read. */
  list?: (count: number) => unknown
  /** What a batch adds to the ticket the detail read answers. */
  detail?: Record<string, Partial<TicketDetail>>
  read?: (stationId: string | null, count: number) => Answer | undefined
  claim?: (stationId: string | undefined, count: number) => Answer | undefined
  /** Keeps a read open: the promise it returns for a URL is awaited before the kitchen answers that read. */
  hold?: (url: string) => Promise<void> | undefined
}
/** A response as the components read it. The jsdom environment of Jest has no `Response`. */
function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return {
    ok: status < 400,
    status,
    headers: new Headers({ 'X-Server-Time': stamp, 'X-Kitchen-Scope': SCOPE, ...headers }),
    json: async () => body,
  } as Response
}
function respond(answer: Answer): Response {
  if (typeof answer === 'number') return reply({ error: 'refused' }, answer)
  return reply('body' in answer ? answer.body : {}, answer.status ?? 200, answer.headers)
}
/** Answers `fetch` for one test; `afterEach` gives the environment its `fetch` back. */
function serve(route: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetcher = jest.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => route(String(input), init))
  global.fetch = fetcher
  return fetcher
}
/**
 * A kitchen that answers as the routes do: a station scoped read carries that portion alone, a
 * claim stamps the portion it names, and a second claim of the same portion answers `copy`.
 * `reads` and `claims` record what reached it, in order.
 */
function kitchen(routes: Routes = {}) {
  const stamped = new Set<string>()
  const reads: string[] = []
  const claims: Array<{ stationId?: string; body: Record<string, unknown> }> = []
  let listings = 0
  let details = 0
  const fetcher = serve(async (url, init) => {
    if (url.endsWith('/print')) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      const stationId = typeof body.stationId === 'string' ? body.stationId : undefined
      const custom = routes.claim?.(stationId, claims.length)
      claims.push({ stationId, body })
      if (custom !== undefined) return respond(custom)
      const answer = reply({ copy: stationId !== undefined && stamped.has(stationId) })
      if (stationId !== undefined) stamped.add(stationId)
      return answer
    }
    reads.push(url)
    // A test that keeps a read open decides here when the kitchen answers it.
    if (routes.hold) await routes.hold(url)
    if (url === settingsUrl) return reply({ receipt: { paperSize: 'thermal_80mm' } })
    const [path, search = ''] = url.split('?')
    if (path === ordersUrl) return reply(routes.list ? routes.list(listings++) : [])
    if (path.startsWith(ordersUrl + '/')) {
      const id = path.slice(ordersUrl.length + 1)
      const custom = routes.read?.(new URLSearchParams(search).get('stationId'), details++)
      if (custom !== undefined) return respond(custom)
      return reply(ticket(new URLSearchParams(search).get('stationId'), routes.mode ?? 'cashier', id, routes.detail?.[id]))
    }
    throw new Error('Unexpected request ' + url)
  })
  return { fetcher, reads, claims }
}
/** A promise a test opens when it decides to. */
function hold() {
  let release!: () => void
  const opened = new Promise<void>(resolve => { release = resolve })
  return { opened, release }
}

const priorFetch = global.fetch
const priorLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
/** Web Locks, which jsdom does not implement: a lock is granted at once. */
function lockHub() {
  Object.defineProperty(navigator, 'locks', {
    configurable: true, writable: true, value: { request: async (_name: string, callback: () => unknown) => callback() },
  })
}
/** The window the browser opened for one test, standing in for `window.open`. */
let opened: { mockRestore: () => void } | undefined
/**
 * A print window the browser allowed, standing in for `window.open`. What it was
 * asked to write, to print and to close is recorded by `jest.fn`.
 */
function printWindow() {
  const write = jest.fn((_html: string) => undefined)
  const print = jest.fn(() => undefined)
  const close = jest.fn()
  const frame = {
    document: { open: jest.fn(), write, close: jest.fn(), fonts: { ready: Promise.resolve() } },
    closed: false,
    focus: jest.fn(),
    print,
    close,
  }
  const spy = jest.spyOn(window, 'open').mockReturnValue(frame as unknown as Window)
  opened = spy
  return { frame, write, print, close }
}
beforeEach(() => {
  jest.mocked(printPrepared).mockResolvedValue(true)
  lockHub()
})
afterEach(() => {
  global.fetch = priorFetch
  if (priorLocks) Object.defineProperty(navigator, 'locks', priorLocks)
  else Reflect.deleteProperty(navigator, 'locks')
  opened?.mockRestore()
  opened = undefined
  // No test reads the subscriptions of the one before it, whatever order Jest runs them in.
  jest.mocked(useRealtimeData).mockClear()
  localStorage.clear()
  jest.mocked(printPrepared).mockReset()
})

type ScreenProps = { children: ReactNode; baseline?: number }
/** A screen of one restaurant company inside the print boundary of its mount. */
function Screen({ children, baseline = earlier }: ScreenProps) {
  return <CompanyContextProvider value={company}><PrintBoundary.Provider value={baseline}>{children}</PrintBoundary.Provider></CompanyContextProvider>
}
const show = (ui: ReactElement, locale: AppLocale) => renderWithIntl(<Screen>{ui}</Screen>, { locale })
/** The one element a selector matches; a second match or none is a failure of the test. */
function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelectorAll<T>(selector)
  if (found.length !== 1) throw new Error(found.length + ' elements match ' + selector + ', expected exactly one')
  return found[0]
}
/** A press whose promise chain uses microtasks only: what it starts is finished when this resolves. */
async function press(target: HTMLElement) {
  await act(async () => { fireEvent.click(target) })
}
/** What a message of the catalogues says once its values are filled in. */
function sentence(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? _match)
}
/** AC-118: every button of a rendered screen is a named 44 × 44 target. */
function expectTargets(container: HTMLElement) {
  const buttons = Array.from(container.querySelectorAll('button'))
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) {
    expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(button).toHaveAttribute('type', 'button')
    expect(button).toHaveAccessibleName()
  }
}
const words = (locale: AppLocale) => ({
  t: (locale === 'ar' ? arRestaurant : enRestaurant).printing,
  auto: (locale === 'ar' ? arRestaurant : enRestaurant).autoPrint,
  offline: (locale === 'ar' ? arPrint : enPrint).offlineKitchen,
  kitchen: (locale === 'ar' ? arRestaurant : enRestaurant).offlineKitchen,
  dir: locale === 'ar' ? 'rtl' : 'ltr',
})
const stationName = (station: Station, locale: AppLocale) => (locale === 'ar' ? station.nameAr : station.name)

describe.each(LOCALES)('KitchenPrintActions for a batch routed to Grill and Drinks in %s', locale => {
  const { t } = words(locale)
  const name = (station: Station) => stationName(station, locale)
  const reference = orderNo + ' · ' + t.batch + ' 1'
  const grillTitle = t.ticket + ' · ' + name(grill)
  const drinksTitle = t.ticket + ' · ' + name(drinks)
  const GRILL_WORK = ['Mixed Grill', 'No onion', 'Medium rare']
  const DRINKS_WORK = ['Mint Lemonade', 'Juice', 'No sugar']
  const stationButton = (station: Station) => element<HTMLButtonElement>(`[data-print-station="${station.id}"]`)
  const allButton = () => element<HTMLButtonElement>(`[data-print-all-stations="${batchId}"]`)
  const voidButton = (id: string) => element<HTMLButtonElement>(`[data-withdrawal-id="${id}"]`)
  /** The stations offered, in the order of the screen. */
  const offered = () => Array.from(document.querySelectorAll('[data-print-station]')).map(button => button.getAttribute('data-print-station'))
  const voids = () => Array.from(document.querySelectorAll('[data-withdrawal-id]')).map(button => button.getAttribute('data-withdrawal-id'))
  const alerts = () => screen.queryAllByRole('alert').map(alert => alert.textContent)
  const printed = () => jest.mocked(printPrepared).mock.calls.map(call => call[0])
  const reserved = () => readStationDevice(tenantId, branchId).printedPortionIds
  const cashier = (batch: Batch = routed(), mode: KitchenOutput = 'cashier') => (
    <KitchenPrintActions screen="cashier" mode={mode} branchId={branchId} batch={batch} cashierPaper="80mm" />
  )
  const kitchenPc = (batch: Batch, patch: { stationId?: string; allStations?: boolean } = {}) => (
    <KitchenPrintActions screen="kds" mode="kitchen_pc" branchId={branchId} batch={batch} {...patch} />
  )
  const expectNothingInternal = (container: HTMLElement) => {
    expect(container.textContent).not.toMatch(UUID)
    expect(container.textContent).not.toMatch(PRICE)
  }
  /**
   * What reached the browser for one station: its own work under its own name and the public
   * reference of the batch, and no price and no identifier of the database anywhere.
   */
  function expectPaper(call: number, title: string, station: Station, own: string[], other: string[], copy: boolean, automatic?: true) {
    const [called, html, paperLocale, settings, flag] = jest.mocked(printPrepared).mock.calls[call]
    expect([called, paperLocale, flag]).toEqual([title, locale, automatic])
    expect(settings.paperSize).toBe('thermal_80mm')
    expect(html).toContain('<div class="station-heading"><strong><bdi>' + name(station) + '</bdi></strong></div>')
    expect(html).toContain('<bdi dir="ltr">' + orderNo + '</bdi>')
    for (const text of own) expect(html).toContain('<bdi>' + text + '</bdi>')
    for (const text of [...other, name(station === grill ? drinks : grill)]) expect(html).not.toContain(text)
    expect(html.includes('<strong>' + t.copy + '</strong>')).toBe(copy)
    expect(html).not.toMatch(PRICE)
    expect(html).not.toMatch(UUID)
  }

  it.each([
    ['cashier', 'cashier', true], ['cashier', 'cashier_kds', true], ['cashier', 'kds', false], ['cashier', 'kitchen_pc', false],
    ['kds', 'kitchen_pc', true], ['kds', 'cashier', false], ['kds', 'cashier_kds', false], ['kds', 'kds', false],
  ] as const)('offers connected print actions on the %s screen in output mode %s only when that screen prints (AC-091, FR-097)',
    (screenName, mode, shown) => {
      const server = kitchen()
      show(<KitchenPrintActions screen={screenName} mode={mode} branchId={branchId} batch={routed()} />, locale)
      expect(document.querySelector('[data-print-batch]') !== null).toBe(shown)
      // Nothing is read before the operator asks for a document.
      expect(server.fetcher).not.toHaveBeenCalled()
    })

  it('withdraws its actions without a word when the branch moves to an output mode that does not print', () => {
    const page = show(cashier(), locale)
    expect(offered()).toEqual([drinks.id, grill.id])
    page.rerender(<Screen><KitchenPrintActions screen="cashier" mode="kds" branchId={branchId} batch={routed()} /></Screen>)
    expect(document.querySelector('[data-print-batch]')).toBeNull()
    expect(alerts()).toEqual([])
  })

  it('offers one action per station, named for it and carrying its portion, and one action for both (AC-092, FR-103)', () => {
    const printedAlready = portion(drinks, { printedAt: '2026-12-14T10:03:00.000Z' })
    const { container } = show(cashier(routed({ portions: [portion(grill), printedAlready] })), locale)
    const group = screen.getByRole('group', { name: t.selectStation })
    expect(group).toHaveAttribute('data-print-batch', batchId)
    // The stations come in the order of their English names, whatever the language of the screen.
    expect(offered()).toEqual([drinks.id, grill.id])
    expect(stationButton(grill)).toHaveAttribute('data-print-portion', grill.portion)
    expect(stationButton(grill)).toHaveTextContent([t.print, name(grill), reference].join(' · '))
    expect(stationButton(grill)).not.toHaveTextContent(t.copy)
    // A portion the server printed already says that its next document is a COPY (FR-102).
    expect(stationButton(drinks)).toHaveAttribute('data-print-portion', drinks.portion)
    expect(stationButton(drinks)).toHaveTextContent([t.print, name(drinks), t.copy, reference].join(' · '))
    expect(allButton()).toHaveTextContent(t.printAllStations + ' · ' + reference)
    expectNothingInternal(container)
    expectTargets(container)
  })

  it('gives the order one action per station of each of its routed batches, under the number of the order', async () => {
    const server = kitchen()
    type Order = ComponentProps<typeof OrderPrintActions>['order']
    const order: Order = {
      orderNo, branchId, outputMode: { kitchen: 'cashier', receipt: 'browser' },
      // A batch without items is not offered.
      kitchenOrders: [{ ...routed(), items: [{}] }, { ...routed({ id: steakVoid.id, batchNo: 2 }), items: [] }],
    }
    const { container } = show(<OrderPrintActions order={order} cashierPaper="80mm" />, locale)
    expect(Array.from(container.querySelectorAll('[data-print-batch]')).map(group => group.getAttribute('data-print-batch'))).toEqual([batchId])
    expect(offered()).toEqual([drinks.id, grill.id])
    expect(stationButton(grill)).toHaveTextContent([t.print, name(grill), reference].join(' · '))
    await press(stationButton(grill))
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(server.claims).toEqual([{ stationId: grill.id, body: { branchId, screen: 'cashier', stationId: grill.id } }])
    expectPaper(0, grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
  })

  it.each(['cashier', 'cashier_kds'] as const)('prints the Grill portion alone in output mode %s: one station scoped read, one claim for Grill, paper for Grill (AC-092, AC-093, FR-099)',
    async mode => {
      const server = kitchen({ mode })
      const { container } = show(cashier(routed(), mode), locale)
      await press(stationButton(grill))
      // The document is read once, for this station alone, and nothing else is asked of the server.
      expect(server.reads).toEqual([scopedRead(grill.id)])
      expect(server.claims).toEqual([{ stationId: grill.id, body: { branchId, screen: 'cashier', stationId: grill.id } }])
      expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
      expectPaper(0, grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
      expect(alerts()).toEqual([])
      expectNothingInternal(container)
      expect(reserved()).toEqual([grill.portion])
    })

  it('prints every station from one action as separate documents with separate claims (FR-103, plan.md 13.2)', async () => {
    const server = kitchen()
    show(cashier(), locale)
    await press(allButton())
    expect(server.reads).toEqual([scopedRead(drinks.id), scopedRead(grill.id)])
    expect(server.claims).toEqual([
      { stationId: drinks.id, body: { branchId, screen: 'cashier', stationId: drinks.id } },
      { stationId: grill.id, body: { branchId, screen: 'cashier', stationId: grill.id } },
    ])
    expect(printed()).toEqual([drinksTitle, grillTitle])
    expectPaper(0, drinksTitle, drinks, DRINKS_WORK, GRILL_WORK, false)
    expectPaper(1, grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
    expect(alerts()).toEqual([])
    expect(reserved()).toEqual([drinks.portion, grill.portion])
  })

  it('prints a claimed portion again as COPY on the evidence of this device, while the other station keeps its first original (AC-095, FR-102)', async () => {
    // Another device printed Grill a moment ago, and this device has no reservation of it.
    const server = kitchen({ claim: (stationId, count) => (stationId === grill.id ? { body: { copy: count === 0 } } : undefined) })
    show(cashier(), locale)
    await press(stationButton(grill))
    expectPaper(0, grillTitle, grill, GRILL_WORK, DRINKS_WORK, true)
    // The reservation of the first print is enough for the next one, whatever the server answers now.
    await press(stationButton(grill))
    expectPaper(1, grillTitle, grill, GRILL_WORK, DRINKS_WORK, true)
    // Drinks was not printed by that: its first document is its original.
    await press(stationButton(drinks))
    expectPaper(2, drinksTitle, drinks, DRINKS_WORK, GRILL_WORK, false)
    expect(server.claims.map(claim => claim.stationId)).toEqual([grill.id, grill.id, drinks.id])
    expect(alerts()).toEqual([])
  })

  const partial: Array<[string, Routes, boolean, boolean, string[]]> = [
    // [what went wrong for Drinks, the routes that make it go wrong, whether the browser refuses its first
    //  document, whether Drinks keeps a reservation on this device afterwards, the stations the first action claimed]
    ['the browser does not print the Drinks document', {}, true, true, [drinks.id, grill.id]],
    ['the claim of Drinks is refused with 500', { claim: (stationId, count) => (stationId === drinks.id && count === 0 ? 500 : undefined) }, false, false, [drinks.id, grill.id]],
    ['the read of Drinks is refused with 403', { read: (stationId, count) => (stationId === drinks.id && count === 0 ? 403 : undefined) }, false, false, [grill.id]],
  ]
  it.each(partial)('keeps the original of Grill and says what is missing when %s (plan.md 13.2, AC-116)', async (_case, routes, browserRefuses, keepsReservation, firstClaims) => {
    // Each goes wrong once: the retry of the operator meets a destination that answers.
    if (browserRefuses) jest.mocked(printPrepared).mockResolvedValueOnce(false)
    const server = kitchen(routes)
    show(cashier(), locale)
    await press(allButton())
    // Each station is read for itself and claimed for itself, Drinks first: one destination never stands for the other.
    expect(server.reads).toEqual([scopedRead(drinks.id), scopedRead(grill.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual(firstClaims)
    // Grill is printed as its original whatever happened to Drinks, and Drinks is not on paper.
    expect(printed()).toEqual(browserRefuses ? [drinksTitle, grillTitle] : [grillTitle])
    expectPaper(printed().lastIndexOf(grillTitle), grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
    expect(alerts()).toEqual([sentence(t.partialFailed, { succeeded: '1', total: '2' })])
    expect(reserved()).toEqual(keepsReservation ? [drinks.portion, grill.portion] : [grill.portion])
    // The operator asks for Grill again: a COPY. The failed destination did not make it an original twice.
    await press(stationButton(grill))
    expectPaper(printed().lastIndexOf(grillTitle), grillTitle, grill, GRILL_WORK, DRINKS_WORK, true)
    // Drinks is tried on its own: an original again after a definite refusal, a COPY after an uncertain one.
    await press(stationButton(drinks))
    expectPaper(printed().lastIndexOf(drinksTitle), drinksTitle, drinks, DRINKS_WORK, GRILL_WORK, keepsReservation)
    expect(printed().filter(title => title === grillTitle)).toHaveLength(2)
    expect(alerts()).toEqual([])
    expect(server.reads.slice(2)).toEqual([scopedRead(grill.id), scopedRead(drinks.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual([...firstClaims, grill.id, drinks.id])
    expect(reserved()).toEqual(keepsReservation ? [drinks.portion, grill.portion] : [grill.portion, drinks.portion])
  })

  it.each([401, 403])('prints nothing and names the station when the read of its document is refused with %s', async status => {
    const server = kitchen({ read: stationId => (stationId === grill.id ? status : undefined) })
    const { container } = show(cashier(), locale)
    await press(stationButton(grill))
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(server.claims).toEqual([])
    expect(alerts()).toEqual([sentence(t.stationFailed, { station: name(grill) })])
    expectNothingInternal(container)
    expect(reserved()).toEqual([])
    // The other station is not touched by the refusal.
    expect(stationButton(drinks)).toBeEnabled()
  })

  it('prints nothing and names the station when the read no longer carries the portion the card offered', async () => {
    // The station has a portion under another id, and its work moved with it: only the id the card offered can tell.
    const otherPortion = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a99'
    const read = ticket(grill.id, 'cashier', batchId, { portions: [portion(grill, { id: otherPortion })],
      printItems: [{ ...grillLine, stationPortionId: otherPortion }] })
    const server = kitchen({ read: stationId => (stationId === grill.id ? { body: read } : undefined) })
    const { container } = show(cashier(), locale)
    expect(stationButton(grill)).toHaveAttribute('data-print-portion', grill.portion)
    await press(stationButton(grill))
    // The operator asked for one portion of the station: the paper is that portion or nothing.
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(server.claims).toEqual([])
    expect(alerts()).toEqual([sentence(t.stationFailed, { station: name(grill) })])
    expectNothingInternal(container)
    expect(reserved()).toEqual([])
  })

  it.each([401, 403])('prints nothing and names the station when its claim is refused with %s', async status => {
    const server = kitchen({ claim: stationId => (stationId === grill.id ? status : undefined) })
    const { container } = show(cashier(), locale)
    await press(stationButton(grill))
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual([grill.id])
    expect(alerts()).toEqual([sentence(t.stationFailed, { station: name(grill) })])
    expectNothingInternal(container)
    // A definite refusal leaves no reservation: the station can still get its original.
    expect(reserved()).toEqual([])
  })

  it.each([401, 403])('says that printing failed, without naming a station, when one action for every station is refused with %s throughout', async status => {
    const server = kitchen({ claim: () => status })
    const { container } = show(cashier(), locale)
    await press(allButton())
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    expect(alerts()).toEqual([t.failed])
    expectNothingInternal(container)
    expect(reserved()).toEqual([])
  })

  /** What a screen that follows the progress of a print action is told, and the button it is told about. */
  const follower = () => jest.fn((_state: 'started' | 'failed' | 'done', _button: HTMLElement) => undefined)
  const told = (progress: ReturnType<typeof follower>) => progress.mock.calls.map(([state]) => state)
  const followed = (batch: Batch, progress: ReturnType<typeof follower>) => (
    <KitchenPrintActions screen="cashier" mode="cashier" branchId={branchId} batch={batch} cashierPaper="80mm" onProgress={progress} />
  )

  it('tells the screen that follows the progress, and says nothing on the action, when the action for every station is refused throughout', async () => {
    const progress = follower()
    const server = kitchen({ claim: () => 500 })
    const { container } = show(followed(routed(), progress), locale)
    const button = allButton()
    await press(button)
    // The follower hears that the action began and that it failed, about the one button that was pressed each time.
    // The sentence about the failure is the follower's to say once (the popover of the register says it): the action
    // does not echo it.
    expect(told(progress)).toEqual(['started', 'failed'])
    expect(progress.mock.calls.map(([, about]) => about)).toEqual([button, button])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    expect(alerts()).toEqual([])
    expectNothingInternal(container)
    expect(reserved()).toEqual([])
  })

  it('tells the screen that follows the progress, and keeps the count on the action, when one station of the action for every station is refused', async () => {
    const progress = follower()
    const server = kitchen({ claim: (stationId, count) => (stationId === drinks.id && count === 0 ? 500 : undefined) })
    show(followed(routed(), progress), locale)
    await press(allButton())
    expect(told(progress)).toEqual(['started', 'failed'])
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    // Grill reached the printer as its original; how many stations printed and how many did not stays on the screen.
    expect(printed()).toEqual([grillTitle])
    expectPaper(0, grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
    expect(alerts()).toEqual([sentence(t.partialFailed, { succeeded: '1', total: '2' })])
    expect(reserved()).toEqual([grill.portion])
  })

  it('forgets the failure once a station prints', async () => {
    let refuseGrill = true
    const server = kitchen({ read: stationId => (refuseGrill && stationId === grill.id ? 403 : undefined) })
    show(cashier(), locale)
    await press(stationButton(grill))
    expect(alerts()).toEqual([sentence(t.stationFailed, { station: name(grill) })])
    await press(stationButton(drinks))
    expectPaper(0, drinksTitle, drinks, DRINKS_WORK, GRILL_WORK, false)
    expect(alerts()).toEqual([])
    // The session is authorized again: Grill gets its original, without a reload.
    refuseGrill = false
    await press(stationButton(grill))
    expectPaper(1, grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
    expect(alerts()).toEqual([])
    // The refused read left no claim behind: Grill is read and claimed once it answers.
    expect(server.reads).toEqual([scopedRead(grill.id), scopedRead(drinks.id), scopedRead(grill.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    expect(reserved()).toEqual([drinks.portion, grill.portion])
  })

  it('prints the withdrawal of one station as a VOID that names the station, without a claim (AC-096, FR-102)', async () => {
    const server = kitchen()
    show(cashier(routed({ withdrawals: [juiceVoid, steakVoid] })), locale)
    await press(voidButton(juiceVoid.id))
    // One read for the station of the withdrawal, and no claim: a VOID is never an original.
    expect(server.reads).toEqual([scopedRead(drinks.id)])
    expect(server.claims).toEqual([])
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    const [title, html, paperLocale, settings, automatic] = jest.mocked(printPrepared).mock.calls[0]
    expect([title, paperLocale, automatic]).toEqual([t.void + ' · ' + name(drinks), locale, undefined])
    expect(settings.paperSize).toBe('thermal_80mm')
    expect(html).toContain('<strong class="void-heading">' + t.void + '</strong>')
    expect(html).toContain('<div class="station-heading"><strong><bdi>' + name(drinks) + '</bdi></strong></div>')
    expect(html).toContain('<bdi dir="ltr">' + orderNo + '</bdi>')
    // The original instructions of the withdrawn juice and its quantity.
    for (const text of ['Juice', 'No sugar', juiceVoid.reason, t.stop]) expect(html).toContain('<bdi>' + text + '</bdi>')
    expect(html).toContain('<div>' + t.withdrawn + ' <bdi dir="ltr">1</bdi></div>')
    // Nothing of Grill, no price, and no mark of a copy.
    for (const text of ['Mixed Grill', 'No onion', 'Medium rare', name(grill), '1.250']) expect(html).not.toContain(text)
    expect(html).not.toContain('<strong>' + t.copy + '</strong>')
    expect(html).not.toMatch(PRICE)
    expect(html).not.toMatch(UUID)
    expect(alerts()).toEqual([])
    expect(reserved()).toEqual([])
  })

  /** A kitchen that keeps its first read of the Drinks station open until the test lets it go. */
  function kitchenHoldingDrinks() {
    const gate = hold()
    let kept = false
    const server = kitchen({ hold: url => {
      if (kept || url !== scopedRead(drinks.id)) return undefined
      kept = true
      return gate.opened
    } })
    return { ...server, release: gate.release }
  }

  it('keeps every VOID button closed while the action for every station is on its way, and lets a VOID print once the action is done', async () => {
    const server = kitchenHoldingDrinks()
    show(cashier(routed({ withdrawals: [juiceVoid, steakVoid] })), locale)
    await press(allButton())
    expect(server.reads).toEqual([scopedRead(drinks.id)])
    // The action is out with its first station read, and no VOID joins it: a press on a VOID button reaches neither
    // the server nor the printer.
    expect(voidButton(juiceVoid.id)).toBeDisabled()
    expect(voidButton(steakVoid.id)).toBeDisabled()
    await press(voidButton(juiceVoid.id))
    await press(voidButton(steakVoid.id))
    expect(server.reads).toEqual([scopedRead(drinks.id)])
    expect(server.claims).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    await act(async () => { server.release() })
    // The action ends as if nothing had been pressed meanwhile: a document and a claim for each station.
    expect(server.reads).toEqual([scopedRead(drinks.id), scopedRead(grill.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    expect(printed()).toEqual([drinksTitle, grillTitle])
    expect(alerts()).toEqual([])
    expect(reserved()).toEqual([drinks.portion, grill.portion])
    // A VOID button is open again, and its ticket prints as it always did: without a claim.
    expect(voidButton(juiceVoid.id)).toBeEnabled()
    await press(voidButton(juiceVoid.id))
    expect(printed()).toEqual([drinksTitle, grillTitle, t.void + ' · ' + name(drinks)])
    expect(server.reads).toEqual([scopedRead(drinks.id), scopedRead(grill.id), scopedRead(drinks.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    expect(alerts()).toEqual([])
    expect(reserved()).toEqual([drinks.portion, grill.portion])
  })

  it('keeps the action for every station closed while a VOID is on its way, and lets the action run once the VOID is done', async () => {
    const server = kitchenHoldingDrinks()
    show(cashier(routed({ withdrawals: [juiceVoid, steakVoid] })), locale)
    await press(voidButton(juiceVoid.id))
    expect(server.reads).toEqual([scopedRead(drinks.id)])
    // The VOID is out with its station read, and the action for every station waits: a press on it reaches neither
    // the server nor the printer.
    expect(allButton()).toBeDisabled()
    await press(allButton())
    expect(server.reads).toEqual([scopedRead(drinks.id)])
    expect(server.claims).toEqual([])
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    await act(async () => { server.release() })
    // The VOID ends as if nothing had been pressed meanwhile: one ticket, and no claim.
    expect(printed()).toEqual([t.void + ' · ' + name(drinks)])
    expect(server.claims).toEqual([])
    expect(alerts()).toEqual([])
    // The action for every station is open again, and runs as it always did: a document and a claim for each station.
    expect(allButton()).toBeEnabled()
    await press(allButton())
    expect(printed()).toEqual([t.void + ' · ' + name(drinks), drinksTitle, grillTitle])
    expect(server.reads).toEqual([scopedRead(drinks.id), scopedRead(drinks.id), scopedRead(grill.id)])
    expect(server.claims.map(claim => claim.stationId)).toEqual([drinks.id, grill.id])
    expect(alerts()).toEqual([])
    expect(reserved()).toEqual([drinks.portion, grill.portion])
  })

  it('offers the kitchen PC with a station selected that station alone, and the withdrawal of that station alone', () => {
    const batch = routed({ withdrawals: [juiceVoid, steakVoid] })
    const page = show(kitchenPc(batch, { stationId: grill.id }), locale)
    expect(screen.getByRole('group', { name: t.selectStation })).toHaveAttribute('data-print-batch', batchId)
    expect(offered()).toEqual([grill.id])
    expect(stationButton(grill)).toHaveTextContent([t.print, name(grill), reference].join(' · '))
    expect(document.querySelector('[data-print-all-stations]')).toBeNull()
    expect(voids()).toEqual([steakVoid.id])
    expect(voidButton(steakVoid.id)).toHaveAttribute('data-withdrawal-station', grill.id)
    expect(voidButton(steakVoid.id)).toHaveTextContent([t.print, t.void, name(grill), reference].join(' · '))
    // The selection of the other station rebuilds the actions for that station.
    page.rerender(<Screen>{kitchenPc(batch, { stationId: drinks.id })}</Screen>)
    expect(offered()).toEqual([drinks.id])
    expect(voids()).toEqual([juiceVoid.id])
    expectTargets(page.container)
  })

  it('offers every station, the action for all of them, and each withdrawal under its station on the kitchen PC', () => {
    const { container } = show(kitchenPc(routed({ withdrawals: [juiceVoid, steakVoid] }), { allStations: true }), locale)
    expect(offered()).toEqual([drinks.id, grill.id])
    expect(allButton()).toHaveTextContent(t.printAllStations + ' · ' + reference)
    expect(voids()).toEqual([juiceVoid.id, steakVoid.id])
    expect(voidButton(juiceVoid.id)).toHaveAttribute('data-withdrawal-station', drinks.id)
    expect(voidButton(juiceVoid.id)).toHaveTextContent([t.print, t.void, name(drinks), reference].join(' · '))
    expect(voidButton(steakVoid.id)).toHaveTextContent([t.print, t.void, name(grill), reference].join(' · '))
    expectTargets(container)
  })

  it('names the station of a withdrawal that reached the card without its name, by its portion', () => {
    const unnamed = { id: steakVoid.id, itemName: 'Mixed Grill', quantity: 1, stationPortionId: grill.portion }
    const { container } = show(cashier(routed({ withdrawals: [unnamed] })), locale)
    expect(voidButton(steakVoid.id)).toHaveAttribute('data-withdrawal-station', grill.id)
    expect(voidButton(steakVoid.id)).toHaveTextContent([t.print, t.void, name(grill), reference].join(' · '))
    expectTargets(container)
  })

  it('reads the whole batch for a withdrawal whose station the card does not know, and prints that station alone, without a claim', async () => {
    const unattributed = { id: steakVoid.id, itemName: 'Mixed Grill', quantity: 1, stationPortionId: null }
    const server = kitchen()
    const { container } = show(cashier(routed({ withdrawals: [unattributed] })), locale)
    expect(voidButton(steakVoid.id)).not.toHaveAttribute('data-withdrawal-station')
    expect(voidButton(steakVoid.id)).toHaveTextContent([t.print, t.void, reference].join(' · '))
    await press(voidButton(steakVoid.id))
    // Only the server knows where the withdrawn item was made: one read of the whole batch, and no claim.
    expect(server.reads).toEqual([detailUrl])
    expect(server.claims).toEqual([])
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    const [title, html, paperLocale, , automatic] = jest.mocked(printPrepared).mock.calls[0]
    expect([title, paperLocale, automatic]).toEqual([t.void + ' · ' + name(grill), locale, undefined])
    // The VOID carries the work of Grill alone, although the read brought both stations.
    expect(html).toContain('<div class="station-heading"><strong><bdi>' + name(grill) + '</bdi></strong></div>')
    for (const text of ['Mixed Grill', 'No onion', 'Medium rare', steakVoid.reason, t.stop]) expect(html).toContain('<bdi>' + text + '</bdi>')
    for (const text of ['Mint Lemonade', 'Juice', 'No sugar', name(drinks)]) expect(html).not.toContain(text)
    expect(alerts()).toEqual([])
    expectNothingInternal(container)
    expect(reserved()).toEqual([])
  })

  it('prints from the kitchen PC with the paper of the print settings, and claims for the kitchen PC', async () => {
    const server = kitchen({ mode: 'kitchen_pc' })
    show(kitchenPc(routed(), { stationId: grill.id }), locale)
    await press(stationButton(grill))
    // The kitchen PC has no roll of its own: the paper comes from the print settings.
    expect(server.reads).toEqual([scopedRead(grill.id), settingsUrl])
    expect(server.claims).toEqual([{ stationId: grill.id, body: { branchId, screen: 'kds', stationId: grill.id } }])
    expectPaper(0, grillTitle, grill, GRILL_WORK, DRINKS_WORK, false)
  })

  it('prints nothing when the screen carries no company to certify an original: the document is a COPY on paper only', async () => {
    // Without a company there is no reservation and no coordination; the paper is still that of the station.
    const server = kitchen()
    const view = renderWithIntl(<PrintBoundary.Provider value={earlier}>{cashier()}</PrintBoundary.Provider>, { locale })
    await press(stationButton(grill))
    expect(server.claims).toEqual([{ stationId: grill.id, body: { branchId, screen: 'cashier', stationId: grill.id } }])
    const [, html, , , automatic] = jest.mocked(printPrepared).mock.calls[0]
    expect([printed()[0], automatic]).toEqual([grillTitle, undefined])
    expect(html).toContain('<strong>' + t.copy + '</strong>')
    expect(html).toContain('<bdi>' + name(grill) + '</bdi>')
    expect(localStorage.getItem(stationDeviceKey(tenantId, branchId))).toBeNull()
    view.unmount()
  })

  it('names the station when the browser refuses the COPY of a screen without a company', async () => {
    jest.mocked(printPrepared).mockResolvedValueOnce(false)
    const server = kitchen()
    renderWithIntl(<PrintBoundary.Provider value={earlier}>{cashier()}</PrintBoundary.Provider>, { locale })
    await press(stationButton(grill))
    // The browser was asked for the COPY and refused it: nothing reached paper, and the operator hears which station.
    expect(printed()).toEqual([grillTitle])
    expect(server.claims).toEqual([{ stationId: grill.id, body: { branchId, screen: 'cashier', stationId: grill.id } }])
    expect(alerts()).toEqual([sentence(t.stationFailed, { station: name(grill) })])
  })
})

describe.each(LOCALES)('KitchenHistory on the kitchen PC in %s', locale => {
  const { t } = words(locale)
  const name = (station: Station) => stationName(station, locale)
  const offered = () => Array.from(document.querySelectorAll('[data-print-station]')).map(button => button.getAttribute('data-print-station'))
  const voids = () => Array.from(document.querySelectorAll('[data-withdrawal-id]')).map(button => button.getAttribute('data-withdrawal-id'))
  const lookupButton = () => element<HTMLButtonElement>(`[data-batch-reference="${batchId}"]`)
  const stationButton = (station: Station) => element<HTMLButtonElement>(`[data-print-station="${station.id}"]`)
  const history = (stationId?: string, allStations?: boolean) => (
    <KitchenHistory branchId={branchId} records={[{ id: batchId, orderNo, batchNo: 1 }]} stationId={stationId} allStations={allStations} />
  )

  it('reads the batch for the selected station and gives the station to its print actions', async () => {
    const server = kitchen({ mode: 'kitchen_pc' })
    show(history(grill.id), locale)
    expect(element<HTMLButtonElement>(`[data-batch-reference="${batchId}"]`)).toHaveTextContent(t.history + ' · ' + orderNo + ' · 1')
    await press(lookupButton())
    expect(server.reads).toEqual([scopedRead(grill.id)])
    // The actions are those of the station the kitchen PC selected: no other station, no action for all.
    expect(offered()).toEqual([grill.id])
    expect(stationButton(grill)).toHaveAttribute('data-print-portion', grill.portion)
    expect(document.querySelector('[data-print-all-stations]')).toBeNull()
    expect(voids()).toEqual([steakVoid.id])
    expect(element<HTMLButtonElement>(`[data-withdrawal-id="${steakVoid.id}"]`)).toHaveTextContent([t.print, t.void, name(grill)].join(' · '))
    // A print from the history reads the station again and claims it for the kitchen PC.
    await press(stationButton(grill))
    expect(server.reads.slice(1)).toEqual([scopedRead(grill.id), settingsUrl])
    expect(server.claims).toEqual([{ stationId: grill.id, body: { branchId, screen: 'kds', stationId: grill.id } }])
    expect(jest.mocked(printPrepared).mock.calls[0][0]).toBe(t.ticket + ' · ' + name(grill))
  })

  it('reads the whole batch when no station is selected, and names every station and its withdrawal', async () => {
    const server = kitchen({ mode: 'kitchen_pc' })
    show(history(undefined, true), locale)
    await press(lookupButton())
    expect(server.reads).toEqual([detailUrl])
    expect(offered()).toEqual([drinks.id, grill.id])
    expect(element<HTMLButtonElement>(`[data-print-all-stations="${batchId}"]`)).toHaveTextContent(t.printAllStations + ' · ' + orderNo + ' · ' + t.batch + ' 1')
    expect(voids()).toEqual([juiceVoid.id, steakVoid.id])
  })

  it('keeps a lookup refused for the operator to a sentence, with nothing internal in it', async () => {
    const server = kitchen({ mode: 'kitchen_pc', read: () => 403 })
    const { container } = show(history(grill.id), locale)
    await press(lookupButton())
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(await screen.findByRole('alert')).toHaveTextContent(t.failed)
    expect(offered()).toEqual([])
    expect(container.textContent).not.toMatch(UUID)
  })

  it('keeps a batch of another branch off the screen, with a sentence and nothing internal in it', async () => {
    const server = kitchen({ mode: 'kitchen_pc', detail: { [batchId]: { branchId: 'a1b2c3d4-0000-4000-8000-000000000009' } } })
    const { container } = show(history(grill.id), locale)
    await press(lookupButton())
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(await screen.findByRole('alert')).toHaveTextContent(t.failed)
    expect(offered()).toEqual([])
    expect(container.textContent).not.toMatch(UUID)
  })

  it('keeps the other station off the actions when the station read brings the whole batch', async () => {
    // The read is scoped to Grill but answers with both stations: the selection of the kitchen PC still decides.
    const server = kitchen({ mode: 'kitchen_pc', read: stationId => (stationId === grill.id ? { body: ticket(null, 'kitchen_pc') } : undefined) })
    show(history(grill.id), locale)
    await press(lookupButton())
    expect(server.reads).toEqual([scopedRead(grill.id)])
    expect(offered()).toEqual([grill.id])
    expect(document.querySelector('[data-print-all-stations]')).toBeNull()
    expect(voids()).toEqual([steakVoid.id])
  })

  it('starts over when the station changes: the batch of the former station leaves the screen', async () => {
    const server = kitchen({ mode: 'kitchen_pc' })
    const page = show(history(grill.id), locale)
    await press(lookupButton())
    expect(offered()).toEqual([grill.id])
    fireEvent.change(screen.getByRole('textbox'), { target: { value: orderNo } })
    expect(screen.getByRole('textbox')).toHaveValue(orderNo)
    // The kitchen PC selects another station: the lookup of the former selection is not kept.
    page.rerender(<Screen>{history(drinks.id)}</Screen>)
    expect(offered()).toEqual([])
    expect(screen.getByRole('textbox')).toHaveValue('')
    await press(lookupButton())
    expect(server.reads).toEqual([scopedRead(grill.id), scopedRead(drinks.id)])
    expect(offered()).toEqual([drinks.id])
    expect(voids()).toEqual([juiceVoid.id])
  })

  it('starts over when the branch changes while every station is selected: the batch of the former branch leaves the screen', async () => {
    const other = 'a1b2c3d4-0000-4000-8000-000000000009'
    const server = kitchen({ mode: 'kitchen_pc' })
    const page = show(history(undefined, true), locale)
    await press(lookupButton())
    expect(offered()).toEqual([drinks.id, grill.id])
    fireEvent.change(screen.getByRole('textbox'), { target: { value: orderNo } })
    expect(screen.getByRole('textbox')).toHaveValue(orderNo)
    // The kitchen PC moves to another branch with every station still selected: the batch that was looked up is the
    // former branch's, and nothing of it may pass for a batch of this one.
    page.rerender(<Screen><KitchenHistory branchId={other} records={[{ id: batchId, orderNo, batchNo: 1 }]} allStations /></Screen>)
    expect(offered()).toEqual([])
    expect(screen.getByRole('textbox')).toHaveValue('')
    // The lookup reads in the new branch, and the server's answer for the former branch is refused there.
    await press(lookupButton())
    expect(server.reads).toEqual([detailUrl, detailUrl])
    expect(await screen.findByRole('alert')).toHaveTextContent(t.failed)
    expect(offered()).toEqual([])
  })

  it.each([[true, false], [false, true]])('starts over when the choice of every station goes from %s to %s: the batch of the former choice leaves the screen',
    async (before, after) => {
      const server = kitchen({ mode: 'kitchen_pc' })
      const page = show(history(undefined, before), locale)
      await press(lookupButton())
      expect(offered()).toEqual([drinks.id, grill.id])
      fireEvent.change(screen.getByRole('textbox'), { target: { value: orderNo } })
      // The kitchen PC changes what the history prints for: the lookup of the former choice is not kept.
      page.rerender(<Screen>{history(undefined, after)}</Screen>)
      expect(offered()).toEqual([])
      expect(screen.getByRole('textbox')).toHaveValue('')
      await press(lookupButton())
      expect(server.reads).toEqual([detailUrl, detailUrl])
      expect(offered()).toEqual([drinks.id, grill.id])
      expect(element<HTMLButtonElement>(`[data-print-all-stations="${batchId}"]`)).toBeInTheDocument()
    })

  it('ignores the answer of a lookup that arrives after the station changed', async () => {
    const gate = hold()
    const fetcher = serve(url => (url.includes(drinks.id) ? Promise.resolve(reply(ticket(drinks.id, 'kitchen_pc')))
      : gate.opened.then(() => reply(ticket(grill.id, 'kitchen_pc')))))
    const page = show(history(grill.id), locale)
    fireEvent.click(lookupButton())
    expect(fetcher).toHaveBeenCalledTimes(1)
    page.rerender(<Screen>{history(drinks.id)}</Screen>)
    // The answer for Grill belongs to a lookup that is no longer on the screen.
    await act(async () => { gate.release() })
    expect(offered()).toEqual([])
    await press(lookupButton())
    expect(fetcher.mock.calls.map(call => String(call[0]))).toEqual([scopedRead(grill.id), scopedRead(drinks.id)])
    expect(offered()).toEqual([drinks.id])
  })
})

describe.each(LOCALES)('KitchenAutoPrintToggle in %s', locale => {
  const { t, auto } = words(locale)
  const name = (station: Station) => stationName(station, locale)
  const v1 = deviceKey(tenantId, branchId)
  const v2 = stationDeviceKey(tenantId, branchId)
  const freshId = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a03'
  const freshPortion = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a13'
  type Switch = { stationId?: string; allStations?: boolean; screen?: 'pos' | 'kds'; mode?: KitchenOutput }
  const toggle = ({ stationId, allStations, screen = 'pos', mode = 'cashier' }: Switch = {}) => {
    const station = stationId === drinks.id ? drinks : grill
    return <KitchenAutoPrintToggle tenantId={tenantId} branchId={branchId} screen={screen} mode={mode}
      stationId={stationId} stationName={station.name} stationNameAr={station.nameAr} allStations={allStations} />
  }
  const onName = auto.toggle + ' · ' + auto.pos + ' · ' + auto.on
  const offName = auto.toggle + ' · ' + auto.pos + ' · ' + auto.off
  /** What the switch gave the realtime layer: the read of the active list. */
  function subscription() {
    const call = jest.mocked(useRealtimeData).mock.calls.at(-1)
    if (!call) throw new Error('The switch did not subscribe to the realtime layer')
    return call[0]
  }
  /** Lets every promise chain that uses no timer finish, inside the act of the test. */
  async function settle() {
    await act(async () => { await new Promise<void>(resolve => { setTimeout(resolve, 0) }) })
  }
  /** One poll of the list by the subscription of the switch, and what it starts. */
  async function poll() {
    await act(async () => { await subscription()({ source: 'poll', fresh: false }) })
    await settle()
  }
  /** The creation notification the cashier screen dispatches for a new batch, and what it starts. */
  async function announce(id: string) {
    act(() => { window.dispatchEvent(new CustomEvent(creationEvent, { detail: id })) })
    await settle()
  }
  /** The routed batch as the active list answers it; `portions` narrows it to one station. */
  const row = (id = batchId, portions = [portion(grill), portion(drinks)]) =>
    ({ id, branchId, createdAt: created, active: true, routingVersion: 1, portions })
  const stationState = (enabledFor: 'pos' | 'kds' | null) => JSON.stringify({ version: 2, enabledFor, printedBatchIds: [], printedPortionIds: [] })

  it('says which station it prints for, or that it prints for every station', () => {
    const page = show(toggle({ stationId: grill.id }), locale)
    expect(screen.getByText(sentence(auto.stationScope, { station: name(grill) }))).toBeVisible()
    expect(screen.queryByText(auto.allStations)).toBeNull()
    page.rerender(<Screen>{toggle({ stationId: drinks.id })}</Screen>)
    expect(screen.getByText(sentence(auto.stationScope, { station: name(drinks) }))).toBeVisible()
    page.rerender(<Screen>{toggle({ allStations: true })}</Screen>)
    expect(screen.getByText(auto.allStations)).toBeVisible()
    expect(screen.queryByText(sentence(auto.stationScope, { station: name(drinks) }))).toBeNull()
    page.rerender(<Screen>{toggle()}</Screen>)
    expect(screen.queryByText(auto.allStations)).toBeNull()
    // A station and every station at once: the screen says what it prints for, the station.
    page.rerender(<Screen>{toggle({ stationId: grill.id, allStations: true })}</Screen>)
    expect(screen.getByText(sentence(auto.stationScope, { station: name(grill) }))).toBeVisible()
    expect(screen.queryByText(auto.allStations)).toBeNull()
    expectTargets(page.container)
  })

  it.each([
    ['pos', 'cashier', true], ['pos', 'cashier_kds', true], ['pos', 'kds', false], ['pos', 'kitchen_pc', false],
    ['kds', 'kitchen_pc', true], ['kds', 'cashier', false], ['kds', 'cashier_kds', false], ['kds', 'kds', false],
  ] as const)('is offered on the %s screen in output mode %s only when that screen prints (AC-091)', (screenName, mode, shown) => {
    show(toggle({ screen: screenName, mode }), locale)
    expect(document.querySelector('[data-print-branch]') !== null).toBe(shown)
  })

  it('reads its state from the station state of the device, or from the legacy state while that is all there is', async () => {
    // A device that only knew the legacy switch: the station state is read through it.
    localStorage.setItem(v1, JSON.stringify({ enabledFor: 'pos', printedBatchIds: [batchId] }))
    const first = show(toggle({ stationId: grill.id }), locale)
    expect(screen.getByRole('button', { name: onName })).toHaveAttribute('aria-pressed', 'true')
    // A station state, once there is one, is the one that counts.
    localStorage.setItem(v2, stationState('kds'))
    first.unmount()
    const second = show(toggle({ stationId: grill.id }), locale)
    expect(await second.findByRole('button', { name: offName })).toHaveAttribute('aria-pressed', 'false')
    // A state that cannot be read blocks the switch instead of guessing.
    localStorage.setItem(v2, '{not json')
    second.unmount()
    const third = show(toggle({ stationId: grill.id }), locale)
    expect(await third.findByRole('alert')).toHaveTextContent(auto.unavailable)
    expect(screen.getByRole('button', { name: offName })).toBeDisabled()
  })

  it('clears the station state and the legacy state together when the operator resets the branch', async () => {
    localStorage.setItem(v2, stationState('pos'))
    localStorage.setItem(v1, JSON.stringify({ enabledFor: 'pos', printedBatchIds: [batchId] }))
    kitchen({ list: () => [] })
    show(toggle({ stationId: grill.id }), locale)
    expect(screen.getByRole('button', { name: onName })).toHaveAttribute('aria-pressed', 'true')
    await press(screen.getByRole('button', { name: auto.reset }))
    // Nothing is cleared before the operator confirms.
    expect(localStorage.getItem(v2)).not.toBeNull()
    await press(screen.getByRole('button', { name: auto.confirm }))
    expect([localStorage.getItem(v2), localStorage.getItem(v1)]).toEqual([null, null])
    expect(screen.getByRole('button', { name: offName })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText(auto.allStations)).toBeNull()
  })

  it('keeps the switch across a change of station, reads a baseline for the new station, and prints nothing historical', async () => {
    localStorage.setItem(v2, stationState('pos'))
    // The routed batch is on the board from the start. A second mixed batch, with portions of its own, comes later:
    // the third read of the list, which is the poll after its notification, carries it.
    const freshGrill = '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5a14'
    const freshPortions = [portion(grill, { id: freshGrill }), portion(drinks, { id: freshPortion })]
    const movedLines: Array<[Line, string]> = [[grillLine, freshGrill], [drinksLine, freshPortion], [juiceLine, freshPortion]]
    const fresh: Partial<TicketDetail> = { orderNo: 'RO-000212', batchNo: 2, portions: freshPortions,
      printItems: movedLines.map(([line, portionId]) => ({ ...line, stationPortionId: portionId })) }
    const server = kitchen({ detail: { [freshId]: fresh }, list: count => (count < 3 ? [row()] : [row(), row(freshId, freshPortions)]) })
    const page = show(toggle({ stationId: grill.id }), locale)
    expect(screen.getByRole('button', { name: onName })).toHaveAttribute('aria-pressed', 'true')
    expect(server.reads).toEqual([baselineUrl(grill.id)])
    page.rerender(<Screen>{toggle({ stationId: drinks.id })}</Screen>)
    expect(screen.getByText(sentence(auto.stationScope, { station: name(drinks) }))).toBeVisible()
    // The switch did not go off with the change, and the new station reads a baseline of its own.
    expect(screen.getByRole('button', { name: onName })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(server.reads).toEqual([baselineUrl(grill.id), baselineUrl(drinks.id)]))
    // The batch both selections found on the board is historical work: neither a poll nor its notification prints it.
    await poll()
    await announce(batchId)
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.claims).toEqual([])
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual([])
    // Work that arrives for two stations prints the selected station only, as the original of that station.
    await announce(freshId)
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    const [title, html, paperLocale, settings, automatic] = jest.mocked(printPrepared).mock.calls[0]
    expect([title, paperLocale, automatic]).toEqual([t.ticket + ' · ' + name(drinks), locale, true])
    expect(settings.paperSize).toBe('thermal_80mm')
    expect(html).toContain('<div class="station-heading"><strong><bdi>' + name(drinks) + '</bdi></strong></div>')
    expect(html).toContain('<bdi dir="ltr">RO-000212</bdi>')
    expect(html).toContain('<bdi>Mint Lemonade</bdi>')
    for (const text of ['RO-000211', 'Mixed Grill', 'No onion', '<strong>' + t.copy + '</strong>']) expect(html).not.toContain(text)
    expect(server.claims).toEqual([{ stationId: drinks.id, body: {
      branchId, screen: 'cashier', stationId: drinks.id, automatic: true, expectedUpdatedAt: '2026-12-14T10:00:02.000Z' } }])
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual([freshPortion])
    // The poll that confirms the new batch offers it again; the reservation of this device keeps it off the paper.
    await poll()
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(1)
    expect(server.claims).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  const automatic: Array<[string, string[], string]> = [
    // [what was refused on the claim, the stations whose claim it refuses, the sentence the operator reads]
    ['the claim of one station', [grill.id], auto.partialFailed],
    ['the claim of every station', [grill.id, drinks.id], auto.failed],
  ]
  it.each(automatic)('tells the operator in words when %s of a batch is refused while it prints for every station', async (_case, refused, sentenceSpoken) => {
    localStorage.setItem(v2, stationState('pos'))
    const server = kitchen({ list: () => [], claim: stationId => (stationId !== undefined && refused.includes(stationId) ? 500 : undefined) })
    show(toggle({ allStations: true }), locale)
    expect(server.reads).toEqual([baselineUrl()])
    await announce(batchId)
    // Drinks, first in the order of the stations, printed its own original under its own name, or nothing did.
    const printedTitles = jest.mocked(printPrepared).mock.calls.map(call => call[0])
    expect(printedTitles).toEqual(refused.includes(drinks.id) ? [] : [t.ticket + ' · ' + name(drinks)])
    expect(server.claims.map(entry => entry.stationId)).toEqual([drinks.id, grill.id])
    expect((await screen.findByRole('alert')).textContent).toBe(sentenceSpoken)
    for (const [, html] of jest.mocked(printPrepared).mock.calls) {
      expect(html).not.toContain('Mixed Grill')
      expect(html).not.toContain('<strong>' + t.copy + '</strong>')
    }
    // What printed stays claimed on this device: the same notification does not print it again.
    await announce(batchId)
    expect(jest.mocked(printPrepared)).toHaveBeenCalledTimes(printedTitles.length)
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual(printedTitles.length ? [drinks.portion] : [])
  })

  it('prints nothing, and says that printing failed, when the station read of a creation comes back under another kitchen scope', async () => {
    localStorage.setItem(v2, stationState('pos'))
    const server = kitchen({ list: () => [], read: stationId => (stationId === grill.id
      ? { body: ticket(grill.id), headers: { 'X-Kitchen-Scope': 'scope-kitchen-b' } } : undefined) })
    show(toggle({ stationId: grill.id }), locale)
    expect(server.reads).toEqual([baselineUrl(grill.id)])
    await announce(batchId)
    // The batch answers under another scope: it is not the work the observer of this scope asked for.
    expect(jest.mocked(printPrepared)).not.toHaveBeenCalled()
    expect(server.reads).toEqual([baselineUrl(grill.id), scopedRead(grill.id)])
    expect(server.claims).toEqual([])
    expect((await screen.findByRole('alert')).textContent).toBe(auto.failed)
    expect(readStationDevice(tenantId, branchId).printedPortionIds).toEqual([])
  })

  it('finishes a change of the switch that was on its way when the station changed, and shows the state it reached', async () => {
    // The lock is granted once the test opens it: the change is still on its way when the station changes.
    const gate = hold()
    Object.defineProperty(navigator, 'locks', { configurable: true, writable: true, value: {
      request: async (_name: string, callback: () => unknown) => { await gate.opened; return callback() },
    } })
    const server = kitchen({ list: () => [] })
    const page = show(toggle({ stationId: grill.id }), locale)
    expect(screen.getByRole('button', { name: offName })).toHaveAttribute('aria-pressed', 'false')
    await press(screen.getByRole('button', { name: offName }))
    expect(screen.getByRole('button', { name: offName })).toBeDisabled()
    page.rerender(<Screen>{toggle({ stationId: drinks.id })}</Screen>)
    gate.release()
    await settle()
    // The switch reached "on" for the device, and the screen of the new station says so and follows the new station.
    expect(readStationDevice(tenantId, branchId).enabledFor).toBe('pos')
    expect(screen.getByRole('button', { name: onName })).toHaveAttribute('aria-pressed', 'true')
    expect(server.reads).toEqual([baselineUrl(drinks.id)])
  })

  it('says that coordination is unavailable, in the language of the screen, where Web Locks are missing', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, writable: true, value: undefined })
    const page = show(toggle({ stationId: grill.id }), locale)
    expect(await screen.findByRole('alert')).toHaveTextContent(auto.unavailable)
    expect(screen.getByRole('button', { name: offName })).toBeDisabled()
    expectTargets(page.container)
  })
})

const SUBMITTED = '2026-12-20T10:30:00.000Z'
const HANDED = '2026-12-20T10:32:00.000Z'
const OPEN: History = { revision: 1, disposition: 'unspecified', reportedAt: SUBMITTED }
const steak: LocalStationItem = { restaurantOrderItemId: '88888888-8888-4888-8888-888888888888', itemName: 'Steak', quantity: 2, notes: 'Medium', modifiers: [] }
const cola: LocalStationItem = { restaurantOrderItemId: '99999999-9999-4999-8999-999999999999', itemName: 'Cola', quantity: 1, notes: null, modifiers: [{ id: 'no-ice', name: 'No ice' }] }
/** A receipt of one station of the offline batch; its history and its print evidence are those of that station. */
const offlinePortion = (station: Station, items: LocalStationItem[], history: History[] = [OPEN],
  print: LocalStationPortion['print'] = { status: 'unclaimed' }): LocalStationPortion => ({
  stationId: station.id, stationName: station.name, stationNameAr: station.nameAr, isGeneral: false,
  routingSourceVersion: 1, routingRevision: 7, items, history, print,
})
/** An offline batch that the routing split between Grill (the steak) and Drinks (the cola). */
const routedOffline = (portions: LocalStationPortion[] = [offlinePortion(grill, [steak]), offlinePortion(drinks, [cola])]): DisplayBatch => ({
  batchId: '66666666-6666-4666-8666-666666666666', clientOrderId: '77777777-7777-4777-8777-777777777777', orderType: 'takeaway',
  submittedAt: SUBMITTED, routingVersion: 1, routingRevision: 7, history: [OPEN], items: [steak, cola], portions,
})

describe.each(LOCALES)('OfflineTicket of a batch routed to Grill and Drinks in %s', locale => {
  const { offline, kitchen, dir } = words(locale)
  const name = (station: Station) => stationName(station, locale)
  type TicketProps = Parameters<typeof OfflineTicket>[0]
  const section = () => screen.getByTestId('offline-ticket')
  const pick = (station: Station) => within(section()).getByRole('button', { name: name(station) })
  const printButton = () => within(section()).getByRole('button', { name: offline.print })
  const heading = () => within(section()).getByRole('heading', { level: 3 })
  const notice = () => within(section()).findByRole('alert')
  type Reserve = (stationId: string) => Promise<void>
  type ReportStation = (stationId: string, choice: Handoff) => Promise<void>
  type Report = (choice: Handoff) => Promise<void>
  /** The three ways a register lets the ticket reserve an original, with the call each must make first. */
  function register(way: 'reserve' | 'reportStation' | 'report') {
    const reserveStation = jest.fn<ReturnType<Reserve>, Parameters<Reserve>>(async stationId => { void stationId })
    const reportStation = jest.fn<ReturnType<ReportStation>, Parameters<ReportStation>>(async () => undefined)
    const report = jest.fn<ReturnType<Report>, Parameters<Report>>(async () => undefined)
    const props: Partial<TicketProps> = way === 'reportStation'
      ? { reportStation, stationId: grill.id }
      : way === 'reserve' ? { reserveStation } : {}
    const first = way === 'reserve' ? reserveStation : way === 'reportStation' ? reportStation : report
    const others = way === 'reserve' ? [reportStation, report] : way === 'reportStation' ? [report] : [reserveStation, reportStation]
    return { report, props, first, others }
  }

  it('asks for the station before it offers a ticket, when the register names none', () => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const { container } = renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} />, { locale })
    expect(section()).toHaveAttribute('dir', dir)
    expect(within(section()).getByText(offline.selectStation)).toBeVisible()
    expect(pick(grill)).toHaveAttribute('aria-pressed', 'false')
    expect(pick(drinks)).toHaveAttribute('aria-pressed', 'false')
    // No station is chosen, so there is no ticket: nothing to print, nothing to report, and nothing wrong.
    expect(section().querySelector('h3')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: offline.print })).toBeNull()
    expect(screen.queryByRole('button', { name: kitchen.handed })).toBeNull()
    expect(report).not.toHaveBeenCalled()
    expectTargets(container)
  })

  it('prints the ticket of the station the operator chose, and the work of that station alone (plan.md 13.4)', async () => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const printed = printWindow()
    const { container } = renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} />, { locale })
    await press(pick(grill))
    expect(pick(grill)).toHaveAttribute('aria-pressed', 'true')
    expect(pick(drinks)).toHaveAttribute('aria-pressed', 'false')
    expect(heading()).toHaveTextContent([offline.title, name(grill), offline.stationOriginal].join(' · '))
    expect(section()).toHaveTextContent('2 × Steak')
    expect(section()).toHaveTextContent('Medium')
    expect(section()).not.toHaveTextContent('Cola')
    expect(section()).toHaveAttribute('dir', dir)
    await press(printButton())
    expect(printed.print).toHaveBeenCalledTimes(1)
    const written = printed.write.mock.calls[0][0]
    expect(written).toContain('<html dir="' + dir + '">')
    expect(written).toContain('<h1>' + offline.title + ' · ' + name(grill) + '</h1>')
    expect(written).toContain('<p><bdi>2 × Steak</bdi></p>')
    expect(written).toContain('<p><bdi>Medium</bdi></p>')
    for (const text of ['Cola', 'No ice', name(drinks), offline.copy]) expect(written).not.toContain(text)
    expectTargets(container)
  })

  it.each([
    ['with a reservation of the station, which it saves first', 'reserve'],
    ['with a handoff it reports for the station', 'reportStation'],
    ['with a handoff it reports for the batch', 'report'],
  ] as const)('reserves the original before it opens the document %s (plan.md 13.4)', async (_case, way) => {
    const { report, props, first, others } = register(way)
    const printed = printWindow()
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} {...props} />, { locale })
    if (way !== 'reportStation') await press(pick(grill))
    expect(heading()).toHaveTextContent(offline.stationOriginal)
    await press(printButton())
    expect(printed.print).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(1)
    // The reservation is asked for before the window is written to.
    expect(first.mock.invocationCallOrder[0]).toBeLessThan(printed.write.mock.invocationCallOrder[0])
    expect(first.mock.calls).toEqual([way === 'reserve' ? [grill.id] : way === 'reportStation' ? [grill.id, 'uncertain'] : ['uncertain']])
    for (const other of others) expect(other).not.toHaveBeenCalled()
  })

  it('prints a COPY once the original of the station is claimed on record, and reserves nothing again', async () => {
    const claimed = offlinePortion(grill, [steak], [OPEN, { revision: 2, disposition: 'uncertain', reportedAt: HANDED }],
      { status: 'reserved', updatedAt: HANDED })
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const reserveStation = jest.fn(async (_stationId: string) => undefined)
    const printed = printWindow()
    renderWithIntl(<OfflineTicket batch={routedOffline([claimed, offlinePortion(drinks, [cola])])} locale={locale}
      report={report} reserveStation={reserveStation} tablet={false} />, { locale })
    await press(pick(grill))
    expect(heading()).toHaveTextContent([offline.title, name(grill), offline.copy].join(' · '))
    await press(printButton())
    expect(printed.write.mock.calls[0][0]).toContain('<h1>' + offline.copy + ' · ' + offline.title + ' · ' + name(grill) + '</h1>')
    expect(reserveStation).not.toHaveBeenCalled()
    expect(report).not.toHaveBeenCalled()
    // The claim of Grill leaves Drinks its own original.
    await press(pick(drinks))
    expect(heading()).toHaveTextContent([offline.title, name(drinks), offline.stationOriginal].join(' · '))
  })

  const copyHeading = () => [offline.title, name(grill), offline.copy].join(' · ')
  it.each(['reserved', 'copy'] as const)('prints a COPY, and reserves nothing, for a station whose original is %s on record', async state => {
    // The batch of this register still calls the portion unclaimed: the record of the station is what counts.
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const printed = printWindow()
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false}
      stationStates={{ [grill.id]: state }} />, { locale })
    await press(pick(grill))
    expect(heading()).toHaveTextContent(copyHeading())
    await press(printButton())
    expect(printed.print).toHaveBeenCalledTimes(1)
    expect(printed.write.mock.calls[0][0]).toContain('<h1>' + offline.copy + ' · ' + offline.title + ' · ' + name(grill) + '</h1>')
    expect(report).not.toHaveBeenCalled()
    expect(within(section()).queryByRole('alert')).toBeNull()
    // What another device claimed says nothing about the sibling: Drinks keeps its original.
    await press(pick(drinks))
    expect(heading()).toHaveTextContent([offline.title, name(drinks), offline.stationOriginal].join(' · '))
  })

  // [why nothing of this batch is an original any more, the props that say so]
  const settled: Array<[string, Partial<TicketProps>]> = [['frozen', { frozen: true }], ['confirmed', { confirmed: true }]]
  it.each(settled)('prints a COPY, and reserves nothing, for a station of a batch that is %s', async (_case, props) => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const printed = printWindow()
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} {...props} />, { locale })
    await press(pick(grill))
    expect(heading()).toHaveTextContent(copyHeading())
    await press(printButton())
    expect(printed.print).toHaveBeenCalledTimes(1)
    expect(printed.write.mock.calls[0][0]).toContain('<h1>' + offline.copy + ' · ' + offline.title + ' · ' + name(grill) + '</h1>')
    expect(report).not.toHaveBeenCalled()
    expect(within(section()).queryByRole('alert')).toBeNull()
  })

  // [what keeps the batch from being changed, the props that say so]
  const unsettled: Array<[string, Partial<TicketProps>]> = [
    ['in flight', { inFlight: true }], ['waiting for its sync', { pending: true }],
    ['uploading the station', { stationStates: { [grill.id]: 'uploading' } }],
  ]
  it.each(unsettled)('says COPY for a station of a batch that is %s, and offers no print until it settles', async (_case, props) => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} {...props} />, { locale })
    await press(pick(grill))
    expect(heading()).toHaveTextContent(copyHeading())
    expect(printButton()).toBeDisabled()
    expect(report).not.toHaveBeenCalled()
  })

  it('prints the station the register named without asking, and the work of that station alone', async () => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const printed = printWindow()
    const { container } = renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} stationId={drinks.id} tablet={false} />, { locale })
    expect(screen.queryByText(offline.selectStation)).toBeNull()
    expect(section().querySelectorAll('button[aria-pressed]')).toHaveLength(0)
    expect(heading()).toHaveTextContent([offline.title, name(drinks), offline.stationOriginal].join(' · '))
    await press(printButton())
    const written = printed.write.mock.calls[0][0]
    expect(written).toContain('<h1>' + offline.title + ' · ' + name(drinks) + '</h1>')
    expect(written).toContain('<p><bdi>1 × Cola</bdi></p>')
    expect(written).toContain('<p><bdi>No ice</bdi></p>')
    for (const text of ['Steak', 'Medium', name(grill)]) expect(written).not.toContain(text)
    expect(report).toHaveBeenCalledWith('uncertain')
    expectTargets(container)
  })

  it('says that the station ticket could not be printed when the browser refuses the window', async () => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const blocked = jest.spyOn(window, 'open').mockReturnValue(null)
    opened = blocked
    const { container } = renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} />, { locale })
    await press(pick(grill))
    await press(printButton())
    expect(blocked).toHaveBeenCalledWith('', '_blank')
    expect(await notice()).toHaveTextContent(offline.stationFailed)
    // Nothing was reserved for a document that never opened, and the operator can try again.
    expect(report).not.toHaveBeenCalled()
    expect(printButton()).toBeEnabled()
    expectTargets(container)
  })

  it('closes a window that could not carry the document, and says so', async () => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    const printed = printWindow()
    printed.frame.closed = true
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} tablet={false} />, { locale })
    await press(pick(grill))
    await press(printButton())
    expect(printed.write).toHaveBeenCalled()
    expect(printed.print).not.toHaveBeenCalled()
    expect(printed.close).toHaveBeenCalledTimes(1)
    expect(await notice()).toHaveTextContent(offline.stationFailed)
  })

  it('says so, and offers nothing to print, for a station that has no portion in the batch', async () => {
    const report = jest.fn(async (_choice: Handoff) => undefined)
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={report} stationId={steakVoid.id} tablet={false} />, { locale })
    expect(await notice()).toHaveTextContent(offline.stationFailed)
    expect(screen.queryByRole('button', { name: offline.print })).toBeNull()
    expect(section().querySelector('h3')).toBeNull()
    expect(report).not.toHaveBeenCalled()
  })

  it('offers no printing where only a screen is available, and still tells the stations apart', () => {
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={jest.fn(async (_choice: Handoff) => undefined)} tablet />, { locale })
    expect(pick(grill)).toBeVisible()
    expect(screen.queryByRole('button', { name: offline.print })).toBeNull()
  })

  it('leaves the ticket to the receipts of every station when the register reports per station', () => {
    renderWithIntl(<OfflineTicket batch={routedOffline()} locale={locale} report={jest.fn(async (_choice: Handoff) => undefined)}
      reportStation={jest.fn(async (_stationId: string, _choice: Handoff) => undefined)} tablet={false} />, { locale })
    expect(screen.getByTestId('offline-station-receipts')).toBeVisible()
    expect(screen.queryByTestId('offline-ticket')).toBeNull()
    expect(screen.queryByText(offline.selectStation)).toBeNull()
  })
})

/** The sentences slice 5B added, as `[key, English, Arabic]`. */
const SLICE_5B: ReadonlyArray<readonly [string, string, string]> = [
  ['restaurant.autoPrint.stationScope', enRestaurant.autoPrint.stationScope, arRestaurant.autoPrint.stationScope],
  ['restaurant.autoPrint.allStations', enRestaurant.autoPrint.allStations, arRestaurant.autoPrint.allStations],
  ['restaurant.autoPrint.partialFailed', enRestaurant.autoPrint.partialFailed, arRestaurant.autoPrint.partialFailed],
  ['restaurant.printing.printAllStations', enRestaurant.printing.printAllStations, arRestaurant.printing.printAllStations],
  ['restaurant.printing.partialFailed', enRestaurant.printing.partialFailed, arRestaurant.printing.partialFailed],
  ['restaurant.printing.stationFailed', enRestaurant.printing.stationFailed, arRestaurant.printing.stationFailed],
  ['restaurant.printing.selectStation', enRestaurant.printing.selectStation, arRestaurant.printing.selectStation],
  ['print.offlineKitchen.selectStation', enPrint.offlineKitchen.selectStation, arPrint.offlineKitchen.selectStation],
  ['print.offlineKitchen.stationOriginal', enPrint.offlineKitchen.stationOriginal, arPrint.offlineKitchen.stationOriginal],
  ['print.offlineKitchen.stationFailed', enPrint.offlineKitchen.stationFailed, arPrint.offlineKitchen.stationFailed],
]
const placeholders = (template: string) => (template.match(/\{[a-zA-Z]+\}/g) ?? []).sort()

describe('the messages of slice 5B', () => {
  it.each(SLICE_5B)('says %s in Arabic as well as in English, with the same placeholders', (key, english, arabic) => {
    expect(english).toMatch(/\S/)
    expect(english).not.toMatch(ARABIC)
    expect(arabic).toMatch(ARABIC)
    expect(arabic).not.toBe(english)
    expect([english, arabic].map(sentence => sentence === sentence.trim())).toEqual([true, true])
    expect(placeholders(arabic)).toEqual(placeholders(english))
    // Every placeholder is one the screens fill in with a value they have.
    for (const name of placeholders(english)) expect(['{station}', '{succeeded}', '{total}']).toContain(name)
    // Neither sentence is a key left as it is, or an empty message.
    expect([english, arabic].some(sentence => /^[a-z]+\.[a-zA-Z.]+$/.test(sentence))).toBe(false)
  })

  it.each([
    ['restaurant.autoPrint.stationScope', 'Station: {station}', 'المحطة: {station}'],
    ['restaurant.autoPrint.allStations', 'All stations', 'جميع المحطات'],
    ['restaurant.autoPrint.partialFailed', 'One or more station tickets failed to print automatically. Print missed stations manually.',
      'تعذرت الطباعة التلقائية لتذكرة محطة أو أكثر. اطبع المحطات الفائتة يدويًا.'],
    ['restaurant.printing.printAllStations', 'Print all stations', 'طباعة كل المحطات'],
    ['restaurant.printing.partialFailed', 'Printed {succeeded} of {total} stations. Check the printer and retry failed stations manually.',
      'تمت طباعة {succeeded} من {total} محطات. افحص الطابعة وأعد طباعة المحطات المتعثرة يدويًا.'],
    ['restaurant.printing.stationFailed', 'Could not print {station}. Check the printer before retrying.',
      'تعذرت طباعة تذكرة {station}. افحص الطابعة قبل إعادة المحاولة.'],
    ['restaurant.printing.selectStation', 'Select a station to print', 'اختر محطة للطباعة'],
    ['print.offlineKitchen.selectStation', 'Select station', 'اختر المحطة'],
    ['print.offlineKitchen.stationOriginal', 'Original', 'أصلية'],
    ['print.offlineKitchen.stationFailed', 'Could not print station ticket. Show the ticket and verify handoff.',
      'تعذر طباعة تذكرة المحطة. اعرض التذكرة وتحقق من التسليم.'],
  ] as const)('keeps the sentence of %s as the screens were written against it', (key, english, arabic) => {
    const found = SLICE_5B.find(([path]) => path === key)
    if (!found) throw new Error(key + ' is not in the table of the sentences of slice 5B')
    expect(found.slice(1)).toEqual([english, arabic])
  })

  it('publishes every sentence the print screens read under the same key in both languages', () => {
    type Group = Record<string, string>
    const groups: Array<[string, Group, Group]> = [
      ['restaurant.autoPrint', enRestaurant.autoPrint, arRestaurant.autoPrint],
      ['restaurant.printing', enRestaurant.printing, arRestaurant.printing],
      ['restaurant.offlineKitchen', enRestaurant.offlineKitchen, arRestaurant.offlineKitchen],
      ['print.offlineKitchen', enPrint.offlineKitchen, arPrint.offlineKitchen],
    ]
    for (const [group, english, arabic] of groups) {
      expect(Object.keys(arabic).sort()).toEqual(Object.keys(english).sort())
      // Every sentence is translated: none is left in English in the Arabic catalogue.
      const leftInEnglish = Object.keys(english).filter(key => !ARABIC.test(arabic[key] ?? ''))
      expect(leftInEnglish.map(key => group + '.' + key)).toEqual([])
      // No sentence is empty in either language.
      const empty = Object.keys(english).filter(key => !english[key]?.trim() || !arabic[key]?.trim())
      expect(empty.map(key => group + '.' + key)).toEqual([])
    }
    // The four groups are the ones the print screens of this slice read from.
    expect(new Set(groups.map(([group]) => group)).size).toBe(groups.length)
  })
})
