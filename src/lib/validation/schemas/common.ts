import { z } from 'zod'
import { DEFAULT_CURRENCY_CODE, roundMoney } from '@/lib/money'
import { SUPPORTED_CURRENCY_CODES } from '@/lib/money/currencies'
import { LEGACY_HEADER_PRIOR_ROWS_REFERENCE, LEGACY_HEADER_REFERENCE } from '@/lib/utils/pos-calculations'
import { isLayawaySummaryReference } from '@/lib/layaways/summary-reference'
import { isRepresentableQuantity } from '@/lib/utils/quantity-values'
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'

export const salePaymentReferenceSchema = z.string().refine(
  (reference) =>
    reference !== LEGACY_HEADER_REFERENCE &&
    reference !== LEGACY_HEADER_PRIOR_ROWS_REFERENCE &&
    // The summary of a completed layaway is a row of the system: no cashier
    // may write a receipt that pretends to be one (R06, R08).
    !isLayawaySummaryReference(reference),
  'Payment reference is reserved',
)

// ==================== ATOMIC FIELD SCHEMAS ====================

/** UUID v4 format */
export const uuidSchema = z.string().uuid('Invalid UUID format')

/** Optional UUID - common for optional FK references.
 *  Accepts empty string (from HTML select defaults) and converts to undefined. */
export const optionalUuid = z.union([
  z.literal('').transform(() => undefined),
  z.string().uuid(),
]).nullish()

/** Raw identifier state, used where an explicit null or blank differs from an omitted key. */
export const identifierInputSchema = z.union([
  z.undefined().transform(() => ({ kind: 'omitted' as const })),
  z.null().transform(() => ({ kind: 'null' as const })),
  z.literal('').transform(() => ({ kind: 'blank' as const })),
  z.string().uuid().transform((value) => ({ kind: 'valid' as const, value })),
  z.string().transform(() => ({ kind: 'malformed' as const })),
])

/**
 * The optional branch filter of a report route: the id of a branch of the
 * tenant, or "all" for every branch. An absent parameter means every branch,
 * so a caller that does not know the branches keeps the behaviour it has.
 */
export const branchIdParamSchema = z
  .union([z.literal('all'), z.literal(''), uuidSchema])
  .optional()

/**
 * Is the text a day that exists in the calendar?
 *
 * The shape of a date is not enough: 2026-13-01 and 2026-02-30 have the
 * shape of a date but no day in the calendar. The date is read back and
 * compared with the text, so a day that does not exist is refused at
 * validation and never reaches a query, where it would become an Invalid
 * Date.
 */
function isRealCalendarDate(value: string): boolean {
  const parts = value.split('-')
  if (parts.length !== 3) return false
  const year = Number(parts[0])
  const month = Number(parts[1])
  const day = Number(parts[2])
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  // The year is set after the date is built: Date.UTC maps the years before
  // 100 to the twentieth century.
  const date = new Date(Date.UTC(2000, month - 1, day))
  date.setUTCFullYear(year)
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
}

/** Date string in YYYY-MM-DD format, and a day that exists in the calendar */
export const dateStringSchema = z.string()
  .regex(
    /^\d{4}-\d{2}-\d{2}$/,
    'Date must be in YYYY-MM-DD format',
  )
  .refine(isRealCalendarDate, 'Date must be a real calendar date')

/**
 * The day a rule starts at.
 *
 * The rules of the commission are dated from the year 2000: the column of the
 * date refuses an earlier day (the check of the table), so the request
 * refuses it too and the answer is a 400 of the request instead of a failure
 * of the database.
 */
export const effectiveFromDateSchema = dateStringSchema.refine(
  (value) => value >= '2000-01-01',
  'Date must be on or after 2000-01-01',
)

/** Optional date string */
export const optionalDateString = dateStringSchema.nullish()

/** ISO datetime string */
export const isoDateTimeSchema = z.iso.datetime({ message: 'Invalid datetime format' })

/** Time string in HH:MM format */
export const timeStringSchema = z.string().regex(
  /^\d{2}:\d{2}$/,
  'Time must be in HH:MM format'
)

/** Email with normalization */
export const emailSchema = z.email('Invalid email format').max(255).transform(v => v.toLowerCase().trim())

/** Phone number (7-15 digits, allows formatting chars).
 *  Normalizes to digits-only with optional leading '+' for consistent storage. */
