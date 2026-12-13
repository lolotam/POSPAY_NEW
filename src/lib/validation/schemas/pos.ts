import { z } from 'zod'
import { uuidSchema, optionalUuid, recordablePaymentMethodSchema, currencyAmountSchema, branchIdParamSchema } from './common'

// GET /api/pos-opening-entries
export const posOpeningListSchema = z.object({
  status: z.enum(['open', 'closed', 'all']).optional(),
  userId: z.string().uuid().optional(),
  current: z.string().optional().transform(v => v === 'true'),
})

const openingBalanceSchema = z.object({
  paymentMethod: recordablePaymentMethodSchema,
  // The opening balance is money: it travels as an exact decimal text, so a
  // third decimal of a Kuwaiti dinar survives the trip from the screen to the
  // drawer. A client that still sends a JSON number is accepted as well, as
  // long as that number can be read exactly (station QA).
  amount: currencyAmountSchema,
})

// POST /api/pos-opening-entries
export const createPosOpeningSchema = z.object({
  posProfileId: uuidSchema,
  openingBalances: z.array(openingBalanceSchema).max(50).optional(),
  notes: z.string().max(2000).optional(),
})

const closingAmountSchema = z.object({
  paymentMethod: recordablePaymentMethodSchema,
  amount: currencyAmountSchema,
})

// POST /api/pos-opening-entries/[id]/close
export const closePosShiftSchema = z.object({
  actualAmounts: z.array(closingAmountSchema).min(1, 'At least one payment method amount is required').max(50),
  // A client that has no note may send null instead of leaving the field out:
  // both mean the same thing, and neither is a refused request.
  notes: z.string().max(2000).nullish(),
  version: z.string().optional(), // Optimistic locking
  /**
   * The confirmation of the approver of a close with open table bills (B8).
   *
   * The confirmation names the shift that is closed and the bills the
   * approver read, so the server can compare the list it reads under its
   * lock with the list the approver confirmed: a bill that appeared after
   * the list was read is a bill nobody confirmed.
   */
  openBillsConfirmation: z.object({
    shiftId: uuidSchema,
    billIds: z.array(uuidSchema).max(500),
    /**
     * The version of the list the approver read (B8, fix round 3): the ids
     * alone do not say that the amount and the status of every bill are the
     * ones that were shown. A confirmation without a version is a
     * confirmation of nothing.
     *
     * The version is the sha256 of the list, as 64 hex characters
     * (`src/lib/pos/open-bills-version.ts`): one length for every list, so
     * the confirmation of a list of 500 bills fits the schema like the
     * confirmation of a single bill (B8, fix round 4).
     */
    listVersion: z.string().min(1).max(64).optional(),
  }).optional(),
  // The register of the closing. When it is named, it has to be the register
  // of the shift that is closed (station 1.8).
  posProfileId: optionalUuid,
})

// GET /api/pos-closing-entries
export const posClosingListSchema = z.object({
  status: z.enum(['draft', 'submitted', 'cancelled']).optional(),
  userId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  // The branch of the shifts (station 1.8); an absent value means every
  // branch.
  branchId: branchIdParamSchema,
})

// GET /api/pos-daily-summary
export const posDailySummarySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  // The branch of the shifts (station 1.8); an absent value means every
  // branch.
  branchId: branchIdParamSchema,
})

// ==================== POS PROFILES ====================

const posProfilePaymentMethodInputSchema = z.union([
  z.string().max(50),
  z.object({
    paymentMethod: z.string().max(50),
    isDefault: z.boolean().optional(),
    allowInReturns: z.boolean().default(true),
    sortOrder: z.coerce.number().int().min(0).optional(),
  }),
])

const posProfileUserAssignmentSchema = z.union([
  uuidSchema,
  z.object({
    userId: uuidSchema,
    isDefault: z.boolean().optional(),
  }),
])

