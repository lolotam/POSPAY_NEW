import 'server-only'
import { sql, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  PostingRequiredError,
  postIfEnabled,
} from '@/lib/accounting/post-if-enabled'
import {
  createExactGLEntries,
  lockTenantUsageForGL,
  type ExactGLAccountExpectation,
  type ExactGLAccountRow,
  type ExactGLEntryInput,
} from '@/lib/accounting/gl'
import {
  fromMinor,
  isSupportedCurrency,
  toDbAmount,
  toMinor,
  type CurrencyCode,
} from '@/lib/money'

// The strict accounting posting and reversal of a salon payroll run (032 T027).
//
// The shared `postIfEnabled` helper treats a null setting as OFF. The salon
// payroll never does: it locks the company accounting settings once, requires
// the `autoPostSales` value to be strictly boolean before any branch — even for
// zero accrual — and then posts one balanced exact voucher for the run when
// enabled and nonzero. Cancellation uses only the frozen Run.posting outcome and
// never reads the setting again.

export const PAYROLL_POSTING_SKIPPED_NOTE = 'posting skipped: auto-post off'
export const PAYROLL_ZERO_ACCRUAL_NOTE = 'posting skipped: zero accrual'

export type PayrollAccountingErrorCode =
  | 'ACCOUNTING_CONFIGURATION_REQUIRED'
  | 'ACCOUNTING_PERIOD_CLOSED'
  | 'PAYROLL_POSTING_FAILED'
  | 'PAYROLL_REVERSAL_FAILED'

export class PayrollAccountingError extends Error {
  readonly code: PayrollAccountingErrorCode
  readonly status: 409 | 500

  constructor(code: PayrollAccountingErrorCode, message: string, status: 409 | 500) {
    super(message)
    this.name = 'PayrollAccountingError'
    this.code = code
    this.status = status
  }
}

export interface LockedPayrollAccountingSettings {
  autoPostSales: boolean
  currentFiscalYearId: string | null
  defaultSalaryExpenseAccountId: string | null
  defaultSalaryPayableAccountId: string | null
  defaultEmployerContributionAccountId: string | null
  defaultStatutoryPayableAccountId: string | null
  defaultEmployeeAdvanceAccountId: string | null
}

export interface SalonPayrollPostingLineInput {
  abbreviation: string
  componentName: string
  componentType: 'earning' | 'deduction'
  amount: string
  isStatutory: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  expenseAccountId: string | null
  payableAccountId: string | null
}

export interface SalonPayrollPostingSlipInput {
  slipId: string
  slipNo: string
  grossPay: string
  netPay: string
  advanceDeduction: string
  lines: readonly SalonPayrollPostingLineInput[]
}

export interface SalonPayrollPostingInput {
  tenantId: string
  runId: string
  runNo: string
  currency: CurrencyCode
  processingDay: string
  slips: readonly SalonPayrollPostingSlipInput[]
}

export interface SalonPayrollPostingOutcome {
  version: 1
  autoPostSales: boolean
  processingDay: string
  currency: CurrencyCode
  outcome: 'posted' | 'skipped_auto_post_off' | 'zero_accrual'
  reason: string | null
  voucher: {
    type: 'payroll_run'
    id: string
    number: string
    fiscalYearId: string
  } | null
  entryIds: string[]
  mappings: Record<string, unknown> | null
  reversal: {
    reversedAt: string
    reversedBy: string
    entryIds: string[]
  } | null
}

export interface SalonPayrollPostingDeps {
  readSettings?: (tx: TenantDb, tenantId: string) => Promise<unknown>
  postIfEnabled?: typeof postIfEnabled
  createExactGLEntries?: typeof createExactGLEntries
}

type AccrualSide = 'debit' | 'credit'
type AccrualRootType = 'expense' | 'liability' | 'asset'

interface AccrualLeg {
  accountId: string
  side: AccrualSide
  rootType: AccrualRootType
  amountMinor: bigint
  label: string
}

const POSTING_KEYS = [
  'version',
  'autoPostSales',
  'processingDay',
  'currency',
  'outcome',
  'reason',
  'voucher',
  'entryIds',
  'mappings',
  'reversal',
] as const

