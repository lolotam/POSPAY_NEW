/** @jest-environment node */

import {
  signAdminDeviceCookie,
  verifyAdminDeviceCookie,
  isTrustedDeviceForEmail,
} from '../device-cookie'

const SECRET = 'test-only-device-cookie-secret'
const ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const EMAIL = 'root@platform.test'

/**
 * Signs a device cookie and fails loudly when the signing secret is missing, so every test
 * that treats the cookie as a plain string stays free of null checks.
 */
function signCookie(overrides: { expiresAt?: number } = {}): string {
  const value = signAdminDeviceCookie({ superAdminId: ADMIN_ID, email: EMAIL, ...overrides })
  if (value === null) {
    throw new Error('signAdminDeviceCookie returned null, expected a signed cookie')
  }
  return value
}

describe('admin device cookie (unit)', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = SECRET
  })

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
  })

  it('signs a value that verifies back to the same admin and email', () => {
    const value = signCookie()

    expect(value).toEqual(expect.any(String))
    const payload = verifyAdminDeviceCookie(value)
    expect(payload).not.toBeNull()
    expect(payload?.superAdminId).toBe(ADMIN_ID)
    expect(payload?.expiresAt).toBeGreaterThan(Date.now())
  })

  it('never puts the plain email in the cookie value', () => {
    const value = signCookie()

    expect(value).not.toContain(EMAIL)
    expect(value).not.toContain('platform.test')
  })

  it('trusts the cookie only for the email it was issued for', () => {
    const value = signCookie()

    expect(isTrustedDeviceForEmail(value, EMAIL)).toBe(true)
    expect(isTrustedDeviceForEmail(value, 'Root@Platform.test ')).toBe(true)
    expect(isTrustedDeviceForEmail(value, 'other@platform.test')).toBe(false)
  })

  it('rejects a tampered value', () => {
    const value = signCookie()
    const tampered = value.slice(0, -1) + (value.endsWith('a') ? 'b' : 'a')

    expect(verifyAdminDeviceCookie(tampered)).toBeNull()
  })

  it('rejects an expired value', () => {
    const value = signCookie({ expiresAt: Date.now() - 1000 })

    expect(verifyAdminDeviceCookie(value)).toBeNull()
    expect(isTrustedDeviceForEmail(value, EMAIL)).toBe(false)
  })

  it('rejects a value signed with another secret', () => {
    const value = signCookie()
    process.env.NEXTAUTH_SECRET = 'another-secret'

    expect(verifyAdminDeviceCookie(value)).toBeNull()
  })

  it('rejects garbage and missing values', () => {
    expect(verifyAdminDeviceCookie(undefined)).toBeNull()
    expect(verifyAdminDeviceCookie('')).toBeNull()
    expect(verifyAdminDeviceCookie('not-a-cookie')).toBeNull()
    expect(verifyAdminDeviceCookie('v1:a:b:c:d')).toBeNull()
  })

  it('does not sign or verify anything without NEXTAUTH_SECRET', () => {
    delete process.env.NEXTAUTH_SECRET

    expect(signAdminDeviceCookie({ superAdminId: ADMIN_ID, email: EMAIL })).toBeNull()
    expect(verifyAdminDeviceCookie('v1:x:y:1:z:abc')).toBeNull()
  })
})
