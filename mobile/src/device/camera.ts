import { hasFields, invoke, isRecord, stripControlCharacters, type BridgeResult } from '../api/bridge'
import { hasNativePlugin, PosPayDevice } from '../api/plugins'
import { INPUT_LIMITS, type CameraPermission, type CameraScan } from '../api/protocol'

export interface CameraBridge {
  requestPermission(): Promise<BridgeResult<CameraPermission>>
  scan(): Promise<BridgeResult<CameraScan>>
}

/**
 * One explicit scan result (037-G FR-019): the scanned state carries a
 * bounded, control-character-free barcode, and every other state reports the
 * current capability as it arrived — a previous grant is never kept.
 */
function parseScan(response: unknown): CameraScan | undefined {
  if (!isRecord(response)) return undefined
  const status = response.status
  if (typeof status === 'string'
    && (status === 'cancelled' || status === 'denied' || status === 'unsupported' || status === 'unreadable')) {
    return { status }
  }
  if (!hasFields(response, 'status', 'barcode')) return undefined
  if (response.status !== 'scanned' || typeof response.barcode !== 'string') return undefined
  const barcode = stripControlCharacters(response.barcode).trim()
  if (barcode.length === 0 || barcode.length > INPUT_LIMITS.barcode) return undefined
  return { status: 'scanned', barcode }
}

// The device plugin answers one question and one scan. It never opens the
// camera here, and a missing plugin is reported as unavailable instead of
// refused — the scan UI phrases that as an unavailable camera.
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

  scan() {
    if (!hasNativePlugin('PosPayDevice')) {
      return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
    }
    return invoke((input) => PosPayDevice.scan(input), parseScan)
  },
}
