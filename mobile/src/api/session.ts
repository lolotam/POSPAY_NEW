import { boundedText, hasFields, invoke, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayApi } from './plugins'
import {
  INPUT_LIMITS,
  normalizeEmail,
  normalizeUuid,
  type BranchProof,
  type BranchReference,
  type SessionConfiguration,
  type SignInInput,
  type SignedIn,
  type SignedOut,
  type SessionStatus,
} from './protocol'

function unavailable(): Promise<{ ok: false; failure: 'bridge-unavailable' }> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

export interface SessionBridge {
  configuration(): Promise<BridgeResult<SessionConfiguration>>
  status(): Promise<BridgeResult<SessionStatus>>
  login(input: SignInInput): Promise<BridgeResult<SignedIn>>
  logout(): Promise<BridgeResult<SignedOut>>
  readBranch(input: BranchReference): Promise<BridgeResult<BranchProof>>
}

export const nativeSessionBridge: SessionBridge = {
  configuration() {
    if (!hasNativePlugin('PosPayApi')) return unavailable()
    return invoke((input) => PosPayApi.configuration(input), (response) =>
      hasFields(response, 'configured') && typeof response.configured === 'boolean' ? { configured: response.configured } : undefined,
    )
  },

  status() {
    if (!hasNativePlugin('PosPayApi')) return unavailable()
    return invoke((input) => PosPayApi.status(input), (response) =>
      hasFields(response, 'authenticated') && typeof response.authenticated === 'boolean' ? { authenticated: response.authenticated } : undefined,
    )
  },

  login(input) {
    const email = normalizeEmail(input.email)
    const password = input.password.length > 0 && input.password.length <= INPUT_LIMITS.password ? input.password : null
    if (email === null || password === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayApi')) return unavailable()
    return invoke(
      (version) => PosPayApi.login({ ...version, email, password }),
      (response) => (hasFields(response, 'authenticated') && response.authenticated === true ? { authenticated: true as const } : undefined),
      'invalid-credentials',
    )
  },

  logout() {
    if (!hasNativePlugin('PosPayApi')) return unavailable()
    return invoke((input) => PosPayApi.logout(input), (response) =>
      hasFields(response, 'authenticated') && response.authenticated === false ? { authenticated: false as const } : undefined,
    )
  },

  readBranch(input) {
    const tenantId = normalizeUuid(input.tenantId)
    const branchId = normalizeUuid(input.branchId)
    if (tenantId === null || branchId === null) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayApi')) return unavailable()
    return invoke(
      (version) => PosPayApi.readBranch({ ...version, tenantId, branchId }),
      (response) => {
        if (!hasFields(response, 'id', 'name')) return undefined
        const id = boundedText(response, 'id', INPUT_LIMITS.branchId)
        const name = boundedText(response, 'name', INPUT_LIMITS.branchName)
        return id !== undefined && normalizeUuid(id) === branchId && name !== undefined ? { id: branchId, name } : undefined
      },
    )
  },
}
