import { z } from 'zod'
import {
  uuidSchema, optionalUuid, paginatedSearchSchema, paginationSchema,
  commissionStatusSchema, payoutStatusSchema,
  dateStringSchema, effectiveFromDateSchema,
} from './common'

// ==================== COMMISSIONS ====================

// GET /api/commissions
export const commissionsListSchema = paginatedSearchSchema.extend({
  userId: z.string().uuid().optional(),
  status: commissionStatusSchema.optional(),
  saleId: z.string().uuid().optional(),
  workOrderId: z.string().uuid().optional(),
  dateFrom: dateStringSchema.optional(),
  dateTo: dateStringSchema.optional(),
  unpaidOnly: z.string().optional().transform(v => v === 'true'),
})

// ==================== COMMISSION CALCULATE ====================

// POST /api/commissions/calculate
export const calculateCommissionSchema = z.object({
  userId: uuidSchema,
  saleId: optionalUuid,
  workOrderId: optionalUuid,
}).refine(
  (data) => data.saleId || data.workOrderId,
  { message: 'Either saleId or workOrderId is required', path: ['saleId'] }
)

// ==================== COMMISSION RATES ====================

// GET /api/commission-rates
export const commissionRatesListSchema = paginatedSearchSchema.omit({ search: true }).extend({
  userId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  activeOnly: z.string().optional().transform(v => v === 'true'),
})

// POST /api/commission-rates
export const createCommissionRateSchema = z.object({
  userId: optionalUuid,
  serviceTypeId: optionalUuid,
  categoryId: optionalUuid,
  rate: z.coerce.number().min(0, 'Rate must be a positive number'),
  rateType: z.enum(['percentage', 'fixed']).default('percentage'),
}).refine(
  (data) => {
    if (data.rateType === 'percentage' && data.rate > 100) {
      return false
    }
    return true
  },
  { message: 'Percentage rate cannot exceed 100%', path: ['rate'] }
)

// ==================== COMMISSION PAYOUTS ====================

// GET /api/commission-payouts
export const commissionPayoutsListSchema = paginatedSearchSchema.extend({
  userId: z.string().uuid().optional(),
  status: payoutStatusSchema.optional(),
  dateFrom: dateStringSchema.optional(),
  dateTo: dateStringSchema.optional(),
})

// POST /api/commission-payouts
export const createCommissionPayoutSchema = z.object({
  userId: uuidSchema,
  periodStart: dateStringSchema,
  periodEnd: dateStringSchema,
  notes: z.string().trim().max(5000).nullish(),
}).refine(
  (data) => data.periodStart <= data.periodEnd,
  { message: 'periodStart cannot be after periodEnd', path: ['periodEnd'] }
)

// ==================== DETAIL / ACTION SCHEMAS ====================

// PUT /api/commissions/[id]
export const updateCommissionSchema = z.object({
  status: z.enum(['approved', 'cancelled']),
})

// PUT /api/commission-rates/[id]
export const updateCommissionRateSchema = z.object({
  userId: optionalUuid,
  serviceTypeId: optionalUuid,
  categoryId: optionalUuid,
  rate: z.coerce.number().min(0, 'Rate must be a positive number').optional(),
  rateType: z.enum(['percentage', 'fixed']).optional(),
  isActive: z.boolean().optional(),
})

// GET /api/commission-rates/matrix
export const commissionRateMatrixGetSchema = z.object({
  userId: uuidSchema,
})

// PUT /api/commission-rates/matrix
const matrixRateEntrySchema = z.object({
  categoryId: optionalUuid,
  serviceTypeId: optionalUuid,
  rate: z.coerce.number().nullable(),
  rateType: z.enum(['percentage', 'fixed']).default('percentage'),
})
export const commissionRateMatrixUpdateSchema = z.object({
  userId: uuidSchema,
  rates: z.array(matrixRateEntrySchema).min(1, 'At least one rate entry is required').max(100),
})

