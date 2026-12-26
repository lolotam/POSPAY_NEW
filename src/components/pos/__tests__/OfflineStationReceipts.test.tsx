/**
 * Station 5.5 (022), slice 4C: the offline register keeps one receipt per
 * kitchen station (T092; exercises the components of T102 and the text of T103).
 *
 * AC-080 one batch, one receipt per station. AC-081 a local save, each handoff
 * and a server confirmation stay distinct. AC-085 and AC-086 a station resolves
 * on its own, and an inactive one is never sent to again. AC-088 what needs a
 * connection. AC-090 the review shows the evidence, never the proofs.
 * AC-118 targets, names and reading directions.
 *
 * Nothing reaches a server: `fetch`, `window.open` and the bill store are
 * replaced per test and restored in a `finally`.
 */
import userEvent from '@testing-library/user-event'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { AppLocale } from '@/i18n/config'
import { renderWithIntl } from '@/test-utils/intl'
import { OfflineDelivery } from '@/components/restaurant/OfflineDelivery'
import { OfflineBills, type RegisterMenu } from '../OfflineBills'
import { OfflineQueue } from '../OfflineQueue'
import { OfflineReview } from '../OfflineReview'
import { OfflineStationReceipts, type StationReceiptReviewPayload } from '../OfflineStationReceipts'
import { OfflineTicket } from '../OfflineTicket'
import type { DisplayBatch } from '@/lib/pos/offline/documents'
import type { LocalBatch, LocalBill } from '@/lib/pos/offline/queue'
import {
  buildDisabledOfflineKitchenRouting,
  parseOfflineKitchenRouting,
  validateStationPartition,
  type Handoff,
  type HandoffState,
  type History,
  type LocalStationItem,
  type LocalStationPortion,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import arPrint from '../../../../messages/ar/print.json'
import arPos from '../../../../messages/ar/pos.json'
import arRestaurant from '../../../../messages/ar/restaurant.json'
import arSales from '../../../../messages/ar/sales.json'
import enPrint from '../../../../messages/en/print.json'
import enPos from '../../../../messages/en/pos.json'
import enRestaurant from '../../../../messages/en/restaurant.json'
import enSales from '../../../../messages/en/sales.json'

// The online print action of a legacy ticket needs a company and a printer.
// These tests read only whether it is offered.
jest.mock('@/components/restaurant/KitchenPrintActions', () => ({ KitchenPrintActions: () => <span>Print confirmed</span> }))

const LOCALES = ['en', 'ar'] as const
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const BRANCH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_BRANCH_ID = 'abababab-abab-4bab-8bab-abababababab'
const GRILL_ID = '11111111-1111-4111-8111-111111111111'
const DRINKS_ID = '22222222-2222-4222-8222-222222222222'
const GENERAL_ID = '33333333-3333-4333-8333-333333333333'
const STEAK_ITEM_ID = '44444444-4444-4444-8444-444444444444'
const COLA_ITEM_ID = '55555555-5555-4555-8555-555555555555'
const BATCH_ID = '66666666-6666-4666-8666-666666666666'
const ORDER_ID = '77777777-7777-4777-8777-777777777777'
const STEAK_LINE_ID = '88888888-8888-4888-8888-888888888888'
const COLA_LINE_ID = '99999999-9999-4999-8999-999999999999'
const KITCHEN_ORDER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHER_ORDER_ID = 'cacacaca-caca-4cac-8cac-cacacacacaca'
const GRILL_PORTION_ID = 'dadadada-dada-4dad-8dad-dadadadadada'
const DRINKS_PORTION_ID = 'ebebebeb-ebeb-4ebe-8ebe-ebebebebebeb'
const SUBMITTED_AT = '2026-12-20T10:30:00.000Z'
const HANDED_AT = '2026-12-20T10:32:00.000Z'

const ROUTING: OfflineKitchenRoutingSnapshot = {
  version: 1,
  branchId: BRANCH_ID,
  enabled: true,
  revision: 7,
  generalStationId: GENERAL_ID,
  stations: [
    { id: GRILL_ID, name: 'Grill', nameAr: 'الشواية', isGeneral: false },
    { id: DRINKS_ID, name: 'Drinks', nameAr: 'المشروبات', isGeneral: false },
    { id: GENERAL_ID, name: 'General', nameAr: 'عام', isGeneral: true },
  ],
  routes: [
    { itemId: STEAK_ITEM_ID, stationId: GRILL_ID, source: 'item', fallback: false },
    { itemId: COLA_ITEM_ID, stationId: DRINKS_ID, source: 'category', fallback: false },
  ],
}

const words = (locale: AppLocale) => ({
  kitchen: (locale === 'ar' ? arRestaurant : enRestaurant).offlineKitchen,
  print: (locale === 'ar' ? arPrint : enPrint).offlineKitchen,
  pos: locale === 'ar' ? arPos : enPos,
  review: (locale === 'ar' ? arSales : enSales).offlineReview,
  dir: locale === 'ar' ? 'rtl' : 'ltr',
})

const stationLabels = (stationId: string) => {
  const station = ROUTING.stations.find(row => row.id === stationId)
  return { stationName: station?.name ?? '', stationNameAr: station?.nameAr ?? '' }
}
const stationName = (stationId: string, locale: AppLocale) =>
  locale === 'ar' ? stationLabels(stationId).stationNameAr : stationLabels(stationId).stationName

const STEAK: LocalStationItem = { restaurantOrderItemId: STEAK_LINE_ID, itemName: 'Steak', quantity: 2, notes: 'Medium', modifiers: [] }
const COLA: LocalStationItem = { restaurantOrderItemId: COLA_LINE_ID, itemName: 'Cola', quantity: 1, notes: null, modifiers: [{ id: 'no-ice', name: 'No ice' }] }
// A display copy of a batch may carry what the register knows about a line. A
// station card prints what the kitchen prepares, never a price.
const PRICED: Array<LocalStationItem & { unitPrice: string; currency: string }> = [
  { ...STEAK, unitPrice: '5.000', currency: 'KWD' },
  { ...COLA, unitPrice: '1.250', currency: 'KWD' },
]
const OPEN: History = { revision: 1, disposition: 'unspecified', reportedAt: SUBMITTED_AT }

/** The history of a receipt after one handoff report. */
const reported = (disposition: HandoffState, revision = 2): History[] => [OPEN, { revision, disposition, reportedAt: HANDED_AT }]

function portion(stationId: string, items: LocalStationItem[], history: History[] = [OPEN], print: LocalStationPortion['print'] = { status: 'unclaimed' }): LocalStationPortion {
  return {
    stationId,
    ...stationLabels(stationId),
    isGeneral: stationId === GENERAL_ID,
    routingSourceVersion: 1,
    routingRevision: ROUTING.revision,
    items,
    history,
    print,
  }
}

/** A batch that the routing split between Grill (the steak) and Drinks (the cola). */
function routedBatch(
  items: DisplayBatch['items'] = [STEAK, COLA],
  portions: LocalStationPortion[] = [portion(GRILL_ID, [STEAK]), portion(DRINKS_ID, [COLA])],
): DisplayBatch {
  return {
    batchId: BATCH_ID,
    clientOrderId: ORDER_ID,
    orderType: 'takeaway',
    submittedAt: SUBMITTED_AT,
    routingVersion: 1,
    routingRevision: ROUTING.revision,
    history: [OPEN],
    items,
    portions,
  }
}

function billWith(patch: Partial<LocalBill> = {}): LocalBill {
  return {
    clientOrderId: ORDER_ID,
    orderType: 'takeaway',
    localRevision: 1,
    items: [
      { id: STEAK_LINE_ID, itemId: STEAK_ITEM_ID, itemName: STEAK.itemName, quantity: STEAK.quantity, unitPrice: '5.000', notes: STEAK.notes, modifiers: STEAK.modifiers },
      { id: COLA_LINE_ID, itemId: COLA_ITEM_ID, itemName: COLA.itemName, quantity: COLA.quantity, unitPrice: '1.250', notes: COLA.notes, modifiers: COLA.modifiers },
    ],
    ...patch,
  }
}

type TicketProps = Parameters<typeof OfflineTicket>[0]
const ticket = (batch: DisplayBatch, locale: AppLocale, props: Partial<TicketProps> = {}) => (
  <OfflineTicket
    batch={batch}
    locale={locale}
    report={jest.fn(async (_choice: Handoff) => {})}
    reportStation={jest.fn(async (_stationId: string, _choice: Handoff) => {})}
    {...props}
  />
)

const card = (stationId: string) => screen.getByTestId(`station-receipt-${stationId}`)
const control = (stationId: string, label: string) => within(card(stationId)).getByRole('button', { name: label })
/** Every button of a station card, in order: print, handed, not handed, uncertain (on a tablet: the last three). */
const controls = (stationId: string) => Array.from(card(stationId).querySelectorAll('button'))
const syncStatus = (stationId: string) => within(card(stationId)).getByRole('status')

/** A press whose promise chain uses microtasks only: what it starts is finished when this resolves. */
async function press(target: HTMLElement) {
  await act(async () => { fireEvent.click(target) })
}

/**
 * A print window the browser allowed, standing in for `window.open`. Every
 * step of the print is recorded in `steps`, in order.
 */
function printWindow(steps: string[] = []) {
  const write = jest.fn((html: string) => { steps.push('write ' + html) })
  const print = jest.fn(() => { steps.push('print') })
  const close = jest.fn()
  const frame = {
    document: { open: jest.fn(), write, close: jest.fn(), fonts: { ready: Promise.resolve() } },
    closed: false,
    focus: jest.fn(),
    print,
    close,
  }
  const opened = jest.spyOn(window, 'open').mockReturnValue(frame as unknown as Window)
  return { frame, write, print, close, restore: () => opened.mockRestore() }
}

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> }
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, json: async () => body })

