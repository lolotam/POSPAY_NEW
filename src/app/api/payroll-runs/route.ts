import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import {
  accountTenants,
  activities,
  branches,
  employeeAdvances,
  employeeProfiles,
  payrollRuns,
  salaryComponents,
  salarySlipComponents,
  salarySlips,
  salaryStructureComponents,
  salaryStructures,
  tenants,
  users,
} from '@/lib/db/schema'
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import {
  payrollRunsListSchema,
  legacyCreatePayrollRunSchema,
  createPayrollRunSchema,
} from '@/lib/validation/schemas/hr'
import {
  MoneyRangeError,
  MoneyScaleError,
  addMoney,
  fromMinor,
  isSupportedCurrency,
  roundMoney,
  toDbAmount,
  toMinor,
  type CurrencyCode,
} from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { computeSalarySlip, PayrollCalculationError, calculateMonthlyPayroll, type MonthlyPayrollResult } from '@/lib/payroll/compute-salary-slip'
import { classifyPeriodSliceDetailed, planSliceReplacement, readLockedPeriodSlice } from '@/lib/payroll/period'
import { parseIdempotencyKey, AbortWrite } from '@/lib/idempotency/server'
import { requireFreshPayrollAuthorityWithScope, runSalonPayrollCreateInTx, withPrivateNoStore } from '@/lib/payroll/transaction'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { lastDayOfMonth } from '@/lib/commissions/statements/prepare'

/** The capacity-checked writer for the per-slip `numeric(14,3)` money columns. */
const dbAmount11 = (value: string, currency: string): string =>
  toDbAmount(value, currency, { integerDigits: 11 })

/** The capacity-checked writer for the run-level `numeric(16,3)` totals. */
const dbAmount13 = (value: string, currency: string): string =>
  toDbAmount(value, currency, { integerDigits: 13 })

const ambiguousIdentityAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'Ambiguous employee identity', code: 'AMBIGUOUS_EMPLOYEE_IDENTITY' },
      { status: 409 },
    ),
  )

interface SalonProfileRow {
  id: string
  userId: string
  baseSalary: string
  salaryFrequency: string
  salaryStructureId: string | null
  fullName: string
  accountId: string | null
}

interface PreparedSalonSlip {
  profile: SalonProfileRow
  calc: MonthlyPayrollResult
  structureId: string | null
  structureName: string | null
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
  evidence: Record<string, unknown>
}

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

    logError('api/payroll-runs', error)
    return NextResponse.json({ error: 'Failed to fetch payroll runs' }, { status: 500 })
  }
}

/**
 * The legacy retail creation flow, unchanged: the caller supplies `totalWorkingDays`,
 * every slip is computed through `computeSalarySlip`, and the run answers 200 with
 * the updated row and its warnings. Salon tenants never enter this path.
 */
async function runLegacyPayrollCreate(
  db: TenantDb,
  session: TenantSessionContext,
  request: NextRequest,
): Promise<NextResponse> {
  const parsed = await validateBody(request, legacyCreatePayrollRunSchema)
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
}

/**
 * Prepare every salon slip of one run inside the caller's transaction.
 *
 * The preparation is read-only over the drafts: it reads the locked period slice and
 * the salary structure of every eligible employee, computes the exact amounts, and
 * checks every capacity — so the first write happens only after the whole run is
 * known to fit. Any employee the run cannot compute honestly refuses the whole run;
 * an employee who already holds a live slip for the period is excluded and reported
 * in the receipt instead.
 */
