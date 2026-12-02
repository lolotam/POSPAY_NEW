/**
 * Public contact addresses for the platform operator.
 * Set these per deployment; the defaults are placeholders, not real inboxes.
 * NEXT_PUBLIC_* values are inlined into client bundles at build time.
 */
export const PLATFORM_DOMAIN = process.env.NEXT_PUBLIC_BASE_DOMAIN || 'example.com'

export const CONTACT_EMAILS = {
  support: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || `support@${PLATFORM_DOMAIN}`,
  hello: process.env.NEXT_PUBLIC_CONTACT_EMAIL || `hello@${PLATFORM_DOMAIN}`,
  noreply:
    process.env.SYSTEM_EMAIL_FROM ||
    process.env.NEXT_PUBLIC_SYSTEM_EMAIL_FROM ||
    `noreply@${PLATFORM_DOMAIN}`,
} as const
