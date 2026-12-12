/**
 * The server adapter of the formatting layer of station 2.7.
 *
 * The server reads the language of the request with next-intl and takes the
 * authorized settings of the caller. The settings are resolved once, before
 * the rows are rendered, and the formatters of the request are reused, so a
 * hundred rows never read the settings again.
 *
 * The cache of React keeps the formatting of a request local: outside a
 * request the function simply runs, and no state survives the call.
 */

import { cache } from 'react'
import { getLocale } from 'next-intl/server'
import { toAppLocale, DEFAULT_LOCALE } from './config'
import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
  type Formatting,
  type FormattingChannel,
} from './formatting'

/** The authorized settings of the tenant or of the document. */
export interface ServerFormattingSettings {
  /** The date pattern of the tenant. */
  dateFormat?: string | null
  /** The clock of the tenant. */
  timeFormat?: string | null
  /** The zone of the tenant. */
  timeZone?: string | null
  /** The operating currency of the tenant or of the document. */
  currency?: string | null
}

/** What a server surface asks the formatting layer for. */
export interface ServerFormattingOptions extends ServerFormattingSettings {
  /** The surface the value is shown on. */
  channel?: FormattingChannel
  /** The instant every relative time of this rendering is measured from. */
  referenceTime?: Date
  /** The zone of the document or of the event, when there is one. */
  documentTimeZone?: string | null
  /** The zone of the authorized branch, when there is one. */
  branchTimeZone?: string | null
  /** True when the report spans more than one branch. */
  aggregate?: boolean
}

/**
 * The formatting of one request.
 *
 * The arguments are the plain values of the context, so the cache of the
 * request recognizes the same settings and hands back the same formatters.
 */
const buildFormatting = cache(
  async (
    locale: string,
    channel: FormattingChannel,
    dateFormat: string | null,
    timeFormat: string | null,
    timeZone: string | null,
    currency: string | null,
    referenceMs: number | null,
    documentTimeZone: string | null,
    branchTimeZone: string | null,
    aggregate: boolean,
  ): Promise<Formatting> => {
    const appLocale = toAppLocale(locale) ?? DEFAULT_LOCALE

    return createFormatting({
      locale: appLocale,
      channel,
      dateFormat: resolveDateFormat(dateFormat, appLocale),
      timeFormat: resolveTimeFormat(timeFormat),
      timeZone: resolveTimeZone({
        documentTimeZone,
        branchTimeZone,
        tenantTimeZone: timeZone,
        aggregate,
      }),
      currency: currency ?? null,
      // Without a clock of its own the request keeps the first one it read.
      referenceTime: referenceMs === null ? new Date() : new Date(referenceMs),
    })
  },
)

/**
 * The formatting of the request, in the language of the request and with the
 * authorized settings of the caller.
 *
 * The settings are the ones the caller has already read; this adapter never
 * reads a row, so it cannot read one row too often or read one of another
 * tenant.
 */
export async function getServerFormatting(
  options: ServerFormattingOptions = {},
): Promise<Formatting> {
  const locale = await getLocale()
  const referenceMs = options.referenceTime ? options.referenceTime.getTime() : null

  return buildFormatting(
    locale,
    options.channel ?? 'screen',
    options.dateFormat ?? null,
    options.timeFormat ?? null,
    options.timeZone ?? null,
    options.currency ?? null,
    referenceMs,
    options.documentTimeZone ?? null,
    options.branchTimeZone ?? null,
    options.aggregate === true,
  )
}
