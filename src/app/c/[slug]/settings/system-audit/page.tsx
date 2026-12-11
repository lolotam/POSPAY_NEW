'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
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

const CATEGORIES = [
  { key: 'sales', label: 'Sales', icon: ShoppingCart, color: 'text-pp-info', bg: 'bg-pp-info-soft' },
  { key: 'purchases', label: 'Purchases', icon: Truck, color: 'text-pp-success', bg: 'bg-pp-success-soft' },
  { key: 'stock', label: 'Stock', icon: Package, color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  { key: 'accounting', label: 'Accounting', icon: BookOpen, color: 'text-pp-accent', bg: 'bg-pp-accent-soft' },
  { key: 'customers', label: 'Customers', icon: Users, color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  { key: 'suppliers', label: 'Suppliers', icon: Building2, color: 'text-pp-info', bg: 'bg-pp-info-soft' },
  { key: 'work-orders', label: 'Work Orders', icon: Wrench, color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  { key: 'layaways', label: 'Layaways', icon: CreditCard, color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  { key: 'gift-cards', label: 'Gift Cards', icon: Gift, color: 'text-pp-accent', bg: 'bg-pp-accent-soft' },
  { key: 'pos-shifts', label: 'POS Shifts', icon: Monitor, color: 'text-pp-success', bg: 'bg-pp-success-soft' },
]

const severityConfig = {
  critical: { icon: AlertCircle, color: 'text-pp-danger font-bold', bg: 'bg-pp-danger-soft', border: 'border-s-pp-danger' },
  high: { icon: AlertTriangle, color: 'text-pp-danger', bg: 'bg-pp-danger-soft', border: 'border-s-pp-danger/60' },
  medium: { icon: Info, color: 'text-pp-warning', bg: 'bg-pp-warning-soft', border: 'border-s-pp-warning' },
  low: { icon: Info, color: 'text-pp-fg-muted', bg: 'bg-pp-surface-2', border: 'border-s-pp-border-strong' },
}

function SystemAuditPageInner() {
  const { tenantSlug } = useCompany()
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
        toast.success('System audit started')
        setProgress({
          status: 'running',
          currentCategory: null,
          completedCategories: 0,
          totalCategories: 10,
          totalFindings: 0,
          startedAt: new Date().toISOString(),
          completedAt: null,
        })
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to start audit')
      }
    } catch {
      toast.error('Error starting audit')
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
      toast.error('Failed to dismiss')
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
      toast.success(`Dismissed ${ids.length} findings`)
      refresh()
      fetchCategoryCounts()
    } catch {
      toast.error('Failed to dismiss all')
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
      <nav className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg-soft transition-colors" aria-label="Home">
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/settings`} className="hover:text-pp-fg-soft transition-colors">
          Settings
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">System Audit</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg flex items-center gap-2">
            <ShieldCheck size={24} className="text-pp-accent" />
            System Audit
          </h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            Comprehensive integrity checks across all workflows
          </p>
        </div>
        <Button
          type="button"
          onClick={handleStartAudit}
          disabled={isRunning || starting}
          className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2.5 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm font-medium self-start sm:self-auto"
        >
          {isRunning || starting ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Play size={16} />
          )}
          {isRunning ? 'Audit Running...' : 'Run Full Audit'}
        </Button>
      </div>

      {/* Progress Bar */}
      {isRunning && progress && (
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-sm font-medium text-pp-fg-soft flex items-center gap-2">
              <Loader2 size={14} className="animate-spin text-pp-accent" />
              {progress.currentCategory ? `Checking ${progress.currentCategory}...` : 'Initializing...'}
            </span>
            <span className="text-sm text-pp-fg-muted">
              {progress.completedCategories}/{progress.totalCategories} categories, {progress.totalFindings} issues found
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
            <CheckCircle size={16} className="text-pp-success shrink-0" />
            <span className="text-sm font-medium text-pp-success">
              Audit completed — {totalFindings} {totalFindings === 1 ? 'issue' : 'issues'} found
            </span>
          </div>
          <span className="text-xs text-pp-success">
            {progress.completedAt ? new Date(progress.completedAt).toLocaleString() : ''}
          </span>
        </div>
      )}

      {/* Error Banner */}
      {progress?.status === 'error' && (
        <div className="bg-pp-danger-soft border border-pp-danger/30 rounded p-4 flex items-center gap-2">
          <AlertCircle size={16} className="text-pp-danger shrink-0" />
          <span className="text-sm font-medium text-pp-danger">
            Audit failed: {progress.error || 'Unknown error'}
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
                  <Icon size={14} className={cat.color} />
                </div>
                <span className="text-xs font-medium text-pp-fg-muted">{cat.label}</span>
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
          onChange={e => setCategoryFilter(e.target.value)}
          className="min-h-[44px] xl:min-h-0 px-3 py-1.5 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-accent"
        >
          <option value="">All Categories</option>
          {CATEGORIES.map(c => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </select>
        <select
          value={severityFilter}
          onChange={e => setSeverityFilter(e.target.value)}
          className="min-h-[44px] xl:min-h-0 px-3 py-1.5 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-accent"
        >
          <option value="">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        {(categoryFilter || severityFilter) && (
          <button
            type="button"
            onClick={() => { setCategoryFilter(''); setSeverityFilter('') }}
            className="min-h-[44px] xl:min-h-0 text-xs text-pp-fg-muted hover:text-pp-fg flex items-center gap-1"
          >
            <X size={12} /> Clear filters
          </button>
        )}
        {progress?.completedAt && (
          <span className="text-xs text-pp-fg-muted flex items-center gap-1">
            <Clock size={12} />
            Last audit: {new Date(progress.completedAt).toLocaleString()}
          </span>
        )}
        <div className="ms-auto flex items-center gap-2">
          {findings.length > 0 && (
            <button
              type="button"
              onClick={handleDismissAll}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2.5 py-1.5 text-xs text-pp-danger hover:bg-pp-danger-soft rounded-md transition-colors"
              title="Dismiss all visible findings"
            >
              <Trash2 size={13} />
              Dismiss page
            </button>
          )}
          <button
            type="button"
            onClick={() => { refresh(); fetchCategoryCounts() }}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded-md text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 transition-colors"
            title="Refresh"
            aria-label="Refresh"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {/* Results Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        {loading ? (
          <div className="p-8 text-center text-pp-fg-muted">
            <Loader2 size={20} className="animate-spin mx-auto mb-2" />
            Loading audit results...
          </div>
        ) : findings.length === 0 ? (
          <div className="p-8 text-center">
            <CheckCircle size={32} className="mx-auto mb-2 text-pp-success" />
            <p className="text-sm text-pp-fg-muted">
              {totalFindings === 0 ? 'No issues found. Run an audit to check system integrity.' : 'No issues matching current filters.'}
            </p>
          </div>
        ) : (
          <>
            <div className="list-container-xl overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="table-sticky-header bg-pp-surface-2 border-b border-pp-border">
                  <tr className="text-xs text-pp-fg-muted uppercase tracking-wider">
                    <th className="px-4 py-3 text-start w-24">Severity</th>
                    <th className="px-4 py-3 text-start w-28">Category</th>
                    <th className="px-4 py-3 text-start">Issue</th>
                    <th className="px-4 py-3 text-start w-32">Date</th>
                    <th className="px-4 py-3 text-end w-20">Actions</th>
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
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1 text-xs font-medium ${sev.color}`}>
                            <SevIcon size={13} />
                            <span className="capitalize">{finding.severity}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 text-xs text-pp-fg-soft">
                            <CatIcon size={13} />
                            {cat?.label || finding.metadata?.auditCategory || '-'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-sm font-medium text-pp-fg">{finding.title}</p>
                          <p className="text-xs text-pp-fg-muted mt-0.5">{finding.message}</p>
                          {link && (
                            <Link href={link} className="text-xs text-pp-accent hover:text-pp-accent-hover hover:underline mt-0.5 inline-block">
                              View entity
                            </Link>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-pp-fg-muted">
                          {new Date(finding.createdAt).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => handleDismiss(finding.id)}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg rounded"
                            title="Dismiss"
                            aria-label="Dismiss"
                          >
                            <X size={14} />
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
