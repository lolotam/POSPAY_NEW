import type { ComponentProps } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { usePathname } from 'next/navigation'
import { AnalyticsConsent } from '@/components/consent/AnalyticsConsent'
import { CONSENT_STORAGE_KEY } from '@/components/consent/consent-storage'

jest.mock('next/navigation', () => ({
  usePathname: jest.fn(() => '/en'),
}))

const mockedUsePathname = jest.mocked(usePathname)

// Marks the anchor next/link renders, so tests can tell a landing Next Link
// from the native anchor the app pages get for the cross-host privacy link.
jest.mock('next/link', () => ({
  __esModule: true,
  default: (props: ComponentProps<'a'>) => <a {...props} data-next-link="true" />,
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

beforeEach(() => {
  jest.restoreAllMocks()
  mockedUsePathname.mockReturnValue('/en')
  window.localStorage.clear()
  document.head.querySelectorAll('script').forEach((script) => script.remove())
  delete window.dataLayer
  delete window.gtag
})

// gtag.js ignores dataLayer entries that are not real Arguments objects, so assert the type too.
function expectConfigCallAsArguments() {
  const entries = (window.dataLayer ?? []) as unknown[]
  const config = entries.find((entry) => Array.from(entry as ArrayLike<unknown>)[0] === 'config')
  expect(Object.prototype.toString.call(config)).toBe('[object Arguments]')
  expect(Array.from(config as ArrayLike<unknown>)).toEqual(['config', 'G-TEST1234'])
}

describe('AnalyticsConsent', () => {
  it('skips gtag on the tenant reset page and loads it on pricing with granted consent', () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, 'granted')
    mockedUsePathname.mockReturnValue('/c/acme/forgot-password')
    const { rerender } = render(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(document.getElementById('pospay-ga-gtag')).toBeNull()

    mockedUsePathname.mockReturnValue('/pricing')
    rerender(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(document.getElementById('pospay-ga-gtag')).toBeInTheDocument()
  })

  it('shows the consent banner and does not inject gtag when no consent is stored', () => {
    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    const dialog = screen.getByRole('region', { name: /cookie|ملفات/i })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/en/privacy')
    expect(
      document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]'),
    ).toHaveLength(0)
  })

  it('loads gtag once, stores granted consent, records config in dataLayer, and hides banner on accept', async () => {
    const user = userEvent.setup({ delay: null })
    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    await user.click(screen.getByRole('button', { name: 'Accept' }))

    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBe('granted')

    const scripts = document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]')
    expect(scripts).toHaveLength(1)
    expect(scripts[0].getAttribute('src')).toBe(
      'https://www.googletagmanager.com/gtag/js?id=G-TEST1234',
    )
    expect((scripts[0] as HTMLScriptElement).async).toBe(true)
    expectConfigCallAsArguments()
  })

  it('stores denied consent, hides banner, and never loads gtag on decline', async () => {
    const user = userEvent.setup({ delay: null })
    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    await user.click(screen.getByRole('button', { name: 'Decline' }))

    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBe('denied')
    expect(
      document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]'),
    ).toHaveLength(0)
    expect(window.dataLayer).toBeUndefined()
  })

  it('hides banner and loads gtag on mount when consent is already granted', () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, 'granted')

    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    const scripts = document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]')
    expect(scripts).toHaveLength(1)
    expect(scripts[0].getAttribute('src')).toBe(
      'https://www.googletagmanager.com/gtag/js?id=G-TEST1234',
    )
    expectConfigCallAsArguments()
  })

  it('hides banner and does not load gtag on mount when consent is already denied', () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, 'denied')

    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(
      document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]'),
    ).toHaveLength(0)
    expect(window.dataLayer).toBeUndefined()
  })

  it('shows English text with ltr direction on /en paths', () => {
    mockedUsePathname.mockReturnValue('/en/pricing')

    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    const dialog = screen.getByRole('region', { name: /cookie|ملفات/i })
    expect(dialog).toHaveAttribute('dir', 'ltr')
    expect(dialog).toHaveAttribute('lang', 'en')
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/en/privacy')
    expect(
      screen.getByText(
        'We use analytics cookies to understand how the site is used. They load only if you accept.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument()
  })

  it('shows Arabic text with rtl direction on default root path', () => {
    mockedUsePathname.mockReturnValue('/')

    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    const dialog = screen.getByRole('region', { name: /cookie|ملفات/i })
    expect(dialog).toHaveAttribute('dir', 'rtl')
    expect(dialog).toHaveAttribute('lang', 'ar')
    expect(
      screen.getByText(
        'نستخدم ملفات تعريف الارتباط التحليلية لفهم استخدام الموقع. لا يتم تحميلها إلا إذا وافقت.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'موافق' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'رفض' })).toBeInTheDocument()
  })

  it('never adds a gtag script on accept when the measurement id is invalid', async () => {
    const user = userEvent.setup({ delay: null })
    render(<AnalyticsConsent measurementId="INVALID-ID" />)

    await user.click(screen.getByRole('button', { name: 'Accept' }))

    expect(
      document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]'),
    ).toHaveLength(0)
    expect(window.dataLayer).toBeUndefined()
  })

  it('shows the banner without crashing when localStorage throws', async () => {
    const user = userEvent.setup({ delay: null })
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage disabled')
    })
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage disabled')
    })

    render(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(screen.getByRole('region', { name: /cookie|ملفات/i })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Decline' }))
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it.each([
    ['/login', 'en', 'Cookie consent', 'ltr', '/en/privacy', 'Privacy policy'],
    ['/dashboard', 'en', 'Cookie consent', 'ltr', '/en/privacy', 'Privacy policy'],
    ['/login', 'ar', 'الموافقة على ملفات تعريف الارتباط', 'rtl', '/privacy', 'سياسة الخصوصية'],
    ['/dashboard', 'ar', 'الموافقة على ملفات تعريف الارتباط', 'rtl', '/privacy', 'سياسة الخصوصية'],
  ] as const)(
    'on app path %s the banner follows appLocale %s with %s copy in %s direction and a %s link',
    (pathname, appLocale, label, dir, privacyHref, privacyLabel) => {
      mockedUsePathname.mockReturnValue(pathname)
      render(<AnalyticsConsent measurementId="G-TEST1234" appLocale={appLocale} />)

      const dialog = screen.getByRole('region', { name: label })
      expect(dialog).toHaveAttribute('dir', dir)
      expect(dialog).toHaveAttribute('lang', appLocale)
      expect(screen.getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacyHref)
    },
  )

  it('renders the privacy policy through next/link on landing and as a native anchor in the app', () => {
    mockedUsePathname.mockReturnValue('/en/pricing')
    const landing = render(<AnalyticsConsent measurementId="G-TEST1234" />)
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'data-next-link',
      'true',
    )
    landing.unmount()

    mockedUsePathname.mockReturnValue('/login')
    render(<AnalyticsConsent measurementId="G-TEST1234" appLocale="en" />)
    expect(screen.getByRole('link', { name: 'Privacy policy' })).not.toHaveAttribute('data-next-link')
  })

  it('switches the banner language live when the app locale changes on /login', () => {
    mockedUsePathname.mockReturnValue('/login')
    const { rerender } = render(<AnalyticsConsent measurementId="G-TEST1234" appLocale="ar" />)

    expect(
      screen.getByRole('region', { name: 'الموافقة على ملفات تعريف الارتباط' }),
    ).toHaveAttribute('lang', 'ar')

    rerender(<AnalyticsConsent measurementId="G-TEST1234" appLocale="en" />)

    expect(screen.getByRole('region', { name: 'Cookie consent' })).toHaveAttribute('lang', 'en')
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/en/privacy')
  })

  it('keeps following the landing pathname across client transitions when no appLocale is passed', () => {
    mockedUsePathname.mockReturnValue('/')
    const { rerender } = render(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(
      screen.getByRole('region', { name: 'الموافقة على ملفات تعريف الارتباط' }),
    ).toHaveAttribute('lang', 'ar')
    expect(screen.getByRole('link', { name: 'سياسة الخصوصية' })).toHaveAttribute('href', '/privacy')

    mockedUsePathname.mockReturnValue('/en/features')
    rerender(<AnalyticsConsent measurementId="G-TEST1234" />)

    expect(screen.getByRole('region', { name: 'Cookie consent' })).toHaveAttribute('lang', 'en')
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/en/privacy')
  })
})
