import crypto from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { mobileManagementResults, mobileOperations } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { MobileManagementContext } from './management-team'

// 037-F T038–T040: the review/confirm engine of the daily management bridge
// (the stockCount, stockAdjust, stockTransfer and collect actions). The
// registry is the mobile_operations coordination table: one row binds the
// initiating membership, the branch, the client operation identity, the
// accepted revision and the fingerprint of the reviewed terms and snapshot,
// and — only at commit — the result reference. The registry row never
// carries a commercial payload; the frozen reviewed terms and snapshot and
// the canonical committed answer live in the mobile_management_results
// evidence row, written at the reservation and sealed again at the commit
// inside the same transaction.
//
// The rules the T037 races enforce, in the order this engine runs them: the
// registry row is locked FOR UPDATE BEFORE the writer's business locks and
// before the confirmation re-derives anything; a distinct operationId of
// another member may hold its own reservation on the same balance or invoice
// at the same time (the work reference is the operation identity itself, so
// two reservations never collide); the confirmation re-presents the same
// body (REVIEW_STALE otherwise), re-derives the terms and snapshot under the
// writer's locks and compares them against the sealed reservation
// (STOCK_CHANGED for the stock kinds and COLLECTION_CHANGED for a collect —
// INSUFFICIENT_STOCK the writer refuses itself), so a drifted state refuses
// and seals the dead reservation closed_no_effect, while exactly one
// business effect lands on a match; the fresh authorization is revalidated
// inside the transaction after the lock wait; and a committed confirmation
// replays its evidence identically without touching the business rows
// again. The read-only outcome answers the same evidence after a fresh
// authorization and discloses nothing for a foreign kind or a refused
// reader.

export type ManagementReviewAction = 'stockCount' | 'stockAdjust' | 'stockTransfer' | 'collect'

/** The refusal codes the management actions answer with (037-F T036/T037). */
export type ManagementActionCode =
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'STAFF_CHANGED'
  | 'ITEM_CHANGED'
  | 'CUSTOMER_CHANGED'
  | 'STOCK_CHANGED'
  | 'INSUFFICIENT_STOCK'
  | 'REVIEW_STALE'
  | 'COLLECTION_CHANGED'
  | 'SHIFT_NOT_OPEN'

/** One checked step of a management action: a value or the contract refusal. */
export type ManagementActionStep<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409; code: ManagementActionCode; closedNoEffect?: true }

/** The outcome of one writer commit: the committed answer or its refusal. */
export type ManagementCommitOutcome =
  | { ok: true; resultRef: string; result: Record<string, unknown> }
  | { ok: false; status: 400 | 403 | 404 | 409; code: string }

/** The prepared step a stock or customer writer answers for a review action. */
export interface ManagementPreparedOperation {
  ok: true
  terms: Record<string, unknown>
  snapshot: Record<string, unknown>
  commit: () => Promise<unknown>
}

/** What a writer answers when the confirmation re-derives its step. */
export type ManagementPrepareOutcome =
  | ManagementPreparedOperation
  | { ok: false; status: 400 | 403 | 404 | 409; code: string }

/** The fresh revalidation of one confirm or outcome read, run inside the lock. */
export type ManagementRevalidation =
  | { ok: true }
  | { ok: false; status: 400 | 403 | 404 | 409; code: string }

export type ManagementRevalidate = (
  kind: ManagementReviewAction,
  terms: Record<string, unknown>,
) => Promise<ManagementRevalidation>

interface ManagementOperationRow {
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
  createdAt: Date
  updatedAt: Date
}

interface ManagementEvidenceRow {
  id: string
  inputFingerprint: string
  terms: Record<string, unknown>
  snapshot: Record<string, unknown>
  recordRef: string | null
  result: Record<string, unknown> | null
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
  createdAt: mobileOperations.createdAt,
  updatedAt: mobileOperations.updatedAt,
}

