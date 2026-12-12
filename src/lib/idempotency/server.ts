import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { accountTenants, idempotencyKeys } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'

/**
 * The idempotency helper of station 1.10.
 *
 * A write that carries an `Idempotency-Key` reserves a row in `idempotency_keys` inside the
 * transaction of the write itself. The row and the write share that transaction: a request that
 * fails rolls both back, so the same key can be retried. A request that succeeds stores its
 * response in the row, so a retry with the same key replays it instead of writing again.
 */

/** A strict UUID: any version, hyphenated, lower or upper case. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The tenant-scoped handle (or a transaction handle) the helper writes through. */
export type IdempotencyDb = Pick<TenantDb, 'insert' | 'select' | 'update'>

export interface IdempotencyReservation {
  tenantId: string
  scope: string
  key: string
  userId: string
  /** The account membership of the actor, or null for a legacy local user. */
  membershipId: string | null
  /** False when the membership was revoked: a replay of that key is refused. */
  membershipActive: boolean
  routeResources: Record<string, unknown>
  requestHash: string
}

export type ReservationOutcome =
  | { kind: 'reserved' }
  | { kind: 'replay'; response: NextResponse }
  | { kind: 'reject'; response: NextResponse }

/**
 * Read the `Idempotency-Key` header of a request.
 *
 * The header is optional (owner decision C4): a request without one is accepted and logged by the
 * caller. A header that is there but unusable is refused before any write.
 */
export function parseIdempotencyKey(
  request: Request
): { key: string | null } | { error: NextResponse } {
  const header = request.headers.get('Idempotency-Key')

  if (header === null) return { key: null }

  const raw = header.trim()

  // A repeated header arrives comma-separated: it is not one key but several.
  if (raw === '' || raw.includes(',') || !UUID_PATTERN.test(raw)) {
    return {
      error: NextResponse.json({ error: 'Invalid Idempotency-Key header' }, { status: 400 }),
    }
  }

  return { key: raw.toLowerCase() }
}

/**
 * The canonical form of a value: object keys sorted recursively, arrays in order,
 * `undefined` dropped from objects and kept as null inside arrays, `null` kept.
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(entry => (entry === undefined ? null : canonicalize(entry)))
  }

  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}

    for (const key of Object.keys(source).sort()) {
      if (source[key] === undefined) continue
      sorted[key] = canonicalize(source[key])
    }

    return sorted
  }

  return value
}

/** The canonical JSON of a value: two equal values always give the same text. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? 'null'
}

/**
 * The fingerprint of a request: SHA-256 over the canonical JSON of
 * `{ operation, params, body }`. Two requests with the same fingerprint ask for the same write.
 */
