'use client'

import { useLocale } from 'next-intl'
import { DEFAULT_LOCALE, intlLocaleOf, toAppLocale } from '@/i18n/config'

/** The UI locale tag, including the app's Latin-digit convention. */
export function useMoneyLocale(): string {
  return intlLocaleOf(toAppLocale(useLocale()) ?? DEFAULT_LOCALE)
}