const POSTING_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(record)
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(record, key))
  )
}

async function rawRows<T>(tx: TenantDb, query: SQL): Promise<T[]> {
  const result = await tx.execute(query)
  return ((result as { rows?: unknown[] }).rows ?? []) as T[]
}

function nullableSetting(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  throw new PayrollAccountingError(
    'ACCOUNTING_CONFIGURATION_REQUIRED',
    `Accounting setting ${field} is not a string or null`,
    409,
  )
}

/**
 * Requires the company accounting setting row to carry a strictly boolean
 * `autoPostSales` own property. A missing row, an absent value, null or any
 * non-boolean aborts before the posting branch is chosen.
 */
export function assertStrictAutoPostSetting(row: unknown): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new PayrollAccountingError(
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      'Accounting settings are missing for this company',
      409,
    )
  }
  if (!Object.prototype.hasOwnProperty.call(row, 'autoPostSales')) {
    throw new PayrollAccountingError(
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      'Accounting setting autoPostSales is missing',
      409,
    )
  }
  const value = (row as Record<string, unknown>).autoPostSales
  if (typeof value !== 'boolean') {
    throw new PayrollAccountingError(
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      'Accounting setting autoPostSales must be a boolean',
      409,
    )
  }
  return value
}

/**
 * Locks the company accounting settings row once and validates it strictly.
 */
export async function readLockedPayrollAccountingSettings(
  tx: TenantDb,
  tenantId: string,
): Promise<LockedPayrollAccountingSettings> {
  const rows = await rawRows<{
    auto_post_sales: unknown
    current_fiscal_year_id: unknown
    default_salary_expense_account_id: unknown
    default_salary_payable_account_id: unknown
    default_employer_contribution_account_id: unknown
    default_statutory_payable_account_id: unknown
    default_employee_advance_account_id: unknown
  }>(
    tx,
    sql`
      SELECT auto_post_sales,
             current_fiscal_year_id,
             default_salary_expense_account_id,
             default_salary_payable_account_id,
             default_employer_contribution_account_id,
             default_statutory_payable_account_id,
             default_employee_advance_account_id
        FROM accounting_settings
       WHERE tenant_id = ${tenantId}::uuid
         FOR UPDATE
    `,
  )
  const row = rows[0]
  const candidate: Record<string, unknown> | null = row
    ? {
        autoPostSales: row.auto_post_sales,
        currentFiscalYearId: row.current_fiscal_year_id,
        defaultSalaryExpenseAccountId: row.default_salary_expense_account_id,
        defaultSalaryPayableAccountId: row.default_salary_payable_account_id,
        defaultEmployerContributionAccountId: row.default_employer_contribution_account_id,
        defaultStatutoryPayableAccountId: row.default_statutory_payable_account_id,
        defaultEmployeeAdvanceAccountId: row.default_employee_advance_account_id,
      }
    : null
  const autoPostSales = assertStrictAutoPostSetting(candidate)
  if (candidate === null) {
    throw new PayrollAccountingError(
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      'Accounting settings are missing for this company',
      409,
    )
  }
  return {
    autoPostSales,
    currentFiscalYearId: nullableSetting(candidate.currentFiscalYearId, 'currentFiscalYearId'),
    defaultSalaryExpenseAccountId: nullableSetting(
      candidate.defaultSalaryExpenseAccountId,
      'defaultSalaryExpenseAccountId',
    ),
    defaultSalaryPayableAccountId: nullableSetting(
      candidate.defaultSalaryPayableAccountId,
      'defaultSalaryPayableAccountId',
    ),
    defaultEmployerContributionAccountId: nullableSetting(
      candidate.defaultEmployerContributionAccountId,
      'defaultEmployerContributionAccountId',
    ),
    defaultStatutoryPayableAccountId: nullableSetting(
      candidate.defaultStatutoryPayableAccountId,
      'defaultStatutoryPayableAccountId',
    ),
    defaultEmployeeAdvanceAccountId: nullableSetting(
      candidate.defaultEmployeeAdvanceAccountId,
      'defaultEmployeeAdvanceAccountId',
    ),
  }
}

