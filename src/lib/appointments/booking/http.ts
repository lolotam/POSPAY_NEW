import { NextResponse } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { withTenant, tenants } from '@/lib/db'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { logActivityTx } from '@/lib/utils/activity-log'
import { AbortWrite, hashRequest, runIdempotentWrite, type IdempotentWriteOptions } from '@/lib/idempotency/server'
import type { z } from 'zod'
import { BOOKING_DATE_OUT_OF_RANGE, bookingIdempotencyKeySchema } from '@/lib/validation/schemas/service-appointments'
import type { Identity } from '@/lib/attendance/access'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { bookingWriteScopes } from './write-scopes'
import { bookingClosePolicy, type BookingClosePolicy } from './transaction'
import { bookingDateWindow } from './time'

export const BOOKING_LOCK_TIMEOUT_MS = 5000
export const BOOKING_STATEMENT_TIMEOUT_MS = 15000

export async function setBookingLockTimeout(tx: TenantDb) {
  await tx.execute(sql.raw(`SET LOCAL lock_timeout = '${BOOKING_LOCK_TIMEOUT_MS}ms'`))
}

export async function setBookingWriteTimeouts(tx: TenantDb, statementTimeoutMs: number = BOOKING_STATEMENT_TIMEOUT_MS) {
  if (!Number.isInteger(statementTimeoutMs) || statementTimeoutMs < 1 || statementTimeoutMs > BOOKING_STATEMENT_TIMEOUT_MS) {
    throw new RangeError('BOOKING_STATEMENT_TIMEOUT_INVALID')
  }
  await setBookingLockTimeout(tx)
  await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${statementTimeoutMs}ms'`))
}

export function bookingSuccess(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export function bookingFailure(code: string, status: number) {
  return NextResponse.json({ code }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function checkBookingDate(session: TenantSessionContext, date: string, agenda = false) {
  const now = new Date(Date.now())
  const year = now.getUTCFullYear()
  const requestedYear = Number(date.slice(0, 4))
  // A tenant's civil year can differ from UTC by at most one at New Year.
  if (requestedYear < year - 2 || requestedYear > year + 3) return bookingFailure(BOOKING_DATE_OUT_OF_RANGE, 422)

  const [tenant] = await withTenant(session, tx =>
    tx.select({ timezone: tenants.timezone }).from(tenants).where(eq(tenants.id, session.user.tenantId)))
  if (!tenant) return bookingFailure('NOT_FOUND', 404)
  const timeZone = tenant.timezone
  if (!timeZone || !isValidTimeZone(timeZone)) return bookingFailure('INVALID_TIME_ZONE', 400)
  const { first, last, overnightDay } = bookingDateWindow(now, timeZone)
  if (date < first || (date > last && !(agenda && date === overnightDay))) return bookingFailure(BOOKING_DATE_OUT_OF_RANGE, 422)
}

export function parseBookingQuery<T>(request: Request, schema: z.ZodType<T>) {
  const params = new URL(request.url).searchParams
  const entries = Array.from(params.entries())
  return schema.safeParse(new Set(params.keys()).size === entries.length ? Object.fromEntries(entries) : null)
}

export async function parseBookingWrite<T>(request: Request, schema: z.ZodType<T>) {
  const key = bookingIdempotencyKeySchema.safeParse(request.headers.get('Idempotency-Key'))
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!key.success) return bookingFailure('INVALID_INPUT', 400)
  if (!body.success) return bookingFailure('INVALID_INPUT', 400)
  return { key: key.data, input: body.data }
}

export function bookingRouteError(error: unknown) {
  if (error instanceof AbortWrite) return error.response
  return bookingConflict(error) ?? bookingFailure('BOOKING_DEPENDENCY_UNAVAILABLE', 503)
}

export function bookingWriteRouteError(error: unknown) {
  if (hasBookingConstraint(error, '57014') || hasBookingConstraint(error, '55P03')) {
    return bookingFailure('BOOKING_PAYROLL_CLOSING', 503)
  }
  return bookingRouteError(error)
}

// Call only after rollback. Unrelated integrity errors retain their own handling.
export function bookingConflict(error: unknown) {
  return hasBookingConstraint(error, '23P01', ['service_appointments_staff_excl'])
    ? bookingFailure('STAFF_UNAVAILABLE', 409) : null
}

export function hasBookingConstraint(error: unknown, code: string, constraints?: string[]) {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const pgError = error as { code?: string; constraint?: string; cause?: unknown }
    if (pgError.code === code && (!constraints || (pgError.constraint && constraints.includes(pgError.constraint)))) return true
    error = pgError.cause
  }
  return false
}

export type CloseEvidence = Omit<Parameters<BookingClosePolicy>[1], 'tenantId'>

type Intent =
  | { action: 'create'; intent: unknown; closeEvidence?: CloseEvidence }
  | { action: 'move' | 'status'; appointmentId: string; intent: unknown; closeEvidence?: CloseEvidence }
  | { action: 'buffer'; itemId: string; intent: unknown }

type BookingAudit = (entry: Omit<Parameters<typeof logActivityTx>[1], 'tenantId' | 'userId' | 'entityType'>) => Promise<void>

export function createBookingReceiptWriter(checkClose: BookingClosePolicy = bookingClosePolicy) {
  return async function writeBookingReceipt(tx: TenantDb, tenantId: string, actor: Identity, key: string, input: Intent,
    options: IdempotentWriteOptions & Required<Pick<IdempotentWriteOptions, 'authorizeReplay' | 'operationBranch'>>,
    write: (audit: BookingAudit, checkPolicy: (evidence: CloseEvidence) => Promise<boolean>) => Promise<NextResponse>,
  ) {
    if (input.action !== 'buffer') await setBookingWriteTimeouts(tx)
    const scope = bookingWriteScopes[input.action]
    const routeResources: Record<string, string> = 'appointmentId' in input ? { appointmentId: input.appointmentId }
      : 'itemId' in input ? { itemId: input.itemId } : {}
    const response = await runIdempotentWrite(tx, {
      tenantId, key, scope, userId: actor.id, membershipId: actor.membershipId, membershipActive: true,
      routeResources, requestHash: hashRequest(scope, routeResources, input.intent),
    }, async () => {
      let allowed = input.action === 'buffer'
      const checkPolicy = async (evidence: CloseEvidence) => {
        allowed = await checkClose(tx, { ...evidence, tenantId })
        return allowed
      }
      if ('closeEvidence' in input && input.closeEvidence && !await checkPolicy(input.closeEvidence)) {
        return bookingFailure('BOOKING_POLICY_UNAVAILABLE', 503)
      }
      const result = await write(async entry => {
        await logActivityTx(tx, {
          ...entry, tenantId, userId: actor.id, entityType: input.action === 'buffer' ? 'service-booking-buffer' : 'service-appointment',
        })
      }, checkPolicy)
      return result.ok && !allowed ? bookingFailure('BOOKING_POLICY_UNAVAILABLE', 503) : result
    }, options)
    const fallbackCode = ({ 403: 'REPLAY_FORBIDDEN', 422: 'IDEMPOTENCY_CONFLICT', 503: 'REQUEST_IN_PROGRESS' } as
      Partial<Record<number, string>>)[response.status]
    if (fallbackCode) {
      const body: unknown = await response.clone().json().catch(() => null)
      if (!body || typeof body !== 'object' || !('code' in body)) {
        return bookingFailure(fallbackCode, response.status)
      }
    }
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  }
}

export const writeBookingReceipt = createBookingReceiptWriter()
