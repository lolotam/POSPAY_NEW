import 'server-only'
import { NextResponse } from 'next/server'
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm'
import {
  advanceRecoveryRecords,
  salarySlipComponents,
  salarySlips,
  tenants,
} from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { localUser, type Identity } from '@/lib/attendance/access'
import { withPrivateNoStore } from '@/lib/payroll/transaction'
import { fromMinor, toMinor } from '@/lib/money'

// The sanitized payslip projections of the salon payroll (033 T065 / 032 T038):
// one own list item, one own detail and the frozen projection the PDF renders.
// The private attendance evidence and the source identifiers never leave this
// module: every output object is built field by field.

export type PayslipLocale = 'ar' | 'en'

/** Parses the `locale` query parameter: absent or empty defaults to English. */
export function parsePayslipLocale(raw: string | null): PayslipLocale | null {
  if (raw === null || raw === '') return 'en'
  if (raw === 'ar' || raw === 'en') return raw
  return null
}

/** The safe filename segment of a slip number. */
export function sanitizeSlipFilenameSegment(slipNo: string): string {
  const cleaned = slipNo
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned.length > 0 ? cleaned : 'payslip'
}

/** The attachment filename of a payslip PDF. */
export function sanitizePayslipFilename(slipNo: string, locale: PayslipLocale): string {
  return `payslip-${sanitizeSlipFilenameSegment(slipNo)}-${locale}.pdf`
}

export interface PayslipComponentProjection {
  componentName: string
  componentType: 'earning' | 'deduction'
  abbreviation: string
  amount: string
  isStatutory: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  sortOrder: number
}

export interface MySalarySlipListItem {
  id: string
  slipNo: string
  companyName: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  startDate: string
  endDate: string
  currency: string
  totalWorkingDays: string
  paymentDays: string
  baseSalary: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  commissionAmount: string
  advanceDeduction: string
  status: 'submitted'
  paidAt: string | null
}

export interface PayslipProjection {
  id: string
  slipNo: string
  companyName: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  startDate: string
  endDate: string
  currency: string
  totalWorkingDays: string
  paymentDays: string
  baseSalary: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  commissionAmount: string
  advanceDeduction: string
  advanceRemainingBalance: string | null
  adjustments: {
    absenceReduction: string
    unpaidReduction: string
    overtimePay: string
  }
  status: 'submitted'
  paidAt: string | null
  components: PayslipComponentProjection[]
}

export type MySalarySlipDetail = PayslipProjection

/** The frozen slip row fields the projection builders read. */
export interface PayslipSlipSource {
  id: string
  slipNo: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  startDate: string
  endDate: string
  totalWorkingDays: string
  paymentDays: string
  baseSalary: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  commissionAmount: string
  advanceDeduction: string
  paidAt: Date | string | null
  evidence: unknown
}

