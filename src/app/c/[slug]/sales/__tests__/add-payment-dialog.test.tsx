/**
 * The collection of a payment on the list of the sales (fix round 2, browser
 * QA).
 *
 * It was a plain div: it had no role, it never took the focus and Escape did
 * nothing. It is a dialog of ui-sdk now, like the other dialogs of the screen,
 * and nothing dismisses it while the payment is being sent. Every control of
 * the dialog is a target of 44 by 44 px on the phone and on the tablet.
 */

import * as React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { usePaginatedData } from '@/hooks'
import type { RealtimeRefreshContext } from '@/hooks/useRealtimeData'
import { renderWithIntl } from '@/test-utils/intl'
import SalesPage from '../page'

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return {
    useRouter: () => router,
    usePathname: () => '/c/test-shop/sales',
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({ slug: 'test-shop' }),
  }
})

const PENDING_SALE = {
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  subtotal: '12.000',
  discountAmount: '0',
  taxAmount: '0',
  total: '12.000',
  paidAmount: '0',
  balanceDue: '12.000',
  status: 'pending',
  isReturn: false,
  paymentMethod: 'cash',
  paymentMethods: ['cash'],
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'none',
  linkedReturns: [],
  items: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: jest.fn(() => ({
    data: [PENDING_SALE],
    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
    isConnected: false,
  })),
  useDateFormat: () => ({
    fDate: (value: string) => value,
    fDateTime: (value: string) => value,
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

const mockRealtimeReads = new Set<(context?: RealtimeRefreshContext) => void>()

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (refresh: (context?: RealtimeRefreshContext) => void) => {
    mockRealtimeReads.add(refresh)
    return { isRealtime: false }
  },
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({ exportData: jest.fn(), isExporting: false }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'test-shop', businessType: 'retail', currency: 'KWD' }),
  useCompanyOptional: () => ({ tenantSlug: 'test-shop', businessType: 'retail', currency: 'KWD' }),
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/pos', () => ({
  SalesDashboard: () => null,
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

function answer(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

/** The answers of the reads the collection does when it opens. */
function readsOf(url: string) {
  if (url.includes('/credit')) return Promise.resolve(answer({ balance: '5.000' }))
  return Promise.resolve(answer({
    payments: [],
    totalPaid: '0',
    balanceDue: '12.000',
    scope: { partial: false },
  }))
}

async function openTheCollection(user: ReturnType<typeof userEvent.setup>) {
  const opener = await screen.findByRole('button', { name: 'Add payment to sale INV-000016' })
  await user.click(opener)
  return await screen.findByRole('dialog')
}

/**
 * The smallest height and width a control asks for at a width of the screen.
 * jsdom has no layout, so the class contract is read: a class without a prefix
 * always applies, `xl:` applies from 1280px and `max-xl:` below it.
 */
function minimumAt(element: HTMLElement, width: number) {
  let height = 0
  let minWidth = 0
  for (const name of (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)) {
    const colon = name.indexOf(':')
    const prefix = colon === -1 ? '' : name.slice(0, colon)
    const base = colon === -1 ? name : name.slice(colon + 1)
    const applies =
      prefix === '' ||
      (prefix === 'xl' && width >= 1280) ||
      (prefix === 'max-xl' && width < 1280)
    if (!applies) continue
    const h = /^min-h-\[(\d+(?:\.\d+)?)px\]$/.exec(base)
    if (h) height = Math.max(height, Number(h[1]))
    const w = /^min-w-\[(\d+(?:\.\d+)?)px\]$/.exec(base)
    if (w) minWidth = Math.max(minWidth, Number(w[1]))
  }
  return { height, minWidth }
}

describe('the collection of a payment on the list of the sales', () => {
  it('is a dialog and takes the focus when it opens', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const dialog = await openTheCollection(user)

    expect(dialog).toBeInTheDocument()
    // The focus sits inside the dialog, not on the page behind it.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  })

  it('closes when Escape is pressed', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('never closes while the payment is being sent', async () => {
    const user = userEvent.setup()
    let release!: () => void
    const sent = new Promise<void>((resolve) => { release = resolve })
    let posted = false
    global.fetch = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted = true
        return sent.then(() => answer({}))
      }
      return readsOf(url)
    }) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const dialog = await openTheCollection(user)

    await user.click(screen.getByRole('button', { name: /^Add Payment - / }))
    await waitFor(() => expect(posted).toBe(true))

    // Escape, a press outside and the buttons that close: none of them
    // dismisses a payment that is in flight.
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]')
    await user.click(backdrop ?? document.body)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()

    await act(async () => { release() })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(dialog).not.toBeInTheDocument()
  })

  it('rounds the payment amount up to the next note of the currency', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)

    // The balance is 12.000 KWD: already a multiple of 1, and rounds up to 15 with step 5.
    await user.click(screen.getByRole('button', { name: 'Round to 1 KWD' }))
    expect(screen.getByRole('spinbutton')).toHaveValue(12)

    await user.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(screen.getByRole('spinbutton')).toHaveValue(15)
  })

  it('rounds only the cash remaining after using customer credit', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)
    const cash = screen.getByRole('spinbutton')
    await user.click(await screen.findByRole('button', { name: 'Use Credit' }))

    await user.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(cash).toHaveValue(10)
    await user.click(screen.getByRole('button', { name: 'Round to 1 KWD' }))
    expect(cash).toHaveValue(7)
  })

  it('gives every control a target of 44 by 44 px on a phone and on a tablet', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string) => readsOf(url)) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const dialog = await openTheCollection(user)

    // The controls that only appear with a credit and with an overpayment are
    // part of the sweep too.
    await user.click(screen.getByRole('button', { name: 'Use Credit' }))
    await user.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(screen.getByRole('button', { name: 'Add to Credit' })).toBeInTheDocument()

    for (const width of [390, 820, 1024]) {
      const tooSmall = Array.from(dialog.querySelectorAll('button'))
        .map((control) => ({ control, ...minimumAt(control as HTMLElement, width) }))
        .filter(({ height, minWidth }) => height < 44 || minWidth < 44)
        .map(({ control, height, minWidth }) => `${control.textContent?.trim() || control.getAttribute('aria-label')}: ${height} x ${minWidth} at ${width}px`)
      expect(tooSmall).toEqual([])
    }
  })

  it('tells the cashier to open a shift when the collection is refused for want of one', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Promise.resolve({
          ok: false,
          status: 400,
          json: async () => ({
            error: 'A cash collection needs an open shift: open a shift before you collect',
            code: 'OPEN_SHIFT_REQUIRED',
          }),
        } as unknown as Response)
      }
      return readsOf(url)
    }) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    await openTheCollection(user)
    await user.click(screen.getByRole('button', { name: /^Add Payment - / }))

    expect(
      await screen.findByText(
        'This operation needs an open shift. Open a shift, then try again.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('Failed to add payment')).not.toBeInTheDocument()
  })
})

