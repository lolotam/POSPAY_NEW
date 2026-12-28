import { hasFields, invoke, type BridgeResult } from '../api/bridge'
import { hasNativePlugin, PosPayDevice } from '../api/plugins'
import type { CameraPermission } from '../api/protocol'

export interface CameraBridge {
  requestPermission(): Promise<BridgeResult<CameraPermission>>
}

// The device plugin answers one question only. It never opens the camera here,
// and a missing plugin is reported as unavailable instead of refused.
export const nativeCameraBridge: CameraBridge = {
  requestPermission() {
    if (!hasNativePlugin('PosPayDevice')) {
      return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
    }
    return invoke(
      (input) => PosPayDevice.cameraPermission(input),
      (response) => (hasFields(response, 'granted') && typeof response.granted === 'boolean' ? { granted: response.granted } : undefined),
    )
  },
}
