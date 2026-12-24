import { z } from 'zod'
import {
  compareMoney,
  compareMoneyExact,
  currencyDecimals,
  isSupportedCurrency,
  subMoney,
  toDbAmount,
} from '@/lib/money'
import { dateStringSchema } from './common'
import {
  DELIVERY_EXCEPTION_TYPES,
  DELIVERY_POLICY_MODES,
  DELIVERY_WEEKDAYS,
  type DeliveryPeriod,
  type WeeklyHours,
} from '@/lib/pos/delivery/types'
import { DELIVERY_REFUSAL_CODES } from '@/lib/pos/refusal'
import { withScheduledServiceGuard } from '@/lib/pos/delivery/scheduling'

/** Maximum characters of the destination fields (spec FR-012). */
export const DELIVERY_ADDRESS_MAX = 500
export const DELIVERY_PHONE_MAX = 20
export const DELIVERY_NOTES_MAX = 1000
/** Maximum characters of an area label (plan §5.2). */
export const DELIVERY_AREA_NAME_MAX = 120
/** Maximum characters of a mandatory exception reason (spec FR-027). */
export const DELIVERY_EXCEPTION_REASON_MAX = 500
/** Whole-digit capacity of the numeric(14,3) money columns. */
export const DELIVERY_AMOUNT_INTEGER_DIGITS = 11
/** Maximum areas of one branch configuration. */
export const DELIVERY_MAX_AREAS = 100
/** Maximum dated calendar replacements of one configuration request. */
export const DELIVERY_MAX_CALENDAR_EXCEPTIONS = 3660
/** Maximum exception types of a single order decision. */
export const DELIVERY_MAX_EXCEPTION_TYPES = DELIVERY_EXCEPTION_TYPES.length

export const DELIVERY_FEE_PROVENANCE = ['governed', 'manual', 'unknown'] as const
export type DeliveryFeeProvenance = (typeof DELIVERY_FEE_PROVENANCE)[number]

const MINUTES_PER_DAY = 1440
const MINUTES_PER_WEEK = MINUTES_PER_DAY * 7

const amountPattern = /^(0|[1-9]\d{0,10})(?:\.\d+)?$/
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const digestPattern = /^[a-f0-9]{64}$/

const uuidSchema = z.string().regex(uuidPattern, 'Invalid UUID format')

const clockSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Time must be in HH:MM format')

function clockMinutes(value: string): number {
  const [hours, minutes] = value.split(':')
  return Number(hours) * 60 + Number(minutes)
}

function boundedText(max: number) {
  return z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= max, `Must be at most ${max} characters`)
}

function requiredText(max: number, message = 'Required') {
  return boundedText(max).refine((value) => value.length > 0, message)
}

function optionalBoundedText(max: number) {
  return z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => {
      if (value === null || value === undefined) return null
      const trimmed = value.trim()
      return trimmed.length === 0 ? null : trimmed
    })
    .refine((value) => value === null || value.length <= max, `Must be at most ${max} characters`)
}

/**
 * A strict delivery amount for one supported currency.
 *
 * Money travels as canonical unsigned decimal text. Negative values, leading
 * zeros, whitespace, exponent forms, unsupported currencies and digits beyond
 * the currency's minor unit are rejected BEFORE any normalization could hide
 * them. Accepted values are written as canonical three-decimal column strings
 * through the shared money helper.
 */
export function strictDeliveryAmountSchema(currency: string) {
  if (!isSupportedCurrency(currency)) {
    throw new RangeError(`Unsupported delivery currency: ${currency}`)
  }
  const decimals = currencyDecimals(currency)
  return z
    .string()
    .superRefine((value, ctx) => {
      if (!amountPattern.test(value)) {
        ctx.addIssue({ code: 'custom', message: 'Amount must be a canonical nonnegative decimal' })
        return
      }
      const fraction = value.includes('.') ? value.slice(value.indexOf('.') + 1) : ''
      if (fraction.length > decimals) {
        ctx.addIssue({
          code: 'custom',
          message: `Amount must have at most ${decimals} decimal places for ${currency}`,
        })
      }
    })
    .transform((value) => toDbAmount(value, currency, DELIVERY_AMOUNT_INTEGER_DIGITS))
}

