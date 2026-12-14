import { z } from 'zod'
import {
  optionalUuid, paginatedSearchSchema,
  shortTextSchema, letterHeadAlignmentSchema,
  userRoleSchema,
} from './common'
import { normalizeCategoryName } from '@/lib/setup/category-name'
import { isRealCalendarDate } from '@/lib/setup/fiscal-year'

// ==================== PRINT TEMPLATES ====================

// Reusable margins schema for print templates
const printTemplateMarginsSchema = z.object({
  top: z.coerce.number().min(0).max(100),
  right: z.coerce.number().min(0).max(100),
  bottom: z.coerce.number().min(0).max(100),
  left: z.coerce.number().min(0).max(100),
})

// GET /api/print-templates
export const printTemplatesListSchema = z.object({
  documentType: z.string().max(50).optional(),
})

// POST /api/print-templates
export const createPrintTemplateSchema = z.object({
  name: shortTextSchema,
  documentType: z.string().trim().min(1, 'Document type is required').max(50),
  letterHeadId: optionalUuid,
  paperSize: z.enum(['a4', 'a5', 'letter', 'legal', 'receipt']).default('a4'),
  orientation: z.enum(['portrait', 'landscape']).default('portrait'),
  margins: printTemplateMarginsSchema.optional(),
  showLogo: z.boolean().default(true),
  showHeader: z.boolean().default(true),
  showFooter: z.boolean().default(true),
  customCss: z.string().max(10000).nullish(),
  headerFields: z.array(z.string().max(100)).max(20).nullish(),
  bodyFields: z.array(z.string().max(100)).max(50).nullish(),
  footerFields: z.array(z.string().max(100)).max(20).nullish(),
  isDefault: z.boolean().default(false),
})

// PUT /api/print-templates/[id]
export const updatePrintTemplateSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  documentType: z.string().trim().max(50).optional(),
  letterHeadId: optionalUuid,
  paperSize: z.enum(['a4', 'a5', 'letter', 'legal', 'receipt']).optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  margins: printTemplateMarginsSchema.optional(),
  showLogo: z.boolean().optional(),
  showHeader: z.boolean().optional(),
  showFooter: z.boolean().optional(),
  customCss: z.string().max(10000).nullish(),
  headerFields: z.array(z.string().max(100)).max(20).nullish(),
  bodyFields: z.array(z.string().max(100)).max(50).nullish(),
  footerFields: z.array(z.string().max(100)).max(20).nullish(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
})

// ==================== LETTER HEADS ====================

// POST /api/letter-heads
export const createLetterHeadSchema = z.object({
  name: shortTextSchema,
  headerHtml: z.string().max(10000).nullish(),
  footerHtml: z.string().max(10000).nullish(),
  headerImage: z.string().max(2000).nullish(),
  footerImage: z.string().max(2000).nullish(),
  headerHeight: z.coerce.number().int().min(0).max(500).default(60),
  footerHeight: z.coerce.number().int().min(0).max(500).default(30),
  alignment: letterHeadAlignmentSchema.default('center'),
  isDefault: z.boolean().default(false),
})

// PUT /api/letter-heads/[id]
export const updateLetterHeadSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  headerHtml: z.string().max(10000).nullish(),
  footerHtml: z.string().max(10000).nullish(),
  headerImage: z.string().max(2000).nullish(),
  footerImage: z.string().max(2000).nullish(),
  headerHeight: z.coerce.number().int().min(0).max(500).optional(),
  footerHeight: z.coerce.number().int().min(0).max(500).optional(),
  alignment: letterHeadAlignmentSchema.optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
})

// ==================== NOTIFICATION TEMPLATES ====================

const notificationChannelSchema = z.enum(['sms', 'email', 'both'])

// GET /api/notification-templates
export const notificationTemplatesListSchema = paginatedSearchSchema.extend({
  channel: z.string().max(20).optional(),
})

