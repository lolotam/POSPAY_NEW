/**
 * Station QA (P3c): the wizard of the layaway can create the customer.
 *
 * The wizard of the layaway asked for a customer that already existed: the
 * cashier of a walk-in customer had to leave the layaway and create the
 * customer in another screen. The wizard now opens the modal of the customers
 * of the app, the very same modal every other screen uses, and takes the
 * customer it creates.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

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

/** The customer the modal of the customers creates. */
const CREATED_CUSTOMER = {
  id: 'customer-2',
  name: 'Sara Al-Sabah',
  phone: null,
  email: null,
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
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    // The search of the customers of the wizard.
    if (url.includes('/api/customers?')) {
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }
    // The creation of the customer.
    if (url.includes('/api/customers') && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => CREATED_CUSTOMER } as Response
    }
    if (url.includes('/api/accounting/payment-terms-templates')) {
      return { ok: true, status: 200, json: async () => [] } as Response
    }
    return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('the wizard of the layaway and the customer that does not exist yet (station QA, P3c)', () => {
  it('opens the modal of the customers and takes the customer it creates', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CreateLayawayModal isOpen onClose={jest.fn()} onCreated={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The action of the wizard that opens the modal of the customers.
    await user.click(await screen.findByRole('button', { name: 'New customer' }))

    // The modal of the customers of the app is the one that opens.
    const firstNameLabel = await screen.findByText(/First Name/)
    const firstName = firstNameLabel.parentElement?.querySelector('input')
    expect(firstName).not.toBeNull()
    const lastNameLabel = screen.getByText(/Last Name/)
    const lastName = lastNameLabel.parentElement?.querySelector('input')
    expect(lastName).not.toBeNull()

    await user.type(firstName as HTMLInputElement, 'Sara')
    await user.type(lastName as HTMLInputElement, 'Al-Sabah')

    await user.click(screen.getByRole('button', { name: /Create Customer/i }))

    // The wizard goes on with the items: the customer that was created is
    // the customer of the layaway.
    expect(
      await screen.findByPlaceholderText(/search items by name/i),
    ).toBeInTheDocument()

    // The customer of the layaway is the one that was created.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await waitFor(() => {
      expect(screen.getAllByText('Sara Al-Sabah').length).toBeGreaterThan(0)
    })
  })
})