export const deliveryAmountSchema = strictDeliveryAmountSchema

function periodIntervalsOnDate(periods: readonly DeliveryPeriod[]): Array<[number, number]> {
  const intervals: Array<[number, number]> = []
  for (const period of periods) {
    const open = clockMinutes(period.open)
    let close = clockMinutes(period.close)
    if (close <= open) close += MINUTES_PER_DAY
    intervals.push([open, close])
  }
  return intervals
}

function overlapsLinear(intervals: readonly [number, number][]): boolean {
  for (let i = 0; i < intervals.length; i += 1) {
    for (let j = i + 1; j < intervals.length; j += 1) {
      if (Math.max(intervals[i][0], intervals[j][0]) < Math.min(intervals[i][1], intervals[j][1])) {
        return true
      }
    }
  }
  return false
}

function weeklyIntervals(hours: WeeklyHours): Array<[number, number]> {
  const intervals: Array<[number, number]> = []
  DELIVERY_WEEKDAYS.forEach((weekday, index) => {
    const day = hours[weekday]
    if (day.mode === 'closed') return
    if (day.mode === 'all_day') {
      intervals.push([index * MINUTES_PER_DAY, (index + 1) * MINUTES_PER_DAY])
      return
    }
    for (const period of day.periods) {
      const open = clockMinutes(period.open)
      let close = clockMinutes(period.close)
      if (close <= open) close += MINUTES_PER_DAY
      intervals.push([index * MINUTES_PER_DAY + open, index * MINUTES_PER_DAY + close])
    }
  })
  return intervals
}

function overlapsOnWeekCycle(intervals: readonly [number, number][]): boolean {
  for (let i = 0; i < intervals.length; i += 1) {
    for (let j = i + 1; j < intervals.length; j += 1) {
      for (const shift of [-MINUTES_PER_WEEK, 0, MINUTES_PER_WEEK]) {
        const start = Math.max(intervals[i][0], intervals[j][0] + shift)
        const end = Math.min(intervals[i][1], intervals[j][1] + shift)
        if (start < end) return true
      }
    }
  }
  return false
}

export const deliveryPeriodSchema = z
  .object({ open: clockSchema, close: clockSchema })
  .strict()
  .refine((period) => period.open !== period.close, {
    message: 'Opening and closing times must differ',
  })

const dayHoursBaseSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('closed') }).strict(),
  z.object({ mode: z.literal('all_day') }).strict(),
  z
    .object({
      mode: z.literal('periods'),
      periods: z.array(deliveryPeriodSchema).min(1).max(24),
    })
    .strict(),
])

/** The hours of one local date: closed, continuous, or non-overlapping periods. */
export const deliveryDayHoursSchema = dayHoursBaseSchema.superRefine((hours, ctx) => {
  if (hours.mode !== 'periods') return
  if (overlapsLinear(periodIntervalsOnDate(hours.periods))) {
    ctx.addIssue({ code: 'custom', path: ['periods'], message: 'Opening periods must not overlap' })
  }
})

/** The complete seven-day calendar. Cross-day overnight spillovers are validated. */
export const weeklyHoursSchema = z
  .object({
    sunday: deliveryDayHoursSchema,
    monday: deliveryDayHoursSchema,
    tuesday: deliveryDayHoursSchema,
    wednesday: deliveryDayHoursSchema,
    thursday: deliveryDayHoursSchema,
    friday: deliveryDayHoursSchema,
    saturday: deliveryDayHoursSchema,
  })
  .strict()
  .superRefine((hours, ctx) => {
    if (overlapsOnWeekCycle(weeklyIntervals(hours as WeeklyHours))) {
      ctx.addIssue({
        code: 'custom',
        message: 'Weekly opening periods must not overlap, including overnight periods',
      })
    }
  })

/** One dated calendar replacement. */
export const deliveryCalendarExceptionSchema = z
  .object({
    localDate: dateStringSchema,
    hours: deliveryDayHoursSchema,
  })
  .strict()

