import 'server-only'
import { NextResponse } from 'next/server'
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm'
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
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { AbortWrite } from '@/lib/idempotency/server'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { localUser, type Identity } from '@/lib/attendance/access'
import { loadBranchScope, requireCompanyScreen } from '@/lib/branches/scope'
import {
  classifyPeriodSliceDetailed,
  planSliceReplacement,
  readLockedPeriodSlice,
  type DetailedClassifiedPeriodSlice,
  type PeriodSlice,
} from '@/lib/payroll/period'
import {
  calculateMonthlyPayroll,
  PayrollCalculationError,
  type MonthlyPayrollResult,
} from '@/lib/payroll/compute-salary-slip'
import {
  requireFreshPayrollAuthorityWithScope,
  runPayrollWrite,
  withPrivateNoStore,
} from '@/lib/payroll/transaction'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import type { Reference } from '@/lib/leave/period-facts'
import { fromMinor, isSupportedCurrency, toDbAmount, toMinor, type CurrencyCode } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { lastDayOfMonth } from '@/lib/commissions/statements/prepare'
import {
  lockCommissionStreams,
  selectSalonCommissionStatements,
  type SalonCommissionSelection,
} from '@/lib/payroll/statements'

// The salon payroll drafts (032 US2 / 033 T048-T050).
//
// Every write of the salon payroll — the bulk run, the individual slip and the
// review of a draft run — prepares its slips through the same helpers here: the
// locked period evidence, the locked salary structure, the locked advances and
// the exact calculation are shared, so a slip a review refreshes stands on the
// same evidence a creation stood on. The callers own the idempotency envelope
// (`runSalonPayrollCreateInTx` / `runSalonSlipCreateInTx` / `runPayrollWrite`);
// this module owns what happens inside the transaction.

/** The capacity-checked writer for the per-slip `numeric(14,3)` money columns. */
const dbAmount11 = (value: string, currency: string): string =>
  toDbAmount(value, currency, { integerDigits: 11 })

/** The capacity-checked writer for the run-level `numeric(16,3)` totals. */
const dbAmount13 = (value: string, currency: string): string =>
  toDbAmount(value, currency, { integerDigits: 13 })

const forbidden = () => NextResponse.json({ error: 'Forbidden' }, { status: 403 })

const ambiguousIdentityAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'Ambiguous employee identity', code: 'AMBIGUOUS_EMPLOYEE_IDENTITY' },
      { status: 409 },
    ),
  )

const unsupportedFrequencyAbort = () =>
  new AbortWrite(
    NextResponse.json(
      {
        error: 'Only monthly salary frequency is supported for salon payroll',
        code: 'UNSUPPORTED_SALARY_FREQUENCY',
      },
      { status: 400 },
    ),
  )

const rosterChangedAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'The payroll roster changed; refresh the run and retry', code: 'PAYROLL_ROSTER_CHANGED' },
      { status: 409 },
    ),
  )

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One verified confirmation a review stamps into the evidence of a slip. */
export interface SalonSlipConfirmation {
  factId: string
  revision: string
  confirmedBy: string
  confirmedAt: string
}

/** A local employee identity a salon slip can stand on. */
export interface SalonProfileRow {
  id: string
  userId: string
  baseSalary: string
  salaryFrequency: string
  salaryStructureId: string | null
  fullName: string
  accountId: string | null
}

/** One prepared salon slip: exact amounts, locked inputs and sanitized evidence. */
export interface PreparedSalonSlip {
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
  /** The digest the evidence is pinned with, for a caller that compares editions. */
  sourceDigest: string
  evidence: Record<string, unknown>
  /** The salon commission statements selected for the period of the slip. */
  commissions: SalonCommissionSelection
}

/** The actor and the audit of one salon payroll write, inside the caller's transaction. */
export interface SalonPayrollWriteContext {
  tenantId: string
  actorId: string
  /** The verified local actor; a fresh recheck before the commit compares against it. */
  actor: Identity
  audit: (details: { entityId: string; version: number; reason: string }) => Promise<void>
}

/** The body of a bulk salon payroll run creation, already validated and branch-normalized. */
export interface SalonRunCreateInput {
  companyName: string
  payrollYear: number
  payrollMonth: number
  employmentTypes: Array<typeof employeeProfiles.$inferSelect['employmentType']> | null
  departments: string[] | null
  branchId: string | null
}

/** The body of an individual salon slip creation, already validated. */
export interface SalonSlipCreateInput {
  employeeProfileId: string
  payrollYear: number
  payrollMonth: number
  companyName: string
}

/** The body of a salon payroll run review, already validated. */
export type SalonRunReviewInput = {
  reviewVersion: number
  confirmations: Array<{ slipId: string; factId: string; revision: string }>
}

export interface SalonSlipPreparationInput {
  tenantId: string
  currency: CurrencyCode
  companyName: string
  payrollYear: number
  payrollMonth: number
  startDate: string
  endDate: string
  calendarDays: number
  profile: SalonProfileRow
  /** The `{id, revision}` pairs the previous edition of the slip stood on. */
  previousRefs: Reference[]
  /** The absence row ids the caller confirmed for this slip. */
  confirmedAbsenceIds: readonly string[]
  /** The verified confirmations to stamp into the evidence. */
  confirmations: SalonSlipConfirmation[]
  /** A slice the caller already read with the same query; avoids a second read. */
  slice?: PeriodSlice
}

/**
 * Read the `{id, revision}` references a stored evidence pins, safely.
 *
 * The evidence is a JSONB column: anything may be in it, so every row is
 * checked before its pair is trusted.
 */
export function revisionRefsOf(evidence: unknown): Reference[] {
  if (!isPlainRecord(evidence)) return []
  const refs: Reference[] = []
  for (const key of ['facts', 'unresolvedFacts']) {
    const rows: unknown = evidence[key]
    if (!Array.isArray(rows)) continue
    for (const row of rows) {
      if (!isPlainRecord(row)) continue
      const { id, revision } = row
      if (
        typeof id === 'string' && id.length > 0 &&
        typeof revision === 'string' && revision.length > 0
      ) {
        refs.push({ id, revision })
      }
    }
  }
  return refs
}

/**
 * Safely reads the confirmations a review stamped into the evidence of a slip.
 * Only rows carrying all four non-empty strings are trusted.
 */
