import { screen, waitFor, fireEvent } from '@testing-library/react'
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
})
