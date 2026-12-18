import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { canImportBookingDraft } from '@/lib/pos/booking-import'
import { beginIntent, checkoutStorageKey, persistAttempt } from '@/lib/pos/checkout-intent'
import POSPage from '../page'

let mockSearch = ''

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'salon-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/salon-shop/pos',
  useSearchParams: () => new URLSearchParams(mockSearch),
}))

jest.mock('@/lib/pos/booking-import', () => {
  const actual = jest.requireActual<typeof import('@/lib/pos/booking-import')>('@/lib/pos/booking-import')
  return { ...actual, canImportBookingDraft: jest.fn(actual.canImportBookingDraft) }
})

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))
// The register reads the permissions of the person; this suite is about the performers of the cart, so the person may do everything.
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
    ReturnLookupModal: ({
      onLoadSaleForReturn,
    }: {
      onLoadSaleForReturn: (sale: unknown) => void
    }) => (
      <button
        type="button"
        onClick={() =>
          onLoadSaleForReturn({
            id: 'orig-sale-1',
            invoiceNo: 'INV-100',
            createdAt: '2026-12-09T10:00:00.000Z',
            total: '15.000',
            customer: null,
            items: [
              {
                id: 'orig-si-1',
                itemId: 'srv-1',
                itemName: 'Haircut',
                quantity: '1',
                unitPrice: '15.000',
                total: '15.000',
                item: { isGiftCard: false, kind: 'service' },
                performers: [
                  { userId: 'staff-1', shareBps: 10000, user: { fullName: 'Amina' } },
                ],
              },
            ],
          })
        }
      >
        load-return-sale
      </button>
    ),
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: jest.requireActual('@/components/pos/PendingAttemptDialog').PendingAttemptDialog,
    ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
      <button
        type="button"
        onClick={() =>
          onAddToCart({
            id: 'srv-1',
            name: 'Haircut',
            sku: null,
            barcode: null,
            sellingPrice: '15.000',
            currentStock: '0',
            reservedStock: '0',
            availableStock: '0',
            trackStock: false,
            alternatePartNumbers: null,
            categoryId: null,
            kind: 'service',
          })
        }
      >
        add-haircut
      </button>
    ),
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

