import crypto from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { NextResponse } from 'next/server'
import { mobileOperations, posPaymentAttempts } from '@/lib/db/schema'
import { withTenant, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { hashRequest } from '@/lib/idempotency'
import { compareMoneyExact } from '@/lib/money'
import { openPaymentAttempt, type AttemptResults } from '@/lib/pos/payment-attempts'
import { applyTerminalCommand, type Evidence, type EvidenceCommand, type Resolution, type TerminalAttempt } from '@/lib/pos/terminal-attempt-core'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { quoteDraftCart } from './drafts'
import type { MobileActor } from './company-access'
import { hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import type { Permission } from '@/lib/auth/require-fresh-permission'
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
  | 'IDEMPOTENCY_CONFLICT'
  | 'OPERATION_STALE'
  | 'OPERATION_CONFLICT'
  | 'OPERATION_NOT_CLOSABLE'
  | 'EXTERNAL_COLLECTION_BLOCKED'
  | 'OPERATION_RESOLUTION_REFUSED'
  | 'RETURN_EXCEEDS_REMAINING'
  | 'REFUND_CASH_EXCEEDS_DRAWER'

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
  /** The linked external-collection attempt, when one was started (FR-010 review pointer). */
  paymentAttemptId: string | null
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
 * the recomputed digest is what matching and freezing use. The 037-D T025
 * confirm path recomputes the same digest over the re-presented terms, so a
 * confirmation can only run for exactly the cart the reserve froze.
 */
export function computeOperationTermsFingerprint(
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
 * current membership, active branch and the fresh permission read by
 * requireFreshPermission with no cache — `createSales` for the cashier
 * lifecycle actions, `manageSales` for the authorized same-branch review
 * resolution and `processReturns` for the linked-return actions. It runs
 * before slot 0 for every action and again after the slot-0 wait before a
 * mutation, so a member or permission revoked while the request waited
 * cannot act.
 */
export async function reauthorizeMobileOperation(
  tx: TenantDb,
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  permission: Permission = 'createSales',
): Promise<MobileOperationResult<null>> {
  if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' }
  const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
  if (!member || member.user.id !== actor.userId) return { kind: 'denied' }
  if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' }
  if (!(await holdsMobilePermission(tx, member, permission))) return { kind: 'permission' }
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
  permission: Permission = 'createSales',
): Promise<MobileOperationResult<T>> {
  const person: TenantSessionContext = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: MobileOperationScope = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    return await withTenant(person, async (tx) => {
      const authorized = await reauthorizeMobileOperation(tx, session, actor, binding, permission)
      if (authorized.kind !== 'ok') return authorized
      return run(tx, person, ctx)
    })
  } catch (error) {
    // A refused writer throws after it has written its operation row, so the
    // throw rolls the reservation back together with the refusal: a refused
    // return intent never leaves a pending operation behind.
    if (error instanceof MobileOperationRefused) return error.result
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    console.error('[mobile] operation lifecycle is unavailable')
    return { kind: 'unavailable' }
  }
}

/**
 * The refusal of one mobile writer decision that must roll the transaction
 * back (037-D T029): the writer has already reserved its operation row, so
 * the refusal travels as this error, the tenant transaction rolls the
 * reservation back and the route answers the carried result. The same
 * pattern as the shared terminal core's command refusal. Every variant of
 * `MobileOperationResult` except `ok` is a refusal.
 */
export type MobileOperationRefusal =
  | { kind: 'missing' }
  | { kind: 'denied' }
  | { kind: 'permission' }
  | { kind: 'invalid'; code: MobileOperationErrorCode }
  | { kind: 'unavailable' }

export class MobileOperationRefused extends Error {
  constructor(readonly result: MobileOperationRefusal) {
    super(`MOBILE_OPERATION_REFUSED:${result.kind === 'invalid' ? result.code : result.kind}`)
    this.name = 'MobileOperationRefused'
  }
}

/** Refuses with a rollback (see MobileOperationRefused); never returns. */
export function refuseMobileOperation(result: MobileOperationRefusal): never {
  throw new MobileOperationRefused(result)
}

/**
 * Slot 0 of the shared lock order (docs/pospay/LOCK_ORDER.md): the scoped
 * operation row taken FOR UPDATE, after the request has authorized and before
 * any other row or advisory lock of the request. Confirm, close and every
 * later resolution path serialize on this row; the caller re-checks the
 * state, the accepted revision, the terms fingerprint and the generation
 * after the wait, and re-runs the authorization before it mutates. A writer
 * that already holds a later business lock must never acquire it. The row is
 * addressed by tenant, branch AND the explicit operation kind — `'sale'` for
 * the close, external start/record, resolve and sale confirm paths, and
 * `'return'` for the return paths — so a sale endpoint can never lock or
 * reveal a return operation and vice versa: a foreign kind answers the same
 * `missing` (404) as an unknown id. A later authorized reviewer of the same
 * branch can still take the row for a record another cashier initiated.
 */
export async function lockMobileOperation(
  tx: TenantDb,
  scope: { tenantId: string; branchId: string },
  operationId: string,
  kind: 'sale' | 'return',
): Promise<MobileOperationRow | null> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
    eq(mobileOperations.id, operationId),
    eq(mobileOperations.kind, kind),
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

/**
 * The tenant-wide row of one proposed operation id, in any state and branch
 * (037-D T029). The return confirm reads it before the slot-0 lock so a
 * foreign-branch or foreign-user reuse of a proposed id answers `missing`
 * without disclosing the record.
 */
export async function readMobileOperationById(tx: TenantDb, tenantId: string, operationId: string): Promise<MobileOperationRow | null> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, tenantId),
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

/**
 * The one unresolved return operation the bound branch holds for an original
 * invoice, whoever proposed it (037-D T029). The scoped pending uniqueness
 * of the registry makes it the serialization point of the remaining
 * refundable amounts: a confirm whose reservation lost the race answers
 * OPERATION_CONFLICT while the winner is unresolved, and a fresh partial
 * intent after the winner committed reserves freely.
 */
export async function findPendingMobileOperation(
  tx: TenantDb,
  scope: Pick<MobileOperationScope, 'tenantId' | 'branchId'>,
  kind: string,
  workRef: string,
): Promise<MobileOperationRow | null> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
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
 * bound user in the bound branch, answering ONLY the kind the endpoint
 * serves: the sale status endpoint passes `'sale'` and the return status
 * endpoint `'return'`, so neither endpoint ever reveals an operation of the
 * other kind. The view fields are identical for both kinds. An unknown id,
 * an operation of another branch or user, an operation outside the person's
 * scope and an operation of the other kind answer the same `missing`, so
 * nothing outside the endpoint's kind and scope is ever disclosed.
 */
export async function readMobileOperationStatus(
  tx: TenantDb,
  scope: MobileOperationScope,
  operationId: string,
  kind: 'sale' | 'return',
): Promise<MobileOperationResult<OperationStatusView>> {
  const [row] = await tx.select(OPERATION_COLUMNS).from(mobileOperations).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.branchId, scope.branchId),
    eq(mobileOperations.userId, scope.userId),
    eq(mobileOperations.id, operationId),
    eq(mobileOperations.kind, kind),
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
      paymentAttemptId: row.paymentAttemptId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
  }
}

