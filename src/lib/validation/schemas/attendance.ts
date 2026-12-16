import { z } from 'zod'
import { exceedsRosterDays, MAX_ATTENDANCE_PAGE_SIZE, MAX_CORRECTION_REASON_LENGTH, MAX_ROSTER_ASSIGNMENTS,
  MAX_ROSTER_DAYS, MAX_ROSTER_EMPLOYEES } from '@/lib/attendance/limits'
import { expandDates } from '@/lib/attendance/roster-time'

const branchId = z.string().uuid().transform(value => value.toLowerCase())
const token = z.string().min(1).max(2048)
const coordinates = {
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}
export const readingSchema = z.object({
  ...coordinates, accuracyM: z.number().finite(),
  observedAt: z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value))),
}).strict()
export type Reading = z.infer<typeof readingSchema>
const qr = { branchId, token, reading: readingSchema.optional() }
export const clockSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('clock_in'), ...qr }).strict(),
  z.object({ action: z.literal('clock_out'), ...qr, expectedAttendanceId: branchId }).strict(),
])
export type ClockInput = z.infer<typeof clockSchema>

export const correctionQuery = z.object({ branchId: branchId.optional(), employeeUserId: branchId.optional() })
  .strict().refine(value => !value.employeeUserId || !!value.branchId)

const correctionFields = {
  branchId, employeeUserId: branchId,
  reason: z.string().trim().refine(value => !/[\u0000\ud800-\udfff]/u.test(value) &&
    value.length > 0 && Array.from(value).length <= MAX_CORRECTION_REASON_LENGTH),
  occurredAt: z.iso.datetime({ offset: true }).refine(value =>
    /T\d\d:\d\d:\d\d/.test(value) && Number.isFinite(Date.parse(value))).optional(),
}
export const correctionSchema = z.discriminatedUnion('action', [
  z.object({ ...correctionFields, action: z.literal('clock_in') }).strict(),
  z.object({ ...correctionFields, action: z.literal('clock_out'), expectedAttendanceId: branchId }).strict(),
])
export type CorrectionInput = z.infer<typeof correctionSchema>

export const displaySchema = z.object({ branchId }).strict()
export const rotation = z.union([z.literal(30), z.literal(45), z.literal(60)])
export const settingsSchema = z.union([
  z.object({ scope: z.literal('tenant'), rotationSeconds: rotation }).strict(),
  z.object({ scope: z.literal('branch'), branchId, rotationSeconds: rotation }).strict(),
  z.object({ scope: z.literal('branch'), branchId, inherit: z.literal(true) }).strict(),
])
export type SettingsChange = z.infer<typeof settingsSchema>

export function emptyRead(request: Request) {
  return !new URL(request.url).search && !request.body && !request.headers.has('transfer-encoding') &&
    Number(request.headers.get('content-length')) === 0
}

const whole = z.number().int().min(0).max(2147483647)
export const areaQuery = z.object({ branchId }).strict()
export const areaSchema = z.object({
  ...coordinates, branchId, expectedVersion: whole, radiusM: z.number().finite().min(25).max(500).optional(),
}).strict().refine(value => value.expectedVersion === 0 || value.radiusM !== undefined)
export type AreaChange = z.infer<typeof areaSchema>
export const policySchema = z.union([
  z.object({ expectedVersion: whole, graceMinutes: whole }).strict(),
  z.object({ expectedVersion: whole, lookbackDays: whole }).strict(),
])
export const grantQuery = z.object({ userId: branchId }).strict()
export const grantSchema = grantQuery.extend({ expectedVersion: whole, enabled: z.boolean() }).strict()
export type PolicyChange = z.infer<typeof policySchema>
export type GrantChange = z.infer<typeof grantSchema>

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const day = z.iso.date().refine(value => !value.startsWith('0000'))
const cursor = z.string().regex(/^[\w-]{1,512}$/).optional()
export function rosterParams(request: Request) {
  const params = new URL(request.url).searchParams
  const query = Object.fromEntries(params)
  if (params.size !== Object.keys(query).length || request.body || request.headers.has('transfer-encoding') ||
    Number(request.headers.get('content-length')) !== 0) return null
  return query
}
const pageSize = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .pipe(z.number().max(MAX_ATTENDANCE_PAGE_SIZE, 'ATTENDANCE_PAGE_SIZE_LIMIT')).optional()
const dates = { from: day, to: day, cursor, pageSize }
const ordered = ({ from, to }: { from: string; to: string }) => from <= to
const withinRange = (range: { from: string; to: string }) => !exceedsRosterDays(range)
export const shiftsQuery = z.strictObject({ branchId, cursor, pageSize })
export const rosterQuery = z.strictObject({ branchId, userId: branchId.optional(), ...dates })
  .refine(ordered).refine(withinRange, 'ROSTER_DAY_LIMIT')
export const myRosterQuery = z.strictObject({ branchId: branchId.optional(), ...dates })
  .refine(ordered).refine(withinRange, 'ROSTER_DAY_LIMIT')
export type RosterQuery = z.infer<typeof rosterQuery> | z.infer<typeof myRosterQuery>

