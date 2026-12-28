import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { and, eq, gt } from 'drizzle-orm'
import { z } from 'zod'
import { db, withoutTenant } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { accountSessions, accounts } from '@/lib/db/schema'
import {
  checkRateLimit,
  clearRateLimit,
  consumeRateLimitAttempt,
  LOGIN_RATE_LIMIT,
} from '@/lib/auth/rate-limit'
import { readAccountSessionState, type AccountSessionState } from '@/lib/auth/account-session-version'
import { emailSchema } from '@/lib/validation/schemas/common'
import { mobileValidationUnavailable, type MobileErrorCode } from './contract'

export const MOBILE_SESSION_SCOPE = 'mobile'
export const MOBILE_SESSION_LIFETIME_MS = 15 * 60 * 1000

const MOBILE_DEVICE_NAME = 'PosPay Mobile'

export const mobileLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
}).strict()

export type MobileLoginResult =
  | { ok: true; token: string; expiresAt: Date }
  | { ok: false; status: 401 | 403 | 429 | 503; code: MobileErrorCode; retryAfterSeconds?: number }

export interface MobileContextBinding {
  tenantId: string
  userId: string
  branchId: string | null
}

export interface MobileSession {
  ok: true
  accountId: string
  sessionId: string
  verifier: string
  binding: MobileContextBinding | null
}

export type MobileSessionResult =
  | MobileSession
  | { ok: false; status: 401 | 503; code: MobileErrorCode }

const CREDENTIAL_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9_-]{43}$/
const VERIFIER_PATTERN = /^mob:(v[123]):([0-9a-f]{64}):sv=(0|[1-9][0-9]{0,14}):pw=(none|-?[0-9]{1,16})(?::gen=([0-9a-f]{24}))?(?::ctx=(.+))?$/
const BINDING_SCHEMA = z.tuple([z.uuid(), z.uuid(), z.union([z.uuid(), z.literal('-')])])

interface SessionBaseline {
  sessionVersion: number
  passwordChangedAt: number | null
}

interface SignInSnapshot {
  id: string
  passwordHash: string
  isActive: boolean
  isSuperAdmin: boolean
  passwordChangedAt: Date | null
}

interface IssuedSession {
  token: string
  expiresAt: Date
}

// Keep a bcrypt comparison at normal cost even when no password hash exists.
const UNSET_PASSWORD_HASH = '$2b$12$WeM.CjRNhH2WgwoP6pz9HehrA7gNnSCf.s9IOvmg1xMPlFtlHxV56'

function newCredential(): { selector: string; token: string } {
  const selector = crypto.randomUUID()
  return { selector, token: `${selector}.${crypto.randomBytes(32).toString('base64url')}` }
}

function digestOf(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

function selectorOf(token: string): string | null {
  return CREDENTIAL_PATTERN.exec(token)?.[1] ?? null
}

function encodeVerifier(token: string, state: AccountSessionState): string {
  const changedAt = state.passwordChangedAt
  const changedMilliseconds = changedAt ? changedAt.getTime() : null
  if (!Number.isSafeInteger(state.sessionVersion) || state.sessionVersion < 0) {
    throw new Error('MOBILE_BASELINE_UNREADABLE')
  }
  if (changedMilliseconds !== null && !Number.isFinite(changedMilliseconds)) {
    throw new Error('MOBILE_BASELINE_UNREADABLE')
  }
  return `mob:v1:${digestOf(token)}:sv=${state.sessionVersion}:pw=${changedMilliseconds ?? 'none'}`
}

function readVerifier(verifier: string): (SessionBaseline & { digest: string; binding: MobileContextBinding | null }) | null {
  const [, version, digest, sessionVersion, passwordChangedAt, generation, context] = VERIFIER_PATTERN.exec(verifier) ?? []
  if (!digest || !sessionVersion || !passwordChangedAt) return null
  if ((version !== 'v1') !== Boolean(context) || (version === 'v3') !== Boolean(generation)) return null

  let binding: MobileContextBinding | null = null
  if (context && context !== '-') {
    const parsed = BINDING_SCHEMA.safeParse(context.split(','))
    if (!parsed.success) return null
    const [tenantId, userId, branchId] = parsed.data
    binding = { tenantId, userId, branchId: branchId === '-' ? null : branchId }
  }
  return {
    digest,
    sessionVersion: Number(sessionVersion),
    passwordChangedAt: passwordChangedAt === 'none' ? null : Number(passwordChangedAt),
    binding,
  }
}

function credentialMatches(token: string, digest: string): boolean {
  return crypto.timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(digestOf(token), 'hex'))
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  if (left === null || right === null) return left === right
  return left.getTime() === right.getTime()
}

