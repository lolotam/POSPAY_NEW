/**
 * The contract of the accounting audit (station 2.6, part h).
 *
 * The route of the audit answers with seven checks inside a `200`. The legacy
 * representation names every check by an English sentence and leaves the
 * details as raw rows; the new representation adds a stable id, the outcome of
 * the check and the typed parameters of that outcome, so a screen renders the
 * result and its details in the language of its reader without reading an
 * English sentence.
 *
 * The module has no React, Next.js or database import, so the route, the
 * screen and the tests all read the same contract.
 */

/** The stable identity of every check of the audit. */
export const AUDIT_CHECK_IDS = [
  'debitCreditBalance',
  'accountBalanceConsistency',
  'unpostedSales',
  'unpostedPurchases',
  'systemAccountConfiguration',
  'costCenterCoverageSales',
  'orphanedGlEntries',
] as const

/** The stable identity of one check of the audit. */
export type AuditCheckId = (typeof AUDIT_CHECK_IDS)[number]

/**
 * The built-in accounts the configuration check names.
 *
 * The id of an account is the name of the setting it fills, so the check never
 * depends on the wording of the label.
 */
export const BUILT_IN_ACCOUNT_IDS = [
  'cash',
  'bank',
  'receivable',
  'payable',
  'income',
  'cogs',
  'stock',
  'tax',
] as const

/** The stable identity of one built-in account. */
export type BuiltInAccountId = (typeof BUILT_IN_ACCOUNT_IDS)[number]

/**
 * The outcome of a check.
 *
 * Every check may also fail to run, which is its own outcome and never a
 * silent absence.
 */
export const AUDIT_OUTCOMES = [
  'balanced',
  'imbalanced',
  'balancesMatch',
  'balanceDrift',
  'allPosted',
  'missingEntries',
  'configured',
  'missingAccounts',
  'noSettings',
  'coverage',
  'noOrphans',
  'orphansFound',
  'checkFailed',
] as const

/** The outcome of one check. */
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number]

/** The outcomes every check may answer with. */
export const AUDIT_OUTCOMES_BY_CHECK: Record<AuditCheckId, readonly AuditOutcome[]> = {
  debitCreditBalance: ['balanced', 'imbalanced', 'checkFailed'],
  accountBalanceConsistency: ['balancesMatch', 'balanceDrift', 'checkFailed'],
  unpostedSales: ['allPosted', 'missingEntries', 'checkFailed'],
  unpostedPurchases: ['allPosted', 'missingEntries', 'checkFailed'],
  systemAccountConfiguration: ['configured', 'missingAccounts', 'noSettings', 'checkFailed'],
  costCenterCoverageSales: ['coverage', 'checkFailed'],
  orphanedGlEntries: ['noOrphans', 'orphansFound', 'checkFailed'],
}

/** The amounts of the balance check, as decimal text. */
export interface DebitCreditBalanceParams {
  totalDebit: string
  totalCredit: string
  imbalance: string
}

/** One account whose running balance drifts from the sum of its entries. */
export interface BalanceDriftRow {
  accountNumber: string
  name: string
  runningBalance: string
  calculatedBalance: string
  drift: string
}

/** The accounts whose balance drifts, and how many there are. */
export interface AccountBalanceConsistencyParams {
  driftCount: number
  driftRows: BalanceDriftRow[]
}

/** The documents without their entries. */
export interface UnpostedEntriesParams {
  count: number
}

/** The accounts the company has not set up, and its auto-post flags. */
export interface SystemAccountConfigurationParams {
  missingAccountIds: BuiltInAccountId[]
  autoPostSales: boolean
  autoPostPurchases: boolean
}

/** The share of the completed sales that carry a cost center. */
export interface CostCenterCoverageParams {
  percent: number
  assigned: number
  total: number
}

/** The entries that point at a document that is not there. */
export interface OrphanedGlEntriesParams {
  total: number
  entries: Array<{ voucherType: string; count: number }>
}

/** The typed parameters of every outcome. */
export type AuditCheckParams =
  | DebitCreditBalanceParams
  | AccountBalanceConsistencyParams
  | UnpostedEntriesParams
  | SystemAccountConfigurationParams
  | CostCenterCoverageParams
  | OrphanedGlEntriesParams

/**
 * The English names the legacy representation used, and the id of the check
 * they name.
 *
 * The list is an allowlist of exact names: a name that is not on it names no
 * known check, and the screen shows the name it received instead of guessing.
 */
export const LEGACY_CHECK_NAMES: Record<string, AuditCheckId> = {
  'Debit/Credit Balance': 'debitCreditBalance',
  'Account Balance Consistency': 'accountBalanceConsistency',
  'Unposted Sales': 'unpostedSales',
  'Unposted Purchases': 'unpostedPurchases',
  'System Account Configuration': 'systemAccountConfiguration',
  'Cost Center Coverage (Sales)': 'costCenterCoverageSales',
  'Orphaned GL Entries': 'orphanedGlEntries',
}

