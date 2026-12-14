import { z } from 'zod'

const branchId = z.string().uuid().transform(value => value.toLowerCase())
const token = z.string().min(1).max(2048)
export const clockSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('clock_in'), branchId, token }).strict(),
  z.object({ action: z.literal('clock_out'), branchId, token, expectedAttendanceId: branchId }).strict(),
])
export type ClockInput = z.infer<typeof clockSchema>

export const correctionQuery = z.object({ branchId: branchId.optional(), employeeUserId: branchId.optional() })
  .strict().refine(value => !value.employeeUserId || !!value.branchId)

const correctionFields = {
  branchId, employeeUserId: branchId,
  reason: z.string().trim().refine(value => !/[\u0000\ud800-\udfff]/u.test(value) &&
    value.length > 0 && Array.from(value).length <= 500),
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
