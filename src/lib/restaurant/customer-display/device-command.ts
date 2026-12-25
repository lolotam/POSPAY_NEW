// The shared staff command flow of the customer display device endpoints
// (station 021, T027/T028/T030).
//
// Every management POST of this station answers the same §6.1 precedence, and
// only the strict body schema, the branch scope question and the service call
// differ per route. This module carries that shared flow once: the route
// authenticates the person (step 1) and resolves its own path parameter of a
// dynamic `[id]` route, then hands the session over here, where the strict
// body shape is judged (step 2, through `validationRefusal`), the fresh
// effective `manageRestaurantOrders` is read inside the tenant transaction
// (step 3, AC-080, AC-081), the caller's branch scope is judged by the route's
// own `authorizeBranches` closure (step 4), and the service runs with its
// mandatory activity row in that one transaction (steps 5–8, FR-015). A
// refused command writes nothing, and an audit failure rolls the whole write
// back and arrives as the neutral 500 — never as a message from below.
//
// The typed refusals of the family are mapped to their staff answers OUTSIDE
// the transaction that raised them (`displayCommandErrorResponse`): the
// pairing service `DisplayPairingError` carries its whole client-visible
// meaning in its code, while `displayStaffErrorResponse` covers the policy and
// branch-scope errors of the siblings. An unexpected fault adds only the
// route's neutral fallback message to the client, and its only log trace is
// one diagnostic naming the fault class and the route — never the raw error,
// whose bind parameters could carry a pairing digest.

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { logError } from '@/lib/ai/error-logger'
import type { CompanySession } from '@/lib/auth'
import { jsonBody } from '@/lib/attendance/http'
import { withTenant } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { DisplayPairingError } from '@/lib/restaurant/customer-display/pairing'
import {
  displayStaffErrorResponse,
  requireCurrentDisplayManager,
  staffRefusalResponse,
} from '@/lib/restaurant/customer-display/authority'
import { validationRefusal } from '@/lib/validation/schemas/customer-display'

/** The strict shape of the `[id]` path parameter of a dynamic device command. */
const displayCommandId = z.uuid()

export type DisplayCommandId =
  | { ok: true; displayId: string }
  | { ok: false; refusal: NextResponse }

/**
 * The §6.1 step 2 of a dynamic `[id]` route: the awaited path display id is
 * judged by the same strict `z.uuid()` as every body field, and a violation
 * refuses 400 CUSTOMER_DISPLAY_INVALID_REQUEST before any body is read. The
 * route calls this only after its step 1 authentication, so the answer of an
 * unauthenticated request stays 401 whatever the path carries.
 */
