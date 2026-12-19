import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import POSPage from '../page'

let mockSearch = ''

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'salon-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/salon-shop/pos',
  useSearchParams: () => new URLSearchParams(mockSearch),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))

// The register reads the permissions of the person (main, restaurant order
// types); this suite is about the deposit draft, so the person may do everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

jest.mock('@/hooks/usePrint', () => ({
  quickPrint: jest.fn(async () => true),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/pos', () => {
  const { CartPanel } = jest.requireActual('@/components/pos/CartPanel')
  const { POSPaymentModal } = jest.requireActual('@/components/pos/POSPaymentModal')
  return {
    ShiftOpenModal: () => null,
    ShiftCloseModal: () => null,
    DiscountModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: () => null,
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: jest.requireActual('@/components/pos/PendingAttemptDialog').PendingAttemptDialog,
    ProductGrid: () => null,
    CartPanel,
    POSPaymentModal,
    SaleSuccessModal: () => null,
  }
})

const SALON_COMPANY: CompanyContext = {
  tenantId: 'tenant-salon',
  tenantSlug: 'salon-shop',
  tenantName: 'Salon Shop',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('the booking deposit draft of the point of sale (station 4.11)', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    Element.prototype.scrollIntoView = jest.fn()
    HTMLElement.prototype.checkVisibility = function checkVisibility() {
      if (this.closest('[hidden]')) return false
      const style = getComputedStyle(this)
      return style.display !== 'none' && style.visibility !== 'hidden'
    }
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
    if (typeof global.ResizeObserver === 'undefined') {
      global.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))
  })

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mockSearch = 'appointment=booking-1&version=1'
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    let draftReads = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: 'shift-1',
            entryNumber: 'OPEN-1',
            branchId: 'branch-1',
            openingTime: '2026-12-09T08:00:00.000Z',
            status: 'open',
            warehouse: { id: 'wh-1', name: 'Main WH' },
            posProfile: {
              id: 'prof-1',
              name: 'Main',
              costCenterId: null,
              applyDiscountOn: 'subtotal',
              allowDiscountChange: true,
              maxDiscountPercent: '100',
              allowRateChange: false,
              printReceiptOnComplete: false,
              skipPrintPreview: true,
              receiptPrintFormat: '80mm',
              receiptHeader: null,
              receiptFooter: null,
              showLogoOnReceipt: false,
              paymentMethods: [{ paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 }],
            },
          },
        })
      }
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/items')) {
        return ok({
          data: [{ id: 'srv-booked', name: 'Booked service', kind: 'service', sellingPrice: '20.000', trackStock: false }],
          pagination: { total: 1 },
        })
      }
      if (url.startsWith('/api/customers')) {
        return ok([{ id: 'booked-customer', name: 'Booking Customer', phone: null }])
      }
      if (url.startsWith('/api/service-appointments/booking-1/pos-draft?')) {
        draftReads += 1
        return ok({
          customerId: 'booked-customer',
          lines: [{ itemId: 'srv-booked', performers: [{ userId: 'staff-1', shareBps: 10000 }] }],
          appointment: { id: 'booking-1', version: 1, depositVersion: draftReads },
          deposit: {
            available: draftReads === 1 ? '5.000' : '7.000',
            choices: ['cash'],
            collectingBranchId: 'branch-1',
            due: '20.000',
            excess: '0.000',
            sources: [{ method: 'cash', spendable: draftReads === 1 ? '5.000' : '7.000' }],
            payoutAllowed: true,
          },
        })
      }
      if (url === '/api/sales' && method === 'POST') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ code: 'DEPOSIT_CHECKOUT_LINES' }),
        }
      }
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Salon Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  it('reloads the booking deposit draft when DEPOSIT_CHECKOUT_LINES is refused', async () => {
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const user = userEvent.setup({ delay: null })
    const draftCalls = () => fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter(url => url.startsWith('/api/service-appointments/booking-1/pos-draft'))

    try {
      renderWithIntl(
        <CompanyContextProvider value={SALON_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      const convert = await screen.findByRole('button', { name: 'Convert to POS' })
      await waitFor(() => expect(convert).toBeEnabled())
      await user.click(convert)
      expect(await screen.findByText('Booked service')).toBeInTheDocument()
      expect(draftCalls()).toHaveLength(1)

      await user.click(screen.getByRole('button', { name: 'Pay Now' }))
      const payment = await screen.findByRole('dialog', { name: 'Payment' })
      await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

      await waitFor(() => expect(draftCalls()).toHaveLength(2))
      expect(draftCalls()[1]).toBe('/api/service-appointments/booking-1/pos-draft?branchId=branch-1&expectedVersion=1')
      // The sale keeps the full invoice total and names the deposit it
      // applies, so the terminal protects the amount due after the deposit.
      const saleCall = fetchMock.mock.calls.find(([input, init]) =>
        String(input) === '/api/sales' && (init?.method || 'GET').toUpperCase() === 'POST')
      expect(JSON.parse(String(saleCall?.[1]?.body))).toMatchObject({
        total: '20.000', depositApplied: '5.000',
      })
      expect(errorSpy).toHaveBeenCalledWith('The deposit changed. Review the cart and try again.')
    } finally {
      errorSpy.mockRestore()
    }
  }, 20000)
})
