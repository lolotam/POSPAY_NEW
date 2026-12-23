/**
 * Salary slip computation algorithm.
 * Loads employee profile + salary structure, evaluates all components,
 * and returns computed slip data.
 */

import { evaluateFormula, evaluateFormulaExact, FormulaError, type FormulaContext } from './formula-engine'
import type { TenantDb } from '@/lib/db'
import { eq, and, asc, or } from 'drizzle-orm'
import {
  MoneyRangeError,
  MoneyScaleError,
  addMoney,
  compareMoney,
  compareMoneyExact,
  fromMinor,
  isSupportedCurrency,
  mulDivMoney,
  roundMoney,
  subMoney,
  sumMoney,
  toDbAmount,
  toMinor,
  type CurrencyCode,
} from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/round'
import {
  employeeProfiles,
  salaryStructures,
  salaryStructureComponents,
  salaryComponents,
  employeeAdvances,
} from '@/lib/db/schema'

export interface ComputedComponent {
  componentId: string
  componentName: string
  componentType: 'earning' | 'deduction'
  abbreviation: string
  formulaUsed: string | null
  amount: number
  isStatutory: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  sortOrder: number
}

export interface ComputedSlipData {
  baseSalary: number
  grossPay: number
  totalDeductions: number
  totalEmployerContributions: number
  netPay: number
  commissionAmount: number
  advanceDeduction: number
  components: ComputedComponent[]
  salaryStructureId: string | null
  salaryStructureName: string | null
}

interface ComputeOptions {
  employeeProfileId: string
  payrollMonth: number
  payrollYear: number
  totalWorkingDays: number
  paymentDays: number
  commissionAmount?: number
  includeAdvanceRecovery?: boolean
}

/** Evaluates a component and rounds once at the component boundary (after any proration). */
function evaluateComponentAmount(
  formula: string | null,
  defaultAmount: number,
  context: FormulaContext,
  dependsOnPaymentDays: boolean,
  paymentDays: number,
  totalWorkingDays: number,
  currency: string,
): number {
  const raw = formula
    ? evaluateFormula(formula, context, currency, { unrounded: true })
    : defaultAmount
  if (dependsOnPaymentDays && paymentDays < totalWorkingDays) {
    return Number(mulDivMoney(toAmountText(raw), String(paymentDays), String(totalWorkingDays), currency))
  }
  return Number(roundMoney(toAmountText(raw), currency))
}