export function extractStoredConfirmations(evidence: unknown): SalonSlipConfirmation[] {
  if (!isPlainRecord(evidence)) return []
  const rows = evidence.confirmations
  if (!Array.isArray(rows)) return []
  const confirmations: SalonSlipConfirmation[] = []
  for (const row of rows) {
    if (!isPlainRecord(row)) continue
    const { factId, revision, confirmedBy, confirmedAt } = row
    if (
      typeof factId === 'string' && factId.length > 0 &&
      typeof revision === 'string' && revision.length > 0 &&
      typeof confirmedBy === 'string' && confirmedBy.length > 0 &&
      typeof confirmedAt === 'string' && confirmedAt.length > 0
    ) {
      confirmations.push({ factId, revision, confirmedBy, confirmedAt })
    }
  }
  return confirmations
}

/** The HR inputs of one salon slip, loaded and locked before commission locks. */
export interface LoadedSalonSlipInputs {
  profile: SalonProfileRow
  slice: PeriodSlice
  classified: DetailedClassifiedPeriodSlice
  componentInputs: Array<{
    abbreviation: string
    componentType: 'earning' | 'deduction'
    amount: string
    formula?: string
    isBasic?: boolean
    doNotIncludeInTotal?: boolean
    isPayableByEmployer?: boolean
    sortOrder: number
  }>
  structureRows: Array<{
    componentId: string
    componentName: string
    componentType: 'earning' | 'deduction'
    abbreviation: string
    formulaUsed: string | null
    isStatutory: boolean
    doNotIncludeInTotal: boolean
    isPayableByEmployer: boolean
    expenseAccountId: string | null
    payableAccountId: string | null
    sortOrder: number
  }>
  structureId: string | null
  structureName: string | null
  advanceLines: Array<{ id: string; amount: string }>
  advanceMinor: bigint
}

/**
 * Phase 1 of preparing one salon slip inside the caller's transaction: load and
 * lock every HR input of the employee — the locked period slice, the locked
 * salary structure and components, and the locked salary-deduction advances.
 *
 * This is the last place any HR lock is taken. It never touches commission
 * streams or payout rows, so every caller finishes all Phase 1 loads before
 * locking the commission streams once for the whole write. The evidence is
 * sanitized: no raw visits, no GPS coordinates, no QR tokens, no leave reasons
 * and no bank details ever enter it, while `confirmableAbsenceIds` names the
 * absence rows a processor may confirm.
 */
