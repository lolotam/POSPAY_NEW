/**
 * The daily summary of the POS.
 *
 * The screen reads the closed shifts of a day, so the date and the branch of
 * the header are part of the request. The money it shows uses the same
 * convention as the register: the code of the currency, not its symbol.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

const mockSummarySubscription=jest.fn()
jest.mock('@/hooks/useRealtimeData', () => {
  const { useEffect, useRef } = jest.requireActual('react')
  return {
    // The real hook reads the data of the surface once, when it mounts, and it
    // keeps the last callback in a ref: a new callback does not start another
    // read. The mock behaves the same way, so a page that stops reading the
    // summary of the chosen date fails the test below.
    useRealtimeData: (fetchFn: () => void,options:object) => {
      mockSummarySubscription(options)
      const read = useRef(fetchFn)
      useEffect(() => {
        read.current = fetchFn
      })
      useEffect(() => {
        read.current()
      }, [])
      return { refresh: jest.fn(), isRealtime: false, isConnected: false }
    },
  }
})

import DailySummaryPage from '../page'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const SUMMARY = {
  date: '2026-12-05',
  totalShifts: 1,
  summary: {
    totalSales: '12.500',
    totalReturns: '0.000',
    netSales: '12.500',
    totalTransactions: 3,
    totalVariance: '0.500',
  },
  paymentMethodBreakdown: [
    {
      paymentMethod: 'cash',
      openingAmount: '0.000',
      expectedAmount: '12.000',
      actualAmount: '12.500',
      variance: '0.500',
    },
  ],
  shifts: [
    {
      id: 'shift-1',
      entryNumber: 'POS-OPEN-1',
      posProfile: { id: 'p-1', name: 'Main' },
      user: { id: 'u-1', name: 'Amina' },
      openingTime: '2026-12-05T08:00:00.000Z',
      closingTime: '2026-12-05T16:00:00.000Z',
      totalSales: '12.500',
      totalReturns: '0.000',
      netSales: '12.500',
      totalTransactions: 3,
      status: 'submitted',
      reconciliation: [
        {
          paymentMethod: 'cash',
          openingAmount: '0.000',
          expectedAmount: '12.000',
          actualAmount: '12.500',
          variance: '0.500',
        },
      ],
    },
  ],
}

describe('DailySummaryPage', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    Element.prototype.scrollIntoView = jest.fn()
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => SUMMARY,
    }) as Response)
    localStorage.clear()
  })

  it('subscribes to authorized restaurant withdrawals without losing either shift event',async()=>{
    renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><DailySummaryPage/></CompanyContextProvider>)
    await waitFor(()=>expect(mockSummarySubscription).toHaveBeenCalledWith(expect.objectContaining({
      entityType:expect.arrayContaining(['restaurant-order','pos-shift','pos-closing']),
      reconcile:true,
    })))
  })
  it('gives the date field the shared input marker and the 44px responsive minima', async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const date = await screen.findByLabelText('Summary date')
    expect(date).toHaveAttribute('data-pospay-input')
    expect(date).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')

    // The Arabic caption names the same field.
    screen.getByText('Summary date')
  })

  it('keeps the selected branch and the new date in the outgoing summary request', async () => {
    // The branch of the header is part of the request of the summary.
    localStorage.setItem('pospay.branch.tenant-branch', 'branch-1')

    renderWithIntl(
      <CompanyContextProvider value={{ ...KWD_COMPANY, tenantId: 'tenant-branch' }}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const date = await screen.findByLabelText('Summary date')
    fireEvent.change(date, { target: { value: '2026-12-06' } })

    await waitFor(() => {
      const calls = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/pos-daily-summary'))
      // The new date travels with the branch of the header.
      expect(calls.some((url) => url.includes('date=2026-12-06') && url.includes('branchId=branch-1'))).toBe(true)
    })
  })
})

describe('DailySummaryPage breadcrumb and currency', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    Element.prototype.scrollIntoView = jest.fn()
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => SUMMARY }) as Response)
    localStorage.clear()
  })

  it('names the breadcrumb of the module in the language of the screen', async () => {
    const { unmount } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    const link = await screen.findByRole('link', { name: 'المبيعات' })
    expect(link).toHaveAttribute('href', '/c/test-shop/selling')
    unmount()

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByRole('link', { name: 'Selling' })).toHaveAttribute(
      'href',
      '/c/test-shop/selling',
    )
  })

  it('shows the currency of the summary as the code of the currency, like the register does', async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The symbol of the dinar never appears in the summary.
    expect((await screen.findAllByText('KWD 12.500')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/د\.ك/)).toBeNull()

    // The variance keeps its sign and its three decimals.
    expect(screen.getAllByText('+KWD 0.500').length).toBeGreaterThan(0)
  })

  it('shows a negative variance with the sign of the currency code', async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ...SUMMARY,
        summary: { ...SUMMARY.summary, totalVariance: '-0.250' },
      }),
    }) as Response)

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('KWD -0.250')).toBeInTheDocument()
  })

  it('shows the expanded reconciliation rows of a shift with the code of the currency', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await screen.findAllByText('KWD 12.500')

    await user.click(screen.getByRole('button', { name: /POS-OPEN-1/ }))

    await waitFor(() => {
      expect(screen.getAllByText('KWD 12.500').length).toBeGreaterThan(1)
    })
    expect(screen.queryByText(/د\.ك/)).toBeNull()
  })

  it.each([
    { locale: 'en', deliveryFees: '1.250', label: 'Net delivery fees' },
    { locale: 'en', deliveryFees: '0.000', label: 'Net delivery fees' },
    { locale: 'en', deliveryFees: '-0.750', label: 'Net delivery fees' },
    { locale: 'ar', deliveryFees: '-0.750', label: 'صافي رسوم التوصيل' },
  ] as const)('shows net delivery fees of $deliveryFees in $locale', async ({ locale, deliveryFees, label }) => {
    fetchMock.mockImplementation(async () => ({
      ok: true, status: 200,
      json: async () => ({ ...SUMMARY, summary: { ...SUMMARY.summary, deliveryFees } }),
    }) as Response)
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}><DailySummaryPage /></CompanyContextProvider>,
      { locale },
    )
    const feeRow = await screen.findByText(label)
    expect(feeRow.querySelector('bdi')).toHaveTextContent(`KWD ${deliveryFees}`)
  })

  it('omits the delivery fee row when the summary has no deliveryFees field', async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}><DailySummaryPage /></CompanyContextProvider>,
      { locale: 'en' },
    )
    await screen.findAllByText('KWD 12.500')
    expect(screen.queryByText('Net delivery fees')).not.toBeInTheDocument()
  })

  it('formats SAR at two decimal places', async () => {
    renderWithIntl(
      <CompanyContextProvider value={{ ...KWD_COMPANY, currency: 'SAR' }}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    expect((await screen.findAllByText('SAR 12.50')).length).toBeGreaterThan(0)
  })

  it('shows the Arabic breadcrumb and the currency code', async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect((await screen.findAllByText('KWD 12.500')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/د\.ك/)).toBeNull()
    expect(screen.getByRole('link', { name: 'المبيعات' })).toHaveAttribute('href', '/c/test-shop/selling')
  })
})

/**
 * A summary of a day where every amount is the same, so the screen tells the
 * day it shows.
 */