/** Answers `fetch` for one test; `restore` gives the environment its `fetch` back. */
function serve(answer: (init?: RequestInit) => Reply) {
  const fetcher = jest.fn(async (_url: string, init?: RequestInit): Promise<Reply> => answer(init))
  const prior = global.fetch
  global.fetch = fetcher as unknown as typeof fetch
  return { fetcher, restore: () => { global.fetch = prior } }
}
type Server = ReturnType<typeof serve>

/** What the PUT requests of a test carried. */
function requests(server: Server) {
  return server.fetcher.mock.calls
    .filter(([, init]) => init?.method === 'PUT')
    .map(([url, init]) => ({
      url,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      idempotencyKey: new Headers(init?.headers).get('Idempotency-Key'),
    }))
}

/** AC-118: a station control is a 44×44 button that says its name and shows where the focus is. */
function expectStationControl(target: HTMLElement) {
  expect(target.tagName).toBe('BUTTON')
  expect(target).toHaveAttribute('type', 'button')
  expect(target).toHaveClass('min-h-[44px]', 'min-w-[44px]', 'focus-visible:outline-2', 'focus-visible:outline-offset-2')
  expect(target).toHaveAccessibleName()
}

/** AC-118: every button of a rendered screen is a named 44×44 target, and no raw palette colour is used. */
function expectControlTargets(container: HTMLElement) {
  const buttons = Array.from(container.querySelectorAll('button'))
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) {
    expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(button).toHaveAccessibleName()
  }
  expect(container.innerHTML).not.toMatch(/gray-\d/)
}

/** A routed ticket as `GET /api/kitchen-orders` returns it: Grill uncertain, Drinks not handed. */
function kitchenTicket(grill: Record<string, unknown> = {}) {
  const station = (id: string, stationId: string, state: Record<string, unknown>) => ({
    id,
    stationId,
    ...stationLabels(stationId),
    handoffState: 'uncertain',
    handoffRevision: 2,
    deliveryRequired: true,
    stationActive: true,
    ...state,
  })
  return {
    id: KITCHEN_ORDER_ID,
    branchId: BRANCH_ID,
    orderNo: 'RO-000101',
    batchNo: 1,
    active: true,
    offlineHandoff: 'uncertain',
    offlineDeliveryRequired: true,
    offlineHandoffRevision: 2,
    routingVersion: 1,
    items: [
      { id: 'item-steak', itemName: 'Steak', quantity: 2, stationPortionId: GRILL_PORTION_ID },
      { id: 'item-cola', itemName: 'Cola', quantity: 1, stationPortionId: DRINKS_PORTION_ID },
      { id: 'item-fries', itemName: 'Fries', quantity: 1, stationPortionId: null },
    ],
    portions: [
      station(GRILL_PORTION_ID, GRILL_ID, grill),
      station(DRINKS_PORTION_ID, DRINKS_ID, { handoffState: 'not_handed', handoffRevision: 1 }),
    ],
  }
}

it('keeps its own routed fixture valid for the routing and the partition it is tested with', () => {
  expect(parseOfflineKitchenRouting(ROUTING)).toEqual(ROUTING)
  const itemIds = new Map([[STEAK_LINE_ID, STEAK_ITEM_ID], [COLA_LINE_ID, COLA_ITEM_ID]])
  expect(validateStationPartition(routedBatch(), ROUTING, itemIds)).toEqual({ ok: true })
  // The same receipt with a line routed elsewhere is refused: the pairs above are deliberate.
  expect(validateStationPartition(routedBatch(), ROUTING, new Map([[STEAK_LINE_ID, COLA_ITEM_ID]]))).toEqual({ ok: false, reason: 'ROUTING_MISMATCH' })
})