/**
 * Posts the accrual of one salon payroll run under the locked company
 * accounting settings and the company processing day.
 */
export async function postSalonPayrollRun(
  tx: TenantDb,
  input: SalonPayrollPostingInput,
  deps: SalonPayrollPostingDeps = {},
): Promise<SalonPayrollPostingOutcome> {
  const { tenantId, currency } = input

  // 1. Lock and strictly validate the settings once, before any branch.
  const rawSettings = await (deps.readSettings ?? readLockedPayrollAccountingSettings)(tx, tenantId)
  const autoPostSales = assertStrictAutoPostSetting(rawSettings)
  const settingsRecord = rawSettings as Record<string, unknown>
  const settings: LockedPayrollAccountingSettings = {
    autoPostSales,
    currentFiscalYearId: nullableSetting(settingsRecord.currentFiscalYearId, 'currentFiscalYearId'),
    defaultSalaryExpenseAccountId: nullableSetting(
      settingsRecord.defaultSalaryExpenseAccountId,
      'defaultSalaryExpenseAccountId',
    ),
    defaultSalaryPayableAccountId: nullableSetting(
      settingsRecord.defaultSalaryPayableAccountId,
      'defaultSalaryPayableAccountId',
    ),
    defaultEmployerContributionAccountId: nullableSetting(
      settingsRecord.defaultEmployerContributionAccountId,
      'defaultEmployerContributionAccountId',
    ),
    defaultStatutoryPayableAccountId: nullableSetting(
      settingsRecord.defaultStatutoryPayableAccountId,
      'defaultStatutoryPayableAccountId',
    ),
    defaultEmployeeAdvanceAccountId: nullableSetting(
      settingsRecord.defaultEmployeeAdvanceAccountId,
      'defaultEmployeeAdvanceAccountId',
    ),
  }

  // 2. Explicit OFF permits submission without any voucher.
  if (!settings.autoPostSales) {
    await (deps.postIfEnabled ?? postIfEnabled)(
      { autoPostSales: false },
      async () => {
        throw new Error('Posting callback must not execute when autoPostSales is false')
      },
    )
    const outcome: SalonPayrollPostingOutcome = {
      version: 1,
      autoPostSales: false,
      processingDay: input.processingDay,
      currency,
      outcome: 'skipped_auto_post_off',
      reason: PAYROLL_POSTING_SKIPPED_NOTE,
      voucher: null,
      entryIds: [],
      mappings: null,
      reversal: null,
    }
    return Object.freeze(outcome)
  }

  const requireAccount = (accountId: string | null | undefined, label: string): string => {
    if (typeof accountId !== 'string' || accountId.length === 0) {
      throw new PayrollAccountingError(
        'ACCOUNTING_CONFIGURATION_REQUIRED',
        `Accounting configuration is missing for ${label}`,
        409,
      )
    }
    return accountId
  }

  // 3. Exact bigint minor accrual legs across every slip.
  let grossTotalMinor = BigInt(0)
  let netTotalMinor = BigInt(0)
  let advanceTotalMinor = BigInt(0)
  for (const slip of input.slips) {
    grossTotalMinor += toMinor(slip.grossPay, currency)
    netTotalMinor += toMinor(slip.netPay, currency)
    advanceTotalMinor += toMinor(slip.advanceDeduction, currency)
  }

  const legs: AccrualLeg[] = []

  if (grossTotalMinor > BigInt(0)) {
    legs.push({
      accountId: requireAccount(settings.defaultSalaryExpenseAccountId, 'salary expense'),
      side: 'debit',
      rootType: 'expense',
      amountMinor: grossTotalMinor,
      label: 'Gross salary expense',
    })
  }
  if (netTotalMinor > BigInt(0)) {
    legs.push({
      accountId: requireAccount(settings.defaultSalaryPayableAccountId, 'net salary payable'),
      side: 'credit',
      rootType: 'liability',
      amountMinor: netTotalMinor,
      label: 'Net salary payable',
    })
  }
  if (advanceTotalMinor > BigInt(0)) {
    legs.push({
      accountId: requireAccount(settings.defaultEmployeeAdvanceAccountId, 'employee advance receivable'),
      side: 'credit',
      rootType: 'asset',
      amountMinor: advanceTotalMinor,
      label: 'Employee advance recovery',
    })
  }

  for (const slip of input.slips) {
    for (const line of slip.lines) {
      const amountMinor = toMinor(line.amount, currency)
      if (amountMinor <= BigInt(0)) continue

      if (line.isPayableByEmployer) {
        legs.push({
          accountId: requireAccount(
            line.expenseAccountId ?? settings.defaultEmployerContributionAccountId,
            `employer contribution expense (${line.abbreviation})`,
          ),
          side: 'debit',
          rootType: 'expense',
          amountMinor,
          label: `Employer contribution expense - ${line.componentName}`,
        })
        legs.push({
          accountId: requireAccount(
            line.payableAccountId ?? settings.defaultStatutoryPayableAccountId,
            `employer contribution payable (${line.abbreviation})`,
          ),
          side: 'credit',
          rootType: 'liability',
          amountMinor,
          label: `Employer contribution payable - ${line.componentName}`,
        })
        continue
      }

      if (line.componentType !== 'deduction' || line.doNotIncludeInTotal) continue
      const payableAccountId = line.isStatutory
        ? requireAccount(
            line.payableAccountId ?? settings.defaultStatutoryPayableAccountId,
            `statutory deduction payable (${line.abbreviation})`,
          )
        : requireAccount(
            line.payableAccountId,
            `deduction payable (${line.abbreviation})`,
          )
      legs.push({
        accountId: payableAccountId,
        side: 'credit',
        rootType: 'liability',
        amountMinor,
        label: `Deduction payable - ${line.componentName}`,
      })
    }
  }

  let debitTotal = BigInt(0)
  let creditTotal = BigInt(0)
  for (const leg of legs) {
    if (leg.side === 'debit') debitTotal += leg.amountMinor
    else creditTotal += leg.amountMinor
  }

  // 4. Zero accrual: no postIfEnabled call, no callback, no GL rows.
  if (debitTotal === BigInt(0) && creditTotal === BigInt(0)) {
    const outcome: SalonPayrollPostingOutcome = {
      version: 1,
      autoPostSales: true,
      processingDay: input.processingDay,
      currency,
      outcome: 'zero_accrual',
      reason: PAYROLL_ZERO_ACCRUAL_NOTE,
      voucher: null,
      entryIds: [],
      mappings: null,
      reversal: null,
    }
    return Object.freeze(outcome)
  }

  // 5. Nonzero ON accrual.
  if (debitTotal !== creditTotal) {
    throw new PayrollAccountingError(
      'PAYROLL_POSTING_FAILED',
      'Payroll accrual journal is not balanced',
      500,
    )
  }

  const aggregatedByAccount = new Map<
    string,
    {
      accountId: string
      side: AccrualSide
      rootType: AccrualRootType
      amountMinor: bigint
      labels: Set<string>
    }
  >()
  for (const leg of legs) {
    const existing = aggregatedByAccount.get(leg.accountId)
    if (existing) {
      if (existing.side !== leg.side || existing.rootType !== leg.rootType) {
        throw new PayrollAccountingError(
          'ACCOUNTING_CONFIGURATION_REQUIRED',
          'An account is mapped to incompatible payroll roles',
          409,
        )
      }
      existing.amountMinor += leg.amountMinor
      existing.labels.add(leg.label)
    } else {
      aggregatedByAccount.set(leg.accountId, {
        accountId: leg.accountId,
        side: leg.side,
        rootType: leg.rootType,
        amountMinor: leg.amountMinor,
        labels: new Set([leg.label]),
      })
    }
  }
  const aggregated = Array.from(aggregatedByAccount.values()).sort((left, right) =>
    left.accountId < right.accountId ? -1 : left.accountId > right.accountId ? 1 : 0,
  )

  const zeroDb = toDbAmount('0', currency, { integerDigits: 13 })
  const entries: ExactGLEntryInput[] = aggregated.map((leg) => {
    const amountDb = toDbAmount(fromMinor(leg.amountMinor, currency), currency, {
      integerDigits: 13,
    })
    const remarks = `Payroll run ${input.runNo} - ${Array.from(leg.labels).join('; ')}`
    return leg.side === 'debit'
      ? { accountId: leg.accountId, debit: amountDb, credit: zeroDb, remarks }
      : { accountId: leg.accountId, debit: zeroDb, credit: amountDb, remarks }
  })
  if (entries.length === 0) {
    throw new PayrollAccountingError(
      'PAYROLL_POSTING_FAILED',
      'Payroll accrual journal has no legs',
      500,
    )
  }

  const fiscalYearId = requireAccount(settings.currentFiscalYearId, 'current fiscal year')
  // Station 0189: the row of the usage of the company comes BEFORE the
  // year of the voucher (slot 12 before slot 13 of docs/pospay/LOCK_ORDER.md),
  // so a writer of the ledger never meets a writer of a tracked table in the
  // opposite order (40P01).
  await lockTenantUsageForGL(tx, tenantId)

  const periodRows = await rawRows<{
    id: string
    name: string
    start_date: string
    end_date: string
    is_closed: boolean
  }>(
    tx,
    sql`
      SELECT id, name, start_date::text AS start_date, end_date::text AS end_date, is_closed
        FROM fiscal_years
       WHERE tenant_id = ${tenantId}::uuid
         AND id = ${fiscalYearId}::uuid
         FOR SHARE
    `,
  )
  const period = periodRows[0]
  if (!period) {
    throw new PayrollAccountingError(
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      'The current fiscal year is missing or not one of this company',
      409,
    )
  }
  if (period.is_closed) {
    throw new PayrollAccountingError(
      'ACCOUNTING_PERIOD_CLOSED',
      `The fiscal year ${period.name} is closed`,
      409,
    )
  }
  if (input.processingDay < period.start_date || input.processingDay > period.end_date) {
    throw new PayrollAccountingError(
      'ACCOUNTING_PERIOD_CLOSED',
      `The processing day is outside the open fiscal year ${period.name}`,
      409,
    )
  }

  const accounts: ExactGLAccountExpectation[] = aggregated.map((leg) => ({
    accountId: leg.accountId,
    check: (row: ExactGLAccountRow | null) => {
      if (
        row === null ||
        !row.is_active ||
        row.is_group ||
        row.currency !== currency ||
        row.root_type !== leg.rootType
      ) {
        throw new PayrollAccountingError(
          'ACCOUNTING_CONFIGURATION_REQUIRED',
          `The account selected for the ${leg.rootType} payroll leg is not an active ${leg.rootType} account in ${currency}`,
          409,
        )
      }
    },
  }))

  let postingRaw: unknown = undefined
  try {
    postingRaw = await (deps.postIfEnabled ?? postIfEnabled)(
      { autoPostSales: true },
      async () =>
        tx.transaction(async (sp) =>
          (deps.createExactGLEntries ?? createExactGLEntries)(sp as unknown as TenantDb, {
            tenantId,
            postingDate: input.processingDay,
            voucherType: 'payroll_run',
            voucherId: input.runId,
            voucherNumber: input.runNo,
            fiscalYearId: period.id,
            entries,
            accounts,
          }),
        ),
    )
  } catch (error) {
    if (error instanceof PayrollAccountingError) throw error
    if (error instanceof PostingRequiredError) {
      throw new PayrollAccountingError('PAYROLL_POSTING_FAILED', error.message, 500)
    }
    const message = error instanceof Error ? error.message : 'Payroll posting failed'
    throw new PayrollAccountingError('PAYROLL_POSTING_FAILED', message, 500)
  }

  if (
    !isPlainRecord(postingRaw) ||
    postingRaw.autoPostSales !== true ||
    !Array.isArray(postingRaw.result)
  ) {
    throw new PayrollAccountingError(
      'PAYROLL_POSTING_FAILED',
      'The payroll posting returned no voucher',
      500,
    )
  }
  const rawEntryIds: unknown[] = postingRaw.result
  if (
    rawEntryIds.length !== entries.length ||
    rawEntryIds.some((id) => typeof id !== 'string' || id.length === 0)
  ) {
    throw new PayrollAccountingError(
      'PAYROLL_POSTING_FAILED',
      'The payroll posting returned an unexpected voucher entry list',
      500,
    )
  }
  const entryIds = rawEntryIds as string[]

  const mappings: Record<string, unknown> = {
    salaryExpenseAccountId: settings.defaultSalaryExpenseAccountId,
    salaryPayableAccountId: settings.defaultSalaryPayableAccountId,
    employerContributionExpenseAccountId: settings.defaultEmployerContributionAccountId,
    statutoryPayableAccountId: settings.defaultStatutoryPayableAccountId,
    employeeAdvanceAccountId: settings.defaultEmployeeAdvanceAccountId,
    accounts: aggregated.map((leg) => ({
      accountId: leg.accountId,
      side: leg.side,
      rootType: leg.rootType,
    })),
  }

  const outcome: SalonPayrollPostingOutcome = {
    version: 1,
    autoPostSales: true,
    processingDay: input.processingDay,
    currency,
    outcome: 'posted',
    reason: null,
    voucher: {
      type: 'payroll_run',
      id: input.runId,
      number: input.runNo,
      fiscalYearId: period.id,
    },
    entryIds,
    mappings,
    reversal: null,
  }
  return Object.freeze(outcome)
}