function normalizeAreaKey(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

/** One configured delivery area for a given company currency. */
export function deliveryAreaInputSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      id: uuidSchema.optional(),
      nameAr: requiredText(DELIVERY_AREA_NAME_MAX, 'Arabic area name is required'),
      nameEn: requiredText(DELIVERY_AREA_NAME_MAX, 'English area name is required'),
      fee: amount,
      minimumOrder: amount.nullable().optional().transform((value) => value ?? null),
      freeDeliveryFrom: amount.nullable().optional().transform((value) => value ?? null),
      isActive: z.boolean().optional().transform((value) => value ?? true),
    })
    .strict()
    .superRefine((area, ctx) => {
      if (
        area.minimumOrder !== null &&
        area.freeDeliveryFrom !== null &&
        compareMoney(area.freeDeliveryFrom, area.minimumOrder, currency) < 0
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['freeDeliveryFrom'],
          message: 'Free-delivery threshold must be at least the minimum order',
        })
      }
    })
}

/** Complete branch configuration request with activation validity rules. */
export function deliveryPolicyConfigSchema(currency: string) {
  return z
    .object({
      expectedRevision: z.number().int().min(0),
      isActive: z.boolean(),
      weeklyHours: weeklyHoursSchema.nullable(),
      areas: z.array(deliveryAreaInputSchema(currency)).min(0).max(DELIVERY_MAX_AREAS),
      calendarExceptions: z
        .array(deliveryCalendarExceptionSchema)
        .max(DELIVERY_MAX_CALENDAR_EXCEPTIONS)
        .optional()
        .transform((value) => value ?? []),
    })
    .strict()
    .superRefine((config, ctx) => {
      if (config.isActive && config.weeklyHours === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['weeklyHours'],
          message: 'An active policy requires the complete weekly calendar',
        })
      }
      const activeAreas = config.areas.filter((area) => area.isActive)
      if (config.isActive && activeAreas.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['areas'],
          message: 'An active policy requires at least one active delivery area',
        })
      }
      const seenNames = new Map<string, number>()
      activeAreas.forEach((area) => {
        const index = config.areas.indexOf(area)
        for (const name of [area.nameAr, area.nameEn]) {
          const key = normalizeAreaKey(name)
          const previous = seenNames.get(key)
          if (previous !== undefined && previous !== index) {
            ctx.addIssue({
              code: 'custom',
              path: ['areas', index],
              message: 'Active delivery area names must be unique',
            })
          } else {
            seenNames.set(key, index)
          }
        }
      })
      const seenDates = new Set<string>()
      config.calendarExceptions.forEach((exception, index) => {
        if (seenDates.has(exception.localDate)) {
          ctx.addIssue({
            code: 'custom',
            path: ['calendarExceptions', index, 'localDate'],
            message: 'A dated calendar replacement must be unique per local date',
          })
        }
        seenDates.add(exception.localDate)
      })
    })
}

/** Destination fields with supplied-value bounds for every workflow. */
export const deliveryDestinationSchema = z
  .object({
    areaId: uuidSchema.nullable().optional().transform((value) => value ?? null),
    areaName: optionalBoundedText(DELIVERY_AREA_NAME_MAX),
    address: optionalBoundedText(DELIVERY_ADDRESS_MAX),
    phone: optionalBoundedText(DELIVERY_PHONE_MAX),
    notes: optionalBoundedText(DELIVERY_NOTES_MAX),
  })
  .strict()
  .superRefine((destination, ctx) => {
    if (destination.areaId !== null && destination.areaName !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Choose a covered area or name an uncovered destination, not both',
      })
    }
  })

/** Governed destination: confirmed area or uncovered destination, address and phone. */
export function governedDestinationInputSchema() {
  return z
    .object({
      areaId: uuidSchema.nullable().optional().transform((value) => value ?? null),
      areaName: optionalBoundedText(DELIVERY_AREA_NAME_MAX),
      address: requiredText(DELIVERY_ADDRESS_MAX, 'Delivery address is required'),
      phone: requiredText(DELIVERY_PHONE_MAX, 'Delivery phone is required'),
      notes: optionalBoundedText(DELIVERY_NOTES_MAX),
    })
    .strict()
    .superRefine((destination, ctx) => {
      if (destination.areaId !== null && destination.areaName !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Choose a covered area or name an uncovered destination, not both',
        })
      }
      if (destination.areaId === null && destination.areaName === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['areaName'],
          message: 'A covered area or an uncovered destination is required',
        })
      }
    })
}