export async function loadSalonSlipInputs(
  tx: TenantDb,
  session: TenantSessionContext,
  input: SalonSlipPreparationInput,
): Promise<LoadedSalonSlipInputs> {
  const { tenantId, currency, profile } = input

  if (profile.salaryFrequency !== 'monthly') {
    throw unsupportedFrequencyAbort()
  }

  // The locked period evidence of this employee, with no branch narrowing so a
  // transferred employee keeps the full month of both branches.
  const slice = input.slice ?? await readLockedPeriodSlice(tx, session, {
    from: input.startDate,
    to: input.endDate,
    userId: profile.userId,
    employeeProfileId: profile.id,
  }, input.previousRefs)
  const classified = classifyPeriodSliceDetailed(slice, input.confirmedAbsenceIds)

  // The salary structure and its components, locked and resolved to the exact
  // input the monthly calculation expects. `isBasic` is stamped only on the
  // earning whose abbreviation names the basic salary.
  const componentInputs: LoadedSalonSlipInputs['componentInputs'] = []
  const structureRows: LoadedSalonSlipInputs['structureRows'] = []
  let structureId: string | null = null
  let structureName: string | null = null
  if (profile.salaryStructureId !== null) {
    const structures = await tx
      .select({ id: salaryStructures.id, name: salaryStructures.name, isActive: salaryStructures.isActive })
      .from(salaryStructures)
      .where(and(eq(salaryStructures.tenantId, tenantId), eq(salaryStructures.id, profile.salaryStructureId)))
      .for('share')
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
        expenseAccountId: salaryComponents.expenseAccountId,
        payableAccountId: salaryComponents.payableAccountId,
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
      .for('share')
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
        expenseAccountId: row.expenseAccountId,
        payableAccountId: row.payableAccountId,
        sortOrder: row.sortOrder,
      })
    }
  } else {
    // A profile without a structure synthesizes its Basic from the profile row.
    componentInputs.push({
      abbreviation: 'BASIC',
      componentType: 'earning',
      amount: profile.baseSalary,
      isBasic: true,
      sortOrder: 1,
    })
  }

  // Outstanding salary-deduction advances, locked in id order to serialize with
  // concurrent advance writers, before the commission streams and payout rows
  // are taken (global payroll lock order: profiles -> structures -> advances
  // -> commission streams -> payout rows).
  const advanceRows = await tx
    .select({
      id: employeeAdvances.id,
      createdAt: employeeAdvances.createdAt,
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
    .orderBy(asc(employeeAdvances.id))
    .for('update')

  // The locked advances are recovered oldest first. Each is capped at its
  // balance.
  const advances = [...advanceRows].sort((left, right) => {
    const byDate = left.createdAt.getTime() - right.createdAt.getTime()
    if (byDate !== 0) return byDate
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  })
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

  return {
    profile,
    slice,
    classified,
    componentInputs,
    structureRows,
    structureId,
    structureName,
    advanceLines,
    advanceMinor,
  }
}

/**
 * Phase 2 of preparing one salon slip: compute the exact amounts and evidence
 * from the loaded HR inputs and the selected commission statements.
 *
 * Purely in memory — it opens no query and takes no lock, so it can run after
 * the commission streams are locked without ever reacquiring an HR lock.
 */
export function finalizeSalonSlip(
  loaded: LoadedSalonSlipInputs,
  input: SalonSlipPreparationInput,
  commissions: SalonCommissionSelection,
): PreparedSalonSlip {
  const { currency, profile } = input
  const {
    slice,
    classified,
    componentInputs,
    structureRows,
    structureId,
    structureName,
    advanceLines,
    advanceMinor,
  } = loaded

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
      commissionPayables: commissions.eligible.map((item) => item.payable),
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
    commissionAmount: dbAmount11(commissions.totalPayableDb, currency),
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

  // The digest covers the stable identity of the slice, the review choices and
  // the monetary inputs — strictly excluding the volatile read time, the
  // confirmedAt stamps and the previousRevision bookkeeping.
  const confirmationPairs = input.confirmations
    .map((confirmation) => [confirmation.factId, confirmation.revision] as const)
    .sort((left, right) => left[0].localeCompare(right[0]) || left[1].localeCompare(right[1]))

  const commissionsEvidence = {
    totalPayable: commissions.totalPayableDb,
    totalApprovedDue: commissions.totalApprovedDueDb,
    totalDifference: commissions.totalDifferenceDb,
    editions: commissions.eligible,
    excluded: commissions.excluded,
  }

  const plan = planSliceReplacement([], slice, {
    currency,
    baseSalary: dbHeader.baseSalary,
    employeeName: profile.fullName,
    salaryStructureId: structureId,
    components: componentInputs,
    advances: advanceLines,
    confirmedAbsenceDates: classified.confirmedAbsenceDates,
    unpaidLeaveDates: classified.unpaidLeaveDates,
    overtimeShifts: classified.overtimeShifts,
    reviewFlags: classified.reviewFlags,
    confirmations: confirmationPairs,
    storedComponents: slipDbComponents,
    commissions: commissionsEvidence,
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
    confirmations: input.confirmations.map((confirmation) => ({
      factId: confirmation.factId,
      revision: confirmation.revision,
      confirmedBy: confirmation.confirmedBy,
      confirmedAt: confirmation.confirmedAt,
    })),
    confirmableAbsenceIds: classified.confirmableAbsenceIds,
    reviewFlags: classified.reviewFlags,
    commissions: commissionsEvidence,
  }

  return {
    profile,
    calc,
    structureId,
    structureName,
    dbHeader,
    dbComponents: slipDbComponents,
    sourceDigest: plan.digest,
    evidence,
    commissions,
  }
}

/**
 * Create one bulk salon payroll run inside the caller's transaction.
 *
 * The preparation of every eligible employee is read-only, so the first write
 * happens only after the whole run is known to fit. Any employee the run cannot
 * compute honestly refuses the whole run; an employee who already holds a live
 * slip for the period is excluded and reported in the receipt instead.
 */
export async function createSalonPayrollRunInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  ctx: SalonPayrollWriteContext,
  input: SalonRunCreateInput,
): Promise<NextResponse> {
  const { tenantId } = ctx

  // The optional branch must be an active branch of an active activity in this
  // tenant; anything else is answered as not found, so the run never leaks the
  // existence of another company's branch.
  let selectedBranch: { id: string } | null = null
  if (input.branchId !== null) {
    const branchRows = await tx
      .select({ id: branches.id })
      .from(branches)
      .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId)))
      .where(and(
        eq(branches.tenantId, tenantId),
        eq(branches.id, input.branchId),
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

  const monthStr = String(input.payrollMonth).padStart(2, '0')
  const monthText = `${input.payrollYear}-${monthStr}`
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

  // Eligible active profiles: employed over the whole civil month, on a live
  // local identity, with the requested employment types, departments and
  // branch. Their profile rows are locked in id order so a concurrent profile
  // writer serializes behind this run.
  const eligibility = [
    eq(employeeProfiles.tenantId, tenantId),
    eq(employeeProfiles.employmentStatus, 'active'),
    eq(users.tenantId, tenantId),
    eq(users.isActive, true),
    or(isNull(employeeProfiles.hireDate), lte(employeeProfiles.hireDate, endDate)),
    or(isNull(employeeProfiles.terminationDate), gte(employeeProfiles.terminationDate, startDate)),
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
    .for('update', { of: employeeProfiles })

  await requireFreshPayrollAuthorityWithScope(tx, session, ctx.actor)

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

  let hasLiveSlipExclusion = false
  const loadedInputs: Array<{ input: SalonSlipPreparationInput; loaded: LoadedSalonSlipInputs }> = []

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

    // Phase 1 loads and locks every HR input before any commission stream or
    // payout row is locked; the commission selection is added afterwards.
    const slipInput: SalonSlipPreparationInput = {
      tenantId,
      currency,
      companyName: input.companyName,
      payrollYear: input.payrollYear,
      payrollMonth: input.payrollMonth,
      startDate,
      endDate,
      calendarDays,
      profile,
      previousRefs: [],
      confirmedAbsenceIds: [],
      confirmations: [],
    }
    const loaded = await loadSalonSlipInputs(tx, session, slipInput)
    loadedInputs.push({ input: slipInput, loaded })
  }

  // An empty run is a conflict, not an empty success: no run row, no slip,
  // no reservation and no number is spent on it.
  if (loadedInputs.length === 0) {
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

  // One lock of every (userId, currency) stream, after all HR inputs are held.
  await lockCommissionStreams(
    tx,
    tenantId,
    loadedInputs.map((entry) => ({
      userId: entry.input.profile.userId,
      currency,
      periodStart: startDate,
    })),
  )

  const slips: PreparedSalonSlip[] = []
  const totals = { gross: BigInt(0), deductions: BigInt(0), employer: BigInt(0), net: BigInt(0), commission: BigInt(0) }
  for (const entry of loadedInputs) {
    const commissions = await selectSalonCommissionStatements(tx, {
      tenantId,
      userId: entry.input.profile.userId,
      startDate,
      endDate,
      currency,
      lockMode: 'share',
    })
    const prepared = finalizeSalonSlip(entry.loaded, entry.input, commissions)
    slips.push(prepared)

    const slipNetMinor = toMinor(prepared.calc.netPay, currency) -
      toMinor(prepared.dbHeader.advanceDeduction, currency)
    totals.gross += toMinor(prepared.calc.grossPay, currency)
    totals.deductions += toMinor(prepared.dbHeader.totalDeductions, currency)
    totals.employer += toMinor(prepared.calc.totalEmployerContributions, currency)
    totals.net += slipNetMinor
    totals.commission += toMinor(prepared.dbHeader.commissionAmount, currency)
  }

  // Run-level totals must fit the wide run columns before anything is written.
  dbAmount13(fromMinor(totals.gross, currency), currency)
  dbAmount13(fromMinor(totals.deductions, currency), currency)
  dbAmount13(fromMinor(totals.employer, currency), currency)
  dbAmount13(fromMinor(totals.net, currency), currency)
  dbAmount13(fromMinor(totals.commission, currency), currency)

  // The authority that opened this transaction must still be the authority
  // that commits it.
  await requireFreshPayrollAuthorityWithScope(tx, session, ctx.actor)

  const runNo = await nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.payrollRun, `PR-${input.payrollYear}-${monthStr}-`)
  const insertedRuns = await tx
    .insert(payrollRuns)
    .values({
      tenantId,
      runNo,
      payrollMonth: input.payrollMonth,
      payrollYear: input.payrollYear,
      employmentTypes: input.employmentTypes ?? null,
      departments: input.departments ?? null,
      branchId: selectedBranch?.id ?? null,
      status: 'draft',
      reviewVersion: 1,
      createdBy: ctx.actorId,
    })
    .returning()
  const run = insertedRuns[0]

  for (const slip of slips) {
    const slipNo = await nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.salarySlip, `SAL-${input.payrollYear}-${monthStr}-`)
    const insertedSlips = await tx
      .insert(salarySlips)
      .values({
        tenantId,
        slipNo,
        employeeProfileId: slip.profile.id,
        userId: slip.profile.userId,
        employeeName: slip.profile.fullName,
        payrollMonth: input.payrollMonth,
        payrollYear: input.payrollYear,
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
        createdBy: ctx.actorId,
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
      totalEmployees: slips.length,
      totalGrossPay: dbAmount13(fromMinor(totals.gross, currency), currency),
      totalDeductions: dbAmount13(fromMinor(totals.deductions, currency), currency),
      totalEmployerContributions: dbAmount13(fromMinor(totals.employer, currency), currency),
      totalNetPay: dbAmount13(fromMinor(totals.net, currency), currency),
      totalCommissions: dbAmount13(fromMinor(totals.commission, currency), currency),
      updatedAt: new Date(),
    })
    .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, run.id)))

  await ctx.audit({ entityId: run.id, version: 1, reason: 'payroll_run_created' })

  return NextResponse.json(
    {
      id: run.id,
      status: 'draft',
      reviewVersion: 1,
      totalEmployees: slips.length,
      exclusionCodes: hasLiveSlipExclusion ? ['EXISTING_LIVE_SLIP'] : [],
    },
    { status: 201, headers: { 'Cache-Control': 'private, no-store' } },
  )
}