// POST /api/notification-templates
export const createNotificationTemplateSchema = z.object({
  name: shortTextSchema,
  channel: notificationChannelSchema,
  triggerEvent: z.string().max(100).nullish(),
  isAutoTrigger: z.boolean().default(false),
  smsContent: z.string().max(5000).nullish(),
  emailSubject: z.string().max(255).nullish(),
  emailBody: z.string().max(50000).nullish(),
  isActive: z.boolean().default(true),
}).superRefine((data, ctx) => {
  if ((data.channel === 'sms' || data.channel === 'both') && !data.smsContent) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'SMS content is required for SMS templates',
      path: ['smsContent'],
    })
  }
  if ((data.channel === 'email' || data.channel === 'both') && !data.emailSubject) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Email subject is required for email templates',
      path: ['emailSubject'],
    })
  }
  if ((data.channel === 'email' || data.channel === 'both') && !data.emailBody) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Email body is required for email templates',
      path: ['emailBody'],
    })
  }
})

// PUT /api/notification-templates/[id]
export const updateNotificationTemplateSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  channel: notificationChannelSchema.optional(),
  triggerEvent: z.string().max(100).nullish(),
  isAutoTrigger: z.boolean().optional(),
  smsContent: z.string().max(5000).nullish(),
  emailSubject: z.string().max(255).nullish(),
  emailBody: z.string().max(50000).nullish(),
  isActive: z.boolean().optional(),
})

// ==================== NOTIFICATION LOGS ====================

// GET /api/notification-logs
export const notificationLogsListSchema = paginatedSearchSchema.extend({
  channel: z.string().max(20).optional(),
  status: z.string().max(20).optional(),
  startDate: z.string().optional(),
})

// ==================== SMS LOG ====================

// GET /api/sms-log
export const smsLogListSchema = paginatedSearchSchema.extend({
  status: z.string().max(20).optional(),
})

// ==================== SEND NOTIFICATION ====================

const notificationRecipientSchema = z.object({
  contact: z.string().trim().min(1, 'Contact is required').max(255),
  name: z.string().max(255).optional(),
  type: z.enum(['customer', 'supplier', 'staff', 'manual']).optional(),
  id: z.string().uuid().optional(),
})

// POST /api/send-notification
export const sendNotificationSchema = z.object({
  channel: notificationChannelSchema,
  recipients: z.array(notificationRecipientSchema).min(1, 'At least one recipient is required').max(100),
  templateId: z.string().uuid().optional(),
  templateVariables: z.record(z.string(), z.string()).optional(),
  smsContent: z.string().max(5000).optional(),
  emailSubject: z.string().max(255).optional(),
  emailBody: z.string().max(50000).optional(),
  entityType: z.string().max(50).optional(),
  entityId: z.string().uuid().optional(),
  entityReference: z.string().max(100).optional(),
})

// ==================== EMAIL SETTINGS ====================

// PUT /api/email-settings
export const updateEmailSettingsSchema = z.object({
  provider: z.enum(['none', 'smtp', 'sendgrid', 'resend']).default('none'),
  isEnabled: z.boolean().default(false),
  fromName: z.string().max(100).nullish(),
  fromEmail: z.string().max(255).nullish(),
  replyToEmail: z.string().max(255).nullish(),
  smtpHost: z.string().max(255).nullish(),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(587),
  smtpSecure: z.boolean().default(true),
  smtpUser: z.string().max(255).nullish(),
  smtpPassword: z.string().max(255).nullish(),
  sendgridApiKey: z.string().max(255).nullish(),
  resendApiKey: z.string().max(255).nullish(),
  dailyLimit: z.coerce.number().int().min(1).max(100000).default(500),
  monthlyLimit: z.coerce.number().int().min(1).max(1000000).default(10000),
})

// ==================== SAVED REPORTS ====================

// POST /api/saved-reports
export const createSavedReportSchema = z.object({
  name: shortTextSchema,
  reportType: z.string().trim().min(1, 'Report type is required').max(50),
  filters: z.record(z.string(), z.unknown()).default({}),
  columns: z.array(z.string().max(100)).max(50).nullish(),
  isPublic: z.boolean().default(false),
})

