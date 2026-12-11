'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Home, ChevronRight, Shield, CheckCircle2, AlertTriangle, XCircle, RefreshCw, Loader2, ChevronDown, ChevronUp } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { Button } from '@ui-sdk/react/button'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { DEFAULT_LOCALE, intlLocaleOf, toAppLocale } from '@/i18n/config'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import {
  auditCheckIdOfLegacyName,
  builtInAccountIdOfLegacyLabel,
  isAuditCheckId,
  isAuditOutcome,
  readAuditParams,
  type AccountBalanceConsistencyParams,
  type AuditCheckId,
  type AuditOutcome,
  type BalanceDriftRow,
  type BuiltInAccountId,
  type CostCenterCoverageParams,
  type DebitCreditBalanceParams,
  type OrphanedGlEntriesParams,
  type SystemAccountConfigurationParams,
  type UnpostedEntriesParams,
} from '@/lib/accounting/audit-contract'

/** The check as the route sends it: every field is read, never trusted. */
interface RawAuditCheck {
  id?: unknown
  name?: unknown
  status?: unknown
  message?: unknown
  details?: unknown
  outcome?: unknown
  params?: unknown
}

interface AuditResult {
  checks: RawAuditCheck[]
  summary: {
    total: number
    pass: number
    warn: number
    fail: number
    overallStatus: 'pass' | 'warn' | 'fail'
  }
  auditedAt: string
}

/** A missing account: the id of the built-in account, or its own name. */
interface MissingAccount {
  id: BuiltInAccountId | null
  label: string
}

/** The entries that point at a document that is not there. */
interface OrphanEntry {
  voucherType: string
  count: number
}

/** What the expanded panel of a check renders. */
type AuditDetail =
  | { kind: 'balance'; totalDebit: string; totalCredit: string; imbalance: string }
  | { kind: 'drift'; rows: BalanceDriftRow[]; count: number | null }
  | { kind: 'missingEntries'; count: number | null }
  | {
      kind: 'configuration'
      missing: MissingAccount[]
      autoPostSales: boolean | null
      autoPostPurchases: boolean | null
    }
  | { kind: 'coverage'; percent: number | null; assigned: number | null; total: number | null }
  | { kind: 'orphans'; entries: OrphanEntry[]; total: number | null }

/** A check the screen can render. */
interface NormalizedCheck {
  /** The stable key of the check: its id, or its own name for an unknown one. */
  key: string
  id: AuditCheckId | null
  /** The name the route sent, kept as data. */
  name: string
  status: 'pass' | 'warn' | 'fail'
  outcome: AuditOutcome | null
  detail: AuditDetail | null
}

/** True when the value is a record and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The number of a count, or null when the value carries none. */
function countOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return null
}

/** The amount of a legacy value, as the decimal text of the money module. */
function amountText(value: unknown, currency: string): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return moneyText(String(value), currency)
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    return moneyText(value.trim(), currency)
  }
  return null
}

/** The drift rows of the legacy details, read as data. */
function driftRowsOf(details: unknown, currency: string): BalanceDriftRow[] {
  if (!Array.isArray(details)) return []
  const rows: BalanceDriftRow[] = []
  for (const row of details) {
    if (!isRecord(row)) continue
    const runningBalance = amountText(row.runningBalance, currency)
    const calculatedBalance = amountText(row.calculatedBalance, currency)
    const drift = amountText(row.drift, currency)
    if (runningBalance === null || calculatedBalance === null || drift === null) continue
    rows.push({
      accountNumber: String(row.accountNumber ?? ''),
      name: String(row.name ?? ''),
      runningBalance,
      calculatedBalance,
      drift,
    })
  }
  return rows
}

/**
 * The check the screen renders.
 *
 * The new representation names the check, names what happened and carries the
 * values; the legacy one is read through the names and the structured fields
 * it has, and never through the English sentence of the server.
 */