// POST /api/pos-profiles
export const createPosProfileSchema = z.object({
  name: z.string().trim().min(1, 'Profile name is required').max(255),
  code: z.string().trim().max(50).nullish(),
  warehouseId: uuidSchema,
  costCenterId: uuidSchema,
  isDefault: z.boolean().default(false),
  applyDiscountOn: z.enum(['grand_total', 'net_total']).default('grand_total'),
  // Permissions
  allowRateChange: z.boolean().default(true),
  allowDiscountChange: z.boolean().default(true),
  maxDiscountPercent: z.coerce.number().min(0).max(100).default(100),
  allowNegativeStock: z.boolean().default(false),
  validateStockOnSave: z.boolean().default(true),
  // Display
  hideUnavailableItems: z.boolean().default(true),
  autoAddItemToCart: z.boolean().default(false),
  // Print
  printReceiptOnComplete: z.boolean().default(false),
  skipPrintPreview: z.boolean().default(false),
  receiptPrintFormat: z.string().max(50).default('80mm'),
  showLogoOnReceipt: z.boolean().default(true),
  receiptHeader: z.string().max(2000).nullish(),
  receiptFooter: z.string().max(2000).nullish(),
  // Payment
  defaultPaymentMethod: z.string().max(50).default('cash'),
  allowCreditSale: z.boolean().default(true),
  // Child records
  paymentMethods: z.array(posProfilePaymentMethodInputSchema).max(20).default(['cash', 'card']),
  userIds: z.array(uuidSchema).max(100).default([]),
  userAssignments: z.array(posProfileUserAssignmentSchema).max(100).optional(),
}).refine(
  (data) => {
    const hasUsers = (data.userAssignments && data.userAssignments.length > 0) || data.userIds.length > 0
    return hasUsers
  },
  { message: 'At least one user must be assigned to the POS profile', path: ['userAssignments'] }
)

// PUT /api/pos-profiles/[id]
export const updatePosProfileSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  code: z.string().trim().max(50).nullish(),
  warehouseId: optionalUuid,
  defaultCustomerId: optionalUuid,
  costCenterId: optionalUuid,
  isDefault: z.boolean().optional(),
  applyDiscountOn: z.enum(['grand_total', 'net_total']).optional(),
  allowRateChange: z.boolean().optional(),
  allowDiscountChange: z.boolean().optional(),
  maxDiscountPercent: z.coerce.number().min(0).max(100).optional(),
  allowNegativeStock: z.boolean().optional(),
  validateStockOnSave: z.boolean().optional(),
  hideUnavailableItems: z.boolean().optional(),
  autoAddItemToCart: z.boolean().optional(),
  printReceiptOnComplete: z.boolean().optional(),
  skipPrintPreview: z.boolean().optional(),
  receiptPrintFormat: z.string().max(50).optional(),
  showLogoOnReceipt: z.boolean().optional(),
  receiptHeader: z.string().max(2000).nullish(),
  receiptFooter: z.string().max(2000).nullish(),
  defaultPaymentMethod: z.string().max(50).optional(),
  allowCreditSale: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  // Child records (replace all)
  paymentMethods: z.array(posProfilePaymentMethodInputSchema).max(20).optional(),
  userIds: z.array(uuidSchema).max(100).optional(),
  userAssignments: z.array(posProfileUserAssignmentSchema).max(100).optional(),
  categoryIds: z.array(uuidSchema).max(100).optional(),
})

// PUT /api/pos-closing-entries/[id]
export const updatePosClosingEntrySchema = z.object({
  status: z.enum(['submitted', 'cancelled']).optional(),
  notes: z.string().max(2000).nullish(),
  cancellationReason: z.string().min(1, 'Cancellation reason is required').max(2000).optional(),
})

// PUT /api/pos-opening-entries/[id]
export const updatePosOpeningEntrySchema = z.object({
  notes: z.string().max(2000).nullish(),
  status: z.enum(['cancelled']).optional(),
  cancellationReason: z.string().min(1, 'Cancellation reason is required').max(2000).optional(),
})

// POST /api/pos-profiles/[id]/payment-methods
const paymentMethodEntrySchema = z.union([
  recordablePaymentMethodSchema,
  z.object({
    paymentMethod: recordablePaymentMethodSchema,
    isDefault: z.boolean().optional(),
    allowInReturns: z.boolean().default(true),
  }),
])

export const posProfilePaymentMethodsSchema = z.object({
  paymentMethods: z.array(paymentMethodEntrySchema).min(1, 'At least one payment method required').max(20),
})

// POST /api/pos-profiles/[id]/users
export const posProfileUsersSchema = z.object({
  userIds: z.array(uuidSchema).min(1, 'At least one user required').max(100),
  defaultUserId: optionalUuid,
})

// POST /api/pos-profiles/[id]/item-groups
export const posProfileItemGroupsSchema = z.object({
  categoryIds: z.array(uuidSchema).min(1, 'At least one category required').max(100),
})

// PUT /api/pos-profiles/[id]/item-groups (add single category)
export const posProfileAddCategorySchema = z.object({
  categoryId: uuidSchema,
})

// PUT /api/pos-profiles/[id]/users (add single user)
export const posProfileAddUserSchema = z.object({
  userId: uuidSchema,
  isDefault: z.boolean().optional().default(false),
})
