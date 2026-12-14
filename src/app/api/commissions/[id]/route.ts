import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissions, users, sales, workOrders } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateCommissionSchema } from '@/lib/validation/schemas/commissions'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'
import { legacyEngineRefusalResponse, lockAndAssertLegacyEngine } from '@/lib/commissions/legacy-cutover'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The branch of the document a commission was earned on: the sale or the work
 * order. The parent of a commission decides who may read it and who may
 * change it, so it is loaded before the commission is answered or written.
 */
async function loadCommissionParentBranchId(
  db: TenantDb,
  commission: { saleId: string | null; workOrderId: string | null }
): Promise<string | null> {
  if (commission.saleId) {
    const [saleRow] = await db
      .select({ branchId: sales.branchId })
      .from(sales)
      .where(eq(sales.id, commission.saleId))
      .limit(1)
    return saleRow?.branchId ?? null
  }

  if (commission.workOrderId) {
    const [workOrderRow] = await db
      .select({ branchId: workOrders.branchId })
      .from(workOrders)
      .where(eq(workOrders.id, commission.workOrderId))
      .limit(1)
    return workOrderRow?.branchId ?? null
  }

  return null
}

// GET single commission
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

    // The legacy engine of the commissions belongs to the companies that do
    // not run the engine of the salon: a salon gets 404 and never learns that
    // the route exists.
    const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
    if (businessRefusal) return businessRefusal

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const [commission] = await db
        .select({
          id: commissions.id,
          tenantId: commissions.tenantId,
          userId: commissions.userId,
          saleId: commissions.saleId,
          workOrderId: commissions.workOrderId,
          itemName: commissions.itemName,
          amount: commissions.amount,
          rate: commissions.rate,
          rateType: commissions.rateType,
          commissionAmount: commissions.commissionAmount,
          status: commissions.status,
          payoutId: commissions.payoutId,
          approvedBy: commissions.approvedBy,
          approvedAt: commissions.approvedAt,
          createdAt: commissions.createdAt,
          userName: users.fullName,
          saleInvoiceNo: sales.invoiceNo,
          workOrderNo: workOrders.orderNo,
        })
        .from(commissions)
        .leftJoin(users, eq(commissions.userId, users.id))
        .leftJoin(sales, eq(commissions.saleId, sales.id))
        .leftJoin(workOrders, eq(commissions.workOrderId, workOrders.id))
        .where(eq(commissions.id, id))

      if (!commission) {
        return NextResponse.json({ error: 'Commission not found' }, { status: 404 })
      }

      // Station 1.9b: the commission is a child of the sale or of the work
      // order it was earned on. A commission of a branch outside the scope of
      // the person is answered like a commission that does not exist (P).
      const parentBranchId = await loadCommissionParentBranchId(db, commission)
      if (!visibleRow(scopeOf(session), { branchId: parentBranchId })) {
        return NextResponse.json({ error: 'Commission not found' }, { status: 404 })
      }

      return NextResponse.json(commission)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commissions/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch commission' }, { status: 500 })
  }
}

// PUT update commission status (approve/cancel)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    // The legacy engine of the commissions belongs to the companies that do
    // not run the engine of the salon: a salon gets 404 and never learns that
    // the route exists.
    const businessRefusal = requireNonSalonBusinessType(session!.user.businessType)
    if (businessRefusal) return businessRefusal

    const userId = await resolveUserIdRequired(session!)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateCommissionSchema)
    if (!parsed.success) return parsed.response
    const { status } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 4.6: EVERY write of the legacy engine takes the advisory
      // lock of the cutover BEFORE it reads the row it changes, the SAME
      // lock the cutover of the company to the salon takes around its count
      // and its switch, so the two cannot interleave: the cutover either
      // sees the row the writer wrote and refuses, or it refuses nothing
      // and the company has not become a salon yet.
      //
      // The approval of a commission creates an open row of the legacy
      // engine (a commission that is approved and that no payout took) and
      // the void of a commission closes one, so BOTH take the lock.
      //
      // The lock is taken first and the business type of the company is read
      // AFTER it, from the database: the value of the session is never the
      // authority, because a session that was opened before the cutover
      // still carries the business type the company had before it.
      await lockAndAssertLegacyEngine(db, session!.user.tenantId)

      // Get current commission
      const existingCommission = await db.query.commissions.findFirst({
        where: eq(commissions.id, id),
      })

      if (!existingCommission) {
        return NextResponse.json({ error: 'Commission not found' }, { status: 404 })
      }

      // Station 1.9b: the commission is a child of the sale or of the work
      // order it was earned on. A parent that is missing is answered with the
      // 404 of a missing row, a parent outside the scope with a 403 (P).
      const scope = scopeOf(session!)
      const parentBranchId = await loadCommissionParentBranchId(db, existingCommission)
      const parentRow: { branchId: string | null } | null =
        parentBranchId === null ? null : { branchId: parentBranchId }
      if (parentRow) {
        assertRowFoundInScope(scope, parentRow)
      } else if (scope.mode !== 'company') {
        // The parent is not visible: on a table with branch RLS a row of
        // another branch is hidden exactly like a missing row, so the answer
        // is the 404 of a missing parent. A commission without a parent
        // belongs to no branch at all and is refused the same way.
        const hiddenParent: { branchId: string | null } | null = null
        assertRowFoundInScope(scope, hiddenParent)
      }

      // Validate status transitions
      if (existingCommission.status === 'paid') {
        return NextResponse.json({
          error: 'Cannot modify a paid commission'
        }, { status: 400 })
      }

      if (existingCommission.status === 'cancelled') {
        return NextResponse.json({
          error: 'Cannot modify a cancelled commission'
        }, { status: 400 })
      }

      if (existingCommission.payoutId) {
        return NextResponse.json({
          error: 'Cannot modify a commission that is part of a payout'
        }, { status: 400 })
      }

      // Build update data
      const updateData: Partial<typeof commissions.$inferInsert> = {
        status,
      }

      if (status === 'approved') {
        updateData.approvedBy = userId
        updateData.approvedAt = new Date()
      }

      const [updated] = await db.update(commissions)
        .set(updateData)
        .where(eq(commissions.id, id))
        .returning()

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'commission', 'updated', id)

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 4.6: the refusal of the legacy engine (the company is a salon
    // when the lock is taken) is a 404 and not a server fault.
    const legacyRefusal = legacyEngineRefusalResponse(error)
    if (legacyRefusal) return legacyRefusal

    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/commissions/[id]', error)
    return NextResponse.json({ error: 'Failed to update commission' }, { status: 500 })
  }
}