function normalizeCheck(raw: RawAuditCheck, currency: string): NormalizedCheck {
  const name = typeof raw.name === 'string' ? raw.name : ''
  const id = isAuditCheckId(raw.id)
    ? raw.id
    : auditCheckIdOfLegacyName(name)

  const status: NormalizedCheck['status'] =
    raw.status === 'warn' ? 'warn' : raw.status === 'fail' ? 'fail' : 'pass'

  const key = id ?? `unknown:${name}`
  const contracted = id ? readAuditParams(id, raw.params) : null
  const legacyDetails = raw.details
  // The outcome the response names, when it names one the contract knows.
  const responseOutcome = id && isAuditOutcome(id, raw.outcome) ? raw.outcome : null

  const finish = (
    outcome: AuditOutcome | null,
    detail: AuditDetail | null,
  ): NormalizedCheck => ({ key, id, name, status, outcome, detail })

  // The new representation: the id, the outcome and the typed parameters.
  if (id && contracted) {
    const params = contracted
    switch (id) {
      case 'debitCreditBalance': {
        const p = params as DebitCreditBalanceParams
        return finish(
          responseOutcome,
          { kind: 'balance', totalDebit: p.totalDebit, totalCredit: p.totalCredit, imbalance: p.imbalance },
        )
      }
      case 'accountBalanceConsistency': {
        const p = params as AccountBalanceConsistencyParams
        return finish(
          responseOutcome,
          { kind: 'drift', rows: p.driftRows, count: p.driftCount },
        )
      }
      case 'unpostedSales':
      case 'unpostedPurchases': {
        const p = params as UnpostedEntriesParams
        return finish(
          responseOutcome,
          { kind: 'missingEntries', count: p.count },
        )
      }
      case 'systemAccountConfiguration': {
        const p = params as SystemAccountConfigurationParams
        return finish(
          responseOutcome,
          {
            kind: 'configuration',
            missing: p.missingAccountIds.map((accountId) => ({ id: accountId, label: '' })),
            autoPostSales: p.autoPostSales,
            autoPostPurchases: p.autoPostPurchases,
          },
        )
      }
      case 'costCenterCoverageSales': {
        const p = params as CostCenterCoverageParams
        return finish(
          responseOutcome,
          { kind: 'coverage', percent: p.percent, assigned: p.assigned, total: p.total },
        )
      }
      case 'orphanedGlEntries': {
        const p = params as OrphanedGlEntriesParams
        return finish(
          responseOutcome,
          { kind: 'orphans', entries: p.entries, total: p.total },
        )
      }
    }
  }

  // The legacy representation: the known name and the structured fields.
  switch (id) {
    case 'debitCreditBalance': {
      const details = isRecord(legacyDetails) ? legacyDetails : null
      const totalDebit = details ? amountText(details.totalDebit, currency) : null
      const totalCredit = details ? amountText(details.totalCredit, currency) : null
      const imbalance = details ? amountText(details.imbalance, currency) : null
      if (totalDebit === null || totalCredit === null || imbalance === null) {
        return finish(null, null)
      }
      const isBalanced = Number(imbalance) === 0
      return finish(responseOutcome ?? (isBalanced ? 'balanced' : 'imbalanced'), {
        kind: 'balance',
        totalDebit,
        totalCredit,
        imbalance,
      })
    }
    case 'accountBalanceConsistency': {
      // The legacy body carries the rows of the drift only when there is a
      // drift. A check that carries no rows and did not pass has no
      // evidence at all: the screen then says that its details are not
      // available and keeps the status of the check.
      if (!Array.isArray(legacyDetails)) {
        return finish(status === 'pass' ? 'balancesMatch' : null, null)
      }

      const rows = driftRowsOf(legacyDetails, currency)
      if (rows.length === 0) {
        return finish(status === 'pass' ? 'balancesMatch' : null, {
          kind: 'drift',
          rows,
          count: null,
        })
      }

      // The legacy body shows at most ten rows, so the number of accounts
      // that drift is not known and is not guessed.
      return finish(responseOutcome ?? 'balanceDrift', {
        kind: 'drift',
        rows,
        count: null,
      })
    }
    case 'unpostedSales':
    case 'unpostedPurchases':
      // The legacy body carries no count of the entries. A check that failed
      // to run has no evidence at all, so the screen says that its details
      // are not available and keeps the status of the check.
      if (status === 'fail') {
        return finish(null, null)
      }
      return finish(responseOutcome ?? (status === 'pass' ? 'allPosted' : 'missingEntries'), {
        kind: 'missingEntries',
        count: null,
      })
    case 'systemAccountConfiguration': {
      const details = isRecord(legacyDetails) ? legacyDetails : null
      if (!details) {
        // The legacy body carries no settings of its own, and a check that
        // failed to run looks the same: the screen says that its details are
        // not available and keeps the status of the check.
        return finish(null, null)
      }
      const labels = Array.isArray(details.missing) ? details.missing.map(String) : []
      const missing: MissingAccount[] = labels.map((label) => ({
        id: builtInAccountIdOfLegacyLabel(label),
        label,
      }))
      if (labels.length === 0 && status !== 'pass') {
        return finish(null, null)
      }
      return finish(responseOutcome ?? (status === 'pass' ? 'configured' : 'missingAccounts'), {
        kind: 'configuration',
        missing,
        autoPostSales: typeof details.autoPostSales === 'boolean' ? details.autoPostSales : null,
        autoPostPurchases: typeof details.autoPostPurchases === 'boolean' ? details.autoPostPurchases : null,
      })
    }
    case 'costCenterCoverageSales':
      // The legacy body carries no percentage and no counts: the screen says
      // that its details are not available and keeps the status of the check.
      return finish(responseOutcome, null)
    case 'orphanedGlEntries': {
      // The legacy body carries the entries only when there are some. A
      // check that carries none and did not pass has no evidence at all: the
      // screen then says that its details are not available and keeps the
      // status of the check.
      if (!Array.isArray(legacyDetails)) {
        return finish(status === 'pass' ? 'noOrphans' : null, null)
      }

      const entries: OrphanEntry[] = []
      for (const row of legacyDetails) {
        if (!isRecord(row)) continue
        const count = countOf(row.count)
        if (count === null) continue
        entries.push({ voucherType: String(row.voucher_type ?? row.voucherType ?? ''), count })
      }
      const total = entries.reduce((sum, entry) => sum + entry.count, 0)
      if (total === 0 && status !== 'pass') {
        return finish(null, null)
      }
      return finish(responseOutcome ?? (total === 0 ? 'noOrphans' : 'orphansFound'), { kind: 'orphans', entries, total })
    }
    default:
      // A check the contract does not describe: its name and its status are
      // shown, and nothing else is guessed.
      return finish(null, null)
  }
}

