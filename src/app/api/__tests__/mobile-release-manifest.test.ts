/** @jest-environment node */

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/mobile/release-manifest/route'
import { allowMobileRequest } from '@/lib/mobile/ingress'

// 037-H T048 / FR-026: the first-party Android release manifest. The route
// answers only an approved, stable, exact manifest pinned to one
// version-specific release; everything else (absent, invalid, unrelated,
// prerelease, the "latest" shortcut) yields 204. It never consults the GitHub
// latest release, never reads a cookie or bearer as authority, and is served
// only on the configured mobile API host.

const MOBILE_HOST = 'api.pospay.test'
const WEB_HOST = 'alpha.pospay.test'
const PATH = '/api/mobile/release-manifest'
const VERSION = 'X-PosPay-Mobile-Version'
const ENV = 'POSPAY_ANDROID_RELEASE_MANIFEST'
const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const LATEST_APK = 'https://github.com/lolotam/POSPAY_NEW/releases/latest/download/PosPay.apk'

const originalHost = process.env.MOBILE_API_HOST
const originalManifest = process.env[ENV]

function approved(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    packageName: 'systems.pospay.mobile',
    versionCode: 2,
    versionName: '1.0.0',
    tag: 'android-v1.0.0',
    apkUrl: 'https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.0/PosPay.apk',
    sha256: SHA_A,
    signerSha256: SHA_B,
    ...overrides,
  }
}

function request(options: {
  host?: string | null
  version?: string | null
  headers?: Record<string, string>
  url?: string
} = {}): NextRequest {
  const headers = new Headers(options.headers)
  const host = options.host === undefined ? MOBILE_HOST : options.host
  if (host !== null) headers.set('Host', host)
  if (options.version !== null) headers.set(VERSION, options.version ?? '1')
  return new NextRequest(`https://${MOBILE_HOST}${options.url ?? PATH}`, { method: 'GET', headers })
}

function setManifest(value: unknown): void {
  if (value === undefined) delete process.env[ENV]
  else process.env[ENV] = typeof value === 'string' ? value : JSON.stringify(value)
}

function expectPrivate(response: Response): void {
  expect(response.headers.get('Cache-Control')).toMatch(/\bno-store\b/i)
  expect(response.headers.has('Set-Cookie')).toBe(false)
}

beforeEach(() => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  setManifest(approved())
})

afterAll(() => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
  if (originalManifest === undefined) delete process.env[ENV]
  else process.env[ENV] = originalManifest
})

describe('037-H release manifest ingress', () => {
  it('is admitted only on the configured mobile API host', () => {
    expect(allowMobileRequest(MOBILE_HOST, PATH)).toBe(true)
    expect(allowMobileRequest(MOBILE_HOST, `${PATH}?check=1`)).toBe(true)
    expect(allowMobileRequest(WEB_HOST, PATH)).toBe(false)
    expect(allowMobileRequest(MOBILE_HOST, `${PATH}/`)).toBe(false)
    expect(allowMobileRequest(MOBILE_HOST, `${PATH}/extra`)).toBe(false)
    expect(allowMobileRequest(MOBILE_HOST, PATH, true)).toBe(false)
  })

  it.each([WEB_HOST, null, 'api.pospay.test:443', 'api.pospay.test, alpha.pospay.test'])(
    'answers 404 for direct calls with host %s regardless of forwarding headers', async (host) => {
      const response = await GET(request({
        host,
        headers: { 'X-Forwarded-Host': MOBILE_HOST, Forwarded: `host=${MOBILE_HOST};proto=https` },
      }))
      expect(response.status).toBe(404)
      expectPrivate(response)
      expect(await response.json()).toEqual({ error: 'NOT_FOUND' })
    },
  )

  it('answers 404 when MOBILE_API_HOST is unset', async () => {
    delete process.env.MOBILE_API_HOST
    const response = await GET(request())
    expect(response.status).toBe(404)
    expectPrivate(response)
  })

  it.each([null, '2'])('rejects contract version %s before answering', async (version) => {
    const response = await GET(request({ version }))
    expect(response.status).toBe(400)
    expectPrivate(response)
    expect(await response.json()).toEqual({ error: 'MOBILE_VERSION_UNSUPPORTED' })
  })
})