export function hashRequest(
  operation: string,
  params: Record<string, unknown>,
  body: unknown
): string {
  const canonical = canonicalJson({ operation, params, body })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

/**
 * The account membership of the actor, read through the tenant handle.
 *
 * `account_tenants` carries no RLS, so the tenant handle can read it; the filter on the tenant
 * is explicit (WSR-012). A legacy local user has no membership: the result is null.
 */
export async function resolveMembership(
  db: Pick<TenantDb, 'select'>,
  accountId: string | null | undefined,
  tenantId: string
): Promise<{ id: string; isActive: boolean } | null> {
  if (!accountId) return null

  const [membership] = await db
    .select({ id: accountTenants.id, isActive: accountTenants.isActive })
    .from(accountTenants)
    .where(and(
      eq(accountTenants.accountId, accountId),
      eq(accountTenants.tenantId, tenantId),
    ))
    .limit(1)

  return membership ?? null
}

/**
 * Reserve the key for this write, or answer with the response of the request that owns it.
 *
 * The insert and the write share one transaction, so a failed write leaves no key row and the
 * same key can be retried. On a conflict the row is read back: a finished row of the same actor
 * with the same request replays its response, a row of another actor is refused without leaking
 * anything, and a row that is still running means the first attempt is not finished yet.
 */
export async function reserveOrReplay(
  tx: IdempotencyDb,
  input: IdempotencyReservation,
  scope: BranchScope,
  authorizeReplay?: AuthorizeReplay
): Promise<ReservationOutcome> {
  // The key is read before anything is written: a replay of a finished key must
  // not attempt an insert at all, so it can never take the key of the request
  // that owns it.
  const [found] = await readKeyRow(tx, input)
  let existing = found

  if (!existing) {
    const inserted = await tx
      .insert(idempotencyKeys)
      .values({
        tenantId: input.tenantId,
        scope: input.scope,
        key: input.key,
        membershipId: input.membershipId,
        userId: input.userId,
        routeResources: input.routeResources,
        requestHash: input.requestHash,
        status: 'in_progress',
      })
      .onConflictDoNothing({
        target: [idempotencyKeys.tenantId, idempotencyKeys.scope, idempotencyKeys.key],
      })
      .returning({ key: idempotencyKeys.key })

    if (inserted.length > 0) return { kind: 'reserved' }

    // Another attempt took the key between the read and the insert: it is read
    // again, and it is answered as the row it is now.
    const [reread] = await readKeyRow(tx, input)
    existing = reread
  }

  if (!existing) {
    console.error('[idempotency] key row vanished after the conflict', {
      scope: input.scope,
      key: input.key,
    })
    return { kind: 'reject', response: inProgressResponse() }
  }

  // The owner of the key: the same user, from the same membership, still active.
  const sameMembership = (existing.membershipId ?? null) === (input.membershipId ?? null)
  if (existing.userId !== input.userId || !sameMembership) {
    return {
      kind: 'reject',
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    }
  }

  if (existing.membershipId !== null && !input.membershipActive) {
    return {
      kind: 'reject',
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    }
  }

  // The same key with another body is a different request: it must not replay.
  if (
    existing.requestHash !== input.requestHash ||
    canonicalJson(existing.routeResources ?? {}) !== canonicalJson(input.routeResources ?? {})
  ) {
    return {
      kind: 'reject',
      response: NextResponse.json(
        { error: 'Idempotency-Key reused with a different request' },
        { status: 422 },
      ),
    }
  }

  if (existing.status === 'done') {
    // Station 1.9, K8: a replay replays a write of a branch, so the branch of
    // the stored key has to be inside the scope of the person. A key that was
    // stored without a branch cannot be replayed by a scoped person at all:
    // the answer is a conflict, never a silent replay of a branch that is not
    // theirs.
    //
    // The check runs on the replay itself, so it never turns a retryable
    // answer (a request that is still running) into a permanent conflict.
    if (!authorizeReplay && scope.mode !== 'company') {
      if (!existing.branchId) {
        return {
          kind: 'reject',
          response: NextResponse.json(
            {
              error: 'This idempotency key carries no branch, so it cannot be replayed by a scoped user.',
              reason: 'IDEMPOTENCY_SCOPE_UNKNOWN',
            },
            { status: 409 },
          ),
        }
      }
      requireBranchAccess(scope, existing.branchId)
    }

    // Station 4.5, finding 6: the stored answer is released only after the write
    // it repeats was authorized again for the person who asks for it now. A
    // refusal answers without a single byte of the cached body.
    if (authorizeReplay) {
      const refusal = await authorizeReplay({
        resourceId: existing.resourceId ?? null,
        routeResources: (existing.routeResources ?? null) as Record<string, unknown> | null,
        branchId: existing.branchId ?? null,
      })
      if (refusal) return { kind: 'reject', response: refusal }
    }

    return {
      kind: 'replay',
      response: NextResponse.json(existing.responseBody ?? {}, {
        status: existing.responseStatus ?? 200,
        headers: { 'Idempotent-Replay': 'true' },
      }),
    }
  }

  console.warn('[idempotency] key still in progress', {
    scope: input.scope,
    key: input.key,
  })
  return { kind: 'reject', response: inProgressResponse() }
}

/** What the stored key row carries about the write a replay would repeat. */
export interface ReplayKeyEvidence {
  /** The id of the resource the key wrote, when one was stored. */
  resourceId: string | null
  /** The resources the request was bound to when the key was reserved. */
  routeResources: Record<string, unknown> | null
  /** The branch of the operation, when one was stored. */
  branchId: string | null
}

/**
 * Re-authorizes a replay of a finished key.
 *
 * A response refuses the replay; null releases the stored answer.
 */
export type AuthorizeReplay = (key: ReplayKeyEvidence) => Promise<NextResponse | null>

/** The row of a key, read through the tenant handle. */
async function readKeyRow(
  tx: IdempotencyDb,
  input: IdempotencyReservation
): Promise<Array<typeof idempotencyKeys.$inferSelect>> {
  return tx
    .select()
    .from(idempotencyKeys)
    .where(and(
      eq(idempotencyKeys.tenantId, input.tenantId),
      eq(idempotencyKeys.scope, input.scope),
      eq(idempotencyKeys.key, input.key),
    ))
    .limit(1)
}

/** The answer for a request whose key is owned by a request that is still running. */
function inProgressResponse(): NextResponse {
  return NextResponse.json({ error: 'Request in progress, retry' }, { status: 503 })
}

/**
 * Store the response of a successful write on its key row.
 *
 * Only a row that is still `in_progress` can be completed, and exactly one row must change:
 * a row that is gone means another attempt took the key over.
 */
export async function finishIdempotency(
  tx: IdempotencyDb,
  key: { tenantId: string; scope: string; key: string },
  result: { status: number; body: unknown; resourceId?: string | null; branchId?: string | null }
): Promise<void> {
  const updated = await tx
    .update(idempotencyKeys)
    .set({
      status: 'done',
      responseStatus: result.status,
      responseBody: (result.body ?? {}) as Record<string, unknown>,
      resourceId: result.resourceId ?? null,
      // The branch of the operation is stored with the key (station 1.8, K6):
      // a replay of the key belongs to the same branch as the write it replays.
      branchId: result.branchId ?? null,
    })
    .where(and(
      eq(idempotencyKeys.tenantId, key.tenantId),
      eq(idempotencyKeys.scope, key.scope),
      eq(idempotencyKeys.key, key.key),
      eq(idempotencyKeys.status, 'in_progress'),
    ))
    .returning({ key: idempotencyKeys.key })

  if (updated.length !== 1) {
    throw new Error(
      `Idempotency key ${key.key} could not be completed (${updated.length} rows updated)`,
    )
  }
}

/**
 * Thrown when the write must not happen at all.
 *
 * The route catches it outside the transaction and answers with the response it carries, so the
 * transaction rolls back: no partial write and no key row survive an error.
 */
export class AbortWrite extends Error {
  constructor(public response: NextResponse) {
    super(`Write aborted with status ${response.status}`)
    this.name = 'AbortWrite'
  }
}

/** The id of the written resource, when the response body carries one. */
function resourceIdOf(body: unknown): string | null {
  if (body === null || typeof body !== 'object') return null

  const id = (body as Record<string, unknown>).id
  return typeof id === 'string' && UUID_PATTERN.test(id) ? id : null
}

/** The JSON body of a response, or null when it has none. */
async function jsonBodyOf(response: NextResponse): Promise<unknown> {
  try {
    return await response.clone().json()
  } catch {
    return null
  }
}

export interface IdempotentWriteOptions {
  /**
   * The branch scope of the person (station 1.9, K8).
   *
   * The scope decides whether a stored key may be replayed: a key of a branch
   * outside the scope is refused, a key without a branch is not replayed at all
   * for a scoped person.
   */
  scope: BranchScope
  /**
   * The id of the written resource, when the response body does not carry it at the
   * top level: the payment route stores the id of the sale it paid, the redeem route
   * the id of the gift-card transaction it created.
   */
  resourceIdFromBody?: (body: unknown) => string | null
  /**
   * The branch of the operation, read after the write ran.
   *
   * The write knows the branch it stamped (station 1.8): the sale route reports
   * the branch of the sale it wrote, the payment route the branch of the
   * invoice it paid. The branch is stored on the key row in the same
   * transaction as the write, so a replay of the key belongs to the same
   * branch as the write it replays.
   */
  operationBranch?: () => string | null | undefined
  /**
   * Runs on every replay of a finished key, before the stored answer is released.
   *
   * Station 4.5, finding 6: a return re-authorizes the branches of both documents
   * and the register of the origin branch, from persisted evidence only.
   */
  authorizeReplay?: AuthorizeReplay
}

/**
 * Run a write under an idempotency key.
 *
 * Without a key the handler runs as it always did, but an error response still aborts the write:
 * an error must not leave a partial write behind. With a key the row is reserved first: a replay
 * answers with the stored response without running the handler at all, a refused key answers with
 * its own error, and a successful write stores its response on the key row.
 */
export async function runIdempotentWrite(
  tx: IdempotencyDb,
  reservation: IdempotencyReservation | null,
  handler: () => Promise<NextResponse>,
  options: IdempotentWriteOptions
): Promise<NextResponse> {
  if (reservation) {
    const outcome = await reserveOrReplay(tx, reservation, options.scope, options.authorizeReplay)
    if (outcome.kind !== 'reserved') return outcome.response
  }

  const response = await handler()

  if (response.status < 200 || response.status > 299) {
    throw new AbortWrite(response)
  }

  if (reservation) {
    const body = await jsonBodyOf(response)
    await finishIdempotency(
      tx,
      { tenantId: reservation.tenantId, scope: reservation.scope, key: reservation.key },
      {
        status: response.status,
        body,
        resourceId: options?.resourceIdFromBody
          ? options.resourceIdFromBody(body)
          : resourceIdOf(body),
        branchId: options?.operationBranch?.() ?? null,
      },
    )
  }

  return response
}
