/**
 * @jest-environment jsdom
 *
 * The register screen wears the same twilight frame as the account login.
 * The presentation tests read the rendered frame through roles and text; the
 * terms, registration step and signed-in banner are regression guards that
 * must stay green through the refactor.
 */

import { createElement } from 'react'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IntlMessageFormat } from 'intl-messageformat'
import { renderWithIntl } from '@/test-utils/intl'
import enAuth from '../../../../../messages/en/auth.json'
import arAuth from '../../../../../messages/ar/auth.json'
import enCommon from '../../../../../messages/en/common.json'
import enNav from '../../../../../messages/en/nav.json'
import RegisterClient from '../RegisterClient'

const mockNextImage = jest.fn()

jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => mockNextImage(props),
}))

type SessionUser = { fullName?: string; email?: string } | null
let sessionUser: SessionUser = null

beforeAll(() => {
  // jsdom lacks the Web Animations API and performance.getEntriesByType, both
  // of which ui-sdk reads when it prepares and dismisses the select popup.
  Element.prototype.getAnimations = () => []
  if (!global.performance.getEntriesByType) {
    global.performance.getEntriesByType = () => []
  }
})

describe('the register presentation', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    sessionUser = null
    mockNextImage.mockReset()
    mockNextImage.mockImplementation((props: Record<string, unknown>) => {
      const { src, alt } = props
      return createElement('img', {
        src: typeof src === 'string' ? src : '',
        alt: typeof alt === 'string' ? alt : '',
      })
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/auth/session') {
        return { ok: true, json: async () => ({ user: sessionUser }) } as Response
      }
      return { ok: true, json: async () => ({}) } as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function renderRegister(locale: 'en' | 'ar' = 'en') {
    return renderWithIntl(<RegisterClient />, { locale })
  }

  /** The number of brand wordmarks drawn on the screen. */
  function countBrandWordmarks(container: HTMLElement): number {
    const normalize = (value: string | null) => (value ?? '').replace(/\s+/g, ' ').trim()
    return Array.from(container.querySelectorAll<HTMLElement>('*')).filter((element) => {
      if (normalize(element.textContent) !== 'PosPay') return false
      return !Array.from(element.children).some((child) => normalize(child.textContent) === 'PosPay')
    }).length
  }

  async function expectLocalizedFrame(
    locale: 'en' | 'ar',
    messages: typeof enAuth | typeof arAuth,
  ) {
    const { container, unmount } = renderRegister(locale)
    await screen.findByRole('combobox', { name: messages.register.country.label })

    expect(countBrandWordmarks(container)).toBe(1)
    expect(screen.getAllByText(messages.common.pointOfSaleSystem)).toHaveLength(1)
    expect(screen.getByText(messages.register.heroTitleLead.trim())).toBeInTheDocument()
    expect(screen.getByText(messages.register.heroTitleAccent)).toBeInTheDocument()

    const loginLink = screen.getByRole('link', { name: messages.register.signIn })
    expect(loginLink).toHaveAttribute('href', '/login')
    expect(screen.getByText(messages.register.alreadyHaveAccount)).toBeInTheDocument()

    unmount()
  }

  it('uses the same decorative twilight image as the login screen', async () => {
    const { container } = renderRegister('en')
    await screen.findByRole('combobox', { name: enAuth.register.country.label })

    const image = container.querySelector<HTMLImageElement>('img[src="/images/login-kuwait-twilight.jpg"]')
    expect(image).not.toBeNull()
    expect(image).toHaveAttribute('alt', '')
    expect(container.querySelector('img[src*="unsplash.com"]')).toBeNull()
  })

  it('renders one logo on the visual frame', async () => {
    const { container } = renderRegister('en')
    await screen.findByRole('combobox', { name: enAuth.register.country.label })

    expect(countBrandWordmarks(container)).toBe(1)
    expect(screen.getAllByText(enAuth.common.pointOfSaleSystem)).toHaveLength(1)
  })

  it('keeps the localized register frame in English', async () => {
    await expectLocalizedFrame('en', enAuth)
  })

  it('keeps the localized register frame in Arabic', async () => {
    await expectLocalizedFrame('ar', arAuth)
  })

  it('does not repeat the AuthLayout language switch and renders no login form', async () => {
    const { container } = renderRegister('en')
    await screen.findByRole('combobox', { name: enAuth.register.country.label })

    expect(screen.queryByRole('radiogroup', { name: enNav.language })).toBeNull()
    expect(screen.queryByRole('radio', { name: enCommon.arabic })).toBeNull()
    expect(screen.queryByRole('radio', { name: enCommon.english })).toBeNull()

    expect(screen.queryByRole('heading', { name: enAuth.accountLogin.title })).toBeNull()
    expect(screen.queryByRole('button', { name: enAuth.accountLogin.signIn })).toBeNull()
    expect(screen.queryByRole('link', { name: enAuth.accountLogin.forgotPassword })).toBeNull()
    expect(container.querySelector('input[type="password"]')).toBeNull()
  })

  it('keeps the signed-in banner with a link to the account', async () => {
    sessionUser = { fullName: 'Test Owner', email: 'owner@example.test' }
    renderRegister('en')

    const message = new IntlMessageFormat(enAuth.register.signedInAs, 'en').format({
      name: 'Test Owner',
    }) as string
    const banner = await screen.findByText(message)
    expect(banner).toBeInTheDocument()

    const accountLink = screen.getByRole('link', { name: enAuth.register.goToAccount })
    expect(accountLink).toHaveAttribute('href', '/account')

    const user = userEvent.setup({ delay: null })
    await user.click(screen.getByRole('button', { name: enAuth.common.close }))
    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument())
  })

  it('keeps the country step, terms consent, progress and login link', async () => {
    renderRegister('en')

    expect(await screen.findByRole('combobox', { name: enAuth.register.country.label })).toBeInTheDocument()
    expect(screen.getByText(enAuth.register.country.title)).toBeInTheDocument()
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: enAuth.register.country.termsLink })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: enAuth.register.country.privacyLink })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: enAuth.register.country.continue })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: enAuth.register.signIn })).toHaveAttribute('href', '/login')

    for (const label of Object.values(enAuth.register.steps)) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    }
  })
})
