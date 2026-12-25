// POST /api/customer-display/activate — the guest pairing redemption of the
// customer display (station 021, T029, plan §8.2).
//
// The sealed pairing token alone authorizes the unattended browser (plan
// §7.5): no staff session is read and no caller-supplied tenant, branch,
// display, actor or expiry field is accepted. The strict request shape is
// judged before the pairing opportunity, so a refused shape consumes
// nothing, and the real `activateDisplayPairing` re-judges policy,
// eligibility, revocation and the open pairing window in one atomic UPDATE.
//
// Unknown, tampered, wrong-purpose, expired, consumed, revoked or disabled
// pairings answer the neutral 401 CUSTOMER_DISPLAY_UNAUTHORIZED; a missing
// or unusable `CUSTOMER_DISPLAY_KEY` or `DATABASE_APP_ROLE` and any service
// failure answer 503 CUSTOMER_DISPLAY_UNAVAILABLE. Refusals write nothing
// and carry no secrets.
//
// Success answers 204 with an empty body, `Cache-Control: private, no-store`
// and exactly one host-only `pospay_customer_display` cookie carrying the
// sealed credential: `Secure` unconditionally, `HttpOnly`, `SameSite=Strict`,
// scoped to `/api/customer-display` and expiring with the issued credential.

import { NextRequest, NextResponse } from 'next/server'
import { jsonBody } from '@/lib/attendance/http'
import { activateDisplayPairing, parseDisplayTimestamp } from '@/lib/restaurant/customer-display/pairing'
import { activateDisplay } from '@/lib/validation/schemas/customer-display'

const DISPLAY_COOKIE_NAME = 'pospay_customer_display'
const DISPLAY_COOKIE_PATH = '/api/customer-display'

const NO_STORE_HEADERS: HeadersInit = { 'Cache-Control': 'private, no-store' }

/** The neutral guest refusal: the status plus the code it is named by. */
function guestRefusal(status: 401 | 503): NextResponse {
  const code = status === 401 ? 'CUSTOMER_DISPLAY_UNAUTHORIZED' : 'CUSTOMER_DISPLAY_UNAVAILABLE'
  return NextResponse.json({ status, code, error: code }, { status, headers: NO_STORE_HEADERS })
}

export async function POST(request: NextRequest) {
  const body = await jsonBody(request)
  const parsed = activateDisplay.safeParse(body)
  if (!parsed.success) return guestRefusal(401)

  let activated: Awaited<ReturnType<typeof activateDisplayPairing>>
  try {
    activated = await activateDisplayPairing(parsed.data.pairing)
  } catch {
    // The environment refusal and every service failure share one neutral
    // answer; the thrown error carries configuration detail that must not
    // reach the guest or any log.
    return guestRefusal(503)
  }
  if (!activated) return guestRefusal(401)
  const expiresAt = parseDisplayTimestamp(activated.expiresAt)
  if (!expiresAt) return guestRefusal(503)

  const response = new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS })
  response.cookies.set({
    name: DISPLAY_COOKIE_NAME,
    value: activated.credential,
    // Host-only: no Domain attribute. Secure unconditionally, independent of
    // NODE_ENV, and bounded to the issued credential expiry alone.
    secure: true,
    httpOnly: true,
    sameSite: 'strict',
    path: DISPLAY_COOKIE_PATH,
    expires: expiresAt,
  })
  // ResponseCookies mirrors every write into the internal
  // `x-middleware-set-cookie` header for middleware propagation. This route
  // has no middleware, so drop the mirror and keep the credential in the
  // one intentional `Set-Cookie` alone.
  response.headers.delete('x-middleware-set-cookie')
  return response
}
