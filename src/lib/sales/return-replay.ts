// The authorization of a replayed return (station 4.5, section 1.7 of
// docs/pospay/specs/salon-4-5-plan.md).
//
// The finding this closes: a completed idempotency key released its stored body
// as soon as the key, the actor and the request hash matched. A person who lost
// the branch of the return, or the register of the branch the invoice was sold
// in, still received the cached answer of a write they may no longer do.
//
// Every replay of a return therefore re-authorizes, from persisted evidence
// only: the stored resource of the key, the returnAgainst it was bound to and
// the branch stamps of the two documents. A key that cannot be proved from that
// evidence fails closed with 409 IDEMPOTENCY_SCOPE_UNKNOWN, and a person who
// may no longer do the write gets 403 without a single byte of the cached body.

import { and, eq } from 'drizzle-orm'
import { posProfileUsers, posProfiles, sales } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireBranchAccess, withScopeElevated, type BranchScope } from '@/lib/branches/scope'
import type { ReplayKeyEvidence } from '@/lib/idempotency/server'

/** Why a replay of a return was refused. */
export type ReturnReplayRefusalCode = 'IDEMPOTENCY_SCOPE_UNKNOWN' | 'RETURN_REPLAY_FORBIDDEN'

/** A refusal of the authorization of a replay. */
export class ReturnReplayRefusal extends Error {
  readonly code: ReturnReplayRefusalCode
  readonly status: number

  constructor(code: ReturnReplayRefusalCode, message: string) {
    super(message)
    this.name = 'ReturnReplayRefusal'
    this.code = code
    this.status = code === 'IDEMPOTENCY_SCOPE_UNKNOWN' ? 409 : 403
  }
}

/**
 * Re-authorizes a replay of a return.
 *
 * @param tx The transaction of the caller
 * @param request The company, the actor, the scope of the actor and the key row
 * @throws {ReturnReplayRefusal} When the key cannot be proved (409) or when the
 *   actor may no longer do the write (403)
 */
export async function authorizeReturnReplay(
  tx: TenantDb,
  request: Omit<ReplayKeyEvidence, 'branchId'> & {
    readonly tenantId: string
    readonly userId: string
    readonly scope: BranchScope
    readonly branchId?: string | null
  },
): Promise<void> {
  const { tenantId, userId, scope, resourceId } = request
  const boundOrigin = request.routeResources?.returnAgainst
  if (!resourceId) {
    throw new ReturnReplayRefusal(
      'IDEMPOTENCY_SCOPE_UNKNOWN',
      'This idempotency key carries no evidence of the return it wrote.',
    )
  }
  // A return tied to an invoice carries the id of that invoice. A manual
  // return of the POS has no invoice: its key carries no origin at all, and
  // the row it wrote has no returnAgainst either.
  if (boundOrigin !== undefined && boundOrigin !== null && typeof boundOrigin !== 'string') {
    throw new ReturnReplayRefusal(
      'IDEMPOTENCY_SCOPE_UNKNOWN',
      'This idempotency key carries no evidence of the return it wrote.',
    )
  }
  const boundOriginId = typeof boundOrigin === 'string' ? boundOrigin : null

  // Only the identifiers and the branch stamps the authorization needs are read,
  // with the branch scope lifted: a person who lost the branch has to be told
  // they may not act, not that the document does not exist.
  const documents = await withScopeElevated(tx, async () => {
    const [returned] = await tx
      .select({
        branchId: sales.branchId,
        originalBranchId: sales.originalBranchId,
        isReturn: sales.isReturn,
        returnAgainst: sales.returnAgainst,
      })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), eq(sales.id, resourceId)))

    if (!returned?.isReturn || (request.branchId && request.branchId !== returned.branchId)) return null

    if (boundOriginId === null) {
      // A manual return: the row of the key is a return with no invoice, and
      // the stored key names none either. A key without an origin never
      // proves an invoice-backed return, and vice versa.
      if (returned.returnAgainst !== null) return null
      return { destination: returned.branchId, origin: null as string | null }
    }

    if (returned.returnAgainst !== boundOriginId) return null

    const [original] = await tx
      .select({ branchId: sales.branchId, isReturn: sales.isReturn })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), eq(sales.id, boundOriginId)))
    if (!original || original.isReturn ||
        (returned.originalBranchId && returned.originalBranchId !== original.branchId)) return null
    return { destination: returned.branchId, origin: original.branchId as string | null }
  })

  if (!documents) {
    throw new ReturnReplayRefusal(
      'IDEMPOTENCY_SCOPE_UNKNOWN',
      'The invoice this return answers to cannot be proved from the stored key.',
    )
  }

  // 1. The branch of the return, and the branch of the original invoice when
  //    the return answers one, have to be inside the scope of the actor today.
  const { destination, origin } = documents
  refuseUnlessInScope(scope, destination)
  if (origin === null) return
  refuseUnlessInScope(scope, origin)

  // 2. A return that leaves the branch of the original sale needs a current
  //    assignment to an active register of the origin. This holds for a
  //    company-wide actor too; the original shift need not reopen.
  if (destination !== origin && !(await hasOriginRegisterAssignment(tx, tenantId, userId, origin))) {
    throw new ReturnReplayRefusal(
      'RETURN_REPLAY_FORBIDDEN',
      'This return leaves the branch of the original sale, and you are not assigned to an active register of that branch.',
    )
  }
}

/** Cross-branch returns require a current assignment to a register in the origin. */
export async function hasOriginRegisterAssignment(
  tx: TenantDb, tenantId: string, userId: string, originBranchId: string,
): Promise<boolean> {
  const [assignment] = await tx
    .select({ id: posProfileUsers.id })
    .from(posProfileUsers)
    .innerJoin(posProfiles, and(
      eq(posProfiles.id, posProfileUsers.posProfileId),
      eq(posProfiles.tenantId, tenantId),
    ))
    .where(and(
      eq(posProfileUsers.tenantId, tenantId),
      eq(posProfileUsers.userId, userId),
      eq(posProfiles.status, 'active'),
      eq(posProfiles.branchId, originBranchId),
    ))
    .limit(1)

  return assignment !== undefined
}

/** Refuses a branch outside the scope of the actor, without leaking why. */
function refuseUnlessInScope(scope: BranchScope, branchId: string): void {
  try {
    requireBranchAccess(scope, branchId)
  } catch {
    throw new ReturnReplayRefusal(
      'RETURN_REPLAY_FORBIDDEN',
      'You may no longer act in a branch of this return.',
    )
  }
}

