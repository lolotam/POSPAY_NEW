/** @jest-environment node */

/**
 * Station 021 (T041, plan §13.4): server layout isolation tests for the
 * standalone guest route `/customer-display`.
 *
 * Feeds the real `middleware` forwarded request headers into the server
 * `RootLayout`, matching `root-layout-locale.test.tsx`, using behavioral
 * provider mocks and local stubs only (no real DB, session, network or browser).
 *
 * - Exact `/customer-display` on the app domain renders its children with the
 *   Arabic RTL default when no locale cookie is present, performs no account
 *   language or staff/account auth lookup, and omits `ErrorCaptureProvider` and
 *   `AnalyticsConsent` even when GA is configured.
 * - Ordinary staff pages (both app-domain `/account` and a tenant-subdomain
 *   staff route rewritten to `/c/<slug>/...`) preserve all current providers
 *   and normal account locale lookup even if the caller spoofs
 *   `x-pospay-customer-display: 1`.
 */

import type { ReactNode } from 'react'
import { NextRequest } from 'next/server'
import type { NextResponse } from 'next/server'
import { NO_ANALYTICS_REQUEST_HEADER } from '@/lib/navigation/reset-token-paths'

jest.mock('next/font/google', () => ({ Inter: () => ({ variable: 'font' }) }))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }))
jest.mock('@/i18n/account-language', () => ({
  getSignedInAccountLanguage: jest.fn(),
  accountLanguageById: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/auth/account-auth', () => ({ accountAuth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  db: {
    select: jest.fn(() => {
      throw new Error('Unexpected database access in customer-display layout test')
    }),
  },
}))
jest.mock('@/lib/edge-db', () => ({
  edgeDb: {
    getTenantBySlug: jest.fn(async () => null),
  },
}))
jest.mock('@/components/providers/ThemeProvider', () => ({
  ThemeProvider: jest.fn(({ children }: { children?: ReactNode }) => (
    <div data-provider="theme">{children}</div>
  )),
}))
jest.mock('@/components/providers/ErrorCaptureProvider', () => ({
  ErrorCaptureProvider: jest.fn(({ children }: { children?: ReactNode }) => (
    <div data-provider="error-capture">{children}</div>
  )),
}))
jest.mock('@/components/providers/ProductThemeScope', () => ({
  ProductThemeScope: jest.fn(() => <span data-provider="product-theme-scope" />),
}))
jest.mock('@/components/consent/AnalyticsConsent', () => ({
  AnalyticsConsent: jest.fn(({ measurementId }: { measurementId: string }) => (
    <aside data-provider="analytics-consent" data-measurement-id={measurementId} />
  )),
}))

const ORIGINAL_ENV = process.env
const APP_HOST = 'app.pospay.systems'
const TENANT_HOST = 'acme.pospay.systems'
const GA_MEASUREMENT_ID = 'G-TEST123456'
const GUEST_MARKER_HEADER = 'x-pospay-customer-display'

const TEST_ENV: Record<string, string | undefined> = {
  NEXT_PUBLIC_BASE_DOMAIN: 'pospay.systems',
  NEXT_PUBLIC_APP_DOMAIN: APP_HOST,
  NEXT_PUBLIC_LANDING_DOMAIN: 'www.pospay.systems',
  NEXT_PUBLIC_POSPAY_PHASE2: '1',
  NEXT_PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
}

afterAll(() => {
  process.env = ORIGINAL_ENV
})

function applyTestEnv(): void {
  const nextEnv: NodeJS.ProcessEnv = { ...ORIGINAL_ENV }
  for (const [key, value] of Object.entries(TEST_ENV)) {
    if (value === undefined) delete nextEnv[key]
    else nextEnv[key] = value
  }
  process.env = nextEnv
}

function forwardedRequestHeaders(request: NextRequest, response: NextResponse): Headers {
  const overrideList = response.headers.get('x-middleware-override-headers')
  if (overrideList === null) {
    return new Headers(request.headers)
  }

  const allowed = new Set(
    overrideList
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  )
  const forwarded = new Headers()
  const prefix = 'x-middleware-request-'
  response.headers.forEach((value, key) => {
    if (!key.startsWith(prefix)) return
    const name = key.slice(prefix.length)
    if (allowed.has(name.toLowerCase())) {
      forwarded.set(name, value)
    }
  })
  return forwarded
}

