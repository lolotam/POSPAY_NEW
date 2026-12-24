import type { AppMessages } from '@/i18n/messages'
import { isSupportedCurrency } from '@/lib/money/currencies'

export interface SalonEvidenceLeave {
  dateId: string
  paid: boolean
  state: string
}

export interface SalonEvidenceFact {
  id: string
  revision: string
  branchId: string | null
  workingDate: string
  zone: string | null
  occurrenceId: string | null
  disposition: string
  units: number
  leave: SalonEvidenceLeave | null
  decisionId: string | null
  approvedMinutes: number | null
  overtimeStatus: string | null
}

export interface SalonUnresolvedFact {
  id: string
  revision: string
  branchId: string | null
  workingDate: string
  zone: string | null
  disposition: string
}

export interface SalonReviewFlag {
  id: string
  workingDate: string
  reason: string
}

export interface SalonConfirmation {
  factId: string
  revision: string
  confirmedBy?: string
  confirmedAt?: string
}

export interface SalonSlipEvidence {
  version?: number
  company?: string
  employee?: string
  currency?: string
  startDate?: string
  endDate?: string
  calendarDays?: number
  paymentDays?: number
  baseSalary?: string
  absenceReduction?: string
  unpaidReduction?: string
  overtimePay?: string
  commissionAmount?: string
  advanceDeduction?: string
  netPay?: string
  exclusions?: string[]
  facts?: SalonEvidenceFact[]
  unresolvedFacts?: SalonUnresolvedFact[]
  confirmations?: SalonConfirmation[]
  confirmableAbsenceIds?: string[]
  reviewFlags?: SalonReviewFlag[]
}

export interface SalonPayrollRunReceipt {
  id: string
  status: string
  reviewVersion: number
  totalEmployees: number
  exclusionCodes: string[]
}

export interface SalonSlipCreateReceipt {
  id: string
  payrollRunId: string
  status: string
  reviewVersion: number
}

export interface SalonReviewReceipt {
  id: string
  reviewVersion: number
  slipChanges: Array<{ slipId: string; changed: boolean }>
}

export interface SalonPostingOutcome {
  version: 1
  autoPostSales: boolean
  processingDay: string
  currency: string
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asNullableString(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false }
  return { ok: true, value }
}

function parseLeave(raw: unknown): { ok: true; value: SalonEvidenceLeave | null } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, value: null }
  if (!isRecord(raw) || typeof raw.paid !== 'boolean') return { ok: false }
  if (raw.dateId !== undefined && typeof raw.dateId !== 'string') return { ok: false }
  if (raw.state !== undefined && typeof raw.state !== 'string') return { ok: false }
  return {
    ok: true,
    value: {
      dateId: typeof raw.dateId === 'string' ? raw.dateId : '',
      paid: raw.paid,
      state: typeof raw.state === 'string' ? raw.state : '',
    },
  }
}

function parseFact(raw: unknown): SalonEvidenceFact | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.revision !== 'string' || !raw.revision) return null
  if (typeof raw.workingDate !== 'string' || !raw.workingDate) return null
  if (raw.disposition !== undefined && typeof raw.disposition !== 'string') return null
  const branchId = asNullableString(raw.branchId)
  const zone = asNullableString(raw.zone)
  const occurrenceId = asNullableString(raw.occurrenceId)
  const decisionId = asNullableString(raw.decisionId)
  const overtimeStatus = asNullableString(raw.overtimeStatus)
  if (!branchId.ok || !zone.ok || !occurrenceId.ok || !decisionId.ok || !overtimeStatus.ok) return null
  if (raw.units !== undefined && (typeof raw.units !== 'number' || !Number.isFinite(raw.units))) return null
  if (
    raw.approvedMinutes !== null &&
    raw.approvedMinutes !== undefined &&
    (typeof raw.approvedMinutes !== 'number' || !Number.isFinite(raw.approvedMinutes))
  ) {
    return null
  }
  const leave = parseLeave(raw.leave)
  if (!leave.ok) return null
  return {
    id: raw.id,
    revision: raw.revision,
    branchId: branchId.value,
    workingDate: raw.workingDate,
    zone: zone.value,
    occurrenceId: occurrenceId.value,
    disposition: typeof raw.disposition === 'string' ? raw.disposition : '',
    units: typeof raw.units === 'number' ? raw.units : 0,
    leave: leave.value,
    decisionId: decisionId.value,
    approvedMinutes: typeof raw.approvedMinutes === 'number' ? raw.approvedMinutes : null,
    overtimeStatus: overtimeStatus.value,
  }
}

