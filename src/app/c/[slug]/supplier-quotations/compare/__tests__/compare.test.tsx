import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/supplier-quotations/compare',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams('ids=q-carton,q-piece'),
}))

import QuotationComparePage from '@/app/c/[slug]/supplier-quotations/compare/page'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const COMPARE_RESPONSE = {
  quotations: [
    {
      id: 'q-carton',
      quotationNo: 'SQ-2026-0001',
      supplierName: 'Carton Supplier',
      status: 'received',
      validUntil: null,
      deliveryDays: 2,
      subtotal: '5.760',
      taxAmount: '0.000',
      total: '5.760',
    },
    {
      id: 'q-piece',
      quotationNo: 'SQ-2026-0002',
      supplierName: 'Piece Supplier',
      status: 'received',
      validUntil: null,
      deliveryDays: 3,
      subtotal: '6.000',
      taxAmount: '0.000',
      total: '6.000',
    },
  ],
  comparison: [
    {
      itemName: 'Widget',
      itemId: 'item-1',
      bestPrice: '0.240',
      bestQuotationId: 'q-carton',
      offers: [
        {
          quotationId: 'q-carton',
          unitPrice: '5.760',
          quantity: '1.000',
          tax: '0.000',
          total: '5.760',
          baseCost: '0.240',
          unitCode: 'carton',
          conversionFactor: '24.000000000',
          baseQuantity: '24.000',
        },
        {
          quotationId: 'q-piece',
          unitPrice: '0.250',
          quantity: '24.000',
          tax: '0.000',
          total: '6.000',
          baseCost: '0.250',
          unitCode: 'pcs',
          conversionFactor: '1.000000000',
          baseQuantity: '24.000',
        },
      ],
      quotations: {
        'q-carton': {
          quotationId: 'q-carton',
          unitPrice: '5.760',
          quantity: '1.000',
          tax: '0.000',
          total: '5.760',
          deliveryDays: 2,
        },
        'q-piece': {
          quotationId: 'q-piece',
          unitPrice: '0.250',
          quantity: '24.000',
          tax: '0.000',
          total: '6.000',
          deliveryDays: 3,
        },
      },
    },
  ],
}

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

function notFound(url: string): Response {
  return { ok: false, status: 404, json: async () => ({ error: `Unexpected URL: ${url}` }) } as Response
}

describe('QuotationComparePage base-unit comparison', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    __resetMyScopeCacheForTests()
    const mockFetch: jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]> = jest.fn(
      async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url.startsWith('/api/my/scope')) {
          return ok({ mode: 'company' })
        }
        if (url.startsWith('/api/supplier-quotations/compare?')) {
          return ok(COMPARE_RESPONSE)
        }
        return notFound(url)
      },
    )
    global.fetch = mockFetch as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function renderPage(locale: 'en' | 'ar' = 'en') {
    return renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, locale }}>
        <QuotationComparePage />
      </CompanyContextProvider>,
      { locale },
    )
  }

  it('highlights the carton quotation using exact base-unit cost and omits redundant base line on piece offer (EN)', async () => {
    renderPage('en')

    const itemCell = await screen.findByText('Widget')
    const itemRow = itemCell.closest('tr')
    expect(itemRow).not.toBeNull()
    const cells = within(itemRow!).getAllByRole('cell')
    expect(cells).toHaveLength(3)
    const cartonCell = cells[1]
    const pieceCell = cells[2]

    expect(screen.getAllByText('Best Price')).toHaveLength(1)
    expect(within(cartonCell).getByText('Best Price')).toBeInTheDocument()
    expect(within(pieceCell).queryByText('Best Price')).not.toBeInTheDocument()

    expect(within(cartonCell).getByText('carton')).toBeInTheDocument()
    const baseLine = within(cartonCell).getByText(/Base unit:/)
    expect(baseLine).toHaveTextContent('0.240')
    expect(within(pieceCell).queryByText(/Base unit:/)).not.toBeInTheDocument()
  })

  it('renders Arabic best-price badge and base-unit cost on the carton quotation (AR)', async () => {
    renderPage('ar')

    const itemCell = await screen.findByText('Widget')
    const itemRow = itemCell.closest('tr')
    expect(itemRow).not.toBeNull()
    const cells = within(itemRow!).getAllByRole('cell')
    expect(cells).toHaveLength(3)
    const cartonCell = cells[1]
    const pieceCell = cells[2]

    expect(screen.getAllByText('أفضل سعر')).toHaveLength(1)
    expect(within(cartonCell).getByText('أفضل سعر')).toBeInTheDocument()
    expect(within(pieceCell).queryByText('أفضل سعر')).not.toBeInTheDocument()

    expect(within(cartonCell).getByText('carton')).toBeInTheDocument()
    const baseLine = within(cartonCell).getByText(/الوحدة الأساسية:/)
    expect(baseLine).toHaveTextContent('0.240')
    expect(within(pieceCell).queryByText(/الوحدة الأساسية:/)).not.toBeInTheDocument()
  })
})
