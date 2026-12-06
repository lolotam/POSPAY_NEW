/**
 * Public contact addresses for the platform operator.
 * Set these per deployment; the defaults are placeholders, not real inboxes.
 * NEXT_PUBLIC_* values are inlined into client bundles at build time.
 */
export const PLATFORM_DOMAIN = process.env.NEXT_PUBLIC_BASE_DOMAIN || 'example.com'

/**
 * The public contact phone number.
 *
 * Set NEXT_PUBLIC_CONTACT_PHONE to publish it; when it is empty no phone or
 * WhatsApp link is shown anywhere.
 */
export const CONTACT_PHONE = process.env.NEXT_PUBLIC_CONTACT_PHONE?.trim() || ''

/**
 * The phone number to show to the reader.
 *
 * The environment comes first: it is the deployment wide setting and it wins
 * over the number the administrator saved in the settings of the platform. When
 * the environment holds no phone, the saved number takes its place; when both
 * are empty the result is empty and no phone is shown at all.
 */
export function resolveContactPhone(
  envPhone?: string | null,
  savedPhone?: string | null
): string {
  return envPhone?.trim() || savedPhone?.trim() || ''
}

/**
 * The `tel:` href of a phone number: the digits only, with a leading `+` kept.
 * A spaced number such as `+965 5000 0000` becomes `+96550000000`, because
 * a dialler cannot read the separators. The number shown to the reader keeps
 * its own spacing.
 */
export function toTelHref(phone: string): string {
  const trimmed = phone.trim()
  const prefix = trimmed.startsWith('+') ? '+' : ''

  return `${prefix}${trimmed.replace(/\D/g, '')}`
}

/** The WhatsApp link of CONTACT_PHONE; empty when no phone is set. */
export const CONTACT_WHATSAPP_HREF = CONTACT_PHONE
  ? `https://wa.me/${CONTACT_PHONE.replace(/\D/g, '')}`
  : ''

export const CONTACT_EMAILS = {
  support: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || `support@${PLATFORM_DOMAIN}`,
  hello: process.env.NEXT_PUBLIC_CONTACT_EMAIL || `hello@${PLATFORM_DOMAIN}`,
  noreply:
    process.env.SYSTEM_EMAIL_FROM ||
    process.env.NEXT_PUBLIC_SYSTEM_EMAIL_FROM ||
    `noreply@${PLATFORM_DOMAIN}`,
} as const