function summaryFor(date: string, amount: string) {
  return {
    date,
    totalShifts: 1,
    summary: {
      totalSales: amount,
      totalReturns: '0.000',
      netSales: amount,
      totalTransactions: 3,
      totalVariance: '0.000',
    },
    paymentMethodBreakdown: [
      {
        paymentMethod: 'cash',
        openingAmount: '0.000',
        expectedAmount: amount,
        actualAmount: amount,
        variance: '0.000',
      },
    ],
    shifts: [
      {
        id: `shift-${date}`,
        entryNumber: `POS-OPEN-${date}`,
        posProfile: { id: 'p-1', name: 'Main' },
        user: { id: 'u-1', name: 'Amina' },
        openingTime: `${date}T08:00:00.000Z`,
        closingTime: `${date}T16:00:00.000Z`,
        totalSales: amount,
        totalReturns: '0.000',
        netSales: amount,
        totalTransactions: 3,
        status: 'submitted',
        reconciliation: [
          {
            paymentMethod: 'cash',
            openingAmount: '0.000',
            expectedAmount: amount,
            actualAmount: amount,
            variance: '0.000',
          },
        ],
      },
    ],
  }
}

function okResponse(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload } as Response
}

// The page opens on today in the zone of the tenant (Asia/Kuwait by default).
// The clock is pinned, once in the morning and once at 21:30Z, when the UTC
// date is still yesterday in Kuwait (+3): the late-UTC window that failed CI.
const CLOCKS = [
  { now: '2026-06-15T09:00:00Z', today: '2026-06-15' },
  { now: '2026-06-15T21:30:00Z', today: '2026-06-16' },
]