/** Governed destination parsed eagerly (same contract as governedDestinationInputSchema). */
export const governedDeliveryDestinationSchema = governedDestinationInputSchema()

export const deliveryExceptionTypeSchema = z.enum(DELIVERY_EXCEPTION_TYPES)

/** Single-order exception request: unique types, mandatory reason, coherent fee. */
export function deliveryExceptionRequestSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return withScheduledServiceGuard(z
    .object({
      types: z.array(deliveryExceptionTypeSchema).min(1).max(DELIVERY_MAX_EXCEPTION_TYPES),
      reason: requiredText(DELIVERY_EXCEPTION_REASON_MAX, 'Exception reason is required'),
      newFee: amount.optional(),
    })
    .strict()
    .superRefine((request, ctx) => {
      if (new Set(request.types).size !== request.types.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['types'],
          message: 'Exception types must be unique',
        })
      }
      const needsFee =
        request.types.includes('FEE_CHANGE') || request.types.includes('OUT_OF_ZONE')
      if (needsFee && request.newFee === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['newFee'],
          message: 'An explicit final fee is required for this exception',
        })
      }
      if (!needsFee && request.newFee !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['newFee'],
          message: 'A fee is not accepted for this exception type',
        })
      }
    }))
}

/** Minimum-waiver evidence: eligible amount below minimum and exact shortfall. */
export function minimumWaiverEvidenceSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      eligibleAmount: amount,
      minimum: amount,
      shortfall: amount,
    })
    .strict()
    .superRefine((waiver, ctx) => {
      if (compareMoney(waiver.eligibleAmount, waiver.minimum, currency) >= 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['eligibleAmount'],
          message: 'An eligible amount at or above the minimum does not waive a shortfall',
        })
      }
      if (compareMoney(waiver.shortfall, '0', currency) <= 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['shortfall'],
          message: 'A shortfall must be positive',
        })
      }
      const expected = subMoney(waiver.minimum, waiver.eligibleAmount, currency)
      if (compareMoneyExact(waiver.shortfall, expected) !== 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['shortfall'],
          message: 'Shortfall must equal the minimum minus the eligible amount',
        })
      }
    })
}

/** Persisted exception evidence without the audit-only reason. */
export function deliveryExceptionEvidenceSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      types: z.array(deliveryExceptionTypeSchema).min(1).max(DELIVERY_MAX_EXCEPTION_TYPES),
      previousFee: amount.nullable(),
      newFee: amount.nullable(),
      minimumWaiver: minimumWaiverEvidenceSchema(currency).optional(),
    })
    .strict()
    .superRefine((evidence, ctx) => {
      if (new Set(evidence.types).size !== evidence.types.length) {
        ctx.addIssue({ code: 'custom', path: ['types'], message: 'Exception types must be unique' })
      }
      const feeType = evidence.types.includes('FEE_CHANGE') || evidence.types.includes('OUT_OF_ZONE')
      if (feeType && evidence.newFee === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['newFee'],
          message: 'An explicit final fee is required for this exception evidence',
        })
      }
      if (!feeType && evidence.newFee !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['newFee'],
          message: 'A fee is not accepted for this exception evidence',
        })
      }
      if (evidence.types.includes('FEE_CHANGE') && evidence.previousFee === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['previousFee'],
          message: 'A fee replacement must retain the previous calculated fee',
        })
      }
      if (evidence.types.includes('MINIMUM_NOT_MET') && !evidence.minimumWaiver) {
        ctx.addIssue({
          code: 'custom',
          path: ['minimumWaiver'],
          message: 'A minimum waiver must retain its shortfall evidence',
        })
      }
      if (!evidence.types.includes('MINIMUM_NOT_MET') && evidence.minimumWaiver) {
        ctx.addIssue({
          code: 'custom',
          path: ['minimumWaiver'],
          message: 'Minimum-waiver evidence is only valid with MINIMUM_NOT_MET',
        })
      }
    })
}

export const deliveryTimeIntervalEvidenceSchema = z
  .object({
    localDate: dateStringSchema,
    openLocal: clockSchema,
    closeLocal: clockSchema,
    cutoffLocal: clockSchema.nullable().optional().transform((value) => value ?? null),
  })
  .strict()

