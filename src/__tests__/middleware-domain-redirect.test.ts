/** @jest-environment node */

/**
 * Station 4.13, P2-9: the link of a reminder of the staff file opens on the
 * domain of the account, and the redirect to the workspace of the company
 * keeps the destination of the link.
 *
 * The link is '/c/{slug}/login?destination=staff-documents&company=...'. The
 * redirect to the workspace of the company used to keep the path and drop
 * every parameter, so the page of the login opened the dashboard instead of
 * the file of the staff. Only the parameters on the allow-list travel with
 * the redirect.
 */

jest.mock('@/lib/edge-db', () => ({
  edgeDb: {
    getTenantBySlug: jest.fn(async () => null),
  },
}))

import { NextRequest } from 'next/server'
import type { NextResponse } from 'next/server'

const ORIGINAL_ENV = process.env

afterAll(() => {
  process.env = ORIGINAL_ENV
})

async function loadMiddleware(): Promise<(request: NextRequest) => Promise<NextResponse>> {
  process.env = {
    ...ORIGINAL_ENV,
    NEXT_PUBLIC_BASE_DOMAIN: 'pospay.test',
    NEXT_PUBLIC_APP_DOMAIN: 'app.pospay.test',
    NEXT_PUBLIC_LANDING_DOMAIN: 'www.pospay.test',
  }
  jest.resetModules()
  const middlewareModule = await import('@/middleware')
  return middlewareModule.middleware
}

describe('the redirect from the domain of the account to the workspace of a company', () => {
  it('keeps the destination of the link of the reminder', async () => {
    const middleware = await loadMiddleware()
    const request = new NextRequest(
      'https://app.pospay.test/c/salon-a/login?destination=staff-documents&company=11111111-1111-4111-8111-111111111111',
    )

    const response = await middleware(request)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://salon-a.pospay.test/login?destination=staff-documents&company=11111111-1111-4111-8111-111111111111',
    )
  })

  it('drops every parameter that is not on the allow-list', async () => {
    const middleware = await loadMiddleware()
    const request = new NextRequest(
      'https://app.pospay.test/c/salon-a/login?destination=staff-documents&extra=discard',
    )

    const response = await middleware(request)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://salon-a.pospay.test/login?destination=staff-documents',
    )
  })
})

describe('sensitive login parameters', () => {
  it.each(['/login', '/c/acme/login'])('strips sensitive parameters from %s', async pathname => {
    const middleware = await loadMiddleware()
    const request = new NextRequest(
      'https://app.pospay.test' + pathname + '?password=x&email=a%40example.com&token=x&destination=staff-documents&extra=keep',
    )

    const response = await middleware(request)

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      'https://app.pospay.test' + pathname + '?destination=staff-documents&extra=keep',
    )
  })

  it.each([
    ['https://app.pospay.test/c/acme/login/?email=a', 'https://app.pospay.test/c/acme/login/'],
    ['http://localhost:3000/c/acme/login?password=x', 'http://localhost:3000/c/acme/login'],
    ['https://app.pospay.test/register?token=x', 'https://app.pospay.test/register'],
  ])('strips sensitive parameters from %s', async (url, expectedLocation) => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest(url))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(expectedLocation)
  })
})

describe('reset page privacy headers', () => {
  it.each([
    ['https://app.pospay.test/reset-password', 'x-middleware-next', '1'],
    ['https://app.pospay.test/forgot-password', 'x-middleware-next', '1'],
    ['https://app.pospay.test/forgot-password/', 'x-middleware-next', '1'],
    [
      'https://acme.pospay.test/forgot-password',
      'x-middleware-rewrite',
      'https://acme.pospay.test/c/acme/forgot-password',
    ],
    ['http://localhost:3000/c/acme/forgot-password', 'x-middleware-next', '1'],
  ])('sets privacy headers when serving %s', async (url, routingHeader, routingValue) => {
    const middleware = await loadMiddleware()
    if (routingHeader === 'x-middleware-rewrite') {
      const { edgeDb } = await import('@/lib/edge-db')
      jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })
    }

    const response = await middleware(new NextRequest(url))

    expect(response.headers.get(routingHeader)).toBe(routingValue)
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-middleware-request-x-pospay-no-analytics')).toBe('1')
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-pospay-no-analytics')
  })

  it.each([
    ['https://app.pospay.test/login', 'x-middleware-next', '1'],
    ['https://acme.pospay.test/dashboard', 'x-middleware-rewrite', 'https://acme.pospay.test/c/acme/dashboard'],
  ])('omits reset privacy headers when serving %s', async (url, routingHeader, routingValue) => {
    const middleware = await loadMiddleware()
    if (routingHeader === 'x-middleware-rewrite') {
      const { edgeDb } = await import('@/lib/edge-db')
      jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })
    }

    const response = await middleware(new NextRequest(url, { headers: { 'x-pospay-no-analytics': '1' } }))

    expect(response.headers.get(routingHeader)).toBe(routingValue)
    expect(response.headers.get('referrer-policy')).toBeNull()
    expect(response.headers.get('x-middleware-request-x-pospay-no-analytics')).toBeNull()
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).not.toContain('x-pospay-no-analytics')
  })
})

