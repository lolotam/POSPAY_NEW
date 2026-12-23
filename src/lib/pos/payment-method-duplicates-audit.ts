/**
 * Read-only PAYMENT-METHOD-DUPLICATES inventory and audit report for
 * `pos_profile_payment_methods` (T012 / FR-003, station 034).
 *
 * The table carries no uniqueness constraint and 034 fixes that boundary:
 * this module only reads existing rows, groups them by tenant, profile and
 * payment method, and reports conflicting defaults, accounts, return rights
 * and ordering while retaining every row and every commercial value
 * verbatim. It never writes, migrates or connects to a database on import.
 */
import type { TenantDb } from '@/lib/db'
import { and, asc, eq } from 'drizzle-orm'
import { posProfilePaymentMethods } from '@/lib/db/schema'

/** One existing `pos_profile_payment_methods` row, unchanged. */
export interface PosProfilePaymentMethodInventoryRow {
  id: string
  tenantId: string
  posProfileId: string
  paymentMethod: string
  isDefault: boolean
  allowInReturns: boolean
  sortOrder: number
  accountId: string | null
}

/** Which commercial fields differ across the rows of one duplicate group. */
export interface PaymentMethodDuplicateConflicts {
  isDefault: boolean
  accountId: boolean
  allowInReturns: boolean
  sortOrder: boolean
  hasAnyConflict: boolean
}

/** Deterministic distinct values seen in each field of one duplicate group. */
export interface PaymentMethodDuplicateDistinctValues {
  isDefault: boolean[]
  accountId: (string | null)[]
  allowInReturns: boolean[]
  sortOrder: number[]
}

/** One `(tenantId, posProfileId, paymentMethod)` group with more than one row. */
export interface PaymentMethodDuplicateGroup {
  tenantId: string
  posProfileId: string
  paymentMethod: string
  rowCount: number
  conflicts: PaymentMethodDuplicateConflicts
  distinctValues: PaymentMethodDuplicateDistinctValues
  rows: PosProfilePaymentMethodInventoryRow[]
}

/** The complete read-only duplicate audit report for a scanned set of rows. */
export interface PaymentMethodDuplicateReport {
  totalRowsScanned: number
  duplicateGroupCount: number
  duplicateRowCount: number
  conflictingGroupCount: number
  conflictCounts: {
    isDefault: number
    accountId: number
    allowInReturns: number
    sortOrder: number
  }
  groups: PaymentMethodDuplicateGroup[]
}

/** Standard lexicographic code-unit comparison (locale independent). */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function auditGroup(
  tenantId: string,
  posProfileId: string,
  paymentMethod: string,
  groupRows: PosProfilePaymentMethodInventoryRow[],
): PaymentMethodDuplicateGroup {
  const rows = groupRows
    .map((row) => ({ ...row }))
    .sort((a, b) => a.sortOrder - b.sortOrder || compareStrings(a.id, b.id))

  const defaults = new Set<boolean>()
  const returnRights = new Set<boolean>()
  const accountIds = new Set<string>()
  const sortOrders = new Set<number>()
  let hasNullAccount = false

  for (const row of rows) {
    defaults.add(row.isDefault)
    returnRights.add(row.allowInReturns)
    sortOrders.add(row.sortOrder)
    if (row.accountId === null) {
      hasNullAccount = true
    } else {
      accountIds.add(row.accountId)
    }
  }

  const isDefaultValues = [false, true].filter((value) => defaults.has(value))
  const allowInReturnsValues = [false, true].filter((value) => returnRights.has(value))
  const accountIdValues: (string | null)[] = [...accountIds].sort(compareStrings)
  if (hasNullAccount) accountIdValues.push(null)
  const sortOrderValues = [...sortOrders].sort((a, b) => a - b)

  const conflicts: PaymentMethodDuplicateConflicts = {
    isDefault: isDefaultValues.length > 1,
    accountId: accountIdValues.length > 1,
    allowInReturns: allowInReturnsValues.length > 1,
    sortOrder: sortOrderValues.length > 1,
    hasAnyConflict: false,
  }
  conflicts.hasAnyConflict =
    conflicts.isDefault ||
    conflicts.accountId ||
    conflicts.allowInReturns ||
    conflicts.sortOrder

  return {
    tenantId,
    posProfileId,
    paymentMethod,
    rowCount: rows.length,
    conflicts,
    distinctValues: {
      isDefault: isDefaultValues,
      accountId: accountIdValues,
      allowInReturns: allowInReturnsValues,
      sortOrder: sortOrderValues,
    },
    rows,
  }
}

