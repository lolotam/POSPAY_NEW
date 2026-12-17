import { z } from 'zod'

export const bookingResourceIdSchema = z.uuid().transform(value => value.toLowerCase())
const id = bookingResourceIdSchema
const version = z.number().int().positive().max(2147483647)
export const BOOKING_DATE_OUT_OF_RANGE = 'BOOKING_DATE_OUT_OF_RANGE'
const bookingDate = z.iso.date().refine(value => {
  const today = new Date()
  const boundary = (years: number) => {
    const year = today.getUTCFullYear() + years
    const month = today.getUTCMonth()
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    return new Date(Date.UTC(year, month, Math.min(today.getUTCDate(), lastDay))).toISOString().slice(0, 10)
  }
  return value >= boundary(-1) && value <= boundary(2)
}, { error: BOOKING_DATE_OUT_OF_RANGE })
const wallTime = {
  scheduledDate: bookingDate,
  scheduledTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  offsetMinutes: z.number().int().min(-720).max(840).optional(),
}
const destination = { branchId: id, staffUserId: id, ...wallTime }
const create = { ...destination, customerId: id, serviceItemIds: z.array(id).min(1).max(50) }
const move = { ...destination, appointmentId: id, expectedVersion: version }
const previewRevision = z.string().min(1)

export const bookingCreatePreviewSchema = z.strictObject(create)
export const bookingMovePreviewSchema = z.strictObject(move)
export const bookingPreviewSchema = z.union([bookingCreatePreviewSchema, bookingMovePreviewSchema])
export const bookingCreateSchema = z.strictObject({ ...create, previewRevision })
export const bookingMoveSchema = z.strictObject({ ...move, previewRevision })
export const bookingStatusSchema = z.discriminatedUnion('action', [
  z.strictObject({ expectedVersion: version, action: z.enum(['confirm', 'arrive', 'complete']) }),
  z.strictObject({
    expectedVersion: version,
    action: z.literal('cancel'),
    reason: z.string().trim().refine(reason => [...reason].length >= 1 && [...reason].length <= 500),
  }),
])
export const bookingBufferSchema = z.strictObject({
  expectedVersion: z.number().int().min(0).max(2147483647),
  bufferMinutes: z.number().int().min(0).max(1440),
})
export const bookingIdempotencyKeySchema = id

const pageSize = z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().int().max(50))
const paging = { cursor: z.string().min(1).optional(), pageSize: pageSize.optional() }

export const bookingAgendaQuerySchema = z.strictObject({
  branchId: id, day: bookingDate, staffUserId: id.optional(), ...paging,
})
export const bookingOptionsQuerySchema = z.strictObject({
  branchId: id, kind: z.enum(['customer', 'staff', 'service']), search: z.string().optional(), ...paging,
})
export const bookingDetailQuerySchema = z.strictObject({ cursor: paging.cursor })
