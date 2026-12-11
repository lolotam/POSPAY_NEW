/**
 * @jest-environment jsdom
 *
 * The form of a new business: the labels are read from the auth namespace.
 *
 * These tests pin what the screen shows against the dictionary, in English
 * and in Arabic, so the two languages read the same keys.
 */

import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import enMessages from '../../../../../../messages/en/account.json'
import arMessages from '../../../../../../messages/ar/account.json'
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

const PLAN = {
  priceYearly: '50.000',
  currency: 'KWD',
  fileStorageCapBytes: 5 * 1024 * 1024 * 1024,
}

function mockApi(companies: unknown[], prefs: Prefs, plan: unknown = PLAN) {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response
    if (url.startsWith('/api/account/companies/check-slug')) return json({ available: true })
    if (url.startsWith('/api/account/companies') && init?.method !== 'POST') return json(companies)
    if (url.startsWith('/api/account/preferences')) return json({ currency: 'KWD', ...prefs })
    if (url.startsWith('/api/plan')) return json(plan)
    return json({ id: 'c1' })
  }) as jest.Mock
}

describe('the new business form', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows the labels of the first step in English, as the dictionary writes them', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    renderWithIntl(<NewCompanyPage />, { locale: 'en' })

    expect(
      await screen.findByRole('radiogroup', { name: enMessages.newCompany.businessTypeGroup }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.newCompany.createNewBusiness }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.newCompany.whatBusinessType }),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.createNewBusinessSubtitle)).toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: enMessages.newCompany.setupProgress }),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.steps.type)).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.steps.details)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: enMessages.newCompany.continue }),
    ).toBeInTheDocument()
  })

  it('shows the labels of the plan step in English, as the dictionary writes them', async () => {
    mockApi([{ id: 'existing' }], {})
    renderWithIntl(<NewCompanyPage />, { locale: 'en' })

    expect(
      await screen.findByRole('heading', { name: enMessages.newCompany.yourPlanForNewBusiness }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.newCompany.addNewBusiness }),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.common.standardPlan)).toBeInTheDocument()
    expect(screen.getByText(enMessages.common.perYear)).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.planUnlimitedNote)).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.steps.plan)).toBeInTheDocument()
  })

  it('shows the labels of the details step in English, as the dictionary writes them', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewCompanyPage />, { locale: 'en' })

    const radios = await screen.findAllByRole('radio')
    await user.click(radios[0])
    await user.click(screen.getByRole('button', { name: enMessages.newCompany.continue }))

    expect(
      await screen.findByRole('heading', { name: enMessages.newCompany.enterBusinessDetails }),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.businessName)).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.businessCode)).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.country)).toBeInTheDocument()
    expect(screen.getByText(enMessages.newCompany.dateFormat)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: enMessages.newCompany.createBusiness }),
    ).toBeInTheDocument()
  })

  it('shows the Arabic labels in Arabic, as the dictionary writes them', async () => {
    mockApi([], { trialUsed: false, hasUsableCredit: false })
    renderWithIntl(<NewCompanyPage />, { locale: 'ar' })

    expect(
      await screen.findByRole('radiogroup', { name: arMessages.newCompany.businessTypeGroup }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('radiogroup', { name: enMessages.newCompany.businessTypeGroup }),
    ).toBeNull()
    expect(
      screen.getByRole('heading', { name: arMessages.newCompany.whatBusinessType }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: enMessages.newCompany.whatBusinessType }),
    ).toBeNull()
    expect(
      screen.getByRole('button', { name: arMessages.newCompany.continue }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: enMessages.newCompany.continue }),
    ).toBeNull()
  })
})
