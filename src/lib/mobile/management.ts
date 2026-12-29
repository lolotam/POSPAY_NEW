import type { NextResponse } from 'next/server'
import { z } from 'zod'
import { withTenant, type TenantDb } from '@/lib/db/tenant-context'
import { withDeferredEffects, flushEffects } from '@/lib/effects/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { requireBranchAccess, scopeOf, type BranchScope } from '@/lib/branches/scope'
import {
  hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember,
  type LinkedMobileMember, type MobileActor,
} from './company-access'
import { mobileJson, mobileRefusal, type MobileErrorCode } from './contract'
import type { MobilePosBinding } from './pos'
import type { MobileSession } from './session'
import { runManagementTeam, readManagementTeam, type MobileManagementContext } from './management-team'
import {
  confirmManagementOperation,
  fingerprintManagementObject,
  readManagementOperationOutcome,
  reserveManagementOperation,
  type ManagementActionCode,
  type ManagementActionStep,
  type ManagementPrepareOutcome,
  type ManagementRevalidate,
  type ManagementReviewAction,
} from './management-operations'
// The stock and the customer writers of the same bridge (037-F T039/T040)
// land beside this dispatcher; the signatures below are the shared brief
// contract (runManagementStock / runManagementCustomers /
// canReadStockOutcome / canReadCollectionOutcome). The module bindings are
// narrowed to those signatures here, so the dispatcher and the engine stay
// independent of the writers' internal types.
import * as stockModule from './management-stock'
import * as customersModule from './management-customers'

// The PosPayManagement v1 dispatcher (037-F T038–T040, FR-018). One POST of
// { action, input } like /api/mobile/services over the bound tenant, branch
// and member of the isolated Android demo — 200 mobileJson for a raw result
// and the mobileRefusal codes of the shared management fixture. Every action
// runs inside the tenant RLS transaction with deferred effects; the live
// membership, branch scope and permissions are re-read per call, and the
// input of each action is judged strictly by the module that serves it.
//
// The four review/confirm actions (stockCount, stockAdjust, stockTransfer,
// collect) go through the mobile_operations engine of
// ./management-operations: a call without reviewedRevision reserves and
// answers the frozen terms, the call with the reserved revision commits once
// under the fresh authorization and the live fence, and every repeat and the
// read-only outcome replay the committed evidence identically.

export const mobileManagementActionNames = [
  'state', 'teamUpdate', 'report', 'invoice',
  'itemCreate', 'itemUpdate', 'stockCount', 'stockAdjust', 'stockTransfer',
  'customerCreate', 'customerUpdate', 'statement', 'collect', 'outcome',
] as const

export type MobileManagementAction = (typeof mobileManagementActionNames)[number]

export const mobileManagementBodySchema = z.strictObject({
  action: z.enum(mobileManagementActionNames),
  input: z.unknown(),
})

// ---------------------------------------------------------------------------
// The shared writer signatures (037-F brief contract)
// ---------------------------------------------------------------------------

type ManagementStateReader = (
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileManagementContext, scope: BranchScope,
) => Promise<Record<string, unknown>>

type ManagementRunner = (
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileManagementContext, scope: BranchScope,
  action: string, input: unknown,
) => Promise<unknown>

type ManagementOutcomeReader = (
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileManagementContext, scope: BranchScope,
  terms: unknown,
) => Promise<unknown>

const readStockState = stockModule.readManagementStock as unknown as ManagementStateReader
const runStockAction = stockModule.runManagementStock as unknown as ManagementRunner
const readStockOutcome = stockModule.canReadStockOutcome as unknown as ManagementOutcomeReader
const readCustomersState = customersModule.readManagementCustomers as unknown as ManagementStateReader
const runCustomersAction = customersModule.runManagementCustomers as unknown as ManagementRunner
const readCollectionOutcome = customersModule.canReadCollectionOutcome as unknown as ManagementOutcomeReader

// ---------------------------------------------------------------------------
// The route answer
// ---------------------------------------------------------------------------

export type MobileManagementResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'denied' }
  | { kind: 'refused'; status: 400 | 403 | 404 | 409; code: string }
  | { kind: 'unavailable' }

