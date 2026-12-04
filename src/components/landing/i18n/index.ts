/**
 * The dictionary of the landing site.
 *
 * One entry point, so a component asks for a language and gets the words.
 */

export { ar } from './ar'
export { en } from './en'
export { getDictionary } from './dictionary'
export { DEFAULT_LOCALE } from './types'
export type {
  BusinessTypeContent,
  BusinessTypeId,
  BusinessTypeMockId,
  FeatureGroup,
  LandingDictionary,
  LandingLocale,
  PageKey,
} from './types'
export {
  dirOf,
  localeFromPathname,
  localizedHref,
  otherLocaleHref,
  stripLocale,
} from './locale'
export { pageMetadata } from './metadata'
