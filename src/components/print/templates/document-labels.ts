'use client'

import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, dirOf, toAppLocale, type AppLocale } from '@/i18n/config'
import { compareMoney } from '@/lib/money'
import { usePrintFormatting } from '../print-formatting'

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
 *
 * The formatters of the document come from the captured context of the print
 * (station 2.7h): the language, the date pattern, the clock, the zone and the
 * currency of the document are the ones the document was captured with.
 */
export function usePrintDocument() {
  const t = useTranslations('print')
  const locale = useLocale()
  const activeLocale: AppLocale = toAppLocale(locale) ?? DEFAULT_LOCALE
  const formatting = usePrintFormatting()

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
    /** The formatters of the captured context of the document. */
    formatting,
  }
}

/**
 * The exact decimal text of a quantity, without the zeros it does not need.
 *
 * A quantity is stored as a decimal and it keeps the value it was written
 * with; the zeros at its end are the scale of the column and not a part of the
 * quantity a person reads. The text is exact: no digit of the value is lost,
 * and the presentation groups it afterwards.
 */
export function quantityText(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null

  const trimmed = typeof value === 'number' ? String(value) : value.trim()
  if (trimmed === '') return null

  const negative = trimmed.startsWith('-')
  const unsigned = negative ? trimmed.slice(1) : trimmed
  const point = unsigned.indexOf('.')
  if (point === -1) return trimmed

  const whole = unsigned.slice(0, point)
  const fraction = unsigned.slice(point + 1).replace(/0+$/, '')

  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

/**
 * The exact decimal text of a quantity, or null when the value is not one.
 *
 * A stored quantity is a decimal text. A value that is not a decimal (an
 * empty column, a value the browser cannot read) is not a quantity: the
 * document leaves it out of its sums instead of adding a NaN to them.
 */
export function decimalQuantityText(
  value: string | number | null | undefined,
): string | null {
  const text = quantityText(value)
  if (text === null) return null

  return /^-?\d+(\.\d+)?$/.test(text) ? text : null
}

/**
 * Whether a stored amount is above zero.
 *
 * The comparison is the one of the money module, so the amount is read at the
 * minor unit of its currency and never as a float. An amount that cannot be
 * read is not an amount above zero: the document shows nothing for it.
 */
export function isPositiveAmount(
  value: string | null | undefined,
  currency: string,
): boolean {
  if (!value) return false

  try {
    return compareMoney(value, '0', currency) > 0
  } catch {
    return false
  }
}