describe('037-H approved release manifest', () => {
  it('returns the approved exact metadata directly with no authority from cookies', async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    expectPrivate(response)
    expect(response.headers.get('Content-Type')).toMatch(/application\/json/i)
    expect(await response.json()).toEqual(approved())

    const withCookie = await GET(request({
      headers: { Cookie: 'next-auth.session-token=forged; mobile=1', Authorization: 'Bearer forged' },
    }))
    expect(withCookie.status).toBe(200)
    expectPrivate(withCookie)
    expect(await withCookie.json()).toEqual(approved())
  })

  it('accepts a later approved stable release pinned to its own version-specific tag', async () => {
    const later = approved({
      versionCode: 3,
      versionName: '1.1.0',
      tag: 'android-v1.1.0',
      apkUrl: 'https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.1.0/PosPay.apk',
    })
    setManifest(later)
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(later)
  })

  it('never consults the latest release or the network', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('release manifest must not call the network')
    })
    try {
      const response = await GET(request())
      expect(response.status).toBe(200)
      expect(fetchSpy).not.toHaveBeenCalled()
      const body = await response.json()
      expect(body.apkUrl).toBe('https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.0/PosPay.apk')
      expect(body.apkUrl).not.toContain('/releases/latest')
      expect(JSON.stringify(body)).not.toContain('releases/latest')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it.each([undefined, '', '   '])('answers 204 without a body when the manifest is absent (%p)', async (value) => {
    setManifest(value)
    const response = await GET(request())
    expect(response.status).toBe(204)
    expectPrivate(response)
    expect(await response.text()).toBe('')
  })

  it.each([
    ['malformed JSON', '{'],
    ['JSON array', '[]'],
    ['JSON string', '"approved"'],
    ['JSON null', 'null'],
  ])('answers 204 for %s', async (_label, raw) => {
    setManifest(raw)
    const response = await GET(request())
    expect(response.status).toBe(204)
    expectPrivate(response)
    expect(await response.text()).toBe('')
  })

  const overlong = `${'1'.repeat(61)}.0.0`
  const invalid: Array<[string, Record<string, unknown>]> = [
    ['unsafe versionCode', approved({ versionCode: 1e21 })],
    ['65-character versionName', approved({
      versionName: overlong,
      tag: `android-v${overlong}`,
      apkUrl: `https://github.com/lolotam/POSPAY_NEW/releases/download/android-v${overlong}/PosPay.apk`,
    })],
    ['unrelated package', approved({ packageName: 'systems.pospay.other' })],
    ['zero versionCode', approved({ versionCode: 0 })],
    ['negative versionCode', approved({ versionCode: -1 })],
    ['fractional versionCode', approved({ versionCode: 1.5 })],
    ['string versionCode', approved({ versionCode: '2' })],
    ['missing versionCode', approved({ versionCode: undefined })],
    ['prerelease versionName', approved({ versionName: '1.0.0-beta.1' })],
    ['v-prefixed versionName', approved({ versionName: 'v1.0.0' })],
    ['two-part versionName', approved({ versionName: '1.0' })],
    ['missing versionName', approved({ versionName: undefined })],
    ['prerelease tag', approved({ tag: 'android-v1.0.0-beta.1' })],
    ['v-prefixed tag', approved({ tag: 'v1.0.0' })],
    ['tag not matching versionName', approved({ tag: 'android-v1.0.1' })],
    ['latest tag', approved({ tag: 'latest' })],
    ['missing tag', approved({ tag: undefined })],
    ['latest shortcut apkUrl', approved({ apkUrl: LATEST_APK })],
    ['other repository apkUrl', approved({
      apkUrl: 'https://github.com/attacker/POSPAY_NEW/releases/download/android-v1.0.0/PosPay.apk',
    })],
    ['cleartext apkUrl', approved({
      apkUrl: 'http://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.0/PosPay.apk',
    })],
    ['apkUrl tag mismatch', approved({
      apkUrl: 'https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.1/PosPay.apk',
    })],
    ['unrelated latest release asset', approved({
      apkUrl: 'https://github.com/lolotam/POSPAY_NEW/releases/download/v2.3.1/PosPay.apk',
    })],
    ['different asset name', approved({
      apkUrl: 'https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.0/Other.apk',
    })],
    ['apkUrl query string', approved({
      apkUrl: 'https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.0/PosPay.apk?download=1',
    })],
    ['missing apkUrl', approved({ apkUrl: undefined })],
    ['uppercase sha256', approved({ sha256: SHA_A.toUpperCase() })],
    ['short sha256', approved({ sha256: 'a'.repeat(63) })],
    ['long sha256', approved({ sha256: 'a'.repeat(65) })],
    ['non-hex sha256', approved({ sha256: 'g'.repeat(64) })],
    ['missing sha256', approved({ sha256: undefined })],
    ['uppercase signerSha256', approved({ signerSha256: SHA_B.toUpperCase() })],
    ['short signerSha256', approved({ signerSha256: 'b'.repeat(63) })],
    ['non-hex signerSha256', approved({ signerSha256: 'z'.repeat(64) })],
    ['missing signerSha256', approved({ signerSha256: undefined })],
    ['extra field', { ...approved(), latest: 'https://github.com/lolotam/POSPAY_NEW/releases/latest' }],
  ]

  it.each(invalid)('answers 204 for %s', async (_label, manifest) => {
    setManifest(manifest)
    const response = await GET(request())
    expect(response.status).toBe(204)
    expectPrivate(response)
    expect(await response.text()).toBe('')
  })
})
