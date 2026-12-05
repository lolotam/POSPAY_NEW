import type { AppLocale } from './config'
import type enCommon from '../../messages/en/common.json'
import type enNav from '../../messages/en/nav.json'
import type enUi from '../../messages/en/ui.json'
import type enLayout from '../../messages/en/layout.json'
import type enImportExport from '../../messages/en/importExport.json'
import type enWorkspace from '../../messages/en/workspace.json'
import type enSettings from '../../messages/en/settings.json'
import type enPos from '../../messages/en/pos.json'
import type enSales from '../../messages/en/sales.json'

/**
 * The namespaces of the app; one JSON file per namespace per language in
 * `messages/<locale>/`. A station adds its namespace here and to
 * `AppMessages`, and nowhere else.
 */
<<<<<<< HEAD
export const NAMESPACES = ['common', 'nav', 'ui', 'layout', 'importExport', 'workspace', 'settings', 'pos'] as const
=======
export const NAMESPACES = ['common', 'nav', 'ui', 'layout', 'importExport', 'workspace', 'pos', 'sales'] as const
>>>>>>> 6d07515 (feat(i18n): 2.3b sales documents, customers and layaways in Arabic and English)
export type Namespace = (typeof NAMESPACES)[number]

/** The English files are the type source, so a missing key fails `tsc`. */
export interface AppMessages {
  common: typeof enCommon
  nav: typeof enNav
  ui: typeof enUi
  layout: typeof enLayout
  importExport: typeof enImportExport
  workspace: typeof enWorkspace
  settings: typeof enSettings
  pos: typeof enPos
  sales: typeof enSales
}

export async function loadMessages(locale: AppLocale): Promise<AppMessages> {
  const entries = await Promise.all(
    NAMESPACES.map(async (namespace) => {
      const loaded = await import(`../../messages/${locale}/${namespace}.json`)
      return [namespace, loaded.default] as const
    }),
  )
  return Object.fromEntries(entries) as unknown as AppMessages
}