/** The id of the check the legacy name names, or `null` for an unknown name. */
export function auditCheckIdOfLegacyName(name: string): AuditCheckId | null {
  return LEGACY_CHECK_NAMES[name] ?? null
}

/**
 * The English labels the legacy representation used for the built-in accounts.
 *
 * These labels are mapped only inside the missing accounts of the
 * configuration check: a name of the chart of accounts, such as a real account
 * called "Cash", stays as it is.
 */
export const LEGACY_ACCOUNT_LABELS: Record<string, BuiltInAccountId> = {
  Cash: 'cash',
  Bank: 'bank',
  Receivable: 'receivable',
  Payable: 'payable',
  Income: 'income',
  COGS: 'cogs',
  Stock: 'stock',
  Tax: 'tax',
}

/** The id of the built-in account the legacy label names, or `null`. */
export function builtInAccountIdOfLegacyLabel(label: string): BuiltInAccountId | null {
  return LEGACY_ACCOUNT_LABELS[label] ?? null
}

/** True when the value is a record and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True when the value is a whole number that is not negative. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** True when the value is decimal text of an amount. */
function isAmount(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)
}

/** True when the value is one of the outcomes of the check. */
export function isAuditOutcome(checkId: AuditCheckId, value: unknown): value is AuditOutcome {
  return (
    typeof value === 'string' &&
    (AUDIT_OUTCOMES_BY_CHECK[checkId] as readonly string[]).includes(value)
  )
}

/** True when the value is one of the ids of the audit. */
export function isAuditCheckId(value: unknown): value is AuditCheckId {
  return typeof value === 'string' && (AUDIT_CHECK_IDS as readonly string[]).includes(value)
}

/**
 * The typed parameters of a check, read from a response at runtime.
 *
 * A response the contract does not describe is refused: the screen shows the
 * generic message of the status instead of a detail it did not check.
 */
export function readAuditParams(
  checkId: AuditCheckId,
  value: unknown,
): AuditCheckParams | null {
  if (!isRecord(value)) return null

  switch (checkId) {
    case 'debitCreditBalance':
      if (!isAmount(value.totalDebit) || !isAmount(value.totalCredit) || !isAmount(value.imbalance)) {
        return null
      }
      return {
        totalDebit: value.totalDebit,
        totalCredit: value.totalCredit,
        imbalance: value.imbalance,
      }

    case 'accountBalanceConsistency': {
      if (!isCount(value.driftCount) || !Array.isArray(value.driftRows)) return null
      const driftRows: BalanceDriftRow[] = []
      for (const row of value.driftRows) {
        if (
          !isRecord(row) ||
          typeof row.accountNumber !== 'string' ||
          typeof row.name !== 'string' ||
          !isAmount(row.runningBalance) ||
          !isAmount(row.calculatedBalance) ||
          !isAmount(row.drift)
        ) {
          return null
        }
        driftRows.push({
          accountNumber: row.accountNumber,
          name: row.name,
          runningBalance: row.runningBalance,
          calculatedBalance: row.calculatedBalance,
          drift: row.drift,
        })
      }
      return { driftCount: value.driftCount, driftRows }
    }

    case 'unpostedSales':
    case 'unpostedPurchases':
      if (!isCount(value.count)) return null
      return { count: value.count }

    case 'systemAccountConfiguration': {
      if (
        !Array.isArray(value.missingAccountIds) ||
        typeof value.autoPostSales !== 'boolean' ||
        typeof value.autoPostPurchases !== 'boolean'
      ) {
        return null
      }
      const missingAccountIds: BuiltInAccountId[] = []
      for (const id of value.missingAccountIds) {
        if (typeof id !== 'string' || !(BUILT_IN_ACCOUNT_IDS as readonly string[]).includes(id)) {
          return null
        }
        missingAccountIds.push(id as BuiltInAccountId)
      }
      return {
        missingAccountIds,
        autoPostSales: value.autoPostSales,
        autoPostPurchases: value.autoPostPurchases,
      }
    }

    case 'costCenterCoverageSales':
      if (
        typeof value.percent !== 'number' ||
        !Number.isFinite(value.percent) ||
        !isCount(value.assigned) ||
        !isCount(value.total)
      ) {
        return null
      }
      return { percent: value.percent, assigned: value.assigned, total: value.total }

    case 'orphanedGlEntries': {
      if (!isCount(value.total) || !Array.isArray(value.entries)) return null
      const entries: Array<{ voucherType: string; count: number }> = []
      for (const entry of value.entries) {
        if (!isRecord(entry) || typeof entry.voucherType !== 'string' || !isCount(entry.count)) {
          return null
        }
        entries.push({ voucherType: entry.voucherType, count: entry.count })
      }
      return { total: value.total, entries }
    }
  }
}
