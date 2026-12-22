import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const mockPush = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
  usePathname: () => '/c/test-shop/layaways',
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner', businessType: 'retail' } }, status: 'authenticated' }),
}))

const mockUseRealtimeData = jest.fn((_callback?: unknown, _options?: unknown) => ({ isRealtime: false, refresh: jest.fn() }))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: unknown, options?: unknown) => mockUseRealtimeData(callback, options),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import LayawaysPage from '@/app/c/[slug]/layaways/page'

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

const BASE_COMPANY: CompanyContext = {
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

const LAYAWAY = {
  id: 'layaway-1',
  layawayNo: 'LW-2026-0007',
  customerId: 'customer-1',
  customerName: 'Fatima Al-Sabah',
  subtotal: '12.500',
  taxAmount: '0.000',
  total: '12.500',
  depositAmount: '2.500',
  paidAmount: '2.500',
  balanceDue: '10.000',
  status: 'active',
  dueDate: '2026-12-20T00:00:00.000Z',
  notes: null,
  cancellationReason: null,
  createdByName: 'Owner',
  createdAt: '2026-12-05T09:00:00.000Z',
}


/**
 * A layaway of a wide amount: the list keeps every digit of it and groups
 * the whole part the way the language writes it.
 */
const WIDE_LAYAWAY = {
  id: 'layaway-2',
  layawayNo: 'LW-2026-0008',
  customerId: 'customer-2',
  customerName: 'Ahmed Al-Sabah',
  subtotal: '1234567.890',
  taxAmount: '0.000',
  total: '1234567.890',
  depositAmount: '1234567.890',
  paidAmount: '1234567.890',
  balanceDue: '0.000',
  status: 'active',
  dueDate: '2026-12-25T00:00:00.000Z',
  notes: null,
  cancellationReason: null,
  createdByName: 'Owner',
  createdAt: '2026-12-06T09:00:00.000Z',
}
const mockFetch = jest.fn()

afterEach(() => {
  jest.useRealTimers()
})

beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-12T12:00:00.000Z'),
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask',
      'requestAnimationFrame', 'cancelAnimationFrame', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  })
  mockFetch.mockReset()
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: [LAYAWAY, WIDE_LAYAWAY],
      pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    }),
  })
  global.fetch = mockFetch as unknown as typeof fetch
})

function renderLayaways(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <LayawaysPage />
    </CompanyContextProvider>,
    { locale },
  )
}

describe('layaway list — English contract', () => {
  it('keeps the current headings, columns and monetary text', async () => {
    renderLayaways('en')

    expect(await screen.findByRole('heading', { name: 'Layaway' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Layaway' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Layaway #' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Customer' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Total' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Paid' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Balance' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()
    expect(screen.getByText('Fatima Al-Sabah')).toBeInTheDocument()
    expect(screen.getByText('KWD 12.500')).toBeInTheDocument()
    expect(screen.getByText('KWD 2.500')).toBeInTheDocument()
    expect(screen.getByText('KWD 10.000')).toBeInTheDocument()
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0)
  })


  it('writes the dates of the layaway in the pattern and the clock of the tenant', async () => {
    renderLayaways('en')

    // The due date is a day of the business, and the created date carries the
    // clock of the tenant: 09:00 UTC is 12:00 of Kuwait.
    expect(await screen.findByText('20/12/2026')).toBeInTheDocument()
    expect(screen.getByText('05/12/2026 12:00 PM')).toBeInTheDocument()
    // The stored instant is never written as it is stored.
    expect(screen.queryByText(/2026-12-05T09:00/)).toBeNull()
  })

  it('keeps the identifiers and the exact money of the layaway', async () => {
    renderLayaways('en')

    expect(await screen.findByText('LW-2026-0007')).toBeInTheDocument()
    expect(screen.getByText('LW-2026-0008')).toBeInTheDocument()
    expect(screen.getByText('Ahmed Al-Sabah')).toBeInTheDocument()
    // The wide amount keeps every digit and is grouped by the language.
    expect(screen.getAllByText('KWD 1,234,567.890').length).toBeGreaterThan(0)
  })
  it('keeps every column on phones instead of hiding the due date and created columns', async () => {
    renderLayaways('en')

    expect(await screen.findByRole('columnheader', { name: 'Due Date' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Created' })).toBeInTheDocument()
  })

  it('isolates the layaway number in its own direction', async () => {
    renderLayaways('en')

    const number = await screen.findByText('LW-2026-0007')
    expect(number.tagName).toBe('BDI')
    expect(number).toHaveAttribute('dir', 'ltr')
  })
})

describe('layaway list — Arabic render', () => {
  it('translates the headings, columns and status captions', async () => {
    renderLayaways('ar')

    expect(await screen.findByRole('heading', { name: 'الحجز بالدفعات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'حجز جديد بالدفعات' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'رقم الحجز' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'العميل' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الإجمالي' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'المدفوع' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'المتبقي' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الحالة' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'تاريخ الاستحقاق' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'تاريخ الإنشاء' })).toBeInTheDocument()
    expect(screen.getAllByText('نشط').length).toBeGreaterThan(0)
  })


  it('writes the dates of the layaway in Arabic with the digits of the product', async () => {
    renderLayaways('ar')

    expect(await screen.findByText('20/12/2026')).toBeInTheDocument()
    expect(screen.getByText('05/12/2026 12:00 م')).toBeInTheDocument()
    // The digits of the product are the Latin ones (decision D1).
    expect(screen.queryByText(/٠٥/)).toBeNull()
  })
  it('keeps the customer and layaway identifiers and localizes the currency prefix', async () => {
    renderLayaways('ar')

    expect(await screen.findByText('Fatima Al-Sabah')).toBeInTheDocument()
    expect(screen.getByText('LW-2026-0007')).toBeInTheDocument()
    expect(screen.getByText('د.ك 12.500')).toBeInTheDocument()
    expect(screen.getByText('د.ك 10.000')).toBeInTheDocument()
  })
})