function parseUnresolved(raw: unknown): SalonUnresolvedFact | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.workingDate !== 'string' || !raw.workingDate) return null
  if (raw.revision !== undefined && typeof raw.revision !== 'string') return null
  if (raw.disposition !== undefined && typeof raw.disposition !== 'string') return null
  const branchId = asNullableString(raw.branchId)
  const zone = asNullableString(raw.zone)
  if (!branchId.ok || !zone.ok) return null
  return {
    id: raw.id,
    revision: typeof raw.revision === 'string' ? raw.revision : '',
    branchId: branchId.value,
    workingDate: raw.workingDate,
    zone: zone.value,
    disposition: typeof raw.disposition === 'string' ? raw.disposition : '',
  }
}

function parseReviewFlag(raw: unknown): SalonReviewFlag | null {
  if (!isRecord(raw)) return null
  if (typeof raw.workingDate !== 'string') return null
  if (typeof raw.reason !== 'string' || !raw.reason) return null
  if (raw.id !== undefined && typeof raw.id !== 'string') return null
  return {
    id: typeof raw.id === 'string' ? raw.id : raw.workingDate,
    workingDate: raw.workingDate,
    reason: raw.reason,
  }
}

function parseConfirmation(raw: unknown): SalonConfirmation | null {
  if (!isRecord(raw)) return null
  if (typeof raw.factId !== 'string' || !raw.factId) return null
  if (typeof raw.revision !== 'string' || !raw.revision) return null
  const confirmation: SalonConfirmation = { factId: raw.factId, revision: raw.revision }
  if (raw.confirmedBy !== undefined) {
    if (typeof raw.confirmedBy !== 'string') return null
    confirmation.confirmedBy = raw.confirmedBy
  }
  if (raw.confirmedAt !== undefined) {
    if (typeof raw.confirmedAt !== 'string') return null
    confirmation.confirmedAt = raw.confirmedAt
  }
  return confirmation
}

const EVIDENCE_KEYS = [
  'version', 'company', 'employee', 'currency', 'startDate', 'endDate', 'calendarDays',
  'paymentDays', 'baseSalary', 'absenceReduction', 'unpaidReduction', 'overtimePay',
  'commissionAmount', 'advanceDeduction', 'netPay', 'exclusions', 'facts', 'unresolvedFacts',
  'confirmations', 'confirmableAbsenceIds', 'reviewFlags',
] as const

const TEXT_KEYS = [
  'company', 'employee', 'currency', 'startDate', 'endDate', 'baseSalary', 'absenceReduction',
  'unpaidReduction', 'overtimePay', 'commissionAmount', 'advanceDeduction', 'netPay',
] as const

export function parseSalonEvidence(raw: unknown): SalonSlipEvidence | null {
  if (!isRecord(raw)) return null
  if (!EVIDENCE_KEYS.some((key) => key in raw)) return null

  const evidence: SalonSlipEvidence = {}
  for (const key of TEXT_KEYS) {
    const value = raw[key]
    if (value === undefined || value === null) continue
    if (typeof value !== 'string') return null
    evidence[key] = value
  }

  for (const key of ['calendarDays', 'paymentDays'] as const) {
    const value = raw[key]
    if (value === undefined || value === null) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
    evidence[key] = value
  }

  if (raw.version !== undefined && raw.version !== null) {
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version <= 0) return null
    evidence.version = raw.version
  }

  for (const key of ['exclusions', 'confirmableAbsenceIds'] as const) {
    const value = raw[key]
    if (value === undefined) continue
    if (!Array.isArray(value)) return null
    const texts: string[] = []
    for (const entry of value) {
      if (typeof entry !== 'string') return null
      texts.push(entry)
    }
    evidence[key] = texts
  }

  if (raw.facts !== undefined) {
    if (!Array.isArray(raw.facts)) return null
    const facts: SalonEvidenceFact[] = []
    for (const entry of raw.facts) {
      const fact = parseFact(entry)
      if (!fact) return null
      facts.push(fact)
    }
    evidence.facts = facts
  }

  if (raw.unresolvedFacts !== undefined) {
    if (!Array.isArray(raw.unresolvedFacts)) return null
    const unresolved: SalonUnresolvedFact[] = []
    for (const entry of raw.unresolvedFacts) {
      const fact = parseUnresolved(entry)
      if (!fact) return null
      unresolved.push(fact)
    }
    evidence.unresolvedFacts = unresolved
  }

  if (raw.reviewFlags !== undefined) {
    if (!Array.isArray(raw.reviewFlags)) return null
    const flags: SalonReviewFlag[] = []
    for (const entry of raw.reviewFlags) {
      const flag = parseReviewFlag(entry)
      if (!flag) return null
      flags.push(flag)
    }
    evidence.reviewFlags = flags
  }

  if (raw.confirmations !== undefined) {
    if (!Array.isArray(raw.confirmations)) return null
    const confirmations: SalonConfirmation[] = []
    for (const entry of raw.confirmations) {
      const confirmation = parseConfirmation(entry)
      if (!confirmation) return null
      confirmations.push(confirmation)
    }
    evidence.confirmations = confirmations
  }

  return evidence
}