/**
 * Discovers the outstanding work the bound user initiated in the bound
 * branch after a local data loss: every unresolved SALE operation the
 * current scope may act in, oldest first — the discovery flow serves the
 * sale recovery of the bound draft, so return operations never appear here
 * and are answered only by the return status endpoint. The read is bounded
 * and carries no result payload.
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
    eq(mobileOperations.kind, 'sale'),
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
  const row = await lockMobileOperation(tx, scope, input.operationId, 'sale')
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

// ==================== External collection exposure and review (037-D T024, FR-010) ====================
//
// The external path of one reserved sale operation: the server records the
// POSSIBILITY of a collection before the staff is instructed to use an
// external terminal, links one scoped `pos_payment_attempts` row, and only
// people report what the terminal actually did. An approved terminal attempt
// is evidence of exposure, never a settled invoice: once success is recorded
// the operation is flagged `manual_review` and stays blocked until the
// scoped settlement of the original operation (037-D T025) commits the sale,
// the final attempt linkage and the outcome together — this station never
// creates a sale and never marks an operation committed. Every action here
// takes the operation row FOR UPDATE first (slot 0 of the shared lock
// order), re-reads the live permission after the wait, and never holds an
// attempt lock across another wait; the attempt row is only ever written
// while the operation fence is held, so no separate attempt lock is taken at
// all. No gateway call, no payment initiation, no external resource.

/** The columns of one scoped attempt row the external paths read and write. */
const EXTERNAL_ATTEMPT_COLUMNS = {
  id: posPaymentAttempts.id,
  attemptKey: posPaymentAttempts.attemptKey,
  branchId: posPaymentAttempts.branchId,
  actor: posPaymentAttempts.actor,
  terms: posPaymentAttempts.terms,
  amount: posPaymentAttempts.amount,
  currency: posPaymentAttempts.currency,
  state: posPaymentAttempts.state,
  results: posPaymentAttempts.results,
  version: posPaymentAttempts.version,
}

