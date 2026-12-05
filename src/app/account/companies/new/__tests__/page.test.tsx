import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import NewCompanyPage from '../page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/modals', () => ({
  AIConsentModal: () => null,
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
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

type Prefs = { trialUsed?: boolean; hasUsableCredit?: boolean }

function mockApi(companies: unknown[], prefs: Prefs, tiers: unknown[] = []) {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response
    if (url.startsWith('/api/account/companies/check-slug')) return json({ available: true })
    if (url.startsWith('/api/account/companies') && init?.method !== 'POST') return json(companies)
    if (url.startsWith('/api/account/preferences')) return json({ currency: 'KWD', ...prefs })
    if (url.startsWith('/api/account/pricing-tiers')) return json(tiers)
    return json({ id: 'c1' })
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

  it('moves through the business types with the arrow keys', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    const user = userEvent.setup()
    render(<NewCompanyPage />)

    const radios = await screen.findAllByRole('radio')
    await user.click(radios[0])
    await user.keyboard('{ArrowDown}')

    await waitFor(() => expect(radios[1]).toHaveAttribute('aria-checked', 'true'))
    expect(radios[0]).toHaveAttribute('aria-checked', 'false')
  })

  it('sends the chosen type and details when a first business is created', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    const user = userEvent.setup()
    render(<NewCompanyPage />)

    await user.click(await screen.findByRole('radio', { name: /Retail Store/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(await screen.findByRole('textbox', { name: /Business Name/ }), 'Corner Shop')
    await user.click(screen.getByRole('combobox', { name: /Country/ }))
    await user.click(await screen.findByRole('option', { name: /^Kuwait/, hidden: true }))

    const create = screen.getByRole('button', { name: 'Create Business' })
    await waitFor(() => expect(create).toBeEnabled())
    await user.click(create)

    const post = (global.fetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'POST')
    expect(post?.[0]).toBe('/api/account/companies')
    expect(JSON.parse(post?.[1].body)).toMatchObject({
      name: 'Corner Shop',
      slug: 'corner-shop',
      country: 'KW',
      businessType: 'retail',
      aiEnabled: false,
    })
  })

  it('sends the chosen paid plan and billing cycle for an additional business', async () => {
    const tier = (id: string, displayName: string) => ({
      id, name: id, displayName, priceMonthly: 10, priceYearly: 100, currency: 'KWD',
      maxUsers: null, maxSalesMonthly: null, features: {},
    })
    mockApi([{ id: 'existing' }], {}, [tier('basic', 'Basic'), tier('pro', 'Pro')])
    const user = userEvent.setup()
    render(<NewCompanyPage />)

    const plans = within(await screen.findByRole('radiogroup', { name: 'Pricing plan' }))
    await user.click(await plans.findByRole('radio', { name: /Basic/ }))
    await user.keyboard('{ArrowDown}')
    await waitFor(() => expect(plans.getByRole('radio', { name: /Pro/ })).toHaveAttribute('aria-checked', 'true'))
    await user.click(screen.getByRole('radio', { name: /Yearly/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await user.click(await screen.findByRole('radio', { name: /Retail Store/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(await screen.findByRole('textbox', { name: /Business Name/ }), 'Second Shop')
    await user.click(screen.getByRole('combobox', { name: /Country/ }))
    await user.click(await screen.findByRole('option', { name: /^Kuwait/, hidden: true }))

    const submit = screen.getByRole('button', { name: 'Continue to Payment' })
    await waitFor(() => expect(submit).toBeEnabled())
    await user.click(submit)

    const post = (global.fetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(post?.[1].body)).toMatchObject({ tierId: 'pro', billingCycle: 'yearly', businessType: 'retail' })
  })
})
