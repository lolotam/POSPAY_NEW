import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionPayouts, commissions, tenants, users, sales, workOrders } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { postCommissionPayoutToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateCommissionPayoutSchema } from '@/lib/validation/schemas/commissions'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'
import { legacyEngineRefusalResponse, lockAndAssertLegacyEngine } from '@/lib/commissions/legacy-cutover'
import {
  PAYOUT_STATUS_CHANGED,
  PAYOUT_STATUS_TRANSITIONS,
  PayoutStatusConflictError,
  payoutStatusConflictResponse,
  payoutStatusesBefore,
} from '@/lib/commissions/payout-lifecycle'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET single commission payout with linked commissions
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    // SEC-COMM-1: commission amounts and payout references are for the people
    // who manage commissions; staff read their own through /api/my/commissions.
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The id of the request is read after the refusals of the person and of
      // the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      // Get payout with user info
      const [payout] = await db
        .select({
          id: commissionPayouts.id,
          tenantId: commissionPayouts.tenantId,
          payoutNo: commissionPayouts.payoutNo,
          userId: commissionPayouts.userId,
          periodStart: commissionPayouts.periodStart,
          periodEnd: commissionPayouts.periodEnd,
          totalAmount: commissionPayouts.totalAmount,
          commissionsCount: commissionPayouts.commissionsCount,
          status: commissionPayouts.status,
          paymentMethod: commissionPayouts.paymentMethod,
          paymentReference: commissionPayouts.paymentReference,
          paidAt: commissionPayouts.paidAt,
          paidBy: commissionPayouts.paidBy,
          approvedBy: commissionPayouts.approvedBy,
          approvedAt: commissionPayouts.approvedAt,
          notes: commissionPayouts.notes,
          createdBy: commissionPayouts.createdBy,
          createdAt: commissionPayouts.createdAt,
          userName: users.fullName,
        })
        .from(commissionPayouts)
        .leftJoin(users, eq(commissionPayouts.userId, users.id))
        // Station 4.6: a salon statement is answered like a payout that does
        // not exist (tasks.md T012).
        .where(and(eq(commissionPayouts.id, id), eq(commissionPayouts.origin, 'legacy')))

      if (!payout) {
        return NextResponse.json({ error: 'Commission payout not found' }, { status: 404 })
      }

      // Get linked commissions
      const linkedCommissions = await db
        .select({
          id: commissions.id,
          userId: commissions.userId,
          saleId: commissions.saleId,
          workOrderId: commissions.workOrderId,
          itemName: commissions.itemName,
          amount: commissions.amount,
          rate: commissions.rate,
          rateType: commissions.rateType,
          commissionAmount: commissions.commissionAmount,
          status: commissions.status,
          createdAt: commissions.createdAt,
          saleInvoiceNo: sales.invoiceNo,
          workOrderNo: workOrders.orderNo,
        })
        .from(commissions)
        .leftJoin(sales, eq(commissions.saleId, sales.id))
        .leftJoin(workOrders, eq(commissions.workOrderId, workOrders.id))
        .where(eq(commissions.payoutId, id))

      return NextResponse.json({
        ...payout,
        commissions: linkedCommissions,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-payouts/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch commission payout' }, { status: 500 })
  }
}

/**
 * The payout disappeared between the read that precedes the write and the
 * write itself.
 */
class PayoutNotFoundError extends Error {
  constructor() {
    super('PAYOUT_NOT_FOUND')
    this.name = 'PayoutNotFoundError'
  }
}