export const myResultsQuery = myRosterQuery
export const resultsQuery = myResultsQuery.safeExtend({ userId: branchId.optional() })
export type ResultsQuery = z.infer<typeof resultsQuery>
export const factsQuery = z.strictObject({
  from: day, to: day, branchId: branchId.optional(), userId: branchId, asOf: z.iso.datetime({ offset: true }),
}).refine(ordered).refine(withinRange, 'ROSTER_DAY_LIMIT')

export const shiftSchema = z.strictObject({
  branchId, definitionId: branchId.optional(), expectedVersion: whole, retired: z.boolean(),
  name: z.string().trim().min(1).max(500).refine(name => !/[\u0000\ud800-\udfff]/u.test(name)),
  startTime: clock, endTime: clock,
}).refine(v => v.startTime !== v.endTime && (v.definitionId ? v.expectedVersion > 0 : !v.retired && v.expectedVersion === 0))
export type ShiftChange = z.infer<typeof shiftSchema>

const offset = z.strictObject({
  date: day, endpoint: z.enum(['start', 'end']), offsetMinutes: z.number().int().min(-720).max(840),
})
const definition = {
  branchId, definitionId: branchId, definitionVersion: whole.min(1),
  offsets: z.array(offset).max(2 * MAX_ROSTER_DAYS).default([]).refine(rows =>
    new Set(rows.map(r => r.date + r.endpoint)).size === rows.length)
    .transform(rows => rows.sort((a, b) => (a.date + a.endpoint).localeCompare(b.date + b.endpoint))),
}
const publication = {
  action: z.literal('publish'), ...definition,
  userIds: z.array(branchId).min(1).transform(ids => ids.sort()),
}
export const previewSchema = z.union([
  z.strictObject({ ...publication, date: day }),
  z.strictObject({ ...publication, from: day, to: day,
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7)
      .refine(days => new Set(days).size === days.length).transform(days => days.sort()) }),
  z.strictObject({ action: z.literal('replace'), occurrenceId: branchId, ...definition, date: day }),
  z.strictObject({ action: z.literal('cancel'), occurrenceId: branchId, branchId }),
]).superRefine((intent, ctx) => {
  if (intent.action === 'cancel') return
  if (intent.action === 'publish') {
    if (intent.userIds.length > MAX_ROSTER_EMPLOYEES) {
      ctx.addIssue({ code: 'custom', message: 'ROSTER_EMPLOYEE_LIMIT' })
      return
    }
    if (new Set(intent.userIds).size !== intent.userIds.length) {
      ctx.addIssue({ code: 'custom', message: 'INVALID_REQUEST' })
      return
    }
  }
  if ('from' in intent && exceedsRosterDays(intent)) {
    ctx.addIssue({ code: 'custom', message: 'ROSTER_DAY_LIMIT' })
    return
  }
  const days = expandDates(intent)
  if ('userIds' in intent && days.length * intent.userIds.length > MAX_ROSTER_ASSIGNMENTS) {
    ctx.addIssue({ code: 'custom', message: 'ROSTER_ASSIGNMENT_LIMIT' })
  }
  if (!days.length || !intent.offsets.every(o => days.includes(o.date))) {
    ctx.addIssue({ code: 'custom', message: 'INVALID_REQUEST' })
  }
})
export type RosterIntent = z.infer<typeof previewSchema>
const effective = z.iso.datetime({ offset: true }).refine(value =>
  !value.startsWith('0000') && /T\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
  Number.isFinite(Date.parse(value)))
const pastFields = { branchId, userId: branchId, reason: correctionFields.reason }
export const pastPreviewSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...pastFields, kind: z.literal('clock_in'), occurredAt: effective }),
  z.strictObject({ ...pastFields, kind: z.literal('clock_out'), occurredAt: effective, expectedAttendanceId: branchId }),
  z.strictObject({ ...pastFields, kind: z.literal('visit'), startAt: effective, endAt: effective }),
])
export type PastIntent = z.infer<typeof pastPreviewSchema>
export const pastSchema = z.object({ previewRevision: z.string().regex(/^[a-f0-9]{64}$/) }).loose()
  .transform(({ previewRevision, ...intent }) => ({ previewRevision, intent }))
  .pipe(z.object({ previewRevision: z.string(), intent: pastPreviewSchema }))
export const pastQuery = z.strictObject({
  branchId, userId: branchId.optional(), from: day.optional(), to: day.optional(), cursor, pageSize,
}).refine(q => !q.from || !q.to || ordered({ from: q.from, to: q.to }))
  .refine(q => !q.from || !q.to || withinRange({ from: q.from, to: q.to }), 'ROSTER_DAY_LIMIT')
export type PastQuery = z.infer<typeof pastQuery>

export const rosterSchema = z.object({ previewRevision: z.string().regex(/^[a-f0-9]{64}$/) }).loose()
  .transform(({ previewRevision, ...intent }) => ({ previewRevision, intent }))
  .pipe(z.object({ previewRevision: z.string(), intent: previewSchema }))
