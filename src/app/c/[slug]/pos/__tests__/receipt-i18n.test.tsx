import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { quickPrint } from '@/hooks/usePrint'
import POSPage from '../page'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/hooks/usePrint', () => ({
  quickPrint: jest.fn(async () => true),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

// The customer and vehicle dialogs are not part of this flow, and their module
// pulls the server-side auth helpers into the jsdom bundle.
jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

// The register panes are not what this suite exercises; the sale flow and the
// receipt builder are. The index is mocked as a whole because the sales
// dashboard it exports pulls the server-side auth helpers into the jsdom bundle.
jest.mock('@/components/pos', () => {
  const { POSPaymentModal } = jest.requireActual('@/components/pos/POSPaymentModal')
  const { SaleSuccessModal } = jest.requireActual('@/components/pos/SaleSuccessModal')
  return {
    ShiftOpenModal: () => null,
    ShiftCloseModal: () => null,
    DiscountModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: () => null,
    VehicleMismatchDialog: () => null,
    ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
      <button
        type="button"
        onClick={() =>
          onAddToCart({
            id: 'item-1',
            name: 'Espresso Beans',
            sku: null,
            barcode: null,
            sellingPrice: '10.000',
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
    ),
    CartPanel: ({ onOpenPayment }: { onOpenPayment: () => void }) => (
      <button type="button" onClick={onOpenPayment}>
        open-payment
      </button>
    ),
    POSPaymentModal,
    SaleSuccessModal,
  }
})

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

const LABELS = {
  en: {
    completeSale: 'Complete Sale',
    printReceipt: 'Print Receipt',
  },
  ar: {
    completeSale: 'إتمام البيع',
    printReceipt: 'طباعة الإيصال',
  },
}

function makeShift(overrides: { printOnComplete?: boolean; receiptFooter?: string | null } = {}) {
  return {
    id: 'shift-1',
    entryNumber: 'POS-OPEN-1',
    openingTime: '2026-12-05T08:00:00.000Z',
    status: 'open',
    warehouse: { id: 'wh-1', name: 'Main Warehouse' },
    posProfile: {
      id: 'profile-1',
      name: 'Main Profile',
      costCenterId: null,
      applyDiscountOn: 'subtotal',
      allowDiscountChange: true,
      maxDiscountPercent: '100',
      allowRateChange: false,
      printReceiptOnComplete: overrides.printOnComplete ?? false,
      skipPrintPreview: true,
      receiptPrintFormat: '80mm',
      receiptHeader: null,
      receiptFooter: overrides.receiptFooter === undefined ? 'Thanks <script>alert("x")</script>' : overrides.receiptFooter,
      showLogoOnReceipt: false,
      paymentMethods: [
        { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
        { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
      ],
    },
  }
}

const SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-001',
  createdAt: '2026-12-05T10:00:00.000Z',
  customerName: 'Ahmed & <b>Bold</b>',
  subtotal: '10.000',
  discountAmount: '1.000',
  taxAmount: '0.500',
  total: '9.500',
  items: [
    {
      id: 'line-1',
      itemName: 'Espresso Beans',
      quantity: '1',
      unitPrice: '10.000',
      discount: '1.000',
      total: '10.000',
      serialNumberIds: ['sn-1'],
    },
  ],
  payments: [
    { id: 'pay-1', method: 'cash', amount: '9.500' },
    { id: 'pay-2', method: 'loyalty_points', amount: '0.000' },
  ],
}

describe('POS receipt i18n', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    // jsdom lacks Web Animations API, CSS.supports, ResizeObserver and performance entries.
    Element.prototype.getAnimations = () => []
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
    // The register renders both panes on a desktop width.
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
    fetchMock.mockReset()
    ;(quickPrint as jest.Mock).mockClear()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  function mockApi(shift: unknown) {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const ok = (data: unknown) => ({
        ok: true,
        status: 200,
        json: async () => data,
      })
      if (url.startsWith('/api/pos-opening-entries?current=true')) return ok({ shift })
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/categories')) return ok([])
      if (url.startsWith('/api/customers')) return ok([])
      if (url.startsWith('/api/held-sales')) return ok([])
      if (url.startsWith('/api/tenant')) {
        return ok({
          name: 'Test Shop',
          phone: '+965 1234 5678',
          address: 'Kuwait City',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
        })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({})
      if (url.startsWith('/api/serial-numbers/by-ids')) {
        return ok([{ id: 'sn-1', serialNumber: 'SN-001' }])
      }
      if (url.startsWith('/api/print-settings')) return ok({})
      if (url === '/api/sales' && method === 'POST') {
        return ok({ id: 'sale-1', invoiceNo: SALE.invoiceNo, total: SALE.total })
      }
      if (url.startsWith('/api/sales/')) return ok(SALE)
      return ok([])
    })
  }

  async function completeSale(locale: 'en' | 'ar', shift: unknown) {
    mockApi(shift)
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale },
    )

    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: LABELS[locale].completeSale }))
    return user
  }

  function lastPrintCall() {
    const mock = quickPrint as jest.Mock
    const call = mock.mock.calls[mock.mock.calls.length - 1]
    return { documentType: call[0], title: call[1], html: call[2], options: call[3] }
  }

  it('prints an English receipt with the translated labels, the raw values and the paper size', async () => {
    const user = await completeSale('en', makeShift())

    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()

    expect(print.documentType).toBe('receipt')
    expect(print.title).toBe('Receipt-INV-001')
    expect(print.options).toEqual({ paperSize: 'thermal_80mm' })

    // The fragment carries the language and the direction.
    expect(print.html).toContain('lang="en"')
    expect(print.html).toContain('dir="ltr"')

    // The receipt labels are the English ones, character for character.
    expect(print.html).toContain('Receipt:')
    expect(print.html).toContain('Date:')
    expect(print.html).toContain('Customer:')
    expect(print.html).toContain('Subtotal:')
    expect(print.html).toContain('Discount:')
    expect(print.html).toContain('Tax:')
    expect(print.html).toContain('TOTAL:')
    expect(print.html).toContain('S/N: ')

    // The invoice number and the serial number are isolated as Latin runs.
    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('<bdi dir="ltr">SN-001</bdi>')

    // Every dynamic text is escaped.
    expect(print.html).toContain('Ahmed &amp; &lt;b&gt;Bold&lt;/b&gt;')
    expect(print.html).toContain('Thanks &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(print.html).not.toContain('<script>')

    // An unknown tender keeps its raw code.
    expect(print.html).toContain('loyalty_points')
    expect(print.html).toContain('Cash')
  })

  it('prints an Arabic receipt with the Arabic labels and the same money strings', async () => {
    const user = await completeSale('ar', makeShift())

    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()

    expect(print.title).toBe('إيصال-INV-001')
    expect(print.options).toEqual({ paperSize: 'thermal_80mm' })

    expect(print.html).toContain('lang="ar"')
    expect(print.html).toContain('dir="rtl"')

    expect(print.html).toContain('الإيصال:')
    expect(print.html).toContain('التاريخ:')
    expect(print.html).toContain('العميل:')
    expect(print.html).toContain('المجموع الفرعي:')
    expect(print.html).toContain('الخصم:')
    expect(print.html).toContain('الضريبة:')
    expect(print.html).toContain('الإجمالي:')
    expect(print.html).toContain('الرقم التسلسلي: ')

    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('<bdi dir="ltr">SN-001</bdi>')

    // The money strings are the same in both languages.
    expect(print.html).toContain('10.000')
    expect(print.html).toContain('9.500')
    expect(print.html).toContain('1.000')
    expect(print.html).toContain('0.500')
    expect(print.html).toContain('KWD 9.500')
  })

  it('keeps the tenant receipt footer', async () => {
    const user = await completeSale('en', makeShift({ receiptFooter: 'Tenant footer' }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('Tenant footer')
  })

  it('falls back to the default receipt footer when the tenant has none', async () => {
    const user = await completeSale('en', makeShift({ receiptFooter: null }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('Thank you for your purchase!')
  })

  it('falls back to the Arabic default receipt footer when the tenant has none', async () => {
    const user = await completeSale('ar', makeShift({ receiptFooter: null }))
    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('شكراً لتسوقك!')
  })

  it('prints through the automatic path when the POS profile prints on completion', async () => {
    await completeSale('en', makeShift({ printOnComplete: true }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()
    expect(print.title).toBe('Receipt-INV-001')
    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('lang="en"')
  })
})
