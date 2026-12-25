/**
 * Station 021 Slice 4 Batch 4D (T077 — AC-027, AC-032, AC-057, AC-058, AC-106,
 * AC-107, AC-110, AC-117; plus register UI coverage for T078/T084).
 *
 * Runs in the default jsdom test environment (jest.config.js) so hook tests
 * use fake timers, ConnectionState renders translated text, and the register
 * recovery components render accepted order numbers in LTR isolation.
 */
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react'
import type { AppLocale } from '@/i18n/config'
import { renderWithIntl } from '@/test-utils/intl'
import {
  FRESHNESS_DEADLINE_MS,
  POLL_INTERVAL_MS,
  REQUEST_TIMEOUT_MS,
  SNAPSHOT_URL,
  useCustomerDisplaySnapshot,
  type CustomerDisplayPhase,
} from '@/hooks/useCustomerDisplaySnapshot'
import {
  ConnectionState,
  type ConnectionStateKind,
} from '@/components/restaurant/customer-display/ConnectionState'
import { OfflineQueue } from '@/components/pos/OfflineQueue'
import { OfflineReview } from '@/components/pos/OfflineReview'
import arRestaurant from '../../../messages/ar/restaurant.json'
import enRestaurant from '../../../messages/en/restaurant.json'

const CURSOR_1 = `cursor_one_${'a'.repeat(40)}`
const CURSOR_2 = `cursor_two_${'b'.repeat(40)}`
const CURSOR_3 = `cursor_three_${'c'.repeat(40)}`

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'cache-control': 'private, no-store' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

function refusalResponse(status: 401 | 503): Response {
  const code = status === 401 ? 'CUSTOMER_DISPLAY_UNAUTHORIZED' : 'CUSTOMER_DISPLAY_UNAVAILABLE'
  return jsonResponse({ status, code, error: code }, status)
}

type BoardPayload = {
  preparing: string[]
  ready: string[]
  announcements: string[]
  cursor: string
}