/**
 * Pure, read-only duplicate audit of in-memory rows.
 * Never mutates the input array or any row object.
 */
export function auditPaymentMethodDuplicates(
  rows: readonly PosProfilePaymentMethodInventoryRow[],
): PaymentMethodDuplicateReport {
  const grouped = new Map<string, PosProfilePaymentMethodInventoryRow[]>()
  for (const row of rows) {
    const key = JSON.stringify([row.tenantId, row.posProfileId, row.paymentMethod])
    const existing = grouped.get(key)
    if (existing) {
      existing.push(row)
    } else {
      grouped.set(key, [row])
    }
  }

  const groups: PaymentMethodDuplicateGroup[] = []
  for (const groupRows of grouped.values()) {
    if (groupRows.length <= 1) continue
    const first = groupRows[0]
    groups.push(auditGroup(first.tenantId, first.posProfileId, first.paymentMethod, groupRows))
  }

  groups.sort(
    (a, b) =>
      compareStrings(a.tenantId, b.tenantId) ||
      compareStrings(a.posProfileId, b.posProfileId) ||
      compareStrings(a.paymentMethod, b.paymentMethod),
  )

  const conflictCounts = { isDefault: 0, accountId: 0, allowInReturns: 0, sortOrder: 0 }
  let duplicateRowCount = 0
  let conflictingGroupCount = 0
  for (const group of groups) {
    duplicateRowCount += group.rowCount
    if (group.conflicts.hasAnyConflict) conflictingGroupCount += 1
    if (group.conflicts.isDefault) conflictCounts.isDefault += 1
    if (group.conflicts.accountId) conflictCounts.accountId += 1
    if (group.conflicts.allowInReturns) conflictCounts.allowInReturns += 1
    if (group.conflicts.sortOrder) conflictCounts.sortOrder += 1
  }

  return {
    totalRowsScanned: rows.length,
    duplicateGroupCount: groups.length,
    duplicateRowCount,
    conflictingGroupCount,
    conflictCounts,
    groups,
  }
}

/**
 * Read-only inventory of one tenant's payment method rows.
 * The tenant predicate is always applied explicitly (Constitution I).
 */
export async function inventoryTenantPaymentMethodDuplicates(
  db: TenantDb,
  tenantId: string,
  options?: { posProfileId?: string },
): Promise<PaymentMethodDuplicateReport> {
  const predicates = [eq(posProfilePaymentMethods.tenantId, tenantId)]
  if (options?.posProfileId) {
    predicates.push(eq(posProfilePaymentMethods.posProfileId, options.posProfileId))
  }

  const rows = await db
    .select({
      id: posProfilePaymentMethods.id,
      tenantId: posProfilePaymentMethods.tenantId,
      posProfileId: posProfilePaymentMethods.posProfileId,
      paymentMethod: posProfilePaymentMethods.paymentMethod,
      isDefault: posProfilePaymentMethods.isDefault,
      allowInReturns: posProfilePaymentMethods.allowInReturns,
      sortOrder: posProfilePaymentMethods.sortOrder,
      accountId: posProfilePaymentMethods.accountId,
    })
    .from(posProfilePaymentMethods)
    .where(and(...predicates))
    .orderBy(
      asc(posProfilePaymentMethods.posProfileId),
      asc(posProfilePaymentMethods.paymentMethod),
      asc(posProfilePaymentMethods.sortOrder),
      asc(posProfilePaymentMethods.id),
    )

  return auditPaymentMethodDuplicates(rows)
}
