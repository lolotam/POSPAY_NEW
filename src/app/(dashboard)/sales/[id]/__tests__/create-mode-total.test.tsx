/**
 * Station 2.7d (PM money rule): the total of the invoice the cashier creates.
 *
 * The screen and the route of the sale must add up to the same number. The
 * route (`src/app/api/sales/route.ts`) rounds the total of every line at the
 * decimals of the currency and then adds the rounded lines, so two lines of
 * 2.300 at 0.255 are 1.174 and not 1.173. The screen used to add the lines as
 * floats and sent a total the route refused with "Cart total mismatch".
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulMoney, sumMoney } from '@/lib/money'

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'new', slug: 'test-shop' }),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    prefetch: jest.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/c/test-shop/sales/new',
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

// The server helpers of the permission hooks are not part of this flow.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

// The dialogs pull the server-side auth helpers into the jsdom bundle and are
// not part of this flow.
jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ItemModal: () => null,
  CustomerFormModal: () => null,
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

import SalesInvoiceDetailPage from '../page'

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

const fetchMock = jest.fn()

/**
 * The lines of the invoice: two lines of 2.300 at 0.255.
 *
 * The route rounds every line at the decimals of the currency before it adds
 * them, so its total is 1.174.
 */
const LINES = [
  { quantity: '2.3', unitPrice: '0.255' },
  { quantity: '2.3', unitPrice: '0.255' },
]

/** The total of the route of the sale, read the way the route reads it. */
function routeTotal(currency: string): string {
  return sumMoney(
    LINES.map((line) => mulMoney(line.unitPrice, line.quantity, currency)),
    currency,
  )
}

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

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => [],
  } as Response)
})

afterEach(() => {
  cleanup()
})

/** The number inputs of the rows: the quantity, the price and the discount. */
function numberInputs(container: HTMLElement): HTMLInputElement[] {
  return Array.from(container.querySelectorAll<HTMLInputElement>('input[type="number"]'))
}

describe('The total of the invoice the cashier creates (station 2.7d)', () => {
  it('adds up to the total the route of the sale accepts', async () => {
    const user = userEvent.setup({ delay: null })

    const { container } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SalesInvoiceDetailPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('New Sales Invoice')).toBeInTheDocument()

    for (const line of LINES) {
      await user.click(screen.getByRole('button', { name: /Add Row/i }))

      const inputs = numberInputs(container)
      // Every row carries a quantity, a price and a discount.
      const row = inputs.slice(inputs.length - 3)

      await user.clear(row[0])
      await user.type(row[0], line.quantity)
      await user.clear(row[1])
      await user.type(row[1], line.unitPrice)
    }

    // The total of the screen is the total of the route.
    const expected = routeTotal('KWD')
    expect(expected).toBe('1.174')

    // The totals of the screen carry the amount of the currency; the code of
    // the currency stands in the header of the column.
    await waitFor(() => {
      expect(screen.getAllByText(expected).length).toBeGreaterThan(0)
    })
    // The total the route refuses with "Cart total mismatch" is never shown.
    expect(screen.queryByText('1.173')).toBeNull()
  })
})
