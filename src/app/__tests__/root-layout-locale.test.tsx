/** @jest-environment node */
import type { ReactNode } from 'react'
import RootLayout, { metadata } from '../layout'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'
import { headers, cookies } from 'next/headers'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import { dirOf } from '@/components/landing/i18n/locale'
import { edgeDb } from '@/lib/edge-db'
import {
  POSPAY_PHASE2_ENABLED,
  RESERVED_SUBDOMAINS,
  buildThemeBootScript,
  resolveBaseDomain,
  LANDING_LOCALE_HEADER,
} from '@/lib/navigation/product-theme'

jest.mock('next/font/google', () => ({ Inter: () => ({ variable: 'font' }) }))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }))
jest.mock('@/i18n/account-language', () => ({ getSignedInAccountLanguage: jest.fn() }))
// The consent banner is a child of these providers, so the mocks must forward
// children for the layout to reach it at all.
jest.mock('@/components/providers/ThemeProvider', () => ({
  ThemeProvider: ({ children }: { children?: ReactNode }) => children,
}))
jest.mock('@/components/providers/ErrorCaptureProvider', () => ({
  ErrorCaptureProvider: ({ children }: { children?: ReactNode }) => children,
}))
jest.mock('@/components/providers/ProductThemeScope', () => ({ ProductThemeScope: () => null }))
// The props the layout hands the consent banner are the contract under test:
// the trusted request locale must reach the banner on app pages, while landing
// pages keep the banner pathname driven (SAL-P13-VIEW).
const mockConsentProps: Array<Record<string, unknown>> = []
jest.mock('@/components/consent/AnalyticsConsent', () => ({
  AnalyticsConsent: (props: Record<string, unknown>) => {
    mockConsentProps.push(props)
    return null
  },
}))

jest.mock('@/lib/edge-db', () => ({ edgeDb: {} }))

async function documentTag() {
  const markup = renderToStaticMarkup(await RootLayout({ children: null }))
  return markup.match(/<html\b[^>]*>/)?.[0]
}

it.each([
  ['ar','en','ar','rtl'], ['en','ar','en','ltr'], ['invalid','en','en','ltr'],
  [undefined,null,'ar','rtl'], [undefined,'en','en','ltr'],
] as const)('renders cookie %p and account %p as %s/%s', async (cookie, account, lang, dir) => {
  jest.mocked(headers).mockResolvedValue(new Headers())
  ;(cookies as jest.Mock).mockResolvedValue({ get: (key: string) => key === 'pp_locale' && cookie ? { value: cookie } : undefined })
  ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(account)
  const tag = await documentTag()
  expect(tag).toContain(`lang="${lang}"`)
  expect(tag).toContain(`dir="${dir}"`)
})

it.each([
  ['/en', 'ar', 'en', 'ltr'],
  ['/en/features', 'ar', 'en', 'ltr'],
  ['/features', 'en', 'ar', 'rtl'],
  ['/', 'en', 'ar', 'rtl'],
  ['/en/pricing', 'ar', 'en', 'ltr'],
] as const)('uses landing path %s despite cookie %s', async (path, cookie, lang, dir) => {
  const host = 'www.pospay.systems'
  const response = await middleware(new NextRequest(`https://${host}${path}`, { headers: { host } }))
  const forwarded = new Headers()
  const prefix = 'x-middleware-request-'
  response.headers.forEach((value, key) => {
    if (key.startsWith(prefix)) forwarded.set(key.slice(prefix.length), value)
  })
  jest.mocked(headers).mockResolvedValue(forwarded)
  ;(cookies as jest.Mock).mockResolvedValue({ get: (key: string) => key === 'pp_locale' ? { value: cookie } : undefined })
  const tag = await documentTag()
  expect(tag).toContain(`lang="${lang}"`)
  expect(tag).toContain(`dir="${dir}"`)
  expect(tag).toContain('data-theme="pospay"')
})