async function prepareSalonSlips(
  tx: TenantDb,
  session: TenantSessionContext,
  input: {
    tenantId: string
    currency: CurrencyCode
    companyName: string
    payrollYear: number
    payrollMonth: number
    startDate: string
    endDate: string
    calendarDays: number
    employmentTypes: Array<typeof employeeProfiles.$inferSelect['employmentType']> | null | undefined
    departments: string[] | null | undefined
    branchId: string | null
  },
): Promise<{ slips: PreparedSalonSlip[]; hasLiveSlipExclusion: boolean; totals: { gross: bigint; deductions: bigint; employer: bigint; net: bigint; commission: bigint } }> {
  const { tenantId, currency } = input

  // Eligible active profiles: employed over the whole civil month, on a live local
  // identity, with the requested employment types, departments and branch.
  const eligibility = [
    eq(employeeProfiles.tenantId, tenantId),
    eq(employeeProfiles.employmentStatus, 'active'),
    eq(users.tenantId, tenantId),
    eq(users.isActive, true),
    or(isNull(employeeProfiles.hireDate), lte(employeeProfiles.hireDate, input.endDate)),
    or(isNull(employeeProfiles.terminationDate), gte(employeeProfiles.terminationDate, input.startDate)),
  ]
  if (input.employmentTypes && input.employmentTypes.length > 0) {
    eligibility.push(inArray(employeeProfiles.employmentType, input.employmentTypes))
  }
  if (input.departments && input.departments.length > 0) {
    eligibility.push(isNotNull(employeeProfiles.department))
    eligibility.push(inArray(employeeProfiles.department, input.departments))
  }
  if (input.branchId !== null) {
    // A branch filter keeps the staff that can act in that branch: the owner, a
    // company-wide user, or a person granted the branch or its activity — the same
    // grant expansion the branch scope loader applies.
    const branchEligibility = or(
      eq(users.role, 'owner'),
      eq(users.accessMode, 'company'),
      sql`EXISTS (
        SELECT 1 FROM user_scopes s
        JOIN branches b ON b.tenant_id = s.tenant_id AND (b.id = s.branch_id OR b.activity_id = s.activity_id)
        WHERE s.tenant_id = ${tenantId} AND s.user_id = ${users.id} AND b.id = ${input.branchId}
      )`,
    )
    if (branchEligibility) eligibility.push(branchEligibility)
  }

  const profiles = await tx
    .select({
      id: employeeProfiles.id,
      userId: employeeProfiles.userId,
      baseSalary: employeeProfiles.baseSalary,
      salaryFrequency: employeeProfiles.salaryFrequency,
      salaryStructureId: employeeProfiles.salaryStructureId,
      fullName: users.fullName,
      accountId: users.accountId,
    })
    .from(employeeProfiles)
    .innerJoin(users, and(eq(users.tenantId, tenantId), eq(users.id, employeeProfiles.userId)))
    .where(and(...eligibility))
    .orderBy(asc(employeeProfiles.id))

  const eligible: SalonProfileRow[] = []
  for (const profile of profiles) {
    // A slip stands on one local identity: a duplicated profile row or a duplicated
    // account link refuses the whole run, and a revoked membership silently excludes.
    const profileRows = await tx
      .select({ id: employeeProfiles.id })
      .from(employeeProfiles)
      .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, profile.userId)))
      .limit(2)
    if (profileRows.length !== 1) throw ambiguousIdentityAbort()
    if (profile.accountId !== null) {
      const accountRows = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.accountId, profile.accountId)))
        .limit(2)
      if (accountRows.length !== 1) throw ambiguousIdentityAbort()
      const memberships = await tx
        .select({ id: accountTenants.id })
        .from(accountTenants)
        .where(and(
          eq(accountTenants.tenantId, tenantId),
          eq(accountTenants.accountId, profile.accountId),
          eq(accountTenants.isActive, true),
        ))
        .limit(2)
      if (memberships.length === 0) continue
      if (memberships.length !== 1) throw ambiguousIdentityAbort()
    }
    eligible.push(profile)
  }

  const slips: PreparedSalonSlip[] = []
  let hasLiveSlipExclusion = false
  const totals = { gross: BigInt(0), deductions: BigInt(0), employer: BigInt(0), net: BigInt(0), commission: BigInt(0) }

  for (const profile of eligible) {
    // Any live slip of the period — standalone, legacy or of another run — excludes
    // the employee instead of failing the run: the unique evidence index of
    // salary_slips allows exactly one live slip per employee and period.
    const liveSlips = await tx
      .select({ id: salarySlips.id })
      .from(salarySlips)
      .where(and(
        eq(salarySlips.tenantId, tenantId),
        or(eq(salarySlips.userId, profile.userId), eq(salarySlips.employeeProfileId, profile.id)),
        eq(salarySlips.payrollYear, input.payrollYear),
        eq(salarySlips.payrollMonth, input.payrollMonth),
        ne(salarySlips.status, 'cancelled'),
      ))
      .limit(1)
    if (liveSlips.length > 0) {
      hasLiveSlipExclusion = true
      continue
    }

    if (profile.salaryFrequency !== 'monthly') {
      throw new AbortWrite(
        NextResponse.json(
          {
            error: 'Only monthly salary frequency is supported for salon payroll',
            code: 'UNSUPPORTED_SALARY_FREQUENCY',
          },
          { status: 400 },
        ),
      )
    }

    // The locked period evidence of this employee, with no branch narrowing so a
    // transferred employee keeps the full month of both branches.
    const slice = await readLockedPeriodSlice(tx, session, {
      from: input.startDate,
      to: input.endDate,
      userId: profile.userId,
      employeeProfileId: profile.id,
    })
    const classified = classifyPeriodSliceDetailed(slice, [])

    // The salary structure and its components, resolved to the exact input the
    // monthly calculation expects. `isBasic` is stamped only on the earning whose
    // abbreviation names the basic salary.
    const componentInputs: Array<{
      abbreviation: string
      componentType: 'earning' | 'deduction'
      amount: string
      formula?: string
      isBasic?: boolean
      doNotIncludeInTotal?: boolean
      isPayableByEmployer?: boolean
      sortOrder: number
    }> = []
    const structureRows: Array<{
      componentId: string
      componentName: string
      componentType: 'earning' | 'deduction'
      abbreviation: string
      formulaUsed: string | null
      isStatutory: boolean
      doNotIncludeInTotal: boolean
      isPayableByEmployer: boolean
      sortOrder: number
    }> = []
    let structureId: string | null = null
    let structureName: string | null = null
    if (profile.salaryStructureId !== null) {
      const structures = await tx
        .select({ id: salaryStructures.id, name: salaryStructures.name, isActive: salaryStructures.isActive })
        .from(salaryStructures)
        .where(and(eq(salaryStructures.tenantId, tenantId), eq(salaryStructures.id, profile.salaryStructureId)))
        .limit(1)
      const structure = structures[0]
      if (!structure || !structure.isActive) {
        throw new AbortWrite(
          NextResponse.json(
            { error: 'Active salary structure not found', code: 'SALARY_STRUCTURE_INVALID' },
            { status: 400 },
          ),
        )
      }
      structureId = structure.id
      structureName = structure.name
      const joinedComponents = await tx
        .select({
          componentId: salaryStructureComponents.componentId,
          overrideFormula: salaryStructureComponents.overrideFormula,
          overrideAmount: salaryStructureComponents.overrideAmount,
          sortOrder: salaryStructureComponents.sortOrder,
          componentName: salaryComponents.name,
          abbreviation: salaryComponents.abbreviation,
          componentType: salaryComponents.componentType,
          formulaExpression: salaryComponents.formulaExpression,
          defaultAmount: salaryComponents.defaultAmount,
          isStatutory: salaryComponents.isStatutory,
          doNotIncludeInTotal: salaryComponents.doNotIncludeInTotal,
          isPayableByEmployer: salaryComponents.isPayableByEmployer,
        })
        .from(salaryStructureComponents)
        .innerJoin(salaryComponents, and(
          eq(salaryComponents.tenantId, tenantId),
          eq(salaryComponents.id, salaryStructureComponents.componentId),
        ))
        .where(and(
          eq(salaryStructureComponents.tenantId, tenantId),
          eq(salaryStructureComponents.structureId, structure.id),
          eq(salaryStructureComponents.isActive, true),
          eq(salaryComponents.isActive, true),
        ))
        .orderBy(asc(salaryStructureComponents.sortOrder), asc(salaryStructureComponents.componentId))
      for (const row of joinedComponents) {
        const abbreviationUpper = row.abbreviation.toUpperCase()
        componentInputs.push({
          abbreviation: row.abbreviation,
          componentType: row.componentType,
          amount: row.overrideAmount ?? row.defaultAmount ?? '0',
          formula: row.overrideFormula ?? row.formulaExpression ?? undefined,
          isBasic: row.componentType === 'earning' && (abbreviationUpper === 'BASIC' || abbreviationUpper === 'BP'),
          doNotIncludeInTotal: row.doNotIncludeInTotal,
          isPayableByEmployer: row.isPayableByEmployer,
          sortOrder: row.sortOrder,
        })
        structureRows.push({
          componentId: row.componentId,
          componentName: row.componentName,
          componentType: row.componentType,
          abbreviation: row.abbreviation,
          formulaUsed: row.overrideFormula ?? row.formulaExpression ?? null,
          isStatutory: row.isStatutory,
          doNotIncludeInTotal: row.doNotIncludeInTotal,
          isPayableByEmployer: row.isPayableByEmployer,
          sortOrder: row.sortOrder,
        })
      }
    } else {
      componentInputs.push({
        abbreviation: 'BASIC',
        componentType: 'earning',
        amount: profile.baseSalary,
        isBasic: true,
        sortOrder: 1,
      })
    }

    let calc: MonthlyPayrollResult
    try {
      calc = calculateMonthlyPayroll({
        currency,
        payrollYear: input.payrollYear,
        payrollMonth: input.payrollMonth,
        basic: profile.baseSalary,
        confirmedAbsenceDates: classified.confirmedAbsenceDates,
        unpaidLeaveDates: classified.unpaidLeaveDates,
        overtime: classified.overtimeShifts.map((shift) => ({
          occurrenceId: shift.occurrenceId,
          approvedMinutes: shift.approvedMinutes,
        })),
        commissionPayables: [],
        components: componentInputs,
      })
    } catch (error) {
      if (error instanceof PayrollCalculationError) {
        throw new AbortWrite(
          NextResponse.json({ error: error.message, code: error.code }, { status: 400 }),
        )
      }
      throw error
    }

    // Outstanding salary-deduction advances, oldest first, each capped at its balance.
    const advances = await tx
      .select({
        id: employeeAdvances.id,
        balanceAmount: employeeAdvances.balanceAmount,
        installment: employeeAdvances.recoveryAmountPerInstallment,
      })
      .from(employeeAdvances)
      .where(and(
        eq(employeeAdvances.tenantId, tenantId),
        eq(employeeAdvances.userId, profile.userId),
        eq(employeeAdvances.employeeProfileId, profile.id),
        eq(employeeAdvances.recoveryMethod, 'salary_deduction'),
        inArray(employeeAdvances.status, ['disbursed', 'partially_recovered']),
      ))
      .orderBy(asc(employeeAdvances.createdAt), asc(employeeAdvances.id))
    let advanceMinor = BigInt(0)
    const advanceLines: Array<{ id: string; amount: string }> = []
    for (const advance of advances) {
      const balanceMinor = toMinor(advance.balanceAmount ?? '0', currency)
      if (balanceMinor <= BigInt(0)) continue
      let deductMinor: bigint
      if (advance.installment === null) {
        deductMinor = balanceMinor
      } else {
        const installmentMinor = toMinor(advance.installment, currency)
        if (installmentMinor <= BigInt(0)) {
          throw new AbortWrite(
            NextResponse.json(
              { error: 'Advance recovery installment must be positive when defined', code: 'INVALID_ADVANCE_INSTALLMENT' },
              { status: 400 },
            ),
          )
        }
        deductMinor = installmentMinor < balanceMinor ? installmentMinor : balanceMinor
      }
      advanceMinor += deductMinor
      advanceLines.push({ id: advance.id, amount: dbAmount11(fromMinor(deductMinor, currency), currency) })
    }

    const calcNetMinor = toMinor(calc.netPay, currency)
    if (calcNetMinor - advanceMinor < BigInt(0)) {
      throw new AbortWrite(
        NextResponse.json(
          { error: 'Net pay cannot be negative after advance recovery', code: 'NEGATIVE_NET' },
          { status: 400 },
        ),
      )
    }

    const deductionsWithAdvanceMinor = toMinor(calc.totalDeductions, currency) + advanceMinor
    const netAfterAdvanceMinor = calcNetMinor - advanceMinor
    const dbHeader = {
      baseSalary: dbAmount11(profile.baseSalary, currency),
      grossPay: dbAmount11(calc.grossPay, currency),
      totalDeductions: dbAmount11(fromMinor(deductionsWithAdvanceMinor, currency), currency),
      totalEmployerContributions: dbAmount11(calc.totalEmployerContributions, currency),
      netPay: dbAmount11(fromMinor(netAfterAdvanceMinor, currency), currency),
      commissionAmount: dbAmount11('0', currency),
      advanceDeduction: dbAmount11(fromMinor(advanceMinor, currency), currency),
    }

    // Real structure components become slip lines with their component id; the
    // synthesized basic salary of a structure-less profile has none. Abbreviations
    // are guaranteed unique by calculateMonthlyPayroll.
    const amountByAbbreviation = new Map<string, string>(
      calc.components.map((line) => [line.abbreviation, line.amount]),
    )
    const slipDbComponents = structureRows.map((row) => ({
      componentId: row.componentId,
      componentName: row.componentName,
      componentType: row.componentType,
      abbreviation: row.abbreviation,
      formulaUsed: row.formulaUsed,
      amount: amountByAbbreviation.get(row.abbreviation) ?? dbAmount11('0', currency),
      isStatutory: row.isStatutory,
      doNotIncludeInTotal: row.doNotIncludeInTotal,
      isPayableByEmployer: row.isPayableByEmployer,
      sortOrder: row.sortOrder,
    }))

    const plan = planSliceReplacement([], slice, {
      currency,
      baseSalary: dbHeader.baseSalary,
      salaryStructureId: structureId,
      components: componentInputs,
      advances: advanceLines,
      confirmedAbsenceDates: classified.confirmedAbsenceDates,
      unpaidLeaveDates: classified.unpaidLeaveDates,
      overtimeShifts: classified.overtimeShifts,
      reviewFlags: classified.reviewFlags,
    })

    const evidence: Record<string, unknown> = {
      version: 1,
      company: input.companyName,
      employee: profile.fullName,
      currency,
      startDate: input.startDate,
      endDate: input.endDate,
      calendarDays: input.calendarDays,
      paymentDays: calc.paymentDays,
      sourceDigest: plan.digest,
      policyVersion: '4.12-v1',
      baseSalary: dbHeader.baseSalary,
      absenceReduction: calc.absenceReduction,
      unpaidReduction: calc.unpaidReduction,
      overtimePay: calc.overtimePay,
      commissionAmount: dbHeader.commissionAmount,
      advanceDeduction: dbHeader.advanceDeduction,
      netPay: dbHeader.netPay,
      lines: calc.components,
      componentInputs,
      facts: plan.activeRows.map((row) => ({
        id: row.id,
        revision: row.revision,
        branchId: row.branchId,
        workingDate: row.workingDate,
        zone: row.zone,
        occurrenceId: row.occurrenceId,
        disposition: row.disposition,
        units: row.units,
        leave: row.leave
          ? { dateId: row.leave.dateId, paid: row.leave.paid, state: row.leave.state }
          : null,
        decisionId: row.decisionId,
        approvedMinutes: row.approvedMinutes,
        overtimeStatus: row.overtimeStatus,
      })),
      unresolvedFacts: plan.activeUnresolved.map((row) => ({
        id: row.id,
        revision: row.revision,
        branchId: row.branchId,
        workingDate: row.workingDate,
        zone: row.zone,
        disposition: row.disposition,
      })),
      exclusions: [] as string[],
      advances: advanceLines,
      confirmations: [] as string[],
      reviewFlags: classified.reviewFlags,
    }

    slips.push({
      profile,
      calc,
      structureId,
      structureName,
      dbHeader,
      dbComponents: slipDbComponents,
      evidence,
    })

    totals.gross += toMinor(calc.grossPay, currency)
    totals.deductions += deductionsWithAdvanceMinor
    totals.employer += toMinor(calc.totalEmployerContributions, currency)
    totals.net += netAfterAdvanceMinor
  }

  return { slips, hasLiveSlipExclusion, totals }
}