function boardPayload(overrides: Partial<BoardPayload> = {}): BoardPayload {
  return {
    preparing: [],
    ready: [],
    announcements: [],
    cursor: CURSOR_1,
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function requireBoard(phase: CustomerDisplayPhase) {
  if (phase.kind !== 'board') throw new Error(`Expected board phase, got ${phase.kind}`)
  return phase
}

function requirePairing(phase: CustomerDisplayPhase) {
  if (phase.kind !== 'pairing') throw new Error(`Expected pairing phase, got ${phase.kind}`)
  return phase
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name)
}

describe('useCustomerDisplaySnapshot', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock

  async function flush(turns = 16): Promise<void> {
    await act(async () => {
      for (let index = 0; index < turns; index += 1) {
        await Promise.resolve()
      }
    })
  }

  async function advanceTimers(ms: number): Promise<void> {
    await act(async () => {
      jest.advanceTimersByTime(ms)
      for (let index = 0; index < 16; index += 1) {
        await Promise.resolve()
      }
    })
  }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-24T00:00:00.000Z'))
    fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    jest.restoreAllMocks()
    global.fetch = originalFetch
    delete (document as unknown as { visibilityState?: unknown }).visibilityState
  })

  it('shows unavailable for an initial 503 or network rejection and recovers on a later 2s poll (AC-106)', async () => {
    fetchMock
      .mockResolvedValueOnce(refusalResponse(503))
      .mockRejectedValueOnce(new Error('ECONNREFUSED 10.0.0.5'))
      .mockResolvedValueOnce(jsonResponse(boardPayload({
        preparing: ['RO-000042'],
        cursor: CURSOR_2,
      })))

    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    expect(result.current.phase.kind).toBe('loading')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(SNAPSHOT_URL)

    await flush()
    expect(result.current.phase.kind).toBe('unavailable')
    expect('ready' in result.current.phase).toBe(false)
    expect('preparing' in result.current.phase).toBe(false)

    // A network rejection on the next poll stays unavailable; no stale warning board appears.
    await advanceTimers(POLL_INTERVAL_MS)
    expect(result.current.phase.kind).toBe('unavailable')

    await advanceTimers(POLL_INTERVAL_MS)
    const recovered = requireBoard(result.current.phase)
    expect(recovered.preparing).toEqual(['RO-000042'])
    expect(recovered.ready).toEqual([])
    expect(recovered.warning).toBe(false)
    expect(recovered.announcements).toEqual([])
    expect(recovered.authorizationGeneration).toBe(0)
  })

  it('shows unavailable for an initial network rejection and recovers on the next 2s poll (AC-106)', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('ECONNREFUSED 10.0.0.5'))
      .mockResolvedValueOnce(jsonResponse(boardPayload({
        preparing: ['RO-000077'],
        cursor: CURSOR_2,
      })))

    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    await flush()
    expect(result.current.phase.kind).toBe('unavailable')
    expect('ready' in result.current.phase).toBe(false)
    expect('preparing' in result.current.phase).toBe(false)

    await advanceTimers(POLL_INTERVAL_MS)
    const recovered = requireBoard(result.current.phase)
    expect(recovered.preparing).toEqual(['RO-000077'])
    expect(recovered.ready).toEqual([])
    expect(recovered.warning).toBe(false)
  })

  it('keeps a warned board until exactly 29,999 ms and clears at 30,000 ms while failures never extend the deadline (AC-057, AC-106)', async () => {
    let call = 0
    fetchMock.mockImplementation(async () => {
      call += 1
      if (call === 1) return jsonResponse(boardPayload({ ready: ['RO-000042'], cursor: CURSOR_1 }))
      if (call % 3 === 0) throw new Error('network down')
      if (call % 3 === 1) return refusalResponse(503)
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'cache-control': 'private, no-store' }),
        json: async () => {
          throw new SyntaxError('malformed json')
        },
        text: async () => '<html>bad gateway</html>',
      } as unknown as Response
    })

    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    await flush()
    const initial = requireBoard(result.current.phase)
    const confirmedAt = initial.confirmedAt
    expect(initial.ready).toEqual(['RO-000042'])
    expect(confirmedAt).toBe(Date.now())

    // Failed polls at 2s, 4s, ... 28s warn but keep the confirmed board.
    for (let step = 0; step < 14; step += 1) {
      await advanceTimers(POLL_INTERVAL_MS)
    }
    await advanceTimers(FRESHNESS_DEADLINE_MS - 14 * POLL_INTERVAL_MS - 1)
    expect(Date.now() - confirmedAt).toBe(FRESHNESS_DEADLINE_MS - 1)

    const stillFresh = requireBoard(result.current.phase)
    expect(stillFresh.ready).toEqual(['RO-000042'])
    expect(stillFresh.warning).toBe(true)
    expect(stillFresh.announcements).toEqual([])
    expect(stillFresh.confirmedAt).toBe(confirmedAt)

    await advanceTimers(1)
    expect(Date.now() - confirmedAt).toBe(FRESHNESS_DEADLINE_MS)
    expect(result.current.phase.kind).toBe('reconnecting')
    expect('ready' in result.current.phase).toBe(false)
    expect('preparing' in result.current.phase).toBe(false)
  })

  it('silently baselines after the 30s cutoff without a cursor and surfaces announcements once continuity returns (AC-058)', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(boardPayload({
      ready: ['RO-000042'],
      cursor: CURSOR_1,
    })))
    fetchMock.mockImplementation(async () => refusalResponse(503))

    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    await flush()
    const initial = requireBoard(result.current.phase)
    expect(initial.ready).toEqual(['RO-000042'])

    for (let step = 0; step < 15; step += 1) {
      await advanceTimers(POLL_INTERVAL_MS)
    }
    expect(result.current.phase.kind).toBe('reconnecting')

    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => jsonResponse(boardPayload({
      ready: ['RO-000055'],
      announcements: ['RO-000055'],
      cursor: CURSOR_2,
    })))

    await advanceTimers(POLL_INTERVAL_MS)
    const baselineCall = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit | undefined] | undefined
    expect(baselineCall !== undefined).toBe(true)
    const baselineCursorHeader = headerOf(baselineCall?.[1], 'x-customer-display-cursor')
    expect(baselineCursorHeader === null || baselineCursorHeader === undefined).toBe(true)
    const baseline = requireBoard(result.current.phase)
    expect(baseline.ready).toEqual(['RO-000055'])
    expect(baseline.announcements).toEqual([])
    expect(baseline.cursor === CURSOR_2).toBe(true)

    // The following poll carries the new continuity cursor and surfaces genuine announcements.
    await advanceTimers(POLL_INTERVAL_MS)
    const continuationCall = fetchMock.mock.calls[1] as [RequestInfo | URL, RequestInit | undefined] | undefined
    expect(continuationCall !== undefined).toBe(true)
    const continuationCursorHeader = headerOf(continuationCall?.[1], 'x-customer-display-cursor')
    expect(continuationCursorHeader === CURSOR_2).toBe(true)
    const announced = requireBoard(result.current.phase)
    expect(announced.ready).toEqual(['RO-000055'])
    expect(announced.announcements).toEqual(['RO-000055'])
  })

  it('discards an older response that arrives after a newer accepted snapshot (AC-107)', async () => {
    type PendingRequest = {
      resolve: (value: Response) => void
      init?: RequestInit
    }
    const requests: PendingRequest[] = []
    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>(resolve => {
        requests.push({ resolve, init })
      }))

    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    await flush()
    expect(requests.length).toBe(1)
    requests[0]?.resolve(jsonResponse(boardPayload({ ready: ['RO-000042'], cursor: CURSOR_1 })))
    await flush()
    const earlier = requireBoard(result.current.phase)
    expect(earlier.ready).toEqual(['RO-000042'])
    const earlierConfirmedAt = earlier.confirmedAt
    const earlierVersion = earlier.snapshotVersion

    // Next poll stalls past REQUEST_TIMEOUT_MS; the mock ignores AbortSignal.
    await advanceTimers(POLL_INTERVAL_MS)
    expect(requests.length).toBe(2)
    const stalled = requests[1]
    if (!stalled) throw new Error('Missing stalled request')
    expect(stalled.init?.signal?.aborted).toBe(false)

    await advanceTimers(REQUEST_TIMEOUT_MS)
    expect(stalled.init?.signal?.aborted).toBe(true)
    const warned = requireBoard(result.current.phase)
    expect(warned.warning).toBe(true)
    expect(warned.ready).toEqual(['RO-000042'])

    // Ensure a fresh request is running after the timeout.
    if (requests.length === 2) await advanceTimers(POLL_INTERVAL_MS)
    const latest = requests[requests.length - 1]
    if (!latest) throw new Error('Missing newer request')
    expect(latest === stalled).toBe(false)
    latest.resolve(jsonResponse(boardPayload({ ready: ['RO-000088'], cursor: CURSOR_3 })))
    await flush()

    const newer = requireBoard(result.current.phase)
    expect(newer.ready).toEqual(['RO-000088'])
    expect(newer.warning).toBe(false)
    expect(newer.snapshotVersion > earlierVersion).toBe(true)
    expect(newer.confirmedAt >= earlierConfirmedAt).toBe(true)
    const newerConfirmedAt = newer.confirmedAt
    const newerVersion = newer.snapshotVersion

    // The stalled older response resolves late and must be discarded entirely.
    stalled.resolve(jsonResponse(boardPayload({
      ready: ['RO-000042'],
      announcements: ['RO-000042'],
      cursor: CURSOR_2,
    })))
    await flush()
    const retained = requireBoard(result.current.phase)
    expect(retained.ready).toEqual(['RO-000088'])
    expect(retained.announcements).toEqual([])
    expect(retained.confirmedAt).toBe(newerConfirmedAt)
    expect(retained.snapshotVersion).toBe(newerVersion)
  })

  it.each(['visibilitychange', 'focus', 'pageshow', 'online'] as const)(
    'clears a stale board immediately on %s after browser suspension past the deadline and fetches without a cursor (AC-110)',
    async (eventType) => {
      const pending = deferred<Response>()
      fetchMock
        .mockResolvedValueOnce(jsonResponse(boardPayload({ ready: ['RO-000042'], cursor: CURSOR_1 })))
        .mockImplementation(() => pending.promise)

      const { result } = renderHook(() => useCustomerDisplaySnapshot())
      await flush()
      expect(requireBoard(result.current.phase).ready).toEqual(['RO-000042'])
      const callsBeforeResume = fetchMock.mock.calls.length

      jest.setSystemTime(Date.now() + 45000)
      await act(async () => {
        if (eventType === 'visibilitychange') {
          document.dispatchEvent(new Event('visibilitychange'))
        } else {
          window.dispatchEvent(new Event(eventType))
        }
        await Promise.resolve()
      })

      // Stale numbers clear synchronously before the resumed fetch resolves.
      expect(result.current.phase.kind).toBe('reconnecting')
      expect(fetchMock.mock.calls.length > callsBeforeResume).toBe(true)
      const resumedCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as
        | [RequestInfo | URL, RequestInit | undefined]
        | undefined
      const resumedCursorHeader = headerOf(resumedCall?.[1], 'x-customer-display-cursor')
      expect(resumedCursorHeader === null || resumedCursorHeader === undefined).toBe(true)

      pending.resolve(jsonResponse(boardPayload({
        ready: ['RO-000088'],
        announcements: ['RO-000088'],
        cursor: CURSOR_2,
      })))
      await flush()
      const resumed = requireBoard(result.current.phase)
      expect(resumed.ready).toEqual(['RO-000088'])
      expect(resumed.announcements).toEqual([])
      expect(resumed.warning).toBe(false)
    },
  )

  it('clears a confirmed board immediately on a later 401, flags revocation and stops polling while unpaired (AC-027, AC-060)', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(boardPayload({ ready: ['RO-000042'], cursor: CURSOR_1 })))
      .mockResolvedValueOnce(refusalResponse(401))

    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    await flush()
    expect(requireBoard(result.current.phase).ready).toEqual(['RO-000042'])

    await advanceTimers(POLL_INTERVAL_MS)
    const pairing = requirePairing(result.current.phase)
    expect(pairing.revoked).toBe(true)
    expect(pairing.authorizationGeneration).toBe(1)
    expect('ready' in pairing).toBe(false)
    expect('preparing' in pairing).toBe(false)
    const callsAtRefusal = fetchMock.mock.calls.length
    expect(callsAtRefusal).toBe(2)

    await advanceTimers(POLL_INTERVAL_MS * 6)
    expect(fetchMock.mock.calls.length).toBe(callsAtRefusal)
  })

  it('starts in pairing with revoked false on an initial 401 and never polls while unpaired (AC-027)', async () => {
    fetchMock.mockImplementation(async () => refusalResponse(401))
    const { result } = renderHook(() => useCustomerDisplaySnapshot())
    await flush()
    const pairing = requirePairing(result.current.phase)
    expect(pairing.revoked).toBe(false)
    expect(pairing.authorizationGeneration).toBe(1)
    const callsAtRefusal = fetchMock.mock.calls.length
    expect(callsAtRefusal).toBe(1)

    await advanceTimers(POLL_INTERVAL_MS * 5)
    expect(fetchMock.mock.calls.length).toBe(callsAtRefusal)
  })
})

