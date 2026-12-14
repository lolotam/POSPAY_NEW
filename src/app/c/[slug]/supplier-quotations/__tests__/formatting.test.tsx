/**
 * Station 2.7e (T052): the total, the dates and the number of a supplier
 * quotation.
 *
 * The total of a quotation is money: it is read at the minor unit of the
 * currency of the tenant. The date a quotation stays valid until is a civil
 * date and it is written in the pattern of the tenant, and the day it was
 * written is the day of the tenant. The number of the quotation is a machine
 * value and it stays byte for byte.
 */

import * as React from 'react'
import { cleanup, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import SupplierQuotationsPage from '../page'

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', accountId: null, role: 'owner' } },
    status: 'authenticated',
  }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    refresh: jest.fn(),
  }),
  usePathname: () => '/c/test-shop/supplier-quotations',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({
    isRealtime: false,
    isConnected: false,
    refresh: jest.fn(),
    refreshAll: jest.fn(),
  }),
  useRealtimeDataMultiple: () => {},
  useRealtimeDataDocument: () => {},
}))

// The scope of the caller decides whether the screen is mounted at all.
jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({
    scope: { mode: 'company' },
    loading: false,
    refresh: jest.fn(),
  }),
}))

const BASE_COMPANY: CompanyContext = {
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

const QUOTATION = {
  id: 'quotation-1',
  quotationNo: 'SQ-2026-0001',
  supplierName: 'Al Rawabi',
  status: 'submitted',
  validUntil: '2026-02-01',
  deliveryDays: 7,
  total: '1234.500',
  supplierReference: 'REF-42',
  createdByName: 'Dana Root',
  createdAt: '2026-01-01T21:05:00.000Z',
}

const fetchMock = jest.fn()

function answer(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response
}

function answerFor(url: string): Response {
  if (url.startsWith('/api/supplier-quotations?')) {
    return answer({
      data: [QUOTATION],
      pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    })
  }
  return answer([])
}

interface RenderOptions {
  locale?: 'en' | 'ar'
  company?: Partial<CompanyContext>
}

function renderPage(options: RenderOptions = {}) {
  return renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, ...options.company }}>
      <SupplierQuotationsPage />
    </CompanyContextProvider>,
    { locale: options.locale ?? 'en' },
  )
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown) => answerFor(String(input)))
  global.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The money of a supplier quotation (T052)', () => {
  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('reads the total at the minor unit in %s', async (locale, prefix) => {
    renderPage({ locale })

    expect(await screen.findByText(`${prefix} 1,234.500`)).toBeInTheDocument()
  })

  it('reads the total of a riyal at two decimals', async () => {
    renderPage({ company: { currency: 'SAR' } })

    expect(await screen.findByText('SAR 1,234.50')).toBeInTheDocument()
  })
})

describe('The dates of a supplier quotation (T052)', () => {
  it('writes the day the quotation stays valid until in the pattern of the tenant', async () => {
    renderPage()

    expect(await screen.findByText('01/02/2026')).toBeInTheDocument()
  })

  it('writes the day the quotation was written in the pattern of the tenant', async () => {
    renderPage()

    // 21:05 UTC is 00:05 of the second of January in Kuwait.
    expect(await screen.findByText('02/01/2026')).toBeInTheDocument()
  })

  it('never writes a date the way the machine that runs the test writes it', async () => {
    renderPage()

    await screen.findByText('01/02/2026')
    expect(screen.queryByText(/Jan \d+, 2026/)).toBeNull()
  })
})

describe('The document number of a supplier quotation (T052)', () => {
  it('keeps the number of the quotation as it is stored', async () => {
    renderPage()

    expect(await screen.findByText('SQ-2026-0001')).toBeInTheDocument()
  })
})

describe('The Arabic of a supplier quotation (T052)', () => {
  it('keeps the Latin digits of the money and of the dates', async () => {
    renderPage({ locale: 'ar' })

    expect(await screen.findByText('د.ك 1,234.500')).toBeInTheDocument()
    expect(screen.queryByText(/[\u0660-\u0669]/)).toBeNull()
  })
})
