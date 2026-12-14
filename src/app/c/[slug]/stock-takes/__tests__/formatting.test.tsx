/**
 * Station 2.7e (T051): the dates and the money of the stock takes.
 *
 * A stock take is a count: the number of the count is a machine value and it
 * is read as it is stored. The day of the count, the day it started and the
 * day it ended are calendar days, written in the pattern of the company and
 * in the zone of the company.
 *
 * The value of a variance is money: it is the difference of the quantity
 * times the cost of the item, and the screen computes it with the arithmetic
 * of the server, so the screen and the route read one number.
 */

import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import StockTakesPage from '../page'
import StockTakeDetailPage from '../[id]/page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    prefetch: jest.fn(),
    refresh: jest.fn(),
  }),
  useParams: () => ({ id: 'st-1', slug: 'test-shop' }),
  usePathname: () => '/c/test-shop/stock-takes/st-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', accountId: null, role: 'owner' } },
    status: 'authenticated',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({
    isRealtime: false,
    isConnected: false,
    refresh: jest.fn(),
    refreshAll: jest.fn(),
  }),
  useRealtimeDocument: () => ({
    isRealtime: false,
    isConnected: false,
    refresh: jest.fn(),
    otherUsers: [],
  }),
}))

/**
 * The count of the fixtures.
 *
 * It was written at 21:05 UTC, which is 00:05 of the next day in Kuwait: the
 * day of the count is the second of January.
 */
const STOCK_TAKE = {
  id: 'st-1',
  countNo: 'SC-2026-0001',
  warehouseId: 'wh-1',
  warehouseName: 'Main Warehouse',
  status: 'in_progress',
  countType: 'full',
  categoryName: null,
  notes: null,
  createdByName: 'Dana Root',
  approvedBy: null,
  approvedAt: null,
  startedAt: '2026-01-02T09:30:00.000Z',
  completedAt: null,
  totalItems: 10,
  itemsCounted: 5,
  varianceCount: 1,
  totalVarianceValue: '1234.500',
  cancellationReason: null,
  createdAt: '2026-01-01T21:05:00.000Z',
  updatedAt: '2026-01-02T09:30:00.000Z',
  items: [
    {
      id: 'sti-1',
      itemId: 'item-1',
      itemName: 'Brake Pad',
      itemSku: 'BP-01',
      binLocation: 'A-1',
      expectedQuantity: '10.000',
      countedQuantity: '12.500',
      variance: '2.500',
      // What the server stored: 2.500 times 0.987, rounded once at the
      // decimals of the dinar.
      varianceValue: '2.468',
      costPrice: '0.987',
      countedBy: null,
      countedAt: null,
      notes: null,
    },
    {
      id: 'sti-2',
      itemId: 'item-2',
      itemName: 'Oil Filter',
      itemSku: 'OF-02',
      binLocation: 'A-2',
      expectedQuantity: '10.000',
      countedQuantity: '12.000',
      variance: '2.000',
      // A record written when the server multiplied first: 2.000 times a cost
      // of 0.1255 is 0.251. Rounding the cost before multiplying gives 0.252.
      varianceValue: '0.251',
      costPrice: '0.1255',
      countedBy: null,
      countedAt: null,
      notes: null,
    },
    {
      id: 'sti-3',
      itemId: 'item-3',
      itemName: 'Wiper Blade',
      itemSku: 'WB-03',
      binLocation: 'A-3',
      // 0.3 minus 0.1 is 0.19999999999999998 in floats.
      expectedQuantity: '0.100',
      countedQuantity: '0.300',
      variance: '0.200',
      varianceValue: null,
      costPrice: '2.000',
      countedBy: null,
      countedAt: null,
      notes: null,
    },
  ],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [
      {
        id: 'st-1',
        countNo: 'SC-2026-0001',
        warehouseId: 'wh-1',
        warehouseName: 'Main Warehouse',
        status: 'in_progress',
        countType: 'full',
        totalItems: 10,
        itemsCounted: 5,
        varianceCount: 1,
        totalVarianceValue: '1234.500',
        createdByName: 'Dana Root',
        createdAt: '2026-01-01T21:05:00.000Z',
        completedAt: null,
      },
    ],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
  }),
  useRealtimeData: () => undefined,
  useRealtimeDataMultiple: () => undefined,
  useRealtimeDocument: () => undefined,
}))

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response
}

