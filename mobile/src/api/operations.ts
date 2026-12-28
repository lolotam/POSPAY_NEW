import { hasFields, invoke, isRecord, stripControlCharacters, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayOperations } from './plugins'
import { INPUT_LIMITS, normalizeKwd, normalizeUuid } from './protocol'

// Operation bridge (037-D T026, server contracts of T023/T024). Every native
// reply is validated here before the UI reads a field. The page only ever
// sees bounded identity and outcome shapes: the binding secret, installation,
// terms fingerprint and the native attempt identity stay inside the plugin,
// and the encrypted native index keeps the unresolved references across
// restarts, sign-outs and draft expiration. Nothing here confirms a sale,
// resubmits a write or retries a collection; ambiguous answers surface as
// failures, never as no-effect.
//
// Exact bridge signatures (checkout/resume UI contract, protocol version 1):
//   operationsBridge.reserve(draftId, proposedOperationId?) ->
//     { operationId, status: 'reserved' | 'review_required' | 'manual_review', revision?, generation? }
//   operationsBridge.status(operationId) ->
//     { operationId, kind: 'sale', workRef, revision, generation,
//       state: OperationState, resultRef?, paymentAttemptId?, updatedAt }
//   operationsBridge.discover() ->
//     { operations: [{ operationId, kind: 'sale', workRef, revision, generation,
//       state: OperationState, createdAt }] }
//   operationsBridge.close(operationId) ->
//     { operationId, status: 'closed_no_effect' | 'committed' | 'manual_review', generation, resultRef? }
//   operationsBridge.externalStart(operationId, { attemptKey?, method: 'knet' | 'card',
//     amount, terminalId, businessDate }) ->
//     { operationId, operationState: OperationState, generation,
//       attempt: { attemptKey, state, attemptRevision, amount, currency, created } }
//   operationsBridge.externalRecord(operationId, { legIndex, terminalId, businessDate,
//     currency, reference, actualAmount, outcome: 'approved' | 'declined' | 'unknown' | 'partial',
//     capturedAt, approvalCode? }) ->
//     { operationId, operationState: OperationState, generation,
//       attempt: { attemptKey, state, attemptRevision },
//       evidence: { legIndex, outcome, reference, actualAmount, currency, approvalCode? } }
//   operationsBridge.forget(operationId) -> { success: true }
//   supportsOperations() -> boolean
// Every method resolves BridgeResult<T>; failures carry the shared BridgeFailure
// codes: 'not-found' on an unknown or foreign id, 'conflict' on blocked or
// refused outcomes, 'superseded' on stale intents, 'offline'/'unavailable' on
// outages. A failure is never evidence of no effect.
export type OperationState =
  | 'reserved'
  | 'in_progress'
  | 'committed'
  | 'closed_no_effect'
  | 'manual_review'

export interface OperationReservation {
  status: 'reserved' | 'review_required' | 'manual_review'
  operationId: string
  revision?: number
  generation?: number
}

export interface OperationStatus {
  operationId: string
  kind: 'sale'
  workRef: string
  revision: number
  generation: number
  state: OperationState
  resultRef?: string
  paymentAttemptId?: string
  updatedAt: string
}

export interface OperationDiscoveryEntry {
  operationId: string
  kind: 'sale'
  workRef: string
  revision: number
  generation: number
  state: OperationState
  createdAt: string
}

export interface OperationClosure {
  operationId: string
  status: 'closed_no_effect' | 'committed' | 'manual_review'
  generation: number
  resultRef?: string
}

export interface OperationExternalStart {
  operationId: string
  operationState: OperationState
  generation: number
  attempt: {
    attemptKey: string
    state: string
    attemptRevision: number
    amount: string
    currency: string
    created: boolean
  }
}

export interface OperationExternalRecord {
  operationId: string
  operationState: OperationState
  generation: number
  attempt: { attemptKey: string; state: string; attemptRevision: number }
  evidence: {
    legIndex: number
    outcome: 'approved' | 'declined' | 'unknown' | 'partial'
    reference: string
    actualAmount: string
    currency: string
    approvalCode?: string
  }
}

