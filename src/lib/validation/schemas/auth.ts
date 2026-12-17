import { z } from 'zod'
import { emailSchema, phoneSchema, passwordSchema, shortTextSchema, supportedCurrencySchema } from './common'
import { accountPhoneSchema } from './account'

/**
 * The language of a self-service flow.
 *
 * The flow conveys a choice of presentation, never proof of the mailbox, so
 * it is never a refusal of the request: a value that names no supported
 * language is an absent value, and the flow then ends at Arabic, the product
 * default.
 */
const flowLocaleSchema = z.preprocess(
  (value) => (value === 'ar' || value === 'en' ? value : undefined),
  z.enum(['ar', 'en']).optional(),
)

// POST /api/auth/forgot-password
export const forgotPasswordSchema = z.object({
  email: emailSchema,
  // The language of the recovery flow, for the message the recipient gets.
  locale: flowLocaleSchema,
})

// POST /api/register/check-email
export const checkEmailSchema = z.object({
  email: emailSchema,
})

// POST /api/register/send-otp
export const sendOtpSchema = z.object({
  email: emailSchema,
  type: z.enum(['registration', 'password_reset']).default('registration'),
  // The language of the signup flow, for the message the recipient gets.
  locale: flowLocaleSchema,
})

// POST /api/register/verify-otp
export const verifyOtpSchema = z.object({
  email: emailSchema,
  otp: z.string().min(1, 'Verification code is required'),
  type: z.enum(['registration', 'password_reset']).default('registration'),
})

// POST /api/register
export const registerSchema = z.object({
  fullName: shortTextSchema,
  email: emailSchema,
  password: passwordSchema,
  country: z.string().min(2).max(2, 'Country must be a 2-letter code'),
  // Accepted so an unsupported currency is rejected before the account is created, but the
  // currency of the account is always derived from its country.
  currency: supportedCurrencySchema.optional(),
  phone: phoneSchema,
  verificationToken: z.string().optional(),
  tosAcceptedAt: z.string().min(1, 'Terms of Service acceptance is required'),
})

// POST /api/auth/reset-password
export const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Token is required').optional(),
  newPassword: passwordSchema,
})

// POST /api/invites/[token]/accept
export const acceptInviteSchema = z.object({
  fullName: z.string().trim().min(1).max(255).optional(),
  // Strength is enforced by the route for new accounts; for existing accounts
  // this is only a credential to verify against the stored hash.
  password: z.string().min(1).max(128).optional(),
  phone: phoneSchema.optional(),
})

// POST /api/auth/staff-forgot-password
export const staffForgotPasswordSchema = z.object({
  email: emailSchema,
  tenantSlug: z.string().min(1, 'Company slug is required'),
  // The language of the recovery flow, for the message the recipient gets.
  locale: flowLocaleSchema,
})

// POST /api/auth/staff-reset-password
export const staffResetPasswordSchema = z.object({
  tenantSlug: z.string().min(1).optional(),
  token: z.string().min(1, 'Token is required').optional(),
  newPassword: passwordSchema,
})

// PUT /api/account/password
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: passwordSchema,
})

// PUT /api/account/profile
export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(1).max(255).optional(),
  // The phone number of an account is optional: an account created with Google
  // has none. A null clears the stored number, a missing value leaves it as it is.
  phone: accountPhoneSchema,
  country: z.string().min(2).max(2).optional(),
})

// POST /api/account/messages
export const createMessageSchema = z.object({
  subject: z.string().trim().min(1, 'Subject is required').max(255),
  message: z.string().trim().min(1, 'Message is required').max(5000),
  category: z.enum(['general', 'billing', 'technical', 'feature_request', 'bug_report']).default('general'),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
})

// GET /api/account/messages
export const messagesListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().max(50).optional(),
})