describe('password reset parameters', () => {
  it('forwards the staff reset token to the tenant subdomain and drops unlisted parameters', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest(
      'https://app.pospay.test/c/acme/forgot-password?token=JWT&returnUrl=//evil.com&extra=1',
    ))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://acme.pospay.test/forgot-password?token=JWT')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('strips the password before redirecting the staff reset link to the tenant', async () => {
    const middleware = await loadMiddleware()
    const resetUrl = 'https://app.pospay.test/c/acme/forgot-password?token=JWT'
    const response = await middleware(new NextRequest(resetUrl + '&password=x'))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(resetUrl)
  })

  it('does not forward the reset token to a reserved infrastructure host', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(
      new NextRequest('https://app.pospay.test/c/plan/forgot-password?token=JWT'),
    )

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://plan.pospay.test/forgot-password')
  })

  it('strips the token from the tenant login link', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest('https://app.pospay.test/c/acme/login?token=JWT'))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://app.pospay.test/c/acme/login')
  })

  it('drops the token when redirecting to the tenant reset-password path', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest('https://app.pospay.test/c/acme/reset-password?token=JWT'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://acme.pospay.test/reset-password')
  })

  it.each([
    ['https://acme.pospay.test/forgot-password', 'JWT', true],
    ['https://app.pospay.test/reset-password', 'JWT', true],
    ['https://app.pospay.test/forgot-password', 'JWT', true],
    ['http://localhost:3000/c/acme/forgot-password', 'x', false],
    ['http://localhost:3000/reset-password', 'x', false],
    ['https://localhost:3000/reset-password', 'x', false],
    ['http://127.0.0.1:3000/reset-password', 'x', false],
    ['http://acme.localhost:3000/c/acme/forgot-password', 'x', false],
  ])('moves the reset token into a cookie on %s', async (url, token, secure) => {
    const middleware = await loadMiddleware()
    if (url.startsWith('https://acme.')) {
      const { edgeDb } = await import('@/lib/edge-db')
      jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })
    }

    const response = await middleware(new NextRequest(url + '?token=' + token, {
      headers: { host: new URL(url).host },
    }))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(url)
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
    const cookie = response.headers.get('set-cookie')?.split('; ')
    expect(cookie).toEqual(expect.arrayContaining([
      (secure ? '__Host-pospay_reset_token=' : 'pospay_reset_token=') + token, 'HttpOnly', 'Path=/', 'Max-Age=900', 'SameSite=lax',
    ]))
    if (secure) expect(cookie).toContain('Secure')
    else expect(cookie).not.toContain('Secure')
    expect(cookie?.some(part => part.startsWith('Domain='))).toBe(false)
  })

  it.each(['?token=&token=JWT', '?token=', '?token=A&token=B'])(
    'removes all token values in %s without setting a cookie',
    async query => {
      const middleware = await loadMiddleware()
      const url = 'https://app.pospay.test/reset-password'
      const response = await middleware(new NextRequest(url + query))

      expect(response.status).toBe(302)
      expect(response.headers.get('location')).toBe(url)
      expect(response.headers.get('referrer-policy')).toBe('no-referrer')
      expect(response.headers.get('set-cookie')).toBeNull()
    },
  )

  it('uses the public HTTPS host when the proxy forwards to an internal URL', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest('http://0.0.0.0:3000/reset-password?token=JWT', {
      headers: { host: 'app.pospay.test', 'x-forwarded-proto': 'http' },
    }))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://app.pospay.test/reset-password')
    expect(response.cookies.get('__Host-pospay_reset_token')).toMatchObject({ value: 'JWT', secure: true })
  })

  it.each(['/reset-password', '/forgot-password'])('redirects the landing domain %s without query', async path => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest('https://www.pospay.test' + path + '?token=JWT'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.pospay.test' + path)
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('strips sensitive parameters before exchanging a tenant reset token', async () => {
    const middleware = await loadMiddleware()
    const resetUrl = 'https://acme.pospay.test/forgot-password?token=JWT'
    const redirect = await middleware(new NextRequest(resetUrl + '&password=x&ToKeN=y&keep=1'))

    expect(redirect.status).toBe(302)
    expect(redirect.headers.get('location')).toBe(resetUrl + '&keep=1')
    expect(redirect.headers.get('set-cookie')).toBeNull()

    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(new NextRequest(resetUrl + '&keep=1'))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://acme.pospay.test/forgot-password?keep=1')
    expect(response.cookies.get('__Host-pospay_reset_token')?.value).toBe('JWT')
  })

  it('keeps unrelated query parameters while removing an empty tenant reset token', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const url = 'https://acme.pospay.test/forgot-password'
    const response = await middleware(new NextRequest(url + '?token=&extra=1'))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(url + '?extra=1')
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it.each([
    ['/forgot-password', '/forgot-password'],
    ['/dashboard?token=JWT&x=1', '/dashboard'],
  ])('rewrites %s without query parameters', async (path, expectedPath) => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(new NextRequest('https://acme.pospay.test' + path))

    expect(response.headers.get('x-middleware-rewrite')).toBe('https://acme.pospay.test/c/acme' + expectedPath)
    expect(response.headers.get('x-pathname')).toBe('/c/acme' + expectedPath)
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('keeps the exact token key while stripping sensitive keys', async () => {
    const middleware = await loadMiddleware()
    const resetUrl = 'http://localhost:3000/c/acme/forgot-password?token=reset-jwt'
    const request = new NextRequest(resetUrl + '&password=x&access_token=x&apikey=x')

    const response = await middleware(request)

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(resetUrl)
  })

  it('strips a token key in another case', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(
      new NextRequest('http://localhost:3000/c/acme/forgot-password?ToKeN=reset-jwt'),
    )

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('http://localhost:3000/c/acme/forgot-password')
  })

  it('rewrites the service agenda deep link to the guarded tenant page', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ slug: 'salon-a' } as Awaited<ReturnType<typeof edgeDb.getTenantBySlug>>)
    const response = await middleware(new NextRequest('https://salon-a.pospay.test/service-appointments?appointment=example&version=3&returnUrl=%2Fdashboard'))
    expect(response.headers.get('x-middleware-rewrite')).toBe('https://salon-a.pospay.test/c/salon-a/service-appointments?appointment=example&version=3')
  })

  it.each(['/pos', '/service-appointments'])('drops booking parameters on the app-domain redirect to %s', async path => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest(
      'https://app.pospay.test/c/acme' + path + '?appointment=example&version=3&returnUrl=%2Fdashboard',
    ))
    expect(response.headers.get('location')).toBe('https://acme.pospay.test' + path)
  })

  it.each([
    ['/pos?appointment=example&version=3&returnUrl=%2Fdashboard&tab=a', '/pos?appointment=example&version=3'],
    ['/accounting/payment-entries/new?returnUrl=%2Fdashboard&tab=a', '/accounting/payment-entries/new'],
    ['/items', '/items'],
  ])('forwards only approved booking parameters when rewriting %s', async (input, expected) => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ slug: 'salon-a' } as Awaited<ReturnType<typeof edgeDb.getTenantBySlug>>)
    const response = await middleware(new NextRequest(`https://salon-a.pospay.test${input}`))
    expect(response.headers.get('x-middleware-rewrite')).toBe(`https://salon-a.pospay.test/c/salon-a${expected}`)
  })
})