function baselineUnchanged(baseline: SessionBaseline, state: AccountSessionState): boolean {
  if (!state.active || state.sessionVersion !== baseline.sessionVersion) return false
  const changedAt = state.passwordChangedAt
  if (changedAt === null) return baseline.passwordChangedAt === null
  const changedMilliseconds = changedAt.getTime()
  return Number.isFinite(changedMilliseconds) && baseline.passwordChangedAt === changedMilliseconds
}

function unauthenticated(): { ok: false; status: 401; code: MobileErrorCode } {
  return { ok: false, status: 401, code: 'UNAUTHENTICATED' }
}

function throttled(retryAfterMs: number | undefined): MobileLoginResult {
  const retryAfterSeconds = retryAfterMs === undefined ? undefined : Math.max(1, Math.ceil(retryAfterMs / 1000))
  return { ok: false, status: 429, code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds }
}

async function issueSession(verified: SignInSnapshot): Promise<IssuedSession | null> {
  return withoutTenant(async (tx) => {
    // Serialize the credential snapshot and session insert with account password changes.
    const [current] = await tx
      .select({
        id: accounts.id,
        passwordHash: accounts.passwordHash,
        isActive: accounts.isActive,
        isSuperAdmin: accounts.isSuperAdmin,
        passwordChangedAt: accounts.passwordChangedAt,
      })
      .from(accounts)
      .where(eq(accounts.id, verified.id))
      .for('no key update')

    if (!current || !current.isActive || current.isSuperAdmin) return null
    if (current.passwordHash !== verified.passwordHash) return null
    if (!sameInstant(current.passwordChangedAt, verified.passwordChangedAt)) return null

    const state = await readAccountSessionState(tx, current.id)
    if (!state.active) return null

    const { selector, token } = newCredential()
    // The legacy timestamp column stores UTC wall time; keep Drizzle's Date mapping on both paths.
    const expiresAt = new Date(Date.now() + MOBILE_SESSION_LIFETIME_MS)
    await tx.insert(accountSessions).values({
      id: selector,
      accountId: current.id,
      sessionToken: encodeVerifier(token, state),
      scope: MOBILE_SESSION_SCOPE,
      tenantId: null,
      tenantSlug: null,
      ipAddress: null,
      userAgent: null,
      deviceName: MOBILE_DEVICE_NAME,
      expiresAt,
    })
    // lastActiveAt measures web inactivity, not mobile sign-in.
    await tx.update(accounts).set({ lastLoginAt: new Date() }).where(eq(accounts.id, current.id))

    return { token, expiresAt }
  })
}

export async function loginMobileAccount(input: { email: string; password: string }): Promise<MobileLoginResult> {
  const { email, password } = input

  try {
    const bucket = await checkRateLimit(email, LOGIN_RATE_LIMIT)
    if (bucket.limited) return throttled(bucket.retryAfterMs)

    // Reserve capacity in the shared web login bucket before checking a password.
    const attempt = await consumeRateLimitAttempt(email, LOGIN_RATE_LIMIT)
    if (attempt.attempts === 0) return mobileValidationUnavailable('sign-in')
    if (attempt.limited) return throttled(attempt.retryAfterMs)

    const account = await db.query.accounts.findFirst({
      where: eq(accounts.email, email),
      columns: {
        id: true,
        passwordHash: true,
        isActive: true,
        isSuperAdmin: true,
        passwordChangedAt: true,
      },
    })
    const passwordMatches = await bcrypt.compare(password, account?.passwordHash || UNSET_PASSWORD_HASH)
    if (!account || !passwordMatches || !account.isActive) {
      return { ok: false, status: 401, code: 'INVALID_CREDENTIALS' }
    }
    if (account.isSuperAdmin) return { ok: false, status: 403, code: 'MOBILE_NOT_ALLOWED' }

    const session = await issueSession(account)
    if (!session) return { ok: false, status: 401, code: 'INVALID_CREDENTIALS' }

    await clearRateLimit(email, LOGIN_RATE_LIMIT.category)
    return { ok: true, token: session.token, expiresAt: session.expiresAt }
  } catch {
    return mobileValidationUnavailable('sign-in')
  }
}