const STATUS_STYLES = {
  pass: {
    icon: CheckCircle2,
    bg: 'bg-pp-success-soft',
    border: 'border-pp-success',
    text: 'text-pp-success',
    iconColor: 'text-pp-success',
  },
  warn: {
    icon: AlertTriangle,
    bg: 'bg-pp-warning-soft',
    border: 'border-pp-warning',
    text: 'text-pp-warning',
    iconColor: 'text-pp-warning',
  },
  fail: {
    icon: XCircle,
    bg: 'bg-pp-danger-soft',
    border: 'border-pp-danger',
    text: 'text-pp-danger',
    iconColor: 'text-pp-danger',
  },
}

function AccountingAuditPageInner() {
  const t = useTranslations('accounting')
  const tAudit = useTranslations('auditChecks')
  const activeLocale = useLocale()
  // The language of the screen decides the format of every number and of
  // every moment it shows.
  const appLocale = toAppLocale(activeLocale) ?? DEFAULT_LOCALE
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  const { tenantSlug, currency } = useCompany()
  const [result, setResult] = useState<AuditResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [expandedChecks, setExpandedChecks] = useState<Set<string>>(new Set())

  /** The name of every known check, in the language of the screen. */
  const CHECK_NAMES = useMemo<Record<AuditCheckId, string>>(
    () => ({
      debitCreditBalance: t('audit.checkNames.debitCreditBalance'),
      accountBalanceConsistency: t('audit.checkNames.accountBalanceConsistency'),
      unpostedSales: t('audit.checkNames.unpostedSales'),
      unpostedPurchases: t('audit.checkNames.unpostedPurchases'),
      systemAccountConfiguration: t('audit.checkNames.systemAccountConfiguration'),
      costCenterCoverageSales: t('audit.checkNames.costCenterCoverageSales'),
      orphanedGlEntries: t('audit.checkNames.orphanedGlEntries'),
    }),
    [t],
  )

  /** The status of every check, in the language of the screen. */
  const STATUS_LABELS: Record<'pass' | 'warn' | 'fail', string> = {
    pass: t('audit.statuses.pass'),
    warn: t('audit.statuses.warn'),
    fail: t('audit.statuses.fail'),
  }

  /** The caption of every built-in account, in the language of the screen. */
  const ACCOUNT_LABELS: Record<BuiltInAccountId, string> = {
    cash: tAudit('accounts.cash'),
    bank: tAudit('accounts.bank'),
    receivable: tAudit('accounts.receivable'),
    payable: tAudit('accounts.payable'),
    income: tAudit('accounts.income'),
    cogs: tAudit('accounts.cogs'),
    stock: tAudit('accounts.stock'),
    tax: tAudit('accounts.tax'),
  }

  /** The caption of every kind of document, in the language of the screen. */
  const VOUCHER_LABELS: Record<string, string> = {
    sale: tAudit('voucherTypes.sale'),
    purchase: tAudit('voucherTypes.purchase'),
  }

  /** The amount a screen shows. */
  const money = useCallback(
    (value: string | number) => displayMoney(value, currency, { symbol: true }),
    [currency],
  )

  /**
   * The number a screen shows.
   *
   * The plural of the sentence is chosen on the number itself, and the
   * sentence shows the formatted value, as the other screens of the product
   * do.
   */
  const countText = useCallback(
    (count: number) => count.toLocaleString(intlLocaleOf(appLocale)),
    [appLocale],
  )

  /** The name of the check, or the name the route sent for an unknown one. */
  const checkName = useCallback(
    (check: NormalizedCheck): string =>
      check.id ? CHECK_NAMES[check.id] : check.name,
    [CHECK_NAMES],
  )

  /**
   * The sentence of a check.
   *
   * The sentence comes from the outcome and the values of the check. A check
   * whose outcome the screen does not know, or whose values the response does
   * not carry, keeps its status and says that its details are not available.
   */
  const checkMessage = useCallback(
    (check: NormalizedCheck): string => {
      if (!check.id || !check.outcome) return tAudit('details.unavailable')
      if (check.outcome === 'checkFailed') return tAudit('checkFailed')

      const detail = check.detail
      switch (check.id) {
        case 'debitCreditBalance': {
          if (!detail || detail.kind !== 'balance') return tAudit('details.unavailable')
          const values = {
            totalDebit: money(detail.totalDebit),
            totalCredit: money(detail.totalCredit),
            imbalance: money(detail.imbalance),
          }
          return check.outcome === 'balanced'
            ? tAudit('outcomes.debitCreditBalance.balanced', values)
            : tAudit('outcomes.debitCreditBalance.imbalanced', values)
        }
        case 'accountBalanceConsistency': {
          if (check.outcome === 'balancesMatch') {
            return tAudit('outcomes.accountBalanceConsistency.balancesMatch')
          }
          if (!detail || detail.kind !== 'drift' || detail.count === null) {
            return tAudit('outcomes.accountBalanceConsistency.balanceDriftUnknown')
          }
          return tAudit('outcomes.accountBalanceConsistency.balanceDrift', {
            count: detail.count,
            countText: countText(detail.count),
          })
        }
        case 'unpostedSales': {
          if (check.outcome === 'allPosted') return tAudit('outcomes.unpostedSales.allPosted')
          if (!detail || detail.kind !== 'missingEntries' || detail.count === null) {
            return tAudit('outcomes.unpostedSales.missingEntriesUnknown')
          }
          return tAudit('outcomes.unpostedSales.missingEntries', {
            count: detail.count,
            countText: countText(detail.count),
          })
        }
        case 'unpostedPurchases': {
          if (check.outcome === 'allPosted') return tAudit('outcomes.unpostedPurchases.allPosted')
          if (!detail || detail.kind !== 'missingEntries' || detail.count === null) {
            return tAudit('outcomes.unpostedPurchases.missingEntriesUnknown')
          }
          return tAudit('outcomes.unpostedPurchases.missingEntries', {
            count: detail.count,
            countText: countText(detail.count),
          })
        }
        case 'systemAccountConfiguration': {
          if (check.outcome === 'noSettings') return tAudit('outcomes.systemAccountConfiguration.noSettings')
          if (check.outcome === 'configured') {
            return tAudit('outcomes.systemAccountConfiguration.configured')
          }
          if (!detail || detail.kind !== 'configuration') return tAudit('details.unavailable')
          return tAudit('outcomes.systemAccountConfiguration.missingAccounts', {
            count: detail.missing.length,
            countText: countText(detail.missing.length),
          })
        }
        case 'costCenterCoverageSales': {
          if (!detail || detail.kind !== 'coverage') return tAudit('details.unavailable')
          if (detail.percent === null || detail.assigned === null || detail.total === null) {
            return tAudit('outcomes.costCenterCoverageSales.coverageUnknown')
          }
          return tAudit('outcomes.costCenterCoverageSales.coverage', {
            percent: detail.percent,
            assigned: detail.assigned,
            total: detail.total,
          })
        }
        case 'orphanedGlEntries': {
          if (check.outcome === 'noOrphans') return tAudit('outcomes.orphanedGlEntries.noOrphans')
          if (!detail || detail.kind !== 'orphans' || detail.total === null) {
            return tAudit('details.unavailable')
          }
          return tAudit('outcomes.orphanedGlEntries.orphansFound', {
            count: detail.total,
            countText: countText(detail.total),
          })
        }
      }
    },
    [tAudit, money, countText],
  )

  const runAudit = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/accounting/audit', { headers: errorContractHeaders() })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
        return
      }
      const data = (await res.json()) as AuditResult
      if (!data || !Array.isArray(data.checks)) {
        toast.error(t('audit.auditFailed'))
        return
      }
      setResult(data)
    } catch {
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [describe, describeStatus, describeNetwork, t])

  const toggleExpand = (key: string) => {
    setExpandedChecks(prev => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const checks: NormalizedCheck[] = result
    ? result.checks.map(raw => normalizeCheck(raw, currency))
    : []

  const overallStyle = result ? STATUS_STYLES[result.summary.overallStatus] : null

  return (
    <div className="p-6 max-w-4xl mx-auto">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-sm text-pp-fg-muted mb-6">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">{t('audit.breadcrumbModule')}</Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">{t('audit.breadcrumbAudit')}</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg flex items-center gap-2">
            <Shield size={24} className="text-pp-primary" />
            {t('audit.title')}
          </h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('audit.subtitle')}
          </p>
        </div>
        <Button
          type="button"
          data-variant="primary"
          pendingAnnouncement=""
          onClick={runAudit}
          disabled={loading}
          aria-busy={loading || undefined}
          className={`${hierarchyStyles.primaryButton} h-auto min-h-[44px] xl:min-h-0 self-start sm:self-auto flex items-center gap-2`
          }
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          {loading ? t('audit.runningAudit') : t('audit.runAudit')}
        </Button>
      </div>

      {/* No result yet */}
      {!result && !loading && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <Shield size={48} className="mx-auto text-pp-fg-muted mb-4" />
          <h2 className="text-lg font-semibold text-pp-fg-soft mb-2">{t('audit.runAuditTitle')}</h2>
          <p className="text-pp-fg-muted max-w-md mx-auto mb-4">
            {t('audit.runAuditHint')}
          </p>
        </div>
      )}

      {/* Loading */}
      {loading && !result && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <Loader2 size={32} className="animate-spin mx-auto text-pp-primary mb-4" />
          <p className="text-pp-fg-muted">{t('audit.runningChecks')}</p>
        </div>
      )}

      {/* Results */}
      {result && (
        <div className="space-y-4">
          {/* Summary Card */}
          <div className={`p-4 rounded border ${overallStyle?.bg} ${overallStyle?.border}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                {overallStyle && (
                  <overallStyle.icon size={28} className={overallStyle.iconColor} />
                )}
                <div>
                  <h2 className={`text-lg font-bold ${overallStyle?.text}`}>
                    {result.summary.overallStatus === 'pass' ? t('audit.allPassed') :
                     result.summary.overallStatus === 'warn' ? t('audit.warningsFound') : t('audit.issuesDetected')}
                  </h2>
                  <p className="text-sm text-pp-fg-soft">
                    {t('audit.summaryCounts', {
                      pass: result.summary.pass,
                      warn: result.summary.warn,
                      fail: result.summary.fail,
                    })}
                  </p>
                </div>
              </div>
              <p className="text-xs text-pp-fg-muted">
                {t('audit.auditedAt', {
                  date: new Date(result.auditedAt).toLocaleString(intlLocaleOf(appLocale)),
                })}
              </p>
            </div>
          </div>

          {/* Individual Checks */}
          <div className="bg-pp-surface rounded border border-pp-border overflow-hidden">
            <div className="px-4 py-3 bg-pp-surface-2 border-b border-pp-border">
              <h3 className="text-sm font-semibold text-pp-fg-soft">{t('audit.checksTitle', { count: checks.length })}</h3>
            </div>
            <div className="divide-y divide-pp-border">
              {checks.map((check) => {
                const style = STATUS_STYLES[check.status]
                const Icon = style.icon
                const isExpanded = expandedChecks.has(check.key)
                const hasDetails = check.detail !== null
                const name = checkName(check)

                return (
                  <div key={check.key}>
                    <button
                      type="button"
                      onClick={() => hasDetails && toggleExpand(check.key)}
                      aria-expanded={hasDetails ? isExpanded : undefined}
                      aria-label={
                        hasDetails
                          ? isExpanded
                            ? tAudit('details.hideDetails', { name })
                            : tAudit('details.showDetails', { name })
                          : undefined
                      }
                      className={`min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center gap-3 text-start ${hasDetails ? 'hover:bg-pp-surface-2 cursor-pointer' : ''}`}
                    >
                      <Icon size={18} className={style.iconColor} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-pp-fg">{name}</p>
                        <p className={`text-xs ${style.text}`}>{checkMessage(check)}</p>
                      </div>
                      <span className={`text-xs font-semibold uppercase px-2 py-0.5 rounded ${style.bg} ${style.text}`}>
                        {STATUS_LABELS[check.status]}
                      </span>
                      {hasDetails && (
                        isExpanded ? <ChevronUp size={16} className="text-pp-fg-muted" /> : <ChevronDown size={16} className="text-pp-fg-muted" />
                      )}
                    </button>
                    {isExpanded && hasDetails && check.detail && (
                      <div className="px-4 pb-3 pt-1">
                        {check.detail.kind === 'balance' && (
                          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.totalDebits')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                <bdi dir="ltr">{money(check.detail.totalDebit)}</bdi>
                              </dd>
                            </div>
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.totalCredits')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                <bdi dir="ltr">{money(check.detail.totalCredit)}</bdi>
                              </dd>
                            </div>
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.imbalance')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                <bdi dir="ltr">{money(check.detail.imbalance)}</bdi>
                              </dd>
                            </div>
                          </dl>
                        )}

                        {check.detail.kind === 'drift' && (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[520px] border-collapse">
                              <caption className="sr-only">{tAudit('details.driftTitle')}</caption>
                              <thead className="bg-pp-surface-2">
                                <tr>
                                  <th scope="col" className="px-2 py-1.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.accountNumber')}
                                  </th>
                                  <th scope="col" className="px-2 py-1.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.accountName')}
                                  </th>
                                  <th scope="col" className="px-2 py-1.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.runningBalance')}
                                  </th>
                                  <th scope="col" className="px-2 py-1.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.calculatedBalance')}
                                  </th>
                                  <th scope="col" className="px-2 py-1.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.drift')}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {check.detail.rows.map((row, index) => (
                                  <tr key={`${row.accountNumber}-${index}`} className="border-t border-pp-border text-[12px]">
                                    <td className="px-2 py-1.5 whitespace-nowrap font-mono">
                                      <bdi dir="ltr">{row.accountNumber}</bdi>
                                    </td>
                                    <td className="px-2 py-1.5 whitespace-nowrap text-pp-fg">{row.name}</td>
                                    <td className="px-2 py-1.5 text-end whitespace-nowrap font-mono tabular-nums">
                                      <bdi dir="ltr">{money(row.runningBalance)}</bdi>
                                    </td>
                                    <td className="px-2 py-1.5 text-end whitespace-nowrap font-mono tabular-nums">
                                      <bdi dir="ltr">{money(row.calculatedBalance)}</bdi>
                                    </td>
                                    <td className="px-2 py-1.5 text-end whitespace-nowrap font-mono tabular-nums">
                                      <bdi dir="ltr">{money(row.drift)}</bdi>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {check.detail.kind === 'missingEntries' && (
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.entriesMissing')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                {check.detail.count === null ? tAudit('details.unavailable') : check.detail.count}
                              </dd>
                            </div>
                          </dl>
                        )}

                        {check.detail.kind === 'configuration' && (
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.autoPostSales')}</dt>
                              <dd className="text-pp-fg">
                                {check.detail.autoPostSales === null
                                  ? tAudit('details.unavailable')
                                  : check.detail.autoPostSales
                                    ? tAudit('details.enabled')
                                    : tAudit('details.disabled')}
                              </dd>
                            </div>
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.autoPostPurchases')}</dt>
                              <dd className="text-pp-fg">
                                {check.detail.autoPostPurchases === null
                                  ? tAudit('details.unavailable')
                                  : check.detail.autoPostPurchases
                                    ? tAudit('details.enabled')
                                    : tAudit('details.disabled')}
                              </dd>
                            </div>
                            <div className="bg-pp-surface-2 rounded p-2 sm:col-span-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.missingAccounts')}</dt>
                              <dd className="text-pp-fg">
                                {check.detail.missing.length === 0
                                  ? tAudit('details.none')
                                  : check.detail.missing.map((account, index) => (
                                      <span key={`${account.id ?? account.label}-${index}`} className="inline-block ms-2">
                                        {account.id ? ACCOUNT_LABELS[account.id] : account.label}
                                      </span>
                                    ))}
                              </dd>
                            </div>
                          </dl>
                        )}

                        {check.detail.kind === 'coverage' && (
                          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.coveragePercent')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                {check.detail.percent === null ? tAudit('details.unavailable') : `${check.detail.percent}%`}
                              </dd>
                            </div>
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.assignedSales')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                {check.detail.assigned === null ? tAudit('details.unavailable') : check.detail.assigned}
                              </dd>
                            </div>
                            <div className="bg-pp-surface-2 rounded p-2">
                              <dt className="text-xs text-pp-fg-muted">{tAudit('details.totalSales')}</dt>
                              <dd className="font-mono tabular-nums text-pp-fg">
                                {check.detail.total === null ? tAudit('details.unavailable') : check.detail.total}
                              </dd>
                            </div>
                          </dl>
                        )}

                        {check.detail.kind === 'orphans' && (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[320px] border-collapse">
                              <caption className="sr-only">{tAudit('details.orphansTitle')}</caption>
                              <thead className="bg-pp-surface-2">
                                <tr>
                                  <th scope="col" className="px-2 py-1.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.voucherType')}
                                  </th>
                                  <th scope="col" className="px-2 py-1.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap">
                                    {tAudit('details.entryCount')}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {check.detail.entries.map((entry, index) => (
                                  <tr key={`${entry.voucherType}-${index}`} className="border-t border-pp-border text-[12px]">
                                    <td className="px-2 py-1.5 whitespace-nowrap text-pp-fg">
                                      {VOUCHER_LABELS[entry.voucherType] ?? entry.voucherType}
                                    </td>
                                    <td className="px-2 py-1.5 text-end whitespace-nowrap font-mono tabular-nums">
                                      {entry.count}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function AccountingAuditPage() {
  return (
    <CompanyScopeGuard>
      <AccountingAuditPageInner />
    </CompanyScopeGuard>
  )
}
