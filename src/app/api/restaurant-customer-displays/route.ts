// GET /api/restaurant-customer-displays?branchId=<uuid> — the publication
// policy and the safe display summaries of one branch; POST — the registration
// of a new display with its first one-time pairing (station 021, T027).
//
// The refusal precedence of spec §6.1, in order: the company session (401),
// the strict query shape (400, repeated keys included), the fresh effective
// `manageRestaurantOrders` inside the tenant transaction (403, or 503 while
// the permission state is unreadable), the branch scope of the caller (403
// BRANCH_OUT_OF_SCOPE for an explicit out-of-scope branch), and only then the
// branch itself — a missing or invisible branch is the neutral 404
// ROW_NOT_FOUND of `getDisplayPolicy`, the same answer for a foreign tenant's
// branch and for one that does not exist (AC-021, AC-023, AC-024, AC-080,
// AC-084).
//
// The read writes nothing and answers only the `StaffDisplayPolicy` and
// `StaffDisplay` contracts: no digest, no actor stamp, no authorization
// generation reaches the client.

import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { authWithCompany } from '@/lib/auth'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import {
  displayCommandErrorResponse,
  postDisplayDeviceCommand,
} from '@/lib/restaurant/customer-display/device-command'
import { registerCustomerDisplay } from '@/lib/restaurant/customer-display/pairing'
import { getDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import {
  displayStaffErrorResponse,
  listBranchDisplays,
  parseBranchQuery,
  requireCurrentDisplayManager,
  unauthorizedStaffResponse,
} from '@/lib/restaurant/customer-display/authority'
import { registerDisplay } from '@/lib/validation/schemas/customer-display'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return unauthorizedStaffResponse()
    const query = parseBranchQuery(request)
    if (!query.ok) return query.refusal
    return await withTenant(session, async db => {
      const denial = await requireCurrentDisplayManager(db, session)
      if (denial) return denial
      requireBranchAccess(scopeOf(session), query.branchId)
      const tenantId = session.user.tenantId
      const policy = await getDisplayPolicy(db, tenantId, query.branchId)
      const displays = await listBranchDisplays(db, tenantId, query.branchId)
      return NextResponse.json(
        { policy, displays },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    })
  } catch (error) {
    const refusal = displayStaffErrorResponse(error)
    if (refusal) return refusal
    logError('api/restaurant-customer-displays', error)
    return NextResponse.json({ error: 'Failed to load customer display' }, { status: 500 })
  }
}

/**
 * POST /api/restaurant-customer-displays — register a display for an eligible
 * branch and issue its first one-time pairing (station 021, T027, plan §8.1).
 *
 * The session answers before the body is read or judged (§6.1 step 1); the
 * shared command flow of ./device-command then judges the strict
 * `registerDisplay` shape, reads the fresh effective `manageRestaurantOrders`
 * inside the tenant transaction (AC-080, AC-081), covers the branch scope, and
 * runs `registerCustomerDisplay` with its mandatory activity row (FR-015).
 * The one-time pairing material of the 201 answer exists only in this one
 * response: it is never listed, recovered or logged (FR-073).
 */
export async function POST(request: NextRequest) {
  try {
    // §6.1 step 1: the person of this instant, before the body is read or
    // judged, so an unauthenticated request never parses anything.
    const session = await authWithCompany()
    if (!session) return unauthorizedStaffResponse()

    // §6.1 steps 2–8: body shape, fresh permission, the branch scope judged by
    // this closure, the service and its audit share the flow of
    // ./device-command — 201 with the pairing.
    return await postDisplayDeviceCommand(session, request, {
      body: registerDisplay,
      authorizeBranches: input => requireBranchAccess(scopeOf(session), input.branchId),
      status: 201,
      run: (db, input) =>
        registerCustomerDisplay(db, session.user.tenantId, session.user.id, input),
    })
  } catch (error) {
    return displayCommandErrorResponse(
      error,
      'api/restaurant-customer-displays',
      'Failed to register customer display',
    )
  }
}