/** Persisted commercial and calendar evidence of an accepted governed decision. */
export function deliveryDecisionEvidenceSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      schemaVersion: z.literal(1),
      policyMode: z.enum(DELIVERY_POLICY_MODES),
      currency: z.literal(currency),
      timeZone: z.string().trim().min(1).max(100).nullable(),
      areaId: uuidSchema.nullable(),
      areaNameAr: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      areaNameEn: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      uncoveredDestination: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      policyRevision: z.number().int().positive().nullable(),
      interval: deliveryTimeIntervalEvidenceSchema.nullable(),
      eligibleAmount: amount.nullable(),
      minimumOrder: amount.nullable(),
      shortfall: amount.nullable(),
      baseFee: amount.nullable(),
      freeDeliveryFrom: amount.nullable(),
      ordinaryFee: amount.nullable(),
      deliveryFee: amount,
      amountDue: amount.nullable(),
      decisionRevision: z.number().int().positive(),
      quoteFingerprint: z.string().trim().min(1).max(512).nullable(),
      exceptions: z.array(deliveryExceptionEvidenceSchema(currency)).max(10),
    })
    .strict()
    .superRefine((evidence, ctx) => {
      if (evidence.policyMode === 'governed') {
        if (evidence.policyRevision === null) {
          ctx.addIssue({ code: 'custom', path: ['policyRevision'], message: 'Governed evidence requires a policy revision' })
        }
        if (evidence.eligibleAmount === null) {
          ctx.addIssue({ code: 'custom', path: ['eligibleAmount'], message: 'Governed evidence requires an eligible amount' })
        }
      }
    })
}

/** Accepted terms as they travel in an acceptance response (spec FR-024). */
export function deliveryAcceptedTermsSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      state: z.enum(['accepted', 'manual', 'historical']),
      policyMode: z.enum(DELIVERY_POLICY_MODES),
      acceptedAt: z.iso.datetime({ message: 'Invalid datetime format' }),
      timeZone: z.string().trim().min(1).max(100).nullable(),
      areaId: uuidSchema.nullable(),
      areaNameAr: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      areaNameEn: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      uncoveredDestination: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      address: requiredText(DELIVERY_ADDRESS_MAX, 'Delivery address is required'),
      phone: requiredText(DELIVERY_PHONE_MAX, 'Delivery phone is required'),
      notes: optionalBoundedText(DELIVERY_NOTES_MAX),
      policyRevision: z.number().int().positive().nullable(),
      interval: deliveryTimeIntervalEvidenceSchema.nullable(),
      eligibleAmount: amount.nullable(),
      minimumOrder: amount.nullable(),
      shortfall: amount.nullable(),
      baseFee: amount.nullable(),
      freeDeliveryFrom: amount.nullable(),
      ordinaryFee: amount.nullable(),
      deliveryFee: amount,
      amountDue: amount.nullable(),
      currency: z.literal(currency),
      decisionRevision: z.number().int().positive(),
      quoteFingerprint: z.string().trim().min(1).max(512).nullable(),
      exceptions: z.array(deliveryExceptionEvidenceSchema(currency)).max(10),
    })
    .strict()
    .superRefine((terms, ctx) => {
      if (terms.state === 'manual') {
        const fabricated =
          terms.policyRevision !== null ||
          terms.interval !== null ||
          terms.areaId !== null ||
          terms.areaNameAr !== null ||
          terms.areaNameEn !== null ||
          terms.uncoveredDestination !== null ||
          terms.eligibleAmount !== null ||
          terms.minimumOrder !== null ||
          terms.shortfall !== null ||
          terms.baseFee !== null ||
          terms.freeDeliveryFrom !== null ||
          terms.ordinaryFee !== null
        if (fabricated) {
          ctx.addIssue({
            code: 'custom',
            message: 'Manual acceptance may not carry tariff, coverage or calendar evidence',
          })
        }
      }
      if (terms.state === 'accepted' && terms.eligibleAmount === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['eligibleAmount'],
          message: 'Governed acceptance requires an eligible amount',
        })
      }
    })
}

