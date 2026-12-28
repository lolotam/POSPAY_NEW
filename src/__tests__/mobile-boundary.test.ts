/** @jest-environment node */

const MOBILE_HOST = 'api.pospay.test'
const WEB_HOST = 'alpha.pospay.test'
const SESSION = '/api/mobile/session'
const BRANCH = '/api/mobile/branch'

let allowMobileRequest: (host: string | undefined, url: string, upgrade?: boolean) => boolean
const originalHost = process.env.MOBILE_API_HOST

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  // The independent red suite is executable before the ingress module exists.
  const ingressModule = '@/lib/mobile/ingress'
  const ingress = await import(ingressModule)
  allowMobileRequest = ingress.allowMobileRequest
})

beforeEach(() => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
})

afterAll(() => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
})

describe('037-A1 mobile ingress policy', () => {
  it.each([SESSION, BRANCH, `${BRANCH}?tenantId=fixture&branchId=fixture`])(
    'admits the Foundation endpoint %s on the mobile host', (url) => {
      expect(allowMobileRequest(MOBILE_HOST, url)).toBe(true)
    },
  )

  it.each([
    '/', '/dashboard', '/api/account-auth/validate', '/api/auth/signin/google',
    '/api/auth/callback/google', '/api/account-auth/callback/google',
    '/pos/register', '/pos-register.html', '/pos-shell.css', '/pos-shell.js',
    '/sw.js', '/manifest.webmanifest', '/_next/static/chunks/fixture.js',
    '/api/pos/offline/settings', '/api/pos/offline/devices', '/api/pos/offline/grants',
    '/api/pos/offline/snapshot', '/api/pos/offline/sync', '/api/sales',
    '/_events', '/_internal/broadcast', `${SESSION}/`, `${BRANCH}/extra`,
    '/api/mobile/account', '/api/mobile/account/', '/api/mobile/account/unknown-action',
    '/api/mobile/account/register/extra', '/api/mobile/account/register/',
    '/api/mobile/context/extra', '/api/mobile/context/',
    '/api/mobile/pos/', '/api/mobile/pos/open/extra', '/api/mobile/pos/unknown',
    '/api/mobile/pos/sale/extra',
  ])('denies %s on the mobile host', (url) => {
    expect(allowMobileRequest(MOBILE_HOST, url)).toBe(false)
  })

  it.each([
    '/api/mobile/context', '/api/mobile/context?tenantId=fixture',
    '/api/mobile/account/register', '/api/mobile/account/forgot-password',
    '/api/mobile/account/reset-password', '/api/mobile/account/accept-invite',
    '/api/mobile/account/eligibility', '/api/mobile/account/create-company',
    '/api/mobile/account/preferences', '/api/mobile/account/roles', '/api/mobile/account/invite',
    '/api/mobile/pos', '/api/mobile/pos/open', '/api/mobile/pos/sale', '/api/mobile/pos/close',
  ])('admits the Phase B endpoint %s on the mobile host only', (url) => {
    expect(allowMobileRequest(MOBILE_HOST, url)).toBe(true)
    for (const host of [WEB_HOST, undefined, 'api.pospay.test:443', 'api.pospay.test.', 'api.pospay.test, alpha.pospay.test']) {
      expect(allowMobileRequest(host, url)).toBe(false)
    }
    expect(allowMobileRequest(MOBILE_HOST, url, true)).toBe(false)
  })

  it.each([WEB_HOST, undefined, 'api.pospay.test:443', 'api.pospay.test.', 'api.pospay.test, alpha.pospay.test'])(
    'denies both Foundation endpoints for host %s', (host) => {
      expect(allowMobileRequest(host, SESSION)).toBe(false)
      expect(allowMobileRequest(host, BRANCH)).toBe(false)
    },
  )

  it.each([SESSION, BRANCH, '/ws', '/_next/webpack-hmr'])(
    'denies an upgrade for %s on the mobile host', (url) => {
      expect(allowMobileRequest(MOBILE_HOST, url, true)).toBe(false)
    },
  )

  it.each([
    '/', '/dashboard', '/api/auth/callback/google', '/pos/register', '/pos-register.html',
    '/pos-shell.js', '/sw.js', '/manifest.webmanifest', '/api/pos/offline/settings',
    '/api/pos/offline/devices', '/api/pos/offline/grants', '/api/pos/offline/sync', '/_events',
  ])('preserves web ingress for %s', (url) => {
    expect(allowMobileRequest(WEB_HOST, url)).toBe(true)
  })

  it('preserves web upgrades and denies mobile API upgrades on the web host', () => {
    expect(allowMobileRequest(WEB_HOST, '/ws', true)).toBe(true)
    expect(allowMobileRequest(WEB_HOST, SESSION, true)).toBe(false)
  })

  it('disables Foundation endpoints when the host is unset', () => {
    delete process.env.MOBILE_API_HOST

    expect(allowMobileRequest(MOBILE_HOST, SESSION)).toBe(false)
    expect(allowMobileRequest(MOBILE_HOST, BRANCH)).toBe(false)
    expect(allowMobileRequest(WEB_HOST, '/sw.js')).toBe(true)
  })
})
