export const LOCALES = ['ar', 'en'] as const

export type Locale = (typeof LOCALES)[number]

// Arabic is the fallback for every other device language.
export const FALLBACK_LOCALE: Locale = 'ar'

export function isLocale(value: unknown): value is Locale {
  return value === 'ar' || value === 'en'
}

export function directionFor(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}

// The device lists its languages by preference; the first one the app speaks wins.
export function resolveLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const primary = language.trim().split(/[-_]/)[0]?.toLowerCase()
    if (primary === 'ar') return 'ar'
    if (primary === 'en') return 'en'
  }
  return FALLBACK_LOCALE
}

export function deviceLocale(): Locale {
  if (typeof navigator === 'undefined') return FALLBACK_LOCALE
  const languages = typeof navigator.languages === 'object' && navigator.languages !== null ? navigator.languages : []
  return resolveLocale(languages.length > 0 ? Array.from(languages) : [navigator.language])
}
