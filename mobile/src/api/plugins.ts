import { Capacitor, registerPlugin } from '@capacitor/core'
import type {
  PosPayAccountPlugin, PosPayApiPlugin, PosPayDevicePlugin, PosPayDraftPlugin, PosPayManagementPlugin,
  PosPayOperationsPlugin, PosPayPrintPlugin, PosPayRestaurantPlugin, PosPaySalePlugin, PosPayServicesPlugin,
} from './protocol'

const POSPAY_ACCOUNT = 'PosPayAccount'
export const POSPAY_API = 'PosPayApi'
export const POSPAY_DEVICE = 'PosPayDevice'
export const POSPAY_DRAFT = 'PosPayDraft'
export const POSPAY_OPERATIONS = 'PosPayOperations'
export const POSPAY_RESTAURANT = 'PosPayRestaurant'
export const POSPAY_SERVICES = 'PosPayServices'
export const POSPAY_MANAGEMENT = 'PosPayManagement'
export const POSPAY_PRINT = 'PosPayPrint'
const POSPAY_SALE = 'PosPaySale'

export const PosPayApi = registerPlugin<PosPayApiPlugin>(POSPAY_API)
export const PosPayDevice = registerPlugin<PosPayDevicePlugin>(POSPAY_DEVICE)
export const PosPayAccount = registerPlugin<PosPayAccountPlugin>(POSPAY_ACCOUNT)
export const PosPaySale = registerPlugin<PosPaySalePlugin>(POSPAY_SALE)
export const PosPayDraft = registerPlugin<PosPayDraftPlugin>(POSPAY_DRAFT)
export const PosPayOperations = registerPlugin<PosPayOperationsPlugin>(POSPAY_OPERATIONS)
export const PosPayRestaurant = registerPlugin<PosPayRestaurantPlugin>(POSPAY_RESTAURANT)
export const PosPayServices = registerPlugin<PosPayServicesPlugin>(POSPAY_SERVICES)
export const PosPayManagement = registerPlugin<PosPayManagementPlugin>(POSPAY_MANAGEMENT)
export const PosPayPrint = registerPlugin<PosPayPrintPlugin>(POSPAY_PRINT)

export function hasNativePlugin(name: typeof POSPAY_API | typeof POSPAY_DEVICE | typeof POSPAY_ACCOUNT
  | typeof POSPAY_SALE | typeof POSPAY_DRAFT | typeof POSPAY_OPERATIONS | typeof POSPAY_RESTAURANT
  | typeof POSPAY_SERVICES | typeof POSPAY_MANAGEMENT | typeof POSPAY_PRINT): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(name)
}
