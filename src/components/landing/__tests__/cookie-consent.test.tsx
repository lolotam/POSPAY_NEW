import { render, screen } from '@testing-library/react'
import CookieConsent from '@/components/landing/CookieConsent'
import { ar } from '@/components/landing/i18n/ar'
import { en } from '@/components/landing/i18n/en'

describe('CookieConsent', () => {
  beforeEach(() => {
    localStorage.clear()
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
})