/**
 * Create one individual salon salary slip and its one-member draft run, inside the
 * caller's transaction.
 *
 * The employee must be an active, monthly, unambiguously identified member of the
 * company without a live slip for the period; the amounts come from the same
 * locked evidence a bulk run stands on, and the receipt names both documents.
 */
export async function createSalonIndividualSlipInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  ctx: SalonPayrollWriteContext,
  input: SalonSlipCreateInput,
): Promise<NextResponse> {
  const { tenantId } = ctx

  const monthStr = String(input.payrollMonth).padStart(2, '0')
  const startDate = `${input.payrollYear}-${monthStr}-01`
  const endDate = lastDayOfMonth(`${input.payrollYear}-${monthStr}`)
  const calendarDays = Number(endDate.slice(8, 10))

  // The profile row is locked so a concurrent writer cannot change the terms of
  // the slip under it.
  const profileRows = await tx
    .select({
      id: employeeProfiles.id,
      userId: employeeProfiles.userId,
      baseSalary: employeeProfiles.baseSalary,
      salaryFrequency: employeeProfiles.salaryFrequency,
      salaryStructureId: employeeProfiles.salaryStructureId,
      employmentStatus: employeeProfiles.employmentStatus,
      hireDate: employeeProfiles.hireDate,
      terminationDate: employeeProfiles.terminationDate,
      fullName: users.fullName,
      isActive: users.isActive,
      accountId: users.accountId,
    })
    .from(employeeProfiles)
    .innerJoin(users, and(eq(users.tenantId, tenantId), eq(users.id, employeeProfiles.userId)))
    .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.id, input.employeeProfileId)))
    .for('update', { of: employeeProfiles })
    .limit(1)
  const profile = profileRows[0]
  if (!profile) {
    return NextResponse.json(
      { error: 'Employee profile not found', code: 'NOT_FOUND' },
      { status: 404 },
    )
  }

  await requireFreshPayrollAuthorityWithScope(tx, session, ctx.actor)

  const employedInRange =
    (profile.hireDate === null || profile.hireDate <= endDate) &&
    (profile.terminationDate === null || profile.terminationDate >= startDate)
  if (!profile.isActive || profile.employmentStatus !== 'active' || !employedInRange) {
    return NextResponse.json(
      {
        error: 'Employee is not eligible for a salon salary slip for this period',
        code: 'EMPLOYEE_INELIGIBLE',
      },
      { status: 400 },
    )
  }

  // A slip stands on one local identity.
  const duplicateProfiles = await tx
    .select({ id: employeeProfiles.id })
    .from(employeeProfiles)
    .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, profile.userId)))
    .limit(2)
  if (duplicateProfiles.length !== 1) throw ambiguousIdentityAbort()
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
    if (memberships.length > 1) throw ambiguousIdentityAbort()
    if (memberships.length === 0) {
      return NextResponse.json(
        {
          error: 'Employee is not eligible for a salon salary slip for this period',
          code: 'EMPLOYEE_INELIGIBLE',
        },
        { status: 400 },
      )
    }
  }

  // The unique evidence index of salary_slips allows exactly one live slip per
  // employee and period: a standalone, legacy or other-run slip is a conflict.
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
    return NextResponse.json(
      { error: 'Salary slip already exists for this period', code: 'EXISTING_LIVE_SLIP' },
      { status: 409 },
    )
  }

  const currency = await getTenantCurrency(tx, tenantId)
  if (!isSupportedCurrency(currency)) {
    throw new AbortWrite(
      NextResponse.json(
        { error: `Unsupported payroll currency: ${currency}`, code: 'UNSUPPORTED_CURRENCY' },
        { status: 400 },
      ),
    )
  }

  const slipInput: SalonSlipPreparationInput = {
    tenantId,
    currency,
    companyName: input.companyName,
    payrollYear: input.payrollYear,
    payrollMonth: input.payrollMonth,
    startDate,
    endDate,
    calendarDays,
    profile: {
      id: profile.id,
      userId: profile.userId,
      baseSalary: profile.baseSalary,
      salaryFrequency: profile.salaryFrequency,
      salaryStructureId: profile.salaryStructureId,
      fullName: profile.fullName,
      accountId: profile.accountId,
    },
    previousRefs: [],
    confirmedAbsenceIds: [],
    confirmations: [],
  }
  const loaded = await loadSalonSlipInputs(tx, session, slipInput)
  const commissions = await selectSalonCommissionStatements(tx, {
    tenantId,
    userId: slipInput.profile.userId,
    startDate,
    endDate,
    currency,
    lockMode: 'share',
  })
  const prepared = finalizeSalonSlip(loaded, slipInput, commissions)

  // The authority that opened this transaction must still be the authority
  // that commits it.
  await requireFreshPayrollAuthorityWithScope(tx, session, ctx.actor)

  // Run-level totals must fit the wide run columns before anything is written.
  dbAmount13(prepared.dbHeader.grossPay, currency)
  dbAmount13(prepared.dbHeader.totalDeductions, currency)
  dbAmount13(prepared.dbHeader.totalEmployerContributions, currency)
  dbAmount13(prepared.dbHeader.netPay, currency)
  dbAmount13(prepared.dbHeader.commissionAmount, currency)

  const runNo = await nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.payrollRun, `PR-${input.payrollYear}-${monthStr}-`)
  const insertedRuns = await tx
    .insert(payrollRuns)
    .values({
      tenantId,
      runNo,
      payrollMonth: input.payrollMonth,
      payrollYear: input.payrollYear,
      branchId: null,
      status: 'draft',
      reviewVersion: 1,
      totalEmployees: 1,
      totalGrossPay: dbAmount13(prepared.dbHeader.grossPay, currency),
      totalDeductions: dbAmount13(prepared.dbHeader.totalDeductions, currency),
      totalEmployerContributions: dbAmount13(prepared.dbHeader.totalEmployerContributions, currency),
      totalNetPay: dbAmount13(prepared.dbHeader.netPay, currency),
      totalCommissions: dbAmount13(prepared.dbHeader.commissionAmount, currency),
      createdBy: ctx.actorId,
    })
    .returning()
  const run = insertedRuns[0]

  const slipNo = await nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.salarySlip, `SAL-${input.payrollYear}-${monthStr}-`)
  const insertedSlips = await tx
    .insert(salarySlips)
    .values({
      tenantId,
      slipNo,
      employeeProfileId: prepared.profile.id,
      userId: prepared.profile.userId,
      employeeName: prepared.profile.fullName,
      payrollMonth: input.payrollMonth,
      payrollYear: input.payrollYear,
      startDate,
      endDate,
      totalWorkingDays: String(calendarDays),
      paymentDays: String(prepared.calc.paymentDays),
      baseSalary: prepared.dbHeader.baseSalary,
      grossPay: prepared.dbHeader.grossPay,
      totalDeductions: prepared.dbHeader.totalDeductions,
      totalEmployerContributions: prepared.dbHeader.totalEmployerContributions,
      netPay: prepared.dbHeader.netPay,
      commissionAmount: prepared.dbHeader.commissionAmount,
      advanceDeduction: prepared.dbHeader.advanceDeduction,
      salaryStructureId: prepared.structureId,
      salaryStructureName: prepared.structureName,
      payrollRunId: run.id,
      status: 'draft',
      createdBy: ctx.actorId,
      evidence: prepared.evidence,
    })
    .returning()
  const slip = insertedSlips[0]

  if (prepared.dbComponents.length > 0) {
    await tx.insert(salarySlipComponents).values(
      prepared.dbComponents.map((c) => ({
        tenantId,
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
      })),
    )
  }

  await ctx.audit({ entityId: run.id, version: 1, reason: 'salary_slip_created' })

  return NextResponse.json(
    {
      id: slip.id,
      payrollRunId: run.id,
      status: 'draft',
      reviewVersion: 1,
    },
    { status: 201, headers: { 'Cache-Control': 'private, no-store' } },
  )
}