it('does not leak locale across sequential differently localized requests', async () => {
  const sequence = [
    { cookie: 'ar', account: 'en', lang: 'ar', dir: 'rtl' },
    { cookie: 'en', account: 'ar', lang: 'en', dir: 'ltr' },
    { cookie: 'ar', account: 'en', lang: 'ar', dir: 'rtl' },
    { cookie: undefined, account: 'en', lang: 'en', dir: 'ltr' },
    { cookie: undefined, account: null, lang: 'ar', dir: 'rtl' },
  ] as const

  for (const step of sequence) {
    jest.mocked(headers).mockResolvedValue(new Headers())
    ;(cookies as jest.Mock).mockResolvedValue({
      get: (key: string) => (key === 'pp_locale' && step.cookie ? { value: step.cookie } : undefined),
    })
    ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(step.account)
    const tag = await documentTag()
    expect(tag).toContain(`lang="${step.lang}"`)
    expect(tag).toContain(`dir="${step.dir}"`)
  }
})

it('retains the theme boot script in <head> before <body> and preserves static metadata', async () => {
  jest.mocked(headers).mockResolvedValue(new Headers())
  ;(cookies as jest.Mock).mockResolvedValue({ get: () => undefined })
  ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(null)

  const markup = renderToStaticMarkup(await RootLayout({ children: null }))
  const headStart = markup.indexOf('<head>')
  const headEnd = markup.indexOf('</head>')
  const bodyStart = markup.indexOf('<body')

  expect(headStart).toBeGreaterThan(-1)
  expect(headEnd).toBeGreaterThan(headStart)
  expect(bodyStart).toBeGreaterThan(headEnd)

  const headMarkup = markup.slice(headStart, headEnd + '</head>'.length)
  const scriptMatch = headMarkup.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)
  expect(scriptMatch).not.toBeNull()
  const scriptContent = scriptMatch?.[1] ?? ''
  expect(scriptContent.trim().length).toBeGreaterThan(0)
  expect(scriptContent).toBe(
    buildThemeBootScript({
      enabled: POSPAY_PHASE2_ENABLED,
      baseDomain: resolveBaseDomain(),
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })
  )

  expect(metadata).toBeDefined()
  expect(metadata.metadataBase).toBeInstanceOf(URL)
  expect(
    metadata.metadataBase instanceof URL ? metadata.metadataBase.origin : null
  ).toBe('https://pospay.systems')
  expect(metadata.title).toMatchObject({
    default: 'PosPay System - AI-Powered POS & Business Management',
  })
})

