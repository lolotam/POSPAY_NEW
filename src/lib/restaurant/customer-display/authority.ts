// The current staff authority of the customer display management endpoints
// (station 021, T024).
//
// Every management read and write answers three questions about the person of
// THIS instant, never about the session of an earlier instant: does a company
// session exist, does the person hold effective `manageRestaurantOrders` in
// the company right now, and does the named branch sit inside the branch scope
// the transaction was opened with. The permission is read with
// `requireFreshPermission` inside the caller's tenant transaction, so a grant
// withdrawn a moment ago refuses the request even while the session cookie and
// the permission cache still carry the old answer (AC-080), and a permission
// state that cannot be read refuses with 503 instead of guessing (AC-081).
//
// The refusals are shaped exactly like the members of `staffRefusal` in
// ./contracts (spec §6), so a route answers them as they stand and the client
// sees only the code. A scope refusal and a missing record stay apart the way
// §6.1 orders them: an explicit branch outside the caller's scope is 403
// BRANCH_OUT_OF_SCOPE, while a branch that is invisible in the tenant — or
// missing altogether — is the same neutral 404 ROW_NOT_FOUND for a
// company-wide caller (AC-024, AC-084).
//
// The module never writes: the reads it helps answer leave no row behind, and
// the future PUT/POST handlers reuse the same checks before their writes.

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import type { CompanySession } from '@/lib/auth'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { BranchScopeError } from '@/lib/branches/errors'
import {
  restaurantCustomerDisplayPolicies as displayPolicies,
  restaurantCustomerDisplays as displayRows,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { displayBranch, validationRefusal } from '@/lib/validation/schemas/customer-display'
import { DisplayPolicyError, type DisplayPolicyCode } from './policy'
import type { StaffDisplay } from './contracts'

/** Every refusal code a staff management endpoint of the display may answer with. */
export type StaffRefusalCode = DisplayPolicyCode | 'CUSTOMER_DISPLAY_FORBIDDEN' | 'BRANCH_OUT_OF_SCOPE'

/**
 * The body of a coded staff refusal, a member of `staffRefusal` in ./contracts:
 * `{ status, code, error }` with `code === error`, so the client can translate
 * the outcome without reading any internal message.
 */
export function staffRefusalResponse(status: 400 | 403 | 404 | 409, code: StaffRefusalCode): NextResponse {
  return NextResponse.json({ status, code, error: code }, { status })
}

/** The 401 of a request without a company session (spec §6, step 1). */
export function unauthorizedStaffResponse(): NextResponse {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

/**
 * The 503 of AC-081: the authoritative permission state could not be read.
 * It answers differently from an established denial (403) on purpose, so the
 * screen can close the controls without telling the person they were denied.
 */
export function permissionUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { status: 503, error: 'Permissions are temporarily unavailable' },
    { status: 503 },
  )
}

/**
 * Verify the person of the current instant holds effective
 * `manageRestaurantOrders`, read fresh inside the caller's tenant transaction
 * with no cache in between (plan §7.2, AC-080). An unreadable permission state
 * answers 503; every other refusal of the helper answers 403
 * CUSTOMER_DISPLAY_FORBIDDEN.
 *
 * @param db      The tenant-scoped transaction of the request
 * @param session The company session the request authenticated with
 * @returns null when the management right is held, the refusal response otherwise
 */
export async function requireCurrentDisplayManager(
  db: TenantDb,
  session: CompanySession,
): Promise<NextResponse | null> {
  const decision = await requireFreshPermission(db, {
    permission: 'manageRestaurantOrders',
    userId: session.user.id,
    accountId: session.user.accountId,
  })
  if (decision.kind === 'granted') return null
  return decision.code === 'PERMISSION_UNREADABLE'
    ? permissionUnavailableResponse()
    : staffRefusalResponse(403, 'CUSTOMER_DISPLAY_FORBIDDEN')
}

/**
 * Map the typed errors of the display modules to their staff refusal answers,
 * and null for everything else so the route keeps its own unexpected-error
 * answer. `BranchScopeError` and `DisplayPolicyError` would otherwise leave the
 * route as the raw `{ error, reason }` bodies of the hierarchy helpers, which
 * are not members of `staffRefusal`; the mapping rebuilds the answer in the
 * staff shape without leaking the internal message.
 */
export function displayStaffErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof DisplayPolicyError) return staffRefusalResponse(error.status, error.code)
  if (error instanceof BranchScopeError) return staffRefusalResponse(403, 'BRANCH_OUT_OF_SCOPE')
  return null
}

/** The strict query of the management reads: one `branchId`, nothing else. */
export type BranchQuery = { ok: true; branchId: string } | { ok: false; refusal: NextResponse }

