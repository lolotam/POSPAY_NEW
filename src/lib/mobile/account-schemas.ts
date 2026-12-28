import { z } from 'zod'
import { userRoleEnum } from '@/lib/db/schema'
import { createCompanySchema } from '@/lib/validation/schemas/account'
import { registerSchema } from '@/lib/validation/schemas/auth'
import { emailSchema, passwordSchema, shortTextSchema } from '@/lib/validation/schemas/common'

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
// a null clears it. The number is profile data of the tenant user, never the
// account phone and never a credential. The characters are validated on the
// RAW value exactly like the native validator of the app (digits plus the
// + ( ) - . separators and spaces), 7 to 15 digits and at most 20 characters,
// BEFORE any normalization, so a value the app itself refuses ("50001234x99")
// never reaches the store in a normalized shape. Normalization keeps the
// optional leading plus and the digits.
const CONTACT_PHONE_PATTERN = /^[+0-9(). -]+$/
export const mobileContactPhoneSchema = z.string().max(20)
  .refine((value) => CONTACT_PHONE_PATTERN.test(value))
  .refine((value) => {
    const digits = value.replace(/\D/g, '')
    return digits.length >= 7 && digits.length <= 15
  })
  .transform((value) => {
    // The separators are stripped first, then the remainder is tested for a
    // leading plus: "(+965) 5000 1234" keeps its prefix as "+96550001234",
    // while a plain local number stays exactly "50001234".
    const stripped = value.replace(/[(). -]/g, '')
    return stripped.startsWith('+') ? `+${value.replace(/\D/g, '')}` : value.replace(/\D/g, '')
  })
export const mobileContactSchema = z.strictObject({
  tenantId: mobileUuid,
  userId: mobileUuid,
  phone: z.union([mobileContactPhoneSchema, z.null()]),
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
