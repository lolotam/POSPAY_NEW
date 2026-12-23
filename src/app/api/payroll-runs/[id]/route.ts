import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { payrollRuns, salarySlips } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { authorizeSalonPayrollRead, redactSlipEvidenceForViewer } from '@/lib/payroll/draft'
import { withPrivateNoStore } from '@/lib/payroll/transaction'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
    const { id } = paramsParsed.data
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'viewPayroll')
    if (permError) return withPrivateNoStore(permError)

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const tenantId = session.user.tenantId

      const auth = await authorizeSalonPayrollRead(db, session)
      if (!auth.ok) return auth.response
      const { isSalon, canProcess } = auth

      const run = await db.query.payrollRuns.findFirst({
        where: and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, id)),
      })

      if (!run) {
        return withPrivateNoStore(NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }))
      }

      // Get associated salary slips
      const slips = await db.query.salarySlips.findMany({
        where: and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.payrollRunId, id)),
        orderBy: (s, { asc }) => [asc(s.employeeName)],
      })

      // Only a processor may see the actionable evidence of a salon slip; a
      // viewer sees the totals and the lines, never the review choices.
      const visibleSlips = isSalon
        ? slips.map((slip) => ({ ...slip, evidence: redactSlipEvidenceForViewer(slip.evidence, canProcess) }))
        : slips

      return withPrivateNoStore(NextResponse.json({ ...run, salarySlips: visibleSlips }))
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/payroll-runs/[id]', error)
    return withPrivateNoStore(NextResponse.json({ error: 'Failed to fetch payroll run' }, { status: 500 }))
  }
}
