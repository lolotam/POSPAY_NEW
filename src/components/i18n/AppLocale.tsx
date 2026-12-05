'use client'

import { useEffect } from 'react'
import { useLocale } from 'next-intl'
import { dirOf } from '@/i18n/config'
import { writeLocaleCookie } from '@/i18n/cookie'

interface AppLocaleProps {
  /**
   * Write the language to the cookie. Set when the server took it from the
   * signed-in account, so later requests skip the database lookup.
   */
  persist?: boolean
}

/**
 * Keeps `<html lang dir>` on the language of the app page.
 *
 * The boot script in the root layout sets both before the first paint; this
 * component keeps them right after a language switch, because ui-sdk dialogs
 * and menus open in the top layer and read the direction from `<html>`.
 */
export function AppLocale({ persist = false }: AppLocaleProps) {
  const locale = useLocale()

  useEffect(() => {
    const root = document.documentElement
    root.lang = locale
    root.dir = dirOf(locale)
    if (persist) writeLocaleCookie(locale)
  }, [locale, persist])

  return null
}