describe('forwarded x-pathname request header', () => {
  it.each([
    '/c/acme/appointments',
    '/c/acme/settings/commissions',
    '/c/acme/my/commissions',
  ])('forwards x-pathname as a request header for direct local path %s', async pathname => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest(`http://127.0.0.1:3197${pathname}`))

    expect(response.headers.get('x-middleware-request-x-pathname')).toBe(pathname)
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-pathname')
  })

  it('forwards the rewritten tenant pathname as a request header and preserves the response header', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(new NextRequest('https://acme.pospay.test/appointments'))

    expect(response.headers.get('x-middleware-request-x-pathname')).toBe('/c/acme/appointments')
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-pathname')
    expect(response.headers.get('x-pathname')).toBe('/c/acme/appointments')
  })

  it('overwrites a client-spoofed x-pathname header on direct local tenant requests', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(
      new NextRequest('http://127.0.0.1:3197/c/acme/appointments', {
        headers: { 'x-pathname': '/c/acme/login' },
      }),
    )

    expect(response.headers.get('x-middleware-request-x-pathname')).toBe('/c/acme/appointments')
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-pathname')
  })

  it('overwrites a client-spoofed x-pathname header on app domain non-/c/ requests', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(
      new NextRequest('https://app.pospay.test/account', {
        headers: { 'x-pathname': '/c/acme/dashboard' },
      }),
    )

    expect(response.headers.get('x-middleware-request-x-pathname')).toBe('/account')
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-pathname')
  })

  it('forwards the rewritten /pos-register.html pathname for /pos/register', async () => {
    const middleware = await loadMiddleware()
    const response = await middleware(new NextRequest('http://127.0.0.1:3197/pos/register'))
    const rewriteTarget = response.headers.get('x-middleware-rewrite')

    expect(rewriteTarget).not.toBeNull()
    expect(new URL(rewriteTarget as string).pathname).toBe('/pos-register.html')
    expect(response.headers.get('x-middleware-request-x-pathname')).toBe('/pos-register.html')
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-pathname')
  })
})

