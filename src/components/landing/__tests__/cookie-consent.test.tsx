import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CookieConsent from '@/components/landing/CookieConsent'
import { ar } from '@/components/landing/i18n/ar'
import { en } from '@/components/landing/i18n/en'

describe('CookieConsent', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('shows the notice in English and links to the English privacy page', async () => {
    render(<CookieConsent locale="en" />)

    const link = await screen.findByRole('link', { name: en.cookieBanner.privacyLabel }, { timeout: 4000 })

    expect(link).toHaveAttribute('href', '/en/privacy')
    expect(screen.getByText(en.cookieBanner.title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.cookieBanner.accept })).toHaveAttribute('type', 'button')
  })

  it('shows the notice in Arabic and links to the Arabic privacy page', async () => {
    render(<CookieConsent locale="ar" />)

    const link = await screen.findByRole('link', { name: ar.cookieBanner.privacyLabel }, { timeout: 4000 })

    expect(link).toHaveAttribute('href', '/privacy')
    expect(screen.getByText(ar.cookieBanner.title)).toBeInTheDocument()
  })

  it('records an acknowledgement and no preferences when the notice is dismissed', async () => {
    const details: unknown[] = []
    const onChange = (event: Event) => details.push((event as CustomEvent).detail)
    window.addEventListener('cookie-consent-change', onChange)

    try {
      render(<CookieConsent locale="en" />)

      const button = await screen.findByRole('button', { name: en.cookieBanner.accept }, { timeout: 4000 })
      await userEvent.click(button)

      await waitFor(() => expect(screen.queryByText(en.cookieBanner.title)).not.toBeInTheDocument(), {
        timeout: 4000,
      })

      expect(localStorage.getItem('cookie-consent')).toBe('acknowledged')
      expect(localStorage.getItem('cookie-preferences')).toBeNull()
      expect(details).toEqual([{ state: 'acknowledged' }])
    } finally {
      window.removeEventListener('cookie-consent-change', onChange)
    }
  })

  it('still shows and dismisses the notice when the browser blocks site storage', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError: storage blocked')
    })
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    // A blocked read must not reach the error boundary: the notice renders.
    render(<CookieConsent locale="en" />)

    const button = await screen.findByRole('button', { name: en.cookieBanner.accept }, { timeout: 4000 })
    expect(screen.getByText(en.cookieBanner.body)).toBeInTheDocument()

    await userEvent.click(button)

    await waitFor(() => expect(screen.queryByText(en.cookieBanner.title)).not.toBeInTheDocument(), {
      timeout: 4000,
    })
  })
})
