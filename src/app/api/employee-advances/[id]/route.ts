import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { employeeAdvances, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateEmployeeAdvanceSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { mulDivMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'approveAdvances')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const advance = await db.query.employeeAdvances.findFirst({
        where: eq(employeeAdvances.id, id),
        with: {
          employeeProfile: { with: { user: { columns: { id: true, fullName: true, email: true, role: true } } } },
          recoveryRecords: true,
        },
      })

      if (!advance) {
        return NextResponse.json({ error: 'Employee advance not found' }, { status: 404 })
      }

      return NextResponse.json(advance)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/employee-advances/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch employee advance' }, { status: 500 })
  }
}

export async function PUT(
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

    const { value: result, effects } = await withDeferredEffects(() => withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateEmployeeAdvanceSchema)
      if (!parsed.success) return parsed.response
      const { requestedAmount, recoveryMethod, recoveryInstallments, purpose, reason, notes: advNotes } = parsed.data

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

      // Lock the advance row FOR UPDATE so an edit serializes with a
      // concurrent approval, edit or cancellation of the same document. Both
      // predicates are bound to the session tenant.
      const [existing] = await db
        .select()
        .from(employeeAdvances)
        .where(and(eq(employeeAdvances.tenantId, tenantId), eq(employeeAdvances.id, id)))
        .for('update')

      if (!existing) {
        return NextResponse.json({ error: 'Employee advance not found' }, { status: 404 })
      }

      if (existing.status !== 'draft' && existing.status !== 'pending_approval') {
        return NextResponse.json({ error: 'Only draft or pending advances can be edited' }, { status: 400 })
      }

      const currency = await getTenantCurrency(db, tenantId)

      const updateData: Record<string, unknown> = { updatedAt: new Date() }
      if (requestedAmount !== undefined) {
        updateData.requestedAmount = toDbAmount(toAmountText(requestedAmount), currency, { integerDigits: 11 })
      }
      if (recoveryMethod !== undefined) updateData.recoveryMethod = recoveryMethod
      if (recoveryInstallments !== undefined) {
        updateData.recoveryInstallments = recoveryInstallments
        const amtText = requestedAmount !== undefined ? toAmountText(requestedAmount) : existing.requestedAmount
        updateData.recoveryAmountPerInstallment = toDbAmount(
          mulDivMoney(amtText, '1', String(recoveryInstallments), currency),
          currency,
          { integerDigits: 11 },
        )
      }
      if (purpose !== undefined) updateData.purpose = purpose
      if (reason !== undefined) updateData.reason = reason
      if (advNotes !== undefined) updateData.notes = advNotes

      const [updated] = await db
        .update(employeeAdvances)
        .set(updateData)
        .where(and(eq(employeeAdvances.tenantId, tenantId), eq(employeeAdvances.id, id)))
        .returning()

      // Inside the effect scope the broadcast waits for the commit of the
      // transaction: a failed commit must not announce an edit.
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

    logError('api/employee-advances/[id]', error)
    return NextResponse.json({ error: 'Failed to update employee advance' }, { status: 500 })
  }
}
