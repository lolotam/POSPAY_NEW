import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { payrollRuns, salarySlips } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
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

    const permError = requirePermission(session, 'viewPayroll')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const run = await db.query.payrollRuns.findFirst({
        where: eq(payrollRuns.id, id),
      })

      if (!run) {
        return NextResponse.json({ error: 'Payroll run not found' }, { status: 404 })
      }

      // Get associated salary slips
      const slips = await db.query.salarySlips.findMany({
        where: eq(salarySlips.payrollRunId, id),
        orderBy: (s, { asc }) => [asc(s.employeeName)],
      })

      return NextResponse.json({ ...run, salarySlips: slips }, { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/payroll-runs/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch payroll run' }, { status: 500 })
  }
}