export async function computeSalarySlip(
  db: TenantDb,
  options: ComputeOptions
): Promise<ComputedSlipData> {
  const {
    employeeProfileId,
    totalWorkingDays,
    paymentDays,
    commissionAmount = 0,
    includeAdvanceRecovery = true,
  } = options

  // 1. Load employee profile
  const profile = await db.query.employeeProfiles.findFirst({
    where: eq(employeeProfiles.id, employeeProfileId),
  })

  if (!profile) {
    throw new Error('Employee profile not found')
  }

  const baseSalary = Number(profile.baseSalary) || 0

  // The currency of the tenant decides the number of decimals of every amount below.
  const currency = await getTenantCurrency(db, profile.tenantId)

  // 2. Load salary structure and its components
  let structureComponents: Array<{
    componentId: string
    name: string
    abbreviation: string
    componentType: 'earning' | 'deduction'
    formulaExpression: string | null
    defaultAmount: string | null
    overrideFormula: string | null
    overrideAmount: string | null
    isStatutory: boolean
    isFlexibleBenefit: boolean
    dependsOnPaymentDays: boolean
    doNotIncludeInTotal: boolean
    isPayableByEmployer: boolean
    sortOrder: number
  }> = []

  let salaryStructureId: string | null = null
  let salaryStructureName: string | null = null

  if (profile.salaryStructureId) {
    const structure = await db.query.salaryStructures.findFirst({
      where: eq(salaryStructures.id, profile.salaryStructureId),
    })

    if (structure && structure.isActive) {
      salaryStructureId = structure.id
      salaryStructureName = structure.name

      const sscRows = await db
        .select({
          componentId: salaryStructureComponents.componentId,
          overrideFormula: salaryStructureComponents.overrideFormula,
          overrideAmount: salaryStructureComponents.overrideAmount,
          sortOrder: salaryStructureComponents.sortOrder,
          name: salaryComponents.name,
          abbreviation: salaryComponents.abbreviation,
          componentType: salaryComponents.componentType,
          formulaExpression: salaryComponents.formulaExpression,
          defaultAmount: salaryComponents.defaultAmount,
          isStatutory: salaryComponents.isStatutory,
          isFlexibleBenefit: salaryComponents.isFlexibleBenefit,
          dependsOnPaymentDays: salaryComponents.dependsOnPaymentDays,
          doNotIncludeInTotal: salaryComponents.doNotIncludeInTotal,
          isPayableByEmployer: salaryComponents.isPayableByEmployer,
        })
        .from(salaryStructureComponents)
        .innerJoin(salaryComponents, eq(salaryStructureComponents.componentId, salaryComponents.id))
        .where(
          and(
            eq(salaryStructureComponents.structureId, profile.salaryStructureId),
            eq(salaryStructureComponents.isActive, true),
            eq(salaryComponents.isActive, true)
          )
        )
        .orderBy(asc(salaryStructureComponents.sortOrder))

      structureComponents = sscRows.map((r) => ({
        componentId: r.componentId,
        name: r.name,
        abbreviation: r.abbreviation,
        componentType: r.componentType,
        formulaExpression: r.formulaExpression,
        defaultAmount: r.defaultAmount,
        overrideFormula: r.overrideFormula,
        overrideAmount: r.overrideAmount,
        isStatutory: r.isStatutory,
        isFlexibleBenefit: r.isFlexibleBenefit,
        dependsOnPaymentDays: r.dependsOnPaymentDays,
        doNotIncludeInTotal: r.doNotIncludeInTotal,
        isPayableByEmployer: r.isPayableByEmployer,
        sortOrder: r.sortOrder,
      }))
    }
  }

  // 3. Validate pro-rate calculation inputs
  if (totalWorkingDays <= 0) {
    throw new Error('totalWorkingDays must be greater than 0')
  }
  if (paymentDays < 0) {
    throw new Error('paymentDays cannot be negative')
  }
  if (paymentDays > totalWorkingDays) {
    throw new Error('paymentDays cannot exceed totalWorkingDays')
  }

  // 4. Initialize context and totals
  const context: FormulaContext = {
    base: baseSalary,
    gross: 0,
    net: 0,
    amount: 0,
  }

  const computedComponents: ComputedComponent[] = []
  let totalEmployerContributions = 0

  // 4. Process EARNING components
  const earnings = structureComponents.filter((c) => c.componentType === 'earning')
  for (const comp of earnings) {
    const formula = comp.overrideFormula || comp.formulaExpression
    const defaultAmt = Number(comp.overrideAmount || comp.defaultAmount || 0)
    context.amount = defaultAmt

    const amount = evaluateComponentAmount(
      formula,
      defaultAmt,
      context,
      comp.dependsOnPaymentDays,
      paymentDays,
      totalWorkingDays,
      currency,
    )

    context[comp.abbreviation] = amount

    if (!comp.doNotIncludeInTotal) {
      context.gross += amount
    }

    // Add to employer contributions if payable by employer
    if (comp.isPayableByEmployer) {
      totalEmployerContributions += amount
    }

    computedComponents.push({
      componentId: comp.componentId,
      componentName: comp.name,
      componentType: 'earning',
      abbreviation: comp.abbreviation,
      formulaUsed: formula,
      amount,
      isStatutory: comp.isStatutory,
      doNotIncludeInTotal: comp.doNotIncludeInTotal,
      isPayableByEmployer: comp.isPayableByEmployer,
      sortOrder: comp.sortOrder,
    })
  }

  // 5. Add commission as an earning (not a component, but included in gross)
  if (commissionAmount > 0) {
    context.gross += commissionAmount
  }

  context.net = context.gross

  // 6. Process DEDUCTION components
  const deductions = structureComponents.filter((c) => c.componentType === 'deduction')
  for (const comp of deductions) {
    const formula = comp.overrideFormula || comp.formulaExpression
    const defaultAmt = Number(comp.overrideAmount || comp.defaultAmount || 0)
    context.amount = defaultAmt

    const amount = evaluateComponentAmount(
      formula,
      defaultAmt,
      context,
      comp.dependsOnPaymentDays,
      paymentDays,
      totalWorkingDays,
      currency,
    )

    context[comp.abbreviation] = amount

    if (!comp.doNotIncludeInTotal) {
      context.net -= amount
    }

    if (comp.isPayableByEmployer) {
      totalEmployerContributions += amount
    }

    computedComponents.push({
      componentId: comp.componentId,
      componentName: comp.name,
      componentType: 'deduction',
      abbreviation: comp.abbreviation,
      formulaUsed: formula,
      amount,
      isStatutory: comp.isStatutory,
      doNotIncludeInTotal: comp.doNotIncludeInTotal,
      isPayableByEmployer: comp.isPayableByEmployer,
      sortOrder: comp.sortOrder,
    })
  }

  // 7. Calculate advance recovery (optimized database query)
  let advanceDeductionText = roundMoney('0', currency)
  if (includeAdvanceRecovery) {
    // Use proper database filtering - Drizzle enum values should match the enum definition
    const pendingAdvances = await db.query.employeeAdvances.findMany({
      where: and(
        eq(employeeAdvances.employeeProfileId, employeeProfileId),
        // Direct enum value comparison for better type safety
        or(
          eq(employeeAdvances.status, 'disbursed'),
          eq(employeeAdvances.status, 'partially_recovered')
        )
      ),
    })

    for (const advance of pendingAdvances) {
      const balance = Number(advance.balanceAmount) || 0
      if (balance <= 0) continue

      const balanceText = roundMoney(toAmountText(advance.balanceAmount ?? 0), currency)
      // Calculate recovery amount: use installment amount if specified, otherwise use balance
      const installmentNum = Number(advance.recoveryAmountPerInstallment)
      const installmentText = installmentNum > 0
        ? roundMoney(toAmountText(advance.recoveryAmountPerInstallment!), currency)
        : balanceText
      const deductText = compareMoney(installmentText, balanceText, currency) < 0
        ? installmentText
        : balanceText
      advanceDeductionText = addMoney(advanceDeductionText, deductText, currency)
    }
  }

  const advanceDeduction = Number(roundMoney(advanceDeductionText, currency))
  context.net = Number(subMoney(toAmountText(context.net), advanceDeductionText, currency))

  // Calculate totals
  const grossPay = Number(roundMoney(toAmountText(context.gross), currency))
  const componentDeductionsText = sumMoney(
    computedComponents
      .filter((c) => c.componentType === 'deduction' && !c.doNotIncludeInTotal)
      .map((c) => toAmountText(c.amount)),
    currency
  )
  const totalDeductions = Number(
    roundMoney(addMoney(componentDeductionsText, advanceDeductionText, currency), currency)
  )
  const netPay = Number(roundMoney(toAmountText(context.net), currency))

  return {
    baseSalary,
    grossPay,
    totalDeductions,
    totalEmployerContributions: Number(roundMoney(toAmountText(totalEmployerContributions), currency)),
    netPay,
    commissionAmount,
    advanceDeduction,
    components: computedComponents,
    salaryStructureId,
    salaryStructureName,
  }
}

