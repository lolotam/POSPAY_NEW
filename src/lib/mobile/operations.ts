import crypto from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { NextResponse } from 'next/server'
import { mobileOperations } from '@/lib/db/schema'
import { withTenant, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { quoteDraftCart } from './drafts'
import type { MobileActor } from './company-access'
import { hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import { mobileJson, mobileRefusal } from './contract'
import { demoShifts } from './pos-schema'
import type { MobilePosBinding } from './pos'
import type { MobileSession } from './session'
import type { MobileOperationReserveInput } from './operation-schemas'

// 037-D T023: the scoped operation lifecycle over the `mobile_operations`
// registry (FR-009/FR-010). Reserve freezes one reviewed sale intent of the
// bound draft binding without any business write; status and discovery are
// read-only answers for a reconnecting client; close seals a generation that
// provably produced no committed result and no external exposure. The
// registry never stores a commercial payload — only the frozen revision, the
// reviewed terms fingerprint and the terminal outcome. Every action runs
// inside the tenant RLS transaction of the bound context, is limited to the
// initiating user of the bound tenant and branch, and re-reads the live
// membership, branch scope and createSales permission, so a revoked member
// or permission cannot act.

export interface MobileOperationScope {
  tenantId: string
  branchId: string
  userId: string
}

export type MobileOperationErrorCode =
  | 'INVALID_REQUEST'
  | 'SHIFT_NOT_OPEN'
  | 'INSUFFICIENT_STOCK'
  | 'OPERATION_STALE'
  | 'OPERATION_CONFLICT'
  | 'OPERATION_NOT_CLOSABLE'

export type MobileOperationResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'missing' }
  | { kind: 'denied' }
  | { kind: 'permission' }
  | { kind: 'invalid'; code: MobileOperationErrorCode }
  | { kind: 'unavailable' }

export interface MobileOperationRow {
  tenantId: string
  id: string
  branchId: string
  userId: string
  kind: string
  workRef: string
  revision: number
  termsFingerprint: string
  generation: number
  state: string
  resultRef: string | null
  paymentAttemptId: string | null
  createdAt: Date
  updatedAt: Date
}

export interface OperationTerms {
  lines: Array<{ itemId: string; quantity: number; price: string }>
  total: string
}

export interface OperationFrozenView {
  status: 'reserved'
  operationId: string
  kind: string
  workRef: string
  revision: number
  generation: number
  termsFingerprint: string
  terms?: OperationTerms
}

export interface OperationReviewView {
  status: 'review_required'
  operationId?: string
  revision?: number
  generation?: number
}

export interface OperationManualReviewView {
  status: 'manual_review'
  operationId: string
  revision: number
  generation: number
}

export type ReserveView = OperationFrozenView | OperationReviewView | OperationManualReviewView

export interface OperationStatusView {
  operationId: string
  kind: string
  workRef: string
  revision: number
  generation: number
  state: string
  resultRef: string | null
  createdAt: string
  updatedAt: string
}

export interface OperationDiscoveryView {
  operations: Array<{
    operationId: string
    kind: string
    workRef: string
    revision: number
    generation: number
    state: string
    createdAt: string
  }>
}

export interface OperationCloseView {
  operationId: string
  status: 'closed_no_effect' | 'committed' | 'manual_review'
  generation: number
  resultRef: string | null
}

const OPERATION_COLUMNS = {
  tenantId: mobileOperations.tenantId,
  id: mobileOperations.id,
  branchId: mobileOperations.branchId,
  userId: mobileOperations.userId,
  kind: mobileOperations.kind,
  workRef: mobileOperations.workRef,
  revision: mobileOperations.revision,
  termsFingerprint: mobileOperations.termsFingerprint,
  generation: mobileOperations.generation,
  state: mobileOperations.state,
  resultRef: mobileOperations.resultRef,
  paymentAttemptId: mobileOperations.paymentAttemptId,
  createdAt: mobileOperations.createdAt,
  updatedAt: mobileOperations.updatedAt,
}

const PENDING_STATES = ['reserved', 'in_progress', 'manual_review'] as const

/** The outstanding operations a recovery search answers; the index stays a bounded read. */
const DISCOVERY_LIMIT = 100

/**
 * Recomputes the canonical DraftStore content digest of one cart — the
 * Android `DraftStore.digest` recipe: the shift id, then the customer id or
 * `-`, then every line sorted by itemId as `itemId|quantity|price`, each
 * newline terminated, SHA-256 over the UTF-8 text. The presented
 * termsFingerprint is trusted only when it equals this recomputation, and
 * the recomputed digest is what matching and freezing use.
 */
function computeOperationTermsFingerprint(
  shiftId: string,
  customerId: string | null,
  lines: ReadonlyArray<{ itemId: string; quantity: number; price: string }>,
): string {
  const canonical = `${shiftId}\n${customerId ?? '-'}\n${[...lines]
    .sort((left, right) => (left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1 : 0))
    .map((line) => `${line.itemId}|${line.quantity}|${line.price}\n`)
    .join('')}`
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex')
}

/**
 * The live authorization of one operation action: current company access,
 * current membership, active branch and the fresh createSales permission
 * read by requireFreshPermission with no cache. It runs before slot 0 for
 * every action and again after the slot-0 wait before a mutation, so a
 * member or permission revoked while the request waited cannot act.
 */
export async function reauthorizeMobileOperation(
  tx: TenantDb,
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
): Promise<MobileOperationResult<null>> {
  if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' }
  const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
  if (!member || member.user.id !== actor.userId) return { kind: 'denied' }
  if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' }
  if (!(await holdsMobilePermission(tx, member, 'createSales'))) return { kind: 'permission' }
  return { kind: 'ok', value: null }
}

/**
 * Runs one operation action inside the tenant RLS transaction of the bound
 * context. The route callback checks the branch scope itself before it
 * touches operation rows.
 */
export async function withMobileOperationContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  run: (tx: TenantDb, person: TenantSessionContext, ctx: MobileOperationScope) => Promise<MobileOperationResult<T>>,
): Promise<MobileOperationResult<T>> {
  const person: TenantSessionContext = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: MobileOperationScope = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    return await withTenant(person, async (tx) => {
      const authorized = await reauthorizeMobileOperation(tx, session, actor, binding)
      if (authorized.kind !== 'ok') return authorized
      return run(tx, person, ctx)
    })
  } catch (error) {
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    console.error('[mobile] operation lifecycle is unavailable')
    return { kind: 'unavailable' }
  }
}

