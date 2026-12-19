import * as React from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import POSPage from '../page'
import { toast } from '@/components/ui/toast'

const ITEM_ID = '10000000-0000-4000-8000-000000000003'
const SECOND_ITEM_ID = '10000000-0000-4000-8000-000000000008'
const SHIFT_ID = '10000000-0000-4000-8000-000000000004'
const CUSTOMER_ID = '10000000-0000-4000-8000-000000000006'
const SERIAL_ITEM_ID = '10000000-0000-4000-8000-000000000007'

/**
 * Return Manual Entry (owner decision): in the POS Return dialog the Manual
 * Entry tile starts a return that answers no invoice. The cashier adds the
 * lines from the product grid at their catalogue price, edits the quantity and
 * the price of a line, and completes the refund. The request carries no
 * returnAgainst, so the server derives the return from those lines alone.
 */

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))

// The person of this suite may do everything: the subject is the manual return.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => true,
  usePermissionsPending: () => false,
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
      isOpen,
      onManualReturnMode,
    }: {
      isOpen: boolean
      onManualReturnMode: () => void
    }) =>
      isOpen ? (
        <button type="button" onClick={onManualReturnMode}>
          manual-entry
        </button>
      ) : null,
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: () => null,
    SaleSuccessModal: () => null,
    ProductGrid: ({
      onAddToCart,
      onOpenReturnLookup,
    }: {
      onAddToCart: (item: unknown) => void
      onOpenReturnLookup: () => void
    }) => (
      <div data-testid="product-grid">
        <button type="button" data-testid="pos-returns" onClick={onOpenReturnLookup}>
          pos-returns
        </button>
        <button
          type="button"
          data-testid="add-item"
          onClick={() =>
            onAddToCart({
              id: ITEM_ID,
              name: 'Returnable Item',
              sku: null,
              barcode: null,
              sellingPrice: '1.235',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-item
        </button>
        <button
          type="button"
          data-testid="add-item-twice"
          onClick={() => {
            const item = {
              id: ITEM_ID,
              name: 'Returnable Item',
              sku: null,
              barcode: null,
              sellingPrice: '1.235',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            }
            onAddToCart(item)
            onAddToCart(item)
          }}
        >
          add-item-twice
        </button>
        <button
          type="button"
          data-testid="add-second-item"
          onClick={() =>
            onAddToCart({
              id: SECOND_ITEM_ID,
              name: 'Second Item',
              sku: null,
              barcode: null,
              sellingPrice: '3.000',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-second-item
        </button>
        <button
          type="button"
          data-testid="add-serial-item"
          onClick={() =>
            onAddToCart({
              id: SERIAL_ITEM_ID,
              name: 'Serialized Item',
              sku: null,
              barcode: null,
              sellingPrice: '2.500',
              currentStock: '10.000',
              reservedStock: '0',
              availableStock: '10.000',
              trackStock: true,
              trackSerialNumbers: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-serial-item
        </button>
      </div>
    ),
    CartPanel,
    POSPaymentModal,
  }
})

const RETAIL_COMPANY: CompanyContext = {
  userId: 'staff-1',
  tenantId: 'tenant-shop',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('manual entry of a POS return without an invoice (owner decision)', () => {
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
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url === '/api/sales' && init?.method === 'POST') {
        return ok({ id: 'manual-return-1', invoiceNo: 'RTN-100', total: '5.000' })
      }
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: SHIFT_ID,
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
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/branches/options')) {
        return ok([{ id: 'branch-1', name: 'Main', timezone: 'Asia/Kuwait', isDefault: true }])
      }
      if (url.startsWith('/api/customers?all=true')) {
        return ok([
          {
            id: CUSTOMER_ID,
            name: 'Return Customer',
            phone: null,
            balance: '0.000',
            loyaltyPoints: 0,
            loyaltyTier: null,
          },
        ])
      }
      if (url.startsWith('/api/customers/')) return ok({ balance: '0.000' })
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Test Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({ defaultTaxTemplateId: null })
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/sales/tax-context')) {
        return ok({ templates: [], defaultTemplateId: null, hasCostCenters: false })
      }
      return ok([])
    })
  })

  it('adds a grid item at its catalogue price, lets the quantity and the price be edited, and sends a return without returnAgainst', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The return dialog opens; Manual Entry starts a return with no invoice.
    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
    expect(toast.info).toHaveBeenCalledWith('Manual return mode - add items from product list')

    // A product of the grid becomes a return line at its catalogue price.
    await user.click(screen.getByTestId('add-item'))
    expect(await screen.findByText('Returnable Item')).toBeInTheDocument()

    const quantityInput = () =>
      screen.getByRole('spinbutton', { name: 'Quantity of Returnable Item' }) as HTMLInputElement
    const priceInput = () =>
      screen.getByRole('spinbutton', { name: 'Unit price of Returnable Item' }) as HTMLInputElement
    expect(quantityInput().value).toBe('-1')
    expect(priceInput().value).toBe('1.235')

    // The price of the line is editable: the new price prices the return.
    await user.clear(priceInput())
    await user.type(priceInput(), '2.5')
    fireEvent.blur(priceInput())
    await waitFor(() => expect(priceInput().value).toBe('2.5'))

    // The quantity of the line is editable: the count the cashier types is a
    // count of goods that go back, so the line carries it negative.
    await user.clear(quantityInput())
    await user.type(quantityInput(), '2')
    fireEvent.blur(quantityInput())
    await waitFor(() => expect(quantityInput().value).toBe('-2'))

    // The refund opens once the pricing reads are done, and sends the return.
    await waitFor(() => expect(screen.getByTestId('pos-payment')).toBeEnabled())
    await user.click(screen.getByTestId('pos-payment'))
    const dialog = await screen.findByRole('dialog', { name: 'Process Refund' })
    await user.click(within(dialog).getByTestId('pos-submit'))

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true),
    )
    const request = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse(String((request?.[1] as RequestInit | undefined)?.body))

    expect(body.isReturn).toBe(true)
    expect(body).not.toHaveProperty('returnAgainst')
    expect(body).not.toHaveProperty('refundTenders')
    expect(body.refundMethod).toBe('cash')
    expect(body.paymentMethod).toBe('cash')
    expect(body.refundAmount).toBe(5)
    expect(body.subtotal).toBe(-5)
    expect(body.total).toBe(-5)
    expect(body.discount).toBe(0)
    expect(body.tax).toBe(0)
    expect(body.cartItems).toHaveLength(1)
    expect(body.cartItems[0]).toMatchObject({
      itemId: ITEM_ID,
      name: 'Returnable Item',
      quantity: -2,
      unitPrice: 2.5,
      total: -5,
    })
    expect(body.cartItems[0].originalSaleItemId).toBeUndefined()

    // The return is done: the line leaves the cart.
    await waitFor(() => expect(screen.queryByText('Returnable Item')).not.toBeInTheDocument())
  }, 30000)

  it('shows the whole manual return as store credit when the credit refund method is selected (GR-003)', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))

    const customerInput = (await screen.findAllByRole('combobox'))[0]
    await user.click(customerInput)
    await user.click(await screen.findByRole('option', { name: 'Return Customer' }))

    await user.click(screen.getByTestId('add-item'))
    expect(await screen.findByText('Returnable Item')).toBeInTheDocument()

    await waitFor(() => expect(screen.getByTestId('pos-payment')).toBeEnabled())
    await user.click(screen.getByTestId('pos-payment'))
    const dialog = await screen.findByRole('dialog', { name: 'Process Refund' })
    await user.click(within(dialog).getByRole('button', { name: 'Credit' }))

    const moneyPart = within(dialog).getByText('Paid back in money')
    expect(moneyPart.parentElement).toHaveTextContent('0.000')
    const storeCreditPart = within(dialog).getByText('Goes to the store credit of the customer')
    expect(storeCreditPart.parentElement).toHaveTextContent('1.235')
  }, 30000)

  it('refuses a serial-tracked item in a manual return and tells the cashier to use the invoice (GR-002)', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
    await user.click(screen.getByTestId('add-serial-item'))

    expect(toast.warning).toHaveBeenCalledWith(
      'Serial-tracked items can only be returned from the original invoice',
    )
    expect(screen.queryByText('Serialized Item')).not.toBeInTheDocument()
  }, 30000)

  it('removes a fractional manual return line when + would make its quantity positive (GR-004)', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
    await user.click(screen.getByTestId('add-item'))
    expect(await screen.findByText('Returnable Item')).toBeInTheDocument()

    // The field remounts when the line quantity changes (its key carries the
    // quantity), so it is read again on every check instead of holding the
    // node that was typed into.
    const quantityInput = () =>
      screen.getByRole('spinbutton', {
        name: 'Quantity of Returnable Item',
      }) as HTMLInputElement
    await user.clear(quantityInput())
    await user.type(quantityInput(), '0.5')
    fireEvent.blur(quantityInput())
    await waitFor(() => expect(quantityInput().value).toBe('-0.5'))

    await user.click(screen.getByRole('button', { name: 'Increase quantity' }))

    await waitFor(() => expect(screen.queryByText('Returnable Item')).not.toBeInTheDocument())
  }, 30000)

  it('shows the negative sign of a manual-return line and keeps a typed positive count negative in the box', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
    await user.click(screen.getByTestId('add-item'))
    expect(await screen.findByText('Returnable Item')).toBeInTheDocument()

    const quantityInput = () =>
      screen.getByRole('spinbutton', {
        name: 'Quantity of Returnable Item',
      }) as HTMLInputElement

    // The initial line is stored negative and the box shows the same sign.
    expect(quantityInput().value).toBe('-1')

    // Typing the positive count 1 keeps the stored quantity at -1 and the
    // field is redrawn with the negative sign instead of showing "1".
    await user.clear(quantityInput())
    await user.type(quantityInput(), '1')
    fireEvent.blur(quantityInput())
    await waitFor(() => expect(quantityInput().value).toBe('-1'))

    // A positive count is still stored negative: 2 becomes -2.
    await user.clear(quantityInput())
    await user.type(quantityInput(), '2')
    fireEvent.blur(quantityInput())
    await waitFor(() => expect(quantityInput().value).toBe('-2'))
  }, 30000)

  it('keeps focus on another line quantity field when a quantity field blurs (GR-003)', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
    await user.click(screen.getByTestId('add-item'))
    await user.click(screen.getByTestId('add-second-item'))
    expect(await screen.findByText('Returnable Item')).toBeInTheDocument()
    expect(await screen.findByText('Second Item')).toBeInTheDocument()

    const firstQuantity = () =>
      screen.getByRole('spinbutton', { name: 'Quantity of Returnable Item' }) as HTMLInputElement
    const secondQuantity = () =>
      screen.getByRole('spinbutton', { name: 'Quantity of Second Item' }) as HTMLInputElement
    const secondNode = secondQuantity()

    act(() => {
      firstQuantity().focus()
      secondNode.focus()
    })

    expect(firstQuantity().value).toBe('-1')
    expect(secondQuantity()).toBe(secondNode)
    expect(secondNode).toHaveFocus()
  }, 30000)

  it('accumulates two rapid additions of a return line in the same batch (GR-005)', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RETAIL_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByTestId('pos-returns'))
    await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
    const addButton = screen.getByTestId('add-item-twice')
    act(() => {
      addButton.click()
    })

    expect(await screen.findByText('Returnable Item')).toBeInTheDocument()
    const quantityInput = () =>
      screen.getByRole('spinbutton', { name: 'Quantity of Returnable Item' }) as HTMLInputElement
    await waitFor(() => expect(quantityInput().value).toBe('-2'))
    expect(screen.getAllByText('Returnable Item')).toHaveLength(1)
    expect(toast.success).toHaveBeenCalledTimes(1)
  }, 30000)

  it('adds a manual-return line with one success toast and no React render warning under StrictMode', async () => {
    const user = userEvent.setup({ delay: null })
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderWithIntl(
        <React.StrictMode>
          <CompanyContextProvider value={RETAIL_COMPANY}>
            <POSPage />
          </CompanyContextProvider>
        </React.StrictMode>,
        { locale: 'en' },
      )

      await user.click(await screen.findByTestId('pos-returns'))
      await user.click(await screen.findByRole('button', { name: 'manual-entry' }))
      await user.click(screen.getByTestId('add-item'))

      expect(await screen.findByText('Returnable Item')).toBeInTheDocument()
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Returnable Item added for return'),
      )
      expect(toast.success).toHaveBeenCalledTimes(1)
      const logs = errorSpy.mock.calls.flat().map((value) => String(value)).join('\n')
      expect(logs).not.toContain('Cannot update a component')
      expect(logs).not.toContain('while rendering a different component')
    } finally {
      errorSpy.mockRestore()
    }
  }, 30000)
})
