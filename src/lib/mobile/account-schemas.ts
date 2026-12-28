import { z } from 'zod'
import { userRoleEnum } from '@/lib/db/schema'
import { createCompanySchema } from '@/lib/validation/schemas/account'
import { registerSchema } from '@/lib/validation/schemas/auth'
import { emailSchema, passwordSchema, phoneSchema, shortTextSchema } from '@/lib/validation/schemas/common'

export const mobileUuid = z.uuid().transform((id) => id.toLowerCase())
export const mobileRole = z.enum(userRoleEnum.enumValues)
const locale = z.enum(['ar', 'en'])
const tenantSlug = z.string().max(50).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/)
const currentPassword = z.string().min(1).max(128)
const newPassword = passwordSchema.max(128).refine((value) => Buffer.byteLength(value, 'utf8') <= 72)
const branchIds = z.array(mobileUuid).max(100).refine((ids) => new Set(ids).size === ids.length)

export const mobileRegisterSchema = registerSchema.omit({ verificationToken: true, currency: true }).extend({
  password: newPassword,
  phone: registerSchema.shape.phone.optional(),
  tosAcceptedAt: z.iso.datetime({ offset: true }).max(35),
}).strict()

export const mobileForgotSchema = z.strictObject({ email: emailSchema, locale, tenantSlug: tenantSlug.optional() })
export const mobileResetSchema = z.strictObject({
  token: z.string().max(1024).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
  newPassword,
  tenantSlug: tenantSlug.optional(),
})

export const mobileAcceptInviteSchema = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: currentPassword,
  fullName: shortTextSchema.optional(),
  confirmPassword: currentPassword.optional(),
}).refine((input) => {
  if (input.fullName === undefined && input.confirmPassword === undefined) return true
  return !!input.fullName && input.password === input.confirmPassword && newPassword.safeParse(input.password).success
})

export const mobileCreateCompanySchema = createCompanySchema.strict()
export const mobilePreferencesSchema = z.strictObject({ language: locale })
export const mobileRolesSchema = z.strictObject({ tenantId: mobileUuid })
// The tenant-local contact number of one in-scope person: a string sets it and
// a null clears it. The number never carries an authority and is never a
// credential; the same normalization as the account phone applies (digits with
// an optional leading plus, 7-15 digits, at most 20 characters).
export const mobileContactSchema = z.strictObject({
  tenantId: mobileUuid,
  userId: mobileUuid,
  phone: z.union([phoneSchema, z.null()]),
})
export const mobileInviteSchema = z.strictObject({
  tenantId: mobileUuid,
  email: emailSchema,
  role: mobileRole,
  branchIds,
  customRoleId: mobileUuid.optional(),
})

export const mobileAssignmentSchema = mobileInviteSchema.omit({ email: true }).extend({
  version: z.literal(1),
  accessMode: z.enum(['company', 'scoped']),
  issuerUserId: mobileUuid,
  issuerBranchId: mobileUuid,
  recipientAccountId: mobileUuid.nullable(),
  legacyUserId: mobileUuid.nullable(),
}).refine(({ accessMode, branchIds }) => (accessMode === 'scoped') === (branchIds.length > 0))

export const MOBILE_ACCOUNT_ACTIONS = [
  'register', 'forgot-password', 'reset-password', 'accept-invite', 'eligibility',
  'create-company', 'preferences', 'roles', 'invite', 'contact',
] as const

export const mobileAccountActionSchema = z.enum(MOBILE_ACCOUNT_ACTIONS)