export interface PayslipTenantSource {
  name: string
  currency: string
}

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function frozenText(evidence: unknown, key: string, fallback: string): string {
  if (!isPlainRecord(evidence)) return fallback
  const value = evidence[key]
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

function frozenDecimal(evidence: unknown, key: string): string {
  if (!isPlainRecord(evidence)) return '0.000'
  const value = evidence[key]
  return typeof value === 'string' && DECIMAL_TEXT.test(value) ? value : '0.000'
}

function isoPaidAt(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

/** Builds one sanitized own list item from the frozen slip row. */
export function buildMySalarySlipListItem(
  slip: PayslipSlipSource,
  tenant: PayslipTenantSource,
): MySalarySlipListItem {
  return {
    id: slip.id,
    slipNo: slip.slipNo,
    companyName: frozenText(slip.evidence, 'company', tenant.name),
    employeeName: frozenText(slip.evidence, 'employee', slip.employeeName),
    payrollMonth: slip.payrollMonth,
    payrollYear: slip.payrollYear,
    startDate: slip.startDate,
    endDate: slip.endDate,
    currency: frozenText(slip.evidence, 'currency', tenant.currency || 'KWD'),
    totalWorkingDays: slip.totalWorkingDays,
    paymentDays: slip.paymentDays,
    baseSalary: slip.baseSalary,
    grossPay: slip.grossPay,
    totalDeductions: slip.totalDeductions,
    totalEmployerContributions: slip.totalEmployerContributions,
    netPay: slip.netPay,
    commissionAmount: slip.commissionAmount,
    advanceDeduction: slip.advanceDeduction,
    status: 'submitted',
    paidAt: isoPaidAt(slip.paidAt),
  }
}

/** Builds the sanitized own detail / PDF projection from the frozen slip row. */
export function buildMySalarySlipDetail(
  slip: PayslipSlipSource,
  tenant: PayslipTenantSource,
  components: readonly PayslipComponentProjection[],
  advanceRemainingBalance: string | null,
): MySalarySlipDetail {
  return {
    id: slip.id,
    slipNo: slip.slipNo,
    companyName: frozenText(slip.evidence, 'company', tenant.name),
    employeeName: frozenText(slip.evidence, 'employee', slip.employeeName),
    payrollMonth: slip.payrollMonth,
    payrollYear: slip.payrollYear,
    startDate: slip.startDate,
    endDate: slip.endDate,
    currency: frozenText(slip.evidence, 'currency', tenant.currency || 'KWD'),
    totalWorkingDays: slip.totalWorkingDays,
    paymentDays: slip.paymentDays,
    baseSalary: slip.baseSalary,
    grossPay: slip.grossPay,
    totalDeductions: slip.totalDeductions,
    totalEmployerContributions: slip.totalEmployerContributions,
    netPay: slip.netPay,
    commissionAmount: slip.commissionAmount,
    advanceDeduction: slip.advanceDeduction,
    advanceRemainingBalance,
    adjustments: {
      absenceReduction: frozenDecimal(slip.evidence, 'absenceReduction'),
      unpaidReduction: frozenDecimal(slip.evidence, 'unpaidReduction'),
      overtimePay: frozenDecimal(slip.evidence, 'overtimePay'),
    },
    status: 'submitted',
    paidAt: isoPaidAt(slip.paidAt),
    components: components.map((component) => ({
      componentName: component.componentName,
      componentType: component.componentType,
      abbreviation: component.abbreviation,
      amount: component.amount,
      isStatutory: component.isStatutory,
      doNotIncludeInTotal: component.doNotIncludeInTotal,
      isPayableByEmployer: component.isPayableByEmployer,
      sortOrder: component.sortOrder,
    })),
  }
}

export type OwnSalarySlipReadAuth =
  | { ok: true; actor: Identity }
  | { ok: false; response: NextResponse }

/**
 * Authorizes an own salary slip read inside the tenant transaction: an active
 * salon company, a fresh local identity with an active membership and fresh
 * `viewOwnPaySlips`. A refusal carries `Cache-Control: private, no-store`.
 */
export async function authorizeOwnSalarySlipRead(
  db: TenantDb,
  session: TenantSessionContext,
): Promise<OwnSalarySlipReadAuth> {
  const tenantId = session.user.tenantId
  const [tenant] = await db
    .select({ id: tenants.id, status: tenants.status, businessType: tenants.businessType })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  if (!tenant || (tenant.businessType === 'salon' && tenant.status !== 'active')) {
    return {
      ok: false,
      response: withPrivateNoStore(NextResponse.json({ error: 'Forbidden' }, { status: 403 })),
    }
  }

  const actor = await localUser(db, tenantId, session.user.id, session.user.accountId)
  if (!actor || (actor.accountId !== null && actor.membershipId === null)) {
    return {
      ok: false,
      response: withPrivateNoStore(NextResponse.json({ error: 'Forbidden' }, { status: 403 })),
    }
  }

  const decision = await requireFreshPermission(db, {
    userId: actor.id,
    accountId: actor.accountId,
    permission: 'viewOwnPaySlips',
  })
  if (decision.kind !== 'granted') {
    return {
      ok: false,
      response: withPrivateNoStore(NextResponse.json({ error: 'Forbidden' }, { status: 403 })),
    }
  }

  return { ok: true, actor }
}

async function loadAdvanceRemainingBalance(
  db: TenantDb,
  tenantId: string,
  slipId: string,
  currency: string,
): Promise<string | null> {
  const rows = await db
    .select({ balanceAfter: advanceRecoveryRecords.balanceAfter })
    .from(advanceRecoveryRecords)
    .where(and(
      eq(advanceRecoveryRecords.tenantId, tenantId),
      eq(advanceRecoveryRecords.salarySlipId, slipId),
      isNotNull(advanceRecoveryRecords.appliedAt),
      isNull(advanceRecoveryRecords.reversedAt),
    ))
  if (rows.length === 0) return null

  let totalMinor = BigInt(0)
  for (const row of rows) {
    totalMinor += toMinor(row.balanceAfter, currency)
  }
  return fromMinor(totalMinor, currency)
}

/**
 * Loads one submitted slip of the tenant as its sanitized projection.
 * `ownUserId` narrows the read to that person's own slips.
 */
export async function loadPayslipProjectionById(
  db: TenantDb,
  tenantId: string,
  slipId: string,
  opts: { ownUserId?: string } = {},
): Promise<PayslipProjection | null> {
  const conditions = [
    eq(salarySlips.tenantId, tenantId),
    eq(salarySlips.id, slipId),
    eq(salarySlips.status, 'submitted'),
  ]
  if (opts.ownUserId !== undefined) {
    conditions.push(eq(salarySlips.userId, opts.ownUserId))
  }

  const [slip] = await db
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
    .where(and(...conditions))
    .limit(1)
  if (!slip) return null

  const [tenant] = await db
    .select({ name: tenants.name, currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  if (!tenant) return null

  const components = await db
    .select({
      componentName: salarySlipComponents.componentName,
      componentType: salarySlipComponents.componentType,
      abbreviation: salarySlipComponents.abbreviation,
      amount: salarySlipComponents.amount,
      isStatutory: salarySlipComponents.isStatutory,
      doNotIncludeInTotal: salarySlipComponents.doNotIncludeInTotal,
      isPayableByEmployer: salarySlipComponents.isPayableByEmployer,
      sortOrder: salarySlipComponents.sortOrder,
    })
    .from(salarySlipComponents)
    .where(and(
      eq(salarySlipComponents.tenantId, tenantId),
      eq(salarySlipComponents.salarySlipId, slipId),
    ))
    .orderBy(asc(salarySlipComponents.sortOrder), asc(salarySlipComponents.id))

  const currency = frozenText(slip.evidence, 'currency', tenant.currency || 'KWD')
  const advanceRemainingBalance = await loadAdvanceRemainingBalance(
    db,
    tenantId,
    slipId,
    currency,
  )

  return buildMySalarySlipDetail(slip, tenant, components, advanceRemainingBalance)
}