const MAX_REVISION = 2_147_483_647
const DISCOVERY_LIMIT = 100
const EVIDENCE_OUTCOMES = ['approved', 'declined', 'unknown', 'partial'] as const
const OPERATION_STATES = ['reserved', 'in_progress', 'committed', 'closed_no_effect', 'manual_review'] as const
const KWD_ECHO = /^[0-9]{1,6}\.[0-9]{3}$/
const TERMINAL_AMOUNT = /^[0-9]{1,11}(?:\.[0-9]{1,3})?$/
const BUSINESS_DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/
const CAPTURED_AT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/
const CURRENCY = /^[A-Z]{3}$/
const APPROVAL_CODE = /^[A-Za-z0-9-]{1,32}$/

/** Exact field-set check with named optional fields, for the versioned reply shapes. */
function exactFields(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length < required.length || keys.length > required.length + optional.length) return undefined
  for (const field of required) if (!Object.hasOwn(value, field)) return undefined
  return keys.every((key) => required.includes(key) || optional.includes(key)) ? value : undefined
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeUuid(value) ?? undefined : undefined
}

function revision(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_REVISION
    ? value : undefined
}

function state(value: unknown): OperationState | undefined {
  return OPERATION_STATES.includes(value as OperationState) ? (value as OperationState) : undefined
}

/** A server-controlled identifier or reference: bounded printable text. */
function serverReference(value: unknown): string | undefined {
  return boundedText(value, INPUT_LIMITS.reference)
}

function boundedText(value: unknown, limit: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= limit
    && stripControlCharacters(value) === value ? value : undefined
}

function timestamp(value: unknown): string | undefined {
  return boundedText(value, INPUT_LIMITS.capturedAt)
}

function parseReservation(value: unknown): OperationReservation | undefined {
  const fields = exactFields(value, ['status', 'operationId'], ['revision', 'generation'])
  if (fields === undefined) return undefined
  if (fields.status !== 'reserved' && fields.status !== 'review_required' && fields.status !== 'manual_review') {
    return undefined
  }
  const operationId = id(fields.operationId)
  if (operationId === undefined) return undefined
  const result: OperationReservation = { status: fields.status, operationId }
  if (Object.hasOwn(fields, 'revision')) {
    const checked = revision(fields.revision)
    if (checked === undefined) return undefined
    result.revision = checked
  }
  if (Object.hasOwn(fields, 'generation')) {
    const checked = revision(fields.generation)
    if (checked === undefined) return undefined
    result.generation = checked
  }
  return result
}

function parseStatus(value: unknown): OperationStatus | undefined {
  const fields = exactFields(value, ['operationId', 'kind', 'workRef', 'revision', 'generation', 'state', 'updatedAt'],
    ['resultRef', 'paymentAttemptId'])
  if (fields === undefined || fields.kind !== 'sale') return undefined
  const operationId = id(fields.operationId)
  const workRef = id(fields.workRef)
  const checkedRevision = revision(fields.revision)
  const generation = revision(fields.generation)
  const checkedState = state(fields.state)
  const updatedAt = timestamp(fields.updatedAt)
  if (operationId === undefined || workRef === undefined || checkedRevision === undefined
    || generation === undefined || checkedState === undefined || updatedAt === undefined) {
    return undefined
  }
  const result: OperationStatus = {
    operationId, kind: 'sale', workRef, revision: checkedRevision, generation, state: checkedState, updatedAt,
  }
  if (Object.hasOwn(fields, 'resultRef')) {
    const resultRef = serverReference(fields.resultRef)
    if (resultRef === undefined) return undefined
    result.resultRef = resultRef
  }
  if (Object.hasOwn(fields, 'paymentAttemptId')) {
    const attempt = serverReference(fields.paymentAttemptId)
    if (attempt === undefined) return undefined
    result.paymentAttemptId = attempt
  }
  return result
}