export function parseDisplayCommandId(id: string): DisplayCommandId {
  const parsed = displayCommandId.safeParse(id)
  if (parsed.success) return { ok: true, displayId: parsed.data }
  return { ok: false, refusal: staffRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST') }
}

/**
 * The per-route shape of one management POST: the strict body schema, every
 * tenant branch the command touches, the success status and the service call.
 */
export type DisplayDeviceCommand<TSchema extends z.ZodType> = {
  /** The strict body schema of this endpoint, judged through `validationRefusal`. */
  body: TSchema
  /**
   * The branch authorization of the caller, written by the route itself so the
   * scope question of every staff writer stays visible in its closure: each
   * branch the command touches passes `requireBranchAccess(scopeOf(session), …)`
   * here, with the scope read only inside the transaction that judges it. The
   * runner calls this once, after the fresh permission and before the service.
   */
  authorizeBranches: (input: z.output<TSchema>) => void
  /** The success status: 201 for the one-time registration, 200 otherwise. */
  status: 200 | 201
  /** The service call, inside the tenant transaction that owns its audit. */
  run: (db: TenantDb, input: z.output<TSchema>) => Promise<unknown>
}

/**
 * The flow shared by every management POST (spec §6.1 steps 2–8) after the
 * route has authenticated the person. The strict body shape is judged before
 * any authority or scope question — `jsonBody` keeps the parse safe, so
 * malformed JSON, a non-JSON content type or a stray query all fail the schema
 * the same way. Everything past the shape lives in one `withTenant`
 * transaction, so a refused command writes nothing and the service's mandatory
 * activity row (FR-015) shares the write's fate.
 *
 * @param session The company session the route authenticated
 * @param request The POST request whose body the strict schema judges
 * @param command The body schema, the route's own branch authorization closure, status and service
 * @returns The service result as JSON with `Cache-Control: private, no-store`
 */
export async function postDisplayDeviceCommand<TSchema extends z.ZodType>(
  session: CompanySession,
  request: NextRequest,
  command: DisplayDeviceCommand<TSchema>,
): Promise<NextResponse> {
  // §6.1 step 2: the shape, strictly, before any authority or scope question.
  const parsed = command.body.safeParse(await jsonBody(request))
  const refusal = validationRefusal(parsed)
  if (refusal) return staffRefusalResponse(refusal.status, refusal.code)
  if (!parsed.success) return staffRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST')

  return withTenant(session, async db => {
    // §6.1 step 3: the fresh effective management right, read inside the
    // transaction before any branch is resolved (AC-080, AC-081).
    const denial = await requireCurrentDisplayManager(db, session)
    if (denial) return denial

    // §6.1 step 4: the branch scope of the transaction, judged by the route's
    // own callback — source and target of a reassignment alike (AC-024,
    // AC-032). An out-of-scope branch refuses here, before any row is read,
    // with the scope loaded inside this transaction, never before it.
    command.authorizeBranches(parsed.data)

    // §6.1 steps 5–8: eligibility, the expected revisions, the write and its
    // mandatory activity share this transaction (FR-015); the service owns
    // them all, so the route adds no audit of its own.
    const result = await command.run(db, parsed.data)
    return NextResponse.json(
      result,
      { status: command.status, headers: { 'Cache-Control': 'private, no-store' } },
    )
  })
}

/**
 * The staff answer of a pairing service refusal. Built directly instead of
 * through `staffRefusalResponse`, whose code union predates the display's own
 * `CUSTOMER_DISPLAY_DISABLED` (AC-078); the shape is exactly the member of the
 * `staffRefusal` contract the code names.
 */
function displayPairingErrorResponse(error: DisplayPairingError): NextResponse {
  return NextResponse.json(
    { status: error.status, code: error.code, error: error.code },
    { status: error.status },
  )
}

/**
 * The catch-side mapping shared by every management POST of the station. The
 * typed refusals of the family — the pairing service, the policy service and
 * the branch scope — are answered as they stand, outside the transaction that
 * raised them; everything else stays a neutral server fault whose only trace
 * in `logError` is one diagnostic naming the fault class and the route: the
 * raw error never goes there, because a failed statement carries its bind
 * parameters (a pairing digest among them) into any log that quotes it.
 *
 * @param error    What the route's try block threw
 * @param route    The `logError` source tag of the calling route
 * @param fallback The neutral 500 message of the calling route
 */
export function displayCommandErrorResponse(error: unknown, route: string, fallback: string): NextResponse {
  if (error instanceof DisplayPairingError) return displayPairingErrorResponse(error)
  const mapped = displayStaffErrorResponse(error)
  if (mapped) return mapped
  // The raw fault never reaches the logger: a failed statement travels with
  // its bind parameters (a pairing digest among them) as enumerable fields, so
  // anything that quotes the raw error could quote a secret. The log keeps one
  // neutral diagnostic — the fault class and the route — and nothing of the
  // values that rolled back with the transaction.
  const diagnostic = error instanceof Error
    ? `${error.name} in ${route}`
    : `unexpected failure in ${route}`
  logError(route, new Error(diagnostic))
  return NextResponse.json({ error: fallback }, { status: 500 })
}
