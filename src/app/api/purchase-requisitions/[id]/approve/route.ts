import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { purchaseRequisitions } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { approveRequisitionSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// POST - Approve requisition (pending_approval -> approved)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, disposition C: the purchase requisition family has no
      // branch link (OD-3), so this screen is reserved for company-wide users.
      // The check runs before any read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      // Body is optional for approval - parse if present
      let body: { approvalNotes?: string } = {}
      try {
        const parsed = await validateBody(request, approveRequisitionSchema)
        if (!parsed.success) return { error: parsed.response }
        body = parsed.data ?? {}
      } catch {
        // No body is fine
      }

      const permError = requirePermission(session, 'approveRequisitions')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    const [requisition] = await tx.select()
      .from(purchaseRequisitions)
      .where(eq(purchaseRequisitions.id, id))
      .for('update')

    if (!requisition) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
    if (requisition.status !== 'pending_approval') {
      return { error: NextResponse.json({ error: 'Only pending approval requisitions can be approved' }, { status: 400 }) }
    }

    const [updated] = await tx.update(purchaseRequisitions)
      .set({
        status: 'approved',
        approvedBy: session.user.id,
        approvedAt: new Date(),
        approvalNotes: body.approvalNotes || null,
        updatedAt: new Date(),
      })
      .where(eq(purchaseRequisitions.id, id))
      .returning()

    logAndBroadcast(session.user.tenantId, 'purchase-requisition', 'updated', id)
    return { data: updated }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