// ─── Exact monthly payroll calculation (032 US2) ─────────────────────────────
//
// The legacy `computeSalarySlip` above carries amounts through JS floats. The salon
// payroll must produce the same numbers on every retry and survive a KWD's third
// decimal, so this path evaluates every component over BigInt minor units with one
// rounding step per money boundary, and refuses rather than rounds away a problem.

export type PayrollCalculationErrorCode = 'INVALID_INPUT' | 'BASIC_INVALID' | 'MONEY_OVERFLOW' | 'NEGATIVE_NET'

export class PayrollCalculationError extends Error {
  readonly code: PayrollCalculationErrorCode

  constructor(code: PayrollCalculationErrorCode, message: string) {
    super(message)
    this.name = 'PayrollCalculationError'
    this.code = code
  }
}

export interface MonthlyPayrollComponentInput {
  abbreviation: string
  componentType: 'earning' | 'deduction'
  amount: string
  formula?: string
  isBasic?: boolean
  doNotIncludeInTotal?: boolean
  isPayableByEmployer?: boolean
  sortOrder: number
}

export interface MonthlyPayrollInput {
  currency: CurrencyCode
  payrollYear: number
  payrollMonth: number
  basic: string
  confirmedAbsenceDates: string[]
  unpaidLeaveDates: string[]
  overtime: { occurrenceId: string; approvedMinutes: number }[]
  commissionPayables: string[]
  components: MonthlyPayrollComponentInput[]
}