describe.each(CLOCKS)('DailySummaryPage reads the day it shows (clock $now)', ({ now, today }) => {
  const fetchMock = jest.fn()

  beforeEach(() => {
    // Only Date is faked: the page and Testing Library keep real timers.
    jest.useFakeTimers({
      now: new Date(now),
      doNotFake: [
        'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
        'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate',
        'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
      ],
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    Element.prototype.scrollIntoView = jest.fn()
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    localStorage.clear()
  })

  it('keeps the totals of the chosen day when two reads answer out of order', async () => {
    const pending: { url: string; resolve: (value: Response) => void }[] = []
    fetchMock.mockImplementation((url: string) => new Promise<Response>((resolve) => {
      pending.push({ url: String(url), resolve })
    }))

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The read of the day the screen opens with answers first, so the date
    // field is on the screen.
    await act(async () => {
      pending
        .find((p) => p.url.includes(`date=${today}`))!
        .resolve(okResponse(summaryFor(today, '5.000')))
    })
    expect((await screen.findAllByText('KWD 5.000')).length).toBeGreaterThan(0)

    const date = await screen.findByLabelText('Summary date')

    // Two days in a row: the read of the 5th and the read of the 6th are in
    // the air at the same time.
    fireEvent.change(date, { target: { value: '2026-12-05' } })
    fireEvent.change(date, { target: { value: '2026-12-06' } })

    await waitFor(() => {
      expect(pending.some((p) => p.url.includes('date=2026-12-05'))).toBe(true)
      expect(pending.some((p) => p.url.includes('date=2026-12-06'))).toBe(true)
    })

    // The read of the 6th answers first.
    await act(async () => {
      pending
        .find((p) => p.url.includes('date=2026-12-06'))!
        .resolve(okResponse(summaryFor('2026-12-06', '20.000')))
    })

    expect((await screen.findAllByText('KWD 20.000')).length).toBeGreaterThan(0)

    // The read of the 5th answers last: its answer is dropped, the screen
    // keeps the day the cashier chose.
    await act(async () => {
      pending
        .find((p) => p.url.includes('date=2026-12-05'))!
        .resolve(okResponse(summaryFor('2026-12-05', '10.000')))
    })

    expect(screen.queryByText('KWD 10.000')).toBeNull()
    expect(screen.getAllByText('KWD 20.000').length).toBeGreaterThan(0)
  })

  it('keeps the print off while the summary on the screen is not the chosen day', async () => {
    const pending: { url: string; resolve: (value: Response) => void }[] = []
    fetchMock.mockImplementation((url: string) => new Promise<Response>((resolve) => {
      pending.push({ url: String(url), resolve })
    }))

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The read of the day the screen opens with answers first, so the date
    // field and the print are on the screen.
    await act(async () => {
      pending
        .find((p) => p.url.includes(`date=${today}`))!
        .resolve(okResponse(summaryFor(today, '5.000')))
    })
    expect((await screen.findAllByText('KWD 5.000')).length).toBeGreaterThan(0)

    const date = await screen.findByLabelText('Summary date')
    const print = screen.getByRole('button', { name: 'Print Summary' })
    expect(print).toBeEnabled()

    // Another day: the print waits for the read of that day.
    fireEvent.change(date, { target: { value: '2026-12-06' } })
    await waitFor(() => expect(print).toBeDisabled())

    await act(async () => {
      pending
        .find((p) => p.url.includes('date=2026-12-06'))!
        .resolve(okResponse(summaryFor('2026-12-06', '20.000')))
    })

    await waitFor(() => expect(print).toBeEnabled())
  })

  it('scrolls the reconciliation of an open shift sideways on a phone', async () => {
    const user = userEvent.setup({ delay: null })
    fetchMock.mockResolvedValue(okResponse(SUMMARY))

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await screen.findAllByText('KWD 12.500')
    await user.click(screen.getByRole('button', { name: /POS-OPEN-1/ }))

    const wrapper = await screen.findByTestId('shift-reconciliation-scroll')
    expect(wrapper).toHaveClass('overflow-x-auto')

    // Every column stays in the table: the box scrolls sideways, the table
    // never turns into cards.
    expect(wrapper.querySelectorAll('thead th')).toHaveLength(5)

    // The phone table contract: body cells are 12px (text-xs is 10.5px with the 14px root), header cells 11px.
    expect(wrapper.querySelector('table')).toHaveClass('text-[12px]')
    // Every table of the page keeps the phone contract, the day reconciliation included.
    for (const table of document.querySelectorAll('table')) expect(table).toHaveClass('text-[12px]')
    expect(wrapper.querySelector('thead')).toHaveClass('text-[11px]')
    expect(wrapper.querySelectorAll('.text-xs th, .text-xs td, th.text-xs, td.text-xs')).toHaveLength(0)
  })

  it('keeps the totals of the day when a newer read of the same day fails', async () => {
    const pending: { url: string; resolve: (value: Response) => void }[] = []
    fetchMock.mockImplementation((url: string) => new Promise<Response>((resolve) => {
      pending.push({ url: String(url), resolve })
    }))

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The read of the day the screen opens with answers first.
    await act(async () => {
      pending
        .find((p) => p.url.includes(`date=${today}`))!
        .resolve(okResponse(summaryFor(today, '5.000')))
    })
    expect((await screen.findAllByText('KWD 5.000')).length).toBeGreaterThan(0)

    const date = await screen.findByLabelText('Summary date')
    const print = screen.getByRole('button', { name: 'Print Summary' })

    // Another day: its read starts and stays in the air.
    fireEvent.change(date, { target: { value: '2026-12-05' } })
    await waitFor(() => {
      expect(pending.some((p) => p.url.includes('date=2026-12-05'))).toBe(true)
    })

    // The refresh of that day starts too: two reads of the same day are in
    // the air at the same time.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /refresh/i }))
    })
    await waitFor(() => {
      expect(pending.filter((p) => p.url.includes('date=2026-12-05')).length).toBe(2)
    })

    // The refresh fails with a 503, and the first read of that day answers
    // after it.
    await act(async () => {
      pending
        .filter((p) => p.url.includes('date=2026-12-05'))[1]
        .resolve({ ok: false, status: 503, json: async () => ({}) } as Response)
    })
    await act(async () => {
      pending
        .filter((p) => p.url.includes('date=2026-12-05'))[0]
        .resolve(okResponse(summaryFor('2026-12-05', '20.000')))
    })

    // The totals of the day stay on the screen: a read that failed never
    // throws away a read that answered.
    expect((await screen.findAllByText('KWD 20.000')).length).toBeGreaterThan(0)
    expect(screen.queryByText('KWD 5.000')).toBeNull()
    expect(print).toBeEnabled()
  })

  it('shows the failure of the new day and never the totals of the day before', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('date=2026-12-06')) {
        return { ok: false, status: 503, json: async () => ({}) } as Response
      }
      return okResponse(summaryFor(today, '5.000'))
    })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DailySummaryPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect((await screen.findAllByText('KWD 5.000')).length).toBeGreaterThan(0)

    const date = await screen.findByLabelText('Summary date')
    fireEvent.change(date, { target: { value: '2026-12-06' } })

    // The failure of the new day is on the screen.
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(
      screen.getByText('The summary of this day could not be loaded.'),
    ).toBeInTheDocument()

    // The totals of the day before are gone: the screen never shows the
    // figures of another day under the day of the picker.
    expect(screen.queryByText('KWD 5.000')).toBeNull()
  })
})
