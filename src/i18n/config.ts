/**
 * The languages of the app (not the landing site, which keeps its own
 * URL-based dictionary in `src/components/landing/i18n`).
 *
 * Owner decisions 2026-12-05 (docs/pospay/specs/i18n-foundation.md): only
 * Arabic and English are offered, and Arabic text uses Latin digits.
 */

export const LOCALES = ['ar', 'en'] as const
export type AppLocale = (typeof LOCALES)[number]

/**
 * Arabic is the product default (owner decision A1, 2026-12-05). Station 2.3
 * translated the sales and POS screens, so a visitor with no language cookie
 * and no account preference now sees the app in Arabic, right to left.
 */
export const DEFAULT_LOCALE: AppLocale = 'ar'

/** The cookie that caches the chosen language for every request. */
export const LOCALE_COOKIE = 'pp_locale'

/** One year; the choice is also saved on the account when signed in. */
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** The tags `Intl` formats with: Arabic keeps Latin digits (decision D1). */
const INTL_LOCALES: Record<AppLocale, string> = {
  ar: 'ar-KW-u-nu-latn',
  en: 'en-US',
}

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** A stored or cookie value as a supported locale, or `null`. */
export function toAppLocale(value: unknown): AppLocale | null {
  return isAppLocale(value) ? value : null
}

export function dirOf(locale: AppLocale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}

export function intlLocaleOf(locale: AppLocale): string {
  return INTL_LOCALES[locale]
}

/**
 * The language of a request: the cookie, then the signed-in account's
 * preference, then the product default (no company default, decision B2).
 */
export function resolveLocale(cookieValue: unknown, accountLanguage: unknown): AppLocale {
  return toAppLocale(cookieValue) ?? toAppLocale(accountLanguage) ?? DEFAULT_LOCALE
}