export function hasProcessorEvidence(evidence: SalonSlipEvidence | null): boolean {
  return evidence !== null && (Array.isArray(evidence.facts) || Array.isArray(evidence.confirmableAbsenceIds))
}

export function parseSalonPayrollRunReceipt(raw: unknown): SalonPayrollRunReceipt | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (raw.status !== 'draft') return null
  if (typeof raw.reviewVersion !== 'number' || !Number.isInteger(raw.reviewVersion) || raw.reviewVersion <= 0) {
    return null
  }
  if (
    typeof raw.totalEmployees !== 'number' ||
    !Number.isInteger(raw.totalEmployees) ||
    raw.totalEmployees <= 0
  ) {
    return null
  }
  if (!Array.isArray(raw.exclusionCodes)) return null
  const exclusionCodes: string[] = []
  for (const code of raw.exclusionCodes) {
    if (typeof code !== 'string') return null
    exclusionCodes.push(code)
  }
  return {
    id: raw.id,
    status: raw.status,
    reviewVersion: raw.reviewVersion,
    totalEmployees: raw.totalEmployees,
    exclusionCodes,
  }
}

export function parseSalonSlipCreateReceipt(raw: unknown): SalonSlipCreateReceipt | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.payrollRunId !== 'string' || !raw.payrollRunId) return null
  if (raw.status !== 'draft') return null
  if (typeof raw.reviewVersion !== 'number' || !Number.isInteger(raw.reviewVersion) || raw.reviewVersion <= 0) {
    return null
  }
  return {
    id: raw.id,
    payrollRunId: raw.payrollRunId,
    status: raw.status,
    reviewVersion: raw.reviewVersion,
  }
}

export function parseSalonReviewReceipt(raw: unknown): SalonReviewReceipt | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.reviewVersion !== 'number' || !Number.isInteger(raw.reviewVersion) || raw.reviewVersion <= 0) {
    return null
  }
  if (!Array.isArray(raw.slipChanges)) return null
  const slipChanges: Array<{ slipId: string; changed: boolean }> = []
  for (const entry of raw.slipChanges) {
    if (!isRecord(entry)) return null
    if (typeof entry.slipId !== 'string' || !entry.slipId) return null
    if (typeof entry.changed !== 'boolean') return null
    slipChanges.push({ slipId: entry.slipId, changed: entry.changed })
  }
  return { id: raw.id, reviewVersion: raw.reviewVersion, slipChanges }
}

const POSTING_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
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

function parsePostingStringArray(raw: unknown, allowEmpty: boolean): string[] | null {
  if (!Array.isArray(raw)) return null
  if (!allowEmpty && raw.length === 0) return null
  const values: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0) return null
    values.push(item)
  }
  return values
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(record)
  return actual.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(record, key))
}

