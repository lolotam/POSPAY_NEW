/** @jest-environment node */

/**
 * Station 021 (T041, plan §§7, 8, 13.4): routing regression tests for the
 * standalone guest customer display route `/customer-display`.
 *
 * The PM selected `/customer-display` as the exact standalone guest path on:
 * - the configured app domain (`NEXT_PUBLIC_APP_DOMAIN`),
 * - tenant subdomains (`*.<base-domain>`), and
 * - local development (`localhost`, `127.0.0.1`, `<slug>.localhost`).
 *
 * On those hosts it must pass straight through with no rewrite to `/c/<slug>`,
 * no login or external redirect, no `edgeDb` tenant lookup, uncached
 * `private, no-store` response headers, and `NO_ANALYTICS_REQUEST_HEADER`
 * forwarded to the server layout (`x-middleware-request-*` +
 * `x-middleware-override-headers`) without emitting the internal header as a
 * direct client response header.
 *
 * Existing staff `/restaurant/customer-display` routing, exact-path boundaries
 * (no broad `/customer-display*` prefixes), unrelated/unknown host policy,
 * middleware matcher coverage, and `public/sw.js` bypass must remain intact.
 */

jest.mock('@/lib/edge-db', () => ({
  edgeDb: {
    getTenantBySlug: jest.fn(async () => null),
  },
}))

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { NextRequest } from 'next/server'
import type { NextResponse } from 'next/server'
import { NO_ANALYTICS_REQUEST_HEADER } from '@/lib/navigation/reset-token-paths'

const ORIGINAL_ENV = process.env
const CONFIGURED_ENV: Record<string, string | undefined> = {
  NEXT_PUBLIC_BASE_DOMAIN: 'pospay.test',
  NEXT_PUBLIC_APP_DOMAIN: 'app.pospay.test',
  NEXT_PUBLIC_LANDING_DOMAIN: 'www.pospay.test',
}
const LOCAL_ONLY_ENV: Record<string, string | undefined> = {
  NEXT_PUBLIC_BASE_DOMAIN: 'localhost',
  NEXT_PUBLIC_APP_DOMAIN: undefined,
  NEXT_PUBLIC_LANDING_DOMAIN: undefined,
}

const MATCHER_PATTERN = /^\/\(\(\?!([^)]*)\)\.\*\)$/

function matcherRegex(pattern: string): RegExp {
  const segments = MATCHER_PATTERN.exec(pattern)?.[1]
  if (!segments) {
    throw new Error(`Unsupported matcher pattern: ${pattern}`)
  }
  return new RegExp(`^/(?!${segments}).*$`)
}

afterAll(() => {
  process.env = ORIGINAL_ENV
})

async function loadMiddleware(overrides: Record<string, string | undefined> = CONFIGURED_ENV) {
  const nextEnv: NodeJS.ProcessEnv = { ...ORIGINAL_ENV }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete nextEnv[key]
    else nextEnv[key] = value
  }
  process.env = nextEnv
  jest.resetModules()
  const [{ middleware, config }, { edgeDb }] = await Promise.all([
    import('@/middleware'),
    import('@/lib/edge-db'),
  ])
  return { middleware, config, edgeDb }
}

function assertPrivateNoStore(response: NextResponse): void {
  const header = response.headers.get('cache-control')
  expect(header).not.toBeNull()
  const directives = (header ?? '')
    .split(',')
    .map(part => part.trim().toLowerCase())
    .filter(Boolean)
  expect(directives).toContain('private')
  expect(directives).toContain('no-store')
  expect(directives).not.toContain('public')
  expect(directives).not.toContain('immutable')
  expect(directives.some(d => d === 's-maxage' || d.startsWith('s-maxage='))).toBe(false)
  expect(
    directives.some(d => d === 'stale-while-revalidate' || d.startsWith('stale-while-revalidate=')),
  ).toBe(false)
  expect(directives.some(d => d === 'stale-if-error' || d.startsWith('stale-if-error='))).toBe(false)
  for (const directive of directives) {
    if (directive === 'max-age' || directive.startsWith('max-age=')) {
      const rawValue = directive.slice('max-age='.length).replace(/^"|"$/g, '')
      expect(rawValue).toBe('0')
    }
  }
}

