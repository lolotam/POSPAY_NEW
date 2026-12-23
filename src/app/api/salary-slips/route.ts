import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { salarySlips, salarySlipComponents, employeeProfiles, tenants } from '@/lib/db/schema'
import { eq, and, sql, ilike } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { computeSalarySlip } from '@/lib/payroll/compute-salary-slip'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { salarySlipsListSchema, createSalarySlipSchema } from '@/lib/validation/schemas/hr'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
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

      const parsed = validateSearchParams(request, salarySlipsListSchema)
      if (!parsed.success) return parsed.response
      const { page, pageSize, search, month, year, status, employeeProfileId, payrollRunId } = parsed.data

      const conditions = [eq(salarySlips.tenantId, session.user.tenantId)]
      if (search) conditions.push(ilike(salarySlips.employeeName, `%${escapeLikePattern(search)}%`))
      if (month) conditions.push(eq(salarySlips.payrollMonth, month))
      if (year) conditions.push(eq(salarySlips.payrollYear, year))
      if (status) conditions.push(eq(salarySlips.status, status))
      if (employeeProfileId) conditions.push(eq(salarySlips.employeeProfileId, employeeProfileId))
      if (payrollRunId) conditions.push(eq(salarySlips.payrollRunId, payrollRunId))
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(salarySlips)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const result = await db.query.salarySlips.findMany({
        where: whereClause,
        orderBy: (s, { desc }) => [desc(s.payrollYear), desc(s.payrollMonth), desc(s.createdAt)],
        limit: pageSize,
        offset,
      })

      return NextResponse.json(
        {
          data: result,
          pagination: { page, pageSize, total, totalPages },
        },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salary-slips', error)
    return NextResponse.json({ error: 'Failed to fetch salary slips' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return permError

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    return await withTenant(session, async (db) => {
      await lockPayrollPeriods(db, session.user.tenantId)
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const [storedTenant] = await db
        .select({ businessType: tenants.businessType })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .limit(1)
      if (storedTenant?.businessType === 'salon') {
        return NextResponse.json(
          { error: 'Salon salary slips require the salon payroll workflow', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
          { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
        )
      }

      const parsed = await validateBody(request, createSalarySlipSchema)
      if (!parsed.success) return parsed.response
      const {
        employeeProfileId,
        payrollMonth,
        payrollYear,
        totalWorkingDays,
        paymentDays,
        commissionAmount,
      } = parsed.data

      // Load employee profile with user
      const profile = await db.query.employeeProfiles.findFirst({
        where: and(eq(employeeProfiles.tenantId, session.user.tenantId), eq(employeeProfiles.id, employeeProfileId)),
        with: { user: { columns: { id: true, fullName: true, email: true, role: true } } },
      })

      if (!profile) {
        return NextResponse.json({ error: 'Employee profile not found' }, { status: 404 })
      }

      // Check for duplicate slip
      const existingSlip = await db.query.salarySlips.findFirst({
        where: and(
          eq(salarySlips.tenantId, session.user.tenantId),
          eq(salarySlips.employeeProfileId, employeeProfileId),
          eq(salarySlips.payrollMonth, payrollMonth),
          eq(salarySlips.payrollYear, payrollYear),
          // Only check non-cancelled slips
        ),
      })

      if (existingSlip && existingSlip.status !== 'cancelled') {
        return NextResponse.json(
          { error: `Salary slip already exists for ${payrollMonth}/${payrollYear}` },
          { status: 400 }
        )
      }

      // Compute salary
      const computed = await computeSalarySlip(db, {
        employeeProfileId,
        payrollMonth,
        payrollYear,
        totalWorkingDays,
        paymentDays,
        commissionAmount,
        includeAdvanceRecovery: true,
      })

      const monthStr = String(payrollMonth).padStart(2, '0')
      const startDate = `${payrollYear}-${monthStr}-01`
      const endDate = new Date(payrollYear, payrollMonth, 0).toISOString().split('T')[0]

      // withTenant already runs in a transaction, so the advisory lock lasts until the insert commits
      const slipNo = await nextDocumentNumber(db, session.user.tenantId, DOCUMENT_SERIES.salarySlip, `SAL-${payrollYear}-${monthStr}-`)

      const [slip] = await db
        .insert(salarySlips)
        .values({
          tenantId: session.user.tenantId,
          slipNo,
          employeeProfileId,
          userId: profile.userId,
          employeeName: profile.user.fullName,
          payrollMonth,
          payrollYear,
          startDate,
          endDate,
          totalWorkingDays: String(totalWorkingDays),
          paymentDays: String(paymentDays),
          baseSalary: String(computed.baseSalary),
          grossPay: String(computed.grossPay),
          totalDeductions: String(computed.totalDeductions),
          totalEmployerContributions: String(computed.totalEmployerContributions),
          netPay: String(computed.netPay),
          commissionAmount: String(computed.commissionAmount),
          advanceDeduction: String(computed.advanceDeduction),
          salaryStructureId: computed.salaryStructureId,
          salaryStructureName: computed.salaryStructureName,
          status: 'draft',
          createdBy: session.user.id,
        })
        .returning()

      // Create slip components
      if (computed.components.length > 0) {
        await db.insert(salarySlipComponents).values(
          computed.components.map((c) => ({
            tenantId: session.user.tenantId,
            salarySlipId: slip.id,
            componentId: c.componentId,
            componentName: c.componentName,
            componentType: c.componentType,
            abbreviation: c.abbreviation,
            formulaUsed: c.formulaUsed,
            amount: String(c.amount),
            isStatutory: c.isStatutory,
            doNotIncludeInTotal: c.doNotIncludeInTotal,
            isPayableByEmployer: c.isPayableByEmployer,
            sortOrder: c.sortOrder,
          }))
        )
      }

      // Fetch complete slip
      const result = await db.query.salarySlips.findFirst({
        where: and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, slip.id)),
        with: { components: true },
      })

      logAndBroadcast(session.user.tenantId, 'salary-slip', 'created', slip.id)

      // Without a structure only commission reaches gross, so tell the caller the slip is probably incomplete
      const warnings: string[] = []
      if (computed.salaryStructureId === null) {
        warnings.push(`${profile.user.fullName} has no active salary structure; the slip has no earnings except commission.`)
      }

      return NextResponse.json({ ...result, warnings })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salary-slips', error)
    return NextResponse.json({ error: 'Failed to create salary slip' }, { status: 500 })
  }
}