/**
 * Strict structural validator of the frozen `payroll_runs.posting` JSONB.
 */
export function parseSalonPayrollPosting(raw: unknown): SalonPayrollPostingOutcome {
  const malformed = (): PayrollAccountingError =>
    new PayrollAccountingError('PAYROLL_REVERSAL_FAILED', 'Stored payroll posting is malformed', 500)

  if (!isPlainRecord(raw) || !hasExactKeys(raw, POSTING_KEYS)) throw malformed()
  if (raw.version !== 1) throw malformed()

  const autoPostSales = raw.autoPostSales
  if (typeof autoPostSales !== 'boolean') throw malformed()

  const processingDay = raw.processingDay
  if (typeof processingDay !== 'string' || !POSTING_DATE_PATTERN.test(processingDay)) throw malformed()

  const currency = raw.currency
  if (typeof currency !== 'string' || !isSupportedCurrency(currency)) throw malformed()

  const outcome = raw.outcome
  if (
    outcome !== 'posted' &&
    outcome !== 'skipped_auto_post_off' &&
    outcome !== 'zero_accrual'
  ) {
    throw malformed()
  }

  const reason = raw.reason
  if (reason !== null && typeof reason !== 'string') throw malformed()

  const voucherRaw = raw.voucher
  let voucher: SalonPayrollPostingOutcome['voucher'] = null
  if (voucherRaw !== null) {
    if (!isPlainRecord(voucherRaw) || !hasExactKeys(voucherRaw, ['type', 'id', 'number', 'fiscalYearId'])) {
      throw malformed()
    }
    if (voucherRaw.type !== 'payroll_run') throw malformed()
    if (
      typeof voucherRaw.id !== 'string' ||
      voucherRaw.id.length === 0 ||
      typeof voucherRaw.number !== 'string' ||
      voucherRaw.number.length === 0 ||
      typeof voucherRaw.fiscalYearId !== 'string' ||
      voucherRaw.fiscalYearId.length === 0
    ) {
      throw malformed()
    }
    voucher = {
      type: 'payroll_run',
      id: voucherRaw.id,
      number: voucherRaw.number,
      fiscalYearId: voucherRaw.fiscalYearId,
    }
  }

  if (!Array.isArray(raw.entryIds)) throw malformed()
  const entryIdsRaw: unknown[] = raw.entryIds
  const entryIds: string[] = []
  for (const id of entryIdsRaw) {
    if (typeof id !== 'string' || id.length === 0) throw malformed()
    entryIds.push(id)
  }

  let mappings: Record<string, unknown> | null = null
  const mappingsRaw = raw.mappings
  if (mappingsRaw !== null) {
    if (!isPlainRecord(mappingsRaw)) throw malformed()
    mappings = mappingsRaw
  }

  const reversalRaw = raw.reversal
  let reversal: SalonPayrollPostingOutcome['reversal'] = null
  if (reversalRaw !== null) {
    if (!isPlainRecord(reversalRaw) || !hasExactKeys(reversalRaw, ['reversedAt', 'reversedBy', 'entryIds'])) {
      throw malformed()
    }
    const reversedEntryIdsRaw = reversalRaw.entryIds
    if (
      typeof reversalRaw.reversedAt !== 'string' ||
      reversalRaw.reversedAt.length === 0 ||
      typeof reversalRaw.reversedBy !== 'string' ||
      reversalRaw.reversedBy.length === 0 ||
      !Array.isArray(reversedEntryIdsRaw) ||
      reversedEntryIdsRaw.length === 0
    ) {
      throw malformed()
    }
    const reversedEntryIds: string[] = []
    for (const id of reversedEntryIdsRaw) {
      if (typeof id !== 'string' || id.length === 0) throw malformed()
      reversedEntryIds.push(id)
    }
    reversal = {
      reversedAt: reversalRaw.reversedAt,
      reversedBy: reversalRaw.reversedBy,
      entryIds: reversedEntryIds,
    }
  }

  if (outcome === 'posted') {
    if (autoPostSales !== true) throw malformed()
    if (reason !== null) throw malformed()
    if (voucher === null) throw malformed()
    if (entryIds.length === 0) throw malformed()
  } else {
    if (outcome === 'skipped_auto_post_off' && autoPostSales !== false) throw malformed()
    if (outcome === 'zero_accrual' && autoPostSales !== true) throw malformed()
    if (reason === null || reason.length === 0) throw malformed()
    if (voucher !== null) throw malformed()
    if (entryIds.length !== 0) throw malformed()
    if (mappings !== null) throw malformed()
    if (reversal !== null) throw malformed()
  }

  return {
    version: 1,
    autoPostSales,
    processingDay,
    currency,
    outcome,
    reason,
    voucher,
    entryIds,
    mappings,
    reversal,
  }
}

