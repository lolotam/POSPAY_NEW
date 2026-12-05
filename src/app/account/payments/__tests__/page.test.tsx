import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PaymentsPage from '../page'

let mockSearchParams = new URLSearchParams()

jest.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}))

const mockToastError = jest.fn()
const mockToastSuccess = jest.fn()

jest.mock('@/components/ui/toast', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}))

describe('Account PaymentsPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockSearchParams = new URLSearchParams()
    mockToastError.mockReset()
    mockToastSuccess.mockReset()
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function installFetchMock(options?: { postResponse?: { ok: boolean; status: number; body: unknown } }) {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/plan') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ priceYearly: '62.500', currency: 'KWD', fileStorageCapBytes: 5368709120 }),
        } as Response
      }
      if (url === '/api/account/payments' && init?.method === 'POST') {
        const resp = options?.postResponse ?? { ok: true, status: 200, body: { id: 'pay-1' } }
        return {
          ok: resp.ok,
          status: resp.status,
          json: async () => resp.body,
        } as Response
      }
      if (url === '/api/account/payments') {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url === '/api/account/subscriptions') {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'sub-1',
              status: 'active',
              tenant: { id: 't-1', name: 'Acme Co', slug: 'acme' },
              tier: {
                id: 'tier-1',
                name: 'standard',
                displayName: 'Standard',
                priceMonthly: '20.000',
                priceYearly: '200.000',
                currency: 'KWD',
              },
            },
          ],
        } as Response
      }
      if (url === '/api/account/bank-details') {
        return { ok: true, status: 200, json: async () => ({ value: null }) } as Response
      }
      if (url === '/api/account/wallet') {
        return { ok: true, status: 200, json: async () => ({ balance: 0, currency: 'KWD' }) } as Response
      }
      if (url === '/api/account/pending-companies/pc-1') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'pc-1',
            name: 'Pending Co',
            slug: 'pending-co',
            businessType: 'retail',
            status: 'pending_payment',
            expiresAt: '2026-12-31T00:00:00.000Z',
            billingCycle: 'monthly',
            tier: {
              id: 'tier-1',
              name: 'standard',
              displayName: 'Standard',
              priceMonthly: 20,
              priceYearly: 200,
              currency: 'KWD',
            },
          }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response
    })

    global.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
  }

  it('pre-fills subscription renewal from GET /api/plan with periodMonths 12 and submits it', async () => {
    const fetchMock = installFetchMock()
    const user = userEvent.setup()

    render(<PaymentsPage />)

    const openBtn = await screen.findByRole('button', { name: /Submit Payment/i })
    await user.click(openBtn)

    const select = screen.getByLabelText(/Company \/ Subscription/i)
    await user.selectOptions(select, 'sub-1')

    const amountInput = screen.getByPlaceholderText('0.000') as HTMLInputElement
    expect(amountInput.value).toBe('62.500')

    await user.click(
      screen.getAllByRole('button', { name: /Submit Payment/i }).find(
        (btn) => btn.getAttribute('type') === 'submit'
      )!
    )

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/account/payments' && init?.method === 'POST'
      )
      expect(postCall).toBeDefined()
      const payload = JSON.parse(String(postCall![1]?.body)) as Record<string, unknown>
      expect(payload.amount).toBe('62.500')
      expect(payload.periodMonths).toBe(12)
    })
  })

  it('pre-fills pending company deposit from GET /api/plan with periodMonths 12', async () => {
    mockSearchParams = new URLSearchParams('pendingCompany=pc-1')
    const fetchMock = installFetchMock()
    const user = userEvent.setup()

    render(<PaymentsPage />)

    await waitFor(() => {
      const amountInput = screen.getByPlaceholderText('0.000') as HTMLInputElement
      expect(amountInput.value).toBe('62.500')
    })

    await user.click(
      screen.getAllByRole('button', { name: /Submit Payment/i }).find(
        (btn) => btn.getAttribute('type') === 'submit'
      )!
    )

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/account/payments' && init?.method === 'POST'
      )
      expect(postCall).toBeDefined()
      const payload = JSON.parse(String(postCall![1]?.body)) as Record<string, unknown>
      expect(payload.pendingCompanyId).toBe('pc-1')
      expect(payload.amount).toBe('62.500')
      expect(payload.periodMonths).toBe(12)
    })
  })

  it('shows a clear error when API returns DEPOSIT_AMOUNT_MISMATCH', async () => {
    installFetchMock({
      postResponse: {
        ok: false,
        status: 400,
        body: {
          error: 'Deposit amount must match the yearly plan price',
          code: 'DEPOSIT_AMOUNT_MISMATCH',
          expectedAmount: '62.500',
          currency: 'KWD',
        },
      },
    })
    const user = userEvent.setup()

    render(<PaymentsPage />)
    const openBtn = await screen.findByRole('button', { name: /Submit Payment/i })
    await user.click(openBtn)

    const select = screen.getByLabelText(/Company \/ Subscription/i)
    await user.selectOptions(select, 'sub-1')
    await user.click(
      screen.getAllByRole('button', { name: /Submit Payment/i }).find(
        (btn) => btn.getAttribute('type') === 'submit'
      )!
    )

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('62.500'))
    })
  })
})
