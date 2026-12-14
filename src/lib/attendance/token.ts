import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { AttendanceWindow } from './windows'

type Scope = { tenantId: string; branchId: string }
type Challenge = Scope & AttendanceWindow
type Claims = Challenge & { v: 1; purpose: 'salon-attendance'; kid: string }
type Configuration = {
  [name: string]: string | undefined
  ATTENDANCE_QR_HMAC_KEYS?: string
  ATTENDANCE_QR_ACTIVE_KID?: string
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const validKid = (kid: unknown): kid is string =>
  typeof kid === 'string' && kid.trim().length > 0 && kid.length <= 64 && !kid.includes('\0')

function keys(env: Configuration) {
  try {
    const active = env.ATTENDANCE_QR_ACTIVE_KID
    const values: unknown = JSON.parse(env.ATTENDANCE_QR_HMAC_KEYS ?? '')
    if (!validKid(active) || !values || typeof values !== 'object' || Array.isArray(values)) throw new Error()
    const ring = new Map<string, Buffer>()
    for (const [kid, value] of Object.entries(values)) {
      if (!validKid(kid) || typeof value !== 'string') throw new Error()
      const bytes = Buffer.from(value, 'base64')
      if (bytes.length < 32 || bytes.toString('base64') !== value) throw new Error()
      ring.set(kid, bytes)
    }
    const signingKey = ring.get(active)
    if (!signingKey) throw new Error()
    return { active, signingKey, ring }
  } catch {
    throw new Error('SIGNING_UNAVAILABLE')
  }
}

function canonical(input: Challenge, kid: string): Claims {
  const { tenantId, branchId, windowStart, windowEnd, windowSeconds } = input
  if (typeof tenantId !== 'string' || !uuid.test(tenantId) || typeof branchId !== 'string' || !uuid.test(branchId)
    || !Number.isSafeInteger(windowStart) || !Number.isSafeInteger(windowEnd)
    || ![30,45,60].includes(windowSeconds) || windowEnd - windowStart !== windowSeconds) {
    throw new Error('INVALID_QR')
  }
  return { v: 1, purpose: 'salon-attendance', kid, tenantId, branchId, windowStart, windowEnd, windowSeconds }
}

function mac(prefix: string, key: Buffer) {
  return createHmac('sha256', key).update(prefix).digest()
}

export function signToken(input: Challenge, env: Configuration = process.env) {
  const { active, signingKey } = keys(env)
  const prefix = 'AQ1.' + Buffer.from(JSON.stringify(canonical(input, active))).toString('base64url')
  return prefix + '.' + mac(prefix, signingKey).toString('base64url')
}

// Authenticate before taking the branch lock. For a new punch validateWindow
// checks time again after all blocking locks. Replays never decode a challenge.
export function verifyToken(token: string, scope: Scope, now?: Date, env: Configuration = process.env): Claims {
  const { ring } = keys(env)
  const match = token.length <= 2048 && /^AQ1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!match) throw new Error('INVALID_QR')
  const [, body, signature] = match
  let claims: Claims
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (!validKid(parsed.kid)) throw new Error()
    claims = canonical(parsed, parsed.kid)
    if (Buffer.from(JSON.stringify(claims)).toString('base64url') !== body) throw new Error()
  } catch {
    throw new Error('INVALID_QR')
  }
  const key = ring.get(claims.kid)
  const supplied = Buffer.from(signature, 'base64url')
  if (!key || supplied.length !== 32 || supplied.toString('base64url') !== signature
    || !timingSafeEqual(supplied, mac('AQ1.' + body, key))
    || claims.tenantId !== scope.tenantId || claims.branchId !== scope.branchId) throw new Error('INVALID_QR')
  if (now) {
    if (!Number.isFinite(now.getTime())) throw new Error('CLOCK_UNAVAILABLE')
    if (now.getTime() < claims.windowStart * 1000) throw new Error('QR_NOT_CURRENT')
    if (now.getTime() >= claims.windowEnd * 1000) throw new Error('QR_EXPIRED')
  }
  return claims
}