describe('POSPage cart merging and return read-only performers (station 4.3)', () => {
  const fetchMock = jest.fn()
  const importGate = jest.mocked(canImportBookingDraft)
  let paymentMethod: 'cash' | 'card'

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
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mockSearch = ''
    paymentMethod = 'cash'
    importGate.mockClear()
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      // Station 1.9c, part C: the payment stays closed until the scope of the
      // caller is known, so the read is answered here.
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
              paymentMethods: [{ paymentMethod, isDefault: true, allowInReturns: true, sortOrder: 1 }],
            },
          },
        })
      }
      if (url.startsWith('/api/sales/orig-sale-1')) {
        // The invoice of the return, as the server answers it: the screen
        // needs it to know what is left of every line.
        return ok({
          total: '15.000',
          subtotal: '15.000',
          discountAmount: '0.000',
          refundableTenders: [],
          items: [
            {
              id: 'orig-si-1',
              itemId: 'srv-1',
              itemName: 'Haircut',
              unitPrice: '15.000',
              quantity: '1',
              total: '15.000',
            },
          ],
          returns: [],
        })
      }
      if (url.startsWith('/api/pos/performers')) {
        return ok([
          { id: 'staff-1', name: 'Amina' },
          { id: 'staff-2', name: 'Basma' },
        ])
      }
      if (url.startsWith('/api/items')) {
        const data = mockSearch ? [{ id: 'srv-booked', name: 'Booked service', kind: 'service', sellingPrice: '20.000', trackStock: false }] : []
        return ok({ data, pagination: { total: data.length } })
      }
      if (mockSearch && url.startsWith('/api/customers')) {
        return ok([{ id: 'booked-customer', name: 'Booking Customer', phone: null }])
      }
      if (url.startsWith('/api/service-appointments/booking-1/pos-draft?')) {
        return ok({
          customerId: 'booked-customer',
          lines: [{ itemId: 'srv-booked', performers: [{ userId: 'staff-1', shareBps: 10000 }] }],
        })
      }
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Salon Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  async function openAndCancelPayment(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'add-haircut' }))
    const pay = screen.getByRole('button', { name: 'Pay Now' })
    await waitFor(() => expect(pay).toBeEnabled())
    await user.click(pay)
    const payment = await screen.findByRole('dialog', { name: 'Payment' })
    expect(importGate.mock.lastCall?.[0].tenders).toEqual([
      expect.objectContaining({ method: paymentMethod, amount: '15.000' }),
    ])
    await user.click(within(payment).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(payment).not.toBeInTheDocument())
  }

  function renderBookingRegister() {
    mockSearch = 'appointment=booking-1&version=v1'
    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    return screen.findByRole('button', { name: 'Convert to POS' })
  }

  it.each(['cash', 'card'] as const)('restores the fresh %s profile and imports the booking after Clear', async (method) => {
    paymentMethod = method
    const user = userEvent.setup({ delay: null })
    const convert = await renderBookingRegister()
    await waitFor(() => expect(convert).toBeEnabled())
    const fresh = importGate.mock.lastCall?.[0]
    expect(fresh).toMatchObject({ paymentMethod: method, amountPaid: '', tenders: [] })

    await openAndCancelPayment(user)
    expect(convert).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Clear' }))

    expect(importGate.mock.lastCall?.[0]).toStrictEqual(fresh)
    expect(convert).toBeEnabled()
    await user.click(convert)
    expect(await screen.findByText('Booked service')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Convert to POS' })).not.toBeInTheDocument()
  }, 20000)

  it('keeps a stored card attempt recoverable after Clear and blocks the booking import', async () => {
    paymentMethod = 'card'
    const user = userEvent.setup({ delay: null })
    const convert = await renderBookingRegister()
    await waitFor(() => expect(convert).toBeEnabled())
    await openAndCancelPayment(user)

    const scope = { tenantId: SALON_COMPANY.tenantId, userId: 'staff-1', kind: 'sale' } as const
    const key = checkoutStorageKey(scope)
    expect(persistAttempt(beginIntent(scope), {
      endpoint: '/api/sales',
      body: { payments: [{ method: 'card', amount: '15.000', reference: 'APPROVED-123' }] },
    })).toBe(true)
    const stored = sessionStorage.getItem(key)
    expect(stored).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const recovery = await screen.findByRole('dialog', { name: 'Unfinished Checkout' })
    expect(within(recovery).getByRole('button', { name: 'Resend' })).toBeEnabled()
    expect(within(recovery).getByRole('button', { name: 'Discard' })).toBeEnabled()
    expect(sessionStorage.getItem(key)).toBe(stored)
    expect(importGate.mock.lastCall?.[2]).toEqual(JSON.parse(stored!))
    expect(convert).toBeDisabled()
  }, 20000)

  it('merges cart lines only when performer sets are equal and keeps return lines read-only', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // Wait for shift & staff to load
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Staff for new lines' })).toBeInTheDocument()
    })

    // Select default staff = Amina
    await user.click(screen.getByRole('combobox', { name: 'Staff for new lines' }))
    await user.click(await screen.findByRole('option', { name: 'Amina' }))

    // Add Haircut twice with default staff Amina -> merges into 1 cart line (quantity = 2)
    await user.click(screen.getByRole('button', { name: 'add-haircut' }))
    await user.click(screen.getByRole('button', { name: 'add-haircut' }))
    expect(screen.getAllByText('Haircut')).toHaveLength(1)
    expect(screen.getByText('Items (2)')).toBeInTheDocument()

    // Change default staff to Basma and add Haircut again -> does NOT merge with Amina's line!
    await user.click(screen.getByRole('combobox', { name: 'Staff for new lines' }))
    await user.click(await screen.findByRole('option', { name: 'Basma' }))
    await user.click(screen.getByRole('button', { name: 'add-haircut' }))

    expect(screen.getAllByText('Haircut')).toHaveLength(2)
    expect(screen.getByText('Items (3)')).toBeInTheDocument()

    // Add Haircut once more with Basma -> merges into Basma's line (still 2 lines, 4 items total)
    await user.click(screen.getByRole('button', { name: 'add-haircut' }))
    expect(screen.getAllByText('Haircut')).toHaveLength(2)
    expect(screen.getByText('Items (4)')).toBeInTheDocument()

    // Load a sale for return -> return line shows Amina read-only
    await user.click(screen.getByRole('button', { name: 'load-return-sale' }))
    await waitFor(() => {
      expect(screen.getByText('Return Item')).toBeInTheDocument()
    })
    const shareInput = screen.getByRole('spinbutton', { name: 'Share of Amina' })
    expect(shareInput).toBeDisabled()
    expect(within(shareInput.closest('ul')!.parentElement!).queryByRole('combobox', { name: 'Add performer' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove performer' })).toBeNull()
  }, 20000)

  it('shows the Arabic percent message when POST /api/sales returns 400 PERFORMERS_INVALID', async () => {
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const baseImpl = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/sales' && method === 'POST') {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            code: 'PERFORMERS_INVALID',
            reason: 'SUM',
            line: 1,
            error: 'The shares of the line add up to 5000, not to 10000.',
          }),
        }
      }
      return baseImpl(input, init)
    })

    try {
      const user = userEvent.setup({ delay: null })
      renderWithIntl(
        <CompanyContextProvider value={SALON_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'ar' },
      )

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'add-haircut' })).toBeInTheDocument()
      })
      await user.click(screen.getByRole('button', { name: 'add-haircut' }))
      await user.click(screen.getByRole('button', { name: 'ادفع الآن' }))
      await user.click(await screen.findByRole('button', { name: 'إتمام البيع' }))

      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalled()
      })
      const shownMessage = errorSpy.mock.calls[0]?.[0] as string
      expect(shownMessage).toBe('مجموع النسب لازم يكون 100% (السطر 1)')
      expect(shownMessage.toLowerCase()).not.toContain('bps')
      expect(shownMessage).not.toContain('5000')
    } finally {
      errorSpy.mockRestore()
    }
  }, 20000)
})
