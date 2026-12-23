import { z } from 'zod'
import { paginationSchema, uuidSchema } from './common'

// ==================== WASTE LOG ====================

// GET /api/waste-log
export const wasteLogListSchema = paginationSchema.extend({
  search: z.string().max(200).optional().default(''),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
})

// POST /api/waste-log
// Station 6.1: the UOM selection fields are validated lightly and resolved by
// resolveConsumptionLineSnapshot, which owns the stable refusal contract for
// them (UOM_REFERENCE_INVALID, UOM_FACTOR_MISMATCH, UOM_QTY_INVALID, ...).
// The quantity stays a raw string or number, so an exact decimal is never
// narrowed to a float before the base conversion. Omitting unit resolves to
// the item's active base unit, so there is no default any more.
export const createWasteLogSchema = z.object({
  itemId: uuidSchema,
  quantity: z.union([z.string().trim().min(1), z.number()]),
  unit: z.string().max(50).nullish(),
  reason: z.string().trim().min(1, 'Reason is required').max(500),
  notes: z.string().max(5000).nullish(),
  // Lightly validated on purpose: "" and a malformed uuid must reach
  // resolveConsumptionLineSnapshot so it refuses with UOM_REFERENCE_INVALID,
  // and 0 / negative / fractional unitVersion must reach it so it refuses
  // with UOM_SNAPSHOT_INVALID (review round 1, M7).
  itemUnitId: z.string().max(100).nullish(),
  conversionFactor: z.union([z.string().trim().min(1).max(40), z.number()]).nullish(),
  baseQuantity: z.union([z.string().trim().min(1).max(40), z.number()]).nullish(),
  unitVersion: z.number().nullish(),
  uomContractVersion: z
    .union([z.string().trim().min(1).max(10), z.number().int().transform(String)])
    .nullish(),
})

// ==================== REFUNDS ====================

// GET /api/refunds
export const refundsListSchema = paginationSchema.extend({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  saleId: z.string().uuid().optional(),
})