/**
 * Review one salon payroll run: refresh every slip against the current locked
 * evidence and apply the caller's confirmations.
 *
 * The whole write runs under the `payroll.review` idempotency envelope of
 * {@link runPayrollWrite}: the run and its slips are locked in id order before
 * the handler sees them, the audit is written in the same transaction, and the
 * receipt `{ id, reviewVersion, slipChanges }` is checked before it is stored
 * on the key. Every roster change — a departed employee, a revoked membership,
 * a changed frequency, an ambiguous identity — answers 409
 * `PAYROLL_ROSTER_CHANGED` and rolls the whole review back; a confirmation that
 * no longer matches the fact it names answers 409
 * `CONFIRMATION_FACT_CHANGED`. An empty confirmation set still refreshes, so a
 * slip whose period changed re-digests without deductions for absence.
 */
export async function reviewSalonPayrollRun(
  session: TenantSessionContext,
  request: Request,
  runId: string,
  payload: SalonRunReviewInput,
): Promise<NextResponse> {
  const normalizedRunId = runId.toLowerCase()
  const normalizedPayload: SalonRunReviewInput = {
    reviewVersion: payload.reviewVersion,
    confirmations: payload.confirmations.map((confirmation) => ({
      ...confirmation,
      slipId: confirmation.slipId.toLowerCase(),
    })),
  }
  return runPayrollWrite(
    session,
    request,
    { operation: 'payroll.review', resourceId: normalizedRunId, payload: normalizedPayload, requireSlipChanges: true },
    async ({ tx, tenantId, actorId, actor, audit }) => {
      const abortRosterChanged = async (): Promise<never> => {
        await requireFreshPayrollAuthorityWithScope(tx, session, actor)
        throw rosterChangedAbort()
      }
      // The stored tenant row decides: a stale session business type never does.
      const storedTenants = await tx
        .select({ id: tenants.id, name: tenants.name, status: tenants.status, businessType: tenants.businessType })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('share')
        .limit(1)
      const storedTenant = storedTenants[0]
      if (!storedTenant || storedTenant.status !== 'active' || storedTenant.businessType !== 'salon') {
        throw new AbortWrite(forbidden())
      }

      // The run row is already locked by runPayrollWrite; re-read its state.
      const [run] = await tx
        .select({
          id: payrollRuns.id,
          status: payrollRuns.status,
          reviewVersion: payrollRuns.reviewVersion,
        })
        .from(payrollRuns)
        .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, normalizedRunId)))
        .limit(1)
      if (!run) {
        throw new AbortWrite(NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }))
      }
      if (run.reviewVersion === null) {
        throw new AbortWrite(
          NextResponse.json(
            { error: 'This payroll run requires the salon payroll workflow', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
            { status: 409 },
          ),
        )
      }
      if (run.status !== 'draft') {
        throw new AbortWrite(
          NextResponse.json(
            { error: 'Only draft payroll runs can be reviewed', code: 'PAYROLL_RUN_NOT_DRAFT' },
            { status: 409 },
          ),
        )
      }
      if (run.reviewVersion !== normalizedPayload.reviewVersion) {
        throw new AbortWrite(
          NextResponse.json(
            { error: 'The payroll run was reviewed by someone else; refresh and retry', code: 'PAYROLL_REVIEW_VERSION_MISMATCH' },
            { status: 409 },
          ),
        )
      }

      const currency = await getTenantCurrency(tx, tenantId)
      if (!isSupportedCurrency(currency)) {
        throw new AbortWrite(
          NextResponse.json(
            { error: `Unsupported payroll currency: ${currency}`, code: 'UNSUPPORTED_CURRENCY' },
            { status: 400 },
          ),
        )
      }

      // The slips are already locked in id order by runPayrollWrite.
      const slips = await tx
        .select()
        .from(salarySlips)
        .where(and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.payrollRunId, normalizedRunId)))
        .orderBy(asc(salarySlips.id))
      if (slips.length === 0) await abortRosterChanged()

      const slipsById = new Map(slips.map((slip) => [slip.id, slip]))

      // Shape checks of the whole confirmation set before any slip is touched.
      const seen = new Set<string>()
      for (const confirmation of normalizedPayload.confirmations) {
        if (!slipsById.has(confirmation.slipId)) {
          throw new AbortWrite(
            NextResponse.json(
              { error: 'Confirmation names a slip outside this run', code: 'UNKNOWN_CONFIRMATION_SLIP' },
              { status: 400 },
            ),
          )
        }
        const pair = `${confirmation.slipId}:${confirmation.factId}`
        if (seen.has(pair)) {
          throw new AbortWrite(
            NextResponse.json(
              { error: 'Duplicate confirmation for the same fact', code: 'DUPLICATE_CONFIRMATION' },
              { status: 400 },
            ),
          )
        }
        seen.add(pair)
      }

      // One database clock read stamps every confirmation of this review.
      const nowResult = await tx.execute<{ now: string }>(
        sql`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`,
      )
      const dbNow = nowResult.rows[0]?.now ?? new Date().toISOString()

      const confirmationsBySlip = new Map<string, Array<{ factId: string; revision: string }>>()
      for (const confirmation of normalizedPayload.confirmations) {
        const group = confirmationsBySlip.get(confirmation.slipId) ?? []
        group.push({ factId: confirmation.factId, revision: confirmation.revision })
        confirmationsBySlip.set(confirmation.slipId, group)
      }

      const slipChanges: Array<{ slipId: string; changed: boolean }> = []
      const totals = { gross: BigInt(0), deductions: BigInt(0), employer: BigInt(0), net: BigInt(0), commission: BigInt(0) }

      // Lock employee profiles, structures, components and advances in ascending
      // employeeProfileId order, matching bulk creation lock ordering.
      const slipsByProfileOrder = [...slips].sort((left, right) => {
        if (left.employeeProfileId < right.employeeProfileId) return -1
        if (left.employeeProfileId > right.employeeProfileId) return 1
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      })

      // Lock the employee profiles in ascending id order before Phase 1 loads
      // the remaining HR inputs of every slip.
      const runProfileIds = Array.from(
        new Set(slips.map((slip) => slip.employeeProfileId)),
      ).sort()
      await tx
        .select({ id: employeeProfiles.id })
        .from(employeeProfiles)
        .where(and(
          eq(employeeProfiles.tenantId, tenantId),
          inArray(employeeProfiles.id, runProfileIds),
        ))
        .orderBy(asc(employeeProfiles.id))
        .for('update')
      const loadedSlips: Array<{
        slip: (typeof slips)[number]
        input: SalonSlipPreparationInput
        loaded: LoadedSalonSlipInputs
      }> = []

      for (const slip of slipsByProfileOrder) {
        const requested = confirmationsBySlip.get(slip.id) ?? []

        // The employee must still be the person the slip was written for.
        const profileRows = await tx
          .select({
            id: employeeProfiles.id,
            userId: employeeProfiles.userId,
            baseSalary: employeeProfiles.baseSalary,
            salaryFrequency: employeeProfiles.salaryFrequency,
            salaryStructureId: employeeProfiles.salaryStructureId,
            employmentStatus: employeeProfiles.employmentStatus,
            hireDate: employeeProfiles.hireDate,
            terminationDate: employeeProfiles.terminationDate,
            fullName: users.fullName,
            isActive: users.isActive,
            accountId: users.accountId,
          })
          .from(employeeProfiles)
          .innerJoin(users, and(eq(users.tenantId, tenantId), eq(users.id, employeeProfiles.userId)))
          .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.id, slip.employeeProfileId)))
          .for('update', { of: employeeProfiles })
          .limit(1)
        const profile = profileRows[0]
        const employedInRange =
          profile !== undefined &&
          (profile.hireDate === null || profile.hireDate <= slip.endDate) &&
          (profile.terminationDate === null || profile.terminationDate >= slip.startDate)
        const samePerson = profile !== undefined && profile.userId === slip.userId
        if (
          profile === undefined ||
          !samePerson ||
          !profile.isActive ||
          profile.employmentStatus !== 'active' ||
          !employedInRange ||
          profile.salaryFrequency !== 'monthly'
        ) {
          await abortRosterChanged()
        }

        // One local identity, as at creation.
        const duplicateProfiles = await tx
          .select({ id: employeeProfiles.id })
          .from(employeeProfiles)
          .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, profile.userId)))
          .limit(2)
        if (duplicateProfiles.length !== 1) await abortRosterChanged()
        if (profile.accountId !== null) {
          const accountRows = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.tenantId, tenantId), eq(users.accountId, profile.accountId)))
            .limit(2)
          if (accountRows.length !== 1) await abortRosterChanged()
          const memberships = await tx
            .select({ id: accountTenants.id })
            .from(accountTenants)
            .where(and(
              eq(accountTenants.tenantId, tenantId),
              eq(accountTenants.accountId, profile.accountId),
              eq(accountTenants.isActive, true),
            ))
            .limit(2)
          if (memberships.length !== 1) await abortRosterChanged()
        }

        // The references the stored edition stood on, and the current slice.
        const previousRefs = revisionRefsOf(slip.evidence)
        const slice = await readLockedPeriodSlice(tx, session, {
          from: slip.startDate,
          to: slip.endDate,
          userId: slip.userId,
          employeeProfileId: profile.id,
        }, previousRefs)

        // Validate every requested confirmation against the current facts.
        const activeRows = [...slice.rows, ...slice.unresolved]
          .filter((row) => !row.tombstone && row.disposition !== 'removed')
        const activeRevisions = new Map(activeRows.map((row) => [row.id, row.revision]))
        const preClassified = classifyPeriodSliceDetailed(slice, [])
        const previousIds = new Set(previousRefs.map((ref) => ref.id))
        const validated: SalonSlipConfirmation[] = []
        for (const confirmation of requested) {
          const currentRevision = activeRevisions.get(confirmation.factId)
          if (currentRevision === undefined) {
            if (previousIds.has(confirmation.factId)) {
              throw new AbortWrite(
                NextResponse.json(
                  { error: 'A confirmed fact changed; refresh and retry', code: 'CONFIRMATION_FACT_CHANGED' },
                  { status: 409 },
                ),
              )
            }
            throw new AbortWrite(
              NextResponse.json(
                { error: 'Confirmation names an unknown fact', code: 'INVALID_CONFIRMATION' },
                { status: 400 },
              ),
            )
          }
          if (currentRevision !== confirmation.revision) {
            throw new AbortWrite(
              NextResponse.json(
                { error: 'A confirmed fact changed; refresh and retry', code: 'CONFIRMATION_FACT_CHANGED' },
                { status: 409 },
              ),
            )
          }
          if (!preClassified.confirmableAbsenceIds.includes(confirmation.factId)) {
            throw new AbortWrite(
              NextResponse.json(
                { error: 'A confirmed fact is not a confirmable absence; refresh and retry', code: 'CONFIRMATION_FACT_CHANGED' },
                { status: 409 },
              ),
            )
          }
          validated.push({
            factId: confirmation.factId,
            revision: confirmation.revision,
            confirmedBy: actorId,
            confirmedAt: dbNow,
          })
        }

        const calendarDays = Number(slip.endDate.slice(8, 10))
        const slipInput: SalonSlipPreparationInput = {
          tenantId,
          currency,
          companyName: storedTenant.name,
          payrollYear: slip.payrollYear,
          payrollMonth: slip.payrollMonth,
          startDate: slip.startDate,
          endDate: slip.endDate,
          calendarDays,
          profile: {
            id: profile.id,
            userId: profile.userId,
            baseSalary: profile.baseSalary,
            salaryFrequency: profile.salaryFrequency,
            salaryStructureId: profile.salaryStructureId,
            fullName: profile.fullName,
            accountId: profile.accountId,
          },
          previousRefs,
          confirmedAbsenceIds: validated.map((confirmation) => confirmation.factId),
          confirmations: validated,
          slice,
        }
        const loaded = await loadSalonSlipInputs(tx, session, slipInput)
        loadedSlips.push({ slip, input: slipInput, loaded })
      }

      // One lock of every (userId, currency) stream, after all HR inputs of the
      // whole run are held.
      await lockCommissionStreams(
        tx,
        tenantId,
        loadedSlips.map((entry) => ({
          userId: entry.slip.userId,
          currency,
          periodStart: entry.slip.startDate,
        })),
      )

      for (const entry of loadedSlips) {
        const { slip, input: slipInput, loaded } = entry
        const profile = slipInput.profile
        const calendarDays = slipInput.calendarDays
        const commissions = await selectSalonCommissionStatements(tx, {
          tenantId,
          userId: slip.userId,
          startDate: slip.startDate,
          endDate: slip.endDate,
          currency,
          lockMode: 'share',
        })
        const prepared = finalizeSalonSlip(loaded, slipInput, commissions)

        // A slip changed when its digest moved or any stored column would move.
        const priorDigest = isPlainRecord(slip.evidence) && typeof slip.evidence.sourceDigest === 'string'
          ? slip.evidence.sourceDigest
          : null
        const columnsDiffer =
          slip.employeeName !== profile.fullName ||
          Number(slip.totalWorkingDays) !== calendarDays ||
          Number(slip.paymentDays) !== prepared.calc.paymentDays ||
          slip.baseSalary !== prepared.dbHeader.baseSalary ||
          slip.grossPay !== prepared.dbHeader.grossPay ||
          slip.totalDeductions !== prepared.dbHeader.totalDeductions ||
          slip.totalEmployerContributions !== prepared.dbHeader.totalEmployerContributions ||
          slip.netPay !== prepared.dbHeader.netPay ||
          slip.commissionAmount !== prepared.dbHeader.commissionAmount ||
          slip.advanceDeduction !== prepared.dbHeader.advanceDeduction ||
          slip.salaryStructureId !== prepared.structureId ||
          slip.salaryStructureName !== prepared.structureName

        // Stored component lines move with their metadata, not only with the digest.
        const priorComponents = await tx
          .select({
            componentId: salarySlipComponents.componentId,
            componentName: salarySlipComponents.componentName,
            componentType: salarySlipComponents.componentType,
            abbreviation: salarySlipComponents.abbreviation,
            formulaUsed: salarySlipComponents.formulaUsed,
            amount: salarySlipComponents.amount,
            isStatutory: salarySlipComponents.isStatutory,
            doNotIncludeInTotal: salarySlipComponents.doNotIncludeInTotal,
            isPayableByEmployer: salarySlipComponents.isPayableByEmployer,
            sortOrder: salarySlipComponents.sortOrder,
          })
          .from(salarySlipComponents)
          .where(and(
            eq(salarySlipComponents.tenantId, tenantId),
            eq(salarySlipComponents.salarySlipId, slip.id),
          ))
          .orderBy(asc(salarySlipComponents.sortOrder), asc(salarySlipComponents.componentId))
        const byComponentOrder = (
          left: { sortOrder: number; componentId: string | null },
          right: { sortOrder: number; componentId: string | null },
        ): number => {
          if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder
          const leftId = left.componentId ?? ''
          const rightId = right.componentId ?? ''
          return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
        }
        const priorSorted = [...priorComponents].sort(byComponentOrder)
        const nextSorted = [...prepared.dbComponents].sort(byComponentOrder)
        const componentsDiffer =
          priorSorted.length !== nextSorted.length ||
          priorSorted.some((prior, index) => {
            const next = nextSorted[index]
            return (
              next === undefined ||
              prior.componentId !== next.componentId ||
              prior.componentName !== next.componentName ||
              prior.componentType !== next.componentType ||
              prior.abbreviation !== next.abbreviation ||
              prior.formulaUsed !== next.formulaUsed ||
              prior.amount !== next.amount ||
              prior.isStatutory !== next.isStatutory ||
              prior.doNotIncludeInTotal !== next.doNotIncludeInTotal ||
              prior.isPayableByEmployer !== next.isPayableByEmployer ||
              prior.sortOrder !== next.sortOrder
            )
          })
        const changed = priorDigest !== prepared.sourceDigest || columnsDiffer || componentsDiffer

        await tx
          .update(salarySlips)
          .set({
            employeeName: profile.fullName,
            totalWorkingDays: String(calendarDays),
            paymentDays: String(prepared.calc.paymentDays),
            baseSalary: prepared.dbHeader.baseSalary,
            grossPay: prepared.dbHeader.grossPay,
            totalDeductions: prepared.dbHeader.totalDeductions,
            totalEmployerContributions: prepared.dbHeader.totalEmployerContributions,
            netPay: prepared.dbHeader.netPay,
            commissionAmount: prepared.dbHeader.commissionAmount,
            advanceDeduction: prepared.dbHeader.advanceDeduction,
            salaryStructureId: prepared.structureId,
            salaryStructureName: prepared.structureName,
            evidence: prepared.evidence,
            updatedAt: new Date(),
          })
          .where(and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.id, slip.id)))

        await tx
          .delete(salarySlipComponents)
          .where(and(
            eq(salarySlipComponents.tenantId, tenantId),
            eq(salarySlipComponents.salarySlipId, slip.id),
          ))
        if (prepared.dbComponents.length > 0) {
          await tx.insert(salarySlipComponents).values(
            prepared.dbComponents.map((c) => ({
              tenantId,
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
            })),
          )
        }

        slipChanges.push({ slipId: slip.id, changed })
        const slipNetMinor = toMinor(prepared.calc.netPay, currency) -
          toMinor(prepared.dbHeader.advanceDeduction, currency)
        totals.gross += toMinor(prepared.calc.grossPay, currency)
        totals.deductions += toMinor(prepared.dbHeader.totalDeductions, currency)
        totals.employer += toMinor(prepared.calc.totalEmployerContributions, currency)
        totals.net += slipNetMinor
        totals.commission += toMinor(prepared.dbHeader.commissionAmount, currency)
      }

      // Run-level totals must fit the wide run columns before anything is written.
      dbAmount13(fromMinor(totals.gross, currency), currency)
      dbAmount13(fromMinor(totals.deductions, currency), currency)
      dbAmount13(fromMinor(totals.employer, currency), currency)
      dbAmount13(fromMinor(totals.net, currency), currency)
      dbAmount13(fromMinor(totals.commission, currency), currency)

      const nextVersion = normalizedPayload.reviewVersion + 1
      const updatedRuns = await tx
        .update(payrollRuns)
        .set({
          totalEmployees: slips.length,
          totalGrossPay: dbAmount13(fromMinor(totals.gross, currency), currency),
          totalDeductions: dbAmount13(fromMinor(totals.deductions, currency), currency),
          totalEmployerContributions: dbAmount13(fromMinor(totals.employer, currency), currency),
          totalNetPay: dbAmount13(fromMinor(totals.net, currency), currency),
          totalCommissions: dbAmount13(fromMinor(totals.commission, currency), currency),
          reviewVersion: nextVersion,
          updatedAt: new Date(),
        })
        .where(and(
          eq(payrollRuns.tenantId, tenantId),
          eq(payrollRuns.id, normalizedRunId),
          eq(payrollRuns.reviewVersion, normalizedPayload.reviewVersion),
        ))
        .returning({ id: payrollRuns.id })
      if (updatedRuns.length !== 1) {
        throw new AbortWrite(
          NextResponse.json(
            { error: 'The payroll run was reviewed by someone else; refresh and retry', code: 'PAYROLL_REVIEW_VERSION_MISMATCH' },
            { status: 409 },
          ),
        )
      }

      await audit({ version: nextVersion, reason: 'payroll_run_reviewed' })

      return NextResponse.json({
        id: normalizedRunId,
        reviewVersion: nextVersion,
        slipChanges: [...slipChanges].sort((left, right) =>
          left.slipId < right.slipId ? -1 : left.slipId > right.slipId ? 1 : 0,
        ),
      })
    },
  )
}

