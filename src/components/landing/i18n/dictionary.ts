/**
 * The words of the landing site.
 *
 * One entry point, so a component asks for a language and gets the words.
 */

import { ar } from './ar'
import { en } from './en'
import { DEFAULT_LOCALE, type LandingDictionary, type LandingLocale } from './types'

const DICTIONARIES: Record<LandingLocale, LandingDictionary> = { ar, en }

/** The words of a language. An unknown language falls back to the default. */
export function getDictionary(locale: LandingLocale): LandingDictionary {
  return DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE]
}
