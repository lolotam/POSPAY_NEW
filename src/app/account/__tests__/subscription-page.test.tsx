import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useRef } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import SubscriptionPage from '../subscription/[tenantId]/page'

// Behavioral tests of the subscription screen of the executive refresh: the
// canManage gate and the card-payment contract. English captions are the `en`
// message values the test provider pins on purpose.

const TENANT_ID = 'co-alpha'

// The realtime stand-in performs the mount reads only, exactly once.
function useMountReadEach(fetchers: Array<() => void | Promise<void>>) {
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    for (const read of fetchers) void read()
  }, [fetchers])
  return { refresh: jest.fn(), isRealtime: false, isConnected: false }
}

const mockUseRealtimeDataMultiple = jest.fn(useMountReadEach)

jest.mock('@/hooks', () => ({
  useRealtimeDataMultiple: (fetchers: Array<() => void | Promise<void>>) => mockUseRealtimeDataMultiple(fetchers),
}))

interface SubscriptionFixture {
  subscription: {
    id: string
    status: string
    currentPeriodStart: string | null
    currentPeriodEnd: string | null
    trialEndsAt: string | null
    cancelAtPeriodEnd: boolean
    billingCycle?: string | null
  }
  plan: {
    id: string
    name: string
    displayName: string
    priceYearly: string
    currency: string
    fileStorageCapBytes: number
  } | null
  canManage: boolean
  usage?: { databaseBytes: number; fileStorageBytes: number }
}

function makeSubscription(canManage: boolean): SubscriptionFixture {
  return {
    subscription: {
      id: 'sub-1',
      status: 'active',
      currentPeriodStart: '2026-01-15T00:00:00.000Z',
      currentPeriodEnd: '2027-01-15T00:00:00.000Z',
      trialEndsAt: null,
      cancelAtPeriodEnd: false,
      billingCycle: 'yearly',
    },
    plan: {
      id: 'standard',
      name: 'standard',
      displayName: 'Standard',
      priceYearly: '149.000',
      currency: 'KWD',
      fileStorageCapBytes: 5 * 1024 * 1024 * 1024,
    },
    canManage,
  }
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  } as unknown as Response
}

function installFetch(options: {
  subscription?: SubscriptionFixture | { httpError: string }
  checkout?: { ok: boolean; body: unknown }
} = {}) {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(
    async (input, init) => {
      const url = String(input)
      if (url === '/api/billing/checkout' && init?.method === 'POST') {
        const checkout = options.checkout
        return jsonResponse(checkout?.body ?? {}, checkout?.ok ?? false, checkout?.ok ? 200 : 502)
      }
      if (url === `/api/account/subscriptions/${TENANT_ID}`) {
        const sub = options.subscription
        if (sub && 'httpError' in sub) return jsonResponse({ error: sub.httpError }, false, 500)
        return jsonResponse(sub ?? makeSubscription(true))
      }
      if (url === '/api/account/wallet') return jsonResponse({ balance: 12.5, currency: 'KWD' })
      return jsonResponse({}, false, 404)
    },
  )
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('Account subscription page', () => {
  const originalFetch = global.fetch
  const originalUrl = window.location.href

  afterEach(() => {
    global.fetch = originalFetch
    window.history.replaceState(null, '', originalUrl)
  })

  async function renderPage() {
    await act(async () => {
      renderWithIntl(<SubscriptionPage params={Promise.resolve({ tenantId: TENANT_ID })} />)
    })
  }

  it('hides the management sections from an account that cannot manage', async () => {
    installFetch({ subscription: makeSubscription(false) })
    await renderPage()

    expect(await screen.findByRole('heading', { name: 'Manage Subscription' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pay by card' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel Subscription' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'View Wallet' })).not.toBeInTheDocument()
    // The plan itself stays readable.
    expect(screen.getByText('Current Plan')).toBeInTheDocument()
  })

  it('prices the card payment on the server and hands the provider page back', async () => {
    const user = userEvent.setup()
    const fetchMock = installFetch({
      subscription: makeSubscription(true),
      checkout: { ok: true, body: { redirectUrl: '#test-provider-checkout' } },
    })
    await renderPage()

    await user.click(await screen.findByRole('button', { name: 'Pay by card' }))

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/billing/checkout', expect.objectContaining({ method: 'POST' })),
    )
    const [, request] = fetchMock.mock.calls.find(([url]) => String(url) === '/api/billing/checkout') ?? []
    // The payload carries the subscription only: the server prices the plan.
    expect(JSON.parse(String(request?.body))).toEqual({ subscriptionId: 'sub-1' })
    await waitFor(() => expect(window.location.hash).toBe('#test-provider-checkout'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reports the provider error and lets the account retry the payment', async () => {
    const user = userEvent.setup()
    installFetch({
      subscription: makeSubscription(true),
      checkout: { ok: false, body: { error: 'Gateway offline' } },
    })
    await renderPage()

    await user.click(await screen.findByRole('button', { name: 'Pay by card' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Gateway offline')

    installFetch({
      subscription: makeSubscription(true),
      checkout: { ok: true, body: { redirectUrl: '#test-provider-checkout' } },
    })
    await user.click(screen.getByRole('button', { name: 'Pay by card' }))
    await waitFor(() => expect(window.location.hash).toBe('#test-provider-checkout'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
