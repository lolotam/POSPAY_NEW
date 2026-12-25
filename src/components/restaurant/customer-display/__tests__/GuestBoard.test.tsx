/**
 * Station 021 (T041, initial US1 portion of T085) — standalone GuestBoard
 * behavioral tests (AC-007, AC-008, AC-027, AC-062, AC-063, AC-069, AC-070,
 * AC-106, AC-117; plan §§7.5, 8.2, 9.4, 9.8, 13.4).
 *
 * Test contract for forthcoming `src/components/restaurant/customer-display/GuestBoard.tsx`:
 * - Named export `GuestBoard` accepting no required props (`<GuestBoard />`).
 * - Client component fetching real-shaped `GET /api/customer-display/snapshot`
 *   on mount with `cache: 'no-store'`, empty query string, no `Authorization`
 *   header, and `credentials` not `'omit'` (never calls staff/session APIs).
 * - Response validation: parses every 200 JSON body strictly through
 *   `guestBoard` from `@/lib/restaurant/customer-display/contracts` before
 *   rendering; rejects non-JSON, missing fields, invalid cursors, duplicates,
 *   overlapping preparing/ready entries, announcements not in ready, unsafe
 *   numbers, and extra keys into a neutral unavailable state without rendering
 *   any field or sibling order number.
 * - Operational states: distinct non-empty representations for loading,
 *   confirmed empty, 401 pairing, and 503/network/malformed unavailable, with
 *   no raw refusal codes, internal details, sample `RO-` numbers, or staff
 *   links.
 * - Bilingual headings (AC-062): two separate heading elements containing
 *   `قيد التحضير` + `Preparing` and `جاهز للاستلام` + `Ready` in separate
 *   containers, each exact accepted `publicOrderNumber` (`/^RO-[0-9]{6,47}$/`)
 *   rendered verbatim once with tight `dir="ltr"` isolation (e.g. `<bdi dir="ltr">`).
 * - Pairing flow on 401: renders neutral empty pairing input labelled with
 *   existing `restaurant.customerDisplay.pairingCode` (`رمز الربط` /
 *   `Pairing code`) and explicit submit button using existing
 *   `restaurant.customerDisplay.pairDisplay` (`ربط شاشة` / `Pair display`) or
 *   bilingual Activate / تفعيل text (supporting both button click and Enter
 *   submit with strictly one POST). Never auto-activates from URL query/hash,
 *   `localStorage`, `sessionStorage`, or typing alone; never persists or writes
 *   pairing tokens or order numbers into URL, Web Storage, or `document.cookie`.
 *   Submits `POST /api/customer-display/activate` with `cache: 'no-store'`,
 *   JSON `Content-Type`, empty query string, and exact body `{ pairing }`.
 *   On 204 empty body, leaves pairing immediately and issues a fresh
 *   `GET /api/customer-display/snapshot` (if that fresh GET fails with 503,
 *   shows unavailable rather than staying in pairing and automatically retries
 *   after 2000ms without a second POST) and clears the pairing input. On
 *   401/503 activation refusal, stays unpaired without calling snapshot or
 *   leaking refusal details.
 * - Polling, StrictMode replay & immediate 401 clear: refreshes every 2000ms
 *   (plan §9.8) to replace displayed orders, survives React StrictMode effect
 *   abort/second setup without stalling in-flight polling, recovers after
 *   initial 503 on later poll, stops polling on unmount, and clears all
 *   displayed numbers immediately on a later 401 into an empty pairing input
 *   (stopping background snapshot polling while unpaired).
 *
 * The appended US7 `T085` block below covers continuous blinking, audio,
 * 60-order overflow rotation, and fullscreen. Still out of scope for this file
 * (later tasks): 30s offline deadline/resume/out-of-order races (T077) and
 * announcement cursors (T088).
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AppLocale } from '@/i18n/config'
import type { GuestBoardSnapshot } from '@/lib/restaurant/customer-display/contracts'
import { renderWithIntl } from '@/test-utils/intl'
import arRestaurant from '../../../../../messages/ar/restaurant.json'
import enRestaurant from '../../../../../messages/en/restaurant.json'
import { GuestBoard } from '../GuestBoard'

const SNAPSHOT_URL = '/api/customer-display/snapshot'
const ACTIVATE_URL = '/api/customer-display/activate'
const POLL_INTERVAL_MS = 2000
const PAIRING_WAIT_OPTIONS = { timeout: 250, interval: 50 } as const
const SUBMIT_WAIT_OPTIONS = { timeout: 500, interval: 50 } as const

const CURSOR_1 = `cursor_one_${'a'.repeat(40)}`
const CURSOR_2 = `cursor_two_${'b'.repeat(40)}`
const CURSOR_3 = `cursor_thr_${'c'.repeat(40)}`

const MAX_ZERO_LEADING_47 = `RO-${'0'.repeat(46)}1`
const MAX_NINES_47 = `RO-${'9'.repeat(47)}`

const LONG_PREPARING = [
  'RO-000042',
  'RO-9007199254740992',
  MAX_ZERO_LEADING_47,
] as const

const LONG_READY = [
  'RO-0000042',
  'RO-9007199254740993',
  MAX_NINES_47,
] as const

const FORBIDDEN_STAFF_PREFIXES = [
  '/c/',
  '/restaurant',
  '/dashboard',
  '/pos',
  '/login',
  '/signin',
  '/settings',
  '/api/',
] as const

const FORBIDDEN_API_PREFIXES = [
  '/api/auth',
  '/api/role-permissions',
  '/api/restaurant-orders',
  '/api/restaurant-customer-displays',
  '/api/kitchen-orders',
  '/api/sales',
  '/api/branches',
  '/api/pos',
] as const

const RAW_REFUSAL_CODES = [
  'CUSTOMER_DISPLAY_UNAUTHORIZED',
  'CUSTOMER_DISPLAY_UNAVAILABLE',
] as const

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const PREPARING_HEADING_RE = /(?=[\s\S]*قيد التحضير)(?=[\s\S]*Preparing)/i
const READY_HEADING_RE = /(?=[\s\S]*جاهز للاستلام)(?=[\s\S]*Ready)/i

const PAIRING_LABEL_RE = new RegExp(
  `${escapeRegExp(arRestaurant.customerDisplay.pairingCode)}|${escapeRegExp(enRestaurant.customerDisplay.pairingCode)}`,
  'i',
)

const PAIRING_SUBMIT_RE = new RegExp(
  `${escapeRegExp(arRestaurant.customerDisplay.pairDisplay)}|${escapeRegExp(enRestaurant.customerDisplay.pairDisplay)}|activate|تفعيل`,
  'i',
)

const fakePairing = (tag: string) => `${tag}_${'p'.repeat(96)}`

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(turns = 25): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve()
    }
  })
}

function makeNoStoreHeaders(contentType?: string): Headers {
  const headers = new Headers({ 'cache-control': 'private, no-store' })
  if (contentType) headers.set('content-type', contentType)
  return headers
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: makeNoStoreHeaders('application/json'),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function empty204Response(): Response {
  return {
    ok: true,
    status: 204,
    headers: makeNoStoreHeaders(),
    json: async () => {
      throw new SyntaxError('Unexpected end of JSON input')
    },
    text: async () => '',
  } as unknown as Response
}

function rawTextResponse(text: string, status = 200, contentType = 'text/html'): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: makeNoStoreHeaders(contentType),
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON')
    },
    text: async () => text,
  } as unknown as Response
}

function refusalResponse(
  status: 401 | 503,
  extra: Record<string, unknown> = {},
): Response {
  const code = status === 401 ? 'CUSTOMER_DISPLAY_UNAUTHORIZED' : 'CUSTOMER_DISPLAY_UNAVAILABLE'
  return jsonResponse({ status, code, error: code, ...extra }, status)
}

function snapshotPayload(overrides: Partial<GuestBoardSnapshot> = {}): GuestBoardSnapshot {
  return {
    preparing: [],
    ready: [],
    announcements: [],
    cursor: CURSOR_1,
    ...overrides,
  }
}

function requestUrl(input: RequestInfo | URL): URL {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url
  return new URL(raw, 'http://localhost')
}

function requestMethod(init?: RequestInit): string {
  return (init?.method ?? 'GET').toUpperCase()
}

function requestHeader(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name)
}

function findFetchCalls(fetchMock: jest.Mock, method: string, pathname: string) {
  return (fetchMock.mock.calls as [RequestInfo | URL, RequestInit?][]).filter(([input, init]) => {
    const url = requestUrl(input)
    return requestMethod(init) === method.toUpperCase() && url.pathname === pathname
  })
}

function normalizedText(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
}

// Fail with booleans only so pairing tokens are never echoed into Jest output.
function assertNonePresent(haystack: string, secrets: readonly string[]): void {
  expect(secrets.some(secret => secret.length > 0 && haystack.includes(secret))).toBe(false)
}

function assertNoRawRefusalText(container: HTMLElement): void {
  const text = normalizedText(container)
  for (const code of RAW_REFUSAL_CODES) {
    expect(text).not.toContain(code)
  }
}

function assertNoStaffLinks(container: HTMLElement): void {
  const links = within(container).queryAllByRole('link')
  for (const link of links) {
    const href = link.getAttribute('href') ?? ''
    if (!href) continue
    const resolved = new URL(href, 'http://localhost')
    expect(
      FORBIDDEN_STAFF_PREFIXES.some(prefix => resolved.pathname.startsWith(prefix)),
    ).toBe(false)
  }
}

function assertGuestFetchHygiene(fetchMock: jest.Mock): void {
  for (const [input, init] of fetchMock.mock.calls as [RequestInfo | URL, RequestInit?][]) {
    const url = requestUrl(input)
    const method = requestMethod(init)

    expect(
      FORBIDDEN_API_PREFIXES.some(prefix => url.pathname.startsWith(prefix)),
    ).toBe(false)

    const isSnapshot = url.pathname === SNAPSHOT_URL && method === 'GET'
    const isActivate = url.pathname === ACTIVATE_URL && method === 'POST'
    expect(isSnapshot || isActivate).toBe(true)
    expect(url.search).toBe('')
    expect(url.hash).toBe('')
    expect(init?.cache).toBe('no-store')
    expect(init?.credentials).not.toBe('omit')
    expect(requestHeader(init, 'authorization')).toBeNull()
  }
}

function assertStorageClean(
  setItemSpy: jest.SpyInstance,
  secrets: readonly string[],
  orderNumbers: readonly string[] = [],
): void {
  expect(setItemSpy).not.toHaveBeenCalled()
  const storageValues: string[] = []
  for (const storage of [window.localStorage, window.sessionStorage]) {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key !== null) {
        storageValues.push(key, storage.getItem(key) ?? '')
      }
    }
  }
  const combined = storageValues.join('\n')
  assertNonePresent(combined, secrets)
  assertNonePresent(document.cookie, secrets)
  assertNonePresent(combined, orderNumbers)
  assertNonePresent(document.cookie, orderNumbers)
}

function findSeparateSection(heading: HTMLElement, otherHeading: HTMLElement): HTMLElement {
  const landmark = heading.closest('section, [role="region"], article')
  if (landmark instanceof HTMLElement && !landmark.contains(otherHeading)) {
    return landmark
  }
  let node: HTMLElement | null = heading
  let section: HTMLElement = heading
  while (node && node !== document.body && !node.contains(otherHeading)) {
    section = node
    node = node.parentElement
  }
  expect(section.contains(otherHeading)).toBe(false)
  return section
}

function getBilingualSections() {
  const preparingHeading = screen.getByRole('heading', { name: PREPARING_HEADING_RE })
  const readyHeading = screen.getByRole('heading', { name: READY_HEADING_RE })
  expect(preparingHeading).not.toBe(readyHeading)
  const preparingSection = findSeparateSection(preparingHeading, readyHeading)
  const readySection = findSeparateSection(readyHeading, preparingHeading)
  expect(preparingSection).not.toBe(readySection)
  return { preparingHeading, readyHeading, preparingSection, readySection }
}

function assertExactLtrIdentifier(
  section: HTMLElement,
  orderNo: string,
  preparingHeading: HTMLElement,
  readyHeading: HTMLElement,
): void {
  expect(screen.getAllByText(orderNo)).toHaveLength(1)
  const node = within(section).getByText(orderNo)
  expect(node.textContent).toBe(orderNo)

  const ltrContainer = node.closest('[dir="ltr"]')
  expect(ltrContainer).not.toBeNull()
  expect(node.closest('[dir]')).toBe(ltrContainer)
  expect(ltrContainer).not.toBe(document.documentElement)
  expect(ltrContainer?.contains(preparingHeading)).toBe(false)
  expect(ltrContainer?.contains(readyHeading)).toBe(false)
}

function renderBoard(locale: AppLocale = 'ar') {
  document.documentElement.lang = locale
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
  return renderWithIntl(<GuestBoard />, { locale })
}

describe('GuestBoard standalone display (021 T041 / initial T085 US1)', () => {
  const originalFetch = global.fetch
  let originalDir = ''
  let originalLang = ''
  let originalPath = ''
  let fetchMock: jest.Mock
  let setItemSpy: jest.SpyInstance

  beforeEach(() => {
    originalDir = document.documentElement.dir
    originalLang = document.documentElement.lang
    originalPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/customer-display')
    setItemSpy = jest.spyOn(Storage.prototype, 'setItem')
    fetchMock = jest.fn(async (input: RequestInfo | URL) =>
      jsonResponse({ error: `unexpected URL: ${requestUrl(input).pathname}` }, 404),
    )
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    jest.restoreAllMocks()
    global.fetch = originalFetch
    document.documentElement.dir = originalDir
    document.documentElement.lang = originalLang
    window.history.replaceState({}, '', originalPath)
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it('fetches private no-store GET snapshot on mount with no staff calls and transitions cleanly from loading to empty', async () => {
    const pendingSnapshot = deferred<Response>()
    fetchMock.mockImplementationOnce(() => pendingSnapshot.promise)

    const { container } = renderBoard('ar')

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    assertGuestFetchHygiene(fetchMock)

    const loadingText = normalizedText(container)
    expect(loadingText.length).toBeGreaterThan(0)
    expect(loadingText).not.toMatch(/RO-\d+/i)
    expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
    assertNoRawRefusalText(container)
    assertNoStaffLinks(container)

    await act(async () => {
      pendingSnapshot.resolve(jsonResponse(snapshotPayload()))
    })

    await waitFor(() => expect(normalizedText(container)).not.toBe(loadingText))
    const emptyText = normalizedText(container)
    expect(emptyText.length).toBeGreaterThan(0)
    expect(emptyText).not.toMatch(/RO-\d+/i)
    expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
    assertNoRawRefusalText(container)
    assertNoStaffLinks(container)
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [])
  })

  it('renders distinct translated states for loading, empty, initial 401 pairing, and initial 503 unavailable without raw errors or staff links', async () => {
    const pending = deferred<Response>()
    fetchMock.mockImplementationOnce(() => pending.promise)
    const loadingView = renderBoard('ar')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const loadingText = normalizedText(loadingView.container)
    expect(loadingText.length).toBeGreaterThan(0)
    assertNoRawRefusalText(loadingView.container)
    assertNoStaffLinks(loadingView.container)
    loadingView.unmount()

    fetchMock.mockResolvedValueOnce(jsonResponse(snapshotPayload()))
    const emptyView = renderBoard('ar')
    await waitFor(() => {
      expect(normalizedText(emptyView.container).length).toBeGreaterThan(0)
      expect(normalizedText(emptyView.container)).not.toBe(loadingText)
    })
    const emptyText = normalizedText(emptyView.container)
    expect(emptyText).not.toMatch(/RO-\d+/i)
    expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
    assertNoRawRefusalText(emptyView.container)
    assertNoStaffLinks(emptyView.container)
    emptyView.unmount()

    fetchMock.mockResolvedValueOnce(refusalResponse(401, { detail: 'internal_auth_reason' }))
    const pairingView = renderBoard('ar')
    const pairingInput = await screen.findByLabelText(PAIRING_LABEL_RE)
    expect(pairingInput).toHaveValue('')
    const pairingText = normalizedText(pairingView.container)
    expect(pairingText).not.toContain('internal_auth_reason')
    expect(pairingText).not.toMatch(/RO-\d+/i)
    assertNoRawRefusalText(pairingView.container)
    assertNoStaffLinks(pairingView.container)
    pairingView.unmount()

    fetchMock.mockResolvedValueOnce(
      refusalResponse(503, { detail: 'DATABASE_APP_ROLE missing: postgres://secret' }),
    )
    const unavailableView = renderBoard('ar')
    await waitFor(() => {
      const text = normalizedText(unavailableView.container)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toBe(loadingText)
      expect(text).not.toBe(emptyText)
    })
    const unavailableText = normalizedText(unavailableView.container)
    expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
    expect(unavailableText).not.toContain('DATABASE_APP_ROLE')
    expect(unavailableText).not.toContain('postgres://secret')
    expect(unavailableText).not.toMatch(/RO-\d+/i)
    assertNoRawRefusalText(unavailableView.container)
    assertNoStaffLinks(unavailableView.container)

    expect(new Set([loadingText, emptyText, pairingText, unavailableText]).size).toBe(4)
    assertGuestFetchHygiene(fetchMock)
  })

  it('treats an initial network rejection as neutral unavailable without pairing prompt or raw error leak', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED 10.0.0.5:5432'))

    const { container } = renderBoard('ar')

    await waitFor(() => {
      const text = normalizedText(container)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toContain('ECONNREFUSED')
      expect(text).not.toContain('10.0.0.5')
    })
    expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
    expect(normalizedText(container)).not.toMatch(/RO-\d+/i)
    assertNoRawRefusalText(container)
    assertNoStaffLinks(container)
    assertGuestFetchHygiene(fetchMock)
  })

  it.each(['ar', 'en'] as const)(
    'displays bilingual headings and exact long Latin identifiers with leading zeros isolated in LTR (%s)',
    async (locale) => {
      expect(Number('9007199254740992')).toBe(Number('9007199254740993'))

      fetchMock.mockResolvedValueOnce(
        jsonResponse(snapshotPayload({
          preparing: [...LONG_PREPARING],
          ready: [...LONG_READY],
          announcements: [],
          cursor: CURSOR_1,
        })),
      )

      const { container } = renderBoard(locale)

      await screen.findByText('RO-000042')
      const { preparingHeading, readyHeading, preparingSection, readySection } = getBilingualSections()

      for (const orderNo of LONG_PREPARING) {
        assertExactLtrIdentifier(preparingSection, orderNo, preparingHeading, readyHeading)
        expect(within(readySection).queryByText(orderNo)).toBeNull()
      }
      for (const orderNo of LONG_READY) {
        assertExactLtrIdentifier(readySection, orderNo, preparingHeading, readyHeading)
        expect(within(preparingSection).queryByText(orderNo)).toBeNull()
      }

      expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)
      assertGuestFetchHygiene(fetchMock)
      assertStorageClean(setItemSpy, [], [...LONG_PREPARING, ...LONG_READY])
    },
  )

  it('activates strictly on explicit operator submit after 401, handles 204 then fresh GET, and never persists or exposes the token', async () => {
    // Use fake timers so the mount-started 2000ms poll interval cannot fire a
    // third GET during real-time typing or findByText's 50ms polling window.
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    const token = fakePairing('pair_ok')

    fetchMock
      .mockResolvedValueOnce(refusalResponse(401))
      .mockResolvedValueOnce(empty204Response())
      .mockResolvedValueOnce(
        jsonResponse(snapshotPayload({
          preparing: ['RO-000042'],
          ready: ['RO-000043'],
          cursor: CURSOR_2,
        })),
      )

    const { container } = renderBoard('ar')
    const input = await screen.findByLabelText(PAIRING_LABEL_RE, {}, PAIRING_WAIT_OPTIONS)
    const submit = screen.getByRole('button', { name: PAIRING_SUBMIT_RE })
    expect(input).toHaveValue('')

    // Blank/whitespace submissions must not invoke activation.
    await user.click(submit)
    await user.type(input, '   ')
    await user.click(submit)
    expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(0)

    await user.clear(input)
    await user.type(input, token)
    // Typing alone must not auto-activate.
    expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(0)

    await user.click(submit)
    await waitFor(() => {
      const activateCalls = findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)
      expect(activateCalls).toHaveLength(1)
      expect(requestHeader(activateCalls[0][1], 'content-type')).toMatch(/application\/json/i)
      expect(JSON.parse(String(activateCalls[0][1]?.body ?? 'null'))).toStrictEqual({ pairing: token })
      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(2)
      expect(screen.getByText('RO-000042')).toBeInTheDocument()
      expect(screen.getByText('RO-000043')).toBeInTheDocument()
      expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
    }, SUBMIT_WAIT_OPTIONS)

    assertNonePresent(container.innerHTML, [token])
    assertNonePresent(window.location.href, [token])
    assertStorageClean(setItemSpy, [token], ['RO-000042', 'RO-000043'])
    assertNoRawRefusalText(container)
    assertNoStaffLinks(container)
    assertGuestFetchHygiene(fetchMock)
  })

  it.each([
    [401, { detail: 'expired_pairing_secret_detail' }],
    [503, { detail: 'key_missing_secret_detail' }],
  ] as const)(
    'stays unpaired on POST /activate %s without fetching snapshot or leaking details',
    async (status, extra) => {
      const user = userEvent.setup()
      const token = fakePairing(`pair_fail_${status}`)

      fetchMock
        .mockResolvedValueOnce(refusalResponse(401))
        .mockResolvedValueOnce(refusalResponse(status, extra))

      const { container } = renderBoard('en')

      const input = await screen.findByLabelText(PAIRING_LABEL_RE)
      const submit = screen.getByRole('button', { name: PAIRING_SUBMIT_RE })
      await user.type(input, token)
      await user.click(submit)

      await waitFor(() => expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(1))
      await flushMicrotasks()

      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(1)
      expect(screen.getByLabelText(PAIRING_LABEL_RE)).toBeInTheDocument()
      expect(normalizedText(container)).not.toContain(extra.detail)
      expect(normalizedText(container)).not.toMatch(/RO-\d+/i)
      assertNonePresent(container.innerHTML, [token])
      assertNonePresent(window.location.href, [token])
      assertStorageClean(setItemSpy, [token])
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)
      assertGuestFetchHygiene(fetchMock)
    },
  )

  it('ignores pairing tokens in URL query/hash and ignores cached tokens or orders in Web Storage', async () => {
    const queryToken = fakePairing('url_query')
    const hashToken = fakePairing('url_hash')
    const localToken = fakePairing('local_store')
    const sessionToken = fakePairing('session_store')

    window.history.replaceState(
      {},
      '',
      `/customer-display?pairing=${queryToken}#pairing=${hashToken}`,
    )
    window.localStorage.setItem('pairing', localToken)
    window.localStorage.setItem('customerDisplayOrders', JSON.stringify(['RO-000999']))
    window.sessionStorage.setItem('pairing', sessionToken)
    window.sessionStorage.setItem('customerDisplayOrders', JSON.stringify(['RO-000998']))
    setItemSpy.mockClear()

    fetchMock.mockResolvedValueOnce(refusalResponse(401))

    const { container } = renderBoard('ar')

    const input = await screen.findByLabelText(PAIRING_LABEL_RE)
    await flushMicrotasks()

    expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(0)
    expect(input).toHaveValue('')
    expect(normalizedText(container)).not.toContain('RO-000999')
    expect(normalizedText(container)).not.toContain('RO-000998')
    assertNonePresent(container.innerHTML, [queryToken, hashToken, localToken, sessionToken])
    assertNoRawRefusalText(container)
    assertNoStaffLinks(container)
    expect(setItemSpy).not.toHaveBeenCalled()
    assertGuestFetchHygiene(fetchMock)
  })

  describe('strict payload validation before rendering', () => {
    const VALID_CURSOR = CURSOR_1
    const UUID = 'c2b8e3a1-7d45-4f6c-9e12-34567890abcd'

    const invalidCases: ReadonlyArray<readonly [string, () => Response, readonly string[]]> = [
      ['non-JSON HTML body', () => rawTextResponse('<html>502 Bad Gateway</html>', 200), ['502 Bad Gateway']],
      ['null JSON', () => jsonResponse(null), []],
      ['array JSON', () => jsonResponse(['RO-000042']), ['RO-000042']],
      ['missing cursor', () => jsonResponse({ preparing: ['RO-000042'], ready: [], announcements: [] }), ['RO-000042']],
      ['missing announcements', () => jsonResponse({ preparing: ['RO-000042'], ready: [], cursor: VALID_CURSOR }), ['RO-000042']],
      ['missing ready', () => jsonResponse({ preparing: ['RO-000042'], announcements: [], cursor: VALID_CURSOR }), ['RO-000042']],
      ['missing preparing', () => jsonResponse({ ready: ['RO-000042'], announcements: [], cursor: VALID_CURSOR }), ['RO-000042']],
      ['short cursor', () => jsonResponse({ preparing: ['RO-000042'], ready: [], announcements: [], cursor: 'too_short' }), ['RO-000042']],
      ['illegal cursor character', () => jsonResponse({ preparing: ['RO-000042'], ready: [], announcements: [], cursor: `${'a'.repeat(40)}!` }), ['RO-000042']],
      ['oversized cursor (>4096)', () => jsonResponse({ preparing: ['RO-000042'], ready: [], announcements: [], cursor: 'a'.repeat(4097) }), ['RO-000042']],
      [
        'extra private fields alongside valid order',
        () => jsonResponse({
          preparing: ['RO-000042'],
          ready: [],
          announcements: [],
          cursor: VALID_CURSOR,
          customerName: 'Alice Secret',
          total: '3.750',
          tenantId: UUID,
          branchId: UUID,
          paymentStatus: 'unpaid',
          handedBy: 'Cashier Private',
        }),
        ['RO-000042', 'Alice Secret', '3.750', UUID, 'Cashier Private'],
      ],
      [
        'HTML/script unsafe identifier alongside valid order',
        () => jsonResponse({ preparing: ['RO-000042', '<img src=x onerror=alert(1)>'], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', '<img', 'onerror'],
      ],
      [
        '5-digit short suffix',
        () => jsonResponse({ preparing: ['RO-000042', 'RO-00042'], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', 'RO-00042'],
      ],
      [
        '48-digit oversized suffix',
        () => jsonResponse({ preparing: ['RO-000042', `RO-${'9'.repeat(48)}`], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', `RO-${'9'.repeat(48)}`],
      ],
      [
        'Arabic-Indic digits',
        () => jsonResponse({ preparing: ['RO-000042', 'RO-٠٠٠٠٤٢'], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', 'RO-٠٠٠٠٤٢'],
      ],
      [
        'bidi override prefix',
        () => jsonResponse({ preparing: ['RO-000042', '\u202eRO-000042'], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', '\u202e'],
      ],
      [
        'UUID order identifier',
        () => jsonResponse({ preparing: ['RO-000042', UUID], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', UUID],
      ],
      [
        'invoice or provisional identifier',
        () => jsonResponse({ preparing: ['RO-000042', 'INV-000008', 'HOLD-0042'], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042', 'INV-000008', 'HOLD-0042'],
      ],
      [
        'numeric entry instead of string',
        () => jsonResponse({ preparing: ['RO-000042', 42], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042'],
      ],
      [
        'duplicate in preparing',
        () => jsonResponse({ preparing: ['RO-000042', 'RO-000042'], ready: [], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042'],
      ],
      [
        'duplicate in ready',
        () => jsonResponse({ preparing: [], ready: ['RO-000042', 'RO-000042'], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042'],
      ],
      [
        'overlap across preparing and ready',
        () => jsonResponse({ preparing: ['RO-000042'], ready: ['RO-000042'], announcements: [], cursor: VALID_CURSOR }),
        ['RO-000042'],
      ],
      [
        'announcement absent from ready',
        () => jsonResponse({ preparing: ['RO-000042'], ready: [], announcements: ['RO-000042'], cursor: VALID_CURSOR }),
        ['RO-000042'],
      ],
      [
        'duplicate in announcements',
        () => jsonResponse({ preparing: [], ready: ['RO-000042'], announcements: ['RO-000042', 'RO-000042'], cursor: VALID_CURSOR }),
        ['RO-000042'],
      ],
    ]

    it.each(invalidCases)(
      'rejects initial %s before rendering any order or leaked value',
      async (_label, makeResponse, forbiddenStrings) => {
        fetchMock.mockResolvedValueOnce(jsonResponse(snapshotPayload()))
        const emptyView = renderBoard('en')
        await waitFor(() => expect(normalizedText(emptyView.container).length).toBeGreaterThan(0))
        const emptyText = normalizedText(emptyView.container)
        emptyView.unmount()

        fetchMock.mockResolvedValueOnce(makeResponse())
        const { container } = renderBoard('en')

        await waitFor(() => {
          const text = normalizedText(container)
          expect(text.length).toBeGreaterThan(0)
          expect(text).not.toBe(emptyText)
        })
        expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
        assertNonePresent(`${container.innerHTML}\n${container.textContent ?? ''}`, forbiddenStrings)
        assertNoRawRefusalText(container)
        assertNoStaffLinks(container)
        assertGuestFetchHygiene(fetchMock)
      },
    )

    it('never renders orders or extra fields from a malformed later snapshot', async () => {
      jest.useFakeTimers()
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({ preparing: ['RO-000042'], cursor: CURSOR_1 })),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            preparing: ['RO-000099'],
            ready: [],
            announcements: [],
            cursor: CURSOR_2,
            customerName: 'Bob Secret',
            total: '9.250',
          }),
        )

      const { container } = renderBoard('en')
      await flushMicrotasks()
      expect(screen.getByText('RO-000042')).toBeInTheDocument()

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      await flushMicrotasks()

      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(2)
      assertNonePresent(`${container.innerHTML}\n${container.textContent ?? ''}`, ['RO-000099', 'Bob Secret', '9.250'])
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)
      assertGuestFetchHygiene(fetchMock)
    })
  })

  describe('deterministic snapshot polling, replacement, and immediate 401 clearing', () => {
    beforeEach(() => {
      jest.useFakeTimers()
    })

    it('replaces preparing/ready lists cleanly across polls and settles to empty state', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000042', 'RO-000044'],
            ready: ['RO-000043'],
            announcements: [],
            cursor: CURSOR_1,
          })),
        )
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000045'],
            ready: ['RO-000042'],
            announcements: ['RO-000042'],
            cursor: CURSOR_2,
          })),
        )
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: [],
            ready: [],
            announcements: [],
            cursor: CURSOR_3,
          })),
        )

      const { container } = renderBoard('ar')
      await flushMicrotasks()

      let sections = getBilingualSections()
      expect(within(sections.preparingSection).getByText('RO-000042')).toBeInTheDocument()
      expect(within(sections.preparingSection).getByText('RO-000044')).toBeInTheDocument()
      expect(within(sections.readySection).getByText('RO-000043')).toBeInTheDocument()

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      await flushMicrotasks()

      sections = getBilingualSections()
      expect(screen.getAllByText('RO-000042')).toHaveLength(1)
      expect(within(sections.readySection).getByText('RO-000042')).toBeInTheDocument()
      expect(within(sections.preparingSection).queryByText('RO-000042')).toBeNull()
      expect(within(sections.preparingSection).getByText('RO-000045')).toBeInTheDocument()
      expect(screen.queryByText('RO-000043')).toBeNull()
      expect(screen.queryByText('RO-000044')).toBeNull()

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      await flushMicrotasks()

      expect(normalizedText(container)).not.toMatch(/RO-\d+/i)
      expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
      assertGuestFetchHygiene(fetchMock)
    })

    it('clears rendered numbers immediately on a later 401, stops polling while unpaired, and replaces cleanly after re-pairing', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const freshToken = fakePairing('repair_ok')

      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000042'],
            ready: ['RO-000043'],
            cursor: CURSOR_1,
          })),
        )
        .mockResolvedValueOnce(refusalResponse(401))
        .mockResolvedValueOnce(empty204Response())
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: [],
            ready: ['RO-000088'],
            cursor: CURSOR_2,
          })),
        )

      const { container } = renderBoard('ar')
      await screen.findByText('RO-000042', {}, SUBMIT_WAIT_OPTIONS)
      expect(screen.getByText('RO-000043')).toBeInTheDocument()

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      // Immediately cleared on 401 — no wait for any 30-second expiry.
      const input = await screen.findByLabelText(PAIRING_LABEL_RE, {}, SUBMIT_WAIT_OPTIONS)
      expect(screen.queryByText('RO-000042')).toBeNull()
      expect(screen.queryByText('RO-000043')).toBeNull()
      expect(input).toHaveValue('')
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)

      const getsAt401 = findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length
      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS * 5)
      })
      await flushMicrotasks()
      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(getsAt401)

      await user.type(input, freshToken)
      await user.click(screen.getByRole('button', { name: PAIRING_SUBMIT_RE }))

      await waitFor(() => {
        const activateCalls = findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)
        expect(activateCalls).toHaveLength(1)
        expect(requestHeader(activateCalls[0][1], 'content-type')).toMatch(/application\/json/i)
        expect(JSON.parse(String(activateCalls[0][1]?.body ?? 'null'))).toStrictEqual({ pairing: freshToken })
        expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(getsAt401 + 1)
        expect(screen.queryByText('RO-000042')).toBeNull()
        expect(screen.queryByText('RO-000043')).toBeNull()
        expect(screen.getByText('RO-000088')).toBeInTheDocument()
        expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
      }, SUBMIT_WAIT_OPTIONS)
      assertNonePresent(container.innerHTML, [freshToken])
      assertNonePresent(window.location.href, [freshToken])
      assertStorageClean(setItemSpy, [freshToken], ['RO-000042', 'RO-000043', 'RO-000088'])
      assertGuestFetchHygiene(fetchMock)
    })

    it('activates once when pressing Enter on the pairing input and ignores blank Enter submits', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const token = fakePairing('pair_enter')

      fetchMock
        .mockResolvedValueOnce(refusalResponse(401))
        .mockResolvedValueOnce(empty204Response())
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000064'],
            ready: ['RO-000065'],
            cursor: CURSOR_2,
          })),
        )

      const { container } = renderBoard('en')
      const input = await screen.findByLabelText(PAIRING_LABEL_RE, {}, PAIRING_WAIT_OPTIONS)
      await user.click(input)
      expect(input).toHaveFocus()
      await user.keyboard('{Enter}')
      await user.type(input, '   ')
      await user.keyboard('{Enter}')
      expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(0)

      await user.clear(input)
      await user.type(input, token)
      expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(0)

      await user.keyboard('{Enter}')
      await waitFor(() => {
        const activateCalls = findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)
        expect(activateCalls).toHaveLength(1)
        expect(requestHeader(activateCalls[0][1], 'content-type')).toMatch(/application\/json/i)
        expect(JSON.parse(String(activateCalls[0][1]?.body ?? 'null'))).toStrictEqual({ pairing: token })
        expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(2)
        const sections = getBilingualSections()
        expect(within(sections.preparingSection).getByText('RO-000064')).toBeInTheDocument()
        expect(within(sections.readySection).getByText('RO-000065')).toBeInTheDocument()
        expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
      }, SUBMIT_WAIT_OPTIONS)

      assertNonePresent(container.innerHTML, [token])
      assertNonePresent(window.location.href, [token])
      assertStorageClean(setItemSpy, [token], ['RO-000064', 'RO-000065'])
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)
      assertGuestFetchHygiene(fetchMock)
    })

    it('leaves pairing after 204 when the fresh GET returns 503 and retries GET automatically after 2s without a second POST', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const token = fakePairing('pair_503_retry')

      fetchMock
        .mockResolvedValueOnce(refusalResponse(401))
        .mockResolvedValueOnce(empty204Response())
        .mockResolvedValueOnce(refusalResponse(503, { detail: 'post_activate_503_detail' }))
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000091'],
            ready: [],
            cursor: CURSOR_2,
          })),
        )

      const { container } = renderBoard('ar')
      const loadingText = normalizedText(container)
      const input = await screen.findByLabelText(PAIRING_LABEL_RE, {}, PAIRING_WAIT_OPTIONS)
      const pairingText = normalizedText(container)
      await user.type(input, token)
      await user.click(screen.getByRole('button', { name: PAIRING_SUBMIT_RE }))

      // After 204 the display is paired: a failed fresh GET must show
      // unavailable (not keep the pairing form open) so polling can recover.
      await waitFor(() => {
        const activateCalls = findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)
        expect(activateCalls).toHaveLength(1)
        expect(requestHeader(activateCalls[0][1], 'content-type')).toMatch(/application\/json/i)
        expect(JSON.parse(String(activateCalls[0][1]?.body ?? 'null'))).toStrictEqual({ pairing: token })
        expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(2)
        expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
        const text = normalizedText(container)
        expect(text.length).toBeGreaterThan(0)
        expect(text).not.toBe(pairingText)
        expect(text).not.toBe(loadingText)
      }, SUBMIT_WAIT_OPTIONS)

      const unavailableText = normalizedText(container)
      expect(unavailableText).not.toContain('post_activate_503_detail')
      expect(unavailableText).not.toMatch(/RO-\d+/i)
      assertNonePresent(container.innerHTML, [token])
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      await waitFor(() => {
        expect(findFetchCalls(fetchMock, 'POST', ACTIVATE_URL)).toHaveLength(1)
        expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(3)
        const sections = getBilingualSections()
        expect(within(sections.preparingSection).getByText('RO-000091')).toBeInTheDocument()
        expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
      }, SUBMIT_WAIT_OPTIONS)
      assertNonePresent(container.innerHTML, [token])
      assertNonePresent(window.location.href, [token])
      assertStorageClean(setItemSpy, [token], ['RO-000091'])
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)
      assertGuestFetchHygiene(fetchMock)
    })

    it('recovers from React StrictMode effect abort and second setup, then continues polling', async () => {
      type TrackedSnapshotRequest = {
        resolve: (value: Response) => void
        signal: AbortSignal | null | undefined
      }
      const requests: TrackedSnapshotRequest[] = []

      fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        const pending = deferred<Response>()
        const signal = init?.signal
        const abortError = Object.assign(new Error('The operation was aborted.'), {
          name: 'AbortError',
        })
        const onAbort = () => pending.reject(abortError)
        if (signal) {
          if (signal.aborted) pending.reject(abortError)
          else signal.addEventListener('abort', onAbort, { once: true })
        }
        requests.push({
          resolve: (value: Response) => {
            signal?.removeEventListener('abort', onAbort)
            pending.resolve(value)
          },
          signal,
        })
        return pending.promise
      })

      document.documentElement.lang = 'ar'
      document.documentElement.dir = 'rtl'
      // Enable StrictMode at the RTL root (wrapping IntlTestProvider) so React 19
      // replays GuestBoard's mount effect: setup -> cleanup/abort -> setup.
      const { container } = renderWithIntl(<GuestBoard />, {
        locale: 'ar',
        reactStrictMode: true,
      })
      await waitFor(() => {
        expect(requests).toHaveLength(2)
        expect(requests[0].signal?.aborted).toBe(true)
        expect(requests[1].signal?.aborted).toBe(false)
      }, SUBMIT_WAIT_OPTIONS)

      await act(async () => {
        requests[1].resolve(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000042'],
            ready: [],
            cursor: CURSOR_1,
          })),
        )
      })
      await waitFor(() => {
        const sections = getBilingualSections()
        expect(within(sections.preparingSection).getByText('RO-000042')).toBeInTheDocument()
      }, SUBMIT_WAIT_OPTIONS)

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      await waitFor(() => {
        expect(requests).toHaveLength(3)
        expect(requests[2].signal?.aborted).toBe(false)
      }, SUBMIT_WAIT_OPTIONS)

      await act(async () => {
        requests[2].resolve(
          jsonResponse(snapshotPayload({
            preparing: [],
            ready: ['RO-000042'],
            announcements: ['RO-000042'],
            cursor: CURSOR_2,
          })),
        )
      })
      await waitFor(() => {
        const sections = getBilingualSections()
        expect(screen.getAllByText('RO-000042')).toHaveLength(1)
        expect(within(sections.readySection).getByText('RO-000042')).toBeInTheDocument()
        expect(within(sections.preparingSection).queryByText('RO-000042')).toBeNull()
      }, SUBMIT_WAIT_OPTIONS)
      assertNoRawRefusalText(container)
      assertNoStaffLinks(container)
      assertStorageClean(setItemSpy, [], ['RO-000042'])
      assertGuestFetchHygiene(fetchMock)
    })

    it('recovers from an initial 503 unavailable response on a subsequent scheduled poll', async () => {
      fetchMock
        .mockResolvedValueOnce(refusalResponse(503))
        .mockResolvedValueOnce(
          jsonResponse(snapshotPayload({
            preparing: ['RO-000077'],
            ready: [],
            cursor: CURSOR_2,
          })),
        )

      const { container } = renderBoard('en')
      await flushMicrotasks()

      expect(normalizedText(container).length).toBeGreaterThan(0)
      expect(screen.queryByLabelText(PAIRING_LABEL_RE)).toBeNull()
      expect(screen.queryByText('RO-000077')).toBeNull()
      assertNoRawRefusalText(container)

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS)
      })
      await flushMicrotasks()

      expect(screen.getByText('RO-000077')).toBeInTheDocument()
      assertGuestFetchHygiene(fetchMock)
    })

    it('stops polling when unmounted', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(snapshotPayload({ preparing: ['RO-000042'], cursor: CURSOR_1 })),
      )

      const view = renderBoard('en')
      await flushMicrotasks()
      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(1)

      view.unmount()

      await act(async () => {
        jest.advanceTimersByTime(POLL_INTERVAL_MS * 5)
      })
      await flushMicrotasks()
      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(1)
    })
  })
})

describe('US7 presentation, blinking, audio, rotation & fullscreen (T085)', () => {
  const originalFetch = global.fetch
  const FULLSCREEN_PAGE_DURATION_MS = 10000
  const LONG_WINDOW_CHUNK_MS = 10000
  const ROTATION_TICKS = 5

  let originalDir = ''
  let originalLang = ''
  let originalPath = ''
  let originalInnerWidthDescriptor: PropertyDescriptor | undefined
  let originalInnerHeightDescriptor: PropertyDescriptor | undefined
  let originalRequestFullscreenDescriptor: PropertyDescriptor | undefined
  let originalExitFullscreenDescriptor: PropertyDescriptor | undefined
  let originalFullscreenElementDescriptor: PropertyDescriptor | undefined
  let fetchMock: jest.Mock
  let setItemSpy: jest.SpyInstance
  let fullscreenElement: Element | null = null

  function restoreProperty(
    target: object,
    key: string,
    descriptor: PropertyDescriptor | undefined,
  ): void {
    if (descriptor) {
      Object.defineProperty(target, key, descriptor)
    } else {
      delete (target as unknown as Record<string, unknown>)[key]
    }
  }

  function setViewport(width: number, height: number): void {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: width,
    })
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: height,
    })
  }

  function renderGuestBoard(
    locale: AppLocale = 'en',
    playChime?: () => Promise<void> | void,
  ) {
    document.documentElement.lang = locale
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
    return renderWithIntl(<GuestBoard playChime={playChime} />, { locale })
  }

  async function advanceTime(ms: number): Promise<void> {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
    await flushMicrotasks()
  }

  function emitFullscreenChange(element: Element | null): void {
    act(() => {
      fullscreenElement = element
      document.dispatchEvent(new Event('fullscreenchange'))
    })
  }

  function installFullscreenMocks(requestFullscreen: jest.Mock, exitFullscreen: jest.Mock): void {
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value: requestFullscreen,
    })
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value: exitFullscreen,
    })
  }

  function createNotAllowedError(): Error {
    const error = new Error('Audio playback blocked')
    error.name = 'NotAllowedError'
    return error
  }

  function findPageIndicators(section: HTMLElement): HTMLElement[] {
    return Array.from(section.querySelectorAll('p')).filter((paragraph) => {
      const text = normalizedText(paragraph)
      return text.includes('/') && /[0-9٠-٩]/.test(text)
    })
  }

  function collectOrderBadges(container: HTMLElement): string[] {
    const badges = Array.from(container.querySelectorAll('section li bdi'))
    return badges.map((badge) => {
      expect(badge.tagName).toBe('BDI')
      expect(badge.getAttribute('dir')).toBe('ltr')
      expect(badge.closest('li')).not.toBeNull()
      return badge.textContent ?? ''
    })
  }

  beforeAll(() => {
    originalInnerWidthDescriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    originalInnerHeightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    originalRequestFullscreenDescriptor = Object.getOwnPropertyDescriptor(
      document.documentElement,
      'requestFullscreen',
    )
    originalExitFullscreenDescriptor = Object.getOwnPropertyDescriptor(
      document,
      'exitFullscreen',
    )
    originalFullscreenElementDescriptor = Object.getOwnPropertyDescriptor(
      document,
      'fullscreenElement',
    )
  })

  beforeEach(() => {
    jest.useFakeTimers()
    originalDir = document.documentElement.dir
    originalLang = document.documentElement.lang
    originalPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    fullscreenElement = null
    setViewport(1920, 1080)
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/customer-display')
    setItemSpy = jest.spyOn(Storage.prototype, 'setItem')
    fetchMock = jest.fn(async (input: RequestInfo | URL) =>
      jsonResponse({ error: `unexpected URL: ${requestUrl(input).pathname}` }, 404),
    )
    global.fetch = fetchMock as unknown as typeof fetch
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    })
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    jest.restoreAllMocks()
    global.fetch = originalFetch
    document.documentElement.dir = originalDir
    document.documentElement.lang = originalLang
    window.history.replaceState({}, '', originalPath)
    window.localStorage.clear()
    window.sessionStorage.clear()
    fullscreenElement = null
    restoreProperty(window, 'innerWidth', originalInnerWidthDescriptor)
    restoreProperty(window, 'innerHeight', originalInnerHeightDescriptor)
    restoreProperty(
      document.documentElement,
      'requestFullscreen',
      originalRequestFullscreenDescriptor,
    )
    restoreProperty(document, 'exitFullscreen', originalExitFullscreenDescriptor)
    restoreProperty(document, 'fullscreenElement', originalFullscreenElementDescriptor)
  })

  it('renders Ready orders with continuous blinking on initial reload and never auto-plays sound (AC-066)', async () => {
    const playChime = jest.fn()
    const payload = snapshotPayload({
      preparing: [],
      ready: ['RO-000042'],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(payload))

    renderGuestBoard('en', playChime)
    await flushMicrotasks()

    const badge = screen.getByText('RO-000042')
    expect(badge.tagName).toBe('BDI')
    expect(badge).toHaveAttribute('dir', 'ltr')
    expect(badge).toHaveAttribute('data-status', 'ready')
    expect(badge).toHaveAttribute('data-ready-blinking', 'true')
    expect(badge).toHaveClass('animate-pulse')
    expect(badge).toHaveClass('motion-reduce:[animation-duration:4s]')
    expect(playChime).not.toHaveBeenCalled()

    await advanceTime(POLL_INTERVAL_MS)

    const reloadedBadge = screen.getByText('RO-000042')
    expect(reloadedBadge).toHaveAttribute('data-status', 'ready')
    expect(reloadedBadge).toHaveAttribute('data-ready-blinking', 'true')
    expect(reloadedBadge).toHaveClass('animate-pulse')
    expect(reloadedBadge).toHaveClass('motion-reduce:[animation-duration:4s]')
    expect(playChime).not.toHaveBeenCalled()
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], ['RO-000042'])
  })

  it(
    'keeps Ready blinking across 20+ minutes of polls and rotations without repeat sounds, then stops when moved to preparing or removed (AC-112, SC-016)',
    async () => {
      const playChime = jest.fn()
      const preparingOrders = Array.from({ length: 15 }, (_value, index) =>
        `RO-${String(index + 1).padStart(6, '0')}`,
      )
      let currentSnapshot: GuestBoardSnapshot = snapshotPayload({
        preparing: preparingOrders,
        ready: ['RO-000042'],
        announcements: [],
        cursor: CURSOR_1,
      })
      fetchMock.mockImplementation(async () => jsonResponse(currentSnapshot))

      renderGuestBoard('en', playChime)
      await flushMicrotasks()

      // Enable audio once so any later Ready repeat would be counted.
      fireEvent.click(
        screen.getByRole('button', {
          name: enRestaurant.customerDisplay.guest.audioEnable,
        }),
      )
      await flushMicrotasks()
      expect(playChime).toHaveBeenCalledTimes(1)

      const longWindowMs = 20 * 60 * 1000 + LONG_WINDOW_CHUNK_MS
      let elapsed = 0
      while (elapsed < longWindowMs) {
        await advanceTime(LONG_WINDOW_CHUNK_MS)
        elapsed += LONG_WINDOW_CHUNK_MS
        const badge = screen.getByText('RO-000042')
        expect(badge).toHaveAttribute('data-status', 'ready')
        expect(badge).toHaveAttribute('data-ready-blinking', 'true')
        expect(badge).toHaveClass('animate-pulse')
        expect(badge).toHaveClass('motion-reduce:[animation-duration:4s]')
        expect(playChime).toHaveBeenCalledTimes(1)
      }

      expect(elapsed).toBeGreaterThan(20 * 60 * 1000)
      expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length).toBeGreaterThan(100)
      assertGuestFetchHygiene(fetchMock)

      // Moving the order back to preparing stops blinking immediately.
      currentSnapshot = snapshotPayload({
        preparing: ['RO-000042'],
        ready: [],
        announcements: [],
        cursor: CURSOR_2,
      })
      await advanceTime(POLL_INTERVAL_MS)

      const preparingBadge = screen.getByText('RO-000042')
      const sections = getBilingualSections()
      expect(within(sections.preparingSection).getByText('RO-000042')).toBe(preparingBadge)
      expect(preparingBadge).toHaveAttribute('data-status', 'preparing')
      expect(preparingBadge).toHaveAttribute('data-ready-blinking', 'false')
      expect(preparingBadge).not.toHaveClass('animate-pulse')
      expect(
        screen.getByText(enRestaurant.customerDisplay.guest.audioEnabled),
      ).toBeInTheDocument()
      expect(playChime).toHaveBeenCalledTimes(1)

      // Removing the order clears the badge with no sound.
      currentSnapshot = snapshotPayload({
        preparing: [],
        ready: [],
        announcements: [],
        cursor: CURSOR_3,
      })
      await advanceTime(POLL_INTERVAL_MS)

      expect(screen.queryByText('RO-000042')).toBeNull()
      expect(playChime).toHaveBeenCalledTimes(1)
      assertGuestFetchHygiene(fetchMock)
      assertStorageClean(setItemSpy, [], ['RO-000042'])
    },
    30000,
  )

  it('toggles fullscreen enter/exit and keeps polling and rotation running (AC-120)', async () => {
    const preparingOrders = Array.from({ length: 13 }, (_value, index) =>
      `RO-${String(index + 1).padStart(6, '0')}`,
    )
    const payload = snapshotPayload({
      preparing: preparingOrders,
      ready: [],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(payload))
    const requestFullscreen = jest.fn(() => Promise.resolve())
    const exitFullscreen = jest.fn(() => Promise.resolve())
    installFullscreenMocks(requestFullscreen, exitFullscreen)

    renderGuestBoard('en')
    await flushMicrotasks()

    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL)).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    await flushMicrotasks()
    expect(requestFullscreen).toHaveBeenCalledTimes(1)

    emitFullscreenChange(document.documentElement)
    expect(
      screen.getByRole('button', { name: 'Exit full screen' }),
    ).toBeInTheDocument()

    await advanceTime(POLL_INTERVAL_MS)
    expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length).toBeGreaterThan(1)

    await advanceTime(FULLSCREEN_PAGE_DURATION_MS - POLL_INTERVAL_MS)
    expect(screen.getByText('2 / 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }))
    await flushMicrotasks()
    expect(exitFullscreen).toHaveBeenCalledTimes(1)

    emitFullscreenChange(null)
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
    expect(screen.getByText('RO-000013')).toBeInTheDocument()

    const pollsBeforeExitCheck = findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length
    await advanceTime(POLL_INTERVAL_MS)
    expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length).toBeGreaterThan(
      pollsBeforeExitCheck,
    )
    expect(screen.getByText('2 / 2')).toBeInTheDocument()

    await advanceTime(FULLSCREEN_PAGE_DURATION_MS - POLL_INTERVAL_MS)
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByText('RO-000001')).toBeInTheDocument()
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], ['RO-000001'])
  })

  it('stays clean when the fullscreen API is absent', async () => {
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value: undefined,
    })
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value: undefined,
    })
    const payload = snapshotPayload({
      preparing: ['RO-000042'],
      ready: [],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(payload))

    renderGuestBoard('en')
    await flushMicrotasks()
    expect(screen.getByText('RO-000042')).toBeInTheDocument()

    const pollsBefore = findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    await flushMicrotasks()
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Exit full screen' })).toBeNull()

    emitFullscreenChange(document.documentElement)
    expect(
      screen.getByRole('button', { name: 'Exit full screen' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }))
    await flushMicrotasks()
    emitFullscreenChange(null)
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()

    await advanceTime(POLL_INTERVAL_MS)
    expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length).toBeGreaterThan(pollsBefore)
    expect(screen.getByText('RO-000042')).toBeInTheDocument()
    assertGuestFetchHygiene(fetchMock)
  })

  it('stays clean when fullscreen requests and exits reject', async () => {
    const requestFullscreen = jest.fn(() => Promise.reject(new Error('fullscreen denied')))
    const exitFullscreen = jest.fn(() => Promise.reject(new Error('exit denied')))
    installFullscreenMocks(requestFullscreen, exitFullscreen)
    const payload = snapshotPayload({
      preparing: ['RO-000042'],
      ready: [],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(payload))

    renderGuestBoard('en')
    await flushMicrotasks()

    const pollsBefore = findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    await flushMicrotasks()
    expect(requestFullscreen).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
    expect(screen.getByText('RO-000042')).toBeInTheDocument()

    emitFullscreenChange(document.documentElement)
    expect(
      screen.getByRole('button', { name: 'Exit full screen' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }))
    await flushMicrotasks()
    expect(exitFullscreen).toHaveBeenCalledTimes(1)
    emitFullscreenChange(null)
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()

    await advanceTime(POLL_INTERVAL_MS)
    expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length).toBeGreaterThan(pollsBefore)
    expect(screen.getByText('RO-000042')).toBeInTheDocument()
    assertGuestFetchHygiene(fetchMock)
  })

  it('enables sound only on operator click, tests sound, and chimes once for a later Ready transition without extra fetches or storage writes (AC-114)', async () => {
    const playChime = jest.fn()
    let currentSnapshot: GuestBoardSnapshot = snapshotPayload({
      preparing: ['RO-000042'],
      ready: [],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(currentSnapshot))

    renderGuestBoard('en', playChime)
    await flushMicrotasks()
    expect(screen.getByText('RO-000042')).toBeInTheDocument()
    expect(playChime).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioEnable,
      }),
    ).toBeInTheDocument()

    // A Ready transition while audio is idle must stay silent.
    currentSnapshot = snapshotPayload({
      preparing: [],
      ready: ['RO-000042'],
      announcements: ['RO-000042'],
      cursor: CURSOR_2,
    })
    await advanceTime(POLL_INTERVAL_MS)
    expect(screen.getByText('RO-000042')).toHaveAttribute('data-status', 'ready')
    expect(playChime).not.toHaveBeenCalled()

    const fetchesBeforeAudio = fetchMock.mock.calls.length
    fireEvent.click(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioEnable,
      }),
    )
    await flushMicrotasks()
    expect(playChime).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText(enRestaurant.customerDisplay.guest.audioEnabled),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioTest,
      }),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioTest,
      }),
    )
    await flushMicrotasks()
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.length).toBe(fetchesBeforeAudio)

    currentSnapshot = snapshotPayload({
      preparing: [],
      ready: ['RO-000043'],
      announcements: ['RO-000043'],
      cursor: CURSOR_3,
    })
    await advanceTime(POLL_INTERVAL_MS)
    expect(screen.getByText('RO-000043')).toHaveAttribute('data-status', 'ready')
    expect(playChime).toHaveBeenCalledTimes(3)

    currentSnapshot = snapshotPayload({
      preparing: [],
      ready: ['RO-000043'],
      announcements: [],
      cursor: CURSOR_3,
    })
    await advanceTime(POLL_INTERVAL_MS)
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(screen.getByText('RO-000043')).toBeInTheDocument()
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], ['RO-000042', 'RO-000043'])
  })

  it('shows the blocked alert without clearing the board, extra fetches, or storage writes (AC-115)', async () => {
    const playChime = jest.fn().mockRejectedValue(createNotAllowedError())
    const payload = snapshotPayload({
      preparing: [],
      ready: ['RO-000042'],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(payload))

    renderGuestBoard('en', playChime)
    await flushMicrotasks()
    expect(screen.getByText('RO-000042')).toHaveAttribute('data-ready-blinking', 'true')
    expect(playChime).not.toHaveBeenCalled()

    const fetchesBeforeClick = fetchMock.mock.calls.length
    fireEvent.click(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioEnable,
      }),
    )
    await flushMicrotasks()

    expect(playChime).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert')).toHaveTextContent(
      enRestaurant.customerDisplay.guest.audioBlocked,
    )
    expect(
      screen.queryByText(enRestaurant.customerDisplay.guest.audioEnabled),
    ).toBeNull()
    expect(screen.getByText('RO-000042')).toHaveAttribute('data-status', 'ready')
    expect(screen.getByText('RO-000042')).toHaveAttribute('data-ready-blinking', 'true')
    expect(fetchMock.mock.calls.length).toBe(fetchesBeforeClick)
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], ['RO-000042'])
  })

  it('shows the failed alert when Ready playback fails without clearing the board or replaying later (AC-115)', async () => {
    const playChime = jest.fn()
    let currentSnapshot: GuestBoardSnapshot = snapshotPayload({
      preparing: ['RO-000042'],
      ready: [],
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(currentSnapshot))

    renderGuestBoard('en', playChime)
    await flushMicrotasks()

    fireEvent.click(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioEnable,
      }),
    )
    await flushMicrotasks()
    expect(playChime).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText(enRestaurant.customerDisplay.guest.audioEnabled),
    ).toBeInTheDocument()

    playChime.mockRejectedValueOnce(new Error('decode failed'))
    currentSnapshot = snapshotPayload({
      preparing: [],
      ready: ['RO-000043'],
      announcements: ['RO-000043'],
      cursor: CURSOR_2,
    })
    const callsBeforeTransition = fetchMock.mock.calls.length
    await advanceTime(POLL_INTERVAL_MS)

    expect(screen.getByRole('alert')).toHaveTextContent(
      enRestaurant.customerDisplay.guest.audioFailed,
    )
    expect(
      screen.queryByText(enRestaurant.customerDisplay.guest.audioEnabled),
    ).toBeNull()
    expect(screen.getByText('RO-000043')).toHaveAttribute('data-status', 'ready')
    expect(screen.getByText('RO-000043')).toHaveAttribute('data-ready-blinking', 'true')
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.length).toBe(callsBeforeTransition + 1)
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], ['RO-000042', 'RO-000043'])
  })

  it.each([
    ['ar', 50, 10],
    ['en', 50, 10],
    ['ar', 10, 50],
    ['en', 10, 50],
  ] as const)(
    'rotates all 60 orders within 30s at 1920x1080 in %s with split %i/%i (AC-062..AC-064, AC-067, AC-113)',
    async (locale, preparingCount, _readyCount) => {
      const allOrders = Array.from({ length: 60 }, (_value, index) =>
        `RO-${String(index + 1).padStart(6, '0')}`,
      )
      const preparing = allOrders.slice(0, preparingCount)
      const ready = allOrders.slice(preparingCount)
      const playChime = jest.fn()
      const guestMessages =
        locale === 'ar'
          ? arRestaurant.customerDisplay.guest
          : enRestaurant.customerDisplay.guest
      const payload = snapshotPayload({
        preparing,
        ready,
        announcements: [],
        cursor: CURSOR_1,
      })
      fetchMock.mockImplementation(async () => jsonResponse(payload))

      const { container } = renderGuestBoard(locale, playChime)
      await flushMicrotasks()

      // Enable audio so any chime caused by rotation or polls is counted.
      fireEvent.click(
        screen.getByRole('button', { name: guestMessages.audioEnable }),
      )
      await flushMicrotasks()
      expect(playChime).toHaveBeenCalledTimes(1)

      const preparingOverflows = preparing.length > 12
      const readyOverflows = ready.length > 12
      const assertIndicators = () => {
        const sections = getBilingualSections()
        expect(findPageIndicators(sections.preparingSection)).toHaveLength(
          preparingOverflows ? 1 : 0,
        )
        expect(findPageIndicators(sections.readySection)).toHaveLength(
          readyOverflows ? 1 : 0,
        )
      }

      assertIndicators()
      const seen = new Set<string>()
      const collect = () => {
        const visible = collectOrderBadges(container)
        expect(new Set(visible).size).toBe(visible.length)
        for (const orderNo of visible) {
          expect(allOrders).toContain(orderNo)
          seen.add(orderNo)
        }
        return visible
      }

      const initialVisible = collect()
      expect(initialVisible).toHaveLength(
        Math.min(preparing.length, 12) + Math.min(ready.length, 12),
      )

      const pageDurationMs = 6000
      let firstCompleteAt: number | null = seen.size === allOrders.length ? 0 : null
      for (let tick = 1; tick <= ROTATION_TICKS; tick += 1) {
        await advanceTime(pageDurationMs)
        expect(playChime).toHaveBeenCalledTimes(1)
        assertIndicators()
        collect()
        if (firstCompleteAt === null && seen.size === allOrders.length) {
          firstCompleteAt = tick * pageDurationMs
        }
      }

      expect(firstCompleteAt).not.toBeNull()
      expect(firstCompleteAt as number).toBeLessThanOrEqual(30000)
      expect(seen.size).toBe(60)
      for (const orderNo of allOrders) {
        expect(seen.has(orderNo)).toBe(true)
      }
      expect(playChime).toHaveBeenCalledTimes(1)
      assertGuestFetchHygiene(fetchMock)
      assertStorageClean(setItemSpy, [], allOrders)
    },
  )

  it('prioritizes a newly announced Ready order on an overflow page at the next rotation without extra chimes (AC-113)', async () => {
    const readyOrders = Array.from({ length: 24 }, (_value, index) =>
      `RO-${String(index + 1).padStart(6, '0')}`,
    )
    const announced = 'RO-000025'
    const playChime = jest.fn()
    let currentSnapshot: GuestBoardSnapshot = snapshotPayload({
      preparing: [],
      ready: readyOrders,
      announcements: [],
      cursor: CURSOR_1,
    })
    fetchMock.mockImplementation(async () => jsonResponse(currentSnapshot))

    renderGuestBoard('en', playChime)
    await flushMicrotasks()

    fireEvent.click(
      screen.getByRole('button', {
        name: enRestaurant.customerDisplay.guest.audioEnable,
      }),
    )
    await flushMicrotasks()
    expect(playChime).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(announced)).toBeNull()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()

    const readyWithAnnouncement = [...readyOrders, announced]
    currentSnapshot = snapshotPayload({
      preparing: [],
      ready: readyWithAnnouncement,
      announcements: [announced],
      cursor: CURSOR_2,
    })
    await advanceTime(POLL_INTERVAL_MS)

    expect(playChime).toHaveBeenCalledTimes(2)
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    expect(screen.queryByText(announced)).toBeNull()

    currentSnapshot = snapshotPayload({
      preparing: [],
      ready: readyWithAnnouncement,
      announcements: [],
      cursor: CURSOR_2,
    })
    const pollsBeforeRotation = findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length
    await advanceTime(10000)

    expect(findFetchCalls(fetchMock, 'GET', SNAPSHOT_URL).length).toBeGreaterThan(
      pollsBeforeRotation,
    )
    expect(screen.getByText(announced)).toBeInTheDocument()
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    expect(screen.queryByText('RO-000013')).toBeNull()
    expect(playChime).toHaveBeenCalledTimes(2)
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], [...readyOrders, announced])
  })

  it('keeps advancing rotation across oscillating 36/37 Ready polls instead of stalling when the timer resets (AC-064, SC-008)', async () => {
    const readyThirtySix = Array.from({ length: 36 }, (_value, index) =>
      `RO-${String(index + 1).padStart(6, '0')}`,
    )
    const thirtySeventh = 'RO-000037'
    const readyThirtySeven = [...readyThirtySix, thirtySeventh]
    let pollCount = 0
    fetchMock.mockImplementation(async () => {
      // Cross the 3 <-> 4 page boundary repeatedly while keeping 37 active at page-4 advance.
      const ready = pollCount % 3 === 1 ? readyThirtySix : readyThirtySeven
      pollCount += 1
      return jsonResponse(snapshotPayload({
        preparing: [],
        ready,
        announcements: [],
        cursor: CURSOR_1,
      }))
    })

    const { container } = renderGuestBoard('en')
    await flushMicrotasks()
    expect(screen.getByText('RO-000001')).toBeInTheDocument()
    expect(screen.queryByText(thirtySeventh)).toBeNull()

    const seenOrders = new Set<string>(collectOrderBadges(container))
    for (let elapsed = 0; elapsed < 30000; elapsed += 500) {
      await advanceTime(500)
      for (const orderNo of collectOrderBadges(container)) {
        seenOrders.add(orderNo)
      }
    }

    expect(pollCount).toBeGreaterThanOrEqual(15)
    expect(seenOrders.has('RO-000013')).toBe(true)
    expect(seenOrders.has('RO-000025')).toBe(true)
    expect(seenOrders.has(thirtySeventh)).toBe(true)
    assertGuestFetchHygiene(fetchMock)
    assertStorageClean(setItemSpy, [], [thirtySeventh])
  })
})
