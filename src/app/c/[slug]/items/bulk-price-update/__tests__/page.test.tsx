import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import BulkPriceUpdatePage from '@/app/c/[slug]/items/bulk-price-update/page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
  usePathname: () => '/c/test-shop/items/bulk-price-update',
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/items/bulk-price-update' && init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ updated: 1, total: 1, errors: [] }),
      } as Response
    }
    if (url === '/api/items/bulk-price-update/preview' && init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ([
          {
            itemId: 'item-123',
            name: 'Brake Pad',
            sku: 'BP-01',
            currentCostPrice: '2.000',
            newCostPrice: '2.005',
            costPriceChanged: true,
            currentSellingPrice: '3.000',
            newSellingPrice: '3.125',
            sellingPriceChanged: true,
          },
        ]),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('BulkPriceUpdatePage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it.each([
    ['en', 'Item ID', 'Paste the item ID', 'Upload CSV'],
    ['ar', 'معرف الصنف', 'الصق معرّف الصنف', 'رفع ملف قيم مفصولة بفواصل (CSV)'],
  ] as const)('localizes the CSV instructions and manual item field in %s', (locale, label, placeholder, uploadLabel) => {
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <BulkPriceUpdatePage />
      </CompanyContextProvider>,
      { locale },
    )
    expect(screen.getByLabelText(label)).toHaveAttribute('placeholder', placeholder)
    expect(screen.getByRole('button', { name: uploadLabel })).toBeInTheDocument()
    expect(screen.getByText('item_id, cost_price, selling_price')).toHaveAttribute('dir', 'ltr')
  })

  it('queues manual entry with 3-decimal prices and submits exact parsed numbers', async () => {
    const user = userEvent.setup({ delay: null })
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <BulkPriceUpdatePage />
      </CompanyContextProvider>,
    )

    expect(screen.getByText('0 items queued')).toBeInTheDocument()
    const addButton = screen.getByRole('button', { name: 'Add' })
    expect(addButton).toBeDisabled()

    const itemIdInput = screen.getByLabelText('Item ID')
    const [costInput, sellingInput] = screen.getAllByRole('spinbutton')

    await user.type(itemIdInput, 'item-123')
    await user.type(costInput, '2.005')
    await user.type(sellingInput, '3.125')

    expect(addButton).not.toBeDisabled()
    await user.click(addButton)

    expect(await screen.findByText('1 items queued')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Apply Updates' }))

    expect(confirmSpy).toHaveBeenCalledWith('Apply price updates to 1 items?')

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/items/bulk-price-update',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/items/bulk-price-update' && init?.method === 'POST',
    )
    expect(JSON.parse(postCall[1].body)).toEqual({
      updates: [
        {
          itemId: 'item-123',
          costPrice: 2.005,
          sellingPrice: 3.125,
        },
      ],
    })

    expect(await screen.findByText('Updated 1 of 1 items')).toBeInTheDocument()
  })

  it('previews queued updates and clears queue when Clear All is clicked', async () => {
    const user = userEvent.setup({ delay: null })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <BulkPriceUpdatePage />
      </CompanyContextProvider>,
    )

    await user.type(screen.getByLabelText('Item ID'), 'item-123')
    const [costInput, sellingInput] = screen.getAllByRole('spinbutton')
    await user.type(costInput, '2.005')
    await user.type(sellingInput, '3.125')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    await user.click(screen.getByRole('button', { name: 'Preview Changes' }))
    expect(await screen.findByText('Preview (1 items)')).toBeInTheDocument()
    expect(screen.getByText('Brake Pad')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clear All' }))
    expect(await screen.findByText('0 items queued')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply Updates' })).not.toBeInTheDocument()
  })
})
