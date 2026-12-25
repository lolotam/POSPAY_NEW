import { z } from 'zod'
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'

const branchId = z.uuid()
const revision = z.int().positive()
const orderTypes = z.array(z.enum(RESTAURANT_ORDER_TYPES)).max(RESTAURANT_ORDER_TYPES.length)
  .refine(types => new Set(types).size === types.length)
  .transform(types => RESTAURANT_ORDER_TYPES.filter(type => types.includes(type)))

export const displayBranch = z.strictObject({ branchId })
export const updateDisplayPolicy = z.strictObject({
  branchId, enabled: z.boolean(), orderTypes, expectedRevision: z.int().nonnegative(),
}).refine(p => !p.enabled || p.orderTypes.length > 0, { path: ['orderTypes'] })
export const registerDisplay = z.strictObject({
  branchId, label: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u), expectedPolicyRevision: revision,
})
export const displayDevice = z.strictObject({ branchId, expectedDeviceRevision: revision })
export const reassignDisplay = displayDevice.extend({ targetBranchId: branchId })
  .refine(d => d.branchId.toLowerCase() !== d.targetBranchId.toLowerCase())
export const activateDisplay = z.strictObject({ pairing: z.string().regex(/^[A-Za-z0-9_-]{32,512}$/) })
export const guestQuery = z.strictObject({})
export const pickup = z.strictObject({
  expectedPreparationRevision: z.string().regex(/^[1-9][0-9]{0,18}$/).refine(v => v.length < 19 || v <= '9223372036854775807'),
  paymentChecked: z.literal(true),
})

export function validationRefusal(result: z.ZodSafeParseResult<unknown>) {
  if (result.success) return null
  const issues = result.error.issues
  let code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' | 'CUSTOMER_DISPLAY_INVALID_TYPES'
    | 'CUSTOMER_DISPLAY_BRANCH_REQUIRED' | 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED' = 'CUSTOMER_DISPLAY_INVALID_REQUEST'
  if (issues.every(issue => issue.path[0] === 'branchId')) code = 'CUSTOMER_DISPLAY_BRANCH_REQUIRED'
  if (issues.every(issue => issue.path[0] === 'orderTypes')) code = 'CUSTOMER_DISPLAY_INVALID_TYPES'
  if (issues.every(issue => issue.path[0] === 'paymentChecked')) code = 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED'
  return { status: 400 as const, error: code, code }
}