describe('ConnectionState (AC-117)', () => {
  const states: readonly ConnectionStateKind[] = [
    'loading',
    'empty',
    'reconnecting',
    'unavailable',
    'revoked',
    'warning',
  ]
  const expectedRole: Record<ConnectionStateKind, 'status' | 'alert'> = {
    loading: 'status',
    empty: 'status',
    reconnecting: 'alert',
    unavailable: 'alert',
    revoked: 'alert',
    warning: 'alert',
  }
  const messageKey: Record<ConnectionStateKind, string> = {
    loading: 'loading',
    empty: 'empty',
    reconnecting: 'reconnecting',
    unavailable: 'unavailable',
    revoked: 'revoked',
    // ConnectionState intentionally maps the warning state to the reconnecting copy.
    warning: 'reconnecting',
  }
  const messages: Record<AppLocale, Record<string, string>> = {
    ar: arRestaurant.customerDisplay.guest as Record<string, string>,
    en: enRestaurant.customerDisplay.guest as Record<string, string>,
  }

  afterEach(() => {
    cleanup()
  })

  it.each(['ar', 'en'] as const)(
    'renders each state with the correct role and translated neutral text without codes or order numbers (%s)',
    (locale) => {
      for (const state of states) {
        const { container, unmount } = renderWithIntl(<ConnectionState state={state} />, { locale })
        const element = container.querySelector(`[role="${expectedRole[state]}"]`)
        expect(element !== null).toBe(true)
        const text = element?.textContent ?? ''
        const expected = messages[locale][messageKey[state]]
        expect(expected !== undefined && expected.length > 0).toBe(true)
        expect(text).toBe(expected)
        expect(text.includes('CUSTOMER_DISPLAY_')).toBe(false)
        expect(/RO-\d+/.test(text)).toBe(false)
        unmount()
      }
    },
  )

  it('provides distinct Arabic and English copy for every state and distinct states where defined', () => {
    const arTexts: string[] = []
    const enTexts: string[] = []
    for (const state of states) {
      const ar = renderWithIntl(<ConnectionState state={state} />, { locale: 'ar' })
      const arText = ar.container.querySelector(`[role="${expectedRole[state]}"]`)?.textContent ?? ''
      ar.unmount()
      const en = renderWithIntl(<ConnectionState state={state} />, { locale: 'en' })
      const enText = en.container.querySelector(`[role="${expectedRole[state]}"]`)?.textContent ?? ''
      en.unmount()
      expect(arText.length > 0 && enText.length > 0).toBe(true)
      expect(arText === enText).toBe(false)
      arTexts.push(arText)
      enTexts.push(enText)
    }
    expect(new Set(arTexts).size >= 5).toBe(true)
    expect(new Set(enTexts).size >= 5).toBe(true)
    // Warning shares the reconnecting sentence by design; its role stays alert.
    expect(enTexts[5] === enTexts[2]).toBe(true)
  })
})