export function parseSalonPostingOutcome(raw: unknown): SalonPostingOutcome | null {
  if (!isRecord(raw) || !hasExactKeys(raw, POSTING_KEYS)) return null
  if (raw.version !== 1) return null

  const autoPostSales = raw.autoPostSales
  if (typeof autoPostSales !== 'boolean') return null
  const processingDay = raw.processingDay
  if (typeof processingDay !== 'string' || !POSTING_DATE_PATTERN.test(processingDay)) return null
  const currency = raw.currency
  if (typeof currency !== 'string' || !isSupportedCurrency(currency)) return null

  const outcome = raw.outcome
  if (outcome !== 'posted' && outcome !== 'skipped_auto_post_off' && outcome !== 'zero_accrual') return null

  const reason = raw.reason
  if (reason !== null && typeof reason !== 'string') return null

  let voucher: SalonPostingOutcome['voucher'] = null
  const voucherRaw = raw.voucher
  if (voucherRaw !== null) {
    if (!isRecord(voucherRaw) || !hasExactKeys(voucherRaw, ['type', 'id', 'number', 'fiscalYearId'])) {
      return null
    }
    if (
      voucherRaw.type !== 'payroll_run' ||
      typeof voucherRaw.id !== 'string' ||
      voucherRaw.id.length === 0 ||
      typeof voucherRaw.number !== 'string' ||
      voucherRaw.number.length === 0 ||
      typeof voucherRaw.fiscalYearId !== 'string' ||
      voucherRaw.fiscalYearId.length === 0
    ) {
      return null
    }
    voucher = {
      type: 'payroll_run',
      id: voucherRaw.id,
      number: voucherRaw.number,
      fiscalYearId: voucherRaw.fiscalYearId,
    }
  }

  const entryIds = parsePostingStringArray(raw.entryIds, true)
  if (entryIds === null) return null

  let mappings: Record<string, unknown> | null = null
  const mappingsRaw = raw.mappings
  if (mappingsRaw !== null) {
    if (!isRecord(mappingsRaw)) return null
    mappings = mappingsRaw
  }

  let reversal: SalonPostingOutcome['reversal'] = null
  const reversalRaw = raw.reversal
  if (reversalRaw !== null) {
    if (!isRecord(reversalRaw) || !hasExactKeys(reversalRaw, ['reversedAt', 'reversedBy', 'entryIds'])) {
      return null
    }
    const reversedEntryIds = parsePostingStringArray(reversalRaw.entryIds, false)
    if (
      typeof reversalRaw.reversedAt !== 'string' ||
      reversalRaw.reversedAt.length === 0 ||
      typeof reversalRaw.reversedBy !== 'string' ||
      reversalRaw.reversedBy.length === 0 ||
      reversedEntryIds === null
    ) {
      return null
    }
    reversal = {
      reversedAt: reversalRaw.reversedAt,
      reversedBy: reversalRaw.reversedBy,
      entryIds: reversedEntryIds,
    }
  }

  if (outcome === 'posted') {
    if (autoPostSales !== true || reason !== null || voucher === null || entryIds.length === 0) return null
  } else {
    if (outcome === 'skipped_auto_post_off' && autoPostSales !== false) return null
    if (outcome === 'zero_accrual' && autoPostSales !== true) return null
    if (reason === null || reason.length === 0) return null
    if (voucher !== null || entryIds.length !== 0 || mappings !== null || reversal !== null) return null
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

export const SALON_EXCLUSION_KEYS = { EXISTING_LIVE_SLIP: 'EXISTING_LIVE_SLIP' } as const

type SalonPayrollMessages = AppMessages['staff']['salonPayroll']
type SalonReviewFlagKey = keyof SalonPayrollMessages['reviewFlags']
type SalonPayrollErrorKey = keyof SalonPayrollMessages['errors']

export const SALON_REVIEW_FLAG_KEYS = {
  unresolved: 'unresolved',
  pending: 'pending',
  conflict: 'conflict',
  worked_on_leave: 'worked_on_leave',
  provisional: 'provisional',
  overtime_review: 'overtime_review',
  leave_paid_conflict: 'leave_paid_conflict',
} as const satisfies Record<SalonReviewFlagKey, SalonReviewFlagKey>

export const SALON_PAYROLL_ERROR_KEYS = {
  NO_ELIGIBLE_EMPLOYEES: 'NO_ELIGIBLE_EMPLOYEES',
  BRANCH_NOT_FOUND: 'BRANCH_NOT_FOUND',
  UNSUPPORTED_CURRENCY: 'UNSUPPORTED_CURRENCY',
  UNSUPPORTED_SALARY_FREQUENCY: 'UNSUPPORTED_SALARY_FREQUENCY',
  SALARY_STRUCTURE_INVALID: 'SALARY_STRUCTURE_INVALID',
  AMBIGUOUS_EMPLOYEE_IDENTITY: 'AMBIGUOUS_EMPLOYEE_IDENTITY',
  INVALID_ADVANCE_INSTALLMENT: 'INVALID_ADVANCE_INSTALLMENT',
  NEGATIVE_NET: 'NEGATIVE_NET',
  EMPLOYEE_INELIGIBLE: 'EMPLOYEE_INELIGIBLE',
  EXISTING_LIVE_SLIP: 'EXISTING_LIVE_SLIP',
  PAYROLL_RUN_NOT_DRAFT: 'PAYROLL_RUN_NOT_DRAFT',
  PAYROLL_REVIEW_VERSION_MISMATCH: 'PAYROLL_REVIEW_VERSION_MISMATCH',
  PAYROLL_ROSTER_CHANGED: 'PAYROLL_ROSTER_CHANGED',
  UNKNOWN_CONFIRMATION_SLIP: 'UNKNOWN_CONFIRMATION_SLIP',
  DUPLICATE_CONFIRMATION: 'DUPLICATE_CONFIRMATION',
  UNCONFIRMABLE_ABSENCE: 'UNCONFIRMABLE_ABSENCE',
  CONFIRMATION_FACT_CHANGED: 'CONFIRMATION_FACT_CHANGED',
  SALON_PAYROLL_WORKFLOW_REQUIRED: 'SALON_PAYROLL_WORKFLOW_REQUIRED',
  PERIOD_CHANGED: 'PERIOD_CHANGED',
  INVALID_CURSOR: 'INVALID_CURSOR',
  NOT_FOUND: 'NOT_FOUND',
  FORBIDDEN: 'FORBIDDEN',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  IN_PROGRESS: 'IN_PROGRESS',
  BASIC_INVALID: 'BASIC_INVALID',
  MONEY_OVERFLOW: 'MONEY_OVERFLOW',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_CONFIRMATION: 'INVALID_CONFIRMATION',
  PAYROLL_REVIEW_CHANGED: 'PAYROLL_REVIEW_CHANGED',
  ACCOUNTING_CONFIGURATION_REQUIRED: 'ACCOUNTING_CONFIGURATION_REQUIRED',
  ACCOUNTING_PERIOD_CLOSED: 'ACCOUNTING_PERIOD_CLOSED',
  PAYROLL_POSTING_FAILED: 'PAYROLL_POSTING_FAILED',
  PAYROLL_REVERSAL_FAILED: 'PAYROLL_REVERSAL_FAILED',
  PAYROLL_RUN_PAID: 'PAYROLL_RUN_PAID',
  PAYROLL_RUN_ALREADY_CANCELLED: 'PAYROLL_RUN_ALREADY_CANCELLED',
  PAYROLL_RUN_NOT_CANCELLABLE: 'PAYROLL_RUN_NOT_CANCELLABLE',
  USE_PAYROLL_RUN: 'USE_PAYROLL_RUN',
  ADVANCE_HAS_LIVE_RECOVERIES: 'ADVANCE_HAS_LIVE_RECOVERIES',
  ADVANCE_RECOVERY_REVERSAL_INVALID: 'ADVANCE_RECOVERY_REVERSAL_INVALID',
  GENERIC: 'GENERIC',
} as const satisfies Record<SalonPayrollErrorKey, SalonPayrollErrorKey>

export type { SalonPayrollErrorKey, SalonReviewFlagKey }

export function salonPayrollErrorKey(code: unknown, status?: number): SalonPayrollErrorKey {
  if (typeof code === 'string' && Object.hasOwn(SALON_PAYROLL_ERROR_KEYS, code)) {
    return SALON_PAYROLL_ERROR_KEYS[code as SalonPayrollErrorKey]
  }
  if (status === 403) return SALON_PAYROLL_ERROR_KEYS.FORBIDDEN
  if (status === 422) return SALON_PAYROLL_ERROR_KEYS.IDEMPOTENCY_CONFLICT
  if (status === 503) return SALON_PAYROLL_ERROR_KEYS.IN_PROGRESS
  return SALON_PAYROLL_ERROR_KEYS.GENERIC
}
