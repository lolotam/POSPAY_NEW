import { z } from 'zod'
import {
  parseConversionFactor,
  parseQuantityIncrement,
} from '@/lib/uom/decimal'
import { parseCommercialUomRequest } from '@/lib/uom/resolve'

export { parseCommercialUomRequest }

export function normalizeUnitCode(value: string): string {
  return value.trim().toLowerCase()
}

/** A strict decimal string checked by the exact parser before any coercion. */
function decimalText(parse: (value: string) => unknown) {
  return z.string().superRefine((value, ctx) => {
    try {
      parse(value)
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid decimal value' })
    }
  })
}

export const unitVocabularyInputSchema = z.object({
  code: z.string().min(1).max(50).refine((value) => value.trim().length > 0, 'Code is required'),
  nameEn: z.string().min(1).max(100).refine((value) => value.trim().length > 0, 'English name is required'),
  nameAr: z.string().min(1).max(100).refine((value) => value.trim().length > 0, 'Arabic name is required'),
  isActive: z.boolean().optional().default(true),
})

export const itemUnitMappingInputSchema = z.object({
  id: z.string().uuid().optional(),
  unitId: z.string().uuid(),
  conversionFactor: decimalText((value) => parseConversionFactor(value)),
  quantityIncrement: decimalText((value) => parseQuantityIncrement(value)),
  allowPurchase: z.boolean(),
  allowSale: z.boolean(),
  allowConsumption: z.boolean(),
  isDefaultPurchase: z.boolean().optional().default(false),
  isDefaultSale: z.boolean().optional().default(false),
  sellingPrice: z.string().nullable().optional(),
  barcode: z.string().max(100).nullable().optional(),
  isActive: z.boolean().optional().default(true),
  version: z.number().int().positive().optional(),
})

export const itemUnitsConfigurationSchema = z.object({
  itemId: z.string().uuid(),
  requiresWholeQuantity: z.boolean().optional(),
  units: z.array(itemUnitMappingInputSchema).min(1),
})

/** The root v1 contract as a Zod schema; parsing runs before null/blank preprocessing. */
export const commercialUomContractSchema = z.custom<Record<string, unknown>>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
  'The request body must be an object',
).transform((value) => parseCommercialUomRequest(value))

export const uomIdentifierFieldSchema = z.union([
  z.string().uuid(),
  z.null(),
]).optional()