/**
 * Reverses the frozen posting of a completed run, using only the stored
 * Run.posting outcome and never reading the current accounting setting.
 */
export async function reverseSalonPayrollRunPosting(
  tx: TenantDb,
  input: {
    tenantId: string
    runId: string
    actorId: string
    posting: unknown
    reversedAt: string
  },
): Promise<{
  reversed: boolean
  entryIds: string[]
  updatedPosting: SalonPayrollPostingOutcome
}> {
  const parsed = parseSalonPayrollPosting(input.posting)

  if (parsed.outcome === 'skipped_auto_post_off' || parsed.outcome === 'zero_accrual') {
    return { reversed: false, entryIds: [], updatedPosting: parsed }
  }

  const voucher = parsed.voucher
  const entryIds = parsed.entryIds
  if (
    voucher === null ||
    voucher.type !== 'payroll_run' ||
    voucher.id !== input.runId ||
    entryIds.length === 0 ||
    parsed.reversal !== null
  ) {
    throw new PayrollAccountingError(
      'PAYROLL_REVERSAL_FAILED',
      'Stored payroll posting cannot be reversed',
      500,
    )
  }

  const originalRows = await rawRows<{
    id: string
    account_id: string
    debit: string
    credit: string
    posting_date: string
    fiscal_year_id: string | null
    voucher_number: string | null
    remarks: string | null
  }>(
    tx,
    sql`
      SELECT id,
             account_id,
             debit::text AS debit,
             credit::text AS credit,
             posting_date::text AS posting_date,
             fiscal_year_id,
             voucher_number,
             remarks
        FROM gl_entries
       WHERE tenant_id = ${input.tenantId}::uuid
         AND voucher_type = 'payroll_run'
         AND voucher_id = ${input.runId}::uuid
       ORDER BY id
    `,
  )

  if (
    originalRows.some(
      (row) =>
        (row.remarks?.startsWith('Reversal:') ?? false) ||
        (row.voucher_number?.startsWith('REV-') ?? false),
    )
  ) {
    throw new PayrollAccountingError(
      'PAYROLL_REVERSAL_FAILED',
      'Stored payroll posting has already been reversed',
      500,
    )
  }

  const expectedIds = new Set(entryIds)
  if (
    originalRows.length === 0 ||
    originalRows.length !== entryIds.length ||
    expectedIds.size !== entryIds.length ||
    originalRows.some((row) => !expectedIds.has(row.id)) ||
    originalRows.some((row) => row.fiscal_year_id !== voucher.fiscalYearId)
  ) {
    throw new PayrollAccountingError(
      'PAYROLL_REVERSAL_FAILED',
      'Stored payroll posting entries do not match the frozen voucher',
      500,
    )
  }

  const originalPostingDate = originalRows[0]?.posting_date
  if (!originalPostingDate) {
    throw new PayrollAccountingError(
      'PAYROLL_REVERSAL_FAILED',
      'Stored payroll posting has no posting date',
      500,
    )
  }

  // Station 0189: the row of the usage of the company comes BEFORE the
  // year of the voucher (slot 12 before slot 13 of docs/pospay/LOCK_ORDER.md),
  // so a writer of the ledger never meets a writer of a tracked table in the
  // opposite order (40P01).
  await lockTenantUsageForGL(tx, input.tenantId)

  const fiscalRows = await rawRows<{
    id: string
    name: string
    start_date: string
    end_date: string
    is_closed: boolean
  }>(
    tx,
    sql`
      SELECT id, name, start_date::text AS start_date, end_date::text AS end_date, is_closed
        FROM fiscal_years
       WHERE tenant_id = ${input.tenantId}::uuid
         AND id = ${voucher.fiscalYearId}::uuid
         FOR SHARE
    `,
  )
  const period = fiscalRows[0]
  if (!period) {
    throw new PayrollAccountingError(
      'PAYROLL_REVERSAL_FAILED',
      'The fiscal year of the payroll voucher is missing',
      500,
    )
  }
  if (
    period.is_closed ||
    originalPostingDate < period.start_date ||
    originalPostingDate > period.end_date
  ) {
    throw new PayrollAccountingError(
      'ACCOUNTING_PERIOD_CLOSED',
      `The fiscal year ${period.name} is closed or outside the voucher posting date`,
      409,
    )
  }

  const reversalEntries: ExactGLEntryInput[] = originalRows.map((original) => ({
    accountId: original.account_id,
    debit: original.credit,
    credit: original.debit,
    remarks: (`Reversal: ${original.remarks ?? ''}`).trim(),
  }))

  let reversedIds: string[] = []
  try {
    reversedIds = await tx.transaction(async (sp) =>
      createExactGLEntries(sp as unknown as TenantDb, {
        tenantId: input.tenantId,
        postingDate: originalPostingDate,
        voucherType: 'payroll_run',
        voucherId: input.runId,
        voucherNumber: `REV-${voucher.number}`,
        fiscalYearId: voucher.fiscalYearId,
        entries: reversalEntries,
      }),
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/\bclosed\b|\boutside the fiscal year\b/i.test(message)) {
      throw new PayrollAccountingError('ACCOUNTING_PERIOD_CLOSED', message, 409)
    }
    throw new PayrollAccountingError('PAYROLL_REVERSAL_FAILED', message, 500)
  }

  if (!Array.isArray(reversedIds) || reversedIds.length !== entryIds.length) {
    throw new PayrollAccountingError(
      'PAYROLL_REVERSAL_FAILED',
      'Expected payroll reversal entries were missing',
      500,
    )
  }

  const updatedPosting: SalonPayrollPostingOutcome = Object.freeze({
    ...parsed,
    reversal: {
      reversedAt: input.reversedAt,
      reversedBy: input.actorId,
      entryIds: reversedIds,
    },
  })
  return { reversed: true, entryIds: reversedIds, updatedPosting }
}