describe('consent banner locale wiring', () => {
  const GA_MEASUREMENT_ID = 'G-TEST1234'
  const originalGaMeasurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID

  beforeEach(() => {
    // The layout mounts the banner only when a measurement id is configured.
    process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = GA_MEASUREMENT_ID
    mockConsentProps.length = 0
    ;(edgeDb as unknown as { getTenantBySlug: jest.Mock }).getTenantBySlug = jest
      .fn()
      .mockResolvedValue({ slug: 'acme' })
  })

  afterAll(() => {
    if (originalGaMeasurementId === undefined) {
      delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID
    } else {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = originalGaMeasurementId
    }
  })

  // App pages carry no landing locale header, so the layout resolves the
  // language from the request itself and must hand it to the banner: the
  // banner cannot derive it from the pathname there (SAL-P13-VIEW).
  async function requestLayout(
    url: string,
    cookieLocale: 'ar' | 'en' | undefined,
    accountLanguage: string | null = null,
    requestHeaders: Record<string, string> = {},
  ) {
    const response = await middleware(new NextRequest(url, {
      headers: { host: new URL(url).host, ...requestHeaders },
    }))
    const forwarded = new Headers()
    const prefix = 'x-middleware-request-'
    response.headers.forEach((value, key) => {
      if (key.startsWith(prefix)) forwarded.set(key.slice(prefix.length), value)
    })
    jest.mocked(headers).mockResolvedValue(forwarded)
    ;(cookies as jest.Mock).mockResolvedValue({
      get: (key: string) => (key === 'pp_locale' && cookieLocale ? { value: cookieLocale } : undefined),
    })
    ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(accountLanguage)
    return renderToStaticMarkup(await RootLayout({ children: null }))
  }

  function htmlTag(markup: string): string {
    return markup.match(/<html\b[^>]*>/)?.[0] ?? ''
  }

  it.each([
    ['https://app.pospay.systems/login', 'en'],
    ['https://app.pospay.systems/login', 'ar'],
    ['https://acme.pospay.systems/dashboard', 'en'],
    ['https://acme.pospay.systems/dashboard', 'ar'],
    ['https://acme.pospay.systems/', 'en'],
    ['https://acme.pospay.systems/', 'ar'],
  ] as const)(
    'on %s the consent banner receives app locale %s',
    async (url, locale) => {
      await requestLayout(url, locale)

      expect(mockConsentProps.at(-1)?.measurementId).toBe(GA_MEASUREMENT_ID)
      expect(mockConsentProps.at(-1)?.appLocale).toBe(locale)
    },
  )

  it('leaves the consent banner pathname driven on a landing request', async () => {
    await requestLayout('https://www.pospay.systems/en/features', 'ar')

    expect(mockConsentProps.at(-1)?.measurementId).toBe(GA_MEASUREMENT_ID)
    expect(mockConsentProps.at(-1)?.appLocale).toBeUndefined()
  })

  // Unknown paths on the public landing host are still public pages: the
  // consent banner follows their public pathname like recognized landing
  // URLs, never the application locale, while the document keeps the request
  // locale (SAL-P13-VIEW review).
  it.each([
    ['https://www.pospay.systems/en/missing', 'ar'],
    ['https://www.pospay.systems/missing', 'en'],
  ] as const)(
    'keeps the consent banner pathname driven on the unknown public path %s despite the %s cookie',
    async (url, cookieLocale) => {
      const markup = await requestLayout(url, cookieLocale)

      expect(htmlTag(markup)).toContain(`lang="${cookieLocale}"`)
      expect(htmlTag(markup)).toContain(`dir="${dirOf(cookieLocale)}"`)
      expect(mockConsentProps.at(-1)?.measurementId).toBe(GA_MEASUREMENT_ID)
      expect(mockConsentProps.at(-1)?.appLocale).toBeUndefined()
    },
  )

  // A public-routed product page on the landing host is not a landing page:
  // whatever marks unknown public paths for the banner must never flip the
  // document or the banner of /pay pages away from the request locale.
  it('keeps the payment product page html and banner on the request locale', async () => {
    const markup = await requestLayout('https://www.pospay.systems/pay/example-order-ref', 'en')

    expect(htmlTag(markup)).toContain('lang="en"')
    expect(htmlTag(markup)).toContain('dir="ltr"')
    expect(mockConsentProps.at(-1)?.measurementId).toBe(GA_MEASUREMENT_ID)
    expect(mockConsentProps.at(-1)?.appLocale).toBe('en')
  })

  it.each([
    ['https://app.pospay.systems/login'],
    ['https://acme.pospay.systems/login'],
  ] as const)('ignores a forged landing locale header on %s', async (url) => {
    await requestLayout(url, 'ar', null, { [LANDING_LOCALE_HEADER]: 'en' })

    expect(mockConsentProps.at(-1)?.measurementId).toBe(GA_MEASUREMENT_ID)
    expect(mockConsentProps.at(-1)?.appLocale).toBe('ar')
  })

  it.each(['en', 'ar'] as const)(
    'hands the signed-in account language %s to the consent banner when no cookie is set',
    async (accountLanguage) => {
      await requestLayout('https://app.pospay.systems/login', undefined, accountLanguage)

      expect(mockConsentProps.at(-1)?.measurementId).toBe(GA_MEASUREMENT_ID)
      expect(mockConsentProps.at(-1)?.appLocale).toBe(accountLanguage)
    },
  )

  it('does not render the consent banner on the reset password page', async () => {
    await requestLayout('https://app.pospay.systems/reset-password', 'ar')

    expect(mockConsentProps).toHaveLength(0)
  })
})
