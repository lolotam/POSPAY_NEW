/**
 * The captured context of a printed document (station 2.7, part 2.7h).
 *
 * A printed document belongs to a moment: the customer receives the document
 * that was composed when the print began, not the document of the settings of
 * the minute the paper leaves the printer. The context is therefore captured
 * once — before the settings are loaded — and it is kept for the whole life of
 * the preview, of the iframe and of the popup. Reopening the preview captures
 * a new context.
 *
 * The module is framework free: it holds no React and no state of its own, so
 * the client hook, the preview and the tests capture the same context, and the
 * server and the client read the same text.
 */

import { DEFAULT_LOCALE, toAppLocale, type AppLocale } from '@/i18n/config'
import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
  type Formatting,
  type FormattingChannel,
  type TenantDateFormat,
  type TenantTimeFormat,
} from '@/i18n/formatting'

/** The inputs of a capture: the settings of the screen at the moment of the capture. */
export interface PrintContextInput {
  /** The language of the document. */
  locale?: unknown
  /** The date pattern of the tenant, as it is stored. */
  dateFormat?: string | null
  /** The clock of the tenant, as it is stored. */
  timeFormat?: string | null
  /** The zone of the document or of the event, when it has one. */
  documentTimeZone?: string | null
  /** The zone of the authorized branch, when it has one. */
  branchTimeZone?: string | null
  /** The zone of the tenant. */
  tenantTimeZone?: string | null
  /** The operating currency of the tenant or of the document. */
  currency?: string | null
  /** The instant every relative time of the document is measured from. */
  referenceTime?: Date
  /** The surface the document is printed on. */
  channel?: FormattingChannel
}

/**
 * The captured context of a printed document.
 *
 * The context is immutable: the settings of the tenant are resolved when the
 * document is captured, and a change of the screen afterwards does not reach
 * the document that is already open.
 */
export interface PrintContext {
  /** The language of the document. */
  readonly locale: AppLocale
  /** The date pattern of the document, with the convention of its language as the fallback. */
  readonly dateFormat: TenantDateFormat
  /** The clock of the document, or null when the language decides. */
  readonly timeFormat: TenantTimeFormat | null
  /** The effective zone of the document (PM5). */
  readonly timeZone: string
  /** The currency of the document, or null when it has none of its own. */
  readonly currency: string | null
  /** The instant every relative time of the document is measured from. */
  readonly referenceTime: Date
  /** The surface the document is printed on. */
  readonly channel: FormattingChannel
}

/**
 * The context of a printed document, captured from the settings of the screen.
 *
 * The capture happens before the asynchronous work of the print (the loading
 * of the print settings), so the document of a print that starts in Arabic and
 * finishes in English is the Arabic one.
 *
 * The zone follows PM5: the zone of the document or of the event, then the zone
 * of the authorized branch, then the zone of the tenant, then Kuwait.
 */
export function capturePrintContext(input: PrintContextInput = {}): PrintContext {
  const locale = toAppLocale(input.locale) ?? DEFAULT_LOCALE

  return {
    locale,
    // An empty or an unknown setting is not a choice: the language decides
    // (decision D4).
    dateFormat: resolveDateFormat(input.dateFormat, locale),
    timeFormat: resolveTimeFormat(input.timeFormat),
    timeZone: resolveTimeZone({
      documentTimeZone: input.documentTimeZone ?? null,
      branchTimeZone: input.branchTimeZone ?? null,
      tenantTimeZone: input.tenantTimeZone ?? null,
    }),
    currency: input.currency ?? null,
    referenceTime: input.referenceTime ?? new Date(),
    channel: input.channel ?? 'print',
  }
}

/**
 * The formatters of a captured context.
 *
 * The context holds no instance of its own: the instances of the runtime are
 * shared by the process, so a document with a hundred rows builds the
 * formatters of one row.
 */
export function createPrintFormatting(context: PrintContext): Formatting {
  return createFormatting({
    locale: context.locale,
    channel: context.channel,
    dateFormat: context.dateFormat,
    timeFormat: context.timeFormat,
    timeZone: context.timeZone,
    currency: context.currency,
    referenceTime: context.referenceTime,
  })
}
