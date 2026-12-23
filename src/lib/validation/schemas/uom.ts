import { z } from 'zod'
import {
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
} from '@/lib/uom/decimal'
import { parseCommercialUomRequest, parseCommercialUomRequestWithClient } from '@/lib/uom/resolve'

export { parseCommercialUomRequest, parseCommercialUomRequestWithClient }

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

const sellingPriceSchema = z
  .string()
  .superRefine((value, ctx) => {
    try {
      parseExactDecimal(value, {
        allowNegative: false,
        allowZero: true,
        maxIntegerDigits: 11,
        maxScale: 3,
      })
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid selling price' })
    }
  })
  .nullable()
  .optional()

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
  isBase: z.boolean().optional().default(false),
  allowPurchase: z.boolean(),
  allowSale: z.boolean(),
  allowConsumption: z.boolean(),
  isDefaultPurchase: z.boolean().optional().default(false),
  isDefaultSale: z.boolean().optional().default(false),
  sellingPrice: sellingPriceSchema,
  barcode: z.string().max(100).nullable().optional(),
  isActive: z.boolean().optional().default(true),
  version: z.number().int().positive().optional(),
}).superRefine((mapping, ctx) => {
  // FR-009: purchase and sale inputs accept at most 0.001 precision. A step of
  // 0.0001 is valid only when the mapping is consumption-only.
  if (!mapping.allowPurchase && !mapping.allowSale) return
  try {
    const increment = parseQuantityIncrement(mapping.quantityIncrement)
    if (increment.scaled4 % BigInt(10) !== BigInt(0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantityIncrement'],
        message: 'Purchase and sale increments must be a multiple of 0.001',
      })
    }
  } catch {
    // The field-level refine already reports an unparseable increment.
  }
})

export const itemUnitsConfigurationSchema = z.object({
  itemId: z.string().uuid(),
  requiresWholeQuantity: z.boolean().optional(),
  mappings: z.array(itemUnitMappingInputSchema).min(1),
})

/**
 * Envelope check for the commercial UOM contract. This schema is deliberately
 * synchronous and DB-free: callers must pass the parsed object to
 * parseCommercialUomRequestWithClient so explicit mapping references are validated
 * against the tenant before the missing-root-marker refusal.
 */
/** Permissive request envelope of the vocabulary writes; the service validates each value with stable UOM codes. */
export const unitVocabularyRequestSchema = z.object({
  code: z.unknown().optional(),
  nameEn: z.unknown().optional(),
  nameAr: z.unknown().optional(),
  isActive: z.unknown().optional(),
})

/** Permissive request envelope of the item unit configuration write; mappings keep their own keys. */
export const itemUnitsConfigurationRequestSchema = z.object({
  requiresWholeQuantity: z.unknown().optional(),
  mappings: z.unknown().optional(),
})

export const commercialUomContractSchema = z.custom<Record<string, unknown>>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
  'The request body must be an object',
)

export const uomIdentifierFieldSchema = z.union([
  z.string().uuid(),
  z.null(),
]).optional()