function parseDiscoveryEntry(value: unknown): OperationDiscoveryEntry | undefined {
  const fields = exactFields(value, ['operationId', 'kind', 'workRef', 'revision', 'generation', 'state', 'createdAt'])
  if (fields === undefined || fields.kind !== 'sale') return undefined
  const operationId = id(fields.operationId)
  const workRef = id(fields.workRef)
  const checkedRevision = revision(fields.revision)
  const generation = revision(fields.generation)
  const checkedState = state(fields.state)
  const createdAt = timestamp(fields.createdAt)
  if (operationId === undefined || workRef === undefined || checkedRevision === undefined
    || generation === undefined || checkedState === undefined || createdAt === undefined) {
    return undefined
  }
  return { operationId, kind: 'sale', workRef, revision: checkedRevision, generation, state: checkedState, createdAt }
}

function parseDiscovery(value: unknown): { operations: OperationDiscoveryEntry[] } | undefined {
  if (!hasFields(value, 'operations') || !Array.isArray(value.operations) || value.operations.length > DISCOVERY_LIMIT) {
    return undefined
  }
  const operations: OperationDiscoveryEntry[] = []
  for (const entry of value.operations) {
    const parsed = parseDiscoveryEntry(entry)
    if (parsed === undefined) return undefined
    operations.push(parsed)
  }
  return { operations }
}

function parseClosure(value: unknown): OperationClosure | undefined {
  const fields = exactFields(value, ['operationId', 'status', 'generation'], ['resultRef'])
  if (fields === undefined) return undefined
  if (fields.status !== 'closed_no_effect' && fields.status !== 'committed' && fields.status !== 'manual_review') {
    return undefined
  }
  const operationId = id(fields.operationId)
  const generation = revision(fields.generation)
  if (operationId === undefined || generation === undefined) return undefined
  const result: OperationClosure = { operationId, status: fields.status, generation }
  if (Object.hasOwn(fields, 'resultRef')) {
    const resultRef = serverReference(fields.resultRef)
    if (resultRef === undefined) return undefined
    result.resultRef = resultRef
  }
  return result
}

function parseExternalStart(value: unknown): OperationExternalStart | undefined {
  const fields = exactFields(value, ['operationId', 'operationState', 'generation', 'attempt'])
  if (fields === undefined) return undefined
  const operationId = id(fields.operationId)
  const generation = revision(fields.generation)
  const operationState = state(fields.operationState)
  if (operationId === undefined || generation === undefined || operationState === undefined
    || !isRecord(fields.attempt)) {
    return undefined
  }
  const attempt = exactFields(fields.attempt, ['attemptKey', 'state', 'attemptRevision', 'amount', 'currency', 'created'])
  if (attempt === undefined) return undefined
  const attemptKey = id(attempt.attemptKey)
  const attemptRevision = revision(attempt.attemptRevision)
  const attemptState = boundedText(attempt.state, 32)
  const amount = typeof attempt.amount === 'string' && KWD_ECHO.test(attempt.amount) ? attempt.amount : undefined
  const currency = typeof attempt.currency === 'string' && CURRENCY.test(attempt.currency) ? attempt.currency : undefined
  if (attemptKey === undefined || attemptRevision === undefined || attemptState === undefined
    || amount === undefined || currency === undefined || typeof attempt.created !== 'boolean') {
    return undefined
  }
  return {
    operationId, operationState, generation,
    attempt: { attemptKey, state: attemptState, attemptRevision, amount, currency, created: attempt.created },
  }
}

