import { z } from 'zod'
import { exceedsRosterDays, MAX_ATTENDANCE_PAGE_SIZE } from '@/lib/attendance/limits'

export { factsQuery, grantQuery, grantSchema, type GrantChange } from './attendance'

export const page = z.strictObject({
  pageSize: z.string().regex(/^[1-9]\d*$/).transform(Number)
    .pipe(z.number().max(MAX_ATTENDANCE_PAGE_SIZE, 'ATTENDANCE_PAGE_SIZE_LIMIT')).optional(),
  cursor: z.string().regex(/^[\w.-]{1,1024}$/).optional(),
})
export const reason = z.string().trim().min(1).refine(value =>
  [...value].length <= 500 && !/[\u0000\ud800-\udfff]/u.test(value))
const id = z.uuid().transform(value => value.toLowerCase())
const date = z.iso.date().refine(value => !value.startsWith('0000'))
const validOrder = (from: string, to: string) =>
  !date.safeParse(from).success || !date.safeParse(to).success || from <= to
const intent = z.strictObject({
  branchId: id, typeId: id, startDate: date, endDate: date, reason: reason.optional(),
})
const ordered = (v: z.infer<typeof intent>) => validOrder(v.startDate, v.endDate)
const bounded = (v: z.infer<typeof intent>) => !exceedsRosterDays({ from: v.startDate, to: v.endDate })
export const previewSchema = intent.refine(ordered, 'DATE_ORDER').refine(bounded, 'ROSTER_DAY_LIMIT')
export const submissionSchema = intent.extend({ previewRevision: z.string().regex(/^[a-f0-9]{64}$/) })
  .refine(ordered, 'DATE_ORDER').refine(bounded, 'ROSTER_DAY_LIMIT')

export const personalQuery = page.extend({ from:date, to:date, branchId:id.optional() })
  .refine(q => validOrder(q.from, q.to), 'DATE_ORDER')
export const balanceQuery = page.extend({ year:z.string().regex(/^(?!0000)\d{4}$/).transform(Number), typeId:id.optional() })
export const withdrawSchema = z.strictObject({ expectedVersion:z.int().positive() })
export const requestId = id
export type Preview = z.infer<typeof previewSchema>
export type Submit = z.infer<typeof submissionSchema>
export type PersonalQuery = z.infer<typeof personalQuery>
export type BalanceQuery = z.infer<typeof balanceQuery>

export const detailQuery = z.strictObject({})
export const queueQuery = page.extend({
  from:date, to:date, branchId:id.optional(), userId:id.optional(),
  state:z.enum(['pending','approved','rejected','withdrawn','cancelled']).optional(),
}).refine(q => validOrder(q.from, q.to), 'DATE_ORDER')
export const decisionSchema = z.discriminatedUnion('action',[
  withdrawSchema.extend({action:z.literal('approve')}),
  withdrawSchema.extend({action:z.literal('reject'),reason}),
  withdrawSchema.extend({action:z.literal('cancel'),reason}),
])
export type Decision = z.infer<typeof decisionSchema>
export type QueueQuery = z.infer<typeof queueQuery>

export const retirementSchema = z.strictObject({})
const source = { sourceRevision: z.string().regex(/^ot:v1:[0-9a-f]{64}$/) }
const replacement = { supersedesId: id, replacementReason: reason }
const approve = z.strictObject({ ...source, action: z.literal('approve') })
const partial = z.strictObject({ ...source, action: z.literal('partial'), minutes: z.int().positive(), reason })
const reject = z.strictObject({ ...source, action: z.literal('reject'), reason })
export const overtimeSchema = z.union([
  approve, partial, reject, approve.extend(replacement), partial.extend(replacement), reject.extend(replacement),
])
export type OvertimeDecision = z.infer<typeof overtimeSchema>

export const typeSchema = z.strictObject({ name: reason, paid: z.boolean() })
export const allowanceQuery = balanceQuery.extend({ userId: id, typeId: id })
export const openingSchema = z.strictObject({ userId: id, typeId: id, year: z.int().min(1).max(9999),
  openingDays: z.int().min(0).max(2147483647) })
export const adjustmentSchema = z.strictObject({
  deltaDays: z.int().min(-2147483648).max(2147483647).refine(n => n !== 0),
  reason, expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
})
export type Adjustment = z.infer<typeof adjustmentSchema>
export type Opening = z.infer<typeof openingSchema>

const overtimeFilters = page.extend({
  cursor: z.string().max(2048).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).optional(),
  branchId: id.optional(), from: date, to: date,
})
export const ownOvertimeQuery = overtimeFilters.refine(q => validOrder(q.from, q.to), 'DATE_ORDER')
  .refine(q => !exceedsRosterDays(q), 'ROSTER_DAY_LIMIT')
export const overtimeQuery = ownOvertimeQuery.safeExtend({ userId: id.optional(),
  state: z.enum(['pending','approved','partial','rejected','review','without_shift','covered','blocked','superseded']).optional() })
export type OvertimeQuery = z.infer<typeof overtimeQuery>

export const periodQuery = ownOvertimeQuery.safeExtend({ userId: id })
export type PeriodQuery = z.infer<typeof periodQuery>