function assertNoAnalyticsForwarded(response: NextResponse): void {
  expect(response.headers.get(`x-middleware-request-${NO_ANALYTICS_REQUEST_HEADER}`)).toBe('1')
  expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain(
    NO_ANALYTICS_REQUEST_HEADER,
  )
  expect(response.headers.get(NO_ANALYTICS_REQUEST_HEADER)).toBeNull()
}

function assertNoAnalyticsOmitted(response: NextResponse): void {
  expect(response.headers.get(`x-middleware-request-${NO_ANALYTICS_REQUEST_HEADER}`)).toBeNull()
  expect(response.headers.get('x-middleware-override-headers')?.split(',') ?? []).not.toContain(
    NO_ANALYTICS_REQUEST_HEADER,
  )
  expect(response.headers.get(NO_ANALYTICS_REQUEST_HEADER)).toBeNull()
}

function assertStandaloneGuestResponse(response: NextResponse): void {
  expect(response.status).toBe(200)
  expect(response.headers.get('x-middleware-next')).toBe('1')
  expect(response.headers.get('x-middleware-rewrite')).toBeNull()
  expect(response.headers.get('location')).toBeNull()
  expect(response.headers.get('x-pathname') ?? '').not.toMatch(/^\/c(?:\/|$)/)
  expect(response.headers.get('x-tenant-slug')).toBeNull()
  expect(response.headers.get('set-cookie')).toBeNull()
  assertPrivateNoStore(response)
  assertNoAnalyticsForwarded(response)
}

