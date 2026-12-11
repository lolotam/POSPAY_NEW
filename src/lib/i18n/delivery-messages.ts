import type { AppLocale } from '@/i18n/config'
import enCommunications from '../../../messages/en/communications.json'
import arCommunications from '../../../messages/ar/communications.json'

/**
 * The messages that the product composes for a recipient.
 *
 * The screens read their own namespaces with `useTranslations`, but the
 * messages that leave the product (mail and SMS) are composed on the server,
 * in the language of the recipient. This module is the one place that reads
 * the `communications` namespace outside a React tree.
 */
export type DeliveryMessages = typeof enCommunications

/** The value of a placeholder of a delivery message. */
export type DeliveryValues = Record<string, string | number>

const CATALOGUES: Record<AppLocale, DeliveryMessages> = {
  en: enCommunications,
  ar: arCommunications as unknown as DeliveryMessages,
}

/**
 * The value at a dotted path of the catalogue, or `null` when the path names
 * nothing. A path is never built from a response of the server, so a message
 * that does not exist is a programming mistake, not a runtime input.
 */
function lookup(catalogue: unknown, path: string): string | null {
  let node: unknown = catalogue

  for (const part of path.split('.')) {
    if (typeof node !== 'object' || node === null) return null
    node = (node as Record<string, unknown>)[part]
  }

  return typeof node === 'string' ? node : null
}

/**
 * Fill the placeholders of a message.
 *
 * A placeholder with no value keeps its text, so a missing value shows the
 * placeholder instead of an empty hole. The braces are the only syntax the
 * delivery messages use.
 */
export function fillDeliveryPlaceholders(template: string, values: DeliveryValues = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  )
}

/**
 * One message of the `communications` namespace, in one language, with its
 * placeholders filled.
 */
export function deliveryMessage(
  locale: AppLocale,
  path: string,
  values: DeliveryValues = {},
): string {
  const template = lookup(CATALOGUES[locale], path)
  if (template === null) return ''
  return fillDeliveryPlaceholders(template, values)
}

/** The whole catalogue of the delivery messages in one language. */
export function deliveryCatalogue(locale: AppLocale): DeliveryMessages {
  return CATALOGUES[locale]
}