type ExternalAttemptRow = Pick<
  typeof posPaymentAttempts.$inferSelect,
  'id' | 'attemptKey' | 'branchId' | 'actor' | 'terms' | 'amount' | 'currency' | 'state' | 'results' | 'version'
>

export interface MobileExternalAttemptView {
  attemptKey: string
  state: string
  attemptRevision: number
  amount: string
  currency: string
  /** False when the answer replays the attempt an earlier start created. */
  created: boolean
}

export interface MobileExternalStartView {
  operationId: string
  operationState: string
  generation: number
  attempt: MobileExternalAttemptView
}

export interface MobileExternalRecordView {
  operationId: string
  operationState: string
  generation: number
  attempt: { attemptKey: string; state: string; attemptRevision: number }
  evidence: {
    legIndex: number
    outcome: string
    reference: string
    actualAmount: string
    currency: string
    approvalCode?: string
  }
}

export interface MobileExternalResolveView {
  operationId: string
  operationState: string
  generation: number
  /** The decision actually stored for the attempt, or null when none was recorded. */
  decision: string | null
  attempt: { attemptKey: string; state: string; attemptRevision: number } | null
}

export interface MobileExternalLifecycleInput {
  session: MobileSession
  actor: MobileActor
  binding: MobilePosBinding
  operationId: string
}

export interface MobileExternalStartInput extends MobileExternalLifecycleInput {
  attemptKey: string
  method: 'knet' | 'card'
  amount: string
  terminalId: string
  businessDate: string
}

export interface MobileExternalRecordInput extends MobileExternalLifecycleInput {
  command: EvidenceCommand
}

export interface MobileExternalResolveInput extends MobileExternalLifecycleInput {
  command: Resolution
}

/** The decisions that settle an external disposition once and can never be replaced afterwards. */
const FINAL_EXTERNAL_DECISIONS = new Set(['verified_approved', 'verified_declined', 'verified_compensated'])

/**
 * The refusal of one shared terminal-attempt command, mapped to the mobile
 * contract codes: the evidence and restitution checks of the shared core are
 * input refusals (`INVALID_REQUEST`), and a decision the attempt's recorded
 * evidence can no longer accept keeps the review block with a stable code.
 */
class MobileCommandRefused {
  constructor(readonly result: MobileOperationResult<never>) {}
}

function refuseMobileCommand(code: string): never {
  throw new MobileCommandRefused({
    kind: 'invalid',
    code: code === 'SPLIT_REVIEW_REQUIRED' ? 'OPERATION_RESOLUTION_REFUSED' : 'INVALID_REQUEST',
  })
}

/** The attempt row of one tenant-scoped attempt key. */
async function readExternalAttemptByKey(tx: TenantDb, tenantId: string, attemptKey: string): Promise<ExternalAttemptRow | null> {
  const [row] = await tx.select(EXTERNAL_ATTEMPT_COLUMNS).from(posPaymentAttempts).where(and(
    eq(posPaymentAttempts.tenantId, tenantId),
    eq(posPaymentAttempts.attemptKey, attemptKey),
  )).limit(1)
  return row ?? null
}

/** The attempt row of one tenant-scoped attempt id. */
async function readExternalAttemptById(tx: TenantDb, tenantId: string, attemptId: string): Promise<ExternalAttemptRow | null> {
  const [row] = await tx.select(EXTERNAL_ATTEMPT_COLUMNS).from(posPaymentAttempts).where(and(
    eq(posPaymentAttempts.tenantId, tenantId),
    eq(posPaymentAttempts.id, attemptId),
  )).limit(1)
  return row ?? null
}