function htmlTagOf(markup: string): string {
  const match = markup.match(/<html\b[^>]*>/)
  expect(match).not.toBeNull()
  return match?.[0] ?? ''
}

async function loadSubject() {
  applyTestEnv()
  jest.resetModules()

  const [
    { default: RootLayout },
    { middleware },
    { renderToStaticMarkup },
    { headers, cookies },
    { getSignedInAccountLanguage, accountLanguageById },
    { auth },
    { accountAuth },
    { edgeDb },
    { ThemeProvider },
    { ErrorCaptureProvider },
    { ProductThemeScope },
    { AnalyticsConsent },
  ] = await Promise.all([
    import('../layout'),
    import('@/middleware'),
    import('react-dom/server'),
    import('next/headers'),
    import('@/i18n/account-language'),
    import('@/lib/auth'),
    import('@/lib/auth/account-auth'),
    import('@/lib/edge-db'),
    import('@/components/providers/ThemeProvider'),
    import('@/components/providers/ErrorCaptureProvider'),
    import('@/components/providers/ProductThemeScope'),
    import('@/components/consent/AnalyticsConsent'),
  ])

  const getAccountLanguageMock = jest.mocked(getSignedInAccountLanguage)
  const accountLanguageByIdMock = jest.mocked(accountLanguageById)
  const authMock = auth as unknown as jest.Mock
  const accountAuthMock = accountAuth as unknown as jest.Mock
  const cookiesMock = cookies as unknown as jest.Mock
  const getTenantBySlugMock = jest.mocked(edgeDb.getTenantBySlug)

  getAccountLanguageMock.mockResolvedValue('en')
  accountLanguageByIdMock.mockResolvedValue('en')
  authMock.mockResolvedValue({ user: { id: 'staff-1', accountId: 'acc-1' } })
  accountAuthMock.mockResolvedValue({ user: { id: 'account-1', accountId: 'acc-1' } })
  cookiesMock.mockResolvedValue({ get: () => undefined })
  getTenantBySlugMock.mockResolvedValue(null)

  return {
    RootLayout,
    middleware,
    renderToStaticMarkup,
    headers: jest.mocked(headers),
    getSignedInAccountLanguage: getAccountLanguageMock,
    accountLanguageById: accountLanguageByIdMock,
    auth: authMock,
    accountAuth: accountAuthMock,
    getTenantBySlug: getTenantBySlugMock,
    ThemeProvider: jest.mocked(ThemeProvider),
    ErrorCaptureProvider: jest.mocked(ErrorCaptureProvider),
    ProductThemeScope: jest.mocked(ProductThemeScope),
    AnalyticsConsent: jest.mocked(AnalyticsConsent),
  }
}

const guestHeaderCases: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ['without extra headers', {}],
  ['with spoofed analytics opt-in header', { [NO_ANALYTICS_REQUEST_HEADER]: '0' }],
]