export async function POST(request: NextRequest) {
  let createdRunIdForBroadcast: string | null = null
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return withPrivateNoStore(permError)

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return withPrivateNoStore(quotaError)

    const response = await withTenantTransaction(session, async (db) => {
      // The period barrier is the first statement of every payroll write.
      await lockPayrollPeriods(db, session.user.tenantId)
      requireCompanyScreen(scopeOf(session))

      // The stored tenant row decides the flow: a stale session business type never
      // does (the salon gate below runs on the database, not on the session).
      const storedTenants = await db
        .select({ id: tenants.id, name: tenants.name, status: tenants.status, businessType: tenants.businessType })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('share')
        .limit(1)
      const storedTenant = storedTenants[0]
      if (!storedTenant || (storedTenant.businessType === 'salon' && storedTenant.status !== 'active')) {
        return withPrivateNoStore(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
      }

      if (storedTenant.businessType !== 'salon') {
        return runLegacyPayrollCreate(db, session, request)
      }

      // ── Salon flow (032 US2) ──────────────────────────────────────────────────
      const { actor, scope } = await requireFreshPayrollAuthorityWithScope(db, session)

      const keyResult = parseIdempotencyKey(request)
      if ('error' in keyResult) return withPrivateNoStore(keyResult.error)
      if (keyResult.key === null) {
        return withPrivateNoStore(
          NextResponse.json({ error: 'Idempotency-Key header is required' }, { status: 400 }),
        )
      }

      // The strict salon body is validated before the key is reserved: a malformed
      // body must not consume the caller's idempotency key.
      const parsed = await validateBody(request, createPayrollRunSchema, { strictBody: true })
      if (!parsed.success) return withPrivateNoStore(parsed.response)
      const { payrollMonth, payrollYear, employmentTypes, departments, branchId } = parsed.data

      const result = await runSalonPayrollCreateInTx(
        db,
        session,
        scope,
        actor,
        keyResult.key,
        parsed.data,
        async ({ tx, tenantId, actorId, audit }) => {
          // The optional branch must be an active branch of an active activity in
          // this tenant; anything else is answered as not found, so the run never
          // leaks the existence of another company's branch.
          let selectedBranch: { id: string } | null = null
          if (branchId !== undefined) {
            const branchRows = await tx
              .select({ id: branches.id })
              .from(branches)
              .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId)))
              .where(and(
                eq(branches.tenantId, tenantId),
                eq(branches.id, branchId),
                eq(branches.isActive, true),
                eq(activities.isActive, true),
              ))
              .for('share')
              .limit(1)
            const branch = branchRows[0]
            if (!branch) {
              return NextResponse.json(
                { error: 'Branch not found', code: 'BRANCH_NOT_FOUND' },
                { status: 404 },
              )
            }
            selectedBranch = branch
          }

          const monthStr = String(payrollMonth).padStart(2, '0')
          const monthText = `${payrollYear}-${monthStr}`
          const startDate = `${monthText}-01`
          const endDate = lastDayOfMonth(monthText)
          const calendarDays = Number(endDate.slice(8, 10))

          const currency = await getTenantCurrency(tx, tenantId)
          if (!isSupportedCurrency(currency)) {
            throw new AbortWrite(
              NextResponse.json(
                { error: `Unsupported payroll currency: ${currency}`, code: 'UNSUPPORTED_CURRENCY' },
                { status: 400 },
              ),
            )
          }

          const prepared = await prepareSalonSlips(tx, session, {
            tenantId,
            currency,
            companyName: storedTenant.name,
            payrollYear,
            payrollMonth,
            startDate,
            endDate,
            calendarDays,
            employmentTypes,
            departments,
            branchId: selectedBranch?.id ?? null,
          })

          // An empty run is a conflict, not an empty success: no run row, no slip,
          // no reservation and no number is spent on it.
          if (prepared.slips.length === 0) {
            throw new AbortWrite(
              NextResponse.json(
                {
                  error: 'No eligible employees found for this salon payroll run.',
                  code: 'NO_ELIGIBLE_EMPLOYEES',
                },
                { status: 409 },
              ),
            )
          }

          // Run-level totals must fit the wide run columns before anything is written.
          dbAmount13(fromMinor(prepared.totals.gross, currency), currency)
          dbAmount13(fromMinor(prepared.totals.deductions, currency), currency)
          dbAmount13(fromMinor(prepared.totals.employer, currency), currency)
          dbAmount13(fromMinor(prepared.totals.net, currency), currency)
          dbAmount13(fromMinor(prepared.totals.commission, currency), currency)

          // The authority that opened this transaction must still be the authority
          // that commits it.
          await requireFreshPayrollAuthorityWithScope(tx, session, actor)

          const runNo = await nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.payrollRun, `PR-${payrollYear}-${monthStr}-`)
          const insertedRuns = await tx
            .insert(payrollRuns)
            .values({
              tenantId,
              runNo,
              payrollMonth,
              payrollYear,
              employmentTypes: employmentTypes ?? null,
              departments: departments ?? null,
              branchId: selectedBranch?.id ?? null,
              status: 'draft',
              reviewVersion: 1,
              createdBy: actorId,
            })
            .returning()
          const run = insertedRuns[0]

          for (const slip of prepared.slips) {
            const slipNo = await nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.salarySlip, `SAL-${payrollYear}-${monthStr}-`)
            const insertedSlips = await tx
              .insert(salarySlips)
              .values({
                tenantId,
                slipNo,
                employeeProfileId: slip.profile.id,
                userId: slip.profile.userId,
                employeeName: slip.profile.fullName,
                payrollMonth,
                payrollYear,
                startDate,
                endDate,
                totalWorkingDays: String(calendarDays),
                paymentDays: String(slip.calc.paymentDays),
                baseSalary: slip.dbHeader.baseSalary,
                grossPay: slip.dbHeader.grossPay,
                totalDeductions: slip.dbHeader.totalDeductions,
                totalEmployerContributions: slip.dbHeader.totalEmployerContributions,
                netPay: slip.dbHeader.netPay,
                commissionAmount: slip.dbHeader.commissionAmount,
                advanceDeduction: slip.dbHeader.advanceDeduction,
                salaryStructureId: slip.structureId,
                salaryStructureName: slip.structureName,
                payrollRunId: run.id,
                status: 'draft',
                createdBy: actorId,
                evidence: slip.evidence,
              })
              .returning()
            const insertedSlip = insertedSlips[0]

            if (slip.dbComponents.length > 0) {
              await tx.insert(salarySlipComponents).values(
                slip.dbComponents.map((c) => ({
                  tenantId,
                  salarySlipId: insertedSlip.id,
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
                })),
              )
            }
          }

          await tx
            .update(payrollRuns)
            .set({
              totalEmployees: prepared.slips.length,
              totalGrossPay: dbAmount13(fromMinor(prepared.totals.gross, currency), currency),
              totalDeductions: dbAmount13(fromMinor(prepared.totals.deductions, currency), currency),
              totalEmployerContributions: dbAmount13(fromMinor(prepared.totals.employer, currency), currency),
              totalNetPay: dbAmount13(fromMinor(prepared.totals.net, currency), currency),
              totalCommissions: dbAmount13(fromMinor(prepared.totals.commission, currency), currency),
              updatedAt: new Date(),
            })
            .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, run.id)))

          await audit({ entityId: run.id, version: 1, reason: 'payroll_run_created' })

          return NextResponse.json(
            {
              id: run.id,
              status: 'draft',
              reviewVersion: 1,
              totalEmployees: prepared.slips.length,
              exclusionCodes: prepared.hasLiveSlipExclusion ? ['EXISTING_LIVE_SLIP'] : [],
            },
            { status: 201, headers: { 'Cache-Control': 'private, no-store' } },
          )
        },
      )

      // Only a fresh creation is broadcast, never a replay — and never a salary,
      // only the id of the run.
      if (!result.replayed && result.response.status === 201) {
        createdRunIdForBroadcast = result.resourceId
      }
      return result.response
    })

    if (createdRunIdForBroadcast !== null) {
      broadcastChange(session.user.tenantId, 'payroll-run', 'created', createdRunIdForBroadcast)
    }
    return response
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/payroll-runs', error)
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return withPrivateNoStore(NextResponse.json({ error: error.message }, { status: 400 }))
    }
    if (error instanceof PayrollCalculationError) {
      return withPrivateNoStore(NextResponse.json({ error: error.message, code: error.code }, { status: 400 }))
    }
    return withPrivateNoStore(NextResponse.json({ error: 'Failed to create payroll run' }, { status: 500 }))
  }
}
