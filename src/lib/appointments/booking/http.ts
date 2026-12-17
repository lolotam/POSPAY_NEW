import { NextResponse } from 'next/server'
import { logActivityTx } from '@/lib/utils/activity-log'
import { hashRequest, runIdempotentWrite, type IdempotentWriteOptions } from '@/lib/idempotency/server'
import type { Identity } from '@/lib/attendance/access'
import type { TenantDb } from '@/lib/db/tenant-context'
import { bookingWriteScopes } from './write-scopes'
import { bookingClosePolicy, type BookingClosePolicy } from './transaction'

export function bookingFailure(code: string, status: number) {
  return NextResponse.json({ code }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

// Call only after rollback. Unrelated integrity errors retain their own handling.
export function bookingConflict(error: unknown) {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const pgError = error as { code?: string; constraint?: string; cause?: unknown }
    if (pgError.code === '23P01' && pgError.constraint === 'service_appointments_staff_excl') {
      return bookingFailure('STAFF_UNAVAILABLE', 409)
    }
    error = pgError.cause
  }
  return null
}

type CloseEvidence = Omit<Parameters<BookingClosePolicy>[1], 'tenantId'>

type Intent =
  | { action: 'create'; intent: unknown; closeEvidence: CloseEvidence }
  | { action: 'move' | 'status'; appointmentId: string; intent: unknown; closeEvidence: CloseEvidence }
  | { action: 'buffer'; itemId: string; intent: unknown }

type BookingAudit = (entry: Omit<Parameters<typeof logActivityTx>[1], 'tenantId' | 'userId' | 'entityType'>) => Promise<void>

export function createBookingReceiptWriter(checkClose: BookingClosePolicy = bookingClosePolicy) {
  return async function writeBookingReceipt(tx: TenantDb, tenantId: string, actor: Identity, key: string, input: Intent,
    options: IdempotentWriteOptions & Required<Pick<IdempotentWriteOptions, 'authorizeReplay' | 'operationBranch'>>,
    write: (audit: BookingAudit) => Promise<NextResponse>,
  ) {
    const scope = bookingWriteScopes[input.action]
    const routeResources: Record<string, string> = 'appointmentId' in input ? { appointmentId: input.appointmentId }
      : 'itemId' in input ? { itemId: input.itemId } : {}
    const response = await runIdempotentWrite(tx, {
      tenantId, key, scope, userId: actor.id, membershipId: actor.membershipId, membershipActive: true,
      routeResources, requestHash: hashRequest(scope, routeResources, input.intent),
    }, async () => {
      if ('closeEvidence' in input && !await checkClose(tx, { ...input.closeEvidence, tenantId })) {
        return bookingFailure('BOOKING_POLICY_UNAVAILABLE', 503)
      }
      return write(async entry => {
        await logActivityTx(tx, {
          ...entry, tenantId, userId: actor.id, entityType: input.action === 'buffer' ? 'service-booking-buffer' : 'service-appointment',
        })
      })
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