describe.each(LOCALES)('routed v1 receipts of OfflineTicket in %s', locale => {
  const { kitchen, print, pos, dir } = words(locale)
  const stationLabel = (stationId: string) => stationName(stationId, locale)
  const printLabel = (badge: string) => `${kitchen.printStation} · ${badge}`

  it('renders one card per station in its reading direction, with its own items and no price', () => {
    const { container } = renderWithIntl(ticket(routedBatch(PRICED), locale), { locale })
    const section = screen.getByTestId('offline-station-receipts')
    expect(screen.queryByTestId('offline-ticket')).toBeNull()
    expect(section).toHaveAttribute('dir', dir)
    expect(within(section).getByRole('heading', { level: 3 })).toHaveTextContent(kitchen.stationReceipts)
    expect(section.querySelector('header')).toHaveTextContent(kitchen.routingRevision.replace('{revision}', '7'))
    expect(section.textContent).not.toContain(SUBMITTED_AT)
    const grill = card(GRILL_ID)
    const drinks = card(DRINKS_ID)
    expect(within(grill).getByRole('heading', { level: 4 })).toHaveTextContent(stationLabel(GRILL_ID))
    expect(within(drinks).getByRole('heading', { level: 4 })).toHaveTextContent(stationLabel(DRINKS_ID))
    expect(grill).toHaveTextContent('2 × Steak')
    expect(grill).toHaveTextContent('Medium')
    expect(grill).not.toHaveTextContent('Cola')
    expect(grill).not.toHaveTextContent('No ice')
    expect(drinks).toHaveTextContent('1 × Cola')
    expect(drinks).toHaveTextContent('No ice')
    expect(drinks).not.toHaveTextContent('Steak')
    expect(drinks).not.toHaveTextContent('Medium')
    for (const entry of [grill, drinks]) {
      expect(entry.textContent).not.toMatch(/5\.000|1\.250|KWD/)
      expect(entry).toHaveTextContent(pos.offlineBills.takeaway)
    }
    expect(screen.queryByTestId(`station-receipt-${GENERAL_ID}`)).toBeNull()
    expect(container.innerHTML).not.toMatch(/gray-\d/)
  })

  it('tells a local save, an upload and a server confirmation apart, and never asserts a KDS receipt', () => {
    type Mode = Pick<TicketProps, 'inFlight' | 'pending' | 'confirmed' | 'frozen' | 'stationStates'>
    const local = kitchen.syncLocalOnly
    const copying = kitchen.printCopy
    const modes: Array<Mode & { sync: string; badge: string; mayReport: boolean; warned: boolean }> = [
      { sync: local, badge: kitchen.printOriginal, mayReport: true, warned: true },
      { inFlight: true, sync: kitchen.syncUploading, badge: copying, mayReport: false, warned: true },
      // A save still being written to this device closes the controls as well, and claims no upload.
      { pending: true, sync: local, badge: copying, mayReport: false, warned: true },
      { frozen: true, sync: local, badge: copying, mayReport: true, warned: true },
      { confirmed: true, sync: kitchen.syncConfirmed, badge: copying, mayReport: true, warned: false },
      { stationStates: { [GRILL_ID]: 'uploading' }, sync: kitchen.syncUploading, badge: copying, mayReport: false, warned: true },
      { stationStates: { [GRILL_ID]: 'confirmed' }, sync: kitchen.syncConfirmed, badge: copying, mayReport: true, warned: true },
      { stationStates: { [GRILL_ID]: 'reserved' }, sync: local, badge: kitchen.printReserved, mayReport: true, warned: true },
      { stationStates: { [GRILL_ID]: 'copy' }, sync: local, badge: copying, mayReport: true, warned: true },
    ]
    const page = renderWithIntl(ticket(routedBatch(), locale), { locale })
    for (const entry of modes) {
      const { sync, badge, mayReport, warned, ...mode } = entry
      page.rerender(ticket(routedBatch(), locale, mode))
      expect(syncStatus(GRILL_ID).textContent).toBe(`${sync} · ${kitchen.unspecified} · ${badge}`)
      if (mayReport) expect(control(GRILL_ID, kitchen.handed)).toBeEnabled()
      else expect(control(GRILL_ID, kitchen.handed)).toBeDisabled()
      if (warned) expect(screen.getByText(kitchen.noDisconnectedKdsReceipt)).toBeVisible()
      else expect(screen.queryByText(kitchen.noDisconnectedKdsReceipt)).toBeNull()
      if (mode.stationStates) {
        // What the register knows about Grill leaves Drinks exactly as it was.
        expect(syncStatus(DRINKS_ID).textContent).toBe(`${local} · ${kitchen.unspecified} · ${kitchen.printOriginal}`)
        expect(control(DRINKS_ID, kitchen.handed)).toBeEnabled()
      }
    }
    // A reservation the register wrote itself is read from the receipt.
    const reserved = routedBatch([STEAK, COLA], [
      portion(GRILL_ID, [STEAK], reported('uncertain'), { status: 'reserved', updatedAt: HANDED_AT }),
      portion(DRINKS_ID, [COLA]),
    ])
    page.rerender(ticket(reserved, locale))
    expect(syncStatus(GRILL_ID).textContent).toBe(`${local} · ${kitchen.uncertain} · ${kitchen.printReserved}`)
    expect(syncStatus(DRINKS_ID).textContent).toBe(`${local} · ${kitchen.unspecified} · ${kitchen.printOriginal}`)
  })

  const handoffs: Array<[HandoffState, boolean, boolean, boolean]> = [
    // [what was reported last, then whether "handed", "not handed" and "uncertain" may be reported next]
    ['unspecified', true, true, true],
    ['handed', false, false, false],
    ['not_handed', true, false, true],
    ['uncertain', true, false, false],
  ]
  it.each(handoffs)('shows the %s receipt and offers only the handoffs its rules allow', (state, handed, notHanded, uncertain) => {
    const choices: Array<[string, boolean]> = [[kitchen.handed, handed], [kitchen.not_handed, notHanded], [kitchen.uncertain, uncertain]]
    const grill = portion(GRILL_ID, [STEAK], state === 'unspecified' ? [OPEN] : reported(state))
    renderWithIntl(ticket(routedBatch([STEAK, COLA], [grill, portion(DRINKS_ID, [COLA])]), locale), { locale })
    const badge = state === 'unspecified' ? kitchen.printOriginal : kitchen.printCopy
    expect(syncStatus(GRILL_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen[state]} · ${badge}`)
    expect(syncStatus(DRINKS_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.unspecified} · ${kitchen.printOriginal}`)
    for (const [label, allowed] of choices) {
      if (allowed) expect(control(GRILL_ID, label)).toBeEnabled()
      else expect(control(GRILL_ID, label)).toBeDisabled()
    }
    for (const [label] of choices) expect(control(DRINKS_ID, label)).toBeEnabled()
  })

  it('keeps the pending state and the failure of one station away from the other', async () => {
    const waiting: Array<{ settle: () => void; refuse: (reason: Error) => void }> = []
    const reportStation = jest.fn((_stationId: string, _choice: Handoff) =>
      new Promise<void>((settle, refuse) => { waiting.push({ settle, refuse }) }))
    const labels = [kitchen.handed, kitchen.not_handed, kitchen.uncertain]
    const disabled = (stationId: string) => controls(stationId).map(button => button.disabled)
    const page = renderWithIntl(ticket(routedBatch(), locale, { reportStation }), { locale })

    // A handoff that is still being saved closes its own station only.
    fireEvent.click(control(GRILL_ID, kitchen.handed))
    expect(reportStation.mock.calls).toEqual([[GRILL_ID, 'handed']])
    for (const label of labels) {
      expect(control(GRILL_ID, label)).toBeDisabled()
      expect(control(DRINKS_ID, label)).toBeEnabled()
    }
    expect(control(GRILL_ID, printLabel(kitchen.printOriginal))).toBeDisabled()
    expect(control(DRINKS_ID, printLabel(kitchen.printOriginal))).toBeEnabled()

    // A failed save is reported to its own station only.
    await act(async () => { waiting[0].refuse(new Error('QuotaExceededError')) })
    expect(within(card(GRILL_ID)).getByRole('alert')).toHaveTextContent(print.failed)
    expect(within(card(DRINKS_ID)).queryByRole('alert')).toBeNull()
    expect(disabled(GRILL_ID)).toEqual([false, false, false, false])
    expect(reportStation).toHaveBeenCalledTimes(1)

    // What was saved for Grill closes only Grill.
    const settled = (state: HandoffState) =>
      routedBatch([STEAK, COLA], [portion(GRILL_ID, [STEAK], reported(state)), portion(DRINKS_ID, [COLA])])
    page.rerender(ticket(settled('handed'), locale, { reportStation }))
    expect(syncStatus(GRILL_ID)).toHaveTextContent(` · ${kitchen.handed} · `)
    expect(disabled(GRILL_ID)).toEqual([false, true, true, true])
    expect(disabled(DRINKS_ID)).toEqual([false, false, false, false])
    fireEvent.click(control(DRINKS_ID, kitchen.uncertain))
    expect(reportStation).toHaveBeenLastCalledWith(DRINKS_ID, 'uncertain')
    await act(async () => { waiting[1].settle() })
    expect(within(card(DRINKS_ID)).queryByRole('alert')).toBeNull()

    // An uncertain Drinks cannot report "not handed"; a not-handed Grill keeps its own choices.
    const notHanded = portion(GRILL_ID, [STEAK], reported('not_handed'))
    page.rerender(ticket(routedBatch([STEAK, COLA], [notHanded, portion(DRINKS_ID, [COLA])]), locale, { reportStation }))
    const before = disabled(GRILL_ID)
    expect(before).toEqual([false, false, true, false])
    page.rerender(ticket(routedBatch([STEAK, COLA], [notHanded, portion(DRINKS_ID, [COLA], reported('uncertain'))]), locale, { reportStation }))
    expect(disabled(DRINKS_ID)).toEqual([false, false, true, true])
    expect(disabled(GRILL_ID)).toEqual(before)
    fireEvent.click(control(GRILL_ID, kitchen.handed))
    expect(reportStation).toHaveBeenLastCalledWith(GRILL_ID, 'handed')
    await act(async () => { waiting.slice(2).forEach(request => request.settle()) })
  })

  it('reserves the original of one station before printing it and prints a COPY once it is claimed', async () => {
    const steps: string[] = []
    const reserveStation = jest.fn(async (stationId: string) => { steps.push(`reserve ${stationId}`) })
    const reportStation = jest.fn(async (stationId: string, choice: Handoff) => { steps.push(`report ${stationId} ${choice}`) })
    const printed = printWindow(steps)
    const prints = () => printed.print.mock.calls.length
    const written = () => printed.write.mock.calls.at(-1)?.[0] ?? ''
    try {
      const page = renderWithIntl(ticket(routedBatch(), locale, { reportStation, reserveStation, tablet: false }), { locale })
      await press(control(GRILL_ID, printLabel(kitchen.printOriginal)))
      expect(prints()).toBe(1)
      expect(steps).toEqual([`reserve ${GRILL_ID}`, expect.stringMatching(/^write <!doctype html>/), 'print'])
      expect(reserveStation.mock.calls).toEqual([[GRILL_ID]])
      expect(reportStation).not.toHaveBeenCalled()
      expect(written()).toContain(`<html dir="${dir}">`)
      expect(written()).toContain(`<h1>${print.title} · ${stationLabel(GRILL_ID)}</h1>`)
      expect(written()).toContain('<p><bdi>2 × Steak</bdi></p>')
      expect(written()).not.toContain('Cola')
      expect(written()).not.toContain(print.copy)

      // A reservation on record, or an original the server already took, prints a COPY and reserves nothing.
      const reserved = portion(GRILL_ID, [STEAK], reported('uncertain'), { status: 'reserved', updatedAt: HANDED_AT })
      const copies: Array<[DisplayBatch, Partial<TicketProps>, string]> = [
        [routedBatch([STEAK, COLA], [reserved, portion(DRINKS_ID, [COLA])]), {}, kitchen.printReserved],
        [routedBatch(), { stationStates: { [GRILL_ID]: 'copy' } }, kitchen.printCopy],
      ]
      for (const [batch, mode, badge] of copies) {
        const before = prints()
        steps.length = 0
        page.rerender(ticket(batch, locale, { reportStation, reserveStation, tablet: false, ...mode }))
        await press(control(GRILL_ID, printLabel(badge)))
        expect(prints()).toBe(before + 1)
        expect(steps).toEqual([expect.stringMatching(/^write <!doctype html>/), 'print'])
        expect(written()).toContain(`<h1>${print.copy} · ${print.title} · ${stationLabel(GRILL_ID)}</h1>`)
        expect(reserveStation).toHaveBeenCalledTimes(1)
        expect(reportStation).not.toHaveBeenCalled()
      }

      // Without a way to reserve, the original is reported as uncertain first: the safeguard of the physical handoff.
      steps.length = 0
      page.rerender(ticket(routedBatch(), locale, { reportStation, tablet: false }))
      await press(control(GRILL_ID, printLabel(kitchen.printOriginal)))
      expect(steps).toEqual([`report ${GRILL_ID} uncertain`, expect.stringMatching(/^write <!doctype html>/), 'print'])
    } finally {
      printed.restore()
    }
  })

  it('refuses to print when the browser blocks the window and names the station that asked', () => {
    const reserveStation = jest.fn(async (_stationId: string) => {})
    const reportStation = jest.fn(async (_stationId: string, _choice: Handoff) => {})
    const blocked = jest.spyOn(window, 'open').mockReturnValue(null)
    try {
      renderWithIntl(<OfflineStationReceipts batch={routedBatch()} locale={locale} reportStation={reportStation} reserveStation={reserveStation} tablet={false} />, { locale })
      fireEvent.click(control(GRILL_ID, printLabel(kitchen.printOriginal)))
      expect(blocked).toHaveBeenCalledWith('', '_blank')
      expect(within(card(GRILL_ID)).getByRole('alert')).toHaveTextContent(print.failed)
      expect(within(card(DRINKS_ID)).queryByRole('alert')).toBeNull()
      expect(reserveStation).not.toHaveBeenCalled()
      expect(reportStation).not.toHaveBeenCalled()
      expect(control(DRINKS_ID, printLabel(kitchen.printOriginal))).toBeEnabled()
      expect(control(DRINKS_ID, kitchen.handed)).toBeEnabled()
    } finally {
      blocked.mockRestore()
    }
  })

  it('closes a print window that failed and reports the failure to its station only', async () => {
    const reportStation = jest.fn(async (_stationId: string, _choice: Handoff) => {})
    const failed = printWindow()
    failed.frame.closed = true
    try {
      renderWithIntl(<OfflineStationReceipts batch={routedBatch()} locale={locale} reportStation={reportStation} tablet={false} />, { locale })
      await press(control(GRILL_ID, printLabel(kitchen.printOriginal)))
      // Without a reservation hook the original is reported as uncertain before the print is attempted.
      expect(reportStation.mock.calls).toEqual([[GRILL_ID, 'uncertain']])
      expect(failed.write).toHaveBeenCalled()
      expect(failed.print).not.toHaveBeenCalled()
      expect(failed.close).toHaveBeenCalledTimes(1)
      expect(within(card(GRILL_ID)).getByRole('alert')).toHaveTextContent(print.failed)
      expect(within(card(DRINKS_ID)).queryByRole('alert')).toBeNull()
      expect(control(DRINKS_ID, printLabel(kitchen.printOriginal))).toBeEnabled()
    } finally {
      failed.restore()
    }
  })

  it('offers no printing on a tablet and keeps every handoff choice', () => {
    renderWithIntl(<OfflineStationReceipts batch={routedBatch()} locale={locale} reportStation={jest.fn(async (_stationId: string, _choice: Handoff) => {})} tablet />, { locale })
    for (const stationId of [GRILL_ID, DRINKS_ID]) {
      expect(controls(stationId).map(button => button.textContent)).toEqual([kitchen.handed, kitchen.not_handed, kitchen.uncertain])
      expect(within(card(stationId)).getByRole('status')).toHaveTextContent(kitchen.printOriginal)
    }
  })

  it('gives every station control a 44×44 target, a visible focus and a name, and wraps long station names', () => {
    const longName = 'Grill — charcoal and open flame station with a name long enough to wrap on a phone'
    const longNameAr = 'الشواية — محطة الفحم والنار المكشوفة ذات اسم طويل بما يكفي ليلتف على الهاتف'
    const longItem = 'Steak — charcoal grilled tenderloin, eight ounces, with roasted vegetables and the house sauce'
    const longNote = 'Medium rare, no onion, cut before serving, sauce on a separate plate, a note long enough to wrap'
    const items: DisplayBatch['items'] = [{ ...STEAK, itemName: longItem, notes: longNote }, COLA]
    const grill = { ...portion(GRILL_ID, items.slice(0, 1)), stationName: longName, stationNameAr: longNameAr }
    const { container } = renderWithIntl(ticket(routedBatch(items, [grill, portion(DRINKS_ID, [COLA])]), locale, { tablet: false }), { locale })
    const entry = card(GRILL_ID)
    expect(within(entry).getByRole('heading', { level: 4 })).toHaveTextContent(locale === 'ar' ? longNameAr : longName)
    expect(entry).toHaveTextContent(`2 × ${longItem}`)
    expect(entry).toHaveTextContent(longNote)
    expect(entry).toHaveClass('min-w-0', 'break-words', '[overflow-wrap:anywhere]')
    expect(screen.getByTestId('offline-station-receipts')).toHaveClass('min-w-0', 'break-words')
    const [printButton, ...choices] = controls(GRILL_ID)
    expect(printButton.textContent).toBe(printLabel(kitchen.printOriginal))
    expect(choices.map(button => button.textContent)).toEqual([kitchen.handed, kitchen.not_handed, kitchen.uncertain])
    for (const button of [...controls(GRILL_ID), ...controls(DRINKS_ID)]) expectStationControl(button)
    expect(container.innerHTML).not.toMatch(/gray-\d/)
  })
})