/** The review choices that are actionable: only a processor may see them. */
const REDACTED_EVIDENCE_KEYS = ['facts', 'unresolvedFacts', 'confirmableAbsenceIds', 'reviewFlags', 'confirmations'] as const

/**
 * The evidence a viewer may see.
 *
 * A processor sees the evidence as stored. A caller with `viewPayroll` only
 * sees the totals, the lines, the policy, the currency, the period, the digest,
 * the exclusions and the advances — never the actionable attendance source ids,
 * the confirmable absence ids, the review flags or the confirmations, because
 * those name exactly what the next review would act on.
 */
export function redactSlipEvidenceForViewer(evidence: unknown, canProcess: boolean): unknown {
  if (canProcess || !isPlainRecord(evidence)) return evidence
  const copy: Record<string, unknown> = { ...evidence }
  for (const key of REDACTED_EVIDENCE_KEYS) delete copy[key]
  return copy
}

export type SalonPayrollReadAuth =
  | { ok: true; isSalon: boolean; canProcess: boolean }
  | { ok: false; response: NextResponse }

/**
 * Authorize a company-scoped payroll list or detail read against the database.
 *
 * Non-salon tenants retain their existing behavior; active salon tenants require
 * a fresh local identity with active linked membership, fresh `viewPayroll`, and
 * fresh company scope, and compute `canProcess` from fresh `processPayroll`.
 */
