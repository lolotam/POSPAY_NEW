import { z } from 'zod'
import { minorFromAmount, amountFromMinor } from '@/lib/uom/money'
import { toDbAmount } from '@/lib/money'
import {
  paginatedSearchSchema,
  phoneSchema,
  emailSchema,
  customerBusinessTypeSchema,
  customerTypeSchema,
  optionalUuid,
  optimisticLockSchema,
} from './common'

// ==================== CUSTOMERS ====================

// GET /api/customers
export const customersListSchema = paginatedSearchSchema

// POST /api/customers
export const createCustomerSchema = z.object({
  // Basic Information
  name: z.string().trim().min(1, 'Name is required').max(255),
  firstName: z.string().trim().max(100).nullish(),
  lastName: z.string().trim().max(100).nullish(),
  companyName: z.string().trim().max(255).nullish(),
  email: emailSchema.nullish(),
  phone: phoneSchema.nullish(),
  mobilePhone: phoneSchema.nullish(),
  alternatePhone: phoneSchema.nullish(),

  // Primary Address
  addressLine1: z.string().max(255).nullish(),
  addressLine2: z.string().max(255).nullish(),
  city: z.string().max(100).nullish(),
  state: z.string().max(100).nullish(),
  postalCode: z.string().max(20).nullish(),
  country: z.string().max(100).nullish(),

  // Billing Address
  useSameBillingAddress: z.boolean().default(true),
  billingAddressLine1: z.string().max(255).nullish(),
  billingAddressLine2: z.string().max(255).nullish(),
  billingCity: z.string().max(100).nullish(),
  billingState: z.string().max(100).nullish(),
  billingPostalCode: z.string().max(20).nullish(),
  billingCountry: z.string().max(100).nullish(),

  // Business/Tax
  taxId: z.string().max(50).nullish(),
  taxExempt: z.boolean().default(false),
  businessType: customerBusinessTypeSchema.default('individual'),

  // Financial
  paymentTerms: z.string().max(50).nullish(),
  defaultPaymentMethod: z.string().max(50).nullish(),
  paymentTermsTemplateId: optionalUuid,

  // Marketing
  customerType: customerTypeSchema.default('retail'),
  referralSource: z.string().max(100).nullish(),
  marketingOptIn: z.boolean().default(false),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be in YYYY-MM-DD format').nullish(),

  // Notes
  notes: z.string().max(5000).nullish(),
  specialInstructions: z.string().max(5000).nullish(),

  // Auto Service
  driverLicenseNumber: z.string().max(50).nullish(),
})

// ==================== DETAIL / ACTION SCHEMAS ====================

// PUT /api/customers/[id]
export const updateCustomerSchema = createCustomerSchema.merge(optimisticLockSchema)

export function customerPolicySchema(currency:string) {
  const policyKeys = new Set(['expectedVersion','reason','creditLimit','blockStatus','displayReason'])
  const blockStatuses = ['active','credit_only','full'] as const
  const displayReasons = ['contact_management','payment_review'] as const
  return z.unknown().transform((raw,ctx) => {
    const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as Record<string,unknown> : null
    const invalid = (field?:string) => ctx.addIssue({
      code:'custom',message:'INVALID_CUSTOMER_POLICY',path:field ? [field] : [],params:{ code:'INVALID_CUSTOMER_POLICY' },
    })
    if (!input) {
      ctx.addIssue({ code:'custom',message:'CREDIT_REASON_REQUIRED',path:['reason'],params:{ code:'CREDIT_REASON_REQUIRED' } })
      invalid()
      return z.NEVER
    }
    let valid = true
    const trimmedReason = typeof input.reason === 'string' ? input.reason.trim() : ''
    if (!trimmedReason) {
      ctx.addIssue({ code:'custom',message:'CREDIT_REASON_REQUIRED',path:['reason'],params:{ code:'CREDIT_REASON_REQUIRED' } })
      valid = false
    } else if ([...trimmedReason].length > 500) {
      invalid('reason')
      valid = false
    }
    const version = input.expectedVersion
    const versionValid = typeof version === 'string' &&
      /^(0|[1-9]\d{0,18})$/.test(version) &&
      BigInt(version) < BigInt('9223372036854775807')
    if (!versionValid) { invalid('expectedVersion'); valid = false }
    if (Object.keys(input).some(key => !policyKeys.has(key))) { invalid(); valid = false }
    const creditLimit = input.creditLimit
    let normalizedCreditLimit: string | null | undefined
    if (creditLimit !== undefined) {
      if (creditLimit === null) normalizedCreditLimit = null
      else if (typeof creditLimit === 'string' || typeof creditLimit === 'number') {
        try {
          normalizedCreditLimit = toDbAmount(amountFromMinor(minorFromAmount(creditLimit,currency),currency),currency)
        } catch { invalid('creditLimit'); valid = false }
      } else { invalid('creditLimit'); valid = false }
    }
    const blockStatus = input.blockStatus
    let normalizedBlockStatus: 'active' | 'credit_only' | 'full' | undefined
    if (blockStatus !== undefined) {
      if (typeof blockStatus === 'string' && (blockStatuses as readonly string[]).includes(blockStatus)) {
        normalizedBlockStatus = blockStatus as 'active' | 'credit_only' | 'full'
      } else { invalid('blockStatus'); valid = false }
    }
    const displayReason = input.displayReason
    let normalizedDisplayReason: 'contact_management' | 'payment_review' | null | undefined
    if (displayReason !== undefined) {
      if (displayReason === null ||
          (typeof displayReason === 'string' && (displayReasons as readonly string[]).includes(displayReason))) {
        normalizedDisplayReason = displayReason as 'contact_management' | 'payment_review' | null
      } else { invalid('displayReason'); valid = false }
    }
    const hasCreditLimit = creditLimit !== undefined
    const hasBlockStatus = blockStatus !== undefined
    const hasDisplayReason = displayReason !== undefined
    const combinationValid = hasCreditLimit
      ? !hasBlockStatus && !hasDisplayReason
      : hasBlockStatus && hasDisplayReason &&
        (blockStatus === 'active') === (displayReason === null)
    if (!combinationValid) { invalid(); valid = false }
    if (!valid) return z.NEVER
    return {
      expectedVersion: version as string,
      reason: trimmedReason,
      ...(hasCreditLimit ? { creditLimit: normalizedCreditLimit as string | null } : {}),
      ...(hasBlockStatus ? { blockStatus: normalizedBlockStatus as 'active' | 'credit_only' | 'full' } : {}),
      ...(hasDisplayReason ? { displayReason: normalizedDisplayReason as 'contact_management' | 'payment_review' | null } : {}),
    }
  })
}

export const customerTagSchema = z.object({
  name:z.string().refine(v => !/\p{Cc}/u.test(v)).transform(v => v.normalize('NFC').trim())
    .refine(v => [...v].length >= 1 && [...v].length <= 64),
}).strict()

// POST /api/customers/[id]/credit
const creditTransactionTypeValues = ['add', 'refund', 'use', 'adjustment'] as const
export const customerCreditSchema = z.object({
  amount: z.coerce.number().refine(v => v !== 0, 'Amount cannot be zero'),
  type: z.enum(creditTransactionTypeValues).default('add'),
  notes: z.string().max(5000).nullish(),
  referenceType: z.string().max(100).default('manual'),
  referenceId: z.string().uuid().optional(),
})