describe('register recovery order number rendering (T078, T084)', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  it('OfflineQueue renders only validated accepted RO order numbers in LTR isolation', () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch
    const actions = [
      {
        actionId: 'accepted',
        clientOrderId: 'client-order-1',
        state: 'confirmed',
        operation: 'service.remove',
        capturedAt: '2026-12-14T00:00:00Z',
        orderNo: 'RO-000042',
      },
      {
        actionId: 'provisional',
        clientOrderId: 'client-order-2',
        state: 'confirmed',
        operation: 'service.remove',
        capturedAt: '2026-12-14T00:00:00Z',
        orderNo: 'HOLD-0042',
      },
      {
        actionId: 'unconfirmed',
        clientOrderId: 'client-order-3',
        state: 'queued',
        operation: 'line.add',
        capturedAt: '2026-12-14T00:00:00Z',
        orderNo: 'RO-000043',
      },
    ]
    const { container } = renderWithIntl(
      <OfflineQueue locale="en" actions={actions} retry={async () => {}} />,
      { locale: 'en' },
    )

    const accepted = screen.getByText('RO-000042')
    expect(accepted.tagName).toBe('BDI')
    expect(accepted.getAttribute('dir')).toBe('ltr')
    expect(screen.queryByText('HOLD-0042')).toBeNull()
    expect(screen.queryByText('RO-000043')).toBeNull()
    expect((container.textContent ?? '').includes('HOLD-0042')).toBe(false)
    expect((container.textContent ?? '').includes('RO-000043')).toBe(false)
  })

  it('OfflineReview renders validated accepted RO order numbers in LTR isolation and hides provisional refs', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({
      results: [{
        id: 'case',
        actionId: 'action',
        revision: 1,
        reasonCode: 'CHANGED',
        decisions: [],
        original: { orderNo: 'RO-000042' },
        confirmed: { orderNo: 'HOLD-0042' },
      }],
    })) as unknown as typeof fetch

    renderWithIntl(<OfflineReview branchId="branch" locale="en" />, { locale: 'en' })
    fireEvent.click(screen.getByText('Review orders'))

    const accepted = await screen.findByText('RO-000042')
    expect(accepted.tagName).toBe('BDI')
    expect(accepted.getAttribute('dir')).toBe('ltr')
    expect(screen.queryByText('HOLD-0042')).toBeNull()
    expect(screen.getByText('Confirmed')).toBeTruthy()
  })
})