/**
 * SAL-P13-VIEW: the consent banner of a tenant site links /privacy, but the
 * privacy page only exists on the public landing host. The old router served
 * the link by rewriting /privacy into the workspace (/c/acme/privacy, which
 * is a 404) after looking the tenant up. The regression pins the target
 * behavior: the EXACT landing privacy paths only (a trailing slash or any
 * other suffix is a different path) redirect safely to the configured landing
 * host with an explicit empty fragment — no query, no tenant data lookup, no
 * rewrite — while every other tenant path and the payment pages keep their
 * current routing.
 */
describe('tenant privacy links (SAL-P13-VIEW)', () => {
  it.each(['/privacy', '/en/privacy'])('redirects the consent link %s on a valid tenant to the landing host without a tenant lookup or query', async path => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })
    jest.mocked(edgeDb.getTenantBySlug).mockClear()

    const response = await middleware(
      new NextRequest(`https://acme.pospay.test${path}?utm_source=consent&token=JWT`))

    // The privacy link is answered with a redirect, never an error or a pass-through.
    const status = response.status
    expect(status).toBeGreaterThanOrEqual(300)
    expect(status).toBeLessThan(400)
    // The redirect target is the configured landing host at the same path,
    // with an explicit empty fragment that blocks browser fragment carryover.
    // (The raw header string is the pin: URL parsing collapses `#` away.)
    const location = response.headers.get('location')
    expect(location).toBe(`https://www.pospay.test${path}#`)
    // No query travels with the redirect.
    expect(new URL(location as string).search).toBe('')
    // The privacy link is not rewritten into the workspace.
    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
    // No workspace pathname is exposed for the privacy link: neither as a
    // response header, nor as a forwarded request header, nor is the request
    // header pipeline touched at all.
    expect(response.headers.get('x-pathname')).toBeNull()
    expect(response.headers.get('x-middleware-request-x-pathname')).toBeNull()
    expect(response.headers.get('x-middleware-override-headers')).toBeNull()
    // The privacy redirect adds no CORS headers of its own: none are needed
    // when the browser sent no Origin.
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    // No tenant data is looked up for the privacy link.
    expect(jest.mocked(edgeDb.getTenantBySlug)).not.toHaveBeenCalled()
  })

  it('keeps the landing privacy pages working on www with no redirect', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockClear()

    for (const path of ['/privacy', '/en/privacy']) {
      const response = await middleware(new NextRequest(`https://www.pospay.test${path}`))
      // www is served as landing content and is not redirected.
      expect(response.headers.get('x-middleware-next')).toBe('1')
      expect(response.headers.get('location')).toBeNull()
    }
    // www needs no tenant data.
    expect(jest.mocked(edgeDb.getTenantBySlug)).not.toHaveBeenCalled()
  })

  it.each([
    ['/privacy/x', '/c/acme/privacy/x'],
    ['/privacy-policy', '/c/acme/privacy-policy'],
    ['/en/privacyz', '/c/acme/en/privacyz'],
    ['/en/privacy/x', '/c/acme/en/privacy/x'],
    ['/privacy//', '/c/acme/privacy//'],
    ['/%70rivacy', '/c/acme/%70rivacy'],
  ])('never redirects the non-privacy tenant path %s', async (path, rewritePath) => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })

    const response = await middleware(new NextRequest(`https://acme.pospay.test${path}`))

    expect(response.headers.get('x-middleware-rewrite')).toBe(`https://acme.pospay.test${rewritePath}`)
    expect(response.headers.get('location')).toBeNull()
  })

  it('keeps the payment page and the payment entries page untouched by the privacy redirect', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockClear()

    const pay = await middleware(new NextRequest('https://acme.pospay.test/pay/abc?x=1'))
    // The payment page passes through untouched.
    expect(pay.headers.get('x-middleware-next')).toBe('1')
    // The payment page is never redirected by the privacy rule.
    expect(pay.headers.get('location')).toBeNull()
    // The payment page needs no tenant data.
    expect(jest.mocked(edgeDb.getTenantBySlug)).not.toHaveBeenCalled()

    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })
    const entries = await middleware(
      new NextRequest('https://acme.pospay.test/accounting/payment-entries/new'))
    expect(entries.headers.get('x-middleware-rewrite')).toBe(
      'https://acme.pospay.test/c/acme/accounting/payment-entries/new')
    expect(entries.headers.get('location')).toBeNull()
  })

  it.each([
    ['/privacy/', '/c/acme/privacy/'],
    ['/en/privacy/', '/c/acme/en/privacy/'],
  ])('never redirects the trailing-slash path %s: it keeps normal tenant handling', async (path, rewritePath) => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest(`https://acme.pospay.test${path}?utm_source=consent&token=JWT`))

    // Only the EXACT privacy path is redirected: a trailing slash names a
    // different path and falls through to the normal tenant rewrite, which
    // drops the request query (no parameter rule exists for this path).
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-rewrite')).toBe(`https://acme.pospay.test${rewritePath}`)
    expect(jest.mocked(edgeDb.getTenantBySlug)).toHaveBeenCalled()
  })

  it('redirects a HEAD request for the tenant privacy link to the landing host', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockClear()

    const response = await middleware(
      new NextRequest('https://acme.pospay.test/privacy', { method: 'HEAD' }))

    // The explicit empty fragment and no-query rules hold for HEAD too.
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://www.pospay.test/privacy#')
    expect(new URL(response.headers.get('location') as string).search).toBe('')
    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
    expect(response.headers.get('x-pathname')).toBeNull()
    expect(response.headers.get('x-middleware-request-x-pathname')).toBeNull()
    expect(response.headers.get('x-middleware-override-headers')).toBeNull()
    expect(jest.mocked(edgeDb.getTenantBySlug)).not.toHaveBeenCalled()
  })

  it('adds subdomain CORS headers to the privacy redirect for a same-site origin', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockClear()

    const response = await middleware(new NextRequest('https://acme.pospay.test/privacy?token=JWT', {
      headers: { origin: 'https://acme.pospay.test' },
    }))

    // The redirect itself is unchanged by the origin; only the CORS headers
    // are added so RSC/prefetch requests can follow it cross-subdomain.
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://www.pospay.test/privacy#')
    expect(response.headers.get('access-control-allow-origin')).toBe('https://acme.pospay.test')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(jest.mocked(edgeDb.getTenantBySlug)).not.toHaveBeenCalled()
  })

  it('does not redirect a POST request for the tenant privacy link and keeps normal tenant handling', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest('https://acme.pospay.test/privacy?utm_source=consent', { method: 'POST' }))

    // A non-GET/HEAD method is never redirected by the privacy rule: it falls
    // through to the normal tenant handling, which rewrites into the workspace.
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-rewrite')).toBe('https://acme.pospay.test/c/acme/privacy')
    expect(jest.mocked(edgeDb.getTenantBySlug)).toHaveBeenCalled()
  })

  it('still answers the invalid-subdomain error for /privacy on a malformed tenant host', async () => {
    const middleware = await loadMiddleware()
    const { edgeDb } = await import('@/lib/edge-db')
    jest.mocked(edgeDb.getTenantBySlug).mockClear()

    const response = await middleware(new NextRequest('https://bad_sub.pospay.test/privacy'))

    // The invalid-subdomain error takes precedence over the privacy redirect.
    expect(response.headers.get('location')).toBe('https://app.pospay.test/error?code=invalid-subdomain')
    expect(response.headers.get('location')).not.toContain('www.pospay.test')
    expect(jest.mocked(edgeDb.getTenantBySlug)).not.toHaveBeenCalled()
  })
})
