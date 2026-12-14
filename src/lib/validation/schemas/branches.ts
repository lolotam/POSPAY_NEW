import { kitchenOutputs } from '@/lib/print/output-mode'
import { z } from 'zod'
import { businessTypeSchema, uuidSchema } from './common'

// ==================== ACTIVITIES ====================

/** GET /api/activities */
export const activitiesListSchema = z
  .object({
    includeInactive: z
      .string()
      .optional()
      .transform((value) => value === 'true'),
  })
  .strict()

/** POST /api/activities */
export const createActivitySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(255),
    nameAr: z.string().trim().max(255).nullish(),
    businessType: businessTypeSchema,
  })
  .strict()

/**
 * PATCH /api/activities/[id]
 *
 * Either the editable fields or exactly one explicit action. The business type
 * of an existing activity stays fixed.
 */
export const updateActivitySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(255).optional(),
    nameAr: z.string().trim().max(255).nullish(),
    makeDefault: z.literal(true).optional(),
    deactivate: z.literal(true).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.makeDefault && data.deactivate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Choose one action: make default or deactivate',
      })
    }
    const hasAction = Boolean(data.makeDefault || data.deactivate)
    const hasField = data.name !== undefined || data.nameAr !== undefined
    if (hasAction && hasField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'An action cannot be combined with a field change',
      })
    }
    if (!hasAction && !hasField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Nothing to update',
      })
    }
  })

// ==================== BRANCHES ====================

/** GET /api/branches */
export const branchesListSchema = z
  .object({
    includeInactive: z
      .string()
      .optional()
      .transform((value) => value === 'true'),
  })
  .strict()

/**
 * The code of a branch is trimmed, uppercased and at most 20 characters.
 *
 * The length is checked on the stored value: uppercasing can make a code
 * longer (20 times "ss" becomes 40 characters), and the column is a
 * varchar(20).
 */
const branchCodeSchema = z
  .string()
  .trim()
  .min(1, 'Code is required')
  .transform((value) => value.toUpperCase())
  .refine((value) => value.length <= 20, {
    message: 'Code must be 20 characters or less',
  })

/** POST /api/branches */
export const createBranchSchema = z
  .object({
    activityId: uuidSchema,
    name: z.string().trim().min(1, 'Name is required').max(255),
    nameAr: z.string().trim().max(255).nullish(),
    code: branchCodeSchema,
    address: z.string().trim().max(500).nullish(),
    phone: z.string().trim().max(50).nullish(),
    timezone: z.string().trim().max(100).nullish(),
  })
  .strict()

/**
 * PATCH /api/branches/[id]
 *
 * Either the creation fields or exactly one explicit action.
 */
export const updateBranchSchema = z
  .object({
    kitchenOutput: z.enum(kitchenOutputs).optional(),
    activityId: uuidSchema.optional(),
    name: z.string().trim().min(1, 'Name is required').max(255).optional(),
    nameAr: z.string().trim().max(255).nullish(),
    code: branchCodeSchema.optional(),
    address: z.string().trim().max(500).nullish(),
    phone: z.string().trim().max(50).nullish(),
    timezone: z.string().trim().max(100).nullish(),
    makeDefault: z.literal(true).optional(),
    deactivate: z.literal(true).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.makeDefault && data.deactivate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Choose one action: make default or deactivate',
      })
    }
    const hasAction = Boolean(data.makeDefault || data.deactivate)
    const hasField =
      data.kitchenOutput !== undefined ||
      data.activityId !== undefined ||
      data.name !== undefined ||
      data.nameAr !== undefined ||
      data.code !== undefined ||
      data.address !== undefined ||
      data.phone !== undefined ||
      data.timezone !== undefined
    if (hasAction && hasField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'An action cannot be combined with a field change',
      })
    }
    if (!hasAction && !hasField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Nothing to update',
      })
    }
  })

// ==================== ASSIGNMENTS ====================

/** PATCH /api/branches/[id]/assignments */
export const branchAssignmentsSchema = z
  .object({
    // The ids are lowercased before the duplicate check and before they are
    // compared with the rows of the tenant, so the same id written in two
    // ways is one row.
    warehouseIds: z
      .array(uuidSchema)
      .max(500)
      .optional()
      .default([])
      .transform((ids) => ids.map((id) => id.toLowerCase())),
    posProfileIds: z
      .array(uuidSchema)
      .max(500)
      .optional()
      .default([])
      .transform((ids) => ids.map((id) => id.toLowerCase())),
  })
  .strict()
  .superRefine((data, ctx) => {
    const warehouseIds = data.warehouseIds ?? []
    const posProfileIds = data.posProfileIds ?? []
    if (new Set(warehouseIds).size !== warehouseIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['warehouseIds'],
        message: 'Duplicate warehouse ids are not allowed',
      })
    }
    if (new Set(posProfileIds).size !== posProfileIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['posProfileIds'],
        message: 'Duplicate register ids are not allowed',
      })
    }
    if (warehouseIds.length === 0 && posProfileIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select at least one stock location or register',
      })
    }
  })
