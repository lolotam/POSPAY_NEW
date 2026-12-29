import { MOBILE_PROTOCOL_VERSION, type Versioned } from './protocol'

export type BridgeFailure =
  | 'bridge-unavailable'
  | 'invalid-response'
  | 'offline'
  | 'invalid-credentials'
  | 'session-ended'
  | 'denied'
  | 'not-found'
  | 'throttled'
  | 'unsupported-version'
  | 'bad-request'
  | 'invalid-link'
  | 'conflict'
  | 'superseded'
  | 'unavailable'
  | 'exceeds-remaining'
  | 'drawer-limit'
  | 'shift-closed'
  | 'unknown'
  // Durable mobile print jobs (037-G FR-020, T041 contract): a stale
  // destination registration, an already taken original claim and an invalid
  // one-shot outcome are each phrased on their own.
  | 'print-stale'
  | 'print-claimed'
  | 'print-outcome'

export type BridgeResult<T> = { ok: true; value: T } | { ok: false; failure: BridgeFailure }

type AuthFailure = 'invalid-credentials' | 'session-ended'
type Validator<T> = (response: unknown) => T | undefined

const FAILURE_BY_CODE: ReadonlyMap<string, BridgeFailure> = new Map([
  ['UNIMPLEMENTED', 'bridge-unavailable'],
  ['UNAVAILABLE', 'bridge-unavailable'],
  ['NOT_FOUND', 'not-found'],
  ['MOBILE_VERSION_UNSUPPORTED', 'unsupported-version'],
  ['INVALID_REQUEST', 'bad-request'],
  ['MOBILE_NOT_ALLOWED', 'denied'],
  ['BRANCH_DENIED', 'denied'],
  ['TOO_MANY_ATTEMPTS', 'throttled'],
  ['VALIDATION_UNAVAILABLE', 'unavailable'],
  ['NETWORK_ERROR', 'offline'],
  ['NETWORK_UNAVAILABLE', 'offline'],
  ['INVALID_RESPONSE', 'invalid-response'],
  ['INVALID_LINK', 'invalid-link'],
  ['INVALID_OR_EXPIRED_LINK', 'invalid-link'],
  ['INVITE_INVALID', 'invalid-link'],
  ['RESET_LINK_INVALID', 'invalid-link'],
  ['INVITE_ACCEPT_FAILED', 'invalid-credentials'],
  ['PASSWORD_MISMATCH', 'bad-request'],
  ['COUNTRY_NOT_SUPPORTED', 'bad-request'],
  ['INVITE_ALREADY_PENDING', 'conflict'],
  ['EMAIL_ALREADY_REGISTERED', 'conflict'],
  ['MOBILE_ALREADY_REGISTERED', 'conflict'],
  ['CONTEXT_DENIED', 'denied'],
  ['FORBIDDEN', 'denied'],
  ['COMPANY_CREATION_DENIED', 'denied'],
  ['CONFLICT', 'conflict'],
  ['ALREADY_EXISTS', 'conflict'],
  ['SLUG_TAKEN', 'conflict'],
  ['INSUFFICIENT_STOCK', 'conflict'],
  ['APPOINTMENT_CHANGED', 'conflict'],
  ['WORK_ORDER_CHANGED', 'conflict'],
  ['VEHICLE_CHANGED', 'conflict'],
  ['VEHICLE_SOLD', 'conflict'],
  ['PERFORMERS_INVALID', 'bad-request'],
  ['SHIFT_ALREADY_OPEN', 'conflict'],
  ['IDEMPOTENCY_CONFLICT', 'conflict'],
  ['REQUEST_SUPERSEDED', 'superseded'],
  ['OPERATION_STALE', 'superseded'],
  ['OPERATION_CONFLICT', 'conflict'],
  ['OPERATION_NOT_CLOSABLE', 'conflict'],
  ['EXTERNAL_COLLECTION_BLOCKED', 'conflict'],
  ['OPERATION_RESOLUTION_REFUSED', 'conflict'],
  ['RETURN_EXCEEDS_REMAINING', 'exceeds-remaining'],
  ['REFUND_CASH_EXCEEDS_DRAWER', 'drawer-limit'],
  ['SHIFT_NOT_OPEN', 'shift-closed'],
  ['GRANT_INVALID', 'denied'],
  ['TIMEOUT', 'offline'],
  ['PRINT_CAPABILITY_STALE', 'print-stale'],
  ['PRINT_ALREADY_CLAIMED', 'print-claimed'],
  ['PRINT_OUTCOME_INVALID', 'print-outcome'],
])

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function hasFields(value: unknown, ...fields: string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
}

export function stripControlCharacters(value: string): string {
  let clean = ''
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code > 0x1f && (code < 0x7f || code > 0x9f)) clean += character
  }
  return clean
}

export function boundedText(response: Record<string, unknown>, key: string, limit: number): string | undefined {
  const value = response[key]
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > limit) return undefined
  return stripControlCharacters(value) === value ? value : undefined
}

function readStatus(value: unknown): number | undefined {
  const status = typeof value === 'number' ? value :
    typeof value === 'string' && /^(?:HTTP[_ -]?)?[45]\d{2}$/i.test(value) ? Number(value.slice(-3)) : Number.NaN
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined
}

function classifyBridgeFailure(error: unknown, unauthenticated: AuthFailure): BridgeFailure {
  if (!isRecord(error)) return 'unknown'
  const data = isRecord(error.data) ? error.data : {}
  for (const code of [data.error, data.code, error.code, error.message]) {
    if (typeof code !== 'string') continue
    if (code === 'UNAUTHENTICATED' || code === 'INVALID_CREDENTIALS') return unauthenticated
    const failure = FAILURE_BY_CODE.get(code)
    if (failure) return failure
  }

  const status = [error.code, error.status, error.statusCode, data.status, data.statusCode, data.httpStatus]
    .map(readStatus).find((candidate) => candidate !== undefined)
  if (status === 400) return 'bad-request'
  if (status === 401) return unauthenticated
  if (status === 403) return 'denied'
  if (status === 404) return 'not-found'
  if (status === 408) return 'offline'
  if (status === 409) return 'conflict'
  if (status === 429) return 'throttled'
  if (status !== undefined && status >= 500) return 'unavailable'
  return 'unknown'
}

export async function invoke<T>(
  send: (input: Versioned) => Promise<unknown>,
  validate: Validator<T>,
  unauthenticated: AuthFailure = 'session-ended',
): Promise<BridgeResult<T>> {
  try {
    const value = validate(await send({ version: MOBILE_PROTOCOL_VERSION }))
    return value === undefined ? { ok: false, failure: 'invalid-response' } : { ok: true, value }
  } catch (error) {
    return { ok: false, failure: classifyBridgeFailure(error, unauthenticated) }
  }
}