/** True when an existing attempt row belongs to this operation, branch and initiating cashier. */
function attemptBelongsToOperation(
  attempt: ExternalAttemptRow,
  operation: MobileOperationRow,
  scope: MobileOperationScope,
): boolean {
  const terms = attempt.terms as { operation?: unknown; operationId?: unknown } | null
  return attempt.branchId === scope.branchId && attempt.actor === scope.userId &&
    terms?.operation === 'mobile_external' && terms?.operationId === operation.id
}

/** The mutable shape the shared terminal core reads and mutates, built from one attempt row. */
function mutableTerminalAttempt(attempt: ExternalAttemptRow, actor: string): TerminalAttempt {
  const terms = attempt.terms as { payments?: unknown; currency?: string } | null
  return {
    terms: {
      payments: (terms?.payments ?? []) as TerminalAttempt['terms']['payments'],
      currency: terms?.currency ?? attempt.currency,
    },
    actor,
    revision: attempt.version,
    results: ((attempt.results as AttemptResults).evidence ?? {}) as Record<number, Evidence>,
    state: attempt.state,
  }
}

/**
 * The disposition one attempt state imposes on the operation: an approved or
 * still-unreviewed collection keeps the block (`manual_review`), a proven
 * decline or an approved compensation seals the generation
 * (`closed_no_effect`), a pending attempt leaves the state unchanged, and
 * anything else keeps the conservative block. A terminal operation row is
 * never rewritten.
 */
function externalDisposition(attemptState: string): 'manual_review' | 'closed_no_effect' | null {
  if (attemptState === 'pending') return null
  if (attemptState === 'declined' || attemptState === 'compensated') return 'closed_no_effect'
  return 'manual_review'
}

/**
 * Applies one disposition to the pending operation row while the slot-0 lock
 * is held. Terminal rows and no-op states are left untouched, so the
 * registry guard trigger never sees an illegal transition.
 */
async function applyExternalDisposition(
  tx: TenantDb,
  scope: MobileOperationScope,
  operation: MobileOperationRow,
  desired: 'manual_review' | 'closed_no_effect' | null,
): Promise<string> {
  if (desired === null || operation.state === desired || isTerminal(operation.state)) return operation.state
  await tx.update(mobileOperations).set({ state: desired, updatedAt: new Date() }).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, operation.id),
  ))
  return desired
}

/**
 * Records the possibility of an external collection on one reserved
 * operation BEFORE the staff is instructed to collect (037-D T024, FR-010).
 * Exactly one open attempt may exist per operation: a repeat of the same
 * attempt key replays the current attempt and operation state (the lost
 * response answer), a different key while an attempt is open is refused, and
 * a fresh key is only accepted after a prior attempt reached a proven
 * terminal state (a known decline or an authorized compensation) while the
 * operation itself is still an unexposed pending generation — a generation
 * under manual review stays blocked until an authorized reviewer resolves
 * it. The linked attempt blocks no-effect closure through the close path,
 * and no sale, payment or kitchen effect is ever created here.
 */
