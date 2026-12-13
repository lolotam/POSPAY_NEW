'use client'

import { useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { parseInstant } from '@/i18n/formatting'

/**
 * The relative time of a moment, in the language of the screen.
 *
 * The thresholds are the ones the account header always used: under a
 * minute reads "now", under an hour reads the minutes, under a day the
 * hours, under a week the days, and anything older reads an absolute date.
 * The words live in the account namespace, next to the other account words.
 *
 * The moment the distance is measured from is passed in, so a test can pin
 * the clock instead of reading the wall clock; a list that states none reads
 * the clock of the screen, so every row of the list is measured from the
 * same instant (station 2.7).
 *
 * The absolute date is read through the shared layer, in the language and in
 * the effective zone of the presentation.
 */
export function useRelativeTime() {
  const t = useTranslations('account')
  const formatting = useFormatting()

  return useCallback(
    (date: string, now?: Date): string => {
      const reference = now ?? formatting.context.referenceTime
      const moment = parseInstant(date)
      if (!moment) return '-'
      const diff = reference.getTime() - moment.getTime()

      if (diff < 60000) return t('common.time.justNow')
      if (diff < 3600000) {
        const count = Math.floor(diff / 60000)
        return t('common.time.minutesAgo', { count, countText: String(count) })
      }
      if (diff < 86400000) {
        const count = Math.floor(diff / 3600000)
        return t('common.time.hoursAgo', { count, countText: String(count) })
      }
      if (diff < 604800000) {
        const count = Math.floor(diff / 86400000)
        return t('common.time.daysAgo', { count, countText: String(count) })
      }
      return formatting.formatCivilDate(moment)
    },
    [t, formatting],
  )
}