export interface MonthlyPayrollResult {
  calendarDays: number
  paymentDays: number
  absenceReduction: string
  unpaidReduction: string
  overtimePay: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  components: Array<{ abbreviation: string; amount: string }>
}

const ZERO = BigInt(0)

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A non-negative decimal string with at most three fractional digits. */
function isNonNegativeDecimal(value: unknown): value is string {
  return typeof value === 'string' && /^\d+(?:\.\d{1,3})?$/.test(value)
}

function invalidInput(message: string): PayrollCalculationError {
  return new PayrollCalculationError('INVALID_INPUT', message)
}

/** Parses `YYYY-MM-DD` and refuses a date that does not exist on the UTC calendar. */
function parseUtcCalendarDate(text: string): { year: number; month: number; day: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const year = Number(text.slice(0, 4))
  const month = Number(text.slice(5, 7))
  const day = Number(text.slice(8, 10))
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null
  return { year, month, day }
}

/**
 * The exact monthly payroll of one employee.
 *
 * Every amount enters and leaves as a 3-decimal string; all arithmetic runs on BigInt
 * minor units, so the same input always produces the same slip. A basic earning that
 * disagrees with the period basic salary, a negative net, or an amount wider than the
 * money columns refuse the whole calculation with a {@link PayrollCalculationError}.
 */
