import { screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
}))

const mockPrintLabels = jest.fn()
jest.mock('@/lib/labels/label-print', () => ({
  printLabels: (...args: unknown[]) => mockPrintLabels(...args),
}))

jest.mock('@/lib/labels/label-renderer', () => ({
  renderLabelHtml: jest.fn(async () => '<div>Rendered Label</div>'),
  encodePriceCode: jest.fn((v: number) => String(v)),
  calculateAutoFitFontSize: jest.fn(() => 8),
  getShapeBorderRadius: jest.fn(() => ''),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { clearAsyncSelectCache } from '@/components/ui/async-creatable-select'
import { toast } from '@/components/ui/toast'
import BarcodePrintPage from '@/app/c/[slug]/barcode/print/page'
import type { LabelTemplate } from '@/lib/labels/types'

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

const TEMPLATES: LabelTemplate[] = [
  {
    id: 'tpl-1',
    tenantId: 'tenant-1',
    name: 'Compact Tag',
    description: null,
    widthMm: 38,
    heightMm: 25,
    labelShape: 'rectangle',
    cornerRadius: null,
    elements: [],
    isDefault: false,
    isActive: true,
    createdBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl-2',
    tenantId: 'tenant-1',
    name: 'Standard Price Tag',
    description: 'Default retail label',
    widthMm: 50,
    heightMm: 30,
    labelShape: 'rectangle',
    cornerRadius: null,
    elements: [],
    isDefault: true,
    isActive: true,
    createdBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
]

const ITEMS_RESPONSE = {
  data: [
    {
      id: 'item-1',
      name: 'Brake Pad',
      sku: 'BP-01',
      barcode: '1234567890128',
      sellingPrice: '12.500',
      costPrice: '8.000',
      brand: 'Brembo',
      oemPartNumber: null,
      pluCode: null,
      category: { name: 'Brakes' },
      unit: 'pcs',
      weight: null,
      dimensions: null,
      imageUrl: null,
    },
    {
      id: 'item-2',
      name: 'Oil Filter',
      sku: 'OF-02',
      barcode: null,
      sellingPrice: '3.250',
      costPrice: '1.500',
      brand: null,
      oemPartNumber: null,
      pluCode: null,
      category: null,
      unit: 'pcs',
      weight: null,
      dimensions: null,
      imageUrl: null,
    },
    {
      id: 'item-3',
      name: 'Premium Filter',
      sku: 'PF-03',
      barcode: '9876543210123',
      sellingPrice: '1234.500',
      costPrice: '1000.000',
      brand: null,
      oemPartNumber: null,
      pluCode: null,
      category: null,
      unit: 'pcs',
      weight: null,
      dimensions: null,
      imageUrl: null,
    },
  ],
}

function createFetchMock(overrides?: {
  templatesOk?: boolean
  templates?: LabelTemplate[]
  codeWord?: string
}) {
  const templatesOk = overrides?.templatesOk ?? true
  const templates = overrides?.templates ?? TEMPLATES
  const codeWord = overrides?.codeWord ?? 'MAKEPROFIT'

  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/label-templates') {
      if (!templatesOk) {
        return { ok: false, status: 500, json: async () => ({ error: 'Server error' }) } as Response
      }
      return { ok: true, status: 200, json: async () => templates } as Response
    }
    if (url === '/api/label-settings') {
      return { ok: true, status: 200, json: async () => ({ codeWord }) } as Response
    }
    if (url.startsWith('/api/items?')) {
      return { ok: true, status: 200, json: async () => ITEMS_RESPONSE } as Response
    }
    return { ok: false, status: 404, json: async () => ({ error: `Unexpected URL: ${url}` }) } as Response
  })
}

function renderPage(options?: { locale?: 'en' | 'ar' }) {
  const locale = options?.locale ?? 'en'
  return render(
    <CompanyContextProvider value={{ ...KWD_COMPANY, locale }}>
      <BarcodePrintPage />
    </CompanyContextProvider>,
    { locale },
  )
}

describe('BarcodePrintPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    clearAsyncSelectCache()
    mockPrintLabels.mockResolvedValue(true)
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('loads templates and settings on mount, auto-selects default template, and renders empty state with disabled print button', async () => {
    renderPage()

    expect(screen.getByRole('heading', { name: 'Print Barcode Labels' })).toBeInTheDocument()
    expect(screen.getByText('No items added yet')).toBeInTheDocument()

    const printButton = screen.getByRole('button', { name: 'Print Labels' })
    expect(printButton).toBeDisabled()

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/label-templates')
      expect(global.fetch).toHaveBeenCalledWith('/api/label-settings')
    })

    const [templateSelect, pageSizeSelect] = screen.getAllByRole('combobox').filter(
      (el) => el.tagName === 'SELECT',
    ) as HTMLSelectElement[]

    await waitFor(() => {
      expect(templateSelect.value).toBe('tpl-2')
    })
    expect(pageSizeSelect.value).toBe('Label')
    expect(screen.getByText('Add items to see preview')).toBeInTheDocument()
    expect(printButton).toBeDisabled()
  })

  it('searches items, adds selected item, increments quantity on duplicate selection, and enables print', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/label-templates')
    })

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/items?pageSize=15')
    })

    const option = await screen.findByRole('option', { name: 'Brake Pad (BP-01) [1234567890128]' })
    await user.click(option)

    expect(screen.queryByText('No items added yet')).not.toBeInTheDocument()
    const row = screen.getByRole('row', { name: /Brake Pad/ })
    expect(row).toHaveTextContent('SKU: BP-01')
    expect(within(row).getByText('1234567890128')).toBeInTheDocument()
    expect(row).toHaveTextContent('KWD 12.500')
    expect(within(row).getByRole('spinbutton')).toHaveValue(1)
    expect(screen.getByText(/1 item/)).toBeInTheDocument()
    expect(screen.getByText(/1 label total/)).toBeInTheDocument()

    const printButton = screen.getByRole('button', { name: 'Print Labels' })
    expect(printButton).toBeEnabled()

    // Selecting the same item again increments its quantity instead of duplicating the row
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Brake Pad (BP-01) [1234567890128]' }))

    expect(screen.getAllByRole('row', { name: /Brake Pad/ })).toHaveLength(1)
    expect(within(screen.getByRole('row', { name: /Brake Pad/ })).getByRole('spinbutton')).toHaveValue(2)
    expect(screen.getByText(/1 item/)).toBeInTheDocument()
    expect(screen.getByText(/2 labels total/)).toBeInTheDocument()
  })

  it('adjusts quantities with +/- buttons, clamps bounds, and removes items', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Oil Filter (OF-02)' }))

    const row = screen.getByRole('row', { name: /Oil Filter/ })
    const qtyInput = within(row).getByRole('spinbutton')
    const decrementBtn = within(row).getByRole('button', { name: 'Decrease quantity for Oil Filter' })
    const incrementBtn = within(row).getByRole('button', { name: 'Increase quantity for Oil Filter' })
    const removeBtn = within(row).getByTitle('Remove item')

    expect(decrementBtn).toBeDisabled()
    await user.click(incrementBtn)
    expect(qtyInput).toHaveValue(2)
    expect(decrementBtn).toBeEnabled()

    await user.click(decrementBtn)
    expect(qtyInput).toHaveValue(1)
    expect(decrementBtn).toBeDisabled()

    await user.clear(qtyInput)
    await user.type(qtyInput, '1500')
    expect(qtyInput).toHaveValue(999)
    expect(screen.getByText(/999 labels total/)).toBeInTheDocument()

    await user.click(removeBtn)
    expect(screen.getByText('No items added yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print Labels' })).toBeDisabled()
  })

  it('calls printLabels with selected template, items, sheet config, currency, tenantName, and codeWord', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    const [templateSelect, pageSizeSelect] = screen.getAllByRole('combobox').filter(
      (el) => el.tagName === 'SELECT',
    ) as HTMLSelectElement[]

    await waitFor(() => {
      expect(templateSelect.value).toBe('tpl-2')
    })

    await user.selectOptions(templateSelect, 'tpl-1')
    await user.selectOptions(pageSizeSelect, 'A4')

    const gapInput = screen.getByRole('spinbutton')
    expect(gapInput).toHaveValue(3)
    await user.clear(gapInput)
    await user.type(gapInput, '5')

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Brake Pad (BP-01) [1234567890128]' }))

    await user.click(screen.getByRole('button', { name: 'Print Labels' }))

    await waitFor(() => {
      expect(mockPrintLabels).toHaveBeenCalledTimes(1)
    })

    expect(mockPrintLabels).toHaveBeenCalledWith(
      TEMPLATES[0],
      [
        {
          item: {
            id: 'item-1',
            name: 'Brake Pad',
            sku: 'BP-01',
            barcode: '1234567890128',
            sellingPrice: '12.500',
            costPrice: '8.000',
            brand: 'Brembo',
            oemPartNumber: null,
            pluCode: null,
            category: 'Brakes',
            unit: 'pcs',
            weight: null,
            dimensions: null,
            imageUrl: null,
          },
          quantity: 1,
        },
      ],
      { labelsPerRow: 3, gapMm: 5, pageSize: 'A4' },
      'KWD',
      'Test Shop',
      'MAKEPROFIT',
      'KWD',
      'Barcode Labels',
      'en',
    )
  })

  it('shows error toast when templates fail to load on mount', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-templates') {
        throw new Error('Network down')
      }
      if (url === '/api/label-settings') {
        return { ok: true, status: 200, json: async () => ({ codeWord: '' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })

    renderPage()

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to load templates')
    })
    expect(screen.getByText('Select a template to see preview')).toBeInTheDocument()
  })

  it('shows error toast when printLabels returns false', async () => {
    const user = userEvent.setup({ delay: null })
    mockPrintLabels.mockResolvedValueOnce(false)

    renderPage()

    const [templateSelect] = screen.getAllByRole('combobox').filter(
      (el) => el.tagName === 'SELECT',
    ) as HTMLSelectElement[]
    await waitFor(() => {
      expect(templateSelect.value).toBe('tpl-2')
    })

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Oil Filter (OF-02)' }))

    await user.click(screen.getByRole('button', { name: 'Print Labels' }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to open print dialog')
    })
  })

  it('shows the visible price of a row grouped, and keeps the barcode of the row as it is stored', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(
      await screen.findByRole('option', {
        name: 'Premium Filter (PF-03) [9876543210123]',
      }),
    )

    const row = screen.getByRole('row', { name: /Premium Filter/ })
    // The price a person reads is grouped; the amount itself is not changed.
    expect(row).toHaveTextContent('KWD 1,234.500')
    // The barcode is a machine value: it stays as it is stored.
    expect(within(row).getByText('9876543210123')).toBeInTheDocument()
  })

  it.each([
    ['en', 'Letter (Sheet)', 'Search by name, SKU, or barcode...'],
    ['ar', 'ورق بحجم الرسائل الأمريكي', 'ابحث بالاسم أو رمز الصنف أو الباركود...'],
  ] as const)('shows paper and item search in %s', async (locale, paper, search) => {
    renderPage({ locale })
    expect(await screen.findByRole('option', { name: paper })).toHaveValue('Letter')
    expect(screen.getByPlaceholderText(search)).toBeInTheDocument()
  })

  it('writes the price of a row the same way in Arabic, with Latin digits', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage({ locale: 'ar' })

    await user.click(screen.getByRole('button', { name: 'عرض الخيارات' }))
    await user.click(
      await screen.findByRole('option', {
        name: 'Premium Filter (PF-03) [9876543210123]',
      }),
    )

    const row = screen.getByRole('row', { name: /Premium Filter/ })
    expect(row).toHaveTextContent('د.ك 1,234.500')
    expect(row.textContent).not.toMatch(/[٠-٩]/)
  })
})