/**
 * Slot 0 of the shared lock order (docs/pospay/LOCK_ORDER.md): the scoped
 * operation row taken FOR UPDATE, after the request has authorized and before
 * any other row or advisory lock of the request. Confirm, close and every
 * later resolution path serialize on this row; the caller re-checks the
 * state, the accepted revision, the terms fingerprint and the generation
 * after the wait, and re-runs the authorization before it mutates. A writer
 * that already holds a later business lock must never acquire it. The row is
 * addressed by tenant and branch only, so a later authorized reviewer of the
 * same branch can take it for a record another cashier initiated.
 */
export async function lockMobileOperation(
  tx: TenantDb,
  scope: { tenantId: string; branchId: string },
  operationId: string,
): Promise<MobileOperationRow | null> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
    eq(mobileOperations.id, operationId),
  )).for('update')
  return row ?? null
}

function isTerminal(state: string): boolean {
  return state === 'committed' || state === 'closed_no_effect'
}

/** The operation row of one proposed id inside the tenant, in any state, branch or user scope. */
async function readOperationById(tx: TenantDb, scope: MobileOperationScope, operationId: string): Promise<MobileOperationRow | null> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, operationId),
  )).limit(1)
  return row ?? null
}

/** The one unresolved operation a scoped work reference holds for its initiating user. */
async function findPendingOperation(tx: TenantDb, scope: MobileOperationScope, kind: string, workRef: string): Promise<MobileOperationRow | null> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
    eq(mobileOperations.userId, scope.userId),
    eq(mobileOperations.kind, kind),
    eq(mobileOperations.workRef, workRef),
    inArray(mobileOperations.state, [...PENDING_STATES]),
  )).limit(1)
  return row ?? null
}

type OperationDecision =
  | { kind: 'canonical'; operation: MobileOperationRow }
  | { kind: 'hold'; operation: MobileOperationRow }
  | { kind: 'stale' }
  | { kind: 'review'; operation: MobileOperationRow }