// PUT /api/commission-payouts/[id]
export const updateCommissionPayoutSchema = z.object({
  status: payoutStatusSchema.optional(),
  // Station R36 (fix round 4, P2): the method of payment is kept as it
  // was sent. The key of a mode of payment belongs to the company (a company
  // that names its mode of payment "DirectDeposit" keeps that key), so the
  // method is never folded into another one.
  //
  // ONLY the check of KNET is case-insensitive (isKnet, in
  // src/lib/accounting/knet-method.ts): a method written "KNET" is the method
  // of the bank, whatever the case it was written in.
  paymentMethod: z.string().trim().max(50).optional(),
  paymentReference: z.string().max(255).optional(),
  notes: z.string().trim().max(5000).nullish(),
})

// ==================== SALON COMMISSION PLANS (station 4.4) ====================

// The rules of the staff of a salon: the plans, the versions of a plan and the
// overrides of a service. The body of a plan is the shape the engine
// validates (src/lib/commissions/engine/plan-wire.ts), so the schema of the
// body here and the validator of the engine agree on the same combinations.

/**
 * A money amount as the engine reads it: a decimal text with at most three
 * decimals and at most eleven whole digits, so it always fits numeric(14,3).
 */
const planMoneyTextSchema = z
  .string()
  .trim()
  .regex(
    /^\d{1,11}(\.\d{1,3})?$/,
    'Amount must be a decimal number with at most three decimals',
  )

/**
 * The calculation of a component or of a tier step: a percentage in basis
 * points or a fixed amount in the minor units of the engine. The value of the
 * kind is required: a calculation without a value would be a silent zero.
 */
const planCalcSchema = z
  .object({
    kind: z.enum(['PCT', 'FIXED']),
    bps: z.coerce.number().int().min(0).max(10000).optional(),
    amount: planMoneyTextSchema.optional(),
  })
  .refine(
    (calc) =>
      calc.kind === 'PCT'
        ? calc.bps !== undefined && calc.amount === undefined
        : calc.amount !== undefined && calc.bps === undefined,
    {
      message:
        'A percentage is required: a PCT calculation carries a percentage in bps, and a FIXED calculation carries an amount',
      path: ['kind'],
    },
  )

/**
 * The bound of a tier step. The kind of the bound decides the shape of its
 * value: an amount is a money text, a number of sessions is a count.
 */
const planThresholdSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('AMOUNT'), value: planMoneyTextSchema }),
  z.object({ kind: z.literal('SESSIONS'), value: z.coerce.number().int().min(0) }),
  z.object({
    kind: z.literal('SALARY_MULTIPLE'),
    value: z
      .string()
      .trim()
      .regex(
        /^\d{1,9}(\.\d{1,2})?$/,
        'A salary multiplier is a positive number with at most two decimals',
      ),
  }),
])

/** A component of the plan: the base and the package sale. */
const planComponentSchema = z
  .object({
    enabled: z.boolean(),
    calc: planCalcSchema.optional(),
  })
  .refine((component) => !component.enabled || component.calc !== undefined, {
    message: 'A component that is enabled needs a calculation',
    path: ['calc'],
  })

/**
 * The tiers of the plan: the bands of a period.
 *
 * The tiers are read only when they are on: a plan whose tiers are off
 * carries no bands, so there is nothing to shape. The schema reads them the
 * same way as the rules and as the columns do: the mode, the accumulator and
 * the steps belong to the tiers that are on, and a tier that is off either
 * drops its configuration or keeps all of it.
 *
 * The whole mode of 4.4 (one band, from zero, measured by the amount, in
 * percent) is not decided here: it belongs to the rules of the API
 * (wholeTiersAreSingleBand in src/lib/commissions/rules.ts) and to the
 * columns (the whole_shape_check of commission_plans and of
 * commission_plan_versions), and both read the tiers only when they are on.
 * A body that breaks that shape is refused with the stable code of the
 * rules, and not with a message of the schema.
 */
