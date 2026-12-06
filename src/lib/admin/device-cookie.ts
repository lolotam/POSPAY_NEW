import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { hashEmail } from './email-hash'

// Trusted device cookie for the super-admin login.
//
// The per-email login limit (20 attempts per hour per email) is counted from every IP, so
// anybody who knows an admin's email could use it up and lock that admin out for an hour.
// A device that already logged in successfully gets a cookie that proves it, so the
// per-email limit is skipped for it. The cookie is signed with a key derived from
// NEXTAUTH_SECRET, so it cannot be forged or reused for another email.

export const ADMIN_DEVICE_COOKIE_NAME = 'pospay_admin_device'
export const ADMIN_DEVICE_COOKIE_PATH = '/api/sys-control/auth'
export const ADMIN_DEVICE_COOKIE_TTL_MS = 30 * 24 * 60 * 60 * 1000

const DEVICE_COOKIE_VERSION = 'v1'
const DEVICE_COOKIE_KEY_CONTEXT = 'admin-device-cookie-v1'

export interface AdminDeviceCookiePayload {
  superAdminId: string
  emailHash: string
  expiresAt: number
  nonce: string
}

/**
 * The signing key: NEXTAUTH_SECRET under a fixed context label, so this cookie can never be
 * confused with another HMAC that uses the same secret. Null when no secret is configured,
 * which disables the cookie entirely (no cookie is issued and no cookie is trusted).
 */
function deviceCookieKey(): Buffer | null {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) return null
  return createHmac('sha256', secret).update(DEVICE_COOKIE_KEY_CONTEXT).digest()
}

function signature(key: Buffer, unsigned: string): string {
  return createHmac('sha256', key).update(unsigned).digest('hex')
}

/** Constant-time comparison of two hex signatures. */
function signaturesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  if (left.length !== right.length || left.length === 0) return false
  return timingSafeEqual(left, right)
}

/**
 * Build the signed cookie value for a super admin. Returns null when no secret is configured.
 * The email is stored as a hash, so the cookie never carries the address in the clear.
 */
export function signAdminDeviceCookie(input: {
  superAdminId: string
  email: string
  expiresAt?: number
}): string | null {
  const key = deviceCookieKey()
  if (!key) return null

  const expiresAt = input.expiresAt ?? Date.now() + ADMIN_DEVICE_COOKIE_TTL_MS
  const nonce = randomBytes(16).toString('hex')
  const unsigned = [
    DEVICE_COOKIE_VERSION,
    input.superAdminId,
    hashEmail(input.email),
    String(expiresAt),
    nonce,
  ].join('.')
  return `${unsigned}.${signature(key, unsigned)}`
}

/**
 * Check a cookie value. Returns the payload when the signature is valid and the cookie has not
 * expired, and null for anything else (a tampered, foreign or expired cookie is simply absent).
 */
export function verifyAdminDeviceCookie(value: string | undefined | null): AdminDeviceCookiePayload | null {
  const key = deviceCookieKey()
  if (!key || !value) return null

  const parts = value.split('.')
  if (parts.length !== 6) return null

  const [version, superAdminId, emailHash, expiresAtRaw, nonce, providedSignature] = parts
  if (version !== DEVICE_COOKIE_VERSION) return null
  if (!/^[0-9a-f]{64}$/.test(emailHash)) return null
  if (!/^[0-9a-f]{32}$/.test(nonce)) return null

  const unsigned = [version, superAdminId, emailHash, expiresAtRaw, nonce].join('.')
  if (!signaturesMatch(providedSignature, signature(key, unsigned))) return null

  const expiresAt = Number(expiresAtRaw)
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null

  return { superAdminId, emailHash, expiresAt, nonce }
}

/**
 * Whether the cookie was issued for this email (and is still valid). The email is compared
 * through its hash, so the comparison is not case or whitespace sensitive.
 */
export function isTrustedDeviceForEmail(value: string | undefined | null, email: string): boolean {
  const payload = verifyAdminDeviceCookie(value)
  if (!payload) return false
  return payload.emailHash === hashEmail(email)
}