export async function startMobileExternalCollection(
  tx: TenantDb,
  input: MobileExternalStartInput,
): Promise<MobileOperationResult<MobileExternalStartView>> {
  const scope: MobileOperationScope = {
    tenantId: input.binding.tenantId,
    branchId: input.binding.branchId,
    userId: input.actor.userId,
  }
  const row = await lockMobileOperation(tx, scope, input.operationId, 'sale')
  if (!row) return { kind: 'missing' }
  if (row.userId !== input.actor.userId) return { kind: 'missing' }
  const fresh = await reauthorizeMobileOperation(tx, input.session, input.actor, input.binding)
  if (fresh.kind !== 'ok') return fresh
  if (compareMoneyExact(input.amount, '0') <= 0) return { kind: 'invalid', code: 'INVALID_REQUEST' }
  const existing = await readExternalAttemptByKey(tx, scope.tenantId, input.attemptKey)
  if (existing && attemptBelongsToOperation(existing, row, scope)) {
    return { kind: 'ok', value: externalStartView(row, existing, false) }
  }
  if (isTerminal(row.state)) return { kind: 'invalid', code: 'OPERATION_STALE' }
  if (row.state === 'manual_review') return { kind: 'invalid', code: 'EXTERNAL_COLLECTION_BLOCKED' }
  if (row.paymentAttemptId) {
    const linked = await readExternalAttemptById(tx, scope.tenantId, row.paymentAttemptId)
    if (linked && openPaymentAttempt(linked.state)) {
      return { kind: 'invalid', code: 'EXTERNAL_COLLECTION_BLOCKED' }
    }
    // A terminal prior attempt keeps its marker; only an unexposed pending
    // generation may carry a fresh attempt with a distinct key.
  }
  const [shift] = await tx.select({ id: demoShifts.id }).from(demoShifts).where(and(
    eq(demoShifts.tenantId, scope.tenantId),
    eq(demoShifts.branchId, scope.branchId),
    eq(demoShifts.userId, scope.userId),
    eq(demoShifts.status, 'open'),
  )).limit(1)
  if (!shift) return { kind: 'invalid', code: 'SHIFT_NOT_OPEN' }
  const currency = await getTenantCurrency(tx, scope.tenantId)
  // The terms carry the mobile operation binding plus the same leg shape the
  // shared settlement verifier reads, so the eventual settlement of the
  // original operation (T025) can verify the sale against this attempt
  // without a second vocabulary.
  const terms = {
    operation: 'mobile_external',
    operationId: row.id,
    operationRevision: row.revision,
    operationGeneration: row.generation,
    termsFingerprint: row.termsFingerprint,
    currency,
    payments: [{
      method: input.method,
      amount: input.amount,
      terminalId: input.terminalId,
      businessDate: input.businessDate,
    }],
    depositApplied: '0',
    creditAmount: '0',
    loyaltyPointsRedeemed: 0,
  }
  const [inserted] = await tx.insert(posPaymentAttempts).values({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    actor: scope.userId,
    attemptKey: input.attemptKey,
    terms,
    amount: input.amount,
    currency,
    state: 'pending',
  }).onConflictDoNothing({
    target: [posPaymentAttempts.tenantId, posPaymentAttempts.attemptKey],
  }).returning(EXTERNAL_ATTEMPT_COLUMNS)
  if (inserted) {
    await linkExternalAttempt(tx, scope, row, inserted.id)
    return { kind: 'ok', value: externalStartView(row, inserted, true) }
  }
  const concurrent = await readExternalAttemptByKey(tx, scope.tenantId, input.attemptKey)
  if (!concurrent || !attemptBelongsToOperation(concurrent, row, scope)) {
    return { kind: 'invalid', code: 'OPERATION_CONFLICT' }
  }
  await linkExternalAttempt(tx, scope, row, concurrent.id)
  return { kind: 'ok', value: externalStartView(row, concurrent, false) }
}

/** Links one attempt id to the pending operation row; the guard trigger allows the workflow column. */
async function linkExternalAttempt(
  tx: TenantDb,
  scope: MobileOperationScope,
  operation: MobileOperationRow,
  attemptId: string,
): Promise<void> {
  await tx.update(mobileOperations).set({ paymentAttemptId: attemptId, updatedAt: new Date() }).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, operation.id),
  ))
  operation.paymentAttemptId = attemptId
}

function externalStartView(
  operation: MobileOperationRow,
  attempt: ExternalAttemptRow,
  created: boolean,
): MobileExternalStartView {
  return {
    operationId: operation.id,
    operationState: operation.state,
    generation: operation.generation,
    attempt: {
      attemptKey: attempt.attemptKey,
      state: attempt.state,
      attemptRevision: attempt.version,
      amount: attempt.amount,
      currency: attempt.currency,
      created,
    },
  }
}

/**
 * Records what the external terminal actually did on the linked attempt of
 * one operation, through the shared `record_terminal_evidence` command and
 * its revision and dedup discipline. Success with the approved reference is
 * accepted only once, and the moment the attempt reaches `approved` (or an
 * unresolved `review`) the operation is flagged `manual_review`: repeat
 * collection stays blocked across a crash after approval and before
 * settlement, and closure stays refused. A known decline is reported
 * without settling anything; the attempt keeps its terminal marker and the
 * operation stays pending. The initiating cashier of the operation records
 * the evidence; an authorized reviewer decides through the resolve path.
 */