export const phoneSchema = z.string()
  .min(7, 'Phone must have at least 7 digits')
  .max(20, 'Phone number too long')
  .refine(
    (v) => {
      const digits = v.replace(/\D/g, '')
      return digits.length >= 7 && digits.length <= 15
    },
    'Phone number must contain 7-15 digits'
  )
  .transform((v) => {
    const hasPlus = v.trimStart().startsWith('+')
    const digits = v.replace(/\D/g, '')
    return hasPlus ? `+${digits}` : digits
  })

/**
 * A number is accepted only when the money module can read it exactly: it is converted
 * through its shortest round-trip text, which must have at most 15 significant digits.
 * The currency is only a probe here; the decimal count is checked by the route, once it
 * knows the currency of the tenant, the account or the stored transaction.
 */
function isExactNumber(value: number): boolean {
  try {
    roundMoney(value, DEFAULT_CURRENCY_CODE)
    return true
  } catch {
    return false
  }
}

/**
 * A money amount as decimal text.
 *
 * Money never travels as a float: a decimal string is kept as it was typed, and a
 * number is passed on as its shortest round-trip text. The route resolves the currency
 * and only then checks how many decimals the amount has.
 */
const moneyTextSchema = z
  .union([
    z.string().trim().regex(/^[+-]?\d+(\.\d+)?$/, 'Amount must be a decimal number'),
    z.number().refine(isExactNumber, 'Amount must be a number that can be read exactly'),
  ])
  .transform((value) => (typeof value === 'number' ? String(value) : value))

/** Currency amount (>= 0) */
export const currencyAmountSchema = moneyTextSchema.refine(
  (value) => Number(value) >= 0,
  'Amount cannot be negative'
)

/** Positive currency amount (> 0) */
export const positiveCurrencySchema = moneyTextSchema.refine(
  (value) => Number(value) > 0,
  'Amount must be greater than zero'
)

/** Shared upper bound for yearly plan prices and manual bank deposits (3 decimals). */
export const MAX_YEARLY_AMOUNT = 99_999_999.999

/**
 * A currency the product accepts: one of the six GCC codes. Any other code is rejected
 * on the way in, so an unsupported currency never reaches a column (owner decision 1).
 */
export const supportedCurrencySchema = z.enum(SUPPORTED_CURRENCY_CODES)

/**
 * The quantity of a line of a sale (station 4.5, section 1.6).
 *
 * A quantity is stored in a `numeric(12,3)` column and is carried as integer
 * thousandths from the request to the exhaustion of the line, so a quantity the
 * column cannot store is refused here, before anything is written: a non-zero fourth
 * fractional digit is a different quantity and is never rounded away. Trailing zeroes
 * are accepted, and a value that was valid before stays the number it was, so the
 * fingerprint of an old request does not change.
 */
export const saleQuantitySchema = z.coerce
  .number()
  .refine((value) => Number.isFinite(value), 'Quantity must be a finite number')
  .refine((value) => value !== 0, 'Quantity cannot be zero')
  .refine(
    isRepresentableQuantity,
    'Quantity must have at most three decimals and fit the numeric(12,3) column',
  )

/** Non-negative number (>= 0) */
export const nonNegativeNumberSchema = z.coerce.number().min(0, 'Value cannot be negative')

/** Strictly positive number (> 0) */
export const positiveNumberSchema = z.coerce.number().positive('Value must be greater than zero')

/** Integer >= 0 */
export const nonNegativeIntSchema = z.coerce.number().int().min(0)

/** Integer > 0 */
export const positiveIntSchema = z.coerce.number().int().positive()

/** Percentage (0-100) */
export const percentageSchema = z.coerce.number().min(0, 'Percentage cannot be negative').max(100, 'Percentage cannot exceed 100')

/** Short text field (names, titles) - required */
export const shortTextSchema = z.string().trim().min(1, 'Required').max(255)

/** Medium text field (descriptions) - optional content allowed */
export const mediumTextSchema = z.string().trim().max(1000)

/** Long text field (notes, remarks) */
export const longTextSchema = z.string().trim().max(5000)

/** Sort order */
export const sortOrderSchema = z.enum(['asc', 'desc']).default('desc')