export async function authenticateMobileCredential(token: string | null): Promise<MobileSessionResult> {
  const selector = token === null ? null : selectorOf(token)
  if (!token || !selector) return unauthenticated()

  try {
    const [row] = await db
      .select({
        id: accountSessions.id,
        accountId: accountSessions.accountId,
        verifier: accountSessions.sessionToken,
        isRevoked: accountSessions.isRevoked,
        expiresAt: accountSessions.expiresAt,
        accountActive: accounts.isActive,
        accountIsSuperAdmin: accounts.isSuperAdmin,
      })
      .from(accountSessions)
      .innerJoin(accounts, eq(accounts.id, accountSessions.accountId))
      .where(and(
        eq(accountSessions.id, selector),
        eq(accountSessions.scope, MOBILE_SESSION_SCOPE),
      ))
      .limit(1)

    const baseline = row ? readVerifier(row.verifier) : null
    if (!row || row.isRevoked || !baseline || !credentialMatches(token, baseline.digest)) {
      return unauthenticated()
    }
    const expiresAt = row.expiresAt.getTime()
    if (!(expiresAt > Date.now()) || !row.accountActive || row.accountIsSuperAdmin) return unauthenticated()

    const state = await readAccountSessionState(db, row.accountId)
    if (!baselineUnchanged(baseline, state) || !(expiresAt > Date.now())) {
      return unauthenticated()
    }
    return { ok: true, accountId: row.accountId, sessionId: row.id, verifier: row.verifier, binding: baseline.binding }
  } catch {
    return mobileValidationUnavailable('session validation')
  }
}

function currentSessionWhere(session: MobileSession) {
  return and(
    eq(accountSessions.id, session.sessionId),
    eq(accountSessions.accountId, session.accountId),
    eq(accountSessions.scope, MOBILE_SESSION_SCOPE),
    eq(accountSessions.isRevoked, false),
    eq(accountSessions.sessionToken, session.verifier),
    gt(accountSessions.expiresAt, new Date()),
  )
}

export async function lockCurrentMobileSession(tx: TenantDb, session: MobileSession): Promise<boolean> {
  // Password changes lock the account before revoking its sessions.
  const [account] = await tx.select({ platform: accounts.isSuperAdmin }).from(accounts)
    .where(eq(accounts.id, session.accountId)).for('no key update')
  if (account?.platform !== false) return false
  const [locked] = await tx.select({ expiresAt: accountSessions.expiresAt })
    .from(accountSessions).where(currentSessionWhere(session)).for('update')
  const baseline = readVerifier(session.verifier)
  if (!locked || !baseline) return false
  const state = await readAccountSessionState(tx, session.accountId)
  return baselineUnchanged(baseline, state) && locked.expiresAt.getTime() > Date.now()
}

export function withCurrentMobileSession<T>(session: MobileSession, run: (tx: TenantDb) => Promise<T>) {
  return withoutTenant(async (tx) => {
    if (!(await lockCurrentMobileSession(tx, session))) return { kind: 'session' } as const
    return { kind: 'ok', value: await run(tx) } as const
  })
}

export function bindMobileContext(session: MobileSession, selected: MobileContextBinding | null): Promise<boolean> {
  return withoutTenant(async (tx) => {
    if (!(await lockCurrentMobileSession(tx, session))) return false
    const baseline = readVerifier(session.verifier)!
    const binding = selected ? `${selected.tenantId},${selected.userId},${selected.branchId ?? '-'}` : '-'
    const generation = crypto.randomBytes(12).toString('hex')
    // Rotate the binding even on a return to the same branch so older requests cannot reuse it.
    const verifier = `mob:v3:${baseline.digest}:sv=${baseline.sessionVersion}:pw=${baseline.passwordChangedAt ?? 'none'}:gen=${generation}:ctx=${binding}`
    const rows = await tx.update(accountSessions).set({ sessionToken: verifier })
      .where(currentSessionWhere(session)).returning({ id: accountSessions.id })
    return rows.length === 1
  })
}

export async function revokeMobileSession(sessionId: string): Promise<void> {
  await db.update(accountSessions)
    .set({ isRevoked: true, revokedAt: new Date(), revokedReason: 'mobile_logout' })
    .where(and(
      eq(accountSessions.id, sessionId),
      eq(accountSessions.scope, MOBILE_SESSION_SCOPE),
      eq(accountSessions.isRevoked, false),
    ))
}
