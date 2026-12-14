import { z } from 'zod'
import { uuidSchema, optionalUuid, paginatedSearchSchema, recordablePaymentMethodSchema } from './common'

// GET /api/layaways
export const layawaysListSchema = paginatedSearchSchema.extend({
  status: z.enum(['active', 'fully_paid', 'completed', 'cancelled', 'forfeited', 'all']).optional(),
  customerId: z.string().uuid().optional(),
})

const layawayItemSchema = z.object({
  itemId: optionalUuid,
  itemName: z.string().max(255),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unitPrice: z.coerce.number().min(0, 'Unit price cannot be negative'),
})

// POST /api/layaways
export const createLayawaySchema = z.object({
  customerId: uuidSchema,
  items: z.array(layawayItemSchema).min(1, 'At least one item is required').max(500),
  depositAmount: z.coerce.number().min(0).optional(),
  taxAmount: z.coerce.number().min(0).default(0),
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
