import type { AccountAction, AccountRequest, Selection } from './account'

export const MOBILE_PROTOCOL_VERSION = 1 as const

export interface Versioned {
  version: typeof MOBILE_PROTOCOL_VERSION
}

export interface SessionConfiguration {
  configured: boolean
}

export interface SessionStatus {
  authenticated: boolean
}

export interface SignedIn {
  authenticated: true
}

export interface SignedOut {
  authenticated: false
}

export interface SignInInput {
  email: string
  password: string
}

export interface BranchReference {
  tenantId: string
  branchId: string
}

export interface BranchProof {
  id: string
  name: string
}

export interface CameraPermission {
  granted: boolean
}

// Native replies cross the bridge untrusted, so each method resolves `unknown`
// and the caller in api/ validates it before the UI reads a field.
export interface PosPayApiPlugin {
  configuration(input: Versioned): Promise<unknown>
  login(input: Versioned & SignInInput): Promise<unknown>
  status(input: Versioned): Promise<unknown>
  readBranch(input: Versioned & BranchReference): Promise<unknown>
  logout(input: Versioned): Promise<unknown>
}

export interface PosPayAccountPlugin {
  context(input: Versioned): Promise<unknown>
  selectContext(input: Versioned & Selection): Promise<unknown>
  account<A extends AccountAction>(input: Versioned & AccountRequest<A>): Promise<unknown>
  pendingLink(input: Versioned): Promise<unknown>
}

export interface PosPayDevicePlugin {
  cameraPermission(input: Versioned): Promise<unknown>
}

export const INPUT_LIMITS = {
  email: 254,
  password: 128,
  barcode: 128,
  branchId: 64,
  branchName: 200,
} as const

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Shared by the request check and the form's native `pattern`, so the two cannot drift.
export const UUID_PATTERN_SOURCE = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'

export function normalizeUuid(value: string): string | null {
  const candidate = value.trim()
  return UUID_PATTERN.test(candidate) ? candidate.toLowerCase() : null
}

export function normalizeEmail(value: string): string | null {
  const candidate = value.trim()
  if (candidate.length === 0 || candidate.length > INPUT_LIMITS.email) return null
  const at = candidate.indexOf('@')
  return at > 0 && at < candidate.length - 1 && candidate.indexOf('@', at + 1) === -1 ? candidate : null
}