/** Password with strength requirements (matches validatePasswordStrength in validation.ts) */
export const passwordSchema = z.string()
  .min(8, 'Password must be at least 8 characters long')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')

// ==================== COMPOSITE SCHEMAS ====================

/** Standard pagination params for GET endpoints */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  all: z.string().optional().transform(v => v === 'true'),
})

/** Pagination + search (most common GET pattern) */
export const paginatedSearchSchema = paginationSchema.extend({
  search: z.string().max(200).optional().default(''),
})

/** Date range filter (fromDate, toDate) */
export const dateRangeSchema = z.object({
  fromDate: dateStringSchema.optional(),
  toDate: dateStringSchema.optional(),
}).refine(
  (data) => {
    if (data.fromDate && data.toDate) {
      return data.fromDate <= data.toDate
    }
    return true
  },
  { message: 'fromDate must be before toDate', path: ['toDate'] }
)

/** Path params with a single UUID id */
export const idParamSchema = z.object({
  id: uuidSchema,
})

/**
 * The body of a route that takes no field: any JSON object is accepted.
 *
 * The route still reads the body through `validateBody`, so a request that is
 * not JSON is refused with 415 and a malformed one with 400, exactly like a
 * route with fields.
 */
export const anyJsonBodySchema = z.looseObject({})

/** Optimistic locking mixin */
export const optimisticLockSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
})

/** Cancellation with required reason */
export const cancellationSchema = z.object({
  cancellationReason: z.string().trim().min(1, 'Cancellation reason is required').max(1000),
})

/** Reusable address block */
export const addressSchema = z.object({
  addressLine1: z.string().max(255).nullish(),
  addressLine2: z.string().max(255).nullish(),
  city: z.string().max(100).nullish(),
  state: z.string().max(100).nullish(),
  postalCode: z.string().max(20).nullish(),
  country: z.string().max(100).nullish(),
})

/** Cart item for sales, layaways, etc. */
export const cartItemSchema = z.object({
  itemId: uuidSchema,
  name: z.string().max(255).optional(),
  sku: z.string().max(100).optional(),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unitPrice: currencyAmountSchema,
  discount: currencyAmountSchema.default('0'),
  discountType: z.enum(['percentage', 'fixed']).optional(),
  taxRate: z.coerce.number().min(0).optional(),
  serialNumberIds: z.array(uuidSchema).optional(),
  batchId: optionalUuid,
  notes: z.string().max(500).optional(),
})

/** Cart items array with bounds */
export const cartItemsSchema = z.array(cartItemSchema).min(1, 'Cart cannot be empty').max(200, 'Maximum 200 items')

/**
 * One performer of a sale line (station 4.3).
 *
 * The shape only: the rules of the shares (the sum, the duplicates, the
 * range, the people who may serve the line) are checked by the server in
 * src/lib/sales/performers.ts and src/lib/branches/staff.ts, so every refusal
 * of a line has the same answer.
 */
export const performerShareSchema = z.object({
  userId: uuidSchema,
  shareBps: z.coerce.number().int(),
})

/** The performers of a line, or nothing for a line that is not assigned. */
export const performersSchema = z.array(performerShareSchema).optional()

// ==================== ENUM SCHEMAS ====================
// Each mirrors a pgEnum from src/lib/db/schema.ts

// Core enums
export const planValues = ['trial', 'basic', 'standard', 'premium'] as const
export const planSchema = z.enum(planValues) // schema.ts: planEnum

export const tenantStatusValues = ['active', 'suspended', 'cancelled', 'locked'] as const
export const tenantStatusSchema = z.enum(tenantStatusValues) // schema.ts: tenantStatusEnum

export const businessTypeValues = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const
export const businessTypeSchema = z.enum(businessTypeValues) // schema.ts: businessTypeEnum

export const userRoleValues = [
  'owner', 'manager', 'cashier', 'technician', 'chef', 'waiter',
  'system_manager', 'accounts_manager', 'sales_manager', 'purchase_manager',
  'hr_manager', 'stock_manager', 'pos_user', 'report_user', 'dealer_sales'
] as const
export const userRoleSchema = z.enum(userRoleValues) // schema.ts: userRoleEnum

export const paymentMethodValues = ['cash', 'card', 'bank_transfer', 'credit', 'gift_card', 'online', 'knet'] as const
export const paymentMethodSchema = z.enum(paymentMethodValues) // schema.ts: paymentMethodEnum