export function calculateMonthlyPayroll(input: MonthlyPayrollInput): MonthlyPayrollResult {
  if (!isPlainRecord(input)) throw invalidInput('Payroll input must be an object')
  if (typeof input.currency !== 'string' || !isSupportedCurrency(input.currency)) {
    throw invalidInput(`Unsupported payroll currency: ${String(input.currency)}`)
  }
  const currency: CurrencyCode = input.currency
  if (!Number.isInteger(input.payrollYear) || input.payrollYear < 2000 || input.payrollYear > 2100) {
    throw invalidInput(`Payroll year must be an integer between 2000 and 2100: ${String(input.payrollYear)}`)
  }
  if (!Number.isInteger(input.payrollMonth) || input.payrollMonth < 1 || input.payrollMonth > 12) {
    throw invalidInput(`Payroll month must be an integer between 1 and 12: ${String(input.payrollMonth)}`)
  }
  if (!isNonNegativeDecimal(input.basic)) {
    throw invalidInput(`Basic salary must be a non-negative decimal with at most 3 decimals: ${String(input.basic)}`)
  }
  const calendarDays = new Date(Date.UTC(input.payrollYear, input.payrollMonth, 0)).getUTCDate()

  // Every stored amount must fit `numeric(14,3)`; a wider value is a caller bug,
  // so it is refused instead of silently overflowing the column.
  const toCheckedDb = (value: string): string => {
    try {
      return toDbAmount(value, currency, { integerDigits: 11 })
    } catch (error) {
      if (error instanceof MoneyRangeError || error instanceof MoneyScaleError) {
        throw new PayrollCalculationError('MONEY_OVERFLOW', error.message)
      }
      throw error
    }
  }

  const collectDates = (values: unknown, label: string): Set<string> => {
    if (!Array.isArray(values)) throw invalidInput(`${label} dates must be an array`)
    const dates = new Set<string>()
    for (const value of values) {
      const parsed = typeof value === 'string' ? parseUtcCalendarDate(value) : null
      if (!parsed || parsed.year !== input.payrollYear || parsed.month !== input.payrollMonth) {
        throw invalidInput(`${label} date is outside ${input.payrollYear}-${String(input.payrollMonth).padStart(2, '0')}: ${String(value)}`)
      }
      dates.add(value)
    }
    return dates
  }
  const absenceSet = collectDates(input.confirmedAbsenceDates, 'Confirmed absence')
  const unpaidSet = collectDates(input.unpaidLeaveDates, 'Unpaid leave')
  for (const date of absenceSet) {
    if (unpaidSet.has(date)) {
      throw invalidInput(`Date ${date} cannot be a confirmed absence and unpaid leave at once`)
    }
  }

  if (!Array.isArray(input.overtime)) throw invalidInput('Overtime must be an array')
  for (const shift of input.overtime) {
    if (!isPlainRecord(shift)) throw invalidInput('Overtime shift must be an object')
    if (typeof shift.occurrenceId !== 'string' || shift.occurrenceId === '') {
      throw invalidInput('Overtime shift must carry a non-empty occurrenceId')
    }
    if (typeof shift.approvedMinutes !== 'number' || !Number.isInteger(shift.approvedMinutes) || shift.approvedMinutes < 0) {
      throw invalidInput(`Overtime approved minutes must be a non-negative integer: ${String(shift.approvedMinutes)}`)
    }
  }

  if (!Array.isArray(input.commissionPayables)) throw invalidInput('Commission payables must be an array')
  for (const payable of input.commissionPayables) {
    if (!isNonNegativeDecimal(payable)) {
      throw invalidInput(`Commission payable must be a non-negative decimal with at most 3 decimals: ${String(payable)}`)
    }
  }

  if (!Array.isArray(input.components)) throw invalidInput('Components must be an array')
  const seenAbbreviations = new Set<string>()
  for (const component of input.components) {
    if (!isPlainRecord(component)) throw invalidInput('Component must be an object')
    if (typeof component.abbreviation !== 'string' || component.abbreviation === '') {
      throw invalidInput('Component must carry a non-empty abbreviation')
    }
    if (seenAbbreviations.has(component.abbreviation)) {
      throw invalidInput(`Duplicate component abbreviation: ${component.abbreviation}`)
    }
    seenAbbreviations.add(component.abbreviation)
    if (component.componentType !== 'earning' && component.componentType !== 'deduction') {
      throw invalidInput(`Component type must be earning or deduction: ${String(component.componentType)}`)
    }
    if (!isNonNegativeDecimal(component.amount)) {
      throw invalidInput(`Component amount must be a non-negative decimal with at most 3 decimals: ${String(component.amount)}`)
    }
    if (!Number.isInteger(component.sortOrder)) {
      throw invalidInput(`Component sort order must be an integer: ${String(component.sortOrder)}`)
    }
    if (component.formula !== undefined && typeof component.formula !== 'string') {
      throw invalidInput('Component formula must be a string when present')
    }
  }

  const basicDb = toCheckedDb(input.basic)
  const basics = input.components.filter((c) => c.isBasic === true)
  const basicComponent: MonthlyPayrollComponentInput | undefined = basics.length === 1 ? basics[0] : undefined
  if (
    !basicComponent ||
    basicComponent.componentType !== 'earning' ||
    basicComponent.doNotIncludeInTotal === true ||
    basicComponent.isPayableByEmployer === true
  ) {
    throw new PayrollCalculationError(
      'BASIC_INVALID',
      'Exactly one basic earning component that is not excluded and not employer-payable is required',
    )
  }

  // Stable order: `sortOrder` ascending, the original index breaking the ties.
  const indexed = input.components.map((comp, originalIndex) => ({ comp, originalIndex }))
  const byInputOrder = (
    left: { comp: MonthlyPayrollComponentInput; originalIndex: number },
    right: { comp: MonthlyPayrollComponentInput; originalIndex: number },
  ) => left.comp.sortOrder - right.comp.sortOrder || left.originalIndex - right.originalIndex
  const byEvaluatedOrder = (
    left: { sortOrder: number; originalIndex: number },
    right: { sortOrder: number; originalIndex: number },
  ) => left.sortOrder - right.sortOrder || left.originalIndex - right.originalIndex
  const earnings = indexed.filter((entry) => entry.comp.componentType === 'earning').sort(byInputOrder)
  const deductions = indexed.filter((entry) => entry.comp.componentType === 'deduction').sort(byInputOrder)

  const formulaCtx: Record<string, string> = {
    base: basicDb,
    gross: toCheckedDb('0'),
    net: toCheckedDb('0'),
    amount: toCheckedDb('0'),
  }
  const evaluated: Array<{ sortOrder: number; originalIndex: number; abbreviation: string; amount: string }> = []

  // Evaluates one component through the exact formula engine (or its literal amount)
  // and refuses a negative outcome: neither earnings nor deductions may be negative.
  const evaluateComponent = (comp: MonthlyPayrollComponentInput): string => {
    formulaCtx.amount = toCheckedDb(comp.amount)
    const formula = typeof comp.formula === 'string' ? comp.formula : ''
    let amountDb: string
    if (formula.trim() !== '') {
      try {
        amountDb = evaluateFormulaExact(formula, formulaCtx, currency)
      } catch (error) {
        if (error instanceof FormulaError) {
          throw invalidInput(`Component ${comp.abbreviation}: ${error.message}`)
        }
        throw error
      }
    } else {
      amountDb = toCheckedDb(comp.amount)
    }
    if (amountDb.startsWith('-')) {
      throw invalidInput(`Component ${comp.abbreviation} evaluated to a negative amount`)
    }
    return toCheckedDb(amountDb)
  }

  let grossMinor = ZERO
  let employerMinor = ZERO

  // Earnings, in `sortOrder`, so a later formula sees the earlier abbreviations.
  for (const { comp, originalIndex } of earnings) {
    const amountDb = evaluateComponent(comp)
    if (comp.isBasic === true && compareMoneyExact(amountDb, basicDb) !== 0) {
      throw new PayrollCalculationError(
        'BASIC_INVALID',
        `Basic component ${comp.abbreviation} amount ${amountDb} does not match the period basic salary ${basicDb}`,
      )
    }
    formulaCtx[comp.abbreviation] = amountDb
    if (comp.isPayableByEmployer === true) {
      employerMinor += toMinor(amountDb, currency)
    } else if (comp.doNotIncludeInTotal !== true) {
      grossMinor += toMinor(amountDb, currency)
      formulaCtx.gross = fromMinor(grossMinor, currency)
    }
    evaluated.push({ sortOrder: comp.sortOrder, originalIndex, abbreviation: comp.abbreviation, amount: amountDb })
  }

  // D1: absence and unpaid-leave reductions over the civil calendar of the month.
  // Both are capped at the basic salary, and the unpaid line is trimmed for any
  // rounding residue, so the two reductions never overshoot the basic.
  const absenceCount = absenceSet.size
  const unpaidCount = unpaidSet.size
  const paymentDays = calendarDays - absenceCount - unpaidCount
  const basicMinor = toMinor(basicDb, currency)
  const absenceMinor = absenceCount > 0
    ? (() => {
      const raw = toMinor(toCheckedDb(mulDivMoney(basicDb, String(absenceCount), String(calendarDays), currency)), currency)
      return raw < basicMinor ? raw : basicMinor
    })()
    : ZERO
  const unpaidMinor = unpaidCount > 0
    ? (() => {
      const raw = toMinor(toCheckedDb(mulDivMoney(basicDb, String(unpaidCount), String(calendarDays), currency)), currency)
      const cap = basicMinor - absenceMinor
      return raw < cap ? raw : cap
    })()
    : ZERO
  grossMinor -= absenceMinor
  grossMinor -= unpaidMinor

  // D2: approved overtime at the basic rate over calendarDays * 480 minutes, with
  // each shift rounded separately so a shift list sums to its printed lines.
  let overtimeMinor = ZERO
  const overtimeDenominator = String(calendarDays * 480)
  for (const shift of input.overtime) {
    if (shift.approvedMinutes <= 0) continue
    const shiftPay = toCheckedDb(mulDivMoney(basicDb, String(shift.approvedMinutes), overtimeDenominator, currency))
    const shiftMinor = toMinor(shiftPay, currency)
    overtimeMinor += shiftMinor
    grossMinor += shiftMinor
    toCheckedDb(fromMinor(grossMinor, currency))
    toCheckedDb(fromMinor(overtimeMinor, currency))
  }

  // D3: outstanding commission payables reach the gross once, before any deduction.
  for (const payable of input.commissionPayables) {
    const payableDb = toCheckedDb(payable)
    grossMinor += toMinor(payableDb, currency)
    toCheckedDb(fromMinor(grossMinor, currency))
  }
  const grossDb = toCheckedDb(fromMinor(grossMinor, currency))

  // Deductions, in `sortOrder`, against a gross that is already final.
  let netMinor = grossMinor
  let deductionsMinor = ZERO
  formulaCtx.gross = grossDb
  formulaCtx.net = fromMinor(netMinor, currency)
  for (const { comp, originalIndex } of deductions) {
    const amountDb = evaluateComponent(comp)
    formulaCtx[comp.abbreviation] = amountDb
    if (comp.isPayableByEmployer === true) {
      // An employer contribution is booked beside the slip, never against the net.
      employerMinor += toMinor(amountDb, currency)
    } else if (comp.doNotIncludeInTotal !== true) {
      const minor = toMinor(amountDb, currency)
      deductionsMinor += minor
      netMinor -= minor
      formulaCtx.net = fromMinor(netMinor, currency)
    }
    evaluated.push({ sortOrder: comp.sortOrder, originalIndex, abbreviation: comp.abbreviation, amount: amountDb })
  }

  if (netMinor < ZERO) {
    throw new PayrollCalculationError('NEGATIVE_NET', 'Net pay cannot be negative')
  }

  evaluated.sort(byEvaluatedOrder)
  return {
    calendarDays,
    paymentDays,
    absenceReduction: toCheckedDb(fromMinor(absenceMinor, currency)),
    unpaidReduction: toCheckedDb(fromMinor(unpaidMinor, currency)),
    overtimePay: toCheckedDb(fromMinor(overtimeMinor, currency)),
    grossPay: grossDb,
    totalDeductions: toCheckedDb(fromMinor(deductionsMinor, currency)),
    totalEmployerContributions: toCheckedDb(fromMinor(employerMinor, currency)),
    netPay: toCheckedDb(fromMinor(netMinor, currency)),
    components: evaluated.map((entry) => ({ abbreviation: entry.abbreviation, amount: entry.amount })),
  }
}