describe('standalone /customer-display guest routing', () => {
  it('serves /customer-display directly on the configured app domain without login, rewrite, redirect, or tenant lookup', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    const response = await middleware(new NextRequest('https://app.pospay.test/customer-display'))

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it('serves /customer-display on the configured app domain behind an internal plain HTTP URL', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('http://0.0.0.0:3000/customer-display', {
        headers: { host: 'app.pospay.test', 'x-forwarded-proto': 'http' },
      }),
    )

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it.each([
    ['acme', { id: 't1', slug: 'acme' }],
    ['salon-a', { id: 't2', slug: 'salon-a' }],
  ])('serves /customer-display directly on tenant subdomain %s.pospay.test without rewriting to /c', async (slug, tenant) => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue(tenant)

    const response = await middleware(new NextRequest(`https://${slug}.pospay.test/customer-display`))

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it('does not look up the tenant or redirect to signup when a valid-format subdomain has no tenant record', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue(null)

    const response = await middleware(
      new NextRequest('https://unknown-tenant.pospay.test/customer-display'),
    )

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it('does not redirect to the lookup error page if edgeDb would fail', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockRejectedValue(new Error('edge db unavailable'))

    const response = await middleware(new NextRequest('https://outage.pospay.test/customer-display'))

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it.each([
    'http://localhost:3000/customer-display',
    'http://127.0.0.1:3000/customer-display',
    'http://acme.localhost:3000/customer-display',
  ])('serves /customer-display standalone on local host %s under configured domain env', async url => {
    const { middleware, edgeDb } = await loadMiddleware(CONFIGURED_ENV)
    const response = await middleware(
      new NextRequest(url, { headers: { host: new URL(url).host } }),
    )

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it.each([
    'http://localhost:3000/customer-display',
    'http://127.0.0.1:3000/customer-display',
    'http://acme.localhost:3000/customer-display',
  ])('serves /customer-display standalone on local host %s under local-only env', async url => {
    const { middleware, edgeDb } = await loadMiddleware(LOCAL_ONLY_ENV)
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest(url, { headers: { host: new URL(url).host } }),
    )

    assertStandaloneGuestResponse(response)
    expect(edgeDb.getTenantBySlug).not.toHaveBeenCalled()
  })

  it.each([
    'https://app.pospay.test/customer-display',
    'https://acme.pospay.test/customer-display',
    'http://localhost:3000/customer-display',
  ])('overwrites caller-supplied %s no-analytics header to 1 without exposing it to the client', async url => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest(url, {
        headers: {
          host: new URL(url).host,
          [NO_ANALYTICS_REQUEST_HEADER]: '0',
        },
      }),
    )

    assertStandaloneGuestResponse(response)
  })
})

describe('exact path boundary with no broad prefixes', () => {
  it.each([
    '/customer-display/extra',
    '/customer-display/settings',
    '/customer-display-extra',
  ])('keeps app-domain %s on the existing landing redirect policy', async pathname => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(new NextRequest(`https://app.pospay.test${pathname}`))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(`https://www.pospay.test${pathname}`)
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it.each([
    '/customer-display/extra',
    '/customer-display-extra',
  ])('keeps tenant-subdomain %s rewritten into /c/acme without guest headers', async pathname => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest(`https://acme.pospay.test${pathname}`, {
        headers: { [NO_ANALYTICS_REQUEST_HEADER]: '1' },
      }),
    )

    expect(response.headers.get('x-middleware-rewrite')).toBe(`https://acme.pospay.test/c/acme${pathname}`)
    expect(response.headers.get('x-pathname')).toBe(`/c/acme${pathname}`)
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it.each([
    '/customer-display/extra',
    '/customer-display-extra',
  ])('keeps local %s without guest cache or no-analytics headers', async pathname => {
    const { middleware } = await loadMiddleware()
    const url = `http://localhost:3000${pathname}`
    const response = await middleware(
      new NextRequest(url, {
        headers: {
          host: 'localhost:3000',
          [NO_ANALYTICS_REQUEST_HEADER]: '1',
        },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps local /c/acme/customer-display under the dev /c handler without guest headers', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('http://localhost:3000/c/acme/customer-display', {
        headers: {
          host: 'localhost:3000',
          [NO_ANALYTICS_REQUEST_HEADER]: '1',
        },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('x-pathname')).toBe('/c/acme/customer-display')
    expect(response.headers.get('x-tenant-slug')).toBe('acme')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps app-domain /c/acme/customer-display redirecting to the tenant subdomain', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(new NextRequest('https://app.pospay.test/c/acme/customer-display'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://acme.pospay.test/customer-display')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })
})

describe('existing staff /restaurant/customer-display routing', () => {
  it('rewrites tenant-subdomain /restaurant/customer-display to /c/acme/restaurant/customer-display without guest headers', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest('https://acme.pospay.test/restaurant/customer-display', {
        headers: { [NO_ANALYTICS_REQUEST_HEADER]: '1' },
      }),
    )

    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'https://acme.pospay.test/c/acme/restaurant/customer-display',
    )
    expect(response.headers.get('x-pathname')).toBe('/c/acme/restaurant/customer-display')
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('redirects document requests for tenant /c/acme/restaurant/customer-display to the clean staff URL', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest('https://acme.pospay.test/c/acme/restaurant/customer-display'),
    )

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      'https://acme.pospay.test/restaurant/customer-display',
    )
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('rewrites RSC requests for tenant /c/acme/restaurant/customer-display internally', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest('https://acme.pospay.test/c/acme/restaurant/customer-display', {
        headers: { RSC: '1' },
      }),
    )

    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'https://acme.pospay.test/c/acme/restaurant/customer-display',
    )
    expect(response.headers.get('x-pathname')).toBe('/c/acme/restaurant/customer-display')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('redirects app-domain /c/acme/restaurant/customer-display to the tenant subdomain and drops unlisted query parameters', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('https://app.pospay.test/c/acme/restaurant/customer-display?branchId=b1&extra=1'),
    )

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://acme.pospay.test/restaurant/customer-display',
    )
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps app-domain /restaurant/customer-display redirecting to the landing domain', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('https://app.pospay.test/restaurant/customer-display'),
    )

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://www.pospay.test/restaurant/customer-display',
    )
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps local /c/acme/restaurant/customer-display on the dev /c handler without guest headers', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('http://localhost:3000/c/acme/restaurant/customer-display', {
        headers: {
          host: 'localhost:3000',
          [NO_ANALYTICS_REQUEST_HEADER]: '1',
        },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('x-pathname')).toBe('/c/acme/restaurant/customer-display')
    expect(response.headers.get('x-tenant-slug')).toBe('acme')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })
})