// PUT update commission payout (approve/pay/cancel)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError
    requestTenantId = session!.user.tenantId

    const currentUserId = await resolveUserIdRequired(session!)

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session!.user.businessType)
      if (businessRefusal) return businessRefusal

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateCommissionPayoutSchema)
      if (!parsed.success) return parsed.response
      const { status, paymentMethod, paymentReference, notes } = parsed.data

      // Station 4.6: EVERY write of the legacy engine takes the advisory
      // lock of the cutover BEFORE it reads the row it changes, the SAME
      // lock the cutover of the company to the salon takes around its count
      // and its switch, so the two cannot interleave.
      //
      // The approval of a payout opens the money of the staff, the payment
      // closes it, and the CANCELLATION of a payout gives its commissions
      // back: they stay approved and no payout takes them, so they are open
      // rows of the legacy engine again. All of them take the lock.
      //
      // The lock is taken first and the business type of the company is read
      // AFTER it, from the database: the value of the session is never the
      // authority, because a session that was opened before the cutover
      // still carries the business type the company had before it.
      await lockAndAssertLegacyEngine(db, session!.user.tenantId)

      // Get current payout
      // Station 4.6: a salon statement is never approved, paid or cancelled
      // through the legacy lifecycle (tasks.md T012).
      const existingPayout = await db.query.commissionPayouts.findFirst({
        where: and(
          eq(commissionPayouts.id, id),
          eq(commissionPayouts.tenantId, session!.user.tenantId),
          eq(commissionPayouts.origin, 'legacy'),
        ),
      })

      if (!existingPayout) {
        return NextResponse.json({ error: 'Commission payout not found', code: 'COMMISSION_PAYOUT_NOT_FOUND' }, { status: 404 })
      }

      // Build update data based on status transition
      const updateData: Partial<typeof commissionPayouts.$inferInsert> = {}

      if (status) {
        // Validate status transitions
        const validTransitions = PAYOUT_STATUS_TRANSITIONS

        const currentStatus = existingPayout.status
        const allowedNextStatuses = validTransitions[currentStatus] || []

        if (!allowedNextStatuses.includes(status)) {
          // The state of the payout conflicts with the state the request asks
          // for: a payout that is paid is never re-opened, and a payout that
          // is cancelled is never paid. The answer is the conflict of the
          // payout, with the stable code the client reads.
          return NextResponse.json(
            {
              error: `Cannot transition from "${currentStatus}" to "${status}". Allowed transitions: ${allowedNextStatuses.join(', ') || 'none'}`,
              code: PAYOUT_STATUS_CHANGED,
            },
            { status: 409 },
          )
        }

        updateData.status = status

        // Handle status-specific updates
        if (status === 'approved') {
          updateData.approvedBy = currentUserId
          updateData.approvedAt = new Date()
        } else if (status === 'paid') {
          // Payment method required when marking as paid
          if (!paymentMethod) {
            return NextResponse.json({
              error: 'Payment method is required when marking payout as paid'
            }, { status: 400 })
          }
          updateData.paymentMethod = paymentMethod
          updateData.paymentReference = paymentReference || null
          updateData.paidBy = currentUserId
          updateData.paidAt = new Date()
        }
      }

      // Allow updating notes
      if (notes !== undefined) {
        updateData.notes = notes
      }

      // Allow updating payment details if not yet paid
      if (existingPayout.status !== 'paid' && existingPayout.status !== 'cancelled') {
        if (paymentMethod !== undefined && !status) {
          updateData.paymentMethod = paymentMethod
        }
        if (paymentReference !== undefined && !status) {
          updateData.paymentReference = paymentReference
        }
      }

      if (Object.keys(updateData).length === 0) {
        return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
      }

      // Update payout and commissions in transaction
      const result = await db.transaction(async (tx) => {
        // Station 0189: lock tenants FOR KEY SHARE before locking payout /
        // commission rows or posting GL when paying, matching company deletion
        // (tenants FOR UPDATE -> child tables -> tenant_usage).
        if (status === 'paid') {
          await tx
            .select({ id: tenants.id })
            .from(tenants)
            .where(eq(tenants.id, session!.user.tenantId))
            .for('key share')
            .limit(1)
        }

        // Station 4.6: the change of the state of a payout is a COMPARE AND
        // SET: the write carries the state the row must be in, so two
        // people who approve the same payout at the same time cannot both
        // write, and a payout that is paid can never be re-opened.
        const expectedFrom = status ? payoutStatusesBefore(status) : []
        const conditions = [
          eq(commissionPayouts.id, id),
          // Station R36 (P2-e): the write is filtered by the company of the
          // request, and never touches the payout of another company.
          eq(commissionPayouts.tenantId, session!.user.tenantId),
          // Station 4.6: the legacy lifecycle never writes a salon
          // statement, and the filter of the origin is on the write itself
          // and not only on the read that precedes it (P2 of the fourth
          // review).
          eq(commissionPayouts.origin, 'legacy'),
        ]
        if (expectedFrom.length > 0) {
          conditions.push(inArray(commissionPayouts.status, [...expectedFrom]))
        }

        const [updated] = await tx.update(commissionPayouts)
          .set(updateData)
          .where(and(...conditions))
          .returning()

        // The row was not written: it is not in the state the write
        // expected, because somebody else moved it. The payout is left
        // exactly as it is, and the client is told to reload it.
        if (!updated) {
          if (expectedFrom.length === 0) {
            // A write without a change of the state found no row at all:
            // the payout is gone.
            throw new PayoutNotFoundError()
          }
          throw new PayoutStatusConflictError()
        }

        // Update linked commissions status if payout is paid or cancelled
        if (status === 'paid') {
          // Station R36 (fix round 2, P6): the write is filtered by the
          // company of the request, and never touches the commission of
          // another company.
          await tx.update(commissions)
            .set({ status: 'paid' })
            .where(and(
              eq(commissions.payoutId, id),
              eq(commissions.tenantId, session!.user.tenantId),
            ))

          // Post GL: Dr Commission Expense, Cr Cash/Bank
          await postCommissionPayoutToGL(tx, session!.user.tenantId, {
            payoutId: id,
            payoutNo: existingPayout.payoutNo,
            amount: parseFloat(existingPayout.totalAmount),
            paymentMethod: paymentMethod || 'cash',
          })
        } else if (status === 'cancelled') {
          // Unlink commissions and reset their payoutId so they can be included in future payouts
          // (the write is filtered by the company of the request too).
          await tx.update(commissions)
            .set({ payoutId: null })
            .where(and(
              eq(commissions.payoutId, id),
              eq(commissions.tenantId, session!.user.tenantId),
            ))
        }

        return updated
      })

      // Broadcast the changes
      logAndBroadcast(session!.user.tenantId, 'commission-payout', 'updated', id)
      if (status === 'paid' || status === 'cancelled') {
        logAndBroadcast(session!.user.tenantId, 'commission', 'updated', 'bulk')
      }

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 4.6: the refusal of the legacy engine (the company is a salon
    // when the lock is taken) is a 404, and the conflict of the state of the
    // payout is a 409. Neither of them is a server fault.
    const legacyRefusal = legacyEngineRefusalResponse(error)
    if (legacyRefusal) return legacyRefusal
    if (error instanceof PayoutStatusConflictError) {
      return payoutStatusConflictResponse()
    }
    if (error instanceof PayoutNotFoundError) {
      return NextResponse.json({ error: 'Commission payout not found', code: 'COMMISSION_PAYOUT_NOT_FOUND' }, { status: 404 })
    }

    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // payout is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/commission-payouts/[id]', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/commission-payouts/[id]', error)
    return NextResponse.json({ error: 'Failed to update commission payout' }, { status: 500 })
  }
}
