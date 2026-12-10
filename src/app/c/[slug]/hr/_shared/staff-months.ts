'use client'

import { useTranslations } from 'next-intl'

/**
 * The payroll month captions of the staff namespace.
 *
 * The month keys are literal so the message typing stays exact, and the
 * returned arrays are indexed by the payroll month number minus one. The
 * numbers themselves are never reformatted here; station 2.7 owns numbers,
 * dates and currency.
 */
export function useStaffMonths() {
  const t = useTranslations('staff')

  const short = [
    t('common.months.short.jan'),
    t('common.months.short.feb'),
    t('common.months.short.mar'),
    t('common.months.short.apr'),
    t('common.months.short.may'),
    t('common.months.short.jun'),
    t('common.months.short.jul'),
    t('common.months.short.aug'),
    t('common.months.short.sep'),
    t('common.months.short.oct'),
    t('common.months.short.nov'),
    t('common.months.short.dec'),
  ]

  const full = [
    t('common.months.full.jan'),
    t('common.months.full.feb'),
    t('common.months.full.mar'),
    t('common.months.full.apr'),
    t('common.months.full.may'),
    t('common.months.full.jun'),
    t('common.months.full.jul'),
    t('common.months.full.aug'),
    t('common.months.full.sep'),
    t('common.months.full.oct'),
    t('common.months.full.nov'),
    t('common.months.full.dec'),
  ]

  return { short, full }
}