const MANAGEMENT_REFUSAL_CODES: readonly MobileErrorCode[] = [
  'INVALID_REQUEST', 'NOT_FOUND', 'FORBIDDEN', 'STAFF_CHANGED', 'ITEM_CHANGED',
  'CUSTOMER_CHANGED', 'STOCK_CHANGED', 'INSUFFICIENT_STOCK', 'REVIEW_STALE', 'COLLECTION_CHANGED',
  'SHIFT_NOT_OPEN',
]

function isManagementRefusalCode(code: string): code is MobileErrorCode {
  return (MANAGEMENT_REFUSAL_CODES as readonly string[]).includes(code)
}

/** Maps a management outcome to the mobile contract answer: 200 success, the fixture refusals, 503 outage. */
export function mobileManagementResponse(result: MobileManagementResult<unknown>): NextResponse {
  switch (result.kind) {
    case 'ok': return mobileJson(result.value)
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'refused':
      return isManagementRefusalCode(result.code)
        ? mobileRefusal(result.status as 400 | 403 | 404 | 409, result.code)
        : mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}

// A refusal can follow writes such as a stock movement. Throw inside the
// transaction so both the writes and deferred broadcasts are discarded.
class ManagementStepRefusal extends Error {
  constructor(readonly step: { status: 400 | 403 | 404 | 409; code: string }) {
    super(step.code)
  }
}

/**
 * Runs one management action inside the tenant RLS transaction of the bound
 * context: live company access, live membership and the active branch are
 * re-read on every call, so a revoked member, a foreign branch or an
 * unrelated business cannot act. The writes run inside the same deferred
 * effects scope the shared web commands use, so broadcasts stay behind the
 * commit. Unlike the services bridge there is no business-type restriction:
 * the daily management surface serves every tenant of the demo.
 */
export async function withMobileManagementContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  run: (tx: TenantDb, member: LinkedMobileMember, ctx: MobileManagementContext, scope: BranchScope) => Promise<ManagementActionStep<T>>,
): Promise<MobileManagementResult<T>> {
  const person = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: MobileManagementContext = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    const { value, effects } = await withDeferredEffects(() => withTenant(person, async (tx): Promise<MobileManagementResult<T>> => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' } as const
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { kind: 'denied' } as const
      if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' } as const
      const scope = scopeOf(person)
      requireBranchAccess(scope, binding.branchId)
      const step = await run(tx, member, ctx, scope)
      // Preserve the terminal marker after any business writes have been rolled back.
      if (!step.ok && step.closedNoEffect) return { kind: 'refused', status: step.status, code: step.code }
      if (!step.ok) throw new ManagementStepRefusal(step)
      return { kind: 'ok', value: step.value } as const
    }))
    if (value.kind === 'ok') flushEffects(effects)
    return value
  } catch (error) {
    if (error instanceof ManagementStepRefusal) {
      return { kind: 'refused', status: error.step.status, code: error.step.code }
    }
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    if (error instanceof Error && error.message === 'MOBILE_PERMISSION_UNREADABLE') {
      // An unreadable permission is an authorization failure, never a fall-open.
      return { kind: 'refused', status: 403, code: 'FORBIDDEN' }
    }
    console.error('[mobile] demo management operation is unavailable')
    return { kind: 'unavailable' }
  }
}

// ---------------------------------------------------------------------------
// Shared strictness helpers
// ---------------------------------------------------------------------------

const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Strict body shape: exactly the known keys, every required key present. */
function strictKeys(
  input: Record<string, unknown>,
  required: readonly string[],
): boolean {
  const allowed = new Set(required)
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return false
  }
  for (const key of required) {
    if (!(key in input)) return false
  }
  return true
}

function refuse(status: 400 | 403 | 404 | 409, code: string): ManagementActionStep<never> {
  return { ok: false, status, code: code as ManagementActionCode }
}

function isRefusalShape(value: unknown): value is { status: 400 | 403 | 404 | 409; code: string } {
  if (!isRecord(value)) return false
  return (value.status === 400 || value.status === 403 || value.status === 404 || value.status === 409) &&
    typeof value.code === 'string'
}