const EVIDENCE_COLUMNS = {
  id: mobileManagementResults.id,
  inputFingerprint: mobileManagementResults.inputFingerprint,
  terms: mobileManagementResults.terms,
  snapshot: mobileManagementResults.snapshot,
  recordRef: mobileManagementResults.recordRef,
  result: mobileManagementResults.result,
}

// The kinds the registry serves for the management bridge. The sale and
// return kinds of the existing operation flows stay outside this engine: an
// outcome read of a sale or return operation id answers NOT_FOUND here, the
// same way a management id answers nothing through the sale flow.
export const MANAGEMENT_REVIEW_KINDS: readonly ManagementReviewAction[] =
  ['stockCount', 'stockAdjust', 'stockTransfer', 'collect']

const MANAGEMENT_REVIEW_KIND_SET = new Set<string>(MANAGEMENT_REVIEW_KINDS)

// The fence codes a writer itself refuses with: a refusal with one of them
// means the reviewed terms died against the live record, so the reservation
// is dead too and seals itself closed_no_effect. Every other refusal (a
// revoked permission, a bad body) is judged on its own and leaves the
// reservation standing.
const FENCE_CODES = new Set<string>(['STOCK_CHANGED', 'COLLECTION_CHANGED', 'INSUFFICIENT_STOCK'])