describe('unrelated and unknown host policy preservation', () => {
  it.each([
    ['https://evil.example.com/customer-display', 'https://www.pospay.test/'],
    ['https://app.pospay.systems/customer-display', 'https://www.pospay.test/'],
    ['https://pospay.test/customer-display', 'https://www.pospay.test/customer-display'],
    ['https://a--b.pospay.test/customer-display', 'https://app.pospay.test/error?code=invalid-subdomain'],
    ['https://app.pospay.test/unrelated-path', 'https://www.pospay.test/unrelated-path'],
  ])('redirects %s to %s without guest headers', async (url, expectedLocation) => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(new NextRequest(url))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(expectedLocation)
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps the landing domain /customer-display free of guest cache and no-analytics headers', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('https://www.pospay.test/customer-display', {
        headers: { [NO_ANALYTICS_REQUEST_HEADER]: '1' },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps unrelated tenant-subdomain /dashboard rewritten without guest headers', async () => {
    const { middleware, edgeDb } = await loadMiddleware()
    jest.mocked(edgeDb.getTenantBySlug).mockResolvedValueOnce({ id: 't1', slug: 'acme' })

    const response = await middleware(
      new NextRequest('https://acme.pospay.test/dashboard', {
        headers: { [NO_ANALYTICS_REQUEST_HEADER]: '1' },
      }),
    )

    expect(response.headers.get('x-middleware-rewrite')).toBe('https://acme.pospay.test/c/acme/dashboard')
    expect(response.headers.get('x-pathname')).toBe('/c/acme/dashboard')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })

  it('keeps existing app-domain /pay route without guest headers', async () => {
    const { middleware } = await loadMiddleware()
    const response = await middleware(
      new NextRequest('https://app.pospay.test/pay', {
        headers: { [NO_ANALYTICS_REQUEST_HEADER]: '1' },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('cache-control')).toBeNull()
    assertNoAnalyticsOmitted(response)
  })
})

describe('middleware matcher coverage', () => {
  it.each([
    ['/customer-display', true],
    ['/restaurant/customer-display', true],
    ['/c/acme/restaurant/customer-display', true],
    ['/api/customer-display/snapshot', false],
    ['/api/customer-display/activate', false],
    ['/sw.js', false],
  ])('matches %s === %s', async (pathname, expected) => {
    const { config } = await loadMiddleware()
    const matches = matcherRegex(config.matcher[0])
    expect(matches.test(pathname)).toBe(expected)
  })
})

describe('service worker bypass for guest display', () => {
  type FetchEventLike = {
    request: { method: string; mode: string; url: string; headers: Headers }
    respondWith: (response: Promise<Response>) => void
  }

  function loadServiceWorkerFetch(origin: string): (event: FetchEventLike) => void {
    const swPath = join(process.cwd(), 'public', 'sw.js')
    const swSource = readFileSync(swPath, 'utf8')
    const listeners = new Map<string, (event: FetchEventLike) => void>()

    const sandbox: Record<string, unknown> = {
      URL,
      Headers,
      Response,
      AbortController,
      setTimeout,
      clearTimeout,
      fetch: jest.fn(async () => new Response('ok')),
      caches: {
        open: jest.fn(async () => ({
          match: jest.fn(async () => new Response('shell', { status: 200 })),
        })),
      },
      importScripts: jest.fn(),
      location: { origin },
      POS_SHELL: {
        format: 1,
        version: 'test-v1',
        assets: [{ url: '/pos-register.html', type: 'text/html', digest: '0'.repeat(64) }],
      },
      addEventListener: jest.fn((type: string, listener: (event: FetchEventLike) => void) => {
        listeners.set(type, listener)
      }),
    }
    sandbox.self = sandbox

    runInNewContext(swSource, sandbox, { filename: swPath })

    const fetchListener = listeners.get('fetch')
    if (!fetchListener) {
      throw new Error('public/sw.js did not register a fetch listener')
    }
    return fetchListener
  }

  it.each([
    ['/customer-display', 'navigate'],
    ['/api/customer-display/snapshot', 'cors'],
    ['/api/customer-display/activate', 'cors'],
  ])('does not intercept %s (%s)', (pathname, mode) => {
    const origin = 'https://app.pospay.test'
    const onFetch = loadServiceWorkerFetch(origin)
    const intercepted: Promise<Response>[] = []

    onFetch({
      request: {
        method: 'GET',
        mode,
        url: `${origin}${pathname}`,
        headers: new Headers(),
      },
      respondWith: response => {
        intercepted.push(response)
      },
    })

    expect(intercepted).toHaveLength(0)
  })

  it('still intercepts /pos/register navigation as a non-vacuous check', async () => {
    const origin = 'https://app.pospay.test'
    const onFetch = loadServiceWorkerFetch(origin)
    const intercepted: Promise<Response>[] = []

    onFetch({
      request: {
        method: 'GET',
        mode: 'navigate',
        url: `${origin}/pos/register`,
        headers: new Headers(),
      },
      respondWith: response => {
        intercepted.push(response)
      },
    })

    expect(intercepted).toHaveLength(1)
    await expect(intercepted[0]).resolves.toBeInstanceOf(Response)
  })
})