function parseExternalRecord(value: unknown): OperationExternalRecord | undefined {
  const fields = exactFields(value, ['operationId', 'operationState', 'generation', 'attempt', 'evidence'])
  if (fields === undefined) return undefined
  const operationId = id(fields.operationId)
  const generation = revision(fields.generation)
  const operationState = state(fields.operationState)
  if (operationId === undefined || generation === undefined || operationState === undefined
    || !isRecord(fields.attempt) || !isRecord(fields.evidence)) {
    return undefined
  }
  const attemptFields = exactFields(fields.attempt, ['attemptKey', 'state', 'attemptRevision'])
  if (attemptFields === undefined) return undefined
  const attemptKey = id(attemptFields.attemptKey)
  const attemptRevision = revision(attemptFields.attemptRevision)
  const attemptState = boundedText(attemptFields.state, 32)
  if (attemptKey === undefined || attemptRevision === undefined || attemptState === undefined) return undefined
  const evidenceFields = exactFields(fields.evidence,
    ['legIndex', 'outcome', 'reference', 'actualAmount', 'currency'], ['approvalCode'])
  if (evidenceFields === undefined) return undefined
  const legIndex = typeof evidenceFields.legIndex === 'number' && Number.isInteger(evidenceFields.legIndex)
    && evidenceFields.legIndex >= 0 && evidenceFields.legIndex <= 19 ? evidenceFields.legIndex : undefined
  const outcome = typeof evidenceFields.outcome === 'string'
    && EVIDENCE_OUTCOMES.includes(evidenceFields.outcome as (typeof EVIDENCE_OUTCOMES)[number])
    ? evidenceFields.outcome as OperationExternalRecord['evidence']['outcome'] : undefined
  const evidenceReference = serverReference(evidenceFields.reference)
  const actualAmount = typeof evidenceFields.actualAmount === 'string' && TERMINAL_AMOUNT.test(evidenceFields.actualAmount)
    ? evidenceFields.actualAmount : undefined
  const currency = typeof evidenceFields.currency === 'string' && CURRENCY.test(evidenceFields.currency)
    ? evidenceFields.currency : undefined
  if (legIndex === undefined || outcome === undefined || evidenceReference === undefined
    || actualAmount === undefined || currency === undefined) {
    return undefined
  }
  const evidence: OperationExternalRecord['evidence'] = {
    legIndex, outcome, reference: evidenceReference, actualAmount, currency,
  }
  if (Object.hasOwn(evidenceFields, 'approvalCode')) {
    const approvalCode = typeof evidenceFields.approvalCode === 'string'
      && APPROVAL_CODE.test(evidenceFields.approvalCode) ? evidenceFields.approvalCode : undefined
    if (approvalCode === undefined) return undefined
    evidence.approvalCode = approvalCode
  }
  return { operationId, operationState, generation, attempt: { attemptKey, state: attemptState, attemptRevision }, evidence }
}