describe('refreshing the sales list after a recorded payment', () => {
  const originalFetch = global.fetch
  const mockedReader = jest.mocked(usePaginatedData)
  const regularFixture = mockedReader.getMockImplementation()!
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    mockRealtimeReads.clear()
    mockedReader.mockImplementation(jest.requireActual('@/hooks/usePaginatedData').usePaginatedData)
    jest.useFakeTimers({ doNotFake: ['performance'] })
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    mockedReader.mockImplementation(regularFixture)
    errorSpy.mockRestore()
    global.fetch = originalFetch
    jest.useRealTimers()
  })

  it('keeps a stale sale unavailable and retries only the list until a valid read arrives', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    const paidSale = { ...PENDING_SALE, status: 'completed', paidAmount: '12.000', balanceDue: '0.000' }
    const listAnswer = (data: unknown[]) =>
      answer({ data, pagination: { page: 1, pageSize: 25, total: data.length, totalPages: 1 } })
    const salesReads: Array<{
      signal?: AbortSignal | null
      startedAt: number
      release: (response: Response) => void
    }> = []
    let posts = 0
    const request = jest.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        expect(url).toBe('/api/sales/sale-2/payments')
        posts += 1
        return answer({ success: true })
      }
      if (url.startsWith('/api/sales?')) {
        if (posts === 0) return listAnswer([PENDING_SALE])
        if (new URL(url, 'https://fixture.example.test').searchParams.get('status') === 'pending') {
          return listAnswer([])
        }
        return new Promise<Response>((release) => {
          salesReads.push({ release, signal: options?.signal, startedAt: Date.now() })
        })
      }
      return readsOf(url)
    })
    global.fetch = request as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const collection = await openTheCollection(user)
    await user.click(screen.getByRole('button', { name: /^Add Payment - / }))
    expect(posts).toBe(1)
    expect(salesReads).toHaveLength(1)
    const deadline = salesReads[0].startedAt + 60_000
    await act(async () => { await jest.advanceTimersByTimeAsync(deadline - Date.now() - 1) })
    expect(salesReads).toHaveLength(3)
    expect(salesReads.slice(0, 2).every(({ signal }) => signal?.aborted)).toBe(true)
    expect(collection).toBeVisible()

    await act(async () => { await jest.advanceTimersByTimeAsync(1) })
    expect(salesReads[2].signal?.aborted).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const staleAction = () => screen.getByRole('button', { name: 'Add payment to sale INV-000016' })
    const retry = () => screen.getByRole('button', { name: 'Retry list refresh' })
    const staleNotice = () => screen.getByRole('alert')
    expect(staleNotice()).toHaveTextContent(/payment was recorded.*sales list could not refresh/i)
    expect(staleAction()).toBeDisabled()
    await user.click(staleAction())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(500)
      for (const refresh of mockRealtimeReads) refresh({ source: 'poll', fresh: false })
    })
    expect(salesReads).toHaveLength(4)
    expect(staleNotice()).toBeVisible()
    expect(staleAction()).toBeDisabled()

    const beforeRetry = request.mock.calls.length
    await user.click(retry())
    const retryRequests = request.mock.calls.slice(beforeRetry)
    expect(retryRequests).toHaveLength(1)
    expect(retryRequests[0][0]).toMatch(/^\/api\/sales\?/)
    expect(retryRequests[0][1]?.method ?? 'GET').toBe('GET')
    expect(salesReads).toHaveLength(5)
    expect(salesReads[3].signal?.aborted).toBe(true)
    expect(staleNotice()).toBeVisible()
    expect(staleAction()).toBeDisabled()

    await act(async () => { salesReads[4].release(answer({ unexpected: true })) })
    expect(staleNotice()).toBeVisible()
    expect(staleAction()).toBeDisabled()

    await user.click(retry())
    expect(salesReads).toHaveLength(6)
    await act(async () => { salesReads[5].release(listAnswer([paidSale])) })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add payment to sale INV-000016' })).not.toBeInTheDocument()

    await act(async () => { salesReads[3].release(listAnswer([PENDING_SALE])) })
    expect(screen.queryByRole('button', { name: 'Add payment to sale INV-000016' })).not.toBeInTheDocument()
    expect(posts).toBe(1)
  })

  it.each(['transport', 'JSON body'] as const)(
    'lets the same sale reopen after its payment details %s stalls',
    async (mode) => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const sale = { ...PENDING_SALE, subtotal: '30.000', total: '30.000', balanceDue: '30.000' }
      const stale = { payments: [], totalPaid: '0.000', balanceDue: '30.000', scope: { partial: false } }
      const fresh = { ...stale, totalPaid: '10.000', balanceDue: '20.000' }
      let releaseStale!: () => void
      const staleGate = new Promise<void>((resolve) => { releaseStale = resolve })
      const detailRead = jest.fn()
      const staleBodyRead = jest.fn()

      global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
        if (url === '/api/sales/sale-2/payments' && options?.method !== 'POST') {
          detailRead()
          if (detailRead.mock.calls.length > 1) return answer(fresh)
          if (mode === 'transport') {
            await staleGate
            return answer(stale)
          }
          return {
            ...answer(stale),
            json: async () => {
              staleBodyRead()
              await staleGate
              return stale
            },
          }
        }
        if (url.startsWith('/api/sales?')) {
          return answer({ data: [sale], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 } })
        }
        if (url === '/api/customers/cust-1/credit') return answer({ balance: '0.000' })
        throw new Error('Unexpected fixture request: ' + url)
      }) as unknown as typeof fetch

      renderWithIntl(<SalesPage />)
      const opener = await screen.findByRole('button', { name: 'Add payment to sale INV-000016' })
      await user.click(opener)
      expect(detailRead).toHaveBeenCalledTimes(1)
      if (mode === 'JSON body') expect(staleBodyRead).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      // Bound the probe without prescribing the duration of the request timeout.
      await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
      await user.click(opener)

      expect(detailRead).toHaveBeenCalledTimes(2)
      expect(await screen.findByRole('dialog')).toBeVisible()
      expect(screen.getByRole('spinbutton')).toHaveValue(20)
      await act(async () => { releaseStale() })
      expect(screen.getByRole('spinbutton')).toHaveValue(20)
    },
  )

  it('does not let a late payment detail response restore submission while the paid sale is stale', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    const sale = { ...PENDING_SALE, subtotal: '30.000', total: '30.000', balanceDue: '30.000' }
    const details = answer({ payments: [], totalPaid: '0.000', balanceDue: '30.000', scope: { partial: false } })
    const detailReaders: Array<(response: Response) => void> = []
    const refreshSignals: Array<AbortSignal | null | undefined> = []
    const postedAmounts: number[] = []
    let refreshStartedAt: number | undefined
    global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/sales/sale-2/payments') {
        if (options?.method === 'POST') {
          postedAmounts.push(JSON.parse(String(options.body)).amount)
          return answer({ success: true })
        }
        return new Promise<Response>((resolve) => { detailReaders.push(resolve) })
      }
      if (url.startsWith('/api/sales?')) {
        const pendingOnly = new URL(url, 'https://fixture.example.test').searchParams.get('status') === 'pending'
        if (postedAmounts.length > 0 && !pendingOnly) {
          refreshStartedAt ??= Date.now()
          refreshSignals.push(options?.signal)
          return new Promise<Response>(() => {})
        }
        return answer({ data: [sale], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 } })
      }
      if (url === '/api/customers/cust-1/credit') return answer({ balance: '0.000' })
      throw new Error('Unexpected fixture request: ' + url)
    }) as unknown as typeof fetch

    renderWithIntl(<SalesPage />)
    const opener = await screen.findByRole('button', { name: 'Add payment to sale INV-000016' })
    await user.click(opener)
    await user.click(opener)
    expect(detailReaders.length).toBeGreaterThanOrEqual(1)

    await act(async () => { detailReaders[0](details) })
    const amount = await screen.findByRole('spinbutton')
    expect(amount).toHaveValue(30)
    await user.clear(amount)
    await user.type(amount, '10')
    await user.click(screen.getByRole('button', { name: /^Add Payment - / }))
    expect(postedAmounts).toEqual([10])
    expect(refreshSignals).toHaveLength(1)
    expect(refreshStartedAt).toBeDefined()

    await act(async () => { await jest.advanceTimersByTimeAsync(refreshStartedAt! + 60_000 - Date.now()) })
    expect(refreshSignals).toHaveLength(3)
    expect(refreshSignals.every((signal) => signal?.aborted)).toBe(true)
    expect(errorSpy).toHaveBeenCalledWith('Error fetching paginated data:', expect.objectContaining({
      message: 'Request timed out',
    }))
    expect(screen.getByRole('alert')).toHaveTextContent(/payment was recorded.*sales list could not refresh/i)
    expect(opener).toBeDisabled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // An implementation may coalesce the opens. If it does issue a second
    // request, its old balance must not restore a usable submission action.
    await act(async () => {
      for (const resolve of detailReaders.slice(1)) resolve(answer({
        payments: [], totalPaid: '0.000', balanceDue: '30.000', scope: { partial: false },
      }))
    })
    expect(screen.getByRole('alert')).toBeVisible()
    expect(postedAmounts).toEqual([10])
    const staleSubmit = screen.queryByRole('button', { name: /^Add Payment - / })
    expect(staleSubmit?.matches(':enabled') ?? false).toBe(false)
  })
})
