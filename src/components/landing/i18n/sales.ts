/**
 * The sales contact of the landing site.
 *
 * The number is never written in the code: it comes from the environment, and
 * a value that is not a plain phone number is ignored. While no number is set,
 * the offer and the contact page fall back to the contact page itself.
 */

/** A phone number as the environment may hold it: digits and one leading `+`. */
const PHONE_PATTERN = /^\+?\d+$/

/** The number when it is a plain phone number, and `null` for anything else. */
function readPhone(value: string | undefined): string | null {
  const candidate = value?.trim()
  if (!candidate || !PHONE_PATTERN.test(candidate)) return null

  return candidate
}

export interface SalesContact {
  /** The number to call, or `null` when the environment holds none. */
  phone: string | null
  /** The WhatsApp link of the number, or `null` when the environment holds none. */
  whatsappHref: string | null
}

/** The sales numbers of this deployment, read from the environment. */
export function getSalesContact(): SalesContact {
  const phone = readPhone(process.env.NEXT_PUBLIC_SALES_PHONE)
  const whatsapp = readPhone(process.env.NEXT_PUBLIC_SALES_WHATSAPP)

  return {
    phone,
    whatsappHref: whatsapp ? `https://wa.me/${whatsapp.replace('+', '')}` : null,
  }
}

/** Whether this deployment has a number the visitor can call or message. */
export function hasSalesContact(sales: SalesContact): boolean {
  return Boolean(sales.phone || sales.whatsappHref)
}