/**
 * Decides a repeat reserve against the operation the id or the scoped work
 * binding names, on the recomputed fingerprint: the same accepted revision
 * and fingerprint return the canonical operation (a lost-response
 * resolution), an operation under manual review is reported as such and
 * never as reserved, an older revision is a stale retry of a superseded
 * intent, and any newer revision or changed fingerprint is a material
 * change that needs the review flow before the pending generation moves.
 */
function decideRepeat(operation: MobileOperationRow, revision: number, fingerprint: string): OperationDecision {
  if (isTerminal(operation.state)) return { kind: 'stale' }
  if (operation.revision === revision && operation.termsFingerprint === fingerprint) {
    return operation.state === 'manual_review'
      ? { kind: 'hold', operation }
      : { kind: 'canonical', operation }
  }
  if (revision < operation.revision) return { kind: 'stale' }
  return { kind: 'review', operation }
}

function frozenView(operation: MobileOperationRow, terms?: OperationTerms): OperationFrozenView {
  return {
    status: 'reserved',
    operationId: operation.id,
    kind: operation.kind,
    workRef: operation.workRef,
    revision: operation.revision,
    generation: operation.generation,
    termsFingerprint: operation.termsFingerprint,
    ...(terms ? { terms } : {}),
  }
}

function reviewView(operation: MobileOperationRow | null): OperationReviewView {
  return operation
    ? { status: 'review_required', operationId: operation.id, revision: operation.revision, generation: operation.generation }
    : { status: 'review_required' }
}

function fromDecision(decision: OperationDecision): MobileOperationResult<ReserveView> {
  switch (decision.kind) {
    case 'canonical': return { kind: 'ok', value: frozenView(decision.operation) }
    case 'hold':
      return {
        kind: 'ok',
        value: {
          status: 'manual_review',
          operationId: decision.operation.id,
          revision: decision.operation.revision,
          generation: decision.operation.generation,
        },
      }
    case 'stale': return { kind: 'invalid', code: 'OPERATION_STALE' }
    case 'review': return { kind: 'ok', value: reviewView(decision.operation) }
  }
}

type TermsRevalidation =
  | { kind: 'ready'; terms: OperationTerms }
  | { kind: 'review' }
  | { kind: 'invalid'; code: MobileOperationErrorCode }
  | { kind: 'denied' }
  | { kind: 'permission' }
  | { kind: 'unavailable' }

/**
 * Revalidates a fresh sale intent read-only: prices and stock against the
 * current catalog of the bound branch, and the open demo shift of the bound
 * cashier. Nothing is priced into a write and no business row is touched.
 */
async function revalidateSaleTerms(
  tx: TenantDb,
  ctx: MobileOperationScope,
  input: MobileOperationReserveInput,
  demoCatalog: boolean,
): Promise<TermsRevalidation> {
  const quote = await quoteDraftCart(tx, ctx, input.lines, demoCatalog)
  if (quote.kind === 'invalid') return { kind: 'invalid', code: 'INVALID_REQUEST' }
  if (quote.kind === 'denied') return { kind: 'denied' }
  if (quote.kind === 'permission') return { kind: 'permission' }
  if (quote.kind === 'unavailable') return { kind: 'unavailable' }
  if (quote.value.status === 'insufficient') return { kind: 'invalid', code: 'INSUFFICIENT_STOCK' }
  if (quote.value.status === 'changed') return { kind: 'review' }
  const [shift] = await tx.select({ id: demoShifts.id }).from(demoShifts).where(and(
    eq(demoShifts.tenantId, ctx.tenantId),
    eq(demoShifts.branchId, ctx.branchId),
    eq(demoShifts.userId, ctx.userId),
    eq(demoShifts.id, input.shiftId),
    eq(demoShifts.status, 'open'),
  )).limit(1)
  if (!shift) return { kind: 'invalid', code: 'SHIFT_NOT_OPEN' }
  return { kind: 'ready', terms: { lines: quote.value.lines, total: quote.value.total } }
}

type InsertOutcome =
  | { kind: 'inserted'; row: MobileOperationRow }
  | { kind: 'collision' }