describe.each(LOCALES)('OfflineBills with station routing in %s', locale => {
  const { kitchen, print, pos, dir } = words(locale)
  const stationLabel = (stationId: string) => stationName(stationId, locale)
  const menu: RegisterMenu = {
    currency: 'KWD',
    menu: [{ id: STEAK_ITEM_ID, name: 'Steak', price: '5.000' }, { id: COLA_ITEM_ID, name: 'Cola', price: '1.250' }],
    links: [{ id: 'no-ice', itemId: COLA_ITEM_ID, name: 'No ice', price: '0.000' }],
    tables: [],
    bills: [],
    kitchen: true,
  }
  const saver = () => jest.fn(async (bill: LocalBill, _operation: string, _body: object) => ({ ...bill, localRevision: bill.localRevision + 1 }))
  const billButton = () => screen.getByText(`${pos.offlineBills.bill} 1`)

  it('explains which operations need a connection, in the reading direction, whenever station routing applies', () => {
    const bills = (kitchenRouting: RegisterMenu['kitchenRouting']) => <OfflineBills data={{ ...menu, kitchenRouting }} locale={locale} save={saver()} />
    const page = renderWithIntl(bills(buildDisabledOfflineKitchenRouting(BRANCH_ID, 0)), { locale })
    expect(screen.queryByTestId('offline-unavailable-operations')).toBeNull()
    page.rerender(bills(ROUTING))
    const notice = screen.getByTestId('offline-unavailable-operations')
    expect(notice).toHaveAttribute('dir', dir)
    expect(notice).toHaveAttribute('role', 'note')
    const sentences = [kitchen.unavailableOfflineTitle, kitchen.unavailableOfflineConfig, kitchen.unavailableOfflineCorrections, kitchen.unavailableOfflineProtected]
    expect(new Set(sentences).size).toBe(4)
    for (const sentence of sentences) expect(within(notice).getByText(sentence)).toBeVisible()
    expectControlTargets(page.container)
    page.rerender(bills(null))
    expect(screen.queryByTestId('offline-unavailable-operations')).toBeNull()
  })

  it('keeps the explanation for a bill that already holds a routed batch, even with no routing prepared', () => {
    const data: RegisterMenu = { ...menu, kitchenRouting: null, bills: [billWith({ batches: [routedBatch()] })] }
    renderWithIntl(<OfflineBills data={data} locale={locale} save={saver()} />, { locale })
    expect(screen.queryByTestId('offline-unavailable-operations')).toBeNull()
    fireEvent.click(billButton())
    expect(screen.getByTestId('offline-unavailable-operations')).toHaveTextContent(kitchen.unavailableOfflineProtected)
    expect(screen.getByTestId('offline-station-receipts')).toHaveAttribute('dir', dir)
  })

  it('sends one batch with a portion per station and shows each station its own receipt, without prices', async () => {
    const save = saver()
    const data: RegisterMenu = { ...menu, kitchenRouting: ROUTING, bills: [billWith()] }
    const { container } = renderWithIntl(<OfflineBills data={data} locale={locale} save={save} />, { locale })
    fireEvent.click(billButton())
    expect(screen.queryByTestId('offline-station-receipts')).toBeNull()
    const send = screen.getByRole('button', { name: kitchen.send })
    expect(send).toBeEnabled()
    await press(send)
    expect(save).toHaveBeenCalledTimes(1)
    const [saved, operation, body] = save.mock.calls[0]
    const batch = body as LocalBatch
    expect(operation).toBe('kitchen.send')
    expect(batch.batchId).toMatch(UUID)
    expect(batch).toMatchObject({ clientOrderId: ORDER_ID, orderType: 'takeaway', routingVersion: 1, routingRevision: 7, submittedAt: expect.any(String) })
    expect(batch.items).toEqual([STEAK, COLA])
    expect(batch.portions?.map(entry => entry.stationId)).toEqual([GRILL_ID, DRINKS_ID])
    const [grill, drinks] = batch.portions ?? []
    expect(grill).toMatchObject({
      stationName: 'Grill',
      stationNameAr: 'الشواية',
      isGeneral: false,
      routingSourceVersion: 1,
      routingRevision: 7,
      print: { status: 'unclaimed' },
      items: [{ restaurantOrderItemId: STEAK_LINE_ID, itemName: 'Steak', quantity: 2, notes: 'Medium', modifiers: [] }],
    })
    expect(grill?.history).toEqual([{ revision: 1, disposition: 'unspecified', reportedAt: batch.submittedAt }])
    expect(drinks).toMatchObject({
      stationName: 'Drinks',
      stationNameAr: 'المشروبات',
      items: [{ restaurantOrderItemId: COLA_LINE_ID, itemName: 'Cola', quantity: 1, notes: null, modifiers: [{ id: 'no-ice', name: 'No ice' }] }],
    })
    expect(drinks?.history).toEqual(grill?.history)
    expect(saved.items.map(line => line.sentQuantity)).toEqual([2, 1])
    expect(saved.batches).toEqual([batch])

    // The bill lists its prices; the kitchen cards list what to prepare.
    expect(screen.getByText('2 × 5.000 Medium')).toBeVisible()
    expect(screen.getByText('1 × 1.250')).toBeVisible()
    const grillCard = card(GRILL_ID)
    const drinksCard = card(DRINKS_ID)
    expect(grillCard.closest('[data-testid="offline-station-receipts"]')).toHaveAttribute('dir', dir)
    expect(grillCard).toHaveTextContent(stationLabel(GRILL_ID))
    expect(grillCard).toHaveTextContent('2 × Steak')
    expect(grillCard).not.toHaveTextContent('Cola')
    expect(drinksCard).toHaveTextContent('1 × Cola')
    expect(drinksCard).toHaveTextContent('No ice')
    expect(drinksCard).not.toHaveTextContent('Steak')
    for (const entry of [grillCard, drinksCard]) expect(entry.textContent).not.toMatch(/5\.000|1\.250|KWD/)

    // Submitted quantities stay protected (AC-088).
    expect(screen.getByRole('button', { name: '+ Steak' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '\u2212 Steak' })).toBeDisabled()
    expect(screen.getByRole('button', { name: kitchen.send })).toBeDisabled()
    expectControlTargets(container)
  })

  it('sends an item without a station rule to the General station, under its bilingual name', async () => {
    const save = saver()
    const friesId = 'abcdefab-abcd-4abc-8abc-abcdefabcdef'
    const routing: OfflineKitchenRoutingSnapshot = {
      ...ROUTING,
      routes: [...ROUTING.routes, { itemId: friesId, stationId: GENERAL_ID, source: 'general', fallback: true }],
    }
    const fries = { id: 'fries-line', itemId: friesId, itemName: 'Fries', quantity: 1, unitPrice: '0.750', modifiers: [] }
    const data: RegisterMenu = { ...menu, menu: [...menu.menu, { id: friesId, name: 'Fries', price: '0.750' }], kitchenRouting: routing, bills: [billWith({ items: [...billWith().items, fries] })] }
    renderWithIntl(<OfflineBills data={data} locale={locale} save={save} />, { locale })
    fireEvent.click(billButton())
    await press(screen.getByRole('button', { name: kitchen.send }))
    const batch = save.mock.calls[0][2] as LocalBatch
    expect(parseOfflineKitchenRouting(routing)).toEqual(routing)
    expect(batch.portions?.map(entry => entry.stationId)).toEqual([GRILL_ID, DRINKS_ID, GENERAL_ID])
    expect(batch.portions?.[2]).toMatchObject({ stationName: 'General', stationNameAr: 'عام', isGeneral: true, items: [{ restaurantOrderItemId: 'fries-line', itemName: 'Fries', quantity: 1 }] })
    const general = card(GENERAL_ID)
    expect(within(general).getByRole('heading', { level: 4 })).toHaveTextContent(stationLabel(GENERAL_ID))
    expect(general).toHaveTextContent('1 × Fries')
    expect(general).not.toHaveTextContent('Steak')
    expect(card(GRILL_ID)).not.toHaveTextContent('Fries')
  })

  it('saves the handoff, then the print reservation, of one station without touching its sibling', async () => {
    const save = saver()
    const batch = routedBatch()
    const items = billWith().items.map(line => ({ ...line, sentQuantity: line.quantity }))
    const data: RegisterMenu = { ...menu, kitchenRouting: ROUTING, bills: [billWith({ items, batches: [batch] })] }
    renderWithIntl(<OfflineBills data={data} locale={locale} save={save} />, { locale })
    fireEvent.click(billButton())
    const untouched = batch.portions?.[1]

    await press(control(GRILL_ID, kitchen.handed))
    expect(save).toHaveBeenCalledTimes(1)
    const [handedBill, handoffOperation, handoff] = save.mock.calls[0]
    expect(handoffOperation).toBe('kitchen.handoff')
    expect(handoff).toMatchObject({ batchId: BATCH_ID, stationId: GRILL_ID, routingVersion: 1, revision: 2, disposition: 'handed', reportedAt: expect.any(String) })
    const { reportedAt } = handoff as { reportedAt: string }
    const handed = handedBill.batches?.[0]
    expect(handed?.portions?.[0].history).toEqual([OPEN, { revision: 2, disposition: 'handed', reportedAt }])
    expect(handed?.portions?.[1]).toEqual(untouched)
    expect(syncStatus(GRILL_ID)).toHaveTextContent(` · ${kitchen.handed} · `)
    expect(controls(GRILL_ID).map(button => button.disabled)).toEqual([false, true, true, true])
    expect(control(DRINKS_ID, kitchen.handed)).toBeEnabled()

    // A desktop register prints from a reservation that is saved first. jsdom is a desktop.
    expect(navigator.maxTouchPoints ?? 0).toBeLessThanOrEqual(1)
    const printed = printWindow()
    try {
      const drinksPrint = () => control(DRINKS_ID, `${kitchen.printStation} · ${kitchen.printOriginal}`)
      expect(drinksPrint()).toBeEnabled()
      await press(drinksPrint())
      expect(printed.print).toHaveBeenCalledTimes(1)
      expect(printed.write.mock.calls[0][0]).toContain(`<h1>${print.title} · ${stationLabel(DRINKS_ID)}</h1>`)
      expect(save).toHaveBeenCalledTimes(2)
      const [reservedBill, printOperation, reservation] = save.mock.calls[1]
      expect(printOperation).toBe('kitchen.handoff')
      expect(reservation).toMatchObject({ batchId: BATCH_ID, stationId: DRINKS_ID, routingVersion: 1, revision: 2, disposition: 'uncertain', reportedAt: expect.any(String) })
      const reservedAt = (reservation as { reportedAt: string }).reportedAt
      const reserved = reservedBill.batches?.[0]
      expect(reserved?.portions?.[1].print).toEqual({ status: 'reserved', updatedAt: reservedAt })
      expect(reserved?.portions?.[1].history).toEqual([OPEN, { revision: 2, disposition: 'uncertain', reportedAt: reservedAt }])
      expect(reserved?.portions?.[0]).toEqual(handed?.portions?.[0])
      expect(syncStatus(DRINKS_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.uncertain} · ${kitchen.printReserved}`)
      expect(syncStatus(GRILL_ID)).toHaveTextContent(` · ${kitchen.handed} · `)
    } finally {
      printed.restore()
    }
  })

  it('keeps a batch the server has not taken on "saved locally", with every control closed and no original to print', () => {
    const save = saver()
    const data: RegisterMenu = { ...menu, kitchenRouting: ROUTING, bills: [billWith({ batches: [routedBatch()] })] }
    const page = renderWithIntl(<OfflineBills data={data} locale={locale} save={save} states={{}} />, { locale })
    fireEvent.click(billButton())
    const section = screen.getByTestId('offline-station-receipts')
    for (const stationId of [GRILL_ID, DRINKS_ID]) {
      expect(syncStatus(stationId).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.unspecified} · ${kitchen.printCopy}`)
      expect(controls(stationId).map(button => button.disabled)).toEqual([true, true, true, true])
      expect(control(stationId, `${kitchen.printStation} · ${kitchen.printCopy}`)).toBeDisabled()
    }
    // The whole receipt says that it was saved on this device. It never says that an upload is running, and offers no original.
    expect(section).not.toHaveTextContent(kitchen.syncUploading)
    expect(section).not.toHaveTextContent(kitchen.printOriginal)
    expect(save).not.toHaveBeenCalled()

    // A batch the server is taking is the upload; one it still holds as the original is open again.
    page.rerender(<OfflineBills data={data} locale={locale} save={save} states={{ [BATCH_ID]: 'uploading' }} />)
    expect(syncStatus(GRILL_ID).textContent).toBe(`${kitchen.syncUploading} · ${kitchen.unspecified} · ${kitchen.printCopy}`)
    page.rerender(<OfflineBills data={data} locale={locale} save={save} states={{ [BATCH_ID]: 'original' }} />)
    expect(syncStatus(GRILL_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.unspecified} · ${kitchen.printOriginal}`)
    expect(controls(GRILL_ID).map(button => button.disabled)).toEqual([false, false, false, false])
  })

  it('keeps a handoff that is still being saved on "saved locally", and never calls it an upload', async () => {
    const waiting: Array<(bill: LocalBill) => void> = []
    const save = jest.fn((bill: LocalBill, _operation: string, _body: object) => new Promise<LocalBill>(settle => { waiting.push(settle) }))
    const data: RegisterMenu = { ...menu, kitchenRouting: ROUTING, bills: [billWith({ batches: [routedBatch()] })] }
    renderWithIntl(<OfflineBills data={data} locale={locale} save={save} />, { locale })
    fireEvent.click(billButton())
    expect(syncStatus(GRILL_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.unspecified} · ${kitchen.printOriginal}`)
    expect(controls(GRILL_ID).map(button => button.disabled)).toEqual([false, false, false, false])

    // The save stays open. Both stations close, and what is being written to this device is not an upload.
    await act(async () => { fireEvent.click(control(GRILL_ID, kitchen.handed)) })
    expect(save).toHaveBeenCalledTimes(1)
    for (const stationId of [GRILL_ID, DRINKS_ID]) {
      expect(syncStatus(stationId).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.unspecified} · ${kitchen.printCopy}`)
      expect(controls(stationId).map(button => button.disabled)).toEqual([true, true, true, true])
    }
    expect(screen.getByTestId('offline-station-receipts')).not.toHaveTextContent(kitchen.syncUploading)

    // Saved: the handoff is on record for Grill alone, and both stations take input again.
    const [draft] = save.mock.calls[0]
    await act(async () => { waiting[0]({ ...draft, localRevision: draft.localRevision + 1 }) })
    expect(save).toHaveBeenCalledTimes(1)
    expect(syncStatus(GRILL_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.handed} · ${kitchen.printCopy}`)
    expect(controls(GRILL_ID).map(button => button.disabled)).toEqual([false, true, true, true])
    expect(syncStatus(DRINKS_ID).textContent).toBe(`${kitchen.syncLocalOnly} · ${kitchen.unspecified} · ${kitchen.printOriginal}`)
    expect(controls(DRINKS_ID).map(button => button.disabled)).toEqual([false, false, false, false])
  })
})