export async function recordMobileExternalResult(
  tx: TenantDb,
  input: MobileExternalRecordInput,
): Promise<MobileOperationResult<MobileExternalRecordView>> {
  const scope: MobileOperationScope = {
    tenantId: input.binding.tenantId,
    branchId: input.binding.branchId,
    userId: input.actor.userId,
  }
  const row = await lockMobileOperation(tx, scope, input.operationId, 'sale')
  if (!row) return { kind: 'missing' }
  if (row.userId !== input.actor.userId) return { kind: 'missing' }
  const fresh = await reauthorizeMobileOperation(tx, input.session, input.actor, input.binding)
  if (fresh.kind !== 'ok') return fresh
  if (isTerminal(row.state)) return { kind: 'invalid', code: 'OPERATION_STALE' }
  if (!row.paymentAttemptId) return { kind: 'invalid', code: 'EXTERNAL_COLLECTION_BLOCKED' }
  const attempt = await readExternalAttemptById(tx, scope.tenantId, row.paymentAttemptId)
  if (!attempt || attempt.attemptKey !== input.command.attemptKey) {
    return { kind: 'invalid', code: 'OPERATION_CONFLICT' }
  }
  const manager = await holdsFreshManageSales(tx, input)
  const stored = attempt.results as AttemptResults
  const hash = hashRequest('pos_sale.record_terminal_evidence', { actor: input.actor.userId }, input.command)
  const replayEvidence = stored.evidence?.[input.command.legIndex]
  if (stored.commands?.[input.command.expectedAttemptRevision] === hash && replayEvidence) {
    return { kind: 'ok', value: externalRecordView(row, attempt, input.command.legIndex) }
  }
  if (!openPaymentAttempt(attempt.state)) return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
  if (attempt.version !== input.command.expectedAttemptRevision) {
    return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
  }
  const next = mutableTerminalAttempt(attempt, input.actor.userId)
  try {
    applyTerminalCommand(next, input.command, input.actor.userId, manager, refuseMobileCommand)
  } catch (error) {
    if (error instanceof MobileCommandRefused) return error.result
    throw error
  }
  await tx.update(posPaymentAttempts).set({
    state: next.state,
    version: next.revision,
    updatedAt: new Date(),
    results: { evidence: next.results, commands: { ...stored.commands, [attempt.version]: hash } },
  }).where(and(
    eq(posPaymentAttempts.tenantId, scope.tenantId),
    eq(posPaymentAttempts.attemptKey, attempt.attemptKey),
  ))
  const operationState = await applyExternalDisposition(tx, scope, row, externalDisposition(next.state))
  return {
    kind: 'ok',
    value: {
      operationId: row.id,
      operationState,
      generation: row.generation,
      attempt: { attemptKey: attempt.attemptKey, state: next.state, attemptRevision: next.revision },
      evidence: evidenceView(input.command.legIndex, next.results[input.command.legIndex]),
    },
  }
}

/** The fresh manageSales read for a record decision; a plain cashier records evidence too. */
async function holdsFreshManageSales(tx: TenantDb, input: MobileExternalLifecycleInput): Promise<boolean> {
  const member = await readLinkedMobileMember(tx, input.binding.tenantId, input.session.accountId)
  if (!member || member.user.id !== input.actor.userId) return false
  return holdsMobilePermission(tx, member, 'manageSales')
}

function evidenceView(legIndex: number, evidence: Evidence | undefined): MobileExternalRecordView['evidence'] {
  if (!evidence) throw new Error('MOBILE_EXTERNAL_EVIDENCE_MISSING')
  const approvalCode = (evidence as Evidence & { approvalCode?: string }).approvalCode
  return {
    legIndex,
    outcome: evidence.outcome,
    reference: evidence.reference,
    actualAmount: evidence.actualAmount,
    currency: evidence.currency,
    ...(approvalCode ? { approvalCode } : {}),
  }
}

function externalRecordView(
  operation: MobileOperationRow,
  attempt: ExternalAttemptRow,
  legIndex: number,
): MobileExternalRecordView {
  const evidence = (attempt.results as AttemptResults).evidence?.[legIndex]
  return {
    operationId: operation.id,
    operationState: operation.state,
    generation: operation.generation,
    attempt: { attemptKey: attempt.attemptKey, state: attempt.state, attemptRevision: attempt.version },
    evidence: evidenceView(legIndex, evidence),
  }
}

