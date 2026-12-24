import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { salarySlips, tenants } from '@/lib/db/schema'
import { eq, and, desc, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission } from '@/lib/auth/roles'
import { validateSearchParams } from '@/lib/validation/helpers'
import { mySalarySlipsListSchema } from '@/lib/validation/schemas/hr'
import {
  authorizeOwnSalarySlipRead,
  buildMySalarySlipListItem,
} from '@/lib/payroll/payslip'
import { withPrivateNoStore } from '@/lib/payroll/transaction'

// GET current user's salary slips
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'viewOwnPaySlips')
    if (permError) return withPrivateNoStore(permError)

    const parsed = validateSearchParams(request, mySalarySlipsListSchema)
    if (!parsed.success) return withPrivateNoStore(parsed.response)
    const { page, pageSize, year } = parsed.data

    return await withTenant(session, async (db) => {
      const auth = await authorizeOwnSalarySlipRead(db, session)
      if (!auth.ok) return auth.response

      const tenantId = session.user.tenantId
      const conditions = [
        eq(salarySlips.tenantId, tenantId),
        eq(salarySlips.userId, auth.actor.id),
        eq(salarySlips.status, 'submitted'),
      ]
      if (year) conditions.push(eq(salarySlips.payrollYear, year))
      const whereClause = and(...conditions)

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(salarySlips)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const rows = await db
        .select({
          id: salarySlips.id,
          slipNo: salarySlips.slipNo,
          employeeName: salarySlips.employeeName,
          payrollMonth: salarySlips.payrollMonth,
          payrollYear: salarySlips.payrollYear,
          startDate: salarySlips.startDate,
          endDate: salarySlips.endDate,
          totalWorkingDays: salarySlips.totalWorkingDays,
          paymentDays: salarySlips.paymentDays,
          baseSalary: salarySlips.baseSalary,
          grossPay: salarySlips.grossPay,
          totalDeductions: salarySlips.totalDeductions,
          totalEmployerContributions: salarySlips.totalEmployerContributions,
          netPay: salarySlips.netPay,
          commissionAmount: salarySlips.commissionAmount,
          advanceDeduction: salarySlips.advanceDeduction,
          paidAt: salarySlips.paidAt,
          evidence: salarySlips.evidence,
        })
        .from(salarySlips)
        .where(whereClause)
        .orderBy(desc(salarySlips.payrollYear), desc(salarySlips.payrollMonth))
        .limit(pageSize)
        .offset(offset)

      const [tenant] = await db
        .select({ name: tenants.name, currency: tenants.currency })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1)
      const tenantSource = tenant ?? { name: '', currency: 'KWD' }

      return withPrivateNoStore(
        NextResponse.json({
          data: rows.map((row) => buildMySalarySlipListItem(row, tenantSource)),
          pagination: { page, pageSize, total, totalPages },
        }),
      )
    })
  } catch (error) {
    logError('api/my/salary-slips', error)
    return withPrivateNoStore(
      NextResponse.json({ error: 'Failed to fetch salary slips' }, { status: 500 }),
    )
  }
}
