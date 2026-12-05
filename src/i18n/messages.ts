import type { AppLocale } from './config'
import type enCommon from '../../messages/en/common.json'
import type enNav from '../../messages/en/nav.json'

/** The namespaces each station adds; one JSON file per namespace per language. */
export const NAMESPACES = ['common', 'nav'] as const
export type Namespace = (typeof NAMESPACES)[number]

export interface AppMessages {
  common: typeof enCommon
  nav: typeof enNav
}

export async function loadMessages(locale: AppLocale): Promise<AppMessages> {
  const [common, nav] = await Promise.all([
    import(`../../messages/${locale}/common.json`).then((m) => m.default),
    import(`../../messages/${locale}/nav.json`).then((m) => m.default),
  ])
  return { common, nav }
}
