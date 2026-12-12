'use client'

/**
 * The client adapter of the formatting layer of station 2.7.
 *
 * The hook reads the language of the screen and the authorized settings of
 * the company, and hands back the formatters of that context. The same
 * context keeps the same formatters, so a list of a hundred rows builds no
 * formatter of its own.
 */

import { useMemo, useState } from 'react'
import { useLocale } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useFormattingClock } from '@/components/i18n/FormattingClockProvider'
import { DEFAULT_LOCALE, toAppLocale } from '@/i18n/config'
import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
  type Formatting,
  type FormattingChannel,
} from '@/i18n/formatting'

/** What a client surface asks the formatting layer for. */
export interface UseFormattingOptions {
  /** The surface the value is shown on. */
  channel?: FormattingChannel
  /** The instant every relative time of this rendering is measured from. */
  referenceTime?: Date
  /**
   * The authorized business zone of the surface, when it is not the zone of
   * the tenant: the zone of a selected branch, for instance.
   */
  timeZone?: string | null
  /** The date pattern of the tenant. */
  dateFormat?: string | null
  /** The clock of the tenant. */
  timeFormat?: string | null
  /** The operating currency of the tenant. */
  currency?: string | null
}

/**
 * The formatters of the screen.
 *
 * The language, the settings of the company, the zone of the surface and the
 * clock of the screen decide the context; the context decides the
 * formatters. A change of any of them rebuilds the formatters, and nothing
 * else does.
 */
export function useFormatting(options?: UseFormattingOptions): Formatting {
  const locale = useLocale()
  const company = useCompanyOptional()
  const clock = useFormattingClock()

  // The clock of the screen, or a clock of its own for a surface that has none.
  const [fallbackClock] = useState(() => new Date())
  const referenceTime = options?.referenceTime ?? clock ?? fallbackClock

  const channel = options?.channel ?? 'screen'
  const dateFormat = options?.dateFormat ?? company?.dateFormat ?? null
  const timeFormat = options?.timeFormat ?? company?.timeFormat ?? null
  const currency = options?.currency ?? company?.currency ?? null
  const timeZone = resolveTimeZone({
    documentTimeZone: options?.timeZone ?? null,
    tenantTimeZone: company?.timezone ?? null,
  })
  const referenceMs = referenceTime.getTime()

  return useMemo(
    () =>
      createFormatting({
        locale: toAppLocale(locale) ?? DEFAULT_LOCALE,
        channel,
        dateFormat: resolveDateFormat(dateFormat, toAppLocale(locale) ?? DEFAULT_LOCALE),
        timeFormat: resolveTimeFormat(timeFormat),
        timeZone,
        currency,
        referenceTime: new Date(referenceMs),
      }),
    [locale, channel, dateFormat, timeFormat, timeZone, currency, referenceMs],
  )
}
