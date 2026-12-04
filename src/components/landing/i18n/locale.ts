/**
 * The language helpers of the landing site.
 *
 * Arabic is the default: a path without a prefix is Arabic, and the English
 * pages live under `/en`. The helpers keep that decision in one place, so a
 * link, a direction and a dictionary always agree.
 */

import { DEFAULT_LOCALE, type LandingLocale } from './types'

/** The prefix of the English half of the landing site. */
const EN_PREFIX = '/en'

/** Drops the trailing slash, so `/features/` and `/features` name the same route. */
function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1)
  return pathname
}

/**
 * The language of a path.
 *
 * `/en` and everything below it is English; every other path is Arabic.
 */
export function localeFromPathname(pathname: string | null | undefined): LandingLocale {
  if (!pathname) return DEFAULT_LOCALE

  const path = normalizePath(pathname)
  if (path === EN_PREFIX || path.startsWith(`${EN_PREFIX}/`)) return 'en'

  return DEFAULT_LOCALE
}

/**
 * The path without its language prefix: `/en/features` becomes `/features`,
 * `/en` becomes `/`.
 */
export function stripLocale(pathname: string): string {
  const path = normalizePath(pathname)

  if (path === EN_PREFIX) return '/'
  if (path.startsWith(`${EN_PREFIX}/`)) return path.slice(EN_PREFIX.length)

  return path
}

/**
 * The same page in a language.
 *
 * Arabic keeps the plain path and English adds the `/en` prefix. A query
 * string and a hash are carried over untouched, so `/en#faq` and `/#faq` name
 * the same place in two languages. A link that leaves the site and a `mailto:`
 * are left alone.
 */
export function localizedHref(href: string, locale: LandingLocale): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href

  const suffixAt = href.search(/[?#]/)
  const pathname = suffixAt === -1 ? href : href.slice(0, suffixAt)
  const suffix = suffixAt === -1 ? '' : href.slice(suffixAt)

  const path = stripLocale(pathname)
  if (locale !== 'en') return `${path}${suffix}`

  return `${path === '/' ? EN_PREFIX : `${EN_PREFIX}${path}`}${suffix}`
}

/**
 * The same page in the other language: the link the language switch points at.
 */
export function otherLocaleHref(pathname: string): string {
  const locale = localeFromPathname(pathname)
  const target: LandingLocale = locale === 'en' ? 'ar' : 'en'

  return localizedHref(stripLocale(pathname), target)
}

/** The writing direction of a language. */
export function dirOf(locale: LandingLocale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}
