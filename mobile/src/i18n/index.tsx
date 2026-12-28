import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { deviceLocale, directionFor, isLocale, type Locale } from './locale'
import { ar } from './messages/ar'
import { en, type MessageKey } from './messages/en'

const CATALOGS: Record<Locale, Record<MessageKey, string>> = { ar, en }

interface I18n {
  locale: Locale
  t: (key: MessageKey) => string
  setLocale: (locale: Locale) => void
}

const I18nContext = createContext<I18n | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  // Both catalogs ship inside the app, so the first paint already speaks the device language.
  const [locale, setCurrentLocale] = useState<Locale>(deviceLocale)
  const setLocale = useCallback((next: Locale) => {
    if (isLocale(next)) setCurrentLocale(next)
  }, [])

  // Before the first paint, so a page that defaults to Arabic never flashes for an English device.
  useLayoutEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = directionFor(locale)
  }, [locale])

  const value = useMemo<I18n>(
    () => ({
      locale,
      t: (key: MessageKey) => CATALOGS[locale][key],
      setLocale,
    }),
    [locale, setLocale],
  )

  return (
    <I18nContext value={value}>
      <div lang={locale} dir={directionFor(locale)}>
        {children}
      </div>
    </I18nContext>
  )
}

export function useI18n(): I18n {
  const value = useContext(I18nContext)
  if (value === null) throw new Error('useI18n must be used inside I18nProvider')
  return value
}
