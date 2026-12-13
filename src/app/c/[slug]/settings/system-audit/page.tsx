'use client'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useTranslations } from 'next-intl'

import { usePaginatedData, useRealtimeData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@ui-sdk/react/button'
import { toast } from '@/components/ui/toast'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { cn } from '@/lib/utils'
import {
  ShieldCheck, Play, Loader2, AlertTriangle, AlertCircle, Info,
  CheckCircle, ChevronRight, Home, X, RefreshCw, Trash2, Clock,
  ShoppingCart, Package, BookOpen, Truck, Users,
  Building2, Wrench, CreditCard, Gift, Monitor,
} from 'lucide-react'
import Link from 'next/link'
import { useCompany } from '@/components/providers/CompanyContextProvider'

interface AuditAlert {
  id: string
  type: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  message: string
  entityType: string | null
  entityId: string | null
  metadata: { auditCategory?: string; auditId?: string } | null
  dismissedAt: string | null
  createdAt: string
}

interface AuditProgress {
  status: 'idle' | 'running' | 'completed' | 'error'
  currentCategory: string | null
  completedCategories: number
  totalCategories: number
  totalFindings: number
  startedAt: string | null
  completedAt: string | null
  error?: string
}

interface CategoryCount {
  category: string
  count: number
}

/**
 * The categories of the audit. The server names a category by its own label
 * while it runs, so the label of the server is kept beside the key and the
 * screen shows its own word.
 */
const CATEGORIES = [
  { key: 'sales', serverLabel: 'Sales', icon: ShoppingCart, color: 'text-pp-info', bg: 'bg-pp-info-soft' },
  { key: 'purchases', serverLabel: 'Purchases', icon: Truck, color: 'text-pp-success', bg: 'bg-pp-success-soft' },
  { key: 'stock', serverLabel: 'Stock', icon: Package, color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  { key: 'accounting', serverLabel: 'Accounting', icon: BookOpen, color: 'text-pp-accent', bg: 'bg-pp-accent-soft' },
  { key: 'customers', serverLabel: 'Customers', icon: Users, color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  { key: 'suppliers', serverLabel: 'Suppliers', icon: Building2, color: 'text-pp-info', bg: 'bg-pp-info-soft' },
  { key: 'work-orders', serverLabel: 'Work Orders', icon: Wrench, color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  { key: 'layaways', serverLabel: 'Layaways', icon: CreditCard, color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  { key: 'gift-cards', serverLabel: 'Gift Cards', icon: Gift, color: 'text-pp-accent', bg: 'bg-pp-accent-soft' },
  { key: 'pos-shifts', serverLabel: 'POS Shifts', icon: Monitor, color: 'text-pp-success', bg: 'bg-pp-success-soft' },
]

const severityConfig = {
  critical: { icon: AlertCircle, color: 'text-pp-danger font-bold', bg: 'bg-pp-danger-soft', border: 'border-s-pp-danger' },
  high: { icon: AlertTriangle, color: 'text-pp-danger', bg: 'bg-pp-danger-soft', border: 'border-s-pp-danger/60' },
  medium: { icon: Info, color: 'text-pp-warning', bg: 'bg-pp-warning-soft', border: 'border-s-pp-warning' },
  low: { icon: Info, color: 'text-pp-fg-muted', bg: 'bg-pp-surface-2', border: 'border-s-pp-border-strong' },
}

function SystemAuditPageInner() {
  const formatting = useFormatting()
  const { tenantSlug } = useCompany()
  const t = useTranslations('settings')
  const tNav = useTranslations('nav')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [progress, setProgress] = useState<AuditProgress | null>(null)
  const [categoryFilter, setCategoryFilter] = useState('')
  const [severityFilter, setSeverityFilter] = useState('')
  const [categoryCounts, setCategoryCounts] = useState<CategoryCount[]>([])
  const [starting, setStarting] = useState(false)
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const {
    data: findings,
    pagination,
    loading,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<AuditAlert>({
    endpoint: '/api/audit',
    entityType: 'ai-alert',
    storageKey: 'audit-page-size',
    additionalParams: {
      ...(categoryFilter ? { category: categoryFilter } : {}),
      ...(severityFilter ? { severity: severityFilter } : {}),
    },
  })

  /**
   * The display string of every value the server sends. The value keeps its
   * own name; the word the user reads belongs to the section.
   */
  const CATEGORY_LABELS: Record<string, string> = useMemo(
    () => ({
      sales: t('systemAudit.categories.sales'),
      purchases: t('systemAudit.categories.purchases'),
      stock: t('systemAudit.categories.stock'),
      accounting: t('systemAudit.categories.accounting'),
      customers: t('systemAudit.categories.customers'),
      suppliers: t('systemAudit.categories.suppliers'),
      'work-orders': t('systemAudit.categories.workOrders'),
      layaways: t('systemAudit.categories.layaways'),
      'gift-cards': t('systemAudit.categories.giftCards'),
      'pos-shifts': t('systemAudit.categories.posShifts'),
    }),
    [t],
  )

  const SEVERITY_LABELS: Record<string, string> = useMemo(
    () => ({
      critical: t('systemAudit.severities.critical'),
      high: t('systemAudit.severities.high'),
      medium: t('systemAudit.severities.medium'),
      low: t('systemAudit.severities.low'),
    }),
    [t],
  )

  /** The word of a category, or its own key when the server names a new one. */
  const categoryLabel = useCallback(
    (key: string): string => CATEGORY_LABELS[key] ?? key,
    [CATEGORY_LABELS],
  )

  /**
   * The category the audit is running in. The server names it by its own
   * label; the screen shows the word of its own category when it knows it.
   */
  const progressCategoryLabel = useCallback(
    (serverLabel: string): string => {
      const found = CATEGORIES.find(c => c.serverLabel.toLowerCase() === serverLabel.toLowerCase())
      return found ? categoryLabel(found.key) : serverLabel
    },
    [categoryLabel],
  )

  // Extract categoryCounts from the response - use a separate fetch
  const fetchCategoryCounts = useCallback(async () => {
    try {
      const res = await fetch('/api/audit?page=1&pageSize=1')
      if (res.ok) {
        const data = await res.json()
        if (data.categoryCounts) {
          setCategoryCounts(data.categoryCounts)
        }
      }
    } catch {
      // Silently fail
    }
  }, [])

  useRealtimeData(fetchCategoryCounts, { entityType: 'ai-alert' })

  // Poll progress while audit is running
  const fetchProgress = useCallback(async () => {
    try {
      const res = await fetch('/api/audit/progress')
      if (res.ok) {
        const data = await res.json()
        setProgress(data)
        return data
      }
    } catch {
      // Silently fail
    }
    return null
  }, [])

  useEffect(() => {
    fetchProgress()
  }, [fetchProgress])

  useEffect(() => {
    if (progress?.status === 'running') {
      if (!pollingRef.current) {
        pollingRef.current = setInterval(async () => {
          const p = await fetchProgress()
          if (p && p.status !== 'running') {
            if (pollingRef.current) {
              clearInterval(pollingRef.current)
              pollingRef.current = null
            }
            refresh()
            fetchCategoryCounts()
          }
        }, 1500)
      }
    } else {
      if (pollingRef.current) {
        clearInterval(pollingRef.current)
        pollingRef.current = null
      }
    }
    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current)
        pollingRef.current = null
      }
    }
  }, [progress?.status, fetchProgress, refresh, fetchCategoryCounts])

  async function handleStartAudit() {
    setStarting(true)
    try {
      const res = await fetch('/api/audit', { method: 'POST' })
      if (res.ok) {
        toast.success(t('systemAudit.toasts.started'))
        setProgress({
          status: 'running',
          currentCategory: null,
          completedCategories: 0,
          totalCategories: 10,
          totalFindings: 0,
          startedAt: new Date().toISOString(),
          completedAt: null,
        })
        return
      }
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
    } catch {
      toast.error(describeNetwork())
    } finally {
      setStarting(false)
    }
  }

  async function handleDismiss(id: string) {
    try {
      await fetch('/api/ai/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'dismiss' }),
      })
      refresh()
      fetchCategoryCounts()
    } catch {
      toast.error(describeNetwork())
    }
  }

  async function handleDismissAll() {
    if (findings.length === 0) return
    try {
      const ids = findings.map(f => f.id)
      await fetch('/api/ai/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action: 'dismiss' }),
      })
      toast.success(t('systemAudit.toasts.dismissedAll', { count: ids.length }))
      refresh()
      fetchCategoryCounts()
    } catch {
      toast.error(describeNetwork())
    }
  }

  function getEntityLink(entityType: string | null, entityId: string | null): string | null {
    if (!entityType || !entityId) return null
    const base = `/c/${tenantSlug}`
    switch (entityType) {
      case 'sale': return `${base}/sales/${entityId}`
      case 'purchase': return `${base}/purchases/${entityId}`
      case 'work_order': return `${base}/work-orders/${entityId}`
      case 'item': return `${base}/items`
      case 'customer': return `${base}/customers`
      case 'supplier': return `${base}/suppliers`
      case 'layaway': return `${base}/layaways/${entityId}`
      case 'stock_movement': return `${base}/stock-movements`
      case 'gift_card': return `${base}/settings/gift-cards`
      case 'pos_closing': return `${base}/pos/daily-summary`
      case 'account': return `${base}/accounting/chart-of-accounts`
      case 'gl_entry': return `${base}/accounting/general-ledger`
      default: return null
    }
  }

  function getCategoryCount(key: string): number {
    const found = categoryCounts.find(c => c.category === key)
    return found ? Number(found.count) : 0
  }

  const totalFindings = categoryCounts.reduce((sum, c) => sum + Number(c.count), 0)
  const isRunning = progress?.status === 'running'

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav aria-label={tNav('breadcrumb')} className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg-soft transition-colors" aria-label={t('systemAudit.breadcrumb.home')}>
          <Home size={14} aria-hidden="true" />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
        <Link href={`/c/${tenantSlug}/settings`} className="hover:text-pp-fg-soft transition-colors">
          {t('systemAudit.breadcrumb.settings')}
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
        <span className="text-pp-fg font-medium">{t('systemAudit.title')}</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg flex items-center gap-2">
            <ShieldCheck size={24} className="text-pp-accent" aria-hidden="true" />
            {t('systemAudit.title')}
          </h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('systemAudit.subtitle')}
          </p>
        </div>
        <Button
          type="button"
          data-variant="primary"
          pendingAnnouncement=""
          onClick={handleStartAudit}
          disabled={isRunning || starting}
          aria-busy={starting || undefined}
          className={cn(hierarchyStyles.primaryButton, 'h-auto min-h-[44px] xl:min-h-0 self-start sm:self-auto')}
        >
          {isRunning || starting ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : (
            <Play size={16} aria-hidden="true" />
          )}
          {isRunning ? t('systemAudit.actions.auditRunning') : t('systemAudit.actions.runAudit')}
        </Button>
      </div>

      {/* Progress Bar */}
      {isRunning && progress && (
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-sm font-medium text-pp-fg-soft flex items-center gap-2">
              <Loader2 size={14} className="animate-spin text-pp-accent" aria-hidden="true" />
              {progress.currentCategory
                ? t('systemAudit.progress.checking', { category: progressCategoryLabel(progress.currentCategory) })
                : t('systemAudit.progress.initializing')}
            </span>
            <span className="text-sm text-pp-fg-muted">
              {t('systemAudit.progress.categories', {
                completed: progress.completedCategories,
                total: progress.totalCategories,
                findings: progress.totalFindings,
              })}
            </span>
          </div>
          <div className="w-full bg-pp-surface-3 rounded-full h-2">
            <div
              className="bg-pp-accent h-2 rounded-full transition-all duration-500 ease-out"
              style={{ width: `${(progress.completedCategories / progress.totalCategories) * 100}%` }}
            />
          </div>
        </div>
      )}

      {/* Completed Banner */}
      {progress?.status === 'completed' && (
        <div className="bg-pp-success-soft border border-pp-success/30 rounded p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle size={16} className="text-pp-success shrink-0" aria-hidden="true" />
            <span className="text-sm font-medium text-pp-success">
              {t('systemAudit.completed', { count: totalFindings })}
            </span>
          </div>
          <span className="text-xs text-pp-success">
            {progress.completedAt ? formatting.formatInstant(progress.completedAt) : ''}
          </span>
        </div>
      )}

      {/* Error Banner */}
      {progress?.status === 'error' && (
        <div className="bg-pp-danger-soft border border-pp-danger/30 rounded p-4 flex items-center gap-2" role="alert">
          <AlertCircle size={16} className="text-pp-danger shrink-0" aria-hidden="true" />
          <span className="text-sm font-medium text-pp-danger">
            {t('systemAudit.errors.auditFailed')}{' '}
            {progress.error
              ? <bdi dir="ltr" className="font-normal">{progress.error}</bdi>
              : t('systemAudit.errors.unknown')}
          </span>
        </div>
      )}

      {/* Category Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {CATEGORIES.map(cat => {
          const count = getCategoryCount(cat.key)
          const Icon = cat.icon
          const isActive = categoryFilter === cat.key
          return (
            <button
              type="button"
              key={cat.key}
              onClick={() => setCategoryFilter(isActive ? '' : cat.key)}
              className={`min-h-[44px] p-3 rounded border text-start transition-all ${
                isActive
                  ? 'border-pp-accent ring-1 ring-pp-ring'
                  : 'border-pp-border hover:border-pp-border-strong'
              } bg-pp-surface`}
            >
              <div className="flex items-center gap-2 mb-1">
                <div className={`p-1 rounded ${cat.bg}`}>
                  <Icon size={14} className={cat.color} aria-hidden="true" />
                </div>
                <span className="text-xs font-medium text-pp-fg-muted">{categoryLabel(cat.key)}</span>
              </div>
              <p className={`text-lg font-bold ${count > 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                {count}
              </p>
            </button>
          )
        })}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={categoryFilter}
          aria-label={t('systemAudit.columns.category')}
          onChange={e => setCategoryFilter(e.target.value)}
          className="min-h-[44px] xl:min-h-0 px-3 py-1.5 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-accent"
        >
          <option value="">{t('systemAudit.filters.allCategories')}</option>
          {CATEGORIES.map(c => (
            <option key={c.key} value={c.key}>{categoryLabel(c.key)}</option>
          ))}
        </select>
        <select
          value={severityFilter}
          aria-label={t('systemAudit.columns.severity')}
          onChange={e => setSeverityFilter(e.target.value)}
          className="min-h-[44px] xl:min-h-0 px-3 py-1.5 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-accent"
        >
          <option value="">{t('systemAudit.filters.allSeverities')}</option>
          <option value="critical">{SEVERITY_LABELS.critical}</option>
          <option value="high">{SEVERITY_LABELS.high}</option>
          <option value="medium">{SEVERITY_LABELS.medium}</option>
          <option value="low">{SEVERITY_LABELS.low}</option>
        </select>
        {(categoryFilter || severityFilter) && (
          <button
            type="button"
            onClick={() => { setCategoryFilter(''); setSeverityFilter('') }}
            className="min-h-[44px] xl:min-h-0 text-xs text-pp-fg-muted hover:text-pp-fg flex items-center gap-1"
          >
            <X size={12} aria-hidden="true" /> {t('systemAudit.actions.clearFilters')}
          </button>
        )}
        {progress?.completedAt && (
          <span className="text-xs text-pp-fg-muted flex items-center gap-1">
            <Clock size={12} aria-hidden="true" />
            {t('systemAudit.lastAudit', { date: formatting.formatInstant(progress.completedAt) })}
          </span>
        )}
        <div className="ms-auto flex items-center gap-2">
          {findings.length > 0 && (
            <button
              type="button"
              onClick={handleDismissAll}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2.5 py-1.5 text-xs text-pp-danger hover:bg-pp-danger-soft rounded-md transition-colors"
              title={t('systemAudit.actions.dismissAllTitle')}
            >
              <Trash2 size={13} aria-hidden="true" />
              {t('systemAudit.actions.dismissAll')}
            </button>
          )}
          <button
            type="button"
            onClick={() => { refresh(); fetchCategoryCounts() }}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded-md text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 transition-colors"
            title={t('common.refresh')}
            aria-label={t('common.refresh')}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Results Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        {loading ? (
          <div className="p-8 text-center text-pp-fg-muted">
            <Loader2 size={20} className="animate-spin mx-auto mb-2" aria-hidden="true" />
            {t('systemAudit.loading')}
          </div>
        ) : findings.length === 0 ? (
          <div className="p-8 text-center">
            <CheckCircle size={32} className="mx-auto mb-2 text-pp-success" aria-hidden="true" />
            <p className="text-sm text-pp-fg-muted">
              {totalFindings === 0 ? t('systemAudit.empty.noIssues') : t('systemAudit.empty.noMatches')}
            </p>
          </div>
        ) : (
          <>
            <div
              role="region"
              aria-label={t('systemAudit.tableCaption')}
              tabIndex={0}
              className={cn(hierarchyStyles.tableContainer, 'border-0 shadow-none rounded-none')}
            >
              <table className="w-full min-w-[720px] border-collapse text-pp-xs sm:text-pp-sm">
                <caption className="sr-only">{t('systemAudit.tableCaption')}</caption>
                <thead className="table-sticky-header bg-pp-surface-2 border-b border-pp-border">
                  <tr className="text-pp-2xs sm:text-pp-sm text-pp-fg-muted uppercase tracking-wider">
                    <th scope="col" className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap sm:px-4 w-24">
                      {t('systemAudit.columns.severity')}
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap sm:px-4 w-28">
                      {t('systemAudit.columns.category')}
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap sm:px-4">
                      {t('systemAudit.columns.issue')}
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap sm:px-4 w-32">
                      {t('systemAudit.columns.date')}
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap sm:px-4 w-20">
                      {t('systemAudit.columns.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {findings.map(finding => {
                    const sev = severityConfig[finding.severity]
                    const SevIcon = sev.icon
                    const cat = CATEGORIES.find(c => c.key === finding.metadata?.auditCategory)
                    const CatIcon = cat?.icon || ShieldCheck
                    const link = getEntityLink(finding.entityType, finding.entityId)

                    return (
                      <tr key={finding.id} className={`border-s-2 ${sev.border} hover:bg-pp-surface-2`}>
                        <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                          <span className={`inline-flex items-center gap-1 text-pp-xs font-medium ${sev.color}`}>
                            <SevIcon size={13} aria-hidden="true" />
                            <span>{SEVERITY_LABELS[finding.severity] ?? finding.severity}</span>
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                          <span className="inline-flex items-center gap-1 text-pp-xs text-pp-fg-soft">
                            <CatIcon size={13} aria-hidden="true" />
                            {cat ? categoryLabel(cat.key) : (finding.metadata?.auditCategory || t('common.none'))}
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 sm:px-4">
                          <p className="text-pp-xs sm:text-pp-sm font-medium text-pp-fg">{finding.title}</p>
                          <p className="text-pp-2xs sm:text-pp-xs text-pp-fg-muted mt-0.5">{finding.message}</p>
                          {link && (
                            <Link href={link} className="text-pp-xs text-pp-accent hover:text-pp-accent-hover hover:underline mt-0.5 inline-block">
                              {t('systemAudit.actions.viewEntity')}
                            </Link>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-pp-2xs sm:text-pp-xs text-pp-fg-muted whitespace-nowrap sm:px-4">
                          {formatting.formatCivilDate(finding.createdAt)}
                        </td>
                        <td className="px-2.5 py-2.5 text-end sm:px-4">
                          <button
                            type="button"
                            onClick={() => handleDismiss(finding.id)}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg rounded"
                            title={t('systemAudit.actions.dismiss')}
                            aria-label={t('systemAudit.actions.dismiss')}
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pagination.page}
              pageSize={pagination.pageSize}
              total={pagination.total}
              totalPages={pagination.totalPages}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              className="border-t border-pp-border px-4"
            />
          </>
        )}
      </div>
    </div>
  )
}

export default function SystemAuditPage() {
  return (
    <CompanyScopeGuard>
      <SystemAuditPageInner />
    </CompanyScopeGuard>
  )
}