/** Quotation response contract (plan §8.4). */
export function deliveryQuotationSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      outcome: z.enum(['ELIGIBLE', 'REJECTED']),
      code: z.enum(DELIVERY_REFUSAL_CODES).nullable(),
      policyMode: z.enum(DELIVERY_POLICY_MODES),
      currency: z.literal(currency),
      policyRevision: z.number().int().positive().nullable(),
      timeZone: z.string().trim().min(1).max(100).nullable(),
      eligibleAmount: amount,
      minimum: amount.nullable(),
      shortfall: amount.nullable(),
      baseFee: amount.nullable(),
      freeDeliveryFrom: amount.nullable(),
      ordinaryFee: amount.nullable(),
      deliveryFee: amount.nullable(),
      amountDue: amount.nullable(),
      cutoffLocal: clockSchema.nullable(),
      closingLocal: clockSchema.nullable(),
      interval: deliveryTimeIntervalEvidenceSchema.nullable(),
      areaId: uuidSchema.nullable(),
      areaNameAr: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      areaNameEn: z.string().trim().min(1).max(DELIVERY_AREA_NAME_MAX).nullable(),
      quoteFingerprint: z.string().trim().min(1).max(512),
      exceptionReview: z.object({
        required: z.array(deliveryExceptionTypeSchema),
        totalBeforeDelivery: amount,
      }).strict().optional(),
      exceptions: z.array(deliveryExceptionEvidenceSchema(currency)).max(10),
    })
    .strict()
    .superRefine((quotation, ctx) => {
      if (quotation.outcome === 'ELIGIBLE' && quotation.code !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['code'],
          message: 'An eligible quotation carries no refusal code',
        })
      }
      if (quotation.outcome === 'ELIGIBLE' && quotation.deliveryFee === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['deliveryFee'],
          message: 'An eligible quotation requires an applicable delivery fee',
        })
      }
      if (quotation.outcome === 'REJECTED' && quotation.code === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['code'],
          message: 'A rejected quotation requires a refusal code',
        })
      }
    })
}

/** Online confirmation request (plan §8.5). */
export function onlineDeliveryConfirmationSchema(currency: string) {
  return withScheduledServiceGuard(z
    .object({
      expectedUpdatedAt: z.iso.datetime({ message: 'Invalid datetime format' }),
      destination: deliveryDestinationSchema,
      quotationFingerprint: z.string().trim().min(1).max(512),
      reviewedDeliveryFee: strictDeliveryAmountSchema(currency),
      exception: deliveryExceptionRequestSchema(currency).optional(),
      basketDigest: z.string().regex(digestPattern, 'Invalid digest format').optional(),
    })
    .strict())
}

/** One proposed merchandise line of a quotation request. */
export function deliveryQuoteLineSchema(_currency: string) {
  return z
    .object({
      itemId: uuidSchema,
      itemName: boundedText(255).optional(),
      quantity: z.number().int().positive().max(2147483647),
      unitPrice: z.union([z.string().max(64), z.number()]).optional(),
      notes: z
        .union([z.string(), z.null()])
        .optional()
        .transform((value) => {
          if (value === null || value === undefined) return null
          const trimmed = value.trim()
          return trimmed.length === 0 ? null : trimmed
        })
        .refine((value) => value === null || value.length <= 500, 'Must be at most 500 characters'),
      modifiers: z.array(z.object({ id: uuidSchema }).strict()).max(100).optional(),
    })
    .strict()
}

/** Quotation request for a persisted draft or a proposed basket (plan §8.4). */
export function deliveryQuoteRequestSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return withScheduledServiceGuard(
    z
      .object({
        orderId: uuidSchema.optional(),
        branchId: uuidSchema.optional(),
        posOpeningEntryId: uuidSchema.optional(),
        destination: deliveryDestinationSchema.nullable().optional().transform((value) => value ?? null),
        manualFee: amount.nullable().optional().transform((value) => value ?? null),
        discountType: z.enum(['fixed', 'percentage']).nullable().optional().transform((value) => value ?? null),
        discountValue: amount.nullable().optional().transform((value) => value ?? null),
        items: z
          .array(deliveryQuoteLineSchema(currency))
          .min(1)
          .max(500)
          .nullable()
          .optional()
          .transform((value) => value ?? null),
      })
      .strict()
      .superRefine((request, ctx) => {
        if (!request.orderId && (!request.items || request.items.length === 0)) {
          ctx.addIssue({
            code: 'custom',
            path: ['items'],
            message: 'A saved order or a proposed basket is required',
          })
        }
        if (!!request.discountType !== (request.discountValue !== null)) {
          ctx.addIssue({
            code: 'custom',
            path: ['discountValue'],
            message: 'Discount type and value must be supplied together',
          })
        }
      }),
  )
}

