import { Capacitor, registerPlugin } from '@capacitor/core'
import type { PosPayAccountPlugin, PosPayApiPlugin, PosPayDevicePlugin } from './protocol'

const POSPAY_ACCOUNT = 'PosPayAccount'
export const POSPAY_API = 'PosPayApi'
export const POSPAY_DEVICE = 'PosPayDevice'

export const PosPayApi = registerPlugin<PosPayApiPlugin>(POSPAY_API)
export const PosPayDevice = registerPlugin<PosPayDevicePlugin>(POSPAY_DEVICE)

export const PosPayAccount = registerPlugin<PosPayAccountPlugin>(POSPAY_ACCOUNT)

export function hasNativePlugin(name: typeof POSPAY_API | typeof POSPAY_DEVICE | typeof POSPAY_ACCOUNT): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(name)
}
