import { screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ShiftCloseModal } from '@/components/pos/ShiftCloseModal'

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

// A shift opened with no balances and no sales: cash is reconciled at 0.000.
const EMPTY_SHIFT = {
  id: 'shift-1',
  entryNumber: 'POS-OPEN-1',
  openingTime: '2026-12-05T08:00:00.000Z',
  status: 'open',
  paymentMethodBreakdown: {
    openingBalances: {},
    salesByMethod: {},
    expectedAmounts: { cash: 0 },
    varianceByMethod: { cash: 0 },
    totalVariance: 0,
  },
}

describe('ShiftCloseModal', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    // jsdom has no Web Animations API, CSS.supports or performance entries; the ui-sdk modal reads them.
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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
  })

  it('closes a zero-balance shift with a counted cash amount of 0', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => EMPTY_SHIFT })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'closing-1' }) })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    await waitFor(() => expect(onShiftClosed).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/pos-opening-entries/shift-1/close')
    expect(JSON.parse(init.body).actualAmounts).toEqual([{ paymentMethod: 'cash', amount: 0 }])
  })

  it('shows the Arabic labels beside the unchanged payment values and submits raw method codes', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: 'shift-2',
          entryNumber: 'POS-OPEN-2',
          openingTime: '2026-12-05T08:00:00.000Z',
          status: 'open',
          calculatedTotals: { totalSales: 25, totalReturns: 0, netSales: 25, totalTransactions: 2 },
          paymentMethodBreakdown: {
            openingBalances: { cash: 10, card: 0 },
            salesByMethod: {
              cash: { sales: 15, returns: 0, netSales: 15, transactionCount: 1 },
              card: { sales: 10, returns: 0, netSales: 10, transactionCount: 1 },
            },
            expectedAmounts: { cash: 25, card: 10 },
            varianceByMethod: { cash: 0, card: 0 },
            totalVariance: 0,
          },
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'closing-2' }) })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('ملخص الوردية')).toBeInTheDocument()
    expect(screen.getByText('إجمالي المبيعات')).toBeInTheDocument()
    expect(screen.getByText('مطابقة طرق الدفع')).toBeInTheDocument()
    expect(screen.getByText('نقداً')).toBeInTheDocument()
    expect(screen.getByText('بطاقة')).toBeInTheDocument()

    // The money values stay the same in both languages.
    expect(screen.getAllByText('25.000').length).toBeGreaterThan(0)
    expect(screen.getAllByText('10.000').length).toBeGreaterThan(0)

    const inputs = screen.getAllByRole('spinbutton')
    fireEvent.change(inputs[0], { target: { value: '25' } })
    fireEvent.change(inputs[1], { target: { value: '10' } })
    fireEvent.change(screen.getByPlaceholderText('أي ملاحظات حول إغلاق هذه الوردية...'), {
      target: { value: 'إغلاق مسائي' },
    })

    const closeButton = screen.getByRole('button', { name: /إغلاق الوردية/ })
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    await waitFor(() => expect(onShiftClosed).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/pos-opening-entries/shift-2/close')
    expect(JSON.parse(init.body)).toEqual({
      actualAmounts: [
        { paymentMethod: 'cash', amount: 25 },
        { paymentMethod: 'card', amount: 10 },
      ],
      notes: 'إغلاق مسائي',
    })
  })

  it('writes the opening time of the shift in the clock and the zone of the tenant', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => EMPTY_SHIFT })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    // 08:00 UTC of the 5th of December is 11:00 of Kuwait, and the tenant
    // reads the 12-hour clock.
    expect(await screen.findByText('11:00 AM')).toBeInTheDocument()
    // The browser default of the old code carried the seconds.
    expect(screen.queryByText('11:00:00 AM')).toBeNull()
  })

  it('writes the opening time of the shift in Arabic with the digits of the product', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => EMPTY_SHIFT })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('11:00 ص')).toBeInTheDocument()
  })
})

describe('ShiftCloseModal footer controls (T007)', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => EMPTY_SHIFT })
  })

  it('gives the Cancel and Close Shift buttons a 44px target in a footer that wraps', async () => {
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    const close = screen.getByRole('button', { name: /close shift/i })

    for (const button of [cancel, close]) {
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }

    // The footer of the actions wraps instead of clipping.
    expect(cancel.parentElement).toHaveClass('flex-wrap')
  })

  it('cancels without sending a close request', async () => {
    const user = userEvent.setup({ delay: null })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    await user.click(cancel)

    expect(onShiftClosed).not.toHaveBeenCalled()
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith('/close') && init?.method === 'POST',
    )
    expect(postCall).toBeUndefined()
  })
})
