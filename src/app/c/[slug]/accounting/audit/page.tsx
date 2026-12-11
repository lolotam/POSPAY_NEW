'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Home, ChevronRight, Shield, CheckCircle2, AlertTriangle, XCircle, RefreshCw, Loader2, ChevronDown, ChevronUp } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'

interface AuditCheck {
  name: string
  status: 'pass' | 'warn' | 'fail'
  message: string
  details?: unknown
}

interface AuditResult {
  checks: AuditCheck[]
  summary: {
    total: number
    pass: number
    warn: number
    fail: number
    overallStatus: 'pass' | 'warn' | 'fail'
  }
  auditedAt: string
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
  const { tenantSlug } = useCompany()
  const [result, setResult] = useState<AuditResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [expandedChecks, setExpandedChecks] = useState<Set<string>>(new Set())

  // Check names come from the audit API; the label is translated here while the
  // API name stays untouched as the stored value.
  const translateCheckName = (name: string): string => {
    switch (name) {
      case 'Debit/Credit Balance':
        return t('audit.checkNames.debitCreditBalance')
      case 'Account Balance Consistency':
        return t('audit.checkNames.accountBalanceConsistency')
      case 'Unposted Sales':
        return t('audit.checkNames.unpostedSales')
      case 'Unposted Purchases':
        return t('audit.checkNames.unpostedPurchases')
      case 'System Account Configuration':
        return t('audit.checkNames.systemAccountConfiguration')
      case 'Cost Center Coverage (Sales)':
        return t('audit.checkNames.costCenterCoverageSales')
      case 'Orphaned GL Entries':
        return t('audit.checkNames.orphanedGlEntries')
      default:
        return name
    }
  }

  const translateStatus = (status: 'pass' | 'warn' | 'fail'): string => {
    switch (status) {
      case 'pass':
        return t('audit.statuses.pass')
      case 'warn':
        return t('audit.statuses.warn')
      case 'fail':
        return t('audit.statuses.fail')
    }
  }

  const runAudit = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/accounting/audit')
      if (!res.ok) throw new Error(t('audit.failedToRun'))
      const data = await res.json()
      setResult(data)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('audit.auditFailed'))
    } finally {
      setLoading(false)
    }
  }, [t])

  const toggleExpand = (name: string) => {
    setExpandedChecks(prev => {
      const next = new Set(prev)
      if (next.has(name)) {
        next.delete(name)
      } else {
        next.add(name)
      }
      return next
    })
  }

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
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg flex items-center gap-2">
            <Shield size={24} className="text-pp-primary" />
            {t('audit.title')}
          </h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('audit.subtitle')}
          </p>
        </div>
        <button
          onClick={runAudit}
          disabled={loading}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          {loading ? t('audit.runningAudit') : t('audit.runAudit')}
        </button>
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
            <div className="flex items-center justify-between">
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
                {t('audit.auditedAt', { date: new Date(result.auditedAt).toLocaleString() })}
              </p>
            </div>
          </div>

          {/* Individual Checks */}
          <div className="bg-pp-surface rounded border border-pp-border overflow-hidden">
            <div className="px-4 py-3 bg-pp-surface-2 border-b border-pp-border">
              <h3 className="text-sm font-semibold text-pp-fg-soft">{t('audit.checksTitle', { count: result.checks.length })}</h3>
            </div>
            <div className="divide-y divide-pp-border">
              {result.checks.map((check) => {
                const style = STATUS_STYLES[check.status]
                const Icon = style.icon
                const isExpanded = expandedChecks.has(check.name)
                const hasDetails = check.details != null

                return (
                  <div key={check.name}>
                    <button
                      type="button"
                      onClick={() => hasDetails && toggleExpand(check.name)}
                      className={`min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center gap-3 text-start ${hasDetails ? 'hover:bg-pp-surface-2 cursor-pointer' : ''}`}
                    >
                      <Icon size={18} className={style.iconColor} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-pp-fg">{translateCheckName(check.name)}</p>
                        <p className={`text-xs ${style.text}`}>{check.message}</p>
                      </div>
                      <span className={`text-xs font-semibold uppercase px-2 py-0.5 rounded ${style.bg} ${style.text}`}>
                        {translateStatus(check.status)}
                      </span>
                      {hasDetails && (
                        isExpanded ? <ChevronUp size={16} className="text-pp-fg-muted" /> : <ChevronDown size={16} className="text-pp-fg-muted" />
                      )}
                    </button>
                    {isExpanded && hasDetails && (
                      <div className="px-4 pb-3 pt-1">
                        <pre className="text-xs bg-pp-surface-2 p-3 rounded overflow-x-auto text-pp-fg-soft">
                          {JSON.stringify(check.details, null, 2)}
                        </pre>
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