import type { GatewayProvider } from './types'

/**
 * The fields of the customer a provider requires at a checkout.
 *
 * A provider that is asked for a checkout without one of them answers 4xx, and
 * the answer of the provider is the only place that knows it. The server
 * checks the fields here before it asks, so a link is refused with what the
 * member of the company has to do instead of with a failure of the provider.
 */

/** A field of the customer a provider may require. */
export type CustomerField = 'name' | 'email'

/**
 * The customer fields each provider requires, as its contract publishes them.
 *
 * - Tap (https://developers.tap.company/reference/create-a-charge): the
 *   `customer` object is required and it requires `first_name` and `email`.
 *   The connector sends the name as `first_name` and the email as `email`.
 * - UPayments (https://developers.upayments.com/reference/addcharge): the
 *   `customer` object is optional and every field of it (`uniqueId`, `name`,
 *   `email`, `mobile`) is optional. The connector leaves the mobile out when
 *   it cannot be read, which the contract allows.
 * - MyFatoorah (https://docs.myfatoorah.com/docs/send-payment): `CustomerName`
 *   is required; `CustomerEmail` is required only for a notification by email,
 *   and the connector asks for a link only (`NotificationOption: 'LNK'`).
 */
export const REQUIRED_CUSTOMER_FIELDS: Record<GatewayProvider, readonly CustomerField[]> = {
  myfatoorah: ['name'],
  tap: ['name', 'email'],
  upayments: [],
}

/** The customer fields a provider requires. */
export function requiredCustomerFields(provider: GatewayProvider): readonly CustomerField[] {
  return REQUIRED_CUSTOMER_FIELDS[provider]
}

/**
 * The fields of a provider that the customer does not fill.
 *
 * The customer is the one that would be sent to the provider: a field is
 * missing when it is absent, empty or only spaces.
 */
export function missingCustomerFields(
  provider: GatewayProvider,
  customer: { name?: string | null; email?: string | null } | null | undefined,
): CustomerField[] {
  const filled = (value: string | null | undefined): boolean =>
    typeof value === 'string' && value.trim() !== ''

  return requiredCustomerFields(provider).filter((field) => !filled(customer?.[field]))
}

/** The name of a provider, as a sentence writes it. */
export function providerName(provider: GatewayProvider): string {
  if (provider === 'myfatoorah') return 'MyFatoorah'
  if (provider === 'tap') return 'Tap'
  if (provider === 'upayments') return 'UPayments'
  return provider
}

/**
 * The words of a missing field, in both languages of the product.
 *
 * They are the words of the answer of the server: a caller that shows the
 * answer of the server in one language, and a screen that has its own words
 * for the same code, say the same thing.
 */
export function customerFieldRequiredMessage(
  provider: GatewayProvider,
  field: CustomerField,
): { en: string; ar: string } {
  const name = providerName(provider)
  if (field === 'email') {
    return {
      en: `Add the customer's email to send a ${name} payment link`,
      ar: `أضف البريد الإلكتروني للعميل لإرسال رابط دفع ${name}`,
    }
  }
  return {
    en: `Add the customer's name to send a ${name} payment link`,
    ar: `أضف اسم العميل لإرسال رابط دفع ${name}`,
  }
}

/**
 * The shape of an email the product accepts.
 *
 * It is deliberately plain: the provider is the one that decides whether an
 * address exists. What is refused here is a text that is not an address at all.
 */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The longest email the product stores; the column of the customer is 255. */
export const CUSTOMER_EMAIL_MAX_LENGTH = 254

/** Whether a text is an email the product accepts. */
export function isCustomerEmail(value: string): boolean {
  const text = value.trim()
  return text.length <= CUSTOMER_EMAIL_MAX_LENGTH && EMAIL_SHAPE.test(text)
}