function parseSuccess(value: unknown): { success: true } | undefined {
  return hasFields(value, 'success') && value.success === true ? { success: true } : undefined
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

function checkedId(value: string): string | null {
  return normalizeUuid(value)
}

/** Input text a person or the page supplies: trimmed, bounded, control-character free. */
function inputText(value: string, limit: number): string | null {
  const clean = value.trim()
  return clean.length > 0 && clean.length <= limit && stripControlCharacters(clean) === clean ? clean : null
}

/**
 * Reserve the scoped sale operation of one draft. The plugin persists the
 * proposed identity before the request, so an interrupted or lost response
 * still leaves the reference recoverable; a repeat reserve of the same
 * unresolved work returns the same operation.
 */
export interface OperationsBridge {
  reserve(draftId: string, proposedOperationId?: string): Promise<BridgeResult<OperationReservation>>
  status(operationId: string): Promise<BridgeResult<OperationStatus>>
  discover(): Promise<BridgeResult<{ operations: OperationDiscoveryEntry[] }>>
  close(operationId: string): Promise<BridgeResult<OperationClosure>>
  externalStart(operationId: string, input: {
    attemptKey?: string
    method: 'knet' | 'card'
    amount: string
    terminalId: string
    businessDate: string
  }): Promise<BridgeResult<OperationExternalStart>>
  externalRecord(operationId: string, input: {
    legIndex: number
    terminalId: string
    businessDate: string
    currency: string
    reference: string
    actualAmount: string
    outcome: 'approved' | 'declined' | 'unknown' | 'partial'
    capturedAt: string
    approvalCode?: string
  }): Promise<BridgeResult<OperationExternalRecord>>
  forget(operationId: string): Promise<BridgeResult<{ success: true }>>
}

export const operationsBridge: OperationsBridge = {
  reserve(draftId, proposedOperationId) {
    const work = checkedId(draftId)
    if (work === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    let proposed: string | undefined
    if (proposedOperationId !== undefined) {
      const checked = checkedId(proposedOperationId)
      if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      proposed = checked
    }
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.reserve({
      ...version,
      draftId: work,
      ...(proposed !== undefined ? { proposedOperationId: proposed } : {}),
    }), parseReservation)
  },

  status(operationId) {
    const checked = checkedId(operationId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.status({ ...version, operationId: checked }), (value) => {
      const parsed = parseStatus(value)
      return parsed !== undefined && parsed.operationId === checked ? parsed : undefined
    })
  },

  discover() {
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.discover(version), parseDiscovery)
  },

  close(operationId) {
    const checked = checkedId(operationId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.close({ ...version, operationId: checked }), (value) => {
      const parsed = parseClosure(value)
      return parsed !== undefined && parsed.operationId === checked ? parsed : undefined
    })
  },

  externalStart(operationId, input) {
    const checked = checkedId(operationId)
    const amount = normalizeKwd(input.amount)
    const terminalId = inputText(input.terminalId, INPUT_LIMITS.terminalId)
    if (checked === null || amount === null || terminalId === null
      || (input.method !== 'knet' && input.method !== 'card')
      || !BUSINESS_DATE.test(input.businessDate.trim())) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    let attemptKey: string | undefined
    if (input.attemptKey !== undefined) {
      const checked = checkedId(input.attemptKey)
      if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      attemptKey = checked
    }
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.externalStart({
      ...version,
      operationId: checked,
      ...(attemptKey !== undefined ? { attemptKey } : {}),
      method: input.method,
      amount,
      terminalId,
      businessDate: input.businessDate.trim(),
    }), (value) => {
      const parsed = parseExternalStart(value)
      return parsed !== undefined && parsed.operationId === checked && parsed.attempt.amount === amount
        ? parsed : undefined
    })
  },

  externalRecord(operationId, input) {
    const checked = checkedId(operationId)
    const terminalId = inputText(input.terminalId, INPUT_LIMITS.terminalId)
    const evidenceReference = inputText(input.reference, INPUT_LIMITS.reference)
    const currency = input.currency.trim()
    const capturedAt = input.capturedAt.trim()
    if (checked === null || terminalId === null || evidenceReference === null
      || !CURRENCY.test(currency) || !BUSINESS_DATE.test(input.businessDate.trim())
      || capturedAt.length > INPUT_LIMITS.capturedAt || !CAPTURED_AT.test(capturedAt)
      || !TERMINAL_AMOUNT.test(input.actualAmount)
      || !EVIDENCE_OUTCOMES.includes(input.outcome)
      || !Number.isInteger(input.legIndex) || input.legIndex < 0 || input.legIndex > 19) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    let approvalCode: string | undefined
    if (input.approvalCode !== undefined) {
      if (!APPROVAL_CODE.test(input.approvalCode)) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      approvalCode = input.approvalCode
    }
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.externalRecord({
      ...version,
      operationId: checked,
      legIndex: input.legIndex,
      terminalId,
      businessDate: input.businessDate.trim(),
      currency,
      reference: evidenceReference,
      actualAmount: input.actualAmount,
      outcome: input.outcome,
      capturedAt,
      ...(approvalCode !== undefined ? { approvalCode } : {}),
    }), (value) => {
      const parsed = parseExternalRecord(value)
      return parsed !== undefined && parsed.operationId === checked ? parsed : undefined
    })
  },

  forget(operationId) {
    const checked = checkedId(operationId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.forget({ ...version, operationId: checked }), parseSuccess)
  },
}

export function supportsOperations(): boolean {
  return hasNativePlugin('PosPayOperations')
}
