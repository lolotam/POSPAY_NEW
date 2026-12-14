import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import {
  invalidRequest,
  moneyRangeExceeded,
  salonEngineInactiveResponse,
  statementNotFound,
} from '@/lib/commissions/statements/http'
import { SalonStatementAmountError } from '@/lib/commissions/statements/money'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { approveSalonStatementSchema } from '@/lib/validation/schemas/salon-statements'
import {
  authorizeSalonStatementOperation,
  salonStatementReplayGuard,
  salonStatementReservation,
} from '@/lib/commissions/statements/access'
import { approveSalonStatement } from '@/lib/commissions/statements/approve'
import {
  AbortWrite,
  hashRequest,
  parseIdempotencyKey,
  runIdempotentWrite,
} from '@/lib/idempotency/server'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (contracts/api.md section 7): the approval of a salon commission
// statement. The screens of the station have no branch dimension, so a
// branch-limited person is refused before anything is read or written.

/** The idempotency scope of the approval. */
const APPROVE_SCOPE = 'salon-statement.approve'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// POST approve one salon statement
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actorId = await resolveUserIdRequired(session)

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      const access = await authorizeSalonStatementOperation(session, db, 'management', actorId)
      if (access.refusal) return access.refusal

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists. The refusal of the business type comes after the refusal
      // of the person (the scope of the screen and the permission of the
      // station), the way the staff file of station 4.13 orders its refusals.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The key is read before the body: a malformed key is refused before any
      // write, and a request without one keeps the accepted unkeyed behaviour.
      const parsedKey = parseIdempotencyKey(request)
      if ('error' in parsedKey) return parsedKey.error
      const idempotencyKey = parsedKey.key

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return await invalidRequest(paramsParsed.response)

      const parsed = await validateBody(request, approveSalonStatementSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      const statementId = paramsParsed.data.id
      const requestHash = hashRequest(
        'POST /api/salon-statements/{id}/approve',
        { id: statementId },
        parsed.data,
      )
      const reservation = idempotencyKey
        ? salonStatementReservation({
            tenantId: session.user.tenantId,
            key: idempotencyKey,
            scope: APPROVE_SCOPE,
            actor: access.actor,
            routeResources: { id: statementId },
            requestHash,
          })
        : null

      return runIdempotentWrite(
        db,
        reservation,
        async () => {
          let result: Awaited<ReturnType<typeof approveSalonStatement>>
          try {
            result = await approveSalonStatement(db, {
              tenantId: session.user.tenantId,
              actorId,
              statementId,
              reviewDigest: parsed.data.reviewDigest,
            })
          } catch (error) {
            // The exact amount leaves the supported range: nothing was written.
            if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()
            throw error
          }

          if (result.kind === 'not_found') return statementNotFound()

          if (result.kind === 'stale_review') {
            return NextResponse.json(
              {
                error: 'The statement changed. Refresh and review it before approval.',
                code: 'STALE_REVIEW',
              },
              { status: 409 },
            )
          }

          if (result.kind === 'month_open') {
            return NextResponse.json(
              {
                error: 'The month of this statement is still open in one earning timezone.',
                code: 'MONTH_OPEN',
                earliestApprovalAt: result.earliestApprovalAt,
              },
              { status: 409 },
            )
          }

          if (result.kind === 'invalid_transition') {
            return NextResponse.json(
              {
                error: 'This statement cannot be approved in its current state.',
                code: 'INVALID_TRANSITION',
              },
              { status: 409 },
            )
          }

          // The company left the salon while the request was running: the
          // approval took the lock of the cutover before it read the row of
          // the company, so it knows the company is not a salon anymore, and
          // it wrote NOTHING.
          if (result.kind === 'engine_inactive') {
            return salonEngineInactiveResponse()
          }

          return NextResponse.json(result.body, { status: 200, headers: NO_STORE })
        },
        {
          scope: scopeOf(session),
          // The stored answer is released only to an actor who may still run
          // the operation right now.
          authorizeReplay: salonStatementReplayGuard(session, db, 'management'),
        },
      )
    })
  } catch (error) {
    // The write was refused on purpose: the transaction is rolled back and the
    // answer of the route is the one the write produced.
    if (error instanceof AbortWrite) return error.response

    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salon-statements/[id]/approve', error)
    return NextResponse.json({ error: 'Failed to approve the salon statement' }, { status: 500 })
  }
}