/**
 * The authorized same-branch manual review of one blocked operation: a
 * current manager (fresh `manageSales`, re-read after the slot-0 wait)
 * records the permitted, auditable disposition through the shared
 * `resolve_terminal_payment` command. The disposition settles at most once
 * and is audited on the attempt (`resolvedBy`/`resolvedAt`, the command
 * itself and its hash). A verified approval keeps the operation blocked in
 * `manual_review` — the confirmed external payment is settled only by the
 * scoped settlement of the original operation (T025), never here — while a
 * definitive verified decline or an approved compensation seals the
 * generation `closed_no_effect` and releases the block. A terminal
 * disposition or a terminal operation row is never rewritten, and a
 * different-branch reviewer answers the same 404 as an unknown operation.
 */
export async function resolveMobileOperationReview(
  tx: TenantDb,
  input: MobileExternalResolveInput,
): Promise<MobileOperationResult<MobileExternalResolveView>> {
  const scope: MobileOperationScope = {
    tenantId: input.binding.tenantId,
    branchId: input.binding.branchId,
    userId: input.actor.userId,
  }
  const row = await lockMobileOperation(tx, scope, input.operationId, 'sale')
  if (!row) return { kind: 'missing' }
  const fresh = await reauthorizeMobileOperation(tx, input.session, input.actor, input.binding, 'manageSales')
  if (fresh.kind !== 'ok') return fresh
  if (!row.paymentAttemptId) return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
  const attempt = await readExternalAttemptById(tx, scope.tenantId, row.paymentAttemptId)
  if (!attempt || attempt.attemptKey !== input.command.attemptKey) {
    return { kind: 'invalid', code: 'OPERATION_CONFLICT' }
  }
  const stored = attempt.results as AttemptResults
  const hash = hashRequest('pos_sale.resolve_terminal_payment', { actor: input.actor.userId }, input.command)
  const storedResolution = stored.resolution ?? null
  // Only an identical, authorized replay can acknowledge a recorded disposition.
  if (storedResolution && stored.commands?.[input.command.expectedAttemptRevision] === hash) {
    return { kind: 'ok', value: externalResolveView(row, attempt, storedResolution.decision) }
  }
  if (isTerminal(row.state) || (storedResolution && FINAL_EXTERNAL_DECISIONS.has(storedResolution.decision))) {
    return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
  }
  if (!openPaymentAttempt(attempt.state)) return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
  if (attempt.version !== input.command.expectedAttemptRevision) {
    return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
  }
  const next = mutableTerminalAttempt(attempt, attempt.actor)
  try {
    // The reviewer is authorized above with a fresh manageSales read; the
    // shared core sees an authorized manager for the resolution decision.
    applyTerminalCommand(next, input.command, attempt.actor, true, refuseMobileCommand)
  } catch (error) {
    if (error instanceof MobileCommandRefused) return error.result
    throw error
  }
  await tx.update(posPaymentAttempts).set({
    state: next.state,
    version: next.revision,
    updatedAt: new Date(),
    results: {
      evidence: next.results,
      commands: { ...stored.commands, [attempt.version]: hash },
      resolution: input.command,
    },
    resolvedBy: input.actor.userId,
    resolvedAt: new Date(),
  }).where(and(
    eq(posPaymentAttempts.tenantId, scope.tenantId),
    eq(posPaymentAttempts.attemptKey, attempt.attemptKey),
  ))
  const operationState = await applyExternalDisposition(tx, scope, row, externalDisposition(next.state))
  return {
    kind: 'ok',
    value: {
      operationId: row.id,
      operationState,
      generation: row.generation,
      decision: input.command.decision,
      attempt: { attemptKey: attempt.attemptKey, state: next.state, attemptRevision: next.revision },
    },
  }
}

function externalResolveView(
  operation: MobileOperationRow,
  attempt: ExternalAttemptRow | null,
  decision: string | null,
): MobileExternalResolveView {
  return {
    operationId: operation.id,
    operationState: operation.state,
    generation: operation.generation,
    decision,
    attempt: attempt
      ? { attemptKey: attempt.attemptKey, state: attempt.state, attemptRevision: attempt.version }
      : null,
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