describe.each(LOCALES)('OfflineQueue summaries of routed receipts in %s', locale => {
  const { kitchen, pos, dir } = words(locale)
  const stationLabel = (stationId: string) => stationName(stationId, locale)
  const receipt = (stationId: string, state?: HandoffState) => ({ stationId, ...stationLabels(stationId), history: state ? reported(state) : [OPEN] })
  const routed = (...stations: Array<[string, HandoffState?]>) =>
    ({ batchId: BATCH_ID, routingVersion: 1, routingRevision: 7, portions: stations.map(([stationId, state]) => receipt(stationId, state)) })
  /** The handoff body the register persists: no station name travels with it. */
  const storedHandoff = (stationId: string, disposition: HandoffState) =>
    ({ batchId: BATCH_ID, stationId, routingVersion: 1, revision: 2, disposition, reportedAt: HANDED_AT })
  const row = (text: string) => screen.getByText(text).closest('tr') as HTMLTableRowElement

  it('summarizes the routed receipts of a send, a handoff and an automatic batch beside their own operations', () => {
    const actions = [
      { actionId: 'send', clientOrderId: ORDER_ID, state: 'queued', operation: 'kitchen.send', capturedAt: SUBMITTED_AT, body: routed([GRILL_ID], [DRINKS_ID, 'not_handed']) },
      {
        actionId: 'handoff',
        clientOrderId: ORDER_ID,
        state: 'conflict',
        operation: 'kitchen.handoff',
        capturedAt: SUBMITTED_AT,
        body: { ...storedHandoff(GRILL_ID, 'handed'), ...stationLabels(GRILL_ID) },
      },
      {
        actionId: 'sale',
        clientOrderId: ORDER_ID,
        state: 'conflict',
        operation: 'sale.create',
        capturedAt: SUBMITTED_AT,
        body: { amount: '6.250', currency: 'KWD', automatic: routed([GRILL_ID, 'uncertain'], [DRINKS_ID, 'not_handed']) },
      },
      { actionId: 'stored', clientOrderId: ORDER_ID, state: 'blocked', operation: 'kitchen.handoff', capturedAt: SUBMITTED_AT, body: storedHandoff(DRINKS_ID, 'uncertain') },
    ]
    const { container } = renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={jest.fn(async () => {})} />, { locale })
    const two = pos.offlineQueue.stationReceiptCount.replace('{count}', '2')
    const scope = pos.offlineQueue.stationScope
    const sent = `${two} · ${stationLabel(GRILL_ID)}: ${kitchen.unspecified} · ${stationLabel(DRINKS_ID)}: ${kitchen.not_handed}`
    expect(screen.getByText(sent)).toHaveAttribute('dir', dir)
    expect(within(row(sent)).getByText(pos.offlineLabels.send)).toBeVisible()
    const handoff = `${scope}: ${stationLabel(GRILL_ID)} · ${kitchen.handed}`
    expect(within(row(handoff)).getByText(pos.offlineLabels.handoff)).toBeVisible()
    const automatic = `${two} · ${stationLabel(GRILL_ID)}: ${kitchen.uncertain} · ${stationLabel(DRINKS_ID)}: ${kitchen.not_handed}`
    expect(within(row(automatic)).getByText(pos.offlineLabels.sale)).toBeVisible()
    // Without a name the summary names the station by its short reference.
    const stored = `${scope}: ${DRINKS_ID.slice(0, 8)} · ${kitchen.uncertain}`
    expect(within(row(stored)).getByText(pos.offlineLabels.handoff)).toBeVisible()

    // The table keeps its columns and scrolls inside its box (AC-118).
    const table = screen.getByRole('table')
    expect(table).toHaveClass('table-fixed')
    expect(table.parentElement).toHaveClass('overflow-x-auto')
    expect(within(table).getAllByRole('columnheader').map(header => header.textContent)).toEqual([pos.offlineQueue.bill, pos.offlineQueue.time, pos.offlineQueue.state, pos.offlineQueue.reason])
    expect(container.textContent).not.toMatch(/KITCHEN_|routingVersion|\{count\}|\[object Object\]/)
    expect(container.innerHTML).not.toMatch(/gray-\d/)
  })

  it('names every routing refusal in the language of the register and never shows its code', () => {
    const refusals: Array<[string, string]> = [
      ['KITCHEN_ROUTING_REVIEW_REQUIRED', pos.offlineLabels.kitchenRoutingReviewRequired],
      ['KITCHEN_ROUTING_UNPROVEN', pos.offlineLabels.kitchenRoutingUnproven],
      ['KITCHEN_STATION_MISMATCH', pos.offlineLabels.kitchenStationMismatch],
      ['KITCHEN_STATION_INACTIVE', pos.offlineLabels.kitchenStationInactive],
    ]
    const actions = [
      ...refusals.map(([reason], index) => ({
        actionId: `refused-${index}`,
        clientOrderId: ORDER_ID,
        state: 'conflict',
        operation: 'kitchen.send',
        capturedAt: SUBMITTED_AT,
        reason,
        body: routed([GRILL_ID, 'uncertain'], [DRINKS_ID, 'not_handed']),
      })),
      {
        actionId: 'superseded',
        clientOrderId: ORDER_ID,
        state: 'resolved',
        operation: 'kitchen.handoff',
        capturedAt: SUBMITTED_AT,
        reason: 'PARENT_REJECTED',
        body: storedHandoff(GRILL_ID, 'uncertain'),
      },
    ]
    const { container } = renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={jest.fn(async () => {})} />, { locale })
    expect(new Set(refusals.map(([, sentence]) => sentence)).size).toBe(refusals.length)
    for (const [code, sentence] of refusals) {
      expect(container.textContent).not.toContain(code)
      expect(within(row(sentence)).getByText(pos.offlineLabels.send)).toBeVisible()
    }
    // A handoff cancelled by an earlier refusal stays readable until it is dismissed.
    expect(within(row(pos.offlineLabels.parent)).getByText(pos.offlineLabels.handoff)).toBeVisible()
    const dismiss = screen.getAllByRole('button', { name: pos.offlineQueue.dismiss })
    expect(dismiss).toHaveLength(1)
    expectControlTargets(container)
    fireEvent.click(dismiss[0])
    expect(screen.queryByText(pos.offlineLabels.parent)).toBeNull()
    expect(container.textContent).not.toContain('PARENT_REJECTED')
  })
})