async function insertReservedOperation(
  tx: TenantDb,
  ctx: MobileOperationScope,
  input: MobileOperationReserveInput,
  fingerprint: string,
): Promise<InsertOutcome> {
  const id = input.proposedOperationId ?? crypto.randomUUID()
  // Keep the transaction usable so a simultaneous matching reservation can read the winner.
  const [row] = await tx.insert(mobileOperations).values({
    tenantId: ctx.tenantId,
    id,
    branchId: ctx.branchId,
    userId: ctx.userId,
    kind: input.kind,
    workRef: input.workRef,
    revision: input.revision,
    termsFingerprint: fingerprint,
  }).onConflictDoNothing().returning(OPERATION_COLUMNS)
  return row ? { kind: 'inserted', row } : { kind: 'collision' }
}

/**
 * Reserves the scoped sale operation of one bound draft. The presented
 * terms fingerprint must equal the recomputed DraftStore digest of the
 * submitted lines, shift and customer; a matching repeat — by proposed id
 * or by scoped work binding — returns the canonical unresolved operation
 * (or its manual-review state) without re-pricing; a stale intent is
 * refused and a material change is answered with `review_required`; a fresh
 * intent is fully revalidated and frozen, and a race with a matching
 * concurrent reserve resolves the same canonical operation. No payment,
 * sale or kitchen effect is ever created here.
 */
export async function reserveMobileOperation(
  tx: TenantDb,
  ctx: MobileOperationScope,
  input: MobileOperationReserveInput,
  demoCatalog: boolean,
): Promise<MobileOperationResult<ReserveView>> {
  const fingerprint = computeOperationTermsFingerprint(input.shiftId, input.customerId ?? null, input.lines)
  if (input.termsFingerprint !== fingerprint) return { kind: 'invalid', code: 'INVALID_REQUEST' }
  if (input.proposedOperationId) {
    const bound = await readOperationById(tx, ctx, input.proposedOperationId)
    if (bound) {
      if (bound.branchId !== ctx.branchId || bound.userId !== ctx.userId) return { kind: 'missing' }
      if (bound.kind !== input.kind || bound.workRef !== input.workRef) {
        return { kind: 'invalid', code: 'OPERATION_CONFLICT' }
      }
      return fromDecision(decideRepeat(bound, input.revision, fingerprint))
    }
  }
  const pending = await findPendingOperation(tx, ctx, input.kind, input.workRef)
  if (pending) return fromDecision(decideRepeat(pending, input.revision, fingerprint))
  const revalidated = await revalidateSaleTerms(tx, ctx, input, demoCatalog)
  if (revalidated.kind !== 'ready') {
    if (revalidated.kind === 'review') return { kind: 'ok', value: reviewView(null) }
    if (revalidated.kind === 'invalid') return { kind: 'invalid', code: revalidated.code }
    if (revalidated.kind === 'denied') return { kind: 'denied' }
    if (revalidated.kind === 'permission') return { kind: 'permission' }
    return { kind: 'unavailable' }
  }
  const inserted = await insertReservedOperation(tx, ctx, input, fingerprint)
  if (inserted.kind === 'inserted') return { kind: 'ok', value: frozenView(inserted.row, revalidated.terms) }
  const recovered = await findPendingOperation(tx, ctx, input.kind, input.workRef)
  if (recovered) return fromDecision(decideRepeat(recovered, input.revision, fingerprint))
  return { kind: 'invalid', code: 'OPERATION_CONFLICT' }
}

/**
 * The read-only authoritative outcome of one operation initiated by the
 * bound user in the bound branch. An unknown id, an operation of another
 * branch or user, and an operation outside the person's scope answer the
 * same `missing`, so nothing of another scope is ever disclosed.
 */
export async function readMobileOperationStatus(
  tx: TenantDb,
  scope: MobileOperationScope,
  operationId: string,
): Promise<MobileOperationResult<OperationStatusView>> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
    eq(mobileOperations.userId, scope.userId),
    eq(mobileOperations.id, operationId),
  )).limit(1)
  if (!row) return { kind: 'missing' }
  return {
    kind: 'ok',
    value: {
      operationId: row.id,
      kind: row.kind,
      workRef: row.workRef,
      revision: row.revision,
      generation: row.generation,
      state: row.state,
      resultRef: row.resultRef,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
  }
}

