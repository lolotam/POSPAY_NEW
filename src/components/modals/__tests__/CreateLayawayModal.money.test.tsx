/**
 * Station 2.7d (PM money rule): the money of the layaway the cashier creates.
 *
 * The route of the layaways (`src/app/api/layaways/route.ts`) adds the
 * rounded total of every line of the cart and takes a tenth of the total as
 * the smallest deposit the cashier may pay. The screen of the modal must add
 * up to the same numbers.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulMoney, sumMoney } from '@/lib/money'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

import { CreateLayawayModal } from '../CreateLayawayModal'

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

const CUSTOMER = {
  id: 'customer-1',
  name: 'Noura',
  phone: null,
  email: null,
}

const ITEM = {
  id: 'item-1',
  name: 'Cheese',
  sku: null,
  barcode: null,
  sellingPrice: '0.255',
  currentStock: '10.000',
  availableStock: '10.000',
}

const fetchMock = jest.fn()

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
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/customers')) {
      return { ok: true, status: 200, json: async () => ({ data: [CUSTOMER] }) } as Response
    }
    if (url.includes('/api/items')) {
      return { ok: true, status: 200, json: async () => ({ data: [ITEM] }) } as Response
    }
    return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('The money of the layaway the cashier creates (station 2.7d)', () => {
  it('adds up to the total of the route and takes the same deposit', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CreateLayawayModal isOpen onClose={jest.fn()} onCreated={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The customer of the layaway.
    const customerSearch = await screen.findByPlaceholderText(/search customers/i)
    await user.type(customerSearch, 'No')

    await waitFor(() => expect(screen.getByText('Noura')).toBeInTheDocument())
    await user.click(screen.getByText('Noura'))

    // The item of the cart.
    const itemSearch = await screen.findByPlaceholderText(/search items/i)
    await user.type(itemSearch, 'Ch')

    await waitFor(() => expect(screen.getByText('Cheese')).toBeInTheDocument())
    await user.click(screen.getByText('Cheese'))

    // The total of the route: the rounded total of every line of the cart.
    const routeTotal = sumMoney(
      [mulMoney(ITEM.sellingPrice, '1', 'KWD')],
      'KWD',
    )
    expect(routeTotal).toBe('0.255')

    await waitFor(() => {
      expect(screen.getAllByText(`KWD ${routeTotal}`).length).toBeGreaterThan(0)
    })

    // The step of the payment: the deposit of the layaway.
    await user.click(screen.getByRole('button', { name: /Next: Payment Details/i }))

    // The smallest deposit of the route: a tenth of the total.
    const minDeposit = mulMoney(routeTotal, 0.1, 'KWD')
    expect(minDeposit).toBe('0.026')

    expect(
      await screen.findByPlaceholderText(`Minimum: KWD ${minDeposit} (10%)`),
    ).toBeInTheDocument()
  })
})
