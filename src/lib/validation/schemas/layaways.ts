import { z } from 'zod'
import { uuidSchema, optionalUuid, paginatedSearchSchema, recordablePaymentMethodSchema } from './common'

// GET /api/layaways
export const layawaysListSchema = paginatedSearchSchema.extend({
  status: z.enum(['active', 'fully_paid', 'completed', 'cancelled', 'forfeited', 'all']).optional(),
  customerId: z.string().uuid().optional(),
})

// A quantity or an amount as exact decimal text, or as a finite number. Text
// stays text, so a decimal like "8.400" is never rounded through a float before
// the route reads it with the money module.
const decimalInputSchema = (options: { positive?: boolean; message: string }) =>
  z.union([z.number(), z.string()]).superRefine((value, ctx) => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || (options.positive ? value <= 0 : value < 0)) {
        ctx.addIssue({ code: 'custom', message: options.message })
      }
      return
    }
    if (!/^\+?\d+(?:\.\d+)?$/.test(value)) {
      ctx.addIssue({ code: 'custom', message: options.message })
      return
    }
    if (options.positive && /^\+?0+(?:\.0+)?$/.test(value)) {
      ctx.addIssue({ code: 'custom', message: options.message })
    }
  })

const layawayUomSelection = {
  itemUnitId: z.unknown().optional(),
  unitVersion: z.unknown().optional(),
  conversionFactor: z.unknown().optional(),
  baseQuantity: z.unknown().optional(),
  unitCode: z.unknown().optional(),
  baseUnitCode: z.unknown().optional(),
  quantityIncrement: z.unknown().optional(),
  pricingBaseAmount: z.unknown().optional(),
  measuredQuantity: z.unknown().optional(),
  measurementUnitCode: z.unknown().optional(),
}

const layawayItemSchema = z.object({
  ...layawayUomSelection,
  itemId: optionalUuid,
  itemName: z.string().max(255),
  quantity: decimalInputSchema({ positive: true, message: 'Quantity must be greater than zero' }),
  unitPrice: decimalInputSchema({ message: 'Unit price cannot be negative' }),
})

// POST /api/layaways
export const createLayawaySchema = z.object({
  uomContractVersion: z.unknown().optional(),
  customerId: uuidSchema,
  items: z.array(layawayItemSchema).min(1, 'At least one item is required').max(500),
  depositAmount: decimalInputSchema({ message: 'Amount cannot be negative' }).optional(),
  taxAmount: decimalInputSchema({ message: 'Amount cannot be negative' }).default(0),
  dueDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
})

// PUT /api/layaways/[id]
export const updateLayawaySchema = z.object({
  dueDate: z.string().nullish(),
  notes: z.string().max(2000).nullish(),
  status: z.enum(['active', 'completed', 'cancelled', 'forfeited']).optional(),
  cancellationReason: z.string().max(1000).optional(),
  expectedUpdatedAt: z.string().optional(),
  // The money of a cancelled layaway goes back to the credit of the customer
  // and to nowhere else (owner decision C of 2026-12-11). The fields below
  // are read by the route only to refuse them: a request that asks for a
  // payout is refused with a code, in both languages.
  refundToCredit: z.boolean().optional(),
  refundAmount: z.coerce.number().min(0).optional(),
  refundMethod: z.string().max(50).optional(),
})

// POST /api/layaways/[id]/payments
export const layawayPaymentSchema = z.object({
  amount: z.coerce.number().positive('Payment amount must be greater than zero'),
  paymentMethod: recordablePaymentMethodSchema.default('cash'),
  reference: z.string().max(500).optional(),
})

// POST /api/layaways/[id]/complete
export const layawayCompleteSchema = z.object({
  warehouseId: optionalUuid,
})

// POST /api/layaways/[id]/forfeit
export const layawayForfeitSchema = z.object({
  refundPercentage: z.coerce.number().min(0).max(100).default(0),
  refundAmount: z.coerce.number().min(0).optional(),
  refundToCredit: z.boolean().default(true),
  // The method the money is paid back with. The money of a forfeited layaway
  // goes back to the credit of the customer, so a method of a payout is
  // refused with a code (owner decision C of 2026-12-11).
  refundMethod: z.string().max(50).optional(),
  reason: z.string().max(1000).optional(),
})