describe.each(LOCALES)('OfflineReview station evidence in %s', locale => {
  const { kitchen, pos, review, dir } = words(locale)
  const stationLabel = (stationId: string) => stationName(stationId, locale)

  it('shows the station receipts and the handoff outcomes of a held action, and none of its proofs', async () => {
    const proofs = { historyDigest: 'history-digest-proof', evidenceDigest: 'evidence-digest-proof', deviceSignature: 'device-signature-proof' }
    const receipts: StationReceiptReviewPayload = {
      batchId: BATCH_ID,
      routingVersion: 1,
      routingRevision: 7,
      portions: [
        { stationId: GRILL_ID, ...stationLabels(GRILL_ID), isGeneral: false, frozenRevision: 1, disposition: 'unspecified', itemIds: [STEAK_LINE_ID], print: { status: 'unclaimed' } },
        { stationId: DRINKS_ID, ...stationLabels(DRINKS_ID), isGeneral: false, frozenRevision: 2, disposition: 'uncertain', print: { status: 'reserved', updatedAt: HANDED_AT } },
        { stationId: GENERAL_ID, ...stationLabels(GENERAL_ID), isGeneral: true, frozenRevision: 3, disposition: 'handed', print: { status: 'claimed' } },
      ],
    }
    const held: StationReceiptReviewPayload = { batchId: BATCH_ID, routingVersion: 1, stationId: GRILL_ID, ...stationLabels(GRILL_ID), revision: 3, disposition: 'not_handed' }
    // A kitchen.handoff body names its station by its id only: this is all the server has for such a row.
    const unnamed: StationReceiptReviewPayload = { batchId: BATCH_ID, routingVersion: 1, stationId: DRINKS_ID, revision: 2, disposition: 'uncertain' }
    const events = [
      {
        eventType: 'handoff',
        recordedAt: HANDED_AT,
        details: {
          batchId: BATCH_ID, stationId: GRILL_ID, ...stationLabels(GRILL_ID), routingVersion: 1, revision: 2,
          disposition: 'uncertain', outcome: 'received', reasonCode: 'KITCHEN_ROUTING_REVIEW_REQUIRED',
          reportedAt: '2026-12-21T09:00:00.000Z', ...proofs,
        },
      },
      {
        eventType: 'handoff',
        details: {
          batchId: BATCH_ID, stationId: DRINKS_ID, ...stationLabels(DRINKS_ID), routingVersion: 1, revision: 2,
          disposition: 'uncertain', outcome: 'not_received', reasonCode: 'KITCHEN_STATION_INACTIVE',
          reportedAt: '2026-12-21T09:05:00.000Z', ...proofs,
        },
      },
      // A handoff the server resolved. It is told by the time the server recorded: the report carries none.
      {
        eventType: 'handoff',
        recordedAt: '2026-12-21T09:10:00.000Z',
        details: { batchId: BATCH_ID, stationId: GRILL_ID, ...stationLabels(GRILL_ID), routingVersion: 1, revision: 3, disposition: 'resolved', outcome: 'received' },
      },
    ]
    const results = [
      {
        id: 'quarantined', actionId: 'action-quarantined', operation: 'kitchen.send', outcome: 'conflict', revision: 1,
        reasonCode: 'KITCHEN_ROUTING_REVIEW_REQUIRED', decisions: [], chainDigest: 'chain-proof', clientOrderId: ORDER_ID,
        original: { frozen: { ...proofs, routingVersion: 1 } }, stationReceipts: receipts, events,
      },
      {
        id: 'held', actionId: 'action-held', operation: 'kitchen.handoff', outcome: 'conflict', revision: 1,
        reasonCode: 'KITCHEN_STATION_MISMATCH', decisions: [], chainDigest: 'chain-proof',
        original: { disposition: 'uncertain', ...proofs }, stationReceipts: held,
      },
      {
        id: 'unnamed', actionId: 'action-unnamed', operation: 'kitchen.handoff', outcome: 'conflict', revision: 1,
        reasonCode: 'KITCHEN_STATION_INACTIVE', decisions: [], chainDigest: 'chain-proof', original: { disposition: 'uncertain' },
        stationReceipts: unnamed,
      },
    ]
    const server = serve(() => reply({ results }))
    try {
      const { container } = renderWithIntl(<OfflineReview branchId={BRANCH_ID} locale={locale} timeZone="UTC" />, { locale })
      await press(screen.getByRole('button', { name: review.audit }))
      expect(server.fetcher.mock.calls[0][0]).toBe(`/api/pos/offline/audit?branchId=${BRANCH_ID}`)
      const [whole, single, bare] = await screen.findAllByTestId('offline-station-review-summary')
      expect(screen.getAllByTestId('offline-station-review-summary')).toHaveLength(3)
      const items = (summary: HTMLElement) => within(summary).getAllByRole('listitem').map(item => item.textContent)

      // A batch with several stations: each receipt with its disposition, print and revision.
      expect(whole).toHaveAttribute('dir', dir)
      expect(within(whole).getByRole('heading', { level: 4 })).toHaveTextContent(kitchen.stationReceipts)
      expect(within(whole).getByText(kitchen.routingRevision.replace('{revision}', '7'))).toBeVisible()
      expect(items(whole)).toEqual([
        `${stationLabel(GRILL_ID)} · ${kitchen.unspecified} · ${kitchen.printUnclaimed} · ${pos.offlineLabels.revision} 1`,
        `${stationLabel(DRINKS_ID)} · ${kitchen.uncertain} · ${kitchen.printReserved} · ${pos.offlineLabels.revision} 2`,
        `${stationLabel(GENERAL_ID)} · ${kitchen.handed} · ${kitchen.printClaimed} · ${pos.offlineLabels.revision} 3`,
      ])

      // A single station: its disposition and revision, and no routing paragraph.
      expect(items(single)).toEqual([`${stationLabel(GRILL_ID)} · ${kitchen.not_handed} · ${pos.offlineLabels.revision} 3`])
      expect(single.querySelectorAll('p')).toHaveLength(0)

      // A kitchen.handoff row reaches the reviewer without a station name: its receipt is then told
      // apart by the first eight characters of the station id.
      expect(items(bare)).toEqual([`${DRINKS_ID.slice(0, 8)} · ${kitchen.uncertain} · ${pos.offlineLabels.revision} 2`])

      // Why each action is held, in words.
      expect(screen.getByRole('heading', { level: 3, name: pos.offlineLabels.kitchenRoutingReviewRequired })).toBeVisible()
      expect(screen.getByRole('heading', { level: 3, name: pos.offlineLabels.kitchenStationMismatch })).toBeVisible()
      expect(screen.getByRole('heading', { level: 3, name: pos.offlineLabels.kitchenStationInactive })).toBeVisible()

      // Each handoff event: station, batch, revision, time, disposition, outcome and reason.
      const time = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(iso)).replace(/\s+/g, ' ')
      const records = screen.getAllByTitle(BATCH_ID).map(node => node.closest('p') as HTMLParagraphElement)
      expect(records.map(record => record.textContent?.replace(/\s+/g, ' '))).toEqual([
        `${stationLabel(GRILL_ID)} · ${BATCH_ID.slice(0, 8)} · 2 · ${time('2026-12-21T09:00:00.000Z')} ${kitchen.uncertain} · ${kitchen.resolvedReceived} · ${pos.offlineLabels.kitchenRoutingReviewRequired}`,
        `${stationLabel(DRINKS_ID)} · ${BATCH_ID.slice(0, 8)} · 2 · ${time('2026-12-21T09:05:00.000Z')} ${kitchen.uncertain} · ${kitchen.resolvedNotReceived} · ${pos.offlineLabels.kitchenStationInactive}`,
        // The resolved handoff: its label in the language of the reviewer, and the time the server recorded, formatted.
        `${stationLabel(GRILL_ID)} · ${BATCH_ID.slice(0, 8)} · 3 · ${time('2026-12-21T09:10:00.000Z')} ${kitchen.resolved} · ${kitchen.resolvedReceived}`,
      ])

      // The proofs stay behind the server.
      for (const secret of [...Object.values(proofs), 'chain-proof', 'KITCHEN_ROUTING_REVIEW_REQUIRED', 'KITCHEN_STATION_INACTIVE', 'KITCHEN_STATION_MISMATCH']) {
        expect(container.textContent).not.toContain(secret)
      }
      expectControlTargets(container)
    } finally {
      server.restore()
    }
  })
})

