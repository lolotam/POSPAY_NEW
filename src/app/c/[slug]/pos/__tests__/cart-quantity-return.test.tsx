import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import POSPage from '../page'

/**
 * Station 4.5, P2 (Codex review): a return line that was loaded from an
 * invoice keeps its three decimals. Pressing + on a line of -1.100 has to
 * store -0.100 exactly: the float sum is -0.10000000000000009, which the
 * strict check of the checkout refuses as "not storable" and the return of
 * the cashier is blocked.
 */

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'salon-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/salon-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))
// The register reads the permissions of the person; this suite is about the quantity of the returned line, so the person may do everything.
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
            total: '16.500',
            customer: null,
            items: [
              {
                id: 'orig-si-1',
                itemId: 'srv-1',
                itemName: 'Haircut',
                quantity: '1.100',
                unitPrice: '15.000',
                total: '16.500',
                item: { isGiftCard: false, kind: 'service' },
                performers: [],
              },
            ],
          })
        }
      >
        load-return-sale
      </button>
    ),
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: () => null,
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

describe('POSPage cart quantity of a return line (station 4.5, P2)', () => {
  const fetchMock = jest.fn()
  let split=false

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
    split=false
    localStorage.clear()
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : String(input)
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
      if (url.startsWith('/api/sales/orig-sale-1')) {
        if(split){
          const item={id:'orig-si-1',itemId:'srv-1',itemName:'Haircut',quantity:'0.000',unitPrice:'15.000',total:'5.000',
            restaurantBillPartLineId:'third',serialNumberIds:null,taxTemplateId:null}
          return ok({total:'5.000',subtotal:'5.000',discountAmount:'0',returns:[],items:[item],refundableTenders:[],
            splitRefundBasis:{invoice:{total:'5.000',restaurantAllocatedTotal:'5.000',restaurantAllocatedTip:'0',restaurantReceiptEvidence:null},
              items:[item],history:[],allocations:[{id:'third',quantityNumerator:'1',quantityDenominator:'3',total:'5.000',
                taxAmount:'0',discountAmount:'0',taxBreakdown:[],allocatedCost:null}]}})
        }
        return ok({
          total: '16.500',
          subtotal: '16.500',
          discountAmount: '0.000',
          refundableTenders: [],
          items: [
            {
              itemId: 'srv-1',
              itemName: 'Haircut',
              unitPrice: '15.000',
              quantity: '1.100',
              total: '16.500',
            },
          ],
          returns: [],
        })
      }
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Salon Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  it('offers the exact financial third even when the original posted no stock',async()=>{
    split=true
    const user=userEvent.setup({delay:null})
    renderWithIntl(<CompanyContextProvider value={SALON_COMPANY}><POSPage/></CompanyContextProvider>,{locale:'en'})
    await user.click(await screen.findByRole('button',{name:'load-return-sale'}))
    expect(await screen.findByText('1/3')).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Half of remaining share'}))
    expect(await screen.findByText('1/6')).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Full remaining share'}))
    expect(await screen.findByText('1/3')).toBeVisible()
  },20000)

  it('keeps -0.100 exact when + is pressed once on a return line of -1.100', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'load-return-sale' }))
    await waitFor(() => {
      expect(screen.getByText('Return Item')).toBeInTheDocument()
    })

    const quantityValues = () =>
      (screen.getAllByRole('spinbutton') as HTMLInputElement[]).map((input) => input.value)

    // The line of the invoice keeps the three decimals of the column.
    expect(quantityValues()).toContain('-1.1')

    await user.click(screen.getByRole('button', { name: 'Increase quantity' }))

    await waitFor(() => {
      expect(quantityValues()).toContain('-0.1')
    })
    // -0.10000000000000009 is the float sum: it is not storable and blocks the return.
    expect(quantityValues().some((value) => value.includes('0000000000000009'))).toBe(false)
  }, 20000)
})
