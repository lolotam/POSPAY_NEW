'use client'

import { useEffect } from 'react'
import { useLocale } from 'next-intl'
import { dirOf } from '@/i18n/config'
import { readLocaleCookie, writeLocaleCookie } from '@/i18n/cookie'

/**
 * Keeps `<html lang dir>` on the language of the app page.
 *
 * The boot script in the root layout sets both before the first paint; this
 * component keeps them right after a language switch, because ui-sdk dialogs
 * and menus open in the top layer and read the direction from `<html>`.
 * When the language came from the account preference (no cookie yet), it
 * writes the cookie so later requests skip the database lookup.
 */
export function AppLocale() {
  const locale = useLocale()

  useEffect(() => {
    const root = document.documentElement
    root.lang = locale
    root.dir = dirOf(locale)
    if (readLocaleCookie() !== locale) writeLocaleCookie(locale)
  }, [locale])

  return null
}
