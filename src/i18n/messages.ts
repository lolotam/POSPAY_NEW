import type { AppLocale } from './config'
import type enSysControl from '../../messages/en/sysControl.json'
import type enAccount from '../../messages/en/account.json'
import type enCommon from '../../messages/en/common.json'
import type enNav from '../../messages/en/nav.json'
import type enUi from '../../messages/en/ui.json'
import type enLayout from '../../messages/en/layout.json'
import type enImportExport from '../../messages/en/importExport.json'
import type enWorkspace from '../../messages/en/workspace.json'
import type enSettings from '../../messages/en/settings.json'
import type enPos from '../../messages/en/pos.json'
import type enSales from '../../messages/en/sales.json'
import type enPosCheckout from '../../messages/en/posCheckout.json'
import type enRestaurant from '../../messages/en/restaurant.json'
import type enDealership from '../../messages/en/dealership.json'
import type enCatalog from '../../messages/en/catalog.json'
import type enInventory from '../../messages/en/inventory.json'
import type enPurchasing from '../../messages/en/purchasing.json'
import type enReports from '../../messages/en/reports.json'
import type enAccounting from '../../messages/en/accounting.json'
import type enAccountingDocs from '../../messages/en/accountingDocs.json'
import type enStaff from '../../messages/en/staff.json'
import type enCommissions from '../../messages/en/commissions.json'
import type enAuth from '../../messages/en/auth.json'
import type enOnboarding from '../../messages/en/onboarding.json'
import type enPrint from '../../messages/en/print.json'
import type enNotificationSettings from '../../messages/en/notificationSettings.json'
import type enCommunications from '../../messages/en/communications.json'
import type enErrors from '../../messages/en/errors.json'
import type enAuditChecks from '../../messages/en/auditChecks.json'
import type enServiceAppointments from '../../messages/en/serviceAppointments.json'
import type enAutoService from '../../messages/en/autoService.json'

/**
 * The namespaces of the app; one JSON file per namespace per language in
 * `messages/<locale>/`. A station adds its namespace here and to
 * `AppMessages`, and nowhere else.
 */
export const NAMESPACES = ['common', 'nav', 'ui', 'layout', 'importExport', 'workspace', 'settings', 'pos', 'sales', 'posCheckout', 'restaurant', 'dealership', 'catalog', 'inventory', 'purchasing', 'reports', 'accounting', 'accountingDocs', 'staff', 'commissions', 'account', 'auth', 'onboarding', 'print', 'notificationSettings', 'communications', 'errors', 'auditChecks', 'autoService', 'serviceAppointments', 'sysControl'] as const
export type Namespace = (typeof NAMESPACES)[number]

/** The English files are the type source, so a missing key fails `tsc`. */
export interface AppMessages {
  sysControl: typeof enSysControl
  account: typeof enAccount
  common: typeof enCommon
  nav: typeof enNav
  ui: typeof enUi
  layout: typeof enLayout
  importExport: typeof enImportExport
  workspace: typeof enWorkspace
  settings: typeof enSettings
  pos: typeof enPos
  sales: typeof enSales
  posCheckout: typeof enPosCheckout
  restaurant: typeof enRestaurant
  dealership: typeof enDealership
  catalog: typeof enCatalog
  inventory: typeof enInventory
  purchasing: typeof enPurchasing
  reports: typeof enReports
  accounting: typeof enAccounting
  accountingDocs: typeof enAccountingDocs
  staff: typeof enStaff
  commissions: typeof enCommissions
  auth: typeof enAuth
  onboarding: typeof enOnboarding
  print: typeof enPrint
  notificationSettings: typeof enNotificationSettings
  communications: typeof enCommunications
  errors: typeof enErrors
  auditChecks: typeof enAuditChecks
  autoService: typeof enAutoService
  serviceAppointments: typeof enServiceAppointments
}

/**
 * One namespace of a language, read on its own.
 *
 * A surface that needs the words of one namespace (a route that builds the
 * labels of a chart, for instance) reads that namespace and not the twenty
 * others.
 */
export async function loadNamespace<K extends Namespace>(
  locale: AppLocale,
  namespace: K,
): Promise<AppMessages[K]> {
  const loaded = await import(`../../messages/${locale}/${namespace}.json`)
  return loaded.default as AppMessages[K]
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
