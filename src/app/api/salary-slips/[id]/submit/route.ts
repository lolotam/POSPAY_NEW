import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { lockLegacyCommissionCutover } from '@/lib/commissions/legacy-cutover'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { salarySlips, accountingSettings, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { createGLEntries, type GLEntryInput } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { processSalonPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { AbortWrite, parseIdempotencyKey } from '@/lib/idempotency/server'
import { broadcastPayrollIds, submitSalonSalarySlipInTx } from '@/lib/payroll/process'
import {
  requireFreshPayrollAuthorityWithScope,
  withPrivateNoStore,
  type PostCommit,
} from '@/lib/payroll/transaction'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

interface LegacySubmitBroadcast {
  slipId: string
}

interface SubmitRouteOutcome {
  response: NextResponse
  salonPostCommit?: PostCommit
  legacyBroadcast?: LegacySubmitBroadcast
}

async function runLegacySubmitSalarySlipInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  id: string,
): Promise<NextResponse> {
  const tenantId = session.user.tenantId

  // Lock the salary slip with FOR UPDATE to prevent concurrent double-submission
  const [slip] = await tx
    .select()
    .from(salarySlips)
    .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)))
    .for('update')

  if (!slip) throw new Error('NOT_FOUND')
  if (slip.evidence !== null) throw new Error('SALON_PAYROLL_WORKFLOW_REQUIRED')
  // Check status AFTER acquiring lock to prevent race conditions
  if (slip.status !== 'draft') throw new Error('INVALID_STATUS')

  // Load accounting settings for default accounts
  const [settings] = await tx
    .select()
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .limit(1)

  const grossPay = Number(slip.grossPay || 0)
  const netPay = Number(slip.netPay || 0)
  const totalDeductions = Number(slip.totalDeductions || 0)
  const totalEmployerContributions = Number(slip.totalEmployerContributions || 0)

  // Create GL entries if accounting settings are configured
  if (settings?.defaultSalaryExpenseAccountId && settings?.defaultSalaryPayableAccountId) {
    const glEntries: GLEntryInput[] = []
    const postingDate = new Date().toISOString().split('T')[0]

    // DEBIT: Salary Expense account for gross pay
    if (grossPay > 0) {
      glEntries.push({
        accountId: settings.defaultSalaryExpenseAccountId,
        debit: grossPay,
        credit: 0,
        partyType: 'employee',
        partyId: slip.userId,
        remarks: `Salary expense for ${slip.slipNo}`,
      })
    }

    // DEBIT: Employer Contribution Expense for employer statutory contributions
    if (totalEmployerContributions > 0 && settings.defaultEmployerContributionAccountId) {
      glEntries.push({
        accountId: settings.defaultEmployerContributionAccountId,
        debit: totalEmployerContributions,
        credit: 0,
        partyType: 'employee',
        partyId: slip.userId,
        remarks: `Employer contributions for ${slip.slipNo}`,
      })
    }

    // CREDIT: Salary Payable for net pay (what employee receives)
    if (netPay > 0) {
      glEntries.push({
        accountId: settings.defaultSalaryPayableAccountId,
        debit: 0,
        credit: netPay,
        partyType: 'employee',
        partyId: slip.userId,
        remarks: `Net salary payable for ${slip.slipNo}`,
      })
    }

    // CREDIT: Statutory Contributions Payable for employee deductions + employer contributions
    const statutoryPayable = totalDeductions + totalEmployerContributions
    if (statutoryPayable > 0 && settings.defaultStatutoryPayableAccountId) {
      glEntries.push({
        accountId: settings.defaultStatutoryPayableAccountId,
        debit: 0,
        credit: statutoryPayable,
        remarks: `Statutory contributions for ${slip.slipNo}`,
      })
    }

    // Only post if we have balanced entries
    if (glEntries.length > 0) {
      await createGLEntries(tx, {
        tenantId,
        postingDate,
        voucherType: 'salary_slip',
        voucherId: slip.id,
        voucherNumber: slip.slipNo,
        fiscalYearId: settings.currentFiscalYearId || null,
        entries: glEntries,
      })
    }
  }

  // Update salary slip status
  const [updated] = await tx
    .update(salarySlips)
    .set({
      status: 'submitted',
      submittedAt: new Date(),
      submittedBy: session.user.id,
      updatedAt: new Date(),
    })
    .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)))
    .returning()

  return NextResponse.json(updated)
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return withPrivateNoStore(permError)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
    const id = paramsParsed.data.id.toLowerCase()

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return withPrivateNoStore(quotaError)

    const outcome = await withTenantTransaction(session, async (db): Promise<SubmitRouteOutcome> => {
      // The period barrier is the first statement of every payroll write.
      await lockPayrollPeriods(db, session.user.tenantId)
      // The cutover takes the same tenants row this route reads; taking its
      // advisory lock right after the period barrier keeps one lock order.
      await lockLegacyCommissionCutover(db, session.user.tenantId)
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // The stored tenant row decides the flow: a stale session business type never
      // does (the salon gate below runs on the database, not on the session).
      const [tenant] = await db
        .select({ businessType: tenants.businessType, status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('share')
        .limit(1)
      if (!tenant) {
        return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }
      if (tenant.businessType !== 'salon') {
        const response = await runLegacySubmitSalarySlipInTx(db, session, id)
        return {
          response,
          legacyBroadcast: { slipId: id },
        }
      }
      if (tenant.status !== 'active') {
        return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }

      const { actor, scope } = await requireFreshPayrollAuthorityWithScope(db, session)

      const [slip] = await db
        .select({ id: salarySlips.id, evidence: salarySlips.evidence })
        .from(salarySlips)
        .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)))
        .limit(1)
      if (!slip) {
        return { response: NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }) }
      }
      if (slip.evidence === null) {
        return {
          response: NextResponse.json(
            {
              error: 'Salon salary slips require the salon payroll workflow',
              code: 'SALON_PAYROLL_WORKFLOW_REQUIRED',
            },
            { status: 409 },
          ),
        }
      }

      const keyResult = parseIdempotencyKey(request)
      if ('error' in keyResult) return { response: keyResult.error }
      if (keyResult.key === null) {
        return {
          response: NextResponse.json({ error: 'Idempotency-Key header is required' }, { status: 400 }),
        }
      }
      const parsed = await validateBody(request, processSalonPayrollRunSchema, { strictBody: true })
      if (!parsed.success) return { response: parsed.response }

      const result = await submitSalonSalarySlipInTx(
        db,
        session,
        scope,
        actor,
        keyResult.key,
        id,
        parsed.data,
      )
      return {
        response: result.response,
        salonPostCommit:
          !result.replayed && result.response.ok && result.postCommit
            ? result.postCommit
            : undefined,
      }
    })

    if (outcome.salonPostCommit) {
      broadcastPayrollIds(session.user.tenantId, outcome.salonPostCommit)
    }
    if (outcome.legacyBroadcast) {
      logAndBroadcast(session.user.tenantId, 'salary-slip', 'updated', outcome.legacyBroadcast.slipId)
      logAndBroadcast(session.user.tenantId, 'gl-entry', 'created', outcome.legacyBroadcast.slipId)
    }
    return withPrivateNoStore(outcome.response)
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    const err = error as Error
    if (err?.message === 'NOT_FOUND') {
      return withPrivateNoStore(NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }))
    }
    if (err?.message === 'INVALID_STATUS') {
      return withPrivateNoStore(
        NextResponse.json({ error: 'Only draft slips can be submitted' }, { status: 400 }),
      )
    }
    if (err?.message === 'SALON_PAYROLL_WORKFLOW_REQUIRED') {
      return withPrivateNoStore(
        NextResponse.json(
          { error: 'Salon salary slips require the salon payroll workflow', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
          { status: 409 },
        ),
      )
    }
    logError('api/salary-slips/[id]/submit', error)
    return withPrivateNoStore(
      NextResponse.json({ error: 'Failed to submit salary slip' }, { status: 500 }),
    )
  }
}
