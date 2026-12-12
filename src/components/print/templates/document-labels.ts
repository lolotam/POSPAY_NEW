'use client'

import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, dirOf, toAppLocale, type AppLocale } from '@/i18n/config'

/** The translator of the print namespace. */
export type PrintTranslator = ReturnType<typeof useTranslations<'print'>>

/**
 * The status values the product names in a printed document.
 *
 * A status the product does not know is written as it is: the value belongs to
 * the record, not to the interface.
 */
const KNOWN_STATUSES = new Set([
  'draft',
  'pending',
  'submitted',
  'confirmed',
  'partially_fulfilled',
  'fulfilled',
  'invoiced',
  'cancelled',
  'in_progress',
  'waiting_parts',
  'ready',
  'completed',
  'approved',
  'price_adjusted',
  'rejected',
  'requires_reinspection',
  'invoice_created',
  'pending_approval',
  'in_transit',
  'partially_paid',
  'paid',
])

/** The priority values the product names in a printed document. */
const KNOWN_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent'])

/** The payment methods the product names in a printed document. */
const KNOWN_PAYMENT_METHODS = new Set([
  'cash',
  'card',
  'bank_transfer',
  'mobile_payment',
  'gift_card',
  'knet',
  'layaway',
  'credit',
  'online',
  'cheque',
])

/**
 * The language and the words of a printed document.
 *
 * The document renders in the language of the preview that opened it, which is
 * the language of the page that opened the preview. The direction of the
 * document follows that language.
 */
export function usePrintDocument() {
  const t = useTranslations('print')
  const locale = useLocale()
  const activeLocale: AppLocale = toAppLocale(locale) ?? DEFAULT_LOCALE

  /** The name of a status, or the status itself when the product has no name for it. */
  const statusLabel = (status: string): string =>
    KNOWN_STATUSES.has(status)
      ? t(`statusLabels.${status}` as Parameters<PrintTranslator>[0])
      : status

  /** The name of a priority, or the priority itself when the product has no name for it. */
  const priorityLabel = (priority: string): string =>
    KNOWN_PRIORITIES.has(priority)
      ? t(`priorityLabels.${priority}` as Parameters<PrintTranslator>[0])
      : priority

  /** The name of a payment method, or the method itself when the product has no name for it. */
  const paymentMethodLabel = (method: string): string =>
    KNOWN_PAYMENT_METHODS.has(method)
      ? t(`paymentMethods.${method}` as Parameters<PrintTranslator>[0])
      : method

  return {
    t,
    locale: activeLocale,
    dir: dirOf(activeLocale),
    statusLabel,
    priorityLabel,
    paymentMethodLabel,
  }
}
