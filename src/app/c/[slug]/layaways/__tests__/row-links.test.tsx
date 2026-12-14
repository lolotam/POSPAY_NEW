/**
 * Station QA (P2): the row of the list of the layaways opens the layaway.
 *
 * The row used to be a click without a link: a keyboard could not reach the
 * layaway, and the middle click and the open in a new tab did not work. The
 * number of the layaway is a link now, the way the rows of the other lists
 * of the app link to their document.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
  usePathname: () => '/c/test-shop/layaways',
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner', businessType: 'retail' } }, status: 'authenticated' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ isRealtime: false, refresh: jest.fn() }),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import LayawaysPage from '@/app/c/[slug]/layaways/page'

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
  dueDate: null,
  notes: null,
  cancellationReason: null,
  createdByName: 'Owner',
  createdAt: '2026-12-05T09:00:00.000Z',
}

const mockFetch = jest.fn()

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: [LAYAWAY],
      pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    }),
  })
  global.fetch = mockFetch as unknown as typeof fetch
})

describe('the rows of the list of the layaways (station QA, P2)', () => {
  it('links the number of the layaway to the layaway itself', async () => {
    renderWithIntl(
      <CompanyContextProvider value={BASE_COMPANY}>
        <LayawaysPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const number = await screen.findByRole('link', { name: 'LW-2026-0007' })
    expect(number).toHaveAttribute('href', '/c/test-shop/layaways/layaway-1')
  })
})