// PUT /api/saved-reports/[id]
export const updateSavedReportSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  filters: z.record(z.string(), z.unknown()).optional(),
  columns: z.array(z.string().max(100)).max(50).nullish(),
  isPublic: z.boolean().optional(),
})

// ==================== CANCELLATION REASONS ====================

// GET /api/cancellation-reasons
export const cancellationReasonsListSchema = z.object({
  documentType: z.string().trim().min(1, 'documentType is required').max(30),
})

// ==================== MODULE ACCESS ====================

// PUT /api/module-access
const moduleAccessEntrySchema = z.object({
  moduleKey: z.string().trim().min(1, 'Module key is required').max(100),
  role: z.string().trim().min(1, 'Role is required').max(50),
  isEnabled: z.boolean(),
})

export const updateModuleAccessSchema = z.object({
  entries: z.array(moduleAccessEntrySchema).min(1, 'At least one entry is required').max(500),
})

// ==================== SETUP WIZARD ====================

// POST /api/c/[slug]/setup/step/[stepIndex]
export const setupStepSchema = z.object({
  data: z.record(z.string(), z.unknown()).optional().default({}),
  completed: z.boolean().optional().default(false),
})

// POST /api/c/[slug]/setup/complete
// All fields optional because stripNullValues removes empty strings before Zod runs,
// which would cause required fields to fail when the user leaves inputs blank.
/**
 * A bank account of the new company.
 *
 * The bounds are the lengths of the bank_accounts columns the seed writes to:
 * account_name and bank_name are varchar(255), account_number is varchar(100)
 * and branch_code is varchar(50).
 */
const setupBankAccountSchema = z.object({
  accountName: z.string().trim().max(255).optional(),
  bankName: z.string().trim().max(255).optional(),
  accountNumber: z.string().trim().max(100).optional(),
  branchCode: z.string().trim().max(50).optional(),
  isDefault: z.boolean().optional(),
})

const setupUserSchema = z.object({
  // users.email is a varchar(255); the address is trimmed here and lowered
  // and trimmed again by the route before it is written.
  email: z.string().trim().email().max(255).optional(),
  // Invited users can never be given the owner role from the setup wizard
  role: userRoleSchema.exclude(['owner']).optional(),
  sendInvite: z.boolean().optional(),
})

/**
 * A category name the setup accepts.
 *
 * The name is trimmed and its inner whitespace is collapsed, the same way the
 * seed stores it, and it must fit the `categories.name` column, which is a
 * varchar(255).
 */
const setupCategoryNameSchema = z
  .string()
  .trim()
  .transform(normalizeCategoryName)
  .pipe(z.string().min(1, 'Category name is required').max(255, 'Category name must be 255 characters or less'))

/**
 * The categories a company starts with.
 *
 * The list is bounded so a single request cannot flood the seed: the business
 * types ship at most ten categories each, and a company never starts with more
 * than fifty of its own.
 */
const setupCategoriesSchema = z
  .array(setupCategoryNameSchema)
  .max(50, 'A company can start with at most 50 categories')
  .optional()

/**
 * A warehouse (storage location) of the new company.
 *
 * The bounds are the lengths of the warehouses columns the seed writes to:
 * name is a varchar(255), code a varchar(50), phone a varchar(50) and email a
 * varchar(255). The address column is a text, so it is bounded to the same
 * 500 characters the warehouse form accepts.
 */
const setupWarehouseSchema = z.object({
  name: z.string().trim().max(255).optional(),
  code: z.string().trim().max(50).optional(),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(50).optional(),
  email: z.string().trim().max(255).optional(),
  isDefault: z.boolean().optional(),
})

/**
 * The warehouses of the new company.
 *
 * The wizard allows five storage locations; twenty is the hard ceiling so a
 * single request cannot flood the seed with warehouse rows.
 */
