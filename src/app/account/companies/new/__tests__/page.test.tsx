import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as accountNavigation from '@/lib/navigation/account-company-href'
import { renderWithIntl } from '@/test-utils/intl'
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

// Flow tests: fake timers so the 400 ms slug-check debounce costs no real time, no per-key delay, and the
// business name is pasted instead of typed key by key (jsdom renders the heavy ui-sdk fields slowly).
function setupUser() {
  jest.useFakeTimers({ doNotFake: ['performance'] })
  return userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })
}

async function typeName(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('textbox', { name: /Business Name/ }))
  await user.paste(name)
  await act(async () => {
    jest.advanceTimersByTime(500)
  })
}

afterEach(() => {
  jest.useRealTimers()
})

type Prefs = { trialUsed?: boolean; hasUsableCredit?: boolean }

const PLAN = {
  priceYearly: '50.000',
  currency: 'KWD',
  fileStorageCapBytes: 5 * 1024 * 1024 * 1024,
}

function mockApi(companies: unknown[], prefs: Prefs, plan: unknown = PLAN, createdCompany?: { id: string; slug: string }) {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response
    if (url.startsWith('/api/account/companies/check-slug')) return json({ available: true })
    if (url.startsWith('/api/account/companies') && init?.method !== 'POST') return json(companies)
    if (url.startsWith('/api/account/preferences')) return json({ currency: 'KWD', ...prefs })
    if (url.startsWith('/api/plan')) return json(plan)
    if (createdCompany && url === '/api/account/companies' && init?.method === 'POST') {
      return { ok: true, status: 201, json: async () => createdCompany } as Response
    }
    return json({ id: 'c1' })
  }) as jest.Mock
}

describe('new company page', () => {
  it('starts a first-time account at the business type, with no plan step', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    renderWithIntl(<NewCompanyPage />)

    expect(await screen.findByRole('radiogroup', { name: 'Business type' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Pricing plan' })).not.toBeInTheDocument()
    expect(screen.getByText(/one-month free trial/)).toBeInTheDocument()
  })

  it('shows an account that used its trial the single yearly plan', async () => {
    mockApi([], { trialUsed: true, hasUsableCredit: false })
    renderWithIntl(<NewCompanyPage />)

    expect(await screen.findByText('Standard Plan')).toBeInTheDocument()
    expect(screen.getByText('/ year')).toBeInTheDocument()
    // No plan picker and no billing-cycle toggle: there is one yearly plan only.
    expect(screen.queryByRole('radiogroup', { name: 'Pricing plan' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Billing cycle' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it('lets an account that used its trial but holds a usable credit skip the plan step', async () => {
    mockApi([], { trialUsed: true, hasUsableCredit: true })
    renderWithIntl(<NewCompanyPage />)

    expect(await screen.findByRole('radiogroup', { name: 'Business type' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Pricing plan' })).not.toBeInTheDocument()
  })

  it('moves through the business types with the arrow keys', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    const user = userEvent.setup()
    renderWithIntl(<NewCompanyPage />)

    const radios = await screen.findAllByRole('radio')
    await user.click(radios[0])
    await user.keyboard('{ArrowDown}')

    await waitFor(() => expect(radios[1]).toHaveAttribute('aria-checked', 'true'))
    expect(radios[0]).toHaveAttribute('aria-checked', 'false')
  })

  it('sends the chosen type and details when a first business is created', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    const user = setupUser()

    renderWithIntl(<NewCompanyPage />)

    await user.click(await screen.findByRole('radio', { name: /Retail Store/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await typeName(user, 'Corner Shop')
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

  it('opens the saved company login when creation returns its slug', async () => {
    const savedSlug = 'saved-corner-shop'
    mockApi([], { trialUsed: false, hasUsableCredit: false }, PLAN, { id: 'c1', slug: savedSlug })
    const user = setupUser()
    const originalDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN
    const { href: originalHref } = window.location
    const originalHistoryState = window.history.state
    const accountCompanyHref = accountNavigation.accountCompanyHref
    // jsdom supports hash navigation. Keep the real helper's destination observable in the hash.
    const destination = jest.spyOn(accountNavigation, 'accountCompanyHref')
      .mockImplementation((...args) => '#' + encodeURIComponent(accountCompanyHref(...args)))
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'localhost'

    try {
      renderWithIntl(<NewCompanyPage />)

      await user.click(await screen.findByRole('radio', { name: /Retail Store/ }))
      await user.click(screen.getByRole('button', { name: 'Continue' }))
      await typeName(user, 'Corner Shop')
      await user.click(screen.getByRole('combobox', { name: /Country/ }))
      await user.click(await screen.findByRole('option', { name: /^Kuwait/, hidden: true }))

      const create = screen.getByRole('button', { name: 'Create Business' })
      await waitFor(() => expect(create).toBeEnabled())
      await user.click(create)

      await waitFor(() => expect(window.location.hash).toBe('#' + encodeURIComponent('/c/saved-corner-shop/login')))
      expect(destination).toHaveBeenCalledTimes(1)
      expect(destination).toHaveBeenCalledWith(savedSlug, '/login', window.location)
    } finally {
      destination.mockRestore()
      if (originalDomain === undefined) delete process.env.NEXT_PUBLIC_BASE_DOMAIN
      else process.env.NEXT_PUBLIC_BASE_DOMAIN = originalDomain
      window.history.replaceState(originalHistoryState, '', originalHref)
    }
  })

  it('sends no tier or billing cycle for an additional business', async () => {
    mockApi([{ id: 'existing' }], {})
    const user = setupUser()

    renderWithIntl(<NewCompanyPage />)

    await user.click(await screen.findByRole('button', { name: 'Continue' }))

    await user.click(await screen.findByRole('radio', { name: /Retail Store/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await typeName(user, 'Second Shop')
    await user.click(screen.getByRole('combobox', { name: /Country/ }))
    await user.click(await screen.findByRole('option', { name: /^Kuwait/, hidden: true }))

    const submit = screen.getByRole('button', { name: 'Continue to Payment' })
    await waitFor(() => expect(submit).toBeEnabled())
    await user.click(submit)

    const post = (global.fetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'POST')
    const body = JSON.parse(post?.[1].body)
    expect(body).toMatchObject({ name: 'Second Shop', businessType: 'retail' })
    expect(body).not.toHaveProperty('tierId')
    expect(body).not.toHaveProperty('billingCycle')
  })
})
