// POST /api/restaurant-customer-displays/[id]/reassign — move a display to
// another branch and issue the fresh pairing of the destination, one-time
// (station 021, T028, plan §8.1).
//
// The route owns the §6.1 steps this endpoint carries by itself — the company
// session first (401), then the strict path display id (400) — and hands the
// session to the shared command flow for the rest: the strict body shape, the
// fresh effective `manageRestaurantOrders` inside the tenant transaction, the
// scope of BOTH the source and the target branch (AC-024, AC-032), the
// destination eligibility, revision and audit service
// (`reassignCustomerDisplay`), and the typed refusal mapping. The move kills
// the source browser authority atomically, and the pairing token of the answer
// exists only in this one response: it is never listed, recovered or logged
// (FR-073).

import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { unauthorizedStaffResponse } from '@/lib/restaurant/customer-display/authority'
import {
  displayCommandErrorResponse,
  parseDisplayCommandId,
  postDisplayDeviceCommand,
} from '@/lib/restaurant/customer-display/device-command'
import { reassignCustomerDisplay } from '@/lib/restaurant/customer-display/pairing'
import { reassignDisplay } from '@/lib/validation/schemas/customer-display'

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    // §6.1 step 1: the person of this instant, before the path or body is read.
    const session = await authWithCompany()
    if (!session) return unauthorizedStaffResponse()

    // §6.1 step 2, path part: the strict display id, before the body is read.
    const { id } = await context.params
    const target = parseDisplayCommandId(id)
    if (!target.ok) return target.refusal

    // §6.1 steps 2–8: body shape, fresh permission, the scope of BOTH the
    // source and the target branch judged by this closure, the service and its
    // audit share the flow of ./device-command — 200 with the one-time pairing
    // of the destination.
    return await postDisplayDeviceCommand(session, request, {
      body: reassignDisplay,
      authorizeBranches: input => {
        const scope = scopeOf(session)
        requireBranchAccess(scope, input.branchId)
        requireBranchAccess(scope, input.targetBranchId)
      },
      status: 200,
      run: (db, input) =>
        reassignCustomerDisplay(db, session.user.tenantId, session.user.id, target.displayId, input),
    })
  } catch (error) {
    return displayCommandErrorResponse(
      error,
      'api/restaurant-customer-displays/[id]/reassign',
      'Failed to reassign customer display',
    )
  }
}
