import { screen, waitFor, within } from '@testing-library/react'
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

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import AgedPayablesPage from '@/app/c/[slug]/reports/aged-payables/page'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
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

const REPORT_RESPONSE = {
  data: [
    {
      supplierId: 'sup-1',
      supplierName: 'Al-Noor Parts',
      current: 4.72,
      days30: 0.125,
      days60: 0,
      days90Plus: 10,
      total: 14.845,
    },
    {
      supplierId: 'sup-2',
      supplierName: 'Gulf Motors',
      current: 0,
      days30: 2.5,
      days60: 5.1,
      days90Plus: 0,
      total: 7.6,
    },
  ],
  summary: {
    current: 4.72,
    days30: 2.625,
    days60: 5.1,
    days90Plus: 10,
    total: 22.445,
    supplierCount: 2,
  },
  asOfDate: '2026-12-04',
}

const UPDATED_REPORT_RESPONSE = {
  data: [
    {
      supplierId: 'sup-1',
      supplierName: 'Al-Noor Parts',
      current: 1.005,
      days30: 0,
      days60: 0,
      days90Plus: 0,
      total: 1.005,
    },
  ],
  summary: {
    current: 1.005,
    days30: 0,
    days60: 0,
    days90Plus: 0,
    total: 1.005,
    supplierCount: 1,
  },
  asOfDate: '2026-11-15',
}

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/reports/aged-payables?asOfDate=2026-11-15') {
      return {
        ok: true,
        status: 200,
        json: async () => UPDATED_REPORT_RESPONSE,
      } as Response
    }
    if (url.startsWith('/api/reports/aged-payables?')) {
      return {
        ok: true,
        status: 200,
        json: async () => REPORT_RESPONSE,
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('AgedPayablesPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-04T12:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('renders three-decimal bucket cells, cards and totals in %s', async (locale, prefix) => {
    const today = new Date().toISOString().slice(0, 10)

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <AgedPayablesPage />
      </CompanyContextProvider>,
      { locale },
    )

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(`/api/reports/aged-payables?asOfDate=${today}`)
    })

    const row1 = await screen.findByRole('row', { name: /Al-Noor Parts/ })
    const row2 = screen.getByRole('row', { name: /Gulf Motors/ })
    const totalLabel = locale === 'ar' ? 'الإجمالي' : 'Total'
    const totalRow = screen.getByRole('row', { name: new RegExp(`^${totalLabel} `) })

    expect(within(row1).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Al-Noor Parts',
      `${prefix} 4.720`,
      `${prefix} 0.125`,
      '-',
      `${prefix} 10.000`,
      `${prefix} 14.845`,
    ])

    expect(within(row2).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Gulf Motors',
      '-',
      `${prefix} 2.500`,
      `${prefix} 5.100`,
      '-',
      `${prefix} 7.600`,
    ])

    expect(within(totalRow).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      totalLabel,
      `${prefix} 4.720`,
      `${prefix} 2.625`,
      `${prefix} 5.100`,
      `${prefix} 10.000`,
      `${prefix} 22.445`,
    ])

    expect(screen.getByText(locale === 'ar' ? 'موردان' : '2 suppliers')).toBeInTheDocument()
    expect(screen.getAllByText(`${prefix} 22.445`)).toHaveLength(2)
    expect(screen.getAllByText(`${prefix} 2.625`)).toHaveLength(2)
  })

  it('sends updated asOfDate param when Generate is clicked and updates rendered report', async () => {
    const user = userEvent.setup({ delay: null })
    const today = new Date().toISOString().slice(0, 10)

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <AgedPayablesPage />
      </CompanyContextProvider>,
    )

    await screen.findByRole('row', { name: /Al-Noor Parts/ })

    const dateInput = screen.getByDisplayValue(today)
    await user.clear(dateInput)
    await user.type(dateInput, '2026-11-15')

    await user.click(screen.getByRole('button', { name: 'Generate' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/reports/aged-payables?asOfDate=2026-11-15')
    })

    expect(screen.queryByRole('row', { name: /Gulf Motors/ })).not.toBeInTheDocument()
    const updatedRow = await screen.findByRole('row', { name: /Al-Noor Parts/ })
    expect(within(updatedRow).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Al-Noor Parts',
      'KWD 1.005',
      '-',
      '-',
      '-',
      'KWD 1.005',
    ])
    expect(screen.getByText('1 supplier')).toBeInTheDocument()
  })
})
