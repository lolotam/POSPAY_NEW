import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { lockLegacyCommissionCutover } from '@/lib/commissions/legacy-cutover'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { payrollRuns, salarySlips, accountingSettings, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { createGLEntries, type GLEntryInput } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { processSalonPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { AbortWrite, parseIdempotencyKey } from '@/lib/idempotency/server'
import { broadcastPayrollIds, processSalonPayrollRunInTx } from '@/lib/payroll/process'
import {
  requireFreshPayrollAuthorityWithScope,
  withPrivateNoStore,
  type PostCommit,
} from '@/lib/payroll/transaction'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

interface LegacyProcessBroadcast {
  runId: string
  slipIds: string[]
}

interface ProcessRouteOutcome {
  response: NextResponse
  salonPostCommit?: PostCommit
  legacyBroadcast?: LegacyProcessBroadcast
}

async function runLegacyProcessPayrollRunInTx(
  db: TenantDb,
  session: TenantSessionContext,
  id: string,
): Promise<{ response: NextResponse; broadcast: LegacyProcessBroadcast | null }> {
  // Lock the payroll run with FOR UPDATE to prevent concurrent double-processing
  const [run] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, id)))
    .for('update')

  if (!run) {
    return {
      response: NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }),
      broadcast: null,
    }
  }

  if (run.reviewVersion !== null) {
    return {
      response: NextResponse.json(
        { error: 'Salon payroll runs require the salon payroll workflow', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
        { status: 409 },
      ),
      broadcast: null,
    }
  }

  // Check status AFTER acquiring lock to prevent race conditions
  if (run.status !== 'draft') {
    return {
      response: NextResponse.json({ error: 'Only draft payroll runs can be processed' }, { status: 400 }),
      broadcast: null,
    }
  }

  // Submit all draft salary slips in this run
  const slips = await db.query.salarySlips.findMany({
    where: and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.payrollRunId, id)),
  })

  const slipIdsToBroadcast: string[] = []
  let submittedCount = 0
  for (const slip of slips) {
    if (slip.status === 'draft') {
      await db
        .update(salarySlips)
        .set({
          status: 'submitted',
          submittedAt: new Date(),
          submittedBy: session.user.id,
          updatedAt: new Date(),
        })
        .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, slip.id)))
      submittedCount++
      slipIdsToBroadcast.push(slip.id)
    }
  }

  // Create consolidated GL journal entry for the entire payroll run
  const [settings] = await db
    .select()
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, session.user.tenantId))
    .limit(1)

  if (settings?.defaultSalaryExpenseAccountId && settings?.defaultSalaryPayableAccountId) {
    const postingDate = new Date().toISOString().split('T')[0]
    const glEntries: GLEntryInput[] = []

    // DEBIT: Salary Expense for total gross pay
    if (run.totalGrossPay && Number(run.totalGrossPay) > 0) {
      glEntries.push({
        accountId: settings.defaultSalaryExpenseAccountId,
        debit: Number(run.totalGrossPay),
        credit: 0,
        remarks: `Payroll run ${run.runNo} - Gross salary expense`,
      })
    }

    // DEBIT: Employer Contribution Expense
    if (run.totalEmployerContributions && Number(run.totalEmployerContributions) > 0 && settings.defaultEmployerContributionAccountId) {
      glEntries.push({
        accountId: settings.defaultEmployerContributionAccountId,
        debit: Number(run.totalEmployerContributions),
        credit: 0,
        remarks: `Payroll run ${run.runNo} - Employer contributions`,
      })
    }

    // CREDIT: Salary Payable for total net pay
    if (run.totalNetPay && Number(run.totalNetPay) > 0) {
      glEntries.push({
        accountId: settings.defaultSalaryPayableAccountId,
        debit: 0,
        credit: Number(run.totalNetPay),
        remarks: `Payroll run ${run.runNo} - Net salary payable`,
      })
    }

    // Separate advance deductions from statutory deductions
    const totalAdvanceDeductions = slips.reduce(
      (sum, s) => sum + Number(s.advanceDeduction || 0), 0
    )
    const pureDeductions = Number(run.totalDeductions || 0) - totalAdvanceDeductions

    // CREDIT: Statutory Contributions Payable (excludes advance recovery)
    const statutoryPayable = pureDeductions + Number(run.totalEmployerContributions || 0)
    if (statutoryPayable > 0 && settings.defaultStatutoryPayableAccountId) {
      glEntries.push({
        accountId: settings.defaultStatutoryPayableAccountId,
        debit: 0,
        credit: statutoryPayable,
        remarks: `Payroll run ${run.runNo} - Statutory contributions payable`,
      })
    }

    // CREDIT: Employee Advance Account (advance recovery reduces the receivable)
    if (totalAdvanceDeductions > 0) {
      const advanceAccountId = settings.defaultEmployeeAdvanceAccountId || settings.defaultStatutoryPayableAccountId
      if (advanceAccountId) {
        glEntries.push({
          accountId: advanceAccountId,
          debit: 0,
          credit: totalAdvanceDeductions,
          remarks: `Payroll run ${run.runNo} - Advance recovery`,
        })
      }
    }

    // Only create GL entries if we have a balanced set
    if (glEntries.length > 0) {
      await createGLEntries(db, {
        tenantId: session.user.tenantId,
        postingDate,
        voucherType: 'payroll_run',
        voucherId: run.id,
        voucherNumber: run.runNo,
        fiscalYearId: settings.currentFiscalYearId || null,
        entries: glEntries,
      })
    }
  }

  // Mark run as completed — all operations succeeded atomically
  const [updated] = await db
    .update(payrollRuns)
    .set({
      status: 'completed',
      processedAt: new Date(),
      processedBy: session.user.id,
      updatedAt: new Date(),
    })
    .where(and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, id)))
    .returning()

  return {
    response: NextResponse.json({ ...updated, submittedSlips: submittedCount }),
    broadcast: { runId: id, slipIds: slipIdsToBroadcast },
  }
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

    const outcome = await withTenantTransaction(session, async (db): Promise<ProcessRouteOutcome> => {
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
        const legacy = await runLegacyProcessPayrollRunInTx(db, session, id)
        return {
          response: legacy.response,
          legacyBroadcast: legacy.broadcast ?? undefined,
        }
      }
      if (tenant.status !== 'active') {
        return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }

      const { actor, scope } = await requireFreshPayrollAuthorityWithScope(db, session)

      const [run] = await db
        .select({ id: payrollRuns.id, reviewVersion: payrollRuns.reviewVersion })
        .from(payrollRuns)
        .where(and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, id)))
        .limit(1)
      if (!run) {
        return { response: NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }) }
      }
      if (run.reviewVersion === null) {
        return {
          response: NextResponse.json(
            {
              error: 'Salon payroll runs require the salon payroll workflow',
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

      const result = await processSalonPayrollRunInTx(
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
      for (const slipId of outcome.legacyBroadcast.slipIds) {
        logAndBroadcast(session.user.tenantId, 'salary-slip', 'updated', slipId)
      }
      logAndBroadcast(session.user.tenantId, 'payroll-run', 'updated', outcome.legacyBroadcast.runId)
    }
    return withPrivateNoStore(outcome.response)
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/payroll-runs/[id]/process', error)
    return withPrivateNoStore(
      NextResponse.json({ error: 'Failed to process payroll run' }, { status: 500 }),
    )
  }
}