export async function authorizeSalonPayrollRead(
  db: TenantDb,
  session: TenantSessionContext,
): Promise<SalonPayrollReadAuth> {
  const tenantId = session.user.tenantId
  const [storedTenant] = await db
    .select({ id: tenants.id, status: tenants.status, businessType: tenants.businessType })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  if (!storedTenant || (storedTenant.businessType === 'salon' && storedTenant.status !== 'active')) {
    return { ok: false, response: withPrivateNoStore(forbidden()) }
  }
  if (storedTenant.businessType !== 'salon') {
    return { ok: true, isSalon: false, canProcess: false }
  }

  const actor = await localUser(db, tenantId, session.user.id, session.user.accountId)
  if (!actor || (actor.accountId !== null && actor.membershipId === null)) {
    return { ok: false, response: withPrivateNoStore(forbidden()) }
  }
  const viewDecision = await requireFreshPermission(db, {
    userId: actor.id,
    accountId: actor.accountId,
    permission: 'viewPayroll',
  })
  if (viewDecision.kind !== 'granted') {
    return { ok: false, response: withPrivateNoStore(forbidden()) }
  }
  const freshScope = await loadBranchScope(db, tenantId, actor.id)
  requireCompanyScreen(freshScope)
  const processDecision = await requireFreshPermission(db, {
    userId: actor.id,
    accountId: actor.accountId,
    permission: 'processPayroll',
  })
  return { ok: true, isSalon: true, canProcess: processDecision.kind === 'granted' }
}
