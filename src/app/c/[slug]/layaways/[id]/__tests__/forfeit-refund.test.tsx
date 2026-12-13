/**
 * Station 2.7d (PM money rule): the money of the forfeiture of a layaway.
 *
 * The route of the forfeiture (`src/app/api/layaways/[id]/forfeit/route.ts`)
 * pays back a share of what was paid with the money module: the paid amount
 * times the share, rounded once at the decimals of the currency. What the
 * customer keeps and what the store forfeits are two halves of the same money,
 * so they are added up the way the money module adds them up.
 */

import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { percentOf, subMoney } from '@/lib/money'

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

const LAYAWAY = {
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
  paidAmount: '10.090',
  balanceDue: '10.090',
  status: 'active',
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
let layaway = LAYAWAY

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
  layaway = LAYAWAY
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/layaways/layaway-1/payments')) {
      return { ok: true, status: 200, json: async () => ({ payments: [] }) } as Response
    }
    if (url.includes('/api/layaways/layaway-1')) {
      return { ok: true, status: 200, json: async () => layaway } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

it('renders full payment progress for a zero-total layaway with no balance due', async () => {
  layaway = {
    ...LAYAWAY,
    subtotal: '0.000',
    total: '0.000',
    depositAmount: '0.000',
    paidAmount: '0.000',
    balanceDue: '0.000',
  }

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

  expect(screen.getByRole('heading', { name: 'LW-1' })).toBeInTheDocument()
  expect(screen.getByText('100%')).toBeInTheDocument()
  expect(screen.getByText('Payment Progress').parentElement?.nextElementSibling?.firstElementChild)
    .toHaveStyle({ width: '100%' })
})

describe('The money of the forfeiture of a layaway (station 2.7d)', () => {
  it('pays back the share the route of the forfeiture pays back', async () => {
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

    const forfeit = await screen.findByRole('button', { name: /Forfeit/i })
    await act(async () => {
      fireEvent.click(forfeit)
    })

    const slider = await screen.findByRole('slider')
    await act(async () => {
      fireEvent.change(slider, { target: { value: '15' } })
    })

    // The route of the forfeiture: the paid amount times the share, rounded
    // once at the decimals of the currency.
    const refund = percentOf(LAYAWAY.paidAmount, '15', 'KWD')
    expect(refund).toBe('1.514')

    // What the store keeps is what is left of the paid amount.
    const forfeited = subMoney(LAYAWAY.paidAmount, refund, 'KWD')
    expect(forfeited).toBe('8.576')

    await waitFor(() => {
      expect(screen.getByText(`KWD ${refund}`)).toBeInTheDocument()
    })
    expect(screen.getByText(`KWD ${forfeited}`)).toBeInTheDocument()
  })
})
