import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import POSPage from '../page'
import { toast } from '@/components/ui/toast'
import type { ComponentProps } from 'react'
import type { RefundableTender } from '@/components/pos/types'
import { validateRefundSplit, type ReturnRefundBasis } from '@/lib/sales/tenders'
import { createSaleSchema } from '@/lib/validation/schemas/sales'

const mockRefundMethod = jest.fn()
const saleId = '10000000-0000-4000-8000-000000000001'
const saleLineId = '10000000-0000-4000-8000-000000000002'
const itemId = '10000000-0000-4000-8000-000000000003'

/**
 * Station QA (fix round 1, item 3): the quantity of a line of the cart of a
 * return can never be more than what is left of the line of the original
 * sale it comes from.
 *
 * The invoice holds the line once, and a return that was already posted took
 * part of it away. The screen of the return prefills the line with what is
 * left of it, and the cashier cannot raise the quantity above it: the return
 * the server would refuse is never built.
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
// The register reads the permissions of the person; this suite is about the cap of the returned quantity, so the person may do everything.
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

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/components/pos', () => {
  const { CartPanel } = jest.requireActual('@/components/pos/CartPanel')
    const { POSPaymentModal } = jest.requireActual<typeof import('@/components/pos/POSPaymentModal')>('@/components/pos/POSPaymentModal')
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
            id: saleId,
            invoiceNo: 'INV-100',
            createdAt: '2026-12-09T10:00:00.000Z',
            total: '30.000',
            customer: null,
            items: [
              {
                id: saleLineId,
                itemId,
                itemName: 'Haircut',
                quantity: '2.000',
                unitPrice: '15.000',
                total: '30.000',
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
    POSPaymentModal: (props: ComponentProps<typeof POSPaymentModal>) => {
      mockRefundMethod(props.refundMethod)
      return <POSPaymentModal {...props} />
    },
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

describe('the quantity of a line of the cart of a return (station QA, fix round 1, item 3)', () => {
  const fetchMock = jest.fn()
  // When the invoice of the return cannot be read, the screen must not
  // offer it: the quantities of the original sale would be prefilled and
  // the cashier could return more than the invoice holds.
  let detailCannotBeRead = false
  let refundableTenders: RefundableTender[]
  let refundBasis: ReturnRefundBasis | undefined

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
    fetchMock.mockReset()
    detailCannotBeRead = false
    refundableTenders = []
    refundBasis = undefined
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url === '/api/sales' && init?.method === 'POST') {
        const parsed = createSaleSchema.safeParse(JSON.parse(String(init.body)))
        const split = parsed.success && validateRefundSplit({
          shares: parsed.data.refundTenders ?? [],
          refundableTenders,
          refundAmount: '15.000',
          currency: 'KWD',
        })
        if (split && split.ok) return ok({ id: 'return-1', invoiceNo: 'RET-100', total: '-15.000' })
        return { ok: false, status: 400, json: async () => ({ error: 'Invalid refund' }) }
      }
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: '10000000-0000-4000-8000-000000000004',
            entryNumber: 'OPEN-1',
            branchId: 'branch-1',
            openingTime: '2026-12-09T08:00:00.000Z',
            status: 'open',
            warehouse: { id: '10000000-0000-4000-8000-000000000005', name: 'Main WH' },
            posProfile: {
              id: 'prof-1',
              name: 'Main',
              costCenterId: null,
              applyDiscountOn: 'subtotal',
              allowRateChange: true,
              allowDiscountChange: true,
              maxDiscountPercent: '100',
              requirePayment: false,
              printReceiptOnComplete: false,
              skipPrintPreview: true,
              printReceiptFormat: '80mm',
              receiptHeader: null,
              receiptFooter: null,
              showLogoOnReceipt: false,
              paymentMethods: [
                { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
                { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
              ],
            },
          },
        })
      }
      if (url.startsWith(`/api/sales/${saleId}`)) {
        if (detailCannotBeRead) {
          return { ok: false, status: 500, json: async () => ({}) } as Response
        }
        // The invoice holds the line twice, and a return that was already
        // posted took one of them away: one is left to return.
        return ok({
          total: '30.000',
          subtotal: '30.000',
          discountAmount: '0.000',
          refundableTenders,
          refundBasis,
          items: [
            {
              id: saleLineId,
              itemId,
              itemName: 'Haircut',
              unitPrice: '15.000',
              quantity: '2.000',
              total: '30.000',
            },
          ],
          returns: [
            {
              total: '15.000',
              items: [
                {
                  id: 'ret-si-1',
                  originalSaleItemId: saleLineId,
                  itemId,
                  itemName: 'Haircut',
                  unitPrice: '15.000',
                  quantity: '1.000',
                  total: '15.000',
                },
              ],
            },
          ],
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

  it('never raises the quantity of the line above what is left of it', async () => {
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

    // The line of the cart carries what is left of the line of the invoice:
    // one of the two units that were sold.
    expect(quantityValues()).toContain('-1')

    // The cashier asks for one unit more: the line of the invoice has
    // nothing left, so the quantity does not move.
    await user.click(screen.getByRole('button', { name: 'Decrease quantity' }))

    await waitFor(() => {
      expect(quantityValues()).toContain('-1')
    })
    expect(quantityValues()).not.toContain('-2')
  }, 20000)

  it('does not prefill the quantities of an invoice it could not read', async () => {
    detailCannotBeRead = true
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'load-return-sale' }))

    // The error of the screen says that the invoice could not be read.
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'Failed to load the invoice for the return. It cannot be returned from here.',
      )
    })

    // And the cart of the return is empty: the quantities of the original
    // sale are never prefilled when the screen does not know what is left
    // of every line.
    expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
  }, 20000)

  it('selects the paid tender when loading a return and resets to cash on exit', async () => {
    refundableTenders = [{ method: 'card', amount: '15.000', refunded: '0.000', refundable: '15.000' }]
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    await user.click(await screen.findByRole('button', { name: 'load-return-sale' }))
    expect(await screen.findByText('Return Item')).toBeInTheDocument()
    expect(mockRefundMethod).toHaveBeenLastCalledWith('card')

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    expect(mockRefundMethod).toHaveBeenLastCalledWith('cash')
  }, 20000)

  it.each([
    ['bank_transfer', 'Transfer'],
    ['gift_card', 'Gift Card'],
  ])('returns a %s invoice through its original tender', async (method, label) => {
    refundableTenders = [
      { method: 'cash', amount: '15.000', refunded: '15.000', refundable: '0.000' },
      { method, amount: '15.000', refunded: '0.000', refundable: '15.000' },
    ]
    refundBasis = {
      rows: [{ method: 'cash', amount: '15.000' }, { method, amount: '15.000' }],
      refundedByMethod: [{ method: 'cash', amount: '15.000' }],
      saleTotal: '30.000',
      creditedOverpayment: '0.000',
      receivableOutstanding: '0.000',
    }
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    await user.click(await screen.findByRole('button', { name: 'load-return-sale' }))
    await user.click(await screen.findByRole('button', { name: 'Process Refund' }))
    const dialog = await screen.findByRole('dialog', { name: 'Process Refund' })
    expect(within(dialog).getByRole('button', { name: label })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: 'Cash' })).toBeDisabled()
    expect(mockRefundMethod).toHaveBeenLastCalledWith(method)

    await user.click(within(dialog).getByRole('button', { name: 'Process Refund' }))
    await waitFor(() => expect(screen.queryByText('Return Item')).not.toBeInTheDocument())
    const request = fetchMock.mock.calls.find(([url, init]) => url === '/api/sales' && init?.method === 'POST')
    const body = JSON.parse(String(request?.[1]?.body))
    expect(body).not.toHaveProperty('refundMethod')
    expect(body.refundTenders).toEqual([{ method, amount: '15.000' }])
  }, 20000)
}
)