const originalFetch = global.fetch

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
})

beforeEach(() => {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/stock-takes/')) {
      return jsonResponse(STOCK_TAKE)
    }
    if (url.startsWith('/api/warehouses')) {
      return jsonResponse({ data: [] })
    }
    return jsonResponse([])
  }) as unknown as typeof fetch
})

afterEach(() => {
  global.fetch = originalFetch
  jest.clearAllMocks()
})

it.each([
  ['en', 'Error in creation'],
  ['ar', 'خطأ في الإنشاء'],
] as const)('translates a stored stock-take cancellation reason in %s', async (locale, label) => {
  const fetchMock = jest.mocked(global.fetch)
  const fallback = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).startsWith('/api/stock-takes/')) {
      return jsonResponse({ ...STOCK_TAKE, status: 'cancelled', cancellationReason: 'Error in creation' })
    }
    return fallback(input, init)
  })
  renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <StockTakeDetailPage />
    </CompanyContextProvider>,
    { locale },
  )
  expect(await screen.findByText(label)).toBeInTheDocument()
})

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
}

function renderList(options?: { locale?: 'en' | 'ar' }) {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <StockTakesPage />
    </CompanyContextProvider>,
    { locale: options?.locale ?? 'en' },
  )
}

function renderDetail(options?: { locale?: 'en' | 'ar' }) {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <StockTakeDetailPage />
    </CompanyContextProvider>,
    { locale: options?.locale ?? 'en' },
  )
}

describe('The dates and the money of the stock takes (T051)', () => {
  it('writes the day of the count in the pattern and in the zone of the company', () => {
    renderList()

    // 21:05 UTC is 00:05 of the second of January in Kuwait.
    expect(screen.getByText('02/01/2026')).toBeInTheDocument()
  })

  it('keeps the number of the count as it is stored', () => {
    renderList()

    expect(screen.getByText('SC-2026-0001')).toBeInTheDocument()
  })

  it('writes the day the count started in the pattern of the company', async () => {
    renderDetail()

    expect(await screen.findByText(/02\/01\/2026/)).toBeInTheDocument()
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('shows the total of the variance as the server stored it in %s', async (locale, prefix) => {
    renderDetail({ locale })

    expect(await screen.findByText(`${prefix} 1,234.500`)).toBeInTheDocument()
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('shows the value of the variance of the row as the server stored it in %s', async (locale, prefix) => {
    renderDetail({ locale })

    // The server stored 2.468 for a variance of 2.500 times a cost of 0.987.
    expect(await screen.findByText(`${prefix} 2.468`)).toBeInTheDocument()
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('shows the value a historical row carries, not a cost rounded before multiplying in %s', async (locale, prefix) => {
    renderDetail({ locale })

    expect(await screen.findByText(`${prefix} 0.251`)).toBeInTheDocument()
    expect(screen.queryByText(`${prefix} 0.252`)).not.toBeInTheDocument()
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('computes the value of a variance whose float difference carries noise (0.3 - 0.1) in %s', async (locale, prefix) => {
    renderDetail({ locale })

    expect(await screen.findByText(`${prefix} 0.400`)).toBeInTheDocument()
  })

  it('keeps the quantity of the row as it was counted', async () => {
    renderDetail()

    expect(await screen.findByDisplayValue('12.500')).toBeInTheDocument()
  })

  it('writes the same day in Arabic, with Latin digits', async () => {
    renderList({ locale: 'ar' })

    expect(screen.getByText('02/01/2026')).toBeInTheDocument()
    await waitFor(() => {
      expect(document.body.textContent).not.toMatch(/[٠-٩]/)
    })
  })
})
