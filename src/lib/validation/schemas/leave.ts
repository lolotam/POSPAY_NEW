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
const intent = z.strictObject({
  branchId: id, typeId: id, startDate: date, endDate: date, reason: reason.optional(),
})
const ordered = (v: z.infer<typeof intent>) => v.startDate <= v.endDate
const bounded = (v: z.infer<typeof intent>) => !exceedsRosterDays({ from: v.startDate, to: v.endDate })
export const previewSchema = intent.refine(ordered).refine(bounded, 'ROSTER_DAY_LIMIT')
export const submissionSchema = intent.extend({ previewRevision: z.string().regex(/^[a-f0-9]{64}$/) })
  .refine(ordered).refine(bounded, 'ROSTER_DAY_LIMIT')