describe('RootLayout isolation for standalone /customer-display', () => {
  it.each(guestHeaderCases)(
    'isolates exact /customer-display on the app domain %s',
    async (_label, extraHeaders) => {
      const subject = await loadSubject()
      const request = new NextRequest(`https://${APP_HOST}/customer-display`, {
        headers: { host: APP_HOST, ...extraHeaders },
      })
      const response = await subject.middleware(request)

      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('x-middleware-rewrite')).toBeNull()

      subject.headers.mockResolvedValue(forwardedRequestHeaders(request, response))
      const markup = subject.renderToStaticMarkup(
        await subject.RootLayout({
          children: <main data-testid="customer-display-child">Customer display board</main>,
        }),
      )
      const htmlTag = htmlTagOf(markup)

      expect(markup).toContain('data-testid="customer-display-child"')
      expect(markup).toContain('Customer display board')
      expect(htmlTag).toContain('lang="ar"')
      expect(htmlTag).toContain('dir="rtl"')
      expect(subject.getSignedInAccountLanguage).not.toHaveBeenCalled()
      expect(subject.accountLanguageById).not.toHaveBeenCalled()
      expect(subject.auth).not.toHaveBeenCalled()
      expect(subject.accountAuth).not.toHaveBeenCalled()
      expect(subject.getTenantBySlug).not.toHaveBeenCalled()
      expect(subject.ErrorCaptureProvider).not.toHaveBeenCalled()
      expect(markup).not.toContain('data-provider="error-capture"')
      expect(subject.AnalyticsConsent).not.toHaveBeenCalled()
      expect(markup).not.toContain('data-provider="analytics-consent"')
    },
  )

  it('preserves staff providers and account locale lookup on app-domain /account despite spoofed guest marker header', async () => {
    const subject = await loadSubject()
    const request = new NextRequest(`https://${APP_HOST}/account`, {
      headers: { host: APP_HOST, [GUEST_MARKER_HEADER]: '1' },
    })
    const response = await subject.middleware(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-rewrite')).toBeNull()

    subject.headers.mockResolvedValue(forwardedRequestHeaders(request, response))
    const markup = subject.renderToStaticMarkup(
      await subject.RootLayout({
        children: <main data-testid="staff-page-child">Staff account content</main>,
      }),
    )
    const htmlTag = htmlTagOf(markup)

    expect(markup).toContain('data-testid="staff-page-child"')
    expect(markup).toContain('Staff account content')
    expect(htmlTag).toContain('lang="en"')
    expect(htmlTag).toContain('dir="ltr"')
    expect(htmlTag).toContain('data-theme="pospay"')
    expect(subject.getSignedInAccountLanguage).toHaveBeenCalledTimes(1)
    expect(subject.accountLanguageById).not.toHaveBeenCalled()
    expect(subject.getTenantBySlug).not.toHaveBeenCalled()
    expect(subject.ThemeProvider).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="theme"')
    expect(subject.ErrorCaptureProvider).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="error-capture"')
    expect(subject.ProductThemeScope).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="product-theme-scope"')
    expect(subject.AnalyticsConsent).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="analytics-consent"')
    expect(markup).toContain(`data-measurement-id="${GA_MEASUREMENT_ID}"`)
  })

  it('preserves staff providers and account locale lookup on tenant staff rewrite despite spoofed guest marker header', async () => {
    const subject = await loadSubject()
    subject.getTenantBySlug.mockResolvedValueOnce({ id: 'tenant-1', slug: 'acme' })

    const request = new NextRequest(`https://${TENANT_HOST}/restaurant/customer-display`, {
      headers: { host: TENANT_HOST, [GUEST_MARKER_HEADER]: '1' },
    })
    const response = await subject.middleware(request)

    expect(subject.getTenantBySlug).toHaveBeenCalledWith('acme')
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-rewrite')).toBe(
      `https://${TENANT_HOST}/c/acme/restaurant/customer-display`,
    )

    subject.headers.mockResolvedValue(forwardedRequestHeaders(request, response))
    const markup = subject.renderToStaticMarkup(
      await subject.RootLayout({
        children: <main data-testid="staff-page-child">Staff display settings</main>,
      }),
    )
    const htmlTag = htmlTagOf(markup)

    expect(markup).toContain('data-testid="staff-page-child"')
    expect(markup).toContain('Staff display settings')
    expect(htmlTag).toContain('lang="en"')
    expect(htmlTag).toContain('dir="ltr"')
    expect(htmlTag).toContain('data-theme="pospay"')
    expect(subject.getSignedInAccountLanguage).toHaveBeenCalledTimes(1)
    expect(subject.accountLanguageById).not.toHaveBeenCalled()
    expect(subject.ThemeProvider).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="theme"')
    expect(subject.ErrorCaptureProvider).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="error-capture"')
    expect(subject.ProductThemeScope).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="product-theme-scope"')
    expect(subject.AnalyticsConsent).toHaveBeenCalledTimes(1)
    expect(markup).toContain('data-provider="analytics-consent"')
    expect(markup).toContain(`data-measurement-id="${GA_MEASUREMENT_ID}"`)
  })
})