/** A plain action step of a writer, judged against the shared refusal shape. */
function asActionStep(raw: unknown): ManagementActionStep<unknown> {
  if (isRecord(raw) && raw.ok === true) return { ok: true, value: raw.value }
  if (isRecord(raw) && raw.ok === false && isRefusalShape(raw)) {
    return { ok: false, status: raw.status, code: raw.code as ManagementActionCode }
  }
  throw new Error('MANAGEMENT_ACTION_STEP_MALFORMED')
}

/**
 * What a writer answers for one review action, narrowed to the shared
 * prepare protocol: the frozen terms, the live snapshot and its commit, or
 * the refusal of the step.
 */
function prepareOf(raw: unknown): ManagementPrepareOutcome {
  if (isRecord(raw) && raw.ok === true && isRecord(raw.terms) && isRecord(raw.snapshot) &&
    typeof raw.commit === 'function') {
    return {
      ok: true,
      terms: raw.terms,
      snapshot: raw.snapshot,
      commit: raw.commit as () => Promise<unknown>,
    }
  }
  if (isRecord(raw) && raw.ok === false && isRefusalShape(raw)) {
    return { ok: false, status: raw.status, code: raw.code }
  }
  throw new Error('MANAGEMENT_OPERATION_PREPARED_MALFORMED')
}

function normalizeRevalidation(
  raw: unknown,
  refused: { status: 400 | 403 | 404 | 409; code: string },
): { ok: true } | { ok: false; status: 400 | 403 | 404 | 409; code: string } {
  if (raw === true) return { ok: true }
  if (raw === false) return { ok: false, status: refused.status, code: refused.code }
  if (isRecord(raw) && raw.ok === true) return { ok: true }
  if (isRecord(raw) && raw.ok === false && isRefusalShape(raw)) {
    return { ok: false, status: raw.status, code: raw.code }
  }
  throw new Error('MANAGEMENT_REVALIDATION_MALFORMED')
}

// ---------------------------------------------------------------------------
// The state read
// ---------------------------------------------------------------------------

/**
 * The state read of the management workspace: the team surface (permissions,
 * branches, roles and staff) of the team module combined with the catalog,
 * warehouse and balance surface of the stock module and the customer surface
 * of the customers module. Each module answers only the records its live
 * permissions call for, so the combined state carries exactly the categories
 * the caller holds.
 */
async function runManagementState(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementActionStep<unknown>> {
  if (!isRecord(input) || !strictKeys(input, [])) return refuse(400, 'INVALID_REQUEST')
  const [team, stock, customers] = await Promise.all([
    readManagementTeam(tx, member, ctx, scope),
    readStockState(tx, member, ctx, scope),
    readCustomersState(tx, member, ctx, scope),
  ])
  return {
    ok: true as const,
    value: { ...team, ...stock, ...customers } as Record<string, unknown>,
  }
}

// ---------------------------------------------------------------------------
// The review/confirm actions
// ---------------------------------------------------------------------------

/** The bound operation identity and the reviewed revision of one review input. */
function reviewShapeOf(input: unknown): { operationId: string; reviewedRevision?: number } | null {
  if (!isRecord(input)) return null
  const operationId = input.operationId
  if (typeof operationId !== 'string' || !UUID_PATTERN.test(operationId)) return null
  const reviewedRevision = input.reviewedRevision
  if (reviewedRevision === undefined) return { operationId: operationId.toLowerCase() }
  if (typeof reviewedRevision !== 'number' || !Number.isInteger(reviewedRevision) || reviewedRevision < 1) return null
  return { operationId: operationId.toLowerCase(), reviewedRevision }
}

/** The fingerprint of the re-presented body: every key except the reviewed revision. */
function inputFingerprintOf(input: unknown): string {
  if (!isRecord(input)) return fingerprintManagementObject(null)
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (key !== 'reviewedRevision') body[key] = value
  }
  return fingerprintManagementObject(body)
}