/**
 * Parse and validate `?branchId=` of a management read (spec §6.1 step 2,
 * before any authority question). Repeated keys are refused outright instead
 * of silently collapsed, so `?branchId=A&branchId=B` never reads as a choice
 * of A or of B, and the shape itself is judged by the shared `displayBranch`
 * schema through `validationRefusal`: a missing or malformed branch is 400
 * CUSTOMER_DISPLAY_BRANCH_REQUIRED, any other shape violation is 400
 * CUSTOMER_DISPLAY_INVALID_REQUEST.
 */
export function parseBranchQuery(request: NextRequest): BranchQuery {
  const params = request.nextUrl.searchParams
  const keys = [...params.keys()]
  if (new Set(keys).size !== keys.length) {
    return { ok: false, refusal: staffRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST') }
  }
  const parsed = displayBranch.safeParse(Object.fromEntries(params.entries()))
  const refusal = validationRefusal(parsed)
  if (refusal || !parsed.success) {
    return {
      ok: false,
      refusal: refusal
        ? staffRefusalResponse(refusal.status, refusal.code)
        : staffRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST'),
    }
  }
  return { ok: true, branchId: parsed.data.branchId }
}

/**
 * The state of one display row, judged from the CURRENT policy of its branch
 * and the lifecycle columns of the row. The `cd_state` check keeps exactly one
 * of credential, pairing and revocation present, so the branches below are
 * total. A revocation wins outright. Every unrevoked authorization lives only
 * under the current generation of an ENABLED policy (FR-007, AC-028): a
 * disable bumps the generation and a later re-enable keeps it, so a display
 * saved under the older generation — an active browser or an unconsumed
 * pairing window alike — is expired no matter what its timestamps still
 * promise. Only a display that matches the live generation is judged by its
 * timestamps: a paired browser is active until `expires_at`, and an unused
 * pairing window is pending while it is open and expired once the window has
 * closed (AC-082).
 */
function displayStateOf(
  row: {
    authorizationGeneration: number
    policyEnabled: boolean
    policyGeneration: number
    credentialDigest: string | null
    pairingExpiresAt: Date | null
    expiresAt: Date | null
    revokedAt: Date | null
  },
  now: Date,
): StaffDisplay['state'] {
  if (row.revokedAt !== null) return 'revoked'
  if (!row.policyEnabled || row.authorizationGeneration !== row.policyGeneration) return 'expired'
  if (row.credentialDigest !== null) {
    return row.expiresAt !== null && row.expiresAt > now ? 'active' : 'expired'
  }
  return row.pairingExpiresAt !== null && row.pairingExpiresAt > now ? 'pending' : 'expired'
}

/**
 * The safe summaries of every display of one branch — pending, active, expired
 * and revoked alike — for the managing screen (plan §13.1). Each row is read
 * with the CURRENT policy of its branch in the same scoped statement, so the
 * state reflects the invalidation of an older authorization generation at the
 * instant of the read (FR-007, AC-028). The digest columns and the actor
 * stamps never leave this function: the summary is limited to the
 * `StaffDisplay` contract, so no pairing or credential secret can reach the
 * answer of a management read.
 *
 * @param db       The tenant-scoped transaction of the request
 * @param tenantId The tenant of the caller, never taken from the request
 * @param branchId The branch whose displays are listed
 * @param now      The instant the states are judged at
 * @returns The display summaries of the branch, oldest first
 */
export async function listBranchDisplays(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  now: Date = new Date(),
): Promise<StaffDisplay[]> {
  // One scoped read. The join can drop no row: `cd_device_policy` gives every
  // display the policy row of its branch, so a stale generation is judged
  // against the policy the branch serves now, not against a second read.
  const rows = await db.select({
    id: displayRows.id,
    branchId: displayRows.branchId,
    label: displayRows.label,
    deviceRevision: displayRows.deviceRevision,
    authorizationGeneration: displayRows.authorizationGeneration,
    credentialDigest: displayRows.credentialDigest,
    pairingExpiresAt: displayRows.pairingExpiresAt,
    expiresAt: displayRows.expiresAt,
    revokedAt: displayRows.revokedAt,
    policyEnabled: displayPolicies.enabled,
    policyGeneration: displayPolicies.authorizationGeneration,
  })
    .from(displayRows)
    .innerJoin(displayPolicies, and(
      eq(displayPolicies.tenantId, displayRows.tenantId),
      eq(displayPolicies.branchId, displayRows.branchId),
    ))
    .where(and(eq(displayRows.tenantId, tenantId), eq(displayRows.branchId, branchId)))
    .orderBy(displayRows.createdAt, displayRows.id)
  return rows.map(row => ({
    id: row.id,
    branchId: row.branchId,
    label: row.label,
    deviceRevision: row.deviceRevision,
    state: displayStateOf(row, now),
  }))
}
