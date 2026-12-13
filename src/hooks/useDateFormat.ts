'use client'

import { useCallback, useMemo, useState } from 'react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useFormattingClock } from '@/components/i18n/FormattingClockProvider'
import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
} from '@/i18n/formatting'
import { DEFAULT_LOCALE, toAppLocale } from '@/i18n/config'

/**
 * Hook for formatting dates/datetimes using tenant settings.
 * Uses the dateFormat and timeFormat from CompanyContext.
 *
 * The values are presented through the shared layer of station 2.7: the
 * pattern and the clock of the tenant, the zone of the tenant and the
 * language of the screen decide the text, and the civil day of a value never
 * moves with the zone of the machine.
 *
 * The hook reads the language and the settings of the tenant from the shared
 * company context, the way the money hook does (deviation 11 of 2.7b): the
 * screens that call it do not all carry the translation provider, and the
 * context of the tenant is the place the station put them.
 *
 * Usage:
 *   const { fDate, fDateTime } = useDateFormat()
 *   fDate(sale.createdAt)           // "28/01/2026"
 *   fDateTime(sale.createdAt)       // "28/01/2026 2:30 PM"
 */
export function useDateFormat() {
  const { dateFormat, timeFormat, timezone, locale } = useCompany()

  // The clock of the screen, or a clock of its own for a surface that has
  // none: every value of a list is measured from the same instant.
  const clock = useFormattingClock()
  const [fallbackClock] = useState(() => new Date())
  const referenceTime = clock ?? fallbackClock

  const appLocale = toAppLocale(locale) ?? DEFAULT_LOCALE
  const timeZone = useMemo(
    () => resolveTimeZone({ tenantTimeZone: timezone ?? null }),
    [timezone],
  )
  const referenceMs = referenceTime.getTime()

  const formatting = useMemo(
    () =>
      createFormatting({
        locale: appLocale,
        channel: 'screen',
        // The setting is handed over as it is stored: an empty or an unknown
        // value is not a choice, and the language decides (decision D4).
        dateFormat: resolveDateFormat(dateFormat, appLocale),
        timeFormat: resolveTimeFormat(timeFormat),
        timeZone,
        currency: null,
        referenceTime: new Date(referenceMs),
      }),
    [appLocale, dateFormat, timeFormat, timeZone, referenceMs],
  )

  const fDate = useCallback(
    (date: string | Date | null | undefined) => formatting.formatCivilDate(date),
    [formatting],
  )

  const fDateTime = useCallback(
    (date: string | Date | null | undefined) => formatting.formatDateTime(date),
    [formatting],
  )

  return { fDate, fDateTime, dateFormat, timeFormat }
}
