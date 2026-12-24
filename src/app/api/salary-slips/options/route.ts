import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { employeeProfiles, users } from '@/lib/db/schema'
import { and, asc, eq } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { AbortWrite } from '@/lib/idempotency/server'
import { requireFreshPayrollAuthorityWithScope, withPrivateNoStore } from '@/lib/payroll/transaction'
import { logError } from '@/lib/ai/error-logger'

export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return withPrivateNoStore(permError)

    return await withTenant(session, async (db) => {
      const tenantId = session.user.tenantId
      requireCompanyScreen(scopeOf(session))
      await requireFreshPayrollAuthorityWithScope(db, session)

      // Minimal picker columns only: no salary, bank, tax or contact fields.
      const rows = await db
        .select({
          id: employeeProfiles.id,
          fullName: users.fullName,
          employmentType: employeeProfiles.employmentType,
          department: employeeProfiles.department,
          employmentStatus: employeeProfiles.employmentStatus,
          salaryFrequency: employeeProfiles.salaryFrequency,
        })
        .from(employeeProfiles)
        .innerJoin(users, and(eq(users.tenantId, tenantId), eq(users.id, employeeProfiles.userId)))
        .where(and(
          eq(employeeProfiles.tenantId, tenantId),
          eq(users.tenantId, tenantId),
          eq(users.isActive, true),
          eq(employeeProfiles.employmentStatus, 'active'),
          eq(employeeProfiles.salaryFrequency, 'monthly'),
        ))
        .orderBy(asc(users.fullName), asc(employeeProfiles.id))

      return withPrivateNoStore(NextResponse.json(rows))
    })
  } catch (error) {
    if (error instanceof AbortWrite) return withPrivateNoStore(error.response)
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/salary-slips/options', error)
    return withPrivateNoStore(NextResponse.json({ error: 'Failed to fetch payroll staff options' }, { status: 500 }))
  }
}
