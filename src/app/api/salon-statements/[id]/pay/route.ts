import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import {
  invalidRequest,
  moneyRangeExceeded,
  settlementRefusal,
  statementNotFound,
} from '@/lib/commissions/statements/http'
import { SalonStatementAmountError } from '@/lib/commissions/statements/money'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { paySalonStatementSchema } from '@/lib/validation/schemas/salon-statements'
import {
  authorizeSalonStatementOperation,
  salonStatementReplayGuard,
  salonStatementReservation,
} from '@/lib/commissions/statements/access'
import { SettlementPostingError, paySalonStatement } from '@/lib/commissions/statements/pay'
import {
  AccountingConfigurationError,
  AccountingPeriodClosedError,
} from '@/lib/accounting/commission-statement'
import { PostingRequiredError } from '@/lib/accounting/post-if-enabled'
import {
  AbortWrite,
  hashRequest,
  parseIdempotencyKey,
  runIdempotentWrite,
} from '@/lib/idempotency/server'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (contracts/api.md section 9): the settlement of a salon
// commission statement by a completed bank transfer. The screens of the station
// have no branch dimension, so a branch-limited person is refused before
// anything is read or written. The server records a completed disbursement; it
// never initiates an external transfer.

/** The idempotency scope of the settlement. */
const PAY_SCOPE = 'salon-statement.pay'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// POST settle one salon statement with a bank transfer
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // The announcement of a settlement runs after the commit of its transaction,
  // so a settlement that rolls back leaves no event behind (research.md R08).
  const announced: { run: (() => void) | null } = { run: null }

  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actorId = await resolveUserIdRequired(session)
    const tenantId = session.user.tenantId

    const response = await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      const access = await authorizeSalonStatementOperation(session, db, 'settlement', actorId)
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

      const parsed = await validateBody(request, paySalonStatementSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      const statementId = paramsParsed.data.id

      // The transfer method of the station is the bank transfer, and nothing else.
      if (parsed.data.paymentMethod !== 'bank_transfer') {
        return settlementRefusal(
          'INVALID_PAYMENT_METHOD',
          'Only a completed bank transfer settles a salon commission statement.',
          400,
        )
      }

      const reference = (parsed.data.paymentReference ?? '').trim()
      if (reference.length === 0) {
        return settlementRefusal(
          'PAYMENT_REFERENCE_REQUIRED',
          'The reference of the bank transfer is required.',
          400,
        )
      }

      const requestHash = hashRequest(
        'POST /api/salon-statements/{id}/pay',
        { id: statementId },
        { paymentMethod: 'bank_transfer', paymentReference: reference },
      )
      const reservation = idempotencyKey
        ? salonStatementReservation({
            tenantId,
            key: idempotencyKey,
            scope: PAY_SCOPE,
            actor: access.actor,
            routeResources: { id: statementId },
            requestHash,
          })
        : null

      return runIdempotentWrite(
        db,
        reservation,
        async () => {
          const result = await paySalonStatement(db, {
            tenantId,
            actorId,
            statementId,
            paymentReference: reference,
          })

          if (result.kind === 'not_found') return statementNotFound()

          if (result.kind === 'invalid_transition') {
            return settlementRefusal(
              'INVALID_TRANSITION',
              'This statement cannot be settled in its current state.',
              409,
            )
          }

          if (result.kind === 'not_payable') {
            return settlementRefusal(
              'NOT_PAYABLE',
              'This statement carries nothing a bank transfer can settle.',
              409,
            )
          }

          if (result.kind === 'allocated_to_payroll') {
            return NextResponse.json(
              {
                error: 'This statement is allocated to payroll and cannot be settled by bank transfer.',
                code: 'STATEMENT_IN_PAYROLL',
                payrollReference: result.allocation,
              },
              { status: 409, headers: NO_STORE },
            )
          }

          if (result.kind === 'currency_mismatch') {
            return settlementRefusal(
              'CURRENCY_MISMATCH',
              'The company currency cannot settle the currency of this statement.',
              409,
            )
          }

          const body = result.body
          announced.run = () => {
            logAndBroadcast(tenantId, 'commission-payout', 'updated', body.id)
            if (body.autoPosted) {
              logAndBroadcast(tenantId, 'gl-entry', 'created', body.id)
            }
          }

          return NextResponse.json(body, { status: 200, headers: NO_STORE })
        },
        {
          scope: scopeOf(session),
          // The stored answer is released only to an actor who may still run
          // the operation right now.
          authorizeReplay: salonStatementReplayGuard(session, db, 'settlement'),
        },
      )
    })

    announced.run?.()
    return response
  } catch (error) {
    // The write was refused on purpose: the transaction is rolled back and the
    // answer of the route is the one the write produced.
    if (error instanceof AbortWrite) return error.response

    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // The exact or rounded amount leaves the supported range: nothing was written.
    if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()

    // A required posting could not be written: the whole settlement rolled back.
    if (error instanceof AccountingConfigurationError) {
      return settlementRefusal(
        'ACCOUNTING_CONFIGURATION_REQUIRED',
        'The accounting configuration of the company cannot post this settlement.',
        409,
      )
    }
    if (error instanceof AccountingPeriodClosedError) {
      return settlementRefusal(
        'ACCOUNTING_PERIOD_CLOSED',
        'The payment date is outside the open financial period of the company.',
        409,
      )
    }
    if (error instanceof SettlementPostingError || error instanceof PostingRequiredError) {
      return settlementRefusal(
        'POSTING_FAILED',
        'The accounting entry of this settlement could not be written.',
        500,
      )
    }

    logError('api/salon-statements/[id]/pay', error)
    return settlementRefusal(
      'SETTLEMENT_FAILED',
      'The settlement could not be completed.',
      500,
    )
  }
}
