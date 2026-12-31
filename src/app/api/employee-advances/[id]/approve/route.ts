import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { employeeAdvances, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { approveAdvanceSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { mulDivMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'approveAdvances')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const { value: result, effects } = await withDeferredEffects(() => withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, approveAdvanceSchema)
      if (!parsed.success) return parsed.response
      const { approvedAmount, approvalNotes } = parsed.data

      const tenantId = session.user.tenantId

      // Station 0189: lock tenants FOR KEY SHARE before employee_advances
      // (FOR UPDATE), matching company deletion (tenants FOR UPDATE -> child
      // tables).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Lock the advance row FOR UPDATE so approval serializes with a
      // concurrent approval, edit or cancellation of the same document. Both
      // predicates are bound to the session tenant.
      const [advance] = await db
        .select()
        .from(employeeAdvances)
        .where(and(eq(employeeAdvances.tenantId, tenantId), eq(employeeAdvances.id, id)))
        .for('update')

      if (!advance) {
        return NextResponse.json({ error: 'Employee advance not found' }, { status: 404 })
      }

      if (advance.status !== 'draft' && advance.status !== 'pending_approval') {
        return NextResponse.json({ error: 'Advance cannot be approved in current status' }, { status: 400 })
      }

      const currency = await getTenantCurrency(db, tenantId)
      const approvedText = approvedAmount != null ? toAmountText(approvedAmount) : advance.requestedAmount
      const installments = advance.recoveryInstallments || 1
      const installmentAmount = mulDivMoney(approvedText, '1', String(installments), currency)

      const [updated] = await db
        .update(employeeAdvances)
        .set({
          status: 'approved',
          approvedAmount: toDbAmount(approvedText, currency, { integerDigits: 11 }),
          recoveryAmountPerInstallment: toDbAmount(installmentAmount, currency, { integerDigits: 11 }),
          approvedAt: new Date(),
          approvedBy: session.user.id,
          approvalNotes: approvalNotes || null,
          updatedAt: new Date(),
        })
        .where(and(eq(employeeAdvances.tenantId, tenantId), eq(employeeAdvances.id, id)))
        .returning()

      // Inside the effect scope the broadcast waits for the commit of the
      // transaction: a failed commit must not announce an approval.
      if (updated) {
        logAndBroadcast(tenantId, 'employee-advance', 'updated', id)
      }

      return NextResponse.json(updated)
    }))

    flushEffects(effects)
    return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/employee-advances/[id]/approve', error)
    return NextResponse.json({ error: 'Failed to approve employee advance' }, { status: 500 })
  }
}
