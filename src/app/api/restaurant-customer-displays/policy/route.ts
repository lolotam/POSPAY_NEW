// PUT /api/restaurant-customer-displays/policy — the enablement and type
// selection of one branch's customer display (station 021, T027, plan §8.1).
//
// The precedence of spec §6.1 orders the handler. The session answers before
// the body is read; the strict shared `updateDisplayPolicy` schema judges the
// shape (through `validationRefusal`) before any authority question; the fresh
// effective `manageRestaurantOrders` answers inside the tenant transaction; and
// only then do the branch scope and the save run. Everything past the shape
// lives in one `withTenant` transaction, so a refused command writes nothing.
//
// The save itself belongs to the service: `saveDisplayPolicy` re-checks the
// branch eligibility and the expected revision, writes the policy and its
// mandatory activity row in the same transaction (FR-015), and the route never
// duplicates that audit. An audit failure therefore rolls the policy write back
// and arrives here as an unexpected error: the neutral 500, never the message
// underneath. A branch outside the caller's scope refuses through the same
// mapping (403 BRANCH_OUT_OF_SCOPE) once the transaction has unwound.
//
// No `Idempotency-Key` takes part in a branch policy update, and the success
// answer is the bare `StaffDisplayPolicy` of ./contracts — no wrapper object.

import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { authWithCompany } from '@/lib/auth'
import { jsonBody } from '@/lib/attendance/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import {
  displayStaffErrorResponse,
  requireCurrentDisplayManager,
  staffRefusalResponse,
  unauthorizedStaffResponse,
} from '@/lib/restaurant/customer-display/authority'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import { updateDisplayPolicy, validationRefusal } from '@/lib/validation/schemas/customer-display'

export async function PUT(request: NextRequest) {
  try {
    // §6.1 step 1: the person of this instant, before the body is read or
    // judged, so an unauthenticated request never parses anything.
    const session = await authWithCompany()
    if (!session) return unauthorizedStaffResponse()

    // §6.1 step 2: the shape, strictly, before any authority or scope question.
    // `jsonBody` keeps the parse safe — malformed JSON, a non-JSON content type
    // or a stray query all arrive as null and fail the schema the same way.
    const parsed = updateDisplayPolicy.safeParse(await jsonBody(request))
    const refusal = validationRefusal(parsed)
    if (refusal) return staffRefusalResponse(refusal.status, refusal.code)
    if (!parsed.success) return staffRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST')

    return await withTenant(session, async db => {
      // §6.1 step 3: the fresh effective management right, read inside the
      // transaction before any branch is resolved (AC-080, AC-081).
      const denial = await requireCurrentDisplayManager(db, session)
      if (denial) return denial

      // §6.1 step 4: the branch scope of the transaction. An explicit
      // out-of-scope branch refuses here, before any branch row is read.
      requireBranchAccess(scopeOf(session), parsed.data.branchId)

      // §6.1 steps 5–8: eligibility, the expected revision, the write and its
      // mandatory activity share this transaction (FR-015); the service owns
      // them all, so the route adds no audit of its own.
      const policy = await saveDisplayPolicy(db, session.user.tenantId, session.user.id, parsed.data)
      return NextResponse.json(policy, { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    // The typed refusals of the family (branch scope, policy) are mapped
    // outside the transaction that raised them; everything else stays a
    // neutral server fault whose details never reach the client.
    const mapped = displayStaffErrorResponse(error)
    if (mapped) return mapped
    logError('api/restaurant-customer-displays/policy', error)
    return NextResponse.json({ error: 'Failed to save policy' }, { status: 500 })
  }
}
