'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Home, ChevronRight, Plus, FileText, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { formatDate } from '@/lib/utils/date-format'

interface Requisition {
  id: string
  requisitionNo: string
  status: string
  requestedByName: string | null
  department: string | null
  requiredByDate: string | null
  purpose: string | null
  estimatedTotal: string
  createdAt: string
}

function PurchaseRequisitionsPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('purchasing')
  const tUi = useTranslations('ui')
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-fg-soft', bg: 'bg-pp-surface-2' },
    pending_approval: { label: t('requisitions.statuses.pendingApproval'), color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
    approved: { label: tUi('status.approved'), color: 'text-pp-success', bg: 'bg-pp-success-soft' },
    partially_ordered: { label: t('requisitions.statuses.partiallyOrdered'), color: 'text-pp-info', bg: 'bg-pp-info-soft' },
    ordered: { label: t('requisitions.statuses.ordered'), color: 'text-pp-accent-soft-fg', bg: 'bg-pp-accent-soft' },
    rejected: { label: t('common.statuses.rejected'), color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bg: 'bg-pp-surface-3' },
  }

  const statusTabs = [
    { value: '', label: t('requisitions.tabs.all') },
    { value: 'draft', label: tUi('status.draft') },
    { value: 'pending_approval', label: tUi('status.pending') },
    { value: 'approved', label: tUi('status.approved') },
    { value: 'partially_ordered', label: tUi('status.partial') },
    { value: 'ordered', label: t('requisitions.statuses.ordered') },
    { value: 'rejected', label: t('common.statuses.rejected') },
  ]

  const [statusFilter, setStatusFilter] = useState('')
  const [creating, setCreating] = useState(false)

  const {
    data: requisitions,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: _refresh,
  } = usePaginatedData<Requisition>({
    endpoint: '/api/purchase-requisitions',
    entityType: 'purchase-requisition',
    storageKey: 'purchase-requisitions-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : undefined,
  })

  async function handleCreate() {
    setCreating(true)
    try {
      const res = await fetch('/api/purchase-requisitions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: '' }),
      })
      if (!res.ok) throw new Error('Failed to create requisition')
      const data = await res.json()
      toast.success(t('requisitions.list.created'))
      router.push(`/c/${tenantSlug}/purchase-requisitions/${data.id}`)
    } catch {
      toast.error(t('requisitions.list.createFailed'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label={t('common.dashboard')}
          className="hover:text-pp-fg inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home className="h-4 w-4" />
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{t('requisitions.list.title')}</span>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg">{t('requisitions.list.title')}</h1>
          <p className="text-sm text-pp-fg-muted mt-1">{t('requisitions.list.subtitle')}</p>
        </div>
        <Button
          type="button"
          onClick={handleCreate}
          disabled={creating}
          className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
        >
          {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          {t('requisitions.list.newRequisition')}
        </Button>
      </div>

      {/* Status tabs */}
      <div className="flex gap-1 border-b border-pp-border overflow-x-auto">
        {statusTabs.map(tab => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setStatusFilter(tab.value)}
            className={`px-3 py-2 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
              statusFilter === tab.value
                ? 'border-pp-accent text-pp-fg'
                : 'border-transparent text-pp-fg-muted hover:text-pp-fg'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div>
        <Input
          type="text"
          placeholder={t('requisitions.list.searchPlaceholder')}
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full max-w-md h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
        />
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="overflow-auto max-h-[70dvh]">
          <table className="w-full text-[12px] md:text-sm">
            <thead className="sticky top-0 z-10 bg-pp-surface-2">
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnRequisitionNo')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnStatus')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnRequestedBy')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnDepartment')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnRequiredBy')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnEstimatedTotal')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.list.columnCreated')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && requisitions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                    {t('requisitions.list.loading')}
                  </td>
                </tr>
              ) : requisitions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                    <FileText className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>{t('requisitions.list.empty')}</p>
                  </td>
                </tr>
              ) : (
                requisitions.map(req => {
                  const status = statusConfig[req.status] || statusConfig.draft
                  return (
                    <tr
                      key={req.id}
                      onClick={() => router.push(`/c/${tenantSlug}/purchase-requisitions/${req.id}`)}
                      className="border-b border-pp-border hover:bg-pp-surface-2 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap"><bdi dir="ltr">{req.requisitionNo}</bdi></td>
                      <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${status.color} ${status.bg}`}>
                          {status.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{req.requestedByName || '-'}</td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{req.department || '-'}</td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{req.requiredByDate ? formatDate(req.requiredByDate) : '-'}</td>
                      <td className="px-4 py-3 text-end font-medium text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(req.estimatedTotal), currency, { symbol: true, locale: moneyLocale })}</td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{formatDate(req.createdAt)}</td>
                    </tr>
                  )
                })
              )}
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
      </div>
    </div>
  )
}

export default function PurchaseRequisitionsPage() {
  return (
    <CompanyScopeGuard>
      <PurchaseRequisitionsPageInner />
    </CompanyScopeGuard>
  )
}