/** Query of the authorized ordering-area choices (plan §8.3). */
export const deliveryAreasQuerySchema = z
  .object({
    orderId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
    posOpeningEntryId: uuidSchema.optional(),
  })
  .strict()

/** One merchandise line of a register delivery draft. */
export function deliveryDraftLineSchema(currency: string) {
  return z
    .object({
      itemId: uuidSchema,
      itemName: boundedText(255).optional(),
      quantity: z.number().int().positive().max(2147483647),
      unitPrice: strictDeliveryAmountSchema(currency),
      notes: z.union([z.string(), z.null()]).optional().transform((value) => {
        if (value === null || value === undefined) return null
        const trimmed = value.trim()
        return trimmed.length === 0 ? null : trimmed
      }).refine((value) => value === null || value.length <= 500, 'Must be at most 500 characters'),
      modifiers: z.array(z.object({ id: uuidSchema }).strict()).max(100).optional(),
    })
    .strict()
}

/** Register reconnect confirmation request (plan §8.6). */
export function deliveryDraftConfirmationRequestSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return withScheduledServiceGuard(z
    .object({
      clientOrderId: uuidSchema,
      localRevision: z.number().int().positive(),
      deviceId: uuidSchema,
      posProfileId: uuidSchema,
      branchId: uuidSchema,
      posOpeningEntryId: uuidSchema,
      warehouseId: uuidSchema,
      customerId: uuidSchema.nullable().optional().transform((value) => value ?? null),
      destination: deliveryDestinationSchema,
      policyMode: z.enum(DELIVERY_POLICY_MODES).nullable(),
      policyRevision: z.number().int().positive().nullable(),
      feeProvenance: z.enum(DELIVERY_FEE_PROVENANCE),
      provisionalFee: amount.nullable(),
      provisionalTotal: amount.nullable().optional(),
      manualFee: amount.nullable().optional().transform((value) => value ?? null),
      reviewedQuotationFingerprint: z.string().trim().min(1).max(512).nullable().optional()
        .transform((value) => value ?? null),
      tipAmount: amount.optional(),
      discountType: z.enum(['fixed', 'percentage']).optional(),
      discountValue: amount.optional(),
      discountReason: requiredText(500, 'Discount reason is required').optional(),
      items: z.array(deliveryDraftLineSchema(currency)).min(1).max(500),
      exception: deliveryExceptionRequestSchema(currency).optional(),
    })
    .strict()
    .superRefine((request, ctx) => {
      if (!!request.discountType !== (request.discountValue !== undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: ['discountValue'],
          message: 'Discount type and value must be supplied together',
        })
      }
      if (request.feeProvenance === 'manual' && request.manualFee === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['manualFee'],
          message: 'Manual pricing requires the explicit intended manual fee',
        })
      }
      if (request.feeProvenance !== 'manual' && request.manualFee !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['manualFee'],
          message: 'A manual fee is only valid with manual fee provenance',
        })
      }
    }))
}

