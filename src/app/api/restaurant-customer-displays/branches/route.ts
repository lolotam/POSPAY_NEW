// GET /api/restaurant-customer-displays/branches — the restaurant branches the
// caller may configure a customer display for (station 021, T027).
//
// The list is the `branchOutputs` view of the caller's own scope: active
// restaurant branches only, restricted to the branch scope the transaction was
// opened with, and carrying the current kitchen output so the management
// screen can show eligibility feedback (plan §13.1). A `cashier` output stays
// in the list for that feedback; the display eligibility itself is judged when
// a policy is enabled, not here.
//
// Authority before data (spec §6.1): the fresh effective
// `manageRestaurantOrders` check runs inside the tenant transaction and answers
// before any branch is read, so a denial (403) and an unreadable permission
// state (503) both arrive without disclosing any branch of the company.

import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { branchOutputs } from '@/lib/print/branch-outputs'
import {
  displayStaffErrorResponse,
  requireCurrentDisplayManager,
  unauthorizedStaffResponse,
} from '@/lib/restaurant/customer-display/authority'

export async function GET(_request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return unauthorizedStaffResponse()
    return await withTenant(session, async db => {
      const denial = await requireCurrentDisplayManager(db, session)
      if (denial) return denial
      return NextResponse.json(
        { branches: await branchOutputs(db, session.user.tenantId, scopeOf(session)) },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    })
  } catch (error) {
    const refusal = displayStaffErrorResponse(error)
    if (refusal) return refusal
    logError('api/restaurant-customer-displays/branches', error)
    return NextResponse.json({ error: 'Failed to load branches' }, { status: 500 })
  }
}