function refuse(status: 400 | 403 | 404 | 409, code: string): ManagementActionStep<never> {
  return { ok: false, status, code: code as ManagementActionCode }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A thrown or resolved writer refusal: the status and code of the contract. */
function isRefusalShape(value: unknown): value is { status: 400 | 403 | 404 | 409; code: string } {
  if (!isRecord(value)) return false
  return (value.status === 400 || value.status === 403 || value.status === 404 || value.status === 409) &&
    typeof value.code === 'string'
}

// ---------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------

/**
 * The canonical text of one reviewed object: keys sorted, no undefined,
 * arrays and scalars in JSON form. The same object always folds to the same
 * text, whatever key order the writer built it with.
 */
function canonicalText(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null'
  if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(',')}]`
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalText(item)}`).join(',')}}`
  }
  return 'null'
}

/**
 * The SHA-256 fingerprint of one reviewed object — the stamp the registry
 * seals at the reservation and the confirmation must match exactly, so a
 * confirmation can only run for exactly the terms and snapshot the reserve
 * froze.
 */
export function fingerprintManagementObject(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalText(value), 'utf8').digest('hex')
}

// ---------------------------------------------------------------------------
// Registry and evidence reads
// ---------------------------------------------------------------------------

async function readOperation(
  tx: TenantDb,
  ctx: MobileManagementContext,
  operationId: string,
  lock: boolean,
): Promise<ManagementOperationRow | null> {
  const where = and(
    eq(mobileOperations.tenantId, ctx.tenantId),
    eq(mobileOperations.id, operationId),
  )
  const query = tx.select(OPERATION_COLUMNS).from(mobileOperations).where(where).limit(1)
  const [row] = lock ? await query.for('update') : await query
  return (row as ManagementOperationRow | undefined) ?? null
}

async function readEvidence(
  tx: TenantDb,
  ctx: MobileManagementContext,
  operationId: string,
): Promise<ManagementEvidenceRow | null> {
  const [row] = await tx.select(EVIDENCE_COLUMNS).from(mobileManagementResults).where(and(
    eq(mobileManagementResults.tenantId, ctx.tenantId),
    eq(mobileManagementResults.operationId, operationId),
  )).limit(1)
  return (row as ManagementEvidenceRow | undefined) ?? null
}

/**
 * The evidence row of a committed operation belongs to the commit that wrote
 * it in the same transaction: a committed operation without its evidence is
 * corruption the engine refuses to answer.
 */
function committedEvidence(
  row: ManagementOperationRow,
  evidence: ManagementEvidenceRow,
): ManagementEvidenceRow & { recordRef: string; result: Record<string, unknown> } {
  if (!row.resultRef || evidence.recordRef === null || evidence.result === null) {
    throw new Error('MANAGEMENT_OPERATION_EVIDENCE_MISSING')
  }
  return evidence as ManagementEvidenceRow & { recordRef: string; result: Record<string, unknown> }
}

async function sealOperationClosed(
  tx: TenantDb, ctx: MobileManagementContext, row: ManagementOperationRow, code: string,
): Promise<ManagementActionStep<never>> {
  await tx.update(mobileOperations).set({
    state: 'closed_no_effect', updatedAt: new Date(),
  }).where(and(
    eq(mobileOperations.tenantId, ctx.tenantId), eq(mobileOperations.id, row.id),
  ))
  return { ok: false, status: 409, code: code as ManagementActionCode, closedNoEffect: true }
}

/** The committed answer of one operation, exactly as the commit answered it. */
function committedEnvelope(row: ManagementOperationRow, evidence: ManagementEvidenceRow): Record<string, unknown> {
  return { operationId: row.id, state: 'committed', revision: row.revision, result: evidence.result }
}

// ---------------------------------------------------------------------------
// Reserve
// ---------------------------------------------------------------------------

/**
 * Reserves one reviewed operation without any business write: the writer has
 * already judged the action and handed over the frozen terms and the live
 * snapshot; the engine seals them under the operation identity the client
 * carried. A repeat of the same reservation answers the same frozen terms; a
 * committed identity replays its committed answer; a foreign, closed or
 * drifted identity is REVIEW_STALE.
 */
export async function reserveManagementOperation(
  tx: TenantDb,
  ctx: MobileManagementContext,
  params: {
    action: ManagementReviewAction
    operationId: string
    terms: Record<string, unknown>
    snapshot: Record<string, unknown>
    inputFingerprint: string
  },
): Promise<ManagementActionStep<unknown>> {
  const fingerprint = fingerprintManagementObject({ terms: params.terms, snapshot: params.snapshot })
  // The operation identity is the primary key: an existing row of the same
  // identity is a repeat of the same reservation, never a second one. The
  // conflict is decided inside the insert itself, so the failed statement can
  // never abort the transaction, and the evidence row is written only for a
  // row this call actually inserted.
  const [inserted] = await tx.insert(mobileOperations).values({
    tenantId: ctx.tenantId,
    id: params.operationId,
    branchId: ctx.branchId,
    userId: ctx.userId,
    kind: params.action,
    workRef: params.operationId,
    revision: 1,
    termsFingerprint: fingerprint,
    state: 'reserved',
  }).onConflictDoNothing().returning({ id: mobileOperations.id })
  if (inserted) {
    await tx.insert(mobileManagementResults).values({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      operationId: params.operationId,
      kind: params.action,
      inputFingerprint: params.inputFingerprint,
      terms: params.terms,
      snapshot: params.snapshot,
    })
  }
  // The winner is read back under a lock and matched on the actor, the
  // action, the branch and the re-presented body before anything replays.
  const row = await readOperation(tx, ctx, params.operationId, true)
  if (!row || row.kind !== params.action || row.branchId !== ctx.branchId || row.userId !== ctx.userId) {
    return refuse(409, 'REVIEW_STALE')
  }
  if (row.state === 'committed') {
    const evidence = await readEvidence(tx, ctx, row.id)
    if (!evidence) throw new Error('MANAGEMENT_OPERATION_EVIDENCE_MISSING')
    if (evidence.inputFingerprint !== params.inputFingerprint) return refuse(409, 'REVIEW_STALE')
    return { ok: true, value: committedEnvelope(row, committedEvidence(row, evidence)) }
  }
  if (row.state !== 'reserved' && row.state !== 'in_progress') return refuse(409, 'REVIEW_STALE')
  const sealed = await readEvidence(tx, ctx, row.id)
  if (!sealed) throw new Error('MANAGEMENT_OPERATION_EVIDENCE_MISSING')
  if (row.termsFingerprint !== fingerprint || sealed.inputFingerprint !== params.inputFingerprint) {
    return refuse(409, 'REVIEW_STALE')
  }
  return {
    ok: true,
    value: { operationId: row.id, state: 'reserved', revision: row.revision, terms: sealed.terms },
  }
}

// ---------------------------------------------------------------------------
// Confirm
// ---------------------------------------------------------------------------

/**
 * Confirms one reserved operation once. The registry row is locked first —
 * before the writer re-derives anything under its business locks — then the
 * re-presented body, the fresh authorization and the live fence are judged,
 * and only then does the writer commit, inside a savepoint: a refused fence
 * leaves no business write behind while the reservation still seals itself
 * closed_no_effect. A committed confirmation replays its evidence without
 * touching the business rows again.
 */
export async function confirmManagementOperation(
  tx: TenantDb,
  ctx: MobileManagementContext,
  params: {
    action: ManagementReviewAction
    operationId: string
    reviewedRevision: number
    inputFingerprint: string
    prepare: () => Promise<ManagementPrepareOutcome>
    revalidate: ManagementRevalidate
  },
): Promise<ManagementActionStep<unknown>> {
  // The registry row is the first lock of the confirmation: a second
  // confirmation of the same operation waits here and replays the committed
  // answer, whatever the business rows say by then.
  const row = await readOperation(tx, ctx, params.operationId, true)
  if (!row || row.kind !== params.action || row.branchId !== ctx.branchId || row.userId !== ctx.userId) {
    return refuse(409, 'REVIEW_STALE')
  }
  if (row.revision !== params.reviewedRevision) return refuse(409, 'REVIEW_STALE')
  if (row.state === 'committed') {
    const evidence = await readEvidence(tx, ctx, row.id)
    if (!evidence) throw new Error('MANAGEMENT_OPERATION_EVIDENCE_MISSING')
    if (evidence.inputFingerprint !== params.inputFingerprint) return refuse(409, 'REVIEW_STALE')
    const auth = await params.revalidate(params.action, evidence.terms)
    if (!auth.ok) return refuse(auth.status, auth.code)
    return { ok: true, value: committedEnvelope(row, committedEvidence(row, evidence)) }
  }
  if (row.state !== 'reserved' && row.state !== 'in_progress') return refuse(409, 'REVIEW_STALE')
  const sealed = await readEvidence(tx, ctx, row.id)
  if (!sealed) throw new Error('MANAGEMENT_OPERATION_EVIDENCE_MISSING')
  if (sealed.inputFingerprint !== params.inputFingerprint) return refuse(409, 'REVIEW_STALE')

  // The writer re-derives the step under its own business locks: a refusal of
  // the live fence seals the dead reservation, every other refusal leaves it
  // standing for the confirmation that can still pass.
  const prepared = await params.prepare()
  if (!prepared.ok) {
    if (FENCE_CODES.has(prepared.code)) return sealOperationClosed(tx, ctx, row, prepared.code)
    return refuse(prepared.status, prepared.code)
  }

  // The fence: the reviewed terms and snapshot must re-derive identically. A
  // drifted snapshot is the live drift the contract refuses per kind.
  if (fingerprintManagementObject({ terms: prepared.terms, snapshot: prepared.snapshot }) !== row.termsFingerprint) {
    if (canonicalText(prepared.snapshot) !== canonicalText(sealed.snapshot)) {
      return sealOperationClosed(tx, ctx, row, params.action === 'collect' ? 'COLLECTION_CHANGED' : 'STOCK_CHANGED')
    }
    return sealOperationClosed(tx, ctx, row, 'REVIEW_STALE')
  }

  // The fresh authorization after the lock wait: a member or permission
  // revoked while this confirmation waited cannot act.
  const auth = await params.revalidate(params.action, sealed.terms)
  if (!auth.ok) return refuse(auth.status, auth.code)

  // The writer commits inside a savepoint: a refusal of the commit rolls the
  // business writes back and still seals the dead reservation, so the
  // registry never keeps a reservation whose terms cannot land.
  await tx.execute(sql`savepoint management_operation_commit`)
  let outcome: unknown
  try {
    outcome = await prepared.commit()
  } catch (error) {
    await tx.execute(sql`rollback to savepoint management_operation_commit`)
    if (isRefusalShape(error)) {
      if (FENCE_CODES.has(error.code)) return sealOperationClosed(tx, ctx, row, error.code)
      return refuse(error.status, error.code)
    }
    throw error
  }
  if (isRecord(outcome) && outcome.ok === false) {
    await tx.execute(sql`rollback to savepoint management_operation_commit`)
    if (FENCE_CODES.has(String(outcome.code))) return sealOperationClosed(tx, ctx, row, String(outcome.code))
    return refuse(outcome.status as 400 | 403 | 404 | 409, String(outcome.code))
  }
  const success = outcome as { resultRef?: unknown; result?: unknown }
  if (!isRecord(success) || typeof success.resultRef !== 'string' || success.resultRef.length === 0 ||
    success.resultRef.length > 255 || !isRecord(success.result)) {
    await tx.execute(sql`rollback to savepoint management_operation_commit`)
    throw new Error('MANAGEMENT_OPERATION_COMMIT_MALFORMED')
  }
  await tx.execute(sql`release savepoint management_operation_commit`)

  await tx.update(mobileManagementResults).set({
    recordRef: success.resultRef, result: success.result,
  }).where(and(
    eq(mobileManagementResults.tenantId, ctx.tenantId),
    eq(mobileManagementResults.operationId, row.id),
  ))
  await tx.update(mobileOperations).set({
    state: 'committed', resultRef: sealed.id, updatedAt: new Date(),
  }).where(and(
    eq(mobileOperations.tenantId, ctx.tenantId), eq(mobileOperations.id, row.id),
  ))

  return {
    ok: true,
    value: { operationId: row.id, state: 'committed', revision: row.revision, result: success.result },
  }
}

// ---------------------------------------------------------------------------
// Outcome
// ---------------------------------------------------------------------------

/**
 * The read-only authoritative outcome of one management operation after a
 * reconnect, a restart or an interrupted response. The live session,
 * membership and scope are revalidated through the writer's reader; a
 * refused reader is answered like an unknown id and discloses nothing. Only
 * an operation of one of the four management kinds is answered: a sale or
 * return operation id answers the same NOT_FOUND. A committed operation
 * replays its evidence verbatim; a reserved one carries its frozen terms; a
 * closed or manual-review one answers its state alone.
 */
export async function readManagementOperationOutcome(
  tx: TenantDb,
  ctx: MobileManagementContext,
  params: { operationId: string; revalidate: ManagementRevalidate },
): Promise<ManagementActionStep<unknown>> {
  const row = await readOperation(tx, ctx, params.operationId, false)
  if (!row || !MANAGEMENT_REVIEW_KIND_SET.has(row.kind)) return refuse(404, 'NOT_FOUND')
  const sealed = await readEvidence(tx, ctx, row.id)
  if (!sealed) throw new Error('MANAGEMENT_OPERATION_EVIDENCE_MISSING')
  const auth = await params.revalidate(row.kind as ManagementReviewAction, sealed.terms)
  if (!auth.ok) return refuse(404, 'NOT_FOUND')
  if (row.state === 'committed') {
    const evidence = committedEvidence(row, sealed)
    return {
      ok: true,
      value: {
        operationId: row.id, kind: row.kind, state: 'committed', revision: row.revision,
        result: evidence.result, resultRef: evidence.recordRef,
      },
    }
  }
  return {
    ok: true,
    value: {
      operationId: row.id, kind: row.kind, state: row.state, revision: row.revision,
      ...(row.state === 'reserved' || row.state === 'in_progress' ? { terms: sealed.terms } : {}),
    },
  }
}