// The methods a member of the company may record by hand. An online payment
// is money the customer paid on the page of the provider: it arrives on its
// own and is never written by a person.
export const recordablePaymentMethodValues = ['cash', 'card', 'bank_transfer', 'credit', 'gift_card', 'knet'] as const
export const recordablePaymentMethodSchema = z.enum(recordablePaymentMethodValues)

export const saleStatusValues = ['pending', 'partial', 'completed', 'void'] as const
export const saleStatusSchema = z.enum(saleStatusValues) // schema.ts: saleStatusEnum

export const discountTypeValues = ['percentage', 'fixed'] as const
export const discountTypeSchema = z.enum(discountTypeValues) // schema.ts: discountTypeEnum

// Work order / service enums
export const workOrderStatusValues = ['draft', 'confirmed', 'in_progress', 'completed', 'invoiced', 'cancelled'] as const
export const workOrderStatusSchema = z.enum(workOrderStatusValues) // schema.ts: workOrderStatusEnum

export const appointmentStatusValues = ['scheduled', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show'] as const
export const appointmentStatusSchema = z.enum(appointmentStatusValues) // schema.ts: appointmentStatusEnum

// Restaurant enums
export const reservationStatusValues = ['pending', 'confirmed', 'seated', 'completed', 'cancelled', 'no_show'] as const
export const reservationStatusSchema = z.enum(reservationStatusValues) // schema.ts: reservationStatusEnum

export const tableStatusValues = ['available', 'occupied', 'reserved', 'unavailable'] as const
export const tableStatusSchema = z.enum(tableStatusValues) // schema.ts: tableStatusEnum

export const orderTypeValues = RESTAURANT_ORDER_TYPES
export const orderTypeSchema = z.enum(orderTypeValues) // schema.ts: orderTypeEnum

export const deliveryStatusValues = ['pending', 'dispatched', 'in_transit', 'delivered', 'failed'] as const
export const deliveryStatusSchema = z.enum(deliveryStatusValues) // schema.ts: deliveryStatusEnum

export const kitchenOrderStatusValues = ['pending', 'preparing', 'ready', 'served', 'cancelled'] as const
export const kitchenOrderStatusSchema = z.enum(kitchenOrderStatusValues) // schema.ts: kitchenOrderStatusEnum

// Stock enums
export const stockMovementTypeValues = ['in', 'out', 'adjustment'] as const
export const stockMovementTypeSchema = z.enum(stockMovementTypeValues) // schema.ts: stockMovementTypeEnum

export const stockTransferStatusValues = ['draft', 'pending_approval', 'approved', 'in_transit', 'completed', 'cancelled', 'rejected'] as const
export const stockTransferStatusSchema = z.enum(stockTransferStatusValues) // schema.ts: stockTransferStatusEnum

export const stockTakeStatusValues = ['draft', 'in_progress', 'pending_review', 'completed', 'cancelled'] as const
export const stockTakeStatusSchema = z.enum(stockTakeStatusValues) // schema.ts: stockTakeStatusEnum

export const batchStatusValues = ['active', 'quarantine', 'expired', 'consumed'] as const
export const batchStatusSchema = z.enum(batchStatusValues) // schema.ts: batchStatusEnum

export const serialNumberStatusValues = ['available', 'reserved', 'sold', 'returned', 'defective', 'scrapped', 'lost'] as const
export const serialNumberStatusSchema = z.enum(serialNumberStatusValues) // schema.ts: serialNumberStatusEnum

// Layaway / gift card enums
export const layawayStatusValues = ['active', 'fully_paid', 'completed', 'cancelled', 'forfeited'] as const
export const layawayStatusSchema = z.enum(layawayStatusValues) // schema.ts: layawayStatusEnum

export const giftCardStatusValues = ['inactive', 'active', 'used', 'expired', 'blocked'] as const
export const giftCardStatusSchema = z.enum(giftCardStatusValues) // schema.ts: giftCardStatusEnum

// Loyalty / commission enums
export const loyaltyTierValues = ['bronze', 'silver', 'gold', 'platinum'] as const
export const loyaltyTierSchema = z.enum(loyaltyTierValues) // schema.ts: loyaltyTierEnum

export const commissionStatusValues = ['pending', 'approved', 'paid', 'cancelled'] as const
export const commissionStatusSchema = z.enum(commissionStatusValues) // schema.ts: commissionStatusEnum

export const payoutStatusValues = ['draft', 'approved', 'paid', 'cancelled'] as const
export const payoutStatusSchema = z.enum(payoutStatusValues) // schema.ts: payoutStatusEnum

// Vehicle / inspection enums
export const coreReturnStatusValues = ['pending', 'returned', 'forfeited'] as const
export const coreReturnStatusSchema = z.enum(coreReturnStatusValues) // schema.ts: coreReturnStatusEnum

export const estimateTypeValues = ['insurance', 'direct'] as const
export const estimateTypeSchema = z.enum(estimateTypeValues) // schema.ts: estimateTypeEnum

export const insuranceEstimateStatusValues = ['draft', 'submitted', 'under_review', 'approved', 'partially_approved', 'rejected', 'work_order_created', 'cancelled'] as const
export const insuranceEstimateStatusSchema = z.enum(insuranceEstimateStatusValues) // schema.ts: insuranceEstimateStatusEnum

export const estimateItemStatusValues = ['pending', 'approved', 'price_adjusted', 'rejected', 'requires_reinspection'] as const
export const estimateItemStatusSchema = z.enum(estimateItemStatusValues) // schema.ts: estimateItemStatusEnum

export const estimateItemTypeValues = ['service', 'part'] as const
export const estimateItemTypeSchema = z.enum(estimateItemTypeValues) // schema.ts: estimateItemTypeEnum

export const vehicleBodyTypeValues = [
  'motorcycle', 'scooter', 'three_wheeler',
  'sedan', 'hatchback', 'suv', 'pickup', 'van',
  'coupe', 'wagon', 'convertible', 'mini_truck',
  'lorry', 'bus', 'other'
] as const
export const vehicleBodyTypeSchema = z.enum(vehicleBodyTypeValues) // schema.ts: vehicleBodyTypeEnum

export const inspectionTypeValues = ['check_in', 'check_out'] as const
export const inspectionTypeSchema = z.enum(inspectionTypeValues) // schema.ts: inspectionTypeEnum

export const inspectionStatusValues = ['draft', 'completed'] as const
export const inspectionStatusSchema = z.enum(inspectionStatusValues) // schema.ts: inspectionStatusEnum

export const checklistResponseValues = ['ok', 'concern', 'fail', 'na'] as const
export const checklistResponseSchema = z.enum(checklistResponseValues) // schema.ts: checklistResponseEnum

export const damageTypeValues = ['scratch', 'dent', 'crack', 'rust', 'paint', 'broken', 'missing', 'other'] as const
export const damageTypeSchema = z.enum(damageTypeValues) // schema.ts: damageTypeEnum

export const damageSeverityValues = ['minor', 'moderate', 'severe'] as const
export const damageSeveritySchema = z.enum(damageSeverityValues) // schema.ts: damageSeverityEnum

export const checklistItemTypeValues = ['checkbox', 'select', 'text', 'number'] as const
export const checklistItemTypeSchema = z.enum(checklistItemTypeValues) // schema.ts: checklistItemTypeEnum

export const partConditionValues = ['new', 'refurbished', 'used'] as const
export const partConditionSchema = z.enum(partConditionValues) // schema.ts: partConditionEnum

// Recurrence / activity enums
export const recurrencePatternValues = ['none', 'daily', 'weekly', 'biweekly', 'monthly'] as const
export const recurrencePatternSchema = z.enum(recurrencePatternValues) // schema.ts: recurrencePatternEnum

export const activityActionValues = [
  'create', 'update', 'delete', 'status_change',
  'submit', 'approve', 'reject', 'cancel', 'convert',
  'login', 'logout', 'print', 'export', 'import'
] as const
export const activityActionSchema = z.enum(activityActionValues) // schema.ts: activityActionEnum

// Subscription / billing enums
export const subscriptionStatusValues = ['trial', 'active', 'past_due', 'cancelled', 'locked'] as const
export const subscriptionStatusSchema = z.enum(subscriptionStatusValues) // schema.ts: subscriptionStatusEnum

export const invoiceStatusValues = ['draft', 'pending', 'paid', 'failed'] as const
export const invoiceStatusSchema = z.enum(invoiceStatusValues) // schema.ts: invoiceStatusEnum

export const paymentDepositStatusValues = ['pending', 'approved', 'rejected'] as const
export const paymentDepositStatusSchema = z.enum(paymentDepositStatusValues) // schema.ts: paymentDepositStatusEnum

// Purchase enums
export const purchaseOrderStatusValues = ['draft', 'submitted', 'confirmed', 'partially_received', 'fully_received', 'invoice_created', 'cancelled'] as const
export const purchaseOrderStatusSchema = z.enum(purchaseOrderStatusValues) // schema.ts: purchaseOrderStatusEnum

export const salesOrderStatusValues = ['draft', 'confirmed', 'partially_fulfilled', 'fulfilled', 'cancelled'] as const
export const salesOrderStatusSchema = z.enum(salesOrderStatusValues) // schema.ts: salesOrderStatusEnum

export const purchaseStatusValues = ['draft', 'pending', 'partial', 'paid', 'cancelled'] as const
export const purchaseStatusSchema = z.enum(purchaseStatusValues) // schema.ts: purchaseStatusEnum

export const purchaseReceiptStatusValues = ['draft', 'completed', 'cancelled'] as const
export const purchaseReceiptStatusSchema = z.enum(purchaseReceiptStatusValues) // schema.ts: purchaseReceiptStatusEnum

export const purchaseRequisitionStatusValues = ['draft', 'pending_approval', 'approved', 'partially_ordered', 'ordered', 'rejected', 'cancelled'] as const
export const purchaseRequisitionStatusSchema = z.enum(purchaseRequisitionStatusValues) // schema.ts: purchaseRequisitionStatusEnum

export const supplierQuotationStatusValues = ['draft', 'submitted', 'received', 'awarded', 'rejected', 'expired', 'cancelled'] as const
export const supplierQuotationStatusSchema = z.enum(supplierQuotationStatusValues) // schema.ts: supplierQuotationStatusEnum

// Customer enums
export const customerBusinessTypeValues = ['individual', 'company'] as const
export const customerBusinessTypeSchema = z.enum(customerBusinessTypeValues) // schema.ts: customerBusinessTypeEnum

export const customerTypeValues = ['retail', 'wholesale', 'vip'] as const
export const customerTypeSchema = z.enum(customerTypeValues) // schema.ts: customerTypeEnum

// POS enums
export const posShiftStatusValues = ['open', 'closed', 'cancelled'] as const
export const posShiftStatusSchema = z.enum(posShiftStatusValues) // schema.ts: posShiftStatusEnum

export const posClosingStatusValues = ['draft', 'submitted', 'cancelled'] as const
export const posClosingStatusSchema = z.enum(posClosingStatusValues) // schema.ts: posClosingStatusEnum

// HR / Payroll enums
export const employmentTypeValues = ['full_time', 'part_time', 'contract', 'intern', 'probation'] as const
export const employmentTypeSchema = z.enum(employmentTypeValues) // schema.ts: employmentTypeEnum

export const employmentStatusValues = ['active', 'on_leave', 'suspended', 'terminated', 'resigned'] as const
export const employmentStatusSchema = z.enum(employmentStatusValues) // schema.ts: employmentStatusEnum

export const salaryComponentTypeValues = ['earning', 'deduction'] as const
export const salaryComponentTypeSchema = z.enum(salaryComponentTypeValues) // schema.ts: salaryComponentTypeEnum

export const salarySlipStatusValues = ['draft', 'submitted', 'cancelled'] as const
export const salarySlipStatusSchema = z.enum(salarySlipStatusValues) // schema.ts: salarySlipStatusEnum

export const payrollRunStatusValues = ['draft', 'processing', 'completed', 'failed', 'cancelled'] as const
export const payrollRunStatusSchema = z.enum(payrollRunStatusValues) // schema.ts: payrollRunStatusEnum

export const employeeAdvanceStatusValues = ['draft', 'pending_approval', 'approved', 'disbursed', 'partially_recovered', 'fully_recovered', 'cancelled'] as const
export const employeeAdvanceStatusSchema = z.enum(employeeAdvanceStatusValues) // schema.ts: employeeAdvanceStatusEnum

// Accounting enums
export const accountRootTypeValues = ['asset', 'liability', 'income', 'expense', 'equity'] as const
export const accountRootTypeSchema = z.enum(accountRootTypeValues) // schema.ts: accountRootTypeEnum

export const accountTypeValues = [
  'bank', 'cash', 'receivable', 'payable', 'stock', 'cost_of_goods_sold',
  'income_account', 'expense_account', 'tax', 'fixed_asset', 'depreciation',
  'accumulated_depreciation', 'equity', 'round_off', 'temporary',
  'current_asset', 'current_liability', 'capital_work_in_progress'
] as const
export const accountTypeSchema = z.enum(accountTypeValues) // schema.ts: accountTypeEnum

export const partyTypeValues = ['customer', 'supplier', 'employee'] as const
export const partyTypeSchema = z.enum(partyTypeValues) // schema.ts: partyTypeEnum

export const journalEntryTypeValues = ['journal', 'opening', 'adjustment', 'depreciation', 'closing'] as const
export const journalEntryTypeSchema = z.enum(journalEntryTypeValues) // schema.ts: journalEntryTypeEnum

export const journalEntryStatusValues = ['draft', 'submitted', 'cancelled'] as const
export const journalEntryStatusSchema = z.enum(journalEntryStatusValues) // schema.ts: journalEntryStatusEnum

export const bankTransactionStatusValues = ['unmatched', 'matched', 'reconciled'] as const
export const bankTransactionStatusSchema = z.enum(bankTransactionStatusValues) // schema.ts: bankTransactionStatusEnum

export const budgetControlActionValues = ['warn', 'stop', 'ignore'] as const
export const budgetControlActionSchema = z.enum(budgetControlActionValues) // schema.ts: budgetControlActionEnum

export const budgetStatusValues = ['draft', 'active', 'cancelled'] as const
export const budgetStatusSchema = z.enum(budgetStatusValues) // schema.ts: budgetStatusEnum

export const periodClosingStatusValues = ['draft', 'submitted'] as const
export const periodClosingStatusSchema = z.enum(periodClosingStatusValues) // schema.ts: periodClosingStatusEnum

// Payment module enums
export const modeOfPaymentTypeValues = ['cash', 'bank', 'general'] as const
export const modeOfPaymentTypeSchema = z.enum(modeOfPaymentTypeValues) // schema.ts: modeOfPaymentTypeEnum

export const dueDateBasedOnValues = ['days_after_invoice', 'days_after_month_end', 'months_after_month_end'] as const
export const dueDateBasedOnSchema = z.enum(dueDateBasedOnValues) // schema.ts: dueDateBasedOnEnum

export const paymentScheduleStatusValues = ['unpaid', 'partly_paid', 'paid', 'overdue'] as const
export const paymentScheduleStatusSchema = z.enum(paymentScheduleStatusValues) // schema.ts: paymentScheduleStatusEnum

export const paymentEntryTypeValues = ['receive', 'pay', 'internal_transfer'] as const
export const paymentEntryTypeSchema = z.enum(paymentEntryTypeValues) // schema.ts: paymentEntryTypeEnum

export const paymentEntryStatusValues = ['draft', 'submitted', 'cancelled'] as const
export const paymentEntryStatusSchema = z.enum(paymentEntryStatusValues) // schema.ts: paymentEntryStatusEnum

export const paymentEntryPartyTypeValues = ['customer', 'supplier'] as const
export const paymentEntryPartyTypeSchema = z.enum(paymentEntryPartyTypeValues) // schema.ts: paymentEntryPartyTypeEnum

// Letter head enum
export const letterHeadAlignmentValues = ['left', 'center', 'right'] as const
export const letterHeadAlignmentSchema = z.enum(letterHeadAlignmentValues) // schema.ts: letterHeadAlignmentEnum

// AI enums
export const aiLogLevelValues = ['error', 'warning', 'info'] as const
export const aiLogLevelSchema = z.enum(aiLogLevelValues) // schema.ts: aiLogLevelEnum

export const aiAlertTypeValues = ['anomaly', 'insight', 'error', 'suggestion'] as const
export const aiAlertTypeSchema = z.enum(aiAlertTypeValues) // schema.ts: aiAlertTypeEnum

export const aiAlertSeverityValues = ['low', 'medium', 'high', 'critical'] as const
export const aiAlertSeveritySchema = z.enum(aiAlertSeverityValues) // schema.ts: aiAlertSeverityEnum