const setupWarehousesSchema = z
  .array(setupWarehouseSchema)
  .max(20, 'A company can start with at most 20 warehouses')
  // A code is unique in a company whatever its case (migration 0169).
  .superRefine((list, ctx) => {
    const seen = new Set<string>()
    list.forEach((warehouse, index) => {
      const code = warehouse.code?.toLowerCase()
      if (!code) return
      if (seen.has(code)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'code'], message: 'Two warehouses cannot share the same code' })
      }
      seen.add(code)
    })
  })
  .optional()

/**
 * The cost centers of the new company.
 *
 * Every entry is a name written to cost_centers.name, a varchar(255), so the
 * name is trimmed and bounded. The wizard allows ten cost centers; fifty is
 * the hard ceiling for the list.
 */
const setupCostCentersSchema = z
  .array(z.string().trim().max(255))
  .max(50, 'A company can start with at most 50 cost centers')
  .optional()

/**
 * The bank accounts of the new company.
 *
 * The wizard allows five bank accounts. The hard ceiling is nine: every bank
 * account gets its own leaf under the "Bank Accounts" chart-of-accounts
 * group (#1120), numbered from 1121 upwards, and the default chart already
 * holds 1130 (Accounts Receivable) and 1140 (Inventory). A tenth account
 * would be given the number 1130 and would duplicate a system account.
 */
const setupBankAccountsSchema = z
  .array(setupBankAccountSchema)
  .max(9, 'A company can start with at most 9 bank accounts')
  .optional()

/**
 * The payment methods enabled on the POS profile.
 *
 * Every entry is written to pos_profile_payment_methods.payment_method, a
 * varchar(30), and the POS profile routes already cap this list at twenty.
 */
const setupPaymentMethodsSchema = z
  .array(z.string().trim().min(1, 'Payment method is required').max(30))
  .max(20, 'A POS profile can enable at most 20 payment methods')
  .optional()

/**
 * A service of a service group.
 *
 * The name is written to service_types.name, a varchar(255). The default
 * hours fit service_types.default_hours, a decimal(6,2), and the default rate
 * fits service_types.default_rate, a decimal(14,3).
 */
const setupServiceTypeSchema = z.object({
  name: z.string().trim().min(1, 'Service name is required').max(255),
  defaultHours: z.coerce.number().min(0, 'Default hours cannot be negative').max(9999.99).optional(),
  defaultRate: z.coerce.number().min(0, 'Default rate cannot be negative').max(99999999999.999).optional(),
})

/**
 * A group of services of the new company.
 *
 * The name is written to service_type_groups.name, a varchar(255), and the
 * description to a text column, so it is bounded to 1000 characters like the
 * other descriptions of the project.
 */
const setupServiceGroupSchema = z.object({
  name: z.string().trim().min(1, 'Service group name is required').max(255),
  description: z.string().trim().max(1000).optional(),
  services: z.array(setupServiceTypeSchema).max(50, 'A service group can hold at most 50 services').default([]),
})

/**
 * The service groups of the new company.
 *
 * The seeded catalog ships four groups of five or six services; twenty groups
 * of fifty services is the hard ceiling.
 */
const setupServiceGroupsSchema = z
  .array(setupServiceGroupSchema)
  .max(20, 'A company can start with at most 20 service groups')
  .optional()

/**
 * The areas of the restaurant tables.
 *
 * Every area name is written to restaurant_tables.area, a varchar(100). The
 * wizard ships three areas; fifty is the hard ceiling for the list.
 */
const setupTableAreasSchema = z
  .array(z.string().trim().max(100))
  .max(50, 'A restaurant can start with at most 50 table areas')
  .optional()

/**
 * The team members invited during setup.
 *
 * The wizard allows ten users; fifty is the hard ceiling for the list.
 */
const setupUsersSchema = z
  .array(setupUserSchema)
  .max(50, 'A company can invite at most 50 users')
  .optional()

/**
 * The system account overrides of the new company.
 *
 * The keys are the setting names of SYSTEM_ACCOUNT_DEFAULTS (the longest one
 * is 30 characters) and the values are account numbers written to
 * chart_of_accounts.account_number, a varchar(20). The seeded defaults hold
 * 23 settings, so thirty overrides is the hard ceiling.
 */
