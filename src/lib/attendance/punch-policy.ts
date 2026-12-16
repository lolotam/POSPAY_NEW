import type { TenantDb } from '@/lib/db/tenant-context'
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'
import { authorizeAttendance, hasRecordedEndpoint, refuse, type AttendanceAccess, type Refusal } from './access'
import { admitAttendance } from './rate-limit'
import { checkLocation, loadArea } from './location'
import type { Reading } from '@/lib/validation/schemas/attendance'
import { verifyToken } from './token'
import { coordinateWindow, validateWindow, type AttendanceWindow } from './windows'

type Intent = AttendanceAccess & { action: 'clock_in' | 'clock_out' } & (
  | { source: 'qr'; token: string }
  | { source: 'manual'; occurredAt?: Date; lookbackDays?: number }
)

type Stored = Pick<Intent, 'actorId' | 'subjectId' | 'branchId' | 'action'> & {
  tenantId: string
  attendanceId: string
}

export type Evidence = AttendanceWindow & {
  timeZone: string
  occurredAt: Date
  recordedAt: Date
  signingKeyId: string | null
  tokenVersion: 1 | null
  areaVersion: number | null
}

export type PunchContext = Intent & (
  | { stage: 'admit' }
  | { stage: 'authorize'; tx: TenantDb }
  | { stage: 'replay'; tx: TenantDb; stored: Stored }
  | ({ stage: 'write'; tx: TenantDb; onVerified: (evidence: Evidence) => void } &
    ({ source: 'qr'; reading?: Reading } | { source: 'manual' }))
)

const success = { ok: true } as const

export function pastBounds(now: Date, timeZone: string, days?: number | null) {
  const businessDate = new Intl.DateTimeFormat('sv-SE', { timeZone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const earliestDate = days && days > 0
    ? new Date(Math.max(Date.parse('0001-01-01'), Date.parse(businessDate) - days * 86400000)).toISOString().slice(0, 10)
    : null
  return { businessDate, earliestDate }
}

function failure(error: unknown): Refusal {
  switch (error instanceof Error ? error.message : '') {
    case 'INVALID_QR': return refuse('INVALID_QR', 400)
    case 'QR_NOT_CURRENT': return refuse('QR_NOT_CURRENT', 409)
    case 'QR_EXPIRED': return refuse('QR_EXPIRED', 409)
    case 'BRANCH_UNAVAILABLE': return refuse('BRANCH_UNAVAILABLE', 404)
    case 'CLOCK_UNAVAILABLE': return refuse('CLOCK_UNAVAILABLE', 503)
    case 'SIGNING_UNAVAILABLE': return refuse('SIGNING_UNAVAILABLE', 503)
    default: return refuse('SERVICE_UNAVAILABLE', 503)
  }
}

// Admit independently, then authorize before reservation. Only the reservation's
// new-write branch may establish a window. The replay branch rechecks the original
// endpoint without requiring a still-valid token or the original business day.
export async function validatePunch(ctx: PunchContext): Promise<typeof success | Refusal> {
  const { session, actorId, subjectId, branchId, source, action } = ctx
  const { tenantId } = session.user
  if (ctx.stage === 'admit') {
    const admission = await admitAttendance(session, source === 'qr' ? 'attendance-scan' : 'attendance-correction')
    if (!admission.ok) return admission
    if (admission.actorId !== actorId) {
      return refuse(source === 'qr' ? 'ATTENDANCE_INELIGIBLE' : 'CORRECTION_FORBIDDEN', 403)
    }
    return success
  }

  const { tx } = ctx
  const access = await authorizeAttendance(tx, ctx)
  if (ctx.stage === 'replay') {
    const { stored } = ctx
    if (!access.ok || stored.tenantId !== tenantId || stored.actorId !== actorId || stored.subjectId !== subjectId ||
      stored.action !== action || stored.branchId !== branchId || !await hasRecordedEndpoint(tx, ctx, stored.attendanceId)) {
      return refuse('REPLAY_FORBIDDEN', 403)
    }
    return success
  }
  if (!access.ok) return access
  if (ctx.stage === 'authorize') return success

  let evidence: Evidence
  try {
    const claims = ctx.source === 'qr' ? verifyToken(ctx.token, { tenantId, branchId }) : null
    const window = claims
      ? await validateWindow(tx, tenantId, branchId, claims, subjectId)
      : await coordinateWindow(tx, tenantId, branchId, 'manual', subjectId)
    const { recordedAt, windowStart, windowEnd, windowSeconds } = window
    const timeZone = resolveEffectiveTimeZone(window.zones)
    const occurredAt = ctx.source === 'manual' && ctx.occurredAt ? ctx.occurredAt : recordedAt
    let areaVersion: number | null = null
    if (ctx.source === 'qr') {
      const area = await loadArea(tx, tenantId, branchId)
      const code = checkLocation(area, ctx.reading, recordedAt)
      if (code) return refuse(code, code === 'OUTSIDE_AREA' ? 403
        : code === 'LOCATION_REQUIRED' || code === 'LOCATION_INVALID' ? 400 : 409)
      if (!area) return refuse('AREA_UNSET', 409)
      areaVersion = area.version
    } else {
      if (!Number.isFinite(occurredAt.getTime())) return refuse('INVALID_OCCURRED_AT', 400)
      if (occurredAt > recordedAt) return refuse('CORRECTION_IN_FUTURE', 422)
      if (ctx.correctionMode === 'past') {
        const { businessDate, earliestDate } = pastBounds(recordedAt, timeZone, ctx.lookbackDays)
        const day = pastBounds(occurredAt, timeZone).businessDate
        if (!earliestDate || day < earliestDate || day >= businessDate) return refuse('OUTSIDE_LOOKBACK', 409)
      } else {
        const date = new Intl.DateTimeFormat('en', { timeZone, calendar: 'gregory', dateStyle: 'medium' })
        if (date.format(occurredAt) !== date.format(recordedAt)) return refuse('CORRECTION_OUTSIDE_BUSINESS_DAY', 422)
      }
    }
    evidence = { windowStart, windowEnd, windowSeconds, recordedAt, occurredAt, timeZone, areaVersion,
      signingKeyId: claims?.kid ?? null, tokenVersion: claims?.v ?? null }
  } catch (error) {
    return failure(error)
  }
  ctx.onVerified(evidence)
  return success
}
