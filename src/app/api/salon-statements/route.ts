import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { invalidRequest, moneyRangeExceeded } from '@/lib/commissions/statements/http'
import { SalonStatementAmountError } from '@/lib/commissions/statements/money'
import {
  prepareSalonStatementSchema,
  salonStatementsListSchema,
} from '@/lib/validation/schemas/salon-statements'
import {
  authorizeSalonStatementOperation,
  salonStatementReplayGuard,
  salonStatementReservation,
} from '@/lib/commissions/statements/access'
import { prepareSalonStatement } from '@/lib/commissions/statements/prepare'
import { listSalonStatements } from '@/lib/commissions/statements/read'
import {
  AbortWrite,
  hashRequest,
  parseIdempotencyKey,
  runIdempotentWrite,
} from '@/lib/idempotency/server'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (specs/003-salon-commission-statement/contracts/api.md sections 4
// and 5): the history of the salon statements of the company and the
// preparation of a draft.
//
// The screens of the station have no branch dimension, so a branch-limited
// person is refused before anything is read (station 1.9b, disposition C).

/** The idempotency scope of the preparation. */
const PREPARE_SCOPE = 'salon-statement.prepare'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// GET the salon statements of the company
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      const access = await authorizeSalonStatementOperation(
        session,
        db,
        'management',
        session.user.id,
      )
      if (access.refusal) return access.refusal

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists. The refusal of the business type comes after the refusal
      // of the person (the scope of the screen and the permission of the
      // station), the way the staff file of station 4.13 orders its refusals.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const parsed = validateSearchParams(request, salonStatementsListSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      let statements: Awaited<ReturnType<typeof listSalonStatements>>
      try {
        statements = await listSalonStatements(db, session.user.tenantId, parsed.data)
      } catch (error) {
        // The amount of a statement leaves the supported range: the answer
        // is a refusal of the request, and not a failure of the server
        // (P2 of the fourth review).
        if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()
        throw error
      }
      return NextResponse.json(statements, { headers: NO_STORE })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salon-statements', error)
    return NextResponse.json({ error: 'Failed to fetch salon statements' }, { status: 500 })
  }
}

// POST prepare or refresh the draft of an employee for one month and currency
export async function POST(request: NextRequest) {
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

      const parsed = await validateBody(request, prepareSalonStatementSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      const requestHash = hashRequest('POST /api/salon-statements', {}, parsed.data)
      const reservation = idempotencyKey
        ? salonStatementReservation({
            tenantId: session.user.tenantId,
            key: idempotencyKey,
            scope: PREPARE_SCOPE,
            actor: access.actor,
            routeResources: {},
            requestHash,
          })
        : null

      return runIdempotentWrite(
        db,
        reservation,
        async () => {
          let result: Awaited<ReturnType<typeof prepareSalonStatement>>
          try {
            result = await prepareSalonStatement(db, {
              tenantId: session.user.tenantId,
              actorId,
              userId: parsed.data.userId,
              month: parsed.data.month,
              currency: parsed.data.currency,
            })
          } catch (error) {
            // The exact amount leaves the supported range: nothing was written.
            if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()
            throw error
          }

          if (result.kind === 'employee_not_found') {
            return NextResponse.json(
              { error: 'Employee not found', code: 'EMPLOYEE_NOT_FOUND' },
              { status: 404 },
            )
          }

          if (result.kind === 'no_activity') {
            return NextResponse.json(result.body, { status: 200, headers: NO_STORE })
          }

          return NextResponse.json(result.body, {
            status: result.created ? 201 : 200,
            headers: NO_STORE,
          })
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

    logError('api/salon-statements', error)
    return NextResponse.json({ error: 'Failed to prepare the salon statement' }, { status: 500 })
  }
}