/**
 * Discovers the outstanding work the bound user initiated in the bound
 * branch after a local data loss: every unresolved operation the current
 * scope may act in, oldest first. The read is bounded and carries no result
 * payload.
 */
export async function discoverMobileOperations(
  tx: TenantDb,
  scope: MobileOperationScope,
): Promise<MobileOperationResult<OperationDiscoveryView>> {
  const rows = await tx.select({
    id: mobileOperations.id,
    kind: mobileOperations.kind,
    workRef: mobileOperations.workRef,
    revision: mobileOperations.revision,
    generation: mobileOperations.generation,
    state: mobileOperations.state,
    createdAt: mobileOperations.createdAt,
  }).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
    eq(mobileOperations.userId, scope.userId),
    inArray(mobileOperations.state, [...PENDING_STATES]),
  )).orderBy(asc(mobileOperations.createdAt), asc(mobileOperations.id)).limit(DISCOVERY_LIMIT)
  return {
    kind: 'ok',
    value: {
      operations: rows.map((row) => ({
        operationId: row.id,
        kind: row.kind,
        workRef: row.workRef,
        revision: row.revision,
        generation: row.generation,
        state: row.state,
        createdAt: row.createdAt.toISOString(),
      })),
    },
  }
}

export interface MobileCloseOperation {
  session: MobileSession
  actor: MobileActor
  binding: MobilePosBinding
  operationId: string
}

/**
 * Closes one operation without effect, serialized on the slot-0 row lock
 * against confirm and resolution. After the wait the live membership,
 * branch and createSales permission are re-read, so a revocation during the
 * wait cannot seal a generation. The answer is always the authoritative
 * outcome: a committed result or a manual review is reported unchanged even
 * when a payment attempt is linked, only an unexposed pending generation is
 * sealed, and the registry guard keeps the sealed generation immune to a
 * late confirm. The close never revives or rewrites a terminal row.
 */
export async function closeMobileOperation(
  tx: TenantDb,
  input: MobileCloseOperation,
): Promise<MobileOperationResult<OperationCloseView>> {
  const scope: MobileOperationScope = {
    tenantId: input.binding.tenantId,
    branchId: input.binding.branchId,
    userId: input.actor.userId,
  }
  const row = await lockMobileOperation(tx, scope, input.operationId)
  if (!row) return { kind: 'missing' }
  if (row.userId !== input.actor.userId) return { kind: 'missing' }
  const fresh = await reauthorizeMobileOperation(tx, input.session, input.actor, input.binding)
  if (fresh.kind !== 'ok') return fresh
  if (row.state === 'committed') {
    return {
      kind: 'ok',
      value: { operationId: row.id, status: 'committed', generation: row.generation, resultRef: row.resultRef },
    }
  }
  if (row.state === 'manual_review') {
    return {
      kind: 'ok',
      value: { operationId: row.id, status: 'manual_review', generation: row.generation, resultRef: null },
    }
  }
  if (row.state === 'closed_no_effect') {
    return {
      kind: 'ok',
      value: { operationId: row.id, status: 'closed_no_effect', generation: row.generation, resultRef: null },
    }
  }
  if (row.paymentAttemptId) return { kind: 'invalid', code: 'OPERATION_NOT_CLOSABLE' }
  await tx.update(mobileOperations).set({ state: 'closed_no_effect', updatedAt: new Date() }).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, input.operationId),
  ))
  return {
    kind: 'ok',
    value: { operationId: row.id, status: 'closed_no_effect', generation: row.generation, resultRef: null },
  }
}

/** Maps an operation outcome to the mobile contract answer: 200 success, 400/403/404 refusals, 503 outage. */
export function mobileOperationResponse<T>(
  result: MobileOperationResult<T>,
): NextResponse {
  switch (result.kind) {
    case 'ok': return mobileJson(result.value)
    case 'missing': return mobileRefusal(404, 'NOT_FOUND')
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'permission': return mobileRefusal(403, 'MOBILE_NOT_ALLOWED')
    case 'invalid': return mobileRefusal(400, result.code)
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}
