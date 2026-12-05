import { render, screen } from '@testing-library/react'
import NewCompanyPage from '../page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/modals', () => ({
  AIConsentModal: () => null,
}))

type Prefs = { trialUsed?: boolean; hasUsableCredit?: boolean }

function mockApi(companies: unknown[], prefs: Prefs) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response
    if (url.startsWith('/api/account/companies')) return json(companies)
    if (url.startsWith('/api/account/preferences')) return json({ currency: 'KWD', ...prefs })
    if (url.startsWith('/api/account/pricing-tiers')) return json([])
    return json({})
  }) as jest.Mock
}

describe('new company page', () => {
  it('starts a first-time account at the business type, with no plan step', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    render(<NewCompanyPage />)

    expect(await screen.findByRole('radiogroup', { name: 'Business type' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Pricing plan' })).not.toBeInTheDocument()
    expect(screen.getByText(/one-month free trial/)).toBeInTheDocument()
  })

  it('asks an account that used its trial to pick a paid plan', async () => {
    mockApi([], { trialUsed: true, hasUsableCredit: false })
    render(<NewCompanyPage />)

    expect(await screen.findByRole('radiogroup', { name: 'Pricing plan' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Billing cycle' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  it('lets an account that used its trial but holds a usable credit skip the plan step', async () => {
    mockApi([], { trialUsed: true, hasUsableCredit: true })
    render(<NewCompanyPage />)

    expect(await screen.findByRole('radiogroup', { name: 'Business type' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Pricing plan' })).not.toBeInTheDocument()
  })
})
