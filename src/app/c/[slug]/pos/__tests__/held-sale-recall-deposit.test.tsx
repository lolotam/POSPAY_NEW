import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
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
    HeldSalesModal: ({ isOpen, heldSales, onRecall }: {
      isOpen: boolean
      heldSales: Array<{ id: string }>
      onRecall: (heldSale: { id: string }) => void
    }) => isOpen && heldSales.length > 0
      ? <button type="button" onClick={() => onRecall(heldSales[0])}>Recall held sale</button>
      : null,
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

/**
 * Station 4.11: a held sale recalled over a cart that came from a booking
 * replaces the basket, so the appointment of the booking and the excess choice
 * of its deposit are dropped with the old cart. The deposit of the booking must
 * never be applied to the sale of the held items.
 */
describe('recalling a held sale over a booking draft (station 4.11)', () => {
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
          data: [
            { id: 'srv-booked', name: 'Booked service', kind: 'service', sellingPrice: '20.000', trackStock: false },
            { id: 'held-item', name: 'Held coffee', kind: 'product', sellingPrice: '12.000', trackStock: false },
          ],
          pagination: { total: 2 },
        })
      }
      if (url.startsWith('/api/customers')) {
        return ok([{ id: 'booked-customer', name: 'Booking Customer', phone: null }])
      }
      if (url.startsWith('/api/held-sales')) {
        return ok([{
          id: 'hold-1',
          holdNumber: 'HOLD-1',
          customerId: null,
          vehicleId: null,
          warehouseId: 'wh-1',
          cartItems: [{
            cartLineId: 'line-1',
            itemId: 'held-item',
            name: 'Held coffee',
            quantity: 1,
            unitPrice: 12,
            total: 12,
          }],
          subtotal: '12.000',
          notes: null,
          createdAt: '2026-12-09T09:00:00.000Z',
          expiresAt: '2099-01-01T00:00:00.000Z',
          customer: null,
          vehicle: null,
        }])
      }
      if (url.startsWith('/api/service-appointments/booking-1/pos-draft?')) {
        return ok({
          customerId: 'booked-customer',
          lines: [{ itemId: 'srv-booked', performers: [{ userId: 'staff-1', shareBps: 10000 }] }],
          appointment: { id: 'booking-1', version: 1, depositVersion: 1 },
          deposit: {
            available: '5.000',
            choices: ['cash'],
            collectingBranchId: 'branch-1',
            due: '15.000',
            excess: '0.000',
            sources: [{ method: 'cash', spendable: '5.000' }],
            payoutAllowed: true,
          },
        })
      }
      if (url === '/api/sales' && method === 'POST') {
        return ok({ id: 'sale-1', invoiceNo: 'INV-1', total: '12.000' })
      }
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Salon Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  it('drops the appointment deposit of the booking when a held sale replaces its cart', async () => {
    const user = userEvent.setup({ delay: null })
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

    const heldButton = await screen.findByRole('button', { name: /1 Held Sale/ })
    await user.click(heldButton)
    await user.click(screen.getByRole('button', { name: 'Recall held sale' }))
    await user.click(await screen.findByRole('button', { name: 'Replace' }))

    expect(await screen.findByText('Held coffee')).toBeInTheDocument()
    expect(screen.queryByText('Booked service')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Pay Now' }))
    const payment = await screen.findByRole('dialog', { name: 'Payment' })
    await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input, init]) =>
        String(input) === '/api/sales' && (init?.method || 'GET').toUpperCase() === 'POST')).toBe(true)
    })
    const saleCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input) === '/api/sales' && (init?.method || 'GET').toUpperCase() === 'POST')
    const body = JSON.parse(String(saleCall?.[1]?.body)) as Record<string, unknown>
    expect(body.appointment).toBeUndefined()
    expect(body.depositApplied).toBe('0.000')
    expect(body.total).toBe('12.000')
    expect(body.payments).toEqual([{ method: 'cash', amount: '12.000' }])
  }, 20000)
})
