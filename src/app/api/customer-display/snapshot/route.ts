// GET /api/customer-display/snapshot — the authorized guest board read
// (station 021, T040, plan §8.2).
//
// The sealed browser credential in the `pospay_customer_display` cookie alone
// authorizes the unattended display (plan §7.5): no staff session is read
// (`authWithCompany` is never called), `Authorization` is never consulted, and
// no caller-supplied tenant, branch, display, order or type parameter is
// accepted — the strict empty query shape is judged first, so any scope
// attempt is refused without touching the database. Duplicate display cookies
// resolve through Next's own request cookie parsing (the last occurrence
// wins); no request parameter ever picks a scope.
//
// Inside the boundary, real `withCustomerDisplay` re-opens the credential,
// forces the restricted app role with the display's single branch in scope and
// opens one read-only `repeatable read` transaction that exposes only
// `select`. The bulk evidence loader (T038) and the guest board assembly of
// `snapshot.ts` therefore run in that one select-only read and write nothing —
// no order, kitchen, readiness, collection, display, policy, commercial or
// activity table is touched, and nothing is cached or logged (AC-025).
//
// Unknown, empty, malformed, tampered, wrong-purpose, revoked, disabled or
// stale-generation credentials answer the neutral 401
// CUSTOMER_DISPLAY_UNAUTHORIZED; a missing or unusable `CUSTOMER_DISPLAY_KEY`
// or `DATABASE_APP_ROLE` and any service failure answer 503
// CUSTOMER_DISPLAY_UNAVAILABLE. Every response — success and refusal — is
// `Cache-Control: private, no-store`, sets no cookie, and carries no secret,
// identifier, timestamp or preparation fact beyond the strict `guestBoard`
// allow-list: complete accepted public numbers, the silent announcement
// baseline and the opaque display-bound cursor (AC-007, FR-020, FR-021).

import { NextRequest, NextResponse } from 'next/server'
import { withCustomerDisplay } from '@/lib/db/tenant-context'
import type { GuestBoardSnapshot } from '@/lib/restaurant/customer-display/contracts'
import { loadCustomerDisplayEvidence } from '@/lib/restaurant/customer-display/evidence'
import { buildGuestBoardSnapshot } from '@/lib/restaurant/customer-display/snapshot'
import { guestQuery } from '@/lib/validation/schemas/customer-display'

// The guest page polls every two seconds (plan §9.8); the board belongs to one
// browser authorization and must never be cached anywhere on the path.
export const dynamic = 'force-dynamic'

const DISPLAY_COOKIE_NAME = 'pospay_customer_display'

const NO_STORE_HEADERS: HeadersInit = { 'Cache-Control': 'private, no-store' }

/** The neutral guest refusal: the status plus the code it is named by. */
function guestRefusal(status: 401 | 503): NextResponse {
  const code = status === 401 ? 'CUSTOMER_DISPLAY_UNAUTHORIZED' : 'CUSTOMER_DISPLAY_UNAVAILABLE'
  return NextResponse.json({ status, code, error: code }, { status, headers: NO_STORE_HEADERS })
}

export async function GET(request: NextRequest) {
  // Any caller-supplied query parameter is a scope attempt (plan §8.2): the
  // strict empty shape is judged before the credential and before any read.
  if (!guestQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
    return guestRefusal(401)
  }

  const credential = request.cookies.get(DISPLAY_COOKIE_NAME)?.value ?? ''
  const previousCursor = request.headers.get('x-customer-display-cursor')?.trim() || undefined

  let board: GuestBoardSnapshot | null
  try {
    board = await withCustomerDisplay(credential, async (db, scope) =>
      buildGuestBoardSnapshot(scope, await loadCustomerDisplayEvidence(
        db, scope.tenantId, scope.branchId, scope.orderTypes,
      ), previousCursor),
    )
  } catch {
    // The environment refusal and every service failure share one neutral
    // answer; the thrown error carries configuration detail that must not
    // reach the guest or any log.
    return guestRefusal(503)
  }
  if (!board) return guestRefusal(401)

  return NextResponse.json(board, { status: 200, headers: NO_STORE_HEADERS })
}