/** Immutable durable reconnect confirmation stored on the accepted order. */
export function deliveryDraftConfirmationSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  const isoDateTime = z.iso.datetime({ message: 'Invalid datetime format' })
  return z
    .object({
      schemaVersion: z.literal(1),
      operationId: uuidSchema,
      draftKey: uuidSchema,
      clientOrderId: uuidSchema,
      deviceId: uuidSchema,
      posProfileId: uuidSchema,
      localRevision: z.number().int().positive(),
      requestFingerprint: z.string().regex(digestPattern, 'Invalid digest format'),
      orderId: uuidSchema,
      orderNo: requiredText(50, 'Order number is required'),
      acceptedOrderVersion: z.number().int().positive(),
      currency: z.literal(currency),
      eligibleAmount: amount,
      deliveryFee: amount,
      amountDue: amount,
      decisionRevision: z.number().int().positive(),
      policyRevision: z.number().int().positive().nullable(),
      exceptions: z.array(deliveryExceptionEvidenceSchema(currency)).max(10),
      kitchen: z
        .object({
          state: z.literal('sent'),
          batchId: uuidSchema,
          sentQuantity: z.number().int().positive().max(2147483647),
          lines: z
            .array(
              z
                .object({
                  lineId: uuidSchema,
                  itemId: uuidSchema.nullable(),
                  submittedQuantity: z.number().int().positive().max(2147483647),
                })
                .strict(),
            )
            .min(1)
            .max(1000),
        })
        .strict(),
      confirmedAt: isoDateTime,
      submittedAt: isoDateTime,
      outcome: z.literal('CONFIRMED'),
    })
    .strict()
    .superRefine((confirmation, ctx) => {
      if (confirmation.draftKey !== confirmation.clientOrderId) {
        ctx.addIssue({
          code: 'custom',
          path: ['draftKey'],
          message: 'The draft key and client order id must be the same identity',
        })
      }
      const seenLines = new Set<string>()
      let total = 0
      confirmation.kitchen.lines.forEach((line, index) => {
        if (seenLines.has(line.lineId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['kitchen', 'lines', index, 'lineId'],
            message: 'Submitted line identities must be unique',
          })
        }
        seenLines.add(line.lineId)
        total += line.submittedQuantity
      })
      if (total !== confirmation.kitchen.sentQuantity) {
        ctx.addIssue({
          code: 'custom',
          path: ['kitchen', 'sentQuantity'],
          message: 'Sent quantity must equal the sum of submitted line quantities',
        })
      }
      if (Date.parse(confirmation.confirmedAt) < Date.parse(confirmation.submittedAt)) {
        ctx.addIssue({
          code: 'custom',
          path: ['confirmedAt'],
          message: 'Confirmation cannot precede kitchen submission',
        })
      }
    })
}

/** Successful reconnect outcome (plan §8.6). */
export function deliveryConfirmedOutcomeSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  const isoDateTime = z.iso.datetime({ message: 'Invalid datetime format' })
  return z
    .object({
      outcome: z.literal('CONFIRMED'),
      clientOrderId: uuidSchema,
      orderId: uuidSchema,
      orderNo: requiredText(50, 'Order number is required'),
      currency: z.literal(currency),
      deliveryFee: amount,
      amountDue: amount,
      acceptedAt: isoDateTime,
      updatedAt: isoDateTime,
      kitchen: z
        .object({
          state: z.literal('sent'),
          batchId: uuidSchema,
          sentQuantity: z.number().int().positive().max(2147483647),
        })
        .strict(),
    })
    .strict()
}

/** Commercial review outcome of a reconnect attempt (plan §8.6). */
export function deliveryFeeChangedOutcomeSchema(currency: string) {
  const amount = strictDeliveryAmountSchema(currency)
  return z
    .object({
      outcome: z.literal('FEE_CHANGED'),
      previousFee: amount.nullable(),
      deliveryFee: amount.nullable(),
      previousTotal: amount.nullable(),
      amountDue: amount.nullable(),
      currency: z.literal(currency),
      changedComponents: z.array(requiredText(100)).min(1).max(32),
      quoteFingerprint: z.string().trim().min(1).max(512),
    })
    .strict()
}

/** Domain refusal outcome of a reconnect attempt (plan §8.6). */
export const deliveryRejectedOutcomeSchema = z
  .object({
    outcome: z.literal('REJECTED'),
    code: z.enum(DELIVERY_REFUSAL_CODES),
    cutoffLocal: clockSchema.nullable().optional(),
    closingLocal: clockSchema.nullable().optional(),
    timeZone: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .strict()

export function deliveryConfirmationOutcomeSchema(currency: string) {
  return z.discriminatedUnion('outcome', [
    deliveryConfirmedOutcomeSchema(currency),
    deliveryFeeChangedOutcomeSchema(currency),
    deliveryRejectedOutcomeSchema,
  ])
}
