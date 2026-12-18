import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import PaymentsPage from '../PaymentsClient'

// jsdom has no performance timeline, and the floating parts of the interface
// ask for it when they are placed.
if (typeof performance !== 'undefined' && typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', {
    writable: true,
    value: () => [],
  })
}

/**
 * The payments of the super admin.
 *
 * The screen shows the queue of the bank deposits and the card payments of the
 * platform side by side. The card payments are a view of their own: they are
 * read from their own route and they never change the queue of the deposits.
 */
describe('the payments of the super admin', () => {
  const originalFetch = global.fetch

  beforeAll(() => {
    // jsdom knows no animation: the ui-sdk asks for the animations of the
    // element when it is pressed.
    if (!Element.prototype.getAnimations) {
      Element.prototype.getAnimations = () => []
    }
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  /** A card payment of the platform, as the route answers it. */
  const GATEWAY_ROW = {
    id: 'row-1',
    provider: 'myfatoorah',
    status: 'success',
    orderRef: 'PP-PLATFORM-SUCCESS',
    providerRef: 'inv-1',
    amount: '50.000',
    currency: 'KWD',
    createdAt: '2026-12-09T10:00:00.000Z',
    succeededAt: '2026-12-09T10:05:00.000Z',
    reviewRequired: false,
    reviewReason: null,
    reviewFlaggedAt: null,
    activationBlocked: false,
    activationBlockedReason: null,
    activationBlockedAt: null,
    accountId: 'account-1',
    accountName: 'Plan Owner',
    accountEmail: 'owner@example.com',
    subscriptionId: 'subscription-1',
    tenantName: 'A Company',
    tenantSlug: 'a-company',
    pendingCompanyId: null,
    pendingCompanyName: null,
  }

  function stubFetch(options?: { gateway?: unknown }) {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/sys-control/gateway-transactions')) {
        return {
          ok: true,
          status: 200,
          json: async () =>
            options?.gateway ?? { rows: [GATEWAY_ROW], total: 1, page: 1, pageSize: 25 },
        } as Response
      }
      if (url.includes('/api/sys-control/payhere-transactions')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url.includes('/api/sys-control/payments')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response
    }) as unknown as typeof fetch
  }

  it('shows the queue of the deposits and the card payments as two views', async () => {
    stubFetch()

    renderWithIntl(<PaymentsPage />)

    const deposits = await screen.findByRole('tab', { name: 'Bank Deposits' })
    const gateway = screen.getByRole('tab', { name: 'Gateway Payments' })
    const payhere = screen.getByRole('tab', { name: 'PayHere (legacy)' })

    expect(deposits).toHaveAttribute('aria-selected', 'true')
    expect(gateway).toBeInTheDocument()
    expect(payhere).toBeInTheDocument()
  })

  it('lists the card payments of the platform when the view is opened', async () => {
    stubFetch()

    renderWithIntl(<PaymentsPage />)

    await userEvent.click(await screen.findByRole('tab', { name: 'Gateway Payments' }))

    expect(await screen.findByText('PP-PLATFORM-SUCCESS')).toBeInTheDocument()
    expect(screen.getByText('Plan Owner')).toBeInTheDocument()
    expect(screen.getByText('A Company')).toBeInTheDocument()
    expect(screen.getByText('MyFatoorah')).toBeInTheDocument()

    // The amount is the money of the plan: three decimals of the dinar.
    expect(screen.getByText(/50\.000/)).toBeInTheDocument()

    // The status of the payment is shown as it is.
    expect(screen.getByText('Success')).toBeInTheDocument()
  })

  it('uses the same Arabic provider name in the filter and table', async () => {
    stubFetch()
    renderWithIntl(<PaymentsPage />, { locale: 'ar' })

    await userEvent.click(await screen.findByRole('tab', { name: 'مدفوعات البوابات' }))
    expect(await screen.findByText('PP-PLATFORM-SUCCESS')).toBeInTheDocument()
    expect(screen.getByText('ماي فاتورة')).toBeInTheDocument()
    expect(screen.queryByText('MyFatoorah')).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('المزوّد'))
    expect(await screen.findByRole('option', { name: 'ماي فاتورة' })).toBeInTheDocument()
  })

  it('names the switch of the review with the text that is on the screen', async () => {
    stubFetch()

    renderWithIntl(<PaymentsPage />)

    await userEvent.click(await screen.findByRole('tab', { name: 'Gateway Payments' }))

    // The name of the switch is the text the customer sees: a voice control
    // that reads the screen finds the control it names.
    const control = await screen.findByRole('switch')
    expect(control).toHaveAccessibleName('Waiting for a person')
  })

  it('asks the route for the payments that wait for a person when the text of the switch is pressed', async () => {
    stubFetch()

    renderWithIntl(<PaymentsPage />)

    await userEvent.click(await screen.findByRole('tab', { name: 'Gateway Payments' }))
    await screen.findByText('PP-PLATFORM-SUCCESS')

    // The text of the switch is its label: pressing it moves the switch.
    await userEvent.click(screen.getByText('Waiting for a person'))

    await waitFor(() => {
      const asked = (global.fetch as jest.Mock).mock.calls.filter((call) =>
        String(call[0]).includes('/api/sys-control/gateway-transactions'),
      )
      const last = String(asked[asked.length - 1][0])
      expect(last).toContain('review=true')
    })
  })

  it('asks the route for the next page of the card payments', async () => {
    stubFetch({ gateway: { rows: [GATEWAY_ROW], total: 60, page: 1, pageSize: 25 } })

    renderWithIntl(<PaymentsPage />)

    await userEvent.click(await screen.findByRole('tab', { name: 'Gateway Payments' }))
    await screen.findByText('PP-PLATFORM-SUCCESS')

    await userEvent.click(screen.getByRole('button', { name: /Next/i }))

    await waitFor(() => {
      const asked = (global.fetch as jest.Mock).mock.calls.filter((call) =>
        String(call[0]).includes('/api/sys-control/gateway-transactions'),
      )
      const last = String(asked[asked.length - 1][0])
      expect(last).toContain('page=2')
    })
  })

  it('shows the reason of a payment that waits for a person', async () => {
    stubFetch({
      gateway: {
        rows: [
          {
            ...GATEWAY_ROW,
            id: 'row-2',
            status: 'needs_review',
            reviewRequired: false,
            reviewReason:
              'The payment arrived after the checkout was superseded by a new checkout',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 25,
      },
    })

    renderWithIntl(<PaymentsPage />)

    await userEvent.click(await screen.findByRole('tab', { name: 'Gateway Payments' }))

    // The payment waits for a person, and the reason of it is on the screen.
    expect((await screen.findAllByText('Needs review')).length).toBeGreaterThan(0)
    expect(await screen.findByText(/superseded/)).toBeInTheDocument()
  })

  it('asks the route of the card payments only when the view is opened', async () => {
    stubFetch()

    renderWithIntl(<PaymentsPage />)

    await screen.findByRole('tab', { name: 'Gateway Payments' })

    const before = (global.fetch as jest.Mock).mock.calls.filter((call) =>
      String(call[0]).includes('/api/sys-control/gateway-transactions'),
    )
    expect(before).toHaveLength(0)

    await userEvent.click(screen.getByRole('tab', { name: 'Gateway Payments' }))

    await waitFor(() => {
      const asked = (global.fetch as jest.Mock).mock.calls.filter((call) =>
        String(call[0]).includes('/api/sys-control/gateway-transactions'),
      )
      expect(asked.length).toBeGreaterThan(0)
    })
  })
})
