import { z } from 'zod'
import {
  emailSchema, passwordSchema, userRoleSchema, businessTypeSchema,
  optimisticLockSchema, uuidSchema, isoDateTimeSchema,
} from './common'
import { MAX_COPIES, MAX_MARGIN, PAPER_SIZES, type PaperSize } from '@/lib/print/types'

// PUT /api/users/[id]
export const updateUserSchema = z.object({
  fullName: z.string().trim().min(1).max(255).optional(),
  email: emailSchema.optional(),
  role: userRoleSchema.optional(),
  isActive: z.boolean().optional(),
  password: passwordSchema.optional(),
}).merge(optimisticLockSchema)

// POST /api/users (invite or add user)
export const createInviteSchema = z.object({
  email: emailSchema,
  role: userRoleSchema,
  fullName: z.string().trim().max(255).optional(),
  warehouseIds: z.array(z.string().uuid()).optional(),
})

// PUT /api/tenant
export const updateTenantSchema = z.object({
  salonWamdMobile: z.string().regex(/^\+965[0-9]{8}$(?![\s\S])/).nullable().optional(),
  businessType: businessTypeSchema.optional(),
  timezone: z.string().max(100).optional(),
  aiEnabled: z.boolean().optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  taxInclusive: z.boolean().optional(),
})

// PUT /api/print-settings
const paperSizeValues = Object.keys(PAPER_SIZES) as [PaperSize, ...PaperSize[]]

const marginsSchema = z.object({
  top: z.coerce.number().min(0).max(MAX_MARGIN).optional(),
  right: z.coerce.number().min(0).max(MAX_MARGIN).optional(),
  bottom: z.coerce.number().min(0).max(MAX_MARGIN).optional(),
  left: z.coerce.number().min(0).max(MAX_MARGIN).optional(),
})

const watermarkSchema = z.object({
  text: z.string().max(100),
  opacity: z.coerce.number().min(0).max(1),
  rotation: z.coerce.number().min(-360).max(360),
})

const printDocSettingsSchema = z.object({
  paperSize: z.enum(paperSizeValues).optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  copies: z.coerce.number().int().min(1).max(MAX_COPIES).optional(),
  margins: marginsSchema.optional(),
  showHeader: z.boolean().optional(),
  showFooter: z.boolean().optional(),
  showLogo: z.boolean().optional(),
  watermark: watermarkSchema.nullable().optional(),
}).optional()

export const updatePrintSettingsSchema = z.object({
  receipt: printDocSettingsSchema,
  work_order: printDocSettingsSchema,
  estimate: printDocSettingsSchema,
  invoice: printDocSettingsSchema,
  purchase_order: printDocSettingsSchema,
  purchase_invoice: printDocSettingsSchema,
  stock_transfer: printDocSettingsSchema,
  sales_order: printDocSettingsSchema,
  expectedUpdatedAt: z.union([z.string().datetime(), z.literal('none')]).optional(),
})

// PUT /api/sms-settings
export const updateSmsSettingsSchema = z.object({
  isEnabled: z.boolean().optional(),
  genericApiUrl: z.string().max(500).optional(),
  genericMethod: z.enum(['POST', 'GET']).optional(),
  genericMessageParam: z.string().max(50).default('text'),
  genericRecipientParam: z.string().max(50).default('to'),
  genericStaticParams: z.array(z.object({
    key: z.string().max(100),
    value: z.string().max(500),
  })).optional(),
  dailyLimit: z.coerce.number().int().min(1).max(10000).default(500),
  monthlyLimit: z.coerce.number().int().min(1).max(100000).default(10000),
})

// POST /api/sms-settings/test
export const testSmsSchema = z.object({
  action: z.literal('send_test'),
  testPhone: z.string().min(7).max(20),
})

// PUT /api/users/[id]/scope (station 1.9)
//
// The scope of a person: the mode ('company' sees every branch, 'scoped' sees
// only the branches of the grants) and the grants themselves. An activity
// grant covers every branch of that activity, a branch grant covers that
// branch, and the effective set is the union of both.
//
// The schema is strict: a key that is not named here is refused, so a client
// cannot set the scope of a person with a field the server does not know.
export const updateUserScopeSchema = z.object({
  accessMode: z.enum(['company', 'scoped']),
  activityIds: z.array(uuidSchema).max(100).default([]),
  branchIds: z.array(uuidSchema).max(500).default([]),
  expectedUpdatedAt: isoDateTimeSchema.optional(),
}).strict()

// PUT /api/users/[id]/warehouses
export const updateUserWarehousesSchema = z.object({
  warehouseIds: z.array(z.string().uuid()).min(0),
})

// GET /api/activity-logs
export const activityLogsListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  entityType: z.string().max(50).optional(),
  action: z.string().max(200).optional(), // Comma-separated
  userId: z.string().uuid().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
})