async function runManagementReview(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  action: ManagementReviewAction,
  input: unknown,
  runner: ManagementRunner,
): Promise<ManagementActionStep<unknown>> {
  const shape = reviewShapeOf(input)
  if (!shape) return refuse(400, 'INVALID_REQUEST')
  const inputFingerprint = inputFingerprintOf(input)

  // The confirmation locks the registry row BEFORE the writer re-derives
  // anything under its business locks, so a committed confirmation replays
  // its answer and the two confirmations of one operation serialize there.
  if (shape.reviewedRevision !== undefined) {
    return confirmManagementOperation(tx, ctx, {
      action,
      operationId: shape.operationId,
      reviewedRevision: shape.reviewedRevision,
      inputFingerprint,
      prepare: async () => prepareOf(await runner(tx, member, ctx, scope, action, input)),
      revalidate: makeRevalidate(tx, member, ctx, scope, { status: 403, code: 'FORBIDDEN' }),
    })
  }

  // The reservation: the writer freezes the terms and the snapshot first,
  // then the engine seals them under the operation identity.
  const prepared = prepareOf(await runner(tx, member, ctx, scope, action, input))
  if (!prepared.ok) return refuse(prepared.status, prepared.code)
  return reserveManagementOperation(tx, ctx, {
    action,
    operationId: shape.operationId,
    terms: prepared.terms,
    snapshot: prepared.snapshot,
    inputFingerprint,
  })
}

/**
 * The fresh revalidation of one confirm or outcome read through the writer's
 * own reader: the live permission and the frozen scope of the reviewed
 * terms. A boolean false is the reader's own refusal and answers with the
 * fallback of the path (a confirmation is FORBIDDEN, an outcome discloses
 * nothing).
 */
function makeRevalidate(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  refused: { status: 400 | 403 | 404 | 409; code: string },
): ManagementRevalidate {
  return async (kind, terms) => {
    const reader = kind === 'collect' ? readCollectionOutcome : readStockOutcome
    return normalizeRevalidation(await reader(tx, member, ctx, scope, terms), refused)
  }
}

// ---------------------------------------------------------------------------
// The outcome action
// ---------------------------------------------------------------------------

async function runManagementOutcome(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementActionStep<unknown>> {
  if (!isRecord(input) || !strictKeys(input, ['operationId'])) return refuse(400, 'INVALID_REQUEST')
  const operationId = input.operationId
  if (typeof operationId !== 'string' || !UUID_PATTERN.test(operationId)) return refuse(404, 'NOT_FOUND')
  return readManagementOperationOutcome(tx, ctx, {
    operationId: operationId.toLowerCase(),
    revalidate: makeRevalidate(tx, member, ctx, scope, { status: 404, code: 'NOT_FOUND' }),
  })
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * One management action of the workspace inside the supplied tenant
 * transaction: the step answers the raw value of the fixture contract or the
 * refusal (400 bad body, 403 denied authority or scope, 404 a record the
 * caller must not learn about, 409 a stale record, reservation or fence).
 */
export async function runManagementAction(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  action: MobileManagementAction,
  input: unknown,
): Promise<ManagementActionStep<unknown>> {
  switch (action) {
    case 'state': return runManagementState(tx, member, ctx, scope, input)
    case 'teamUpdate': case 'report': case 'invoice':
      return runManagementTeam(tx, member, ctx, scope, action, input)
    case 'itemCreate': case 'itemUpdate':
      return asActionStep(await runStockAction(tx, member, ctx, scope, action, input))
    case 'stockCount': case 'stockAdjust': case 'stockTransfer':
      return runManagementReview(tx, member, ctx, scope, action, input, runStockAction)
    case 'customerCreate': case 'customerUpdate': case 'statement':
      return asActionStep(await runCustomersAction(tx, member, ctx, scope, action, input))
    case 'collect':
      return runManagementReview(tx, member, ctx, scope, 'collect', input, runCustomersAction)
    case 'outcome': return runManagementOutcome(tx, member, ctx, scope, input)
  }
}

/**
 * The branch-filtered statement of one customer for the GET
 * /api/mobile/customers/[id]/statement endpoint (037-F T040): the same
 * projection the statement action answers, over the caller's branch scope
 * only.
 */
export async function runManagementStatement(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  customerId: string,
): Promise<ManagementActionStep<unknown>> {
  const step = await runCustomersAction(tx, member, ctx, scope, 'statement', { customerId })
  return asActionStep(step)
}