const planTiersSchema = z
  .object({
    enabled: z.boolean(),
    mode: z.enum(['MARGINAL', 'WHOLE']).optional(),
    accumulator: z.enum(['AMOUNT', 'SESSIONS']).optional(),
    steps: z.array(z.object({ from: planThresholdSchema, calc: planCalcSchema })).optional(),
  })
  .superRefine((tiers, ctx) => {
    const configured =
      tiers.mode !== undefined || tiers.accumulator !== undefined || tiers.steps !== undefined

    if (tiers.enabled) {
      if (tiers.mode === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'An enabled tier needs a mode', path: ['mode'] })
      }
      if (tiers.accumulator === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'An enabled tier needs an accumulator',
          path: ['accumulator'],
        })
      }
      if (!tiers.steps || tiers.steps.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'An enabled tier needs at least one step',
          path: ['steps'],
        })
      }
      return
    }

    if (
      configured &&
      (tiers.mode === undefined || tiers.accumulator === undefined || tiers.steps === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A tier carries its mode, its accumulator and its steps together',
        path: ['steps'],
      })
    }
  })

/**
 * The body of a plan, in the shape the engine validates.
 *
 * The three parts are objects, exactly as the columns check them: a part
 * that is a JSON null is not a part. The shape of the whole mode is the
 * decision of the rules of the API and of the columns, and both read the
 * tiers only when they are on.
 */
export const commissionPlanBodySchema = z.object({
  base: planComponentSchema,
  tiers: planTiersSchema,
  package_sale: planComponentSchema,
  // The lines the plan pays a commission on (station 4.5, decision A). A body
  // of station 4.4 carries none and means services; an explicit null and an
  // unknown value are not scopes, so the schema refuses them and the engine
  // refuses them again with its named code.
  commissionableLines: z.enum(['services', 'products', 'both']).optional(),
})

// GET /api/commission-plans
export const commissionPlansListSchema = paginatedSearchSchema.extend({
  isActive: z.enum(['true', 'false']).optional(),
})

// POST /api/commission-plans
export const createCommissionPlanSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(255),
  description: z.string().trim().max(2000).nullish(),
  plan: commissionPlanBodySchema,
  // The route reads the body with keepNulls, so that an explicit null scope of
  // the plan is refused instead of being stripped; isActive keeps the answer it
  // gave when a null was stripped (the route falls back to true).
  isActive: z.boolean().nullish(),
})

// PUT /api/commission-plans/[id]
export const updateCommissionPlanSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(255).optional(),
    description: z.string().trim().max(2000).nullish(),
    plan: commissionPlanBodySchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'There is nothing to update',
  })

// GET /api/commission-plans/[id]/versions
export const commissionPlanVersionsListSchema = paginationSchema.extend({
  userId: uuidSchema.optional(),
})

// POST /api/commission-plans/[id]/versions
export const createCommissionPlanVersionSchema = z.object({
  userId: uuidSchema,
  effectiveFrom: effectiveFromDateSchema,
  wholePeriod: z.boolean(),
})

// POST /api/commission-plans/[id]/versions/apply-all
export const applyCommissionPlanVersionSchema = z.object({
  effectiveFrom: effectiveFromDateSchema,
  wholePeriod: z.boolean(),
})

// GET /api/commission-service-overrides
export const commissionOverridesListSchema = paginationSchema.extend({
  userId: uuidSchema.optional(),
  serviceId: uuidSchema.optional(),
})

// POST /api/commission-service-overrides
export const createCommissionServiceOverrideSchema = z.object({
  userId: uuidSchema,
  serviceId: uuidSchema,
  ruleKind: z.enum(['FOLLOW_PLAN', 'ZERO', 'PCT', 'FIXED']),
  rulePctBps: z.coerce.number().int().min(0).max(10000).optional(),
  ruleFixedAmount: planMoneyTextSchema.optional(),
  effectiveFrom: effectiveFromDateSchema,
})