describe.each(LOCALES)('OfflineDelivery station entries in %s', locale => {
  const { kitchen, dir } = words(locale)
  const stationLabel = (stationId: string) => stationName(stationId, locale)
  const delivery = (props: Partial<Parameters<typeof OfflineDelivery>[0]> = {}) => (
    <OfflineDelivery visible={() => true} printable={() => false} locale={locale} {...props} />
  )
  const entry = (stationId: string) => screen.getByTestId(`delivery-station-${stationId}`)
  const reason = (stationId: string) => within(entry(stationId)).getByRole('textbox', { name: kitchen.reason })
  const choice = (stationId: string, label: string) => within(entry(stationId)).getByRole('button', { name: label })

  it('scopes its request, splits a routed ticket by station and keeps a legacy ticket whole', async () => {
    const hidden = { ...kitchenTicket(), id: OTHER_ORDER_ID, branchId: OTHER_BRANCH_ID, orderNo: 'RO-000103' }
    const legacy = {
      id: OTHER_ORDER_ID,
      branchId: BRANCH_ID,
      orderNo: 'RO-000102',
      batchNo: 1,
      active: true,
      offlineHandoff: 'uncertain',
      offlineDeliveryRequired: true,
      offlineHandoffRevision: 1,
      items: [{ id: 'item-tea', itemName: 'Tea', quantity: 1, stationPortionId: null }],
    }
    const server = serve(init => reply(init?.method === 'PUT' ? {} : [kitchenTicket(), hidden, legacy]))
    const user = userEvent.setup()
    try {
      const { container } = renderWithIntl(delivery({ printable: () => true, branchId: BRANCH_ID, stationId: GRILL_ID, visible: id => id === BRANCH_ID }), { locale })
      const [request, init] = server.fetcher.mock.calls[0]
      expect(request).toBe(`/api/kitchen-orders?offlineDeliveryRequired=true&branchId=${BRANCH_ID}&stationId=${GRILL_ID}`)
      expect(init).toMatchObject({ cache: 'no-store' })
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      await screen.findByTestId(`delivery-station-${GRILL_ID}`)

      // Each station gets its own card, its own items and its own controls.
      for (const [stationId, state, shown] of [
        [GRILL_ID, kitchen.uncertain, '2 × Steak'],
        [DRINKS_ID, kitchen.not_handed, '1 × Cola'],
      ] as const) {
        const own = entry(stationId)
        expect(own).toHaveAttribute('dir', dir)
        expect(within(own).getByRole('heading', { level: 3 })).toHaveTextContent(stationLabel(stationId))
        expect(own).toHaveTextContent('RO-000101 #1')
        expect(within(own).getByRole('status')).toHaveTextContent(state)
        expect(own).toHaveTextContent(shown)
        expect(own).not.toHaveTextContent('Fries')
        for (const button of own.querySelectorAll('button')) expectStationControl(button)
        expect(reason(stationId)).toHaveClass('min-h-[44px]', 'min-w-[44px]', 'focus-visible:outline-2', 'focus-visible:outline-offset-2')
        expect(reason(stationId)).toHaveAccessibleName(kitchen.reason)
        // The server takes at most 500 characters of a reason: the field stops there.
        expect(reason(stationId)).toHaveAttribute('maxlength', '500')
      }
      expect(entry(GRILL_ID)).not.toHaveTextContent('Cola')
      expect(entry(DRINKS_ID)).not.toHaveTextContent('Steak')
      expect(screen.queryByTestId(`delivery-station-${GENERAL_ID}`)).toBeNull()
      expect(screen.queryByText('RO-000103 #1')).toBeNull()

      // A ticket without station portions stays one card, with the online print action.
      const whole = screen.getByText('RO-000102 #1', { exact: false }).closest('article') as HTMLElement
      expect(whole).not.toHaveAttribute('data-testid')
      expect(whole).toHaveTextContent('1 × Tea')
      expect(screen.getAllByText('Print confirmed')).toHaveLength(1)
      expect(within(entry(GRILL_ID)).queryByText('Print confirmed')).toBeNull()
      expectControlTargets(container)

      // History widens the read and keeps the scope.
      await user.click(screen.getByRole('button', { name: kitchen.history }))
      expect(server.fetcher.mock.calls.at(-1)?.[0]).toBe(`/api/kitchen-orders?activeOnly=false&branchId=${BRANCH_ID}&stationId=${GRILL_ID}`)
    } finally {
      server.restore()
    }
  })

  it('names a station in its request only together with its branch', async () => {
    const server = serve(() => reply([kitchenTicket()]))
    try {
      // The server refuses a station that comes without its branch, so a station on its own is left out of the request.
      const page = renderWithIntl(delivery({ stationId: GRILL_ID }), { locale })
      expect(server.fetcher.mock.calls[0][0]).toBe('/api/kitchen-orders?offlineDeliveryRequired=true')
      await screen.findByTestId(`delivery-station-${GRILL_ID}`)
      // A branch on its own is still named: only the station waits for it.
      page.rerender(delivery({ branchId: BRANCH_ID }))
      await waitFor(() => expect(server.fetcher.mock.calls.at(-1)?.[0]).toBe(`/api/kitchen-orders?offlineDeliveryRequired=true&branchId=${BRANCH_ID}`))
    } finally {
      server.restore()
    }
  })

  it.each(['received', 'not_received'] as const)('resolves an uncertain Grill as %s and leaves Drinks to its own verification', async outcome => {
    let resolution: Record<string, unknown> = {}
    const server = serve(init => reply(init?.method === 'PUT' ? {} : [kitchenTicket(resolution)]))
    const user = userEvent.setup()
    const received = kitchen.resolveReceived
    const again = kitchen.resolveNotReceived
    try {
      renderWithIntl(delivery(), { locale })
      await screen.findByTestId(`delivery-station-${GRILL_ID}`)
      expect(choice(GRILL_ID, received)).toBeDisabled()
      expect(choice(GRILL_ID, again)).toBeDisabled()
      await user.type(reason(GRILL_ID), 'Checked the pass with the grill chef')
      expect(choice(GRILL_ID, received)).toBeEnabled()
      expect(choice(GRILL_ID, again)).toBeEnabled()

      resolution = { handoffState: 'resolved', handoffRevision: 3, deliveryRequired: false, resolutionOutcome: outcome }
      await user.click(choice(GRILL_ID, outcome === 'received' ? received : again))
      await waitFor(() => expect(screen.queryByTestId(`delivery-station-${GRILL_ID}`)).toBeNull())
      expect(requests(server)).toEqual([{
        url: `/api/kitchen-orders/${KITCHEN_ORDER_ID}`,
        body: { action: 'resolve_delivery', stationId: GRILL_ID, outcome, revision: 2, reason: 'Checked the pass with the grill chef' },
        idempotencyKey: expect.stringMatching(UUID),
      }])

      // Drinks keeps its own outstanding verification and nothing of the request made for Grill.
      expect(within(entry(DRINKS_ID)).getByRole('status')).toHaveTextContent(kitchen.not_handed)
      expect(reason(DRINKS_ID)).toHaveValue('')
      expect(choice(DRINKS_ID, received)).toBeDisabled()
      expect(within(entry(DRINKS_ID)).queryByRole('alert')).toBeNull()

      // The resolved receipt is history now, with the outcome the server recorded.
      await user.click(screen.getByRole('button', { name: kitchen.history }))
      const settled = await screen.findByTestId(`delivery-station-${GRILL_ID}`)
      expect(within(settled).getByRole('status')).toHaveTextContent(`${kitchen.resolved} · ${outcome === 'received' ? kitchen.resolvedReceived : kitchen.resolvedNotReceived}`)
      expect(within(settled).queryByRole('textbox')).toBeNull()
      expect(requests(server)).toHaveLength(1)
    } finally {
      server.restore()
    }
  })

  it('keeps a station whose original destination is inactive on manual review and refuses to send to it again', async () => {
    const server = serve(init => reply(init?.method === 'PUT' ? {} : [kitchenTicket({ stationActive: false, reviewReason: 'KITCHEN_ROUTING_REVIEW_REQUIRED' })]))
    const user = userEvent.setup()
    const received = kitchen.resolveReceived
    const again = kitchen.resolveNotReceived
    try {
      const { container } = renderWithIntl(delivery(), { locale })
      await screen.findByTestId(`delivery-station-${GRILL_ID}`)
      expect(within(entry(GRILL_ID)).getByText(kitchen.stationUnavailableReview)).toBeVisible()
      expect(within(entry(GRILL_ID)).getAllByRole('status')).toHaveLength(2)
      expect(within(entry(DRINKS_ID)).queryByText(kitchen.stationUnavailableReview)).toBeNull()
      expect(container.textContent).not.toMatch(/KITCHEN_ROUTING_REVIEW_REQUIRED/)

      expect(choice(GRILL_ID, received)).toBeDisabled()
      await user.type(reason(GRILL_ID), 'Handed to the grill chef in person')
      expect(choice(GRILL_ID, received)).toBeEnabled()
      // A destination that is gone is not sent to again, however the reason reads.
      expect(choice(GRILL_ID, again)).toBeDisabled()
      await user.click(choice(GRILL_ID, again))
      expect(server.fetcher.mock.calls).toHaveLength(1)
      await user.click(choice(GRILL_ID, received))
      await waitFor(() => expect(requests(server)).toHaveLength(1))
      expect(requests(server)[0].body).toEqual({ action: 'resolve_delivery', stationId: GRILL_ID, outcome: 'received', revision: 2, reason: 'Handed to the grill chef in person' })
    } finally {
      server.restore()
    }
  })

  it('keeps a station held for routing review on manual verification even when its active flag is missing', async () => {
    const server = serve(init => reply(init?.method === 'PUT' ? {} : [kitchenTicket({ stationActive: undefined, reviewReason: 'KITCHEN_ROUTING_REVIEW_REQUIRED' })]))
    const user = userEvent.setup()
    const received = kitchen.resolveReceived
    const again = kitchen.resolveNotReceived
    try {
      const { container } = renderWithIntl(delivery(), { locale })
      await screen.findByTestId(`delivery-station-${GRILL_ID}`)
      // The flag is absent, so the review reason alone says that this destination is closed to a resend.
      expect(within(entry(GRILL_ID)).getByText(kitchen.stationUnavailableReview)).toBeVisible()
      expect(within(entry(DRINKS_ID)).queryByText(kitchen.stationUnavailableReview)).toBeNull()
      expect(container.textContent).not.toMatch(/KITCHEN_ROUTING_REVIEW_REQUIRED/)

      // A reason opens "already received" only: the station is not sent to again, however the reason reads.
      await user.type(reason(GRILL_ID), 'Found on the pass, checked with the grill chef')
      expect(choice(GRILL_ID, received)).toBeEnabled()
      expect(choice(GRILL_ID, again)).toBeDisabled()
      // Drinks is under no review: a reason opens both of its choices.
      await user.type(reason(DRINKS_ID), 'Not on the pass')
      expect(choice(DRINKS_ID, received)).toBeEnabled()
      expect(choice(DRINKS_ID, again)).toBeEnabled()

      // A click that reaches the closed choice sends nothing all the same; the open one settles Grill as received.
      fireEvent.click(choice(GRILL_ID, again))
      expect(server.fetcher.mock.calls).toHaveLength(1)
      await user.click(choice(GRILL_ID, received))
      await waitFor(() => expect(requests(server)).toHaveLength(1))
      expect(requests(server)[0].body).toEqual({ action: 'resolve_delivery', stationId: GRILL_ID, outcome: 'received', revision: 2, reason: 'Found on the pass, checked with the grill chef' })
    } finally {
      server.restore()
    }
  })

  it('answers a redispatch refused for review with the review sentence, and any other refusal with the failure sentence', async () => {
    const answers = [reply({ code: 'KITCHEN_ROUTING_REVIEW_REQUIRED' }, 409), reply({ code: 'KITCHEN_ROUTING_REVIEW_REQUIRED' }, 500)]
    const server = serve(init => (init?.method === 'PUT' ? answers.shift() ?? reply({}) : reply([kitchenTicket()])))
    const user = userEvent.setup()
    try {
      const { container } = renderWithIntl(delivery(), { locale })
      await screen.findByTestId(`delivery-station-${GRILL_ID}`)
      await user.type(reason(GRILL_ID), 'Not on the pass')
      await user.click(choice(GRILL_ID, kitchen.resolveNotReceived))
      expect(await within(entry(GRILL_ID)).findByRole('alert')).toHaveTextContent(kitchen.stationUnavailableReview)
      expect(within(entry(GRILL_ID)).queryByText(kitchen.failed)).toBeNull()
      expect(within(entry(DRINKS_ID)).queryByRole('alert')).toBeNull()
      expect(container.textContent).not.toMatch(/KITCHEN_ROUTING_REVIEW_REQUIRED/)
      expect(requests(server)).toHaveLength(1)

      // The reason stays, so the next attempt needs no retyping. Only the review refusal reads as one.
      await user.click(choice(GRILL_ID, kitchen.resolveNotReceived))
      await waitFor(() => expect(within(entry(GRILL_ID)).getByRole('alert')).toHaveTextContent(kitchen.failed))
      expect(within(entry(GRILL_ID)).queryByText(kitchen.stationUnavailableReview)).toBeNull()
      expect(requests(server)).toHaveLength(2)
    } finally {
      server.restore()
    }
  })
})

/** A message catalogue of the station receipts: a sentence per key, or a group of sentences. */
type Catalogue = Record<string, string | Record<string, string>>

const CATALOGUES: ReadonlyArray<readonly [group: string, english: Catalogue, arabic: Catalogue]> = [
  ['offlineKitchen', enRestaurant.offlineKitchen, arRestaurant.offlineKitchen],
  ['offlineBills', enPos.offlineBills, arPos.offlineBills],
  ['offlineLabels', enPos.offlineLabels, arPos.offlineLabels],
  ['offlineQueue', enPos.offlineQueue, arPos.offlineQueue],
]

it('publishes every sentence of the station receipts in Arabic as well as in English', () => {
  for (const [group, english, arabic] of CATALOGUES) {
    expect(Object.keys(arabic).sort()).toEqual(Object.keys(english).sort())
    const leftInEnglish = Object.keys(english).filter(key => {
      const sentence = arabic[key]
      return typeof sentence === 'string' && !/[\u0600-\u06FF]/.test(sentence)
    })
    expect(leftInEnglish.map(key => `${group}.${key}`)).toEqual([])
  }
})
