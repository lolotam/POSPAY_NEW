import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenantTransaction } from '@/lib/db'
import { employeeAdvances, accountingSettings, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { createGLEntries, type GLEntryInput } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { disburseAdvanceSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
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

    const permError = requirePermission(session, 'disburseAdvances')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const tenantId = session.user.tenantId

    const { value: result, effects } = await withDeferredEffects(() => withTenantTransaction(session, async (tx) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, disburseAdvanceSchema)
      if (!parsed.success) return parsed.response
      const { disbursementMethod, disbursementReference } = parsed.data

      // Station 0189: lock tenants FOR KEY SHARE before employee_advances
      // (FOR UPDATE) and createGLEntries (tenant_usage, slot 12), matching
      // company deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Lock the advance row FOR UPDATE so disbursement serializes with a
      // concurrent disbursement or cancellation of the same document. Both
      // predicates are bound to the session tenant.
      const [advance] = await tx
        .select()
        .from(employeeAdvances)
        .where(and(eq(employeeAdvances.tenantId, tenantId), eq(employeeAdvances.id, id)))
        .for('update')

      if (!advance) throw new Error('NOT_FOUND')
      if (advance.status !== 'approved') throw new Error('INVALID_STATUS')

      const disbursedAmount = advance.approvedAmount || advance.requestedAmount

      // Load accounting settings for default accounts
      const [settings] = await tx
        .select()
        .from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId))
        .limit(1)

      // Create GL entries if accounting settings are configured
      if (settings?.defaultEmployeeAdvanceAccountId && settings?.defaultCashAccountId) {
        const postingDate = new Date().toISOString().split('T')[0]
        const glEntries: GLEntryInput[] = [
          // DEBIT: Employee Advances (current asset) - money owed by employee
          {
            accountId: settings.defaultEmployeeAdvanceAccountId,
            debit: disbursedAmount,
            credit: '0',
            partyType: 'employee',
            partyId: advance.userId,
            remarks: `Advance disbursed: ${advance.advanceNo}`,
          },
          // CREDIT: Cash/Bank - money paid out
          {
            accountId: disbursementMethod === 'bank_transfer' && settings.defaultBankAccountId
              ? settings.defaultBankAccountId
              : settings.defaultCashAccountId,
            debit: '0',
            credit: disbursedAmount,
            remarks: `Advance payment: ${advance.advanceNo}`,
          },
        ]

        await createGLEntries(tx, {
          tenantId,
          postingDate,
          voucherType: 'employee_advance',
          voucherId: advance.id,
          voucherNumber: advance.advanceNo,
          fiscalYearId: settings.currentFiscalYearId || null,
          entries: glEntries,
        })
      }

      // Update advance status
      const [updated] = await tx
        .update(employeeAdvances)
        .set({
          status: 'disbursed',
          disbursedAmount,
          balanceAmount: disbursedAmount,
          disbursedAt: new Date(),
          disbursedBy: session.user.id,
          disbursementMethod: disbursementMethod || null,
          disbursementReference: disbursementReference || null,
          updatedAt: new Date(),
        })
        .where(and(eq(employeeAdvances.tenantId, tenantId), eq(employeeAdvances.id, id)))
        .returning()

      return updated
    }))

    if (result instanceof NextResponse) return result
    // The ledger's broadcasts and activity rows waited for the commit; release
    // them before the advance's own broadcast.
    flushEffects(effects)
    logAndBroadcast(tenantId, 'employee-advance', 'updated', result.id)
    logAndBroadcast(tenantId, 'gl-entry', 'created', result.id)

    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const err = error as Error
    if (err?.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Employee advance not found' }, { status: 404 })
    }
    if (err?.message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Only approved advances can be disbursed' }, { status: 400 })
    }
    logError('api/employee-advances/[id]/disburse', error)
    return NextResponse.json({ error: 'Failed to disburse employee advance' }, { status: 500 })
  }
}
