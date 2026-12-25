import { z } from 'zod'
import { uuidSchema, optionalUuid, currencyAmountSchema, performersSchema } from './common'

const POSITIVE_DECIMAL_PATTERN = /^\d+(?:\.\d{1,12})?$/

const heldQuantitySchema = z.union([
  z.number().finite().positive('Quantity must be greater than zero'),
  z.string()
    .trim()
    .min(1, 'Quantity must be greater than zero')
    .refine((value) => {
      const n = Number(value)
      return Number.isFinite(n) && n > 0
    }, 'Quantity must be greater than zero'),
])

const UOM_LINE_METADATA_FIELDS = [
  'itemUnitId',
  'unitVersion',
  'conversionFactor',
  'baseQuantity',
  'measuredQuantity',
  'measurementUnitCode',
] as const

// ==================== HELD SALES ====================

// GET /api/held-sales
export const heldSalesListSchema = z.object({
  includeExpired: z.string().optional().transform(v => v === 'true'),
})

// POST /api/held-sales
export const createHeldSaleSchema = z.object({
  uomContractVersion: z.literal(1).optional(),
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
    quantity: heldQuantitySchema,
    unitPrice: currencyAmountSchema.optional(),
    total: currencyAmountSchema.optional(),
    itemUnitId: uuidSchema.optional(),
    unitVersion: z.number().int().positive().optional(),
    conversionFactor: z.string().max(40).optional(),
    baseQuantity: z.string().max(40).optional(),
    measuredQuantity: z.string().max(40).optional(),
    measurementUnitCode: z.string().trim().min(1).max(50).optional(),
    unitCode: z.never().optional(),
    baseUnitCode: z.never().optional(),
    quantityIncrement: z.never().optional(),
    pricingBaseAmount: z.never().optional(),
    // Station 4.3: the hold keeps the performers of its lines, and the sale
    // that consumes the hold checks them again.
    performers: performersSchema,
  })).min(1, 'Cart items are required').max(500),
  subtotal: currencyAmountSchema.optional(),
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
}).superRefine((data, ctx) => {
  const isVersioned = data.uomContractVersion === 1
  for (let index = 0; index < data.cartItems.length; index += 1) {
    const item = data.cartItems[index]
    if (isVersioned) {
      if (typeof item.quantity === 'string' && !POSITIVE_DECIMAL_PATTERN.test(item.quantity.trim())) {
        ctx.addIssue({
          code: 'custom',
          message: 'Quantity must be a positive decimal',
          path: ['cartItems', index, 'quantity'],
        })
      }
      if (item.itemUnitId === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'itemUnitId is required for structured held sales',
          path: ['cartItems', index, 'itemUnitId'],
        })
      }
      if (item.unitVersion === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'unitVersion is required for structured held sales',
          path: ['cartItems', index, 'unitVersion'],
        })
      }
    } else {
      if (item.unitPrice === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'unitPrice is required',
          path: ['cartItems', index, 'unitPrice'],
        })
      }
      if (item.total === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'total is required',
          path: ['cartItems', index, 'total'],
        })
      }
      for (const field of UOM_LINE_METADATA_FIELDS) {
        if (item[field] !== undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `${field} requires uomContractVersion: 1`,
            path: ['cartItems', index, field],
          })
        }
      }
    }
  }
})
