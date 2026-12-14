/**
 * Station QA (P1): the layaway that is paid in full is not a dead end.
 *
 * The status `fully_paid` was written by the route of the payments, and the
 * screen of the layaway showed nothing at all for it: no action, no caption.
 * The layaway that is paid in full can now be completed, and it can be
 * cancelled. It cannot be forfeited (the customer has paid everything), and it
 * cannot take a payment (there is nothing left to pay).
 */

import { act, cleanup, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'layaway-1', slug: 'test-shop' }),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    prefetch: jest.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/c/test-shop/layaways/layaway-1',
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

// The guard of a company screen fails closed: it reads the scope of the
// caller first, and renders nothing while the scope is unknown.
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => children,
}))

import LayawayDetailPage from '../page'

/** The promise of the parameters of the page, created once. */
const PARAMS = Promise.resolve({ id: 'layaway-1' })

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

/** A layaway the customer paid in full. */
const FULLY_PAID_LAYAWAY = {
  id: 'layaway-1',
  layawayNo: 'LW-1',
  customerId: 'customer-1',
  customerName: 'Noura',
  customerPhone: null,
  customerEmail: null,
  subtotal: '20.180',
  taxAmount: '0.000',
  total: '20.180',
  depositAmount: '10.090',
  paidAmount: '20.180',
  balanceDue: '0.000',
  status: 'fully_paid',
  dueDate: null,
  notes: null,
  cancellationReason: null,
  cancelledAt: null,
  createdBy: null,
  createdByName: null,
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: null,
  items: [],
  payments: [],
}

const fetchMock = jest.fn()
let layaway = FULLY_PAID_LAYAWAY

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
  layaway = FULLY_PAID_LAYAWAY
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/layaways/layaway-1')) {
      return { ok: true, status: 200, json: async () => layaway } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('the layaway that is paid in full (station QA, P1)', () => {
  it('offers to complete it and to cancel it, and never to forfeit it', async () => {
    await act(async () => {
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <Suspense fallback={<div>loading</div>}>
            <LayawayDetailPage params={PARAMS} />
          </Suspense>
        </CompanyContextProvider>,
        { locale: 'en' },
      )
    })

    // The caption of the status is there: the layaway is paid in full.
    expect(await screen.findByText('Fully Paid')).toBeInTheDocument()

    // The two actions of a layaway that is paid in full.
    expect(screen.getByRole('button', { name: /Complete/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cancel/i })).toBeInTheDocument()

    // A layaway that is paid in full cannot be forfeited, and it cannot take
    // a payment: there is nothing left to pay and nothing to keep.
    expect(screen.queryByRole('button', { name: /Forfeit/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Add Payment/i })).toBeNull()
  })
})
