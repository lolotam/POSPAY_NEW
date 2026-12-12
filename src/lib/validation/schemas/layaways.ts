import { z } from 'zod'
import { uuidSchema, optionalUuid, paginatedSearchSchema, recordablePaymentMethodSchema } from './common'

// GET /api/layaways
export const layawaysListSchema = paginatedSearchSchema.extend({
  status: z.enum(['active', 'completed', 'cancelled', 'forfeited', 'all']).optional(),
  customerId: z.string().uuid().optional(),
})

/**
 * A money amount of a request (station layaway-cash, R02/P8).
 *
 * The shape is checked on the raw body by `findInvalidMoneyInput` before the
 * schema sees it; the schema keeps the value as it arrived, so an amount stays
 * decimal text end to end and is never turned into a number here.
 */
const moneyAmount = z.union([z.number(), z.string()])

const layawayItemSchema = z.object({
  itemId: optionalUuid,
  itemName: z.string().max(255),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unitPrice: moneyAmount,
})

// POST /api/layaways
export const createLayawaySchema = z.object({
  customerId: uuidSchema,
  items: z.array(layawayItemSchema).min(1, 'At least one item is required').max(500),
  depositAmount: moneyAmount.optional(),
  taxAmount: moneyAmount.default('0'),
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
})

// POST /api/layaways/[id]/payments
export const layawayPaymentSchema = z.object({
  amount: moneyAmount,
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
  refundAmount: moneyAmount.optional(),
  refundToCredit: z.boolean().default(true),
  reason: z.string().max(1000).optional(),
})
