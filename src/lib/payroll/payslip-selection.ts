// The shared, client-safe payslip table selection and frozen adjustment
// reading (033 payroll corrections §4.1 / §4.2).
//
// This module carries NO 'server-only' import and NO React: the 'use client'
// HR salary-slip page, the employee self-service page, the server-only PDF
// renderer (src/lib/payroll/pdf.ts) and the frozen projection
// (src/lib/payroll/payslip.ts) all read the same predicates from here, so the
// three surfaces of one payslip can never drift apart.

/** The component fields the table selection reads, in either projection shape. */
export interface PayslipTableComponent {
  componentType: 'earning' | 'deduction'
  isPayableByEmployer: boolean
  doNotIncludeInTotal: boolean
}

export interface PayslipTableSelection<T extends PayslipTableComponent> {
  earnings: T[]
  deductions: T[]
  employerContributions: T[]
}

/**
 * The three payslip tables of one slip, selected exactly as the PDF has
 * selected them since 67ae67422: informational (`doNotIncludeInTotal`) rows
 * and employer-payable rows never enter the earnings or deductions tables,
 * and every employer-payable row appears once, in input order, in the
 * employer-contributions bucket. Element identity and order are preserved so
 * callers can key rows and run extra fields (the HR page's `id` and
 * `formulaUsed`) through unchanged.
 */
export function selectPayslipTableComponents<T extends PayslipTableComponent>(
  components: ReadonlyArray<T>,
): PayslipTableSelection<T> {
  return {
    earnings: components.filter(
      (component) =>
        component.componentType === 'earning' &&
        !component.isPayableByEmployer &&
        !component.doNotIncludeInTotal,
    ),
    deductions: components.filter(
      (component) =>
        component.componentType === 'deduction' &&
        !component.isPayableByEmployer &&
        !component.doNotIncludeInTotal,
    ),
    employerContributions: components.filter((component) => component.isPayableByEmployer),
  }
}

export interface SlipAdjustments {
  absenceReduction: string
  unpaidReduction: string
  overtimePay: string
}

const ADJUSTMENT_DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function frozenAdjustment(evidence: unknown, key: string): string {
  if (!isPlainRecord(evidence)) return '0.000'
  const value = evidence[key]
  return typeof value === 'string' && ADJUSTMENT_DECIMAL_TEXT.test(value) ? value : '0.000'
}

/**
 * The three frozen salon adjustments of one slip, read from its evidence with
 * the frozenDecimal semantics of the sanitized projection: only a plain
 * record's string values matching `-?\d+(?:\.\d+)?` pass through; every other
 * shape (null evidence, arrays, numbers, malformed or empty strings, missing
 * keys) falls back to '0.000'. Nothing else in the evidence is ever read, so
 * the viewer redaction contract stays untouched.
 */
export function readSlipAdjustments(evidence: unknown): SlipAdjustments {
  return {
    absenceReduction: frozenAdjustment(evidence, 'absenceReduction'),
    unpaidReduction: frozenAdjustment(evidence, 'unpaidReduction'),
    overtimePay: frozenAdjustment(evidence, 'overtimePay'),
  }
}