const setupAccountOverridesSchema = z
  .record(
    z.string().trim().max(64, 'Account setting name must be 64 characters or less'),
    z.string().trim().max(20, 'Account number must be 20 characters or less')
  )
  .refine(
    (overrides) => Object.keys(overrides).length <= 30,
    'A company can override at most 30 system accounts'
  )
  .optional()

/** A calendar date of a fiscal year, written as YYYY-MM-DD. */
function fiscalYearDateSchema(label: string) {
  return z
    .string()
    .trim()
    .refine(
      isRealCalendarDate,
      `${label} must be a real calendar date written as YYYY-MM-DD`
    )
}

export const setupCompleteSchema = z.object({
  // The language of the setup screen that provisioned the company. It is
  // bounded here and checked against the supported languages by the
  // route: a language the product does not offer never reaches the seed.
  locale: z.string().trim().max(10).optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  taxInclusive: z.boolean().optional(),
  logoUrl: z.string().max(2000).optional(),
  timezone: z.string().max(50).optional(),
  // The unnumbered chart of accounts template was removed: it wrote a NULL
  // account number into a NOT NULL column. The account numbers drive the
  // mapping of the system accounts, so only the numbered template is left
  // and any other value is refused before the route touches the database.
  coaTemplate: z.enum(['numbered']).optional(),
  fiscalYearStart: fiscalYearDateSchema('Fiscal year start').optional(),
  fiscalYearEnd: fiscalYearDateSchema('Fiscal year end').optional(),
  // fiscal_years.name is a varchar(50).
  fiscalYearName: z.string().trim().max(50).optional(),
  selectedCategories: setupCategoriesSchema,
  numberOfTables: z.coerce.number().int().min(0).max(500).optional(),
  tableAreas: setupTableAreasSchema,
  selectedServiceGroups: setupServiceGroupsSchema,
  // The labor rate is written to service_types.default_rate, a decimal(14,3).
  defaultLaborRate: z.coerce.number().min(0, 'Default labor rate cannot be negative').max(99999999999.999, 'Default labor rate must be 99999999999.999 or less').optional(),
  warehouses: setupWarehousesSchema,
  warehouseName: z.string().max(255).optional(),
  costCenters: setupCostCentersSchema,
  defaultCostCenter: z.string().max(255).optional(),
  bankAccounts: setupBankAccountsSchema,
  accountOverrides: setupAccountOverridesSchema,
  paymentMethods: setupPaymentMethodsSchema,
  // pos_profiles.name is a varchar(100).
  posProfileName: z.string().trim().max(100).optional(),
  receiptFormat: z.string().max(20).optional(),
  posWarehouseName: z.string().max(255).optional(),
  posCostCenter: z.string().max(255).optional(),
  users: setupUsersSchema,
}).superRefine((data, ctx) => {
  const start = data.fiscalYearStart
  const end = data.fiscalYearEnd

  // The fiscal year is a pair: a start without an end (or the other way
  // round) does not describe a period, so the missing half is refused.
  if (start !== undefined && end === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Fiscal year end is required when a fiscal year start is given',
      path: ['fiscalYearEnd'],
    })
  }
  if (end !== undefined && start === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Fiscal year start is required when a fiscal year end is given',
      path: ['fiscalYearStart'],
    })
  }

  // The period has to run forwards. The dates are written as YYYY-MM-DD, so
  // they can be compared as they are.
  if (start !== undefined && end !== undefined && start >= end) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Fiscal year end must be after the fiscal year start',
      path: ['fiscalYearEnd'],
    })
  }
})

// ==================== WORKSPACE ====================

// PUT /api/workspace/[key]
export const updateWorkspaceSchema = z.object({
  blocks: z.array(z.record(z.string(), z.unknown())).min(0).max(50),
})

// ==================== EXCHANGE RATES ====================
// GET /api/exchange-rates has no query params, no schema needed
