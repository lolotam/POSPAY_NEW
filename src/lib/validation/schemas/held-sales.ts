import { z } from 'zod'
import { uuidSchema, optionalUuid, currencyAmountSchema, performersSchema } from './common'

// ==================== HELD SALES ====================

// GET /api/held-sales
export const heldSalesListSchema = z.object({
  includeExpired: z.string().optional().transform(v => v === 'true'),
})

// POST /api/held-sales
export const createHeldSaleSchema = z.object({
  restaurantOrderId: z.never().optional(),
  restaurantBillPartId: z.never().optional(),
  allocationDigest: z.never().optional(),
  customerId: optionalUuid,
  vehicleId: optionalUuid,
  cartItems: z.array(z.object({
    restaurantOrderItemId: z.never().optional(),
    restaurantBillPartLineId: z.never().optional(),
    quantityShare: z.never().optional(),
    itemId: uuidSchema,
    name: z.string().max(255),
    quantity: z.coerce.number().positive('Quantity must be greater than zero'),
    unitPrice: currencyAmountSchema,
    total: currencyAmountSchema,
    // Station 4.3: the hold keeps the performers of its lines, and the sale
    // that consumes the hold checks them again.
    performers: performersSchema,
  })).min(1, 'Cart items are required').max(500),
  subtotal: currencyAmountSchema.default('0'),
  notes: z.string().max(5000).nullish(),
  customerName: z.string().max(255).nullish(),
  vehiclePlate: z.string().max(100).nullish(),
  vehicleDescription: z.string().max(500).nullish(),
  warehouseId: optionalUuid,
  // Station 1.8: the shift the hold was taken in. An omitted field keeps the
  // stored one, a bound shift can neither be rebound nor cleared (K7).
  posOpeningEntryId: optionalUuid,
  expirationHours: z.coerce.number().min(0.01).max(168, 'Maximum 168 hours (7 days)').optional(),
  // R2: the revision of the hold that is updated: the moment it expires. Every re-hold
  // renews it, so a re-hold of a hold that another cashier changed in the meantime is
  // refused (station 1.10, R2). A new hold has no revision.
  heldSaleRevision: z.iso.datetime().optional(),
})
