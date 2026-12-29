import { z } from 'zod'
import { mobileUuid } from './account-schemas'

// Request bodies of the Android demo sale contract (specs/037-pospay-mobile/
// contracts/mobile.md). Quantities and stock are integers; every amount is a
// KWD decimal string with exactly three fractional digits.

const kwdAmount = z.string().regex(/^\d{1,9}\.\d{3}$/)

export const mobilePosOpenSchema = z.strictObject({ openingCash: kwdAmount })

export const mobilePosCloseSchema = z.strictObject({ shiftId: mobileUuid, countedCash: kwdAmount })

// Scanner lookup (037-G FR-019): the body is only the bounded barcode, which
// the route strips of control characters before it is bounded again.
export const mobilePosLookupSchema = z.strictObject({
  barcode: z.string().min(1).max(128),
})

export const mobilePosSaleSchema = z.strictObject({
  shiftId: mobileUuid,
  customerId: mobileUuid.optional(),
  lines: z.array(z.strictObject({
    itemId: mobileUuid,
    quantity: z.number().int().min(1).max(1000),
  })).min(1).max(100),
  payment: z.literal('simulated'),
  total: kwdAmount,
})

export type MobilePosOpenInput = z.output<typeof mobilePosOpenSchema>
export type MobilePosCloseInput = z.output<typeof mobilePosCloseSchema>
export type MobilePosSaleInput = z.output<typeof mobilePosSaleSchema>
export type MobilePosLookupInput = z.output<typeof mobilePosLookupSchema>
