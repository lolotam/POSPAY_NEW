import { lockPayrollPeriods, payrollRunProtected } from '@/lib/attendance/period-protection'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { payrollRuns, salarySlips, salarySlipComponents, employeeProfiles } from '@/lib/db/schema'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { computeSalarySlip } from '@/lib/payroll/compute-salary-slip'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { payrollRunsListSchema, createPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { MoneyRangeError, MoneyScaleError, addMoney, roundMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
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

      const parsed = validateSearchParams(request, payrollRunsListSchema)
      if (!parsed.success) return parsed.response
      const { page, pageSize, year, status } = parsed.data

      const conditions = [eq(payrollRuns.tenantId, session.user.tenantId)]
      if (year) conditions.push(eq(payrollRuns.payrollYear, year))
      if (status) conditions.push(eq(payrollRuns.status, status))
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(payrollRuns)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const result = await db.query.payrollRuns.findMany({
        where: whereClause,
        orderBy: (r, { desc }) => [desc(r.payrollYear), desc(r.payrollMonth), desc(r.createdAt)],
        limit: pageSize,
        offset,
      })

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/payroll-runs', error)
    return NextResponse.json({ error: 'Failed to fetch payroll runs' }, { status: 500 })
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

    return await withTenantTransaction(session, async (db) => {
      await lockPayrollPeriods(db, session.user.tenantId)
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, createPayrollRunSchema)
      if (!parsed.success) return parsed.response
      const {
        payrollMonth,
        payrollYear,
        totalWorkingDays,
        employmentTypes,
        departments,
      } = parsed.data

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const monthStr = String(payrollMonth).padStart(2, '0')
      const startDate = `${payrollYear}-${monthStr}-01`
      const endDate = new Date(payrollYear, payrollMonth, 0).toISOString().split('T')[0]

      // Find eligible employees
      const conditions = [eq(employeeProfiles.tenantId, session.user.tenantId), eq(employeeProfiles.employmentStatus, 'active')]
      if (employmentTypes && employmentTypes.length > 0) {
        conditions.push(inArray(employeeProfiles.employmentType, employmentTypes))
      }

      const profiles = await db.query.employeeProfiles.findMany({
        where: and(...conditions),
        with: { user: { columns: { id: true, fullName: true, email: true, role: true } } },
      })

      // Filter by department if specified
      let eligibleProfiles = profiles
      if (departments && departments.length > 0) {
        eligibleProfiles = profiles.filter((p) =>
          p.department && departments.includes(p.department)
        )
      }

      if (await payrollRunProtected(db, session.user.tenantId, { payrollMonth, payrollYear },
        eligibleProfiles.map(profile => profile.userId))) {
        return NextResponse.json({ error: 'Period protected', code: 'PERIOD_PROTECTED' }, { status: 409 })
      }

      // Compute and validate every slip and component before any insert so a storage
      // scale/range failure aborts cleanly without leaving partial rows or inflated counts.
      const preparedSlips: Array<{
        profile: typeof eligibleProfiles[number]
        computed: Awaited<ReturnType<typeof computeSalarySlip>>
        dbHeader: {
          baseSalary: string
          grossPay: string
          totalDeductions: string
          totalEmployerContributions: string
          netPay: string
          commissionAmount: string
          advanceDeduction: string
        }
        dbComponents: Array<{
          componentId: string
          componentName: string
          componentType: 'earning' | 'deduction'
          abbreviation: string
          formulaUsed: string | null
          amount: string
          isStatutory: boolean
          doNotIncludeInTotal: boolean
          isPayableByEmployer: boolean
          sortOrder: number
        }>
      }> = []

      let preflightGross = roundMoney('0', currency)
      let preflightDed = roundMoney('0', currency)
      let preflightEmployer = roundMoney('0', currency)
      let preflightNet = roundMoney('0', currency)
      let preflightComm = roundMoney('0', currency)
      const warnings: string[] = []

      for (const profile of eligibleProfiles) {
        // Skip if slip already exists for this period
        const existingSlip = await db.query.salarySlips.findFirst({
          where: and(
            eq(salarySlips.tenantId, session.user.tenantId),
            eq(salarySlips.employeeProfileId, profile.id),
            eq(salarySlips.payrollMonth, payrollMonth),
            eq(salarySlips.payrollYear, payrollYear),
          ),
        })

        if (existingSlip && existingSlip.status !== 'cancelled') continue

        let computed: Awaited<ReturnType<typeof computeSalarySlip>>
        try {
          computed = await computeSalarySlip(db, {
            employeeProfileId: profile.id,
            payrollMonth,
            payrollYear,
            totalWorkingDays,
            paymentDays: totalWorkingDays,
            includeAdvanceRecovery: true,
          })
        } catch (err) {
          if (err instanceof MoneyScaleError || err instanceof MoneyRangeError) {
            throw err
          }
          logError('api/payroll-runs', err)
          continue
        }

        const dbHeader = {
          baseSalary: toDbAmount(toAmountText(computed.baseSalary), currency, { integerDigits: 11 }),
          grossPay: toDbAmount(toAmountText(computed.grossPay), currency, { integerDigits: 11 }),
          totalDeductions: toDbAmount(toAmountText(computed.totalDeductions), currency, { integerDigits: 11 }),
          totalEmployerContributions: toDbAmount(toAmountText(computed.totalEmployerContributions), currency, { integerDigits: 11 }),
          netPay: toDbAmount(toAmountText(computed.netPay), currency, { integerDigits: 11 }),
          commissionAmount: toDbAmount(toAmountText(computed.commissionAmount), currency, { integerDigits: 11 }),
          advanceDeduction: toDbAmount(toAmountText(computed.advanceDeduction), currency, { integerDigits: 11 }),
        }

        const dbComponents = computed.components.map((c) => ({
          componentId: c.componentId,
          componentName: c.componentName,
          componentType: c.componentType,
          abbreviation: c.abbreviation,
          formulaUsed: c.formulaUsed,
          amount: toDbAmount(toAmountText(c.amount), currency, { integerDigits: 11 }),
          isStatutory: c.isStatutory,
          doNotIncludeInTotal: c.doNotIncludeInTotal,
          isPayableByEmployer: c.isPayableByEmployer,
          sortOrder: c.sortOrder,
        }))

        preflightGross = addMoney(preflightGross, toAmountText(computed.grossPay), currency)
        preflightDed = addMoney(preflightDed, toAmountText(computed.totalDeductions), currency)
        preflightEmployer = addMoney(preflightEmployer, toAmountText(computed.totalEmployerContributions), currency)
        preflightNet = addMoney(preflightNet, toAmountText(computed.netPay), currency)
        preflightComm = addMoney(preflightComm, toAmountText(computed.commissionAmount), currency)

        preparedSlips.push({ profile, computed, dbHeader, dbComponents })
      }

      // Preflight run-level totals before any DB mutation.
      toDbAmount(preflightGross, currency, { integerDigits: 13 })
      toDbAmount(preflightDed, currency, { integerDigits: 13 })
      toDbAmount(preflightEmployer, currency, { integerDigits: 13 })
      toDbAmount(preflightNet, currency, { integerDigits: 13 })
      toDbAmount(preflightComm, currency, { integerDigits: 13 })

      // Generate run number and create payroll run after all amounts are validated
      const runNo = await nextDocumentNumber(db, session.user.tenantId, DOCUMENT_SERIES.payrollRun, `PR-${payrollYear}-${monthStr}-`)

      const [run] = await db
        .insert(payrollRuns)
        .values({
          tenantId: session.user.tenantId,
          runNo,
          payrollMonth,
          payrollYear,
          employmentTypes: employmentTypes || null,
          departments: departments || null,
          status: 'draft',
          createdBy: session.user.id,
        })
        .returning()

      let totalGross = roundMoney('0', currency)
      let totalDed = roundMoney('0', currency)
      let totalEmployer = roundMoney('0', currency)
      let totalNet = roundMoney('0', currency)
      let totalComm = roundMoney('0', currency)
      let slipCount = 0

      for (const { profile, computed, dbHeader, dbComponents } of preparedSlips) {
        // Each slip is inserted before the next number is read, so the numbers advance within this transaction
        const slipNo = await nextDocumentNumber(db, session.user.tenantId, DOCUMENT_SERIES.salarySlip, `SAL-${payrollYear}-${monthStr}-`)

        const [slip] = await db
          .insert(salarySlips)
          .values({
            tenantId: session.user.tenantId,
            slipNo,
            employeeProfileId: profile.id,
            userId: profile.userId,
            employeeName: profile.user.fullName,
            payrollMonth,
            payrollYear,
            startDate,
            endDate,
            totalWorkingDays: String(totalWorkingDays),
            paymentDays: String(totalWorkingDays),
            baseSalary: dbHeader.baseSalary,
            grossPay: dbHeader.grossPay,
            totalDeductions: dbHeader.totalDeductions,
            totalEmployerContributions: dbHeader.totalEmployerContributions,
            netPay: dbHeader.netPay,
            commissionAmount: dbHeader.commissionAmount,
            advanceDeduction: dbHeader.advanceDeduction,
            salaryStructureId: computed.salaryStructureId,
            salaryStructureName: computed.salaryStructureName,
            payrollRunId: run.id,
            status: 'draft',
            createdBy: session.user.id,
          })
          .returning()

        if (dbComponents.length > 0) {
          await db.insert(salarySlipComponents).values(
            dbComponents.map((c) => ({
              tenantId: session.user.tenantId,
              salarySlipId: slip.id,
              componentId: c.componentId,
              componentName: c.componentName,
              componentType: c.componentType,
              abbreviation: c.abbreviation,
              formulaUsed: c.formulaUsed,
              amount: c.amount,
              isStatutory: c.isStatutory,
              doNotIncludeInTotal: c.doNotIncludeInTotal,
              isPayableByEmployer: c.isPayableByEmployer,
              sortOrder: c.sortOrder,
            }))
          )
        }

        // Update counts and totals only after the complete slip (header + components) is persisted
        slipCount++
        totalGross = addMoney(totalGross, toAmountText(computed.grossPay), currency)
        totalDed = addMoney(totalDed, toAmountText(computed.totalDeductions), currency)
        totalEmployer = addMoney(totalEmployer, toAmountText(computed.totalEmployerContributions), currency)
        totalNet = addMoney(totalNet, toAmountText(computed.netPay), currency)
        totalComm = addMoney(totalComm, toAmountText(computed.commissionAmount), currency)

        // Without a structure only commission reaches gross, so tell the caller the slip is probably incomplete
        if (computed.salaryStructureId === null) {
          warnings.push(`${profile.user.fullName} has no active salary structure; the slip has no earnings except commission.`)
        }
      }

      // Update run totals
      const [updatedRun] = await db
        .update(payrollRuns)
        .set({
          totalEmployees: slipCount,
          totalGrossPay: toDbAmount(totalGross, currency, { integerDigits: 13 }),
          totalDeductions: toDbAmount(totalDed, currency, { integerDigits: 13 }),
          totalEmployerContributions: toDbAmount(totalEmployer, currency, { integerDigits: 13 }),
          totalNetPay: toDbAmount(totalNet, currency, { integerDigits: 13 }),
          totalCommissions: toDbAmount(totalComm, currency, { integerDigits: 13 }),
          updatedAt: new Date(),
        })
        .where(and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, run.id)))
        .returning()

      logAndBroadcast(session.user.tenantId, 'payroll-run', 'created', run.id)

      return NextResponse.json({ ...updatedRun, warnings })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/payroll-runs', error)
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to create payroll run' }, { status: 500 })
  }
}
