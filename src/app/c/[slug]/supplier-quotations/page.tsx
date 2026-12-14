'use client'

import { useState, useEffect } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Home, ChevronRight, Plus, FileText, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePaginatedData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'

interface Quotation {
  id: string
  quotationNo: string
  supplierName: string | null
  status: string
  validUntil: string | null
  deliveryDays: number | null
  total: string
  supplierReference: string | null
  createdByName: string | null
  createdAt: string
}

interface Supplier {
  id: string
  name: string
}

function SupplierQuotationsPageInner() {
  const t = useTranslations('purchasing')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const router = useRouter()
  const { tenantSlug } = useCompany()
  // Station 2.7e (T052): the money and the dates of the screen are read
  // through the shared formatting layer, so the language of the screen, the
  // pattern of the tenant and the zone of the company decide the text.
  const formatting = useFormatting()
  const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-fg-soft', bg: 'bg-pp-surface-2' },
    submitted: { label: tUi('status.submitted'), color: 'text-pp-info', bg: 'bg-pp-info-soft' },
    received: { label: t('common.statuses.received'), color: 'text-pp-success', bg: 'bg-pp-success-soft' },
    awarded: { label: t('quotations.statuses.awarded'), color: 'text-pp-accent-soft-fg', bg: 'bg-pp-accent-soft' },
    rejected: { label: t('common.statuses.rejected'), color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
    expired: { label: t('quotations.statuses.expired'), color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bg: 'bg-pp-surface-3' },
  }

  const statusTabs = [
    { value: '', label: t('quotations.tabs.all') },
    { value: 'draft', label: tUi('status.draft') },
    { value: 'submitted', label: tUi('status.submitted') },
    { value: 'received', label: t('common.statuses.received') },
    { value: 'awarded', label: t('quotations.tabs.awarded') },
  ]

  const [statusFilter, setStatusFilter] = useState('')
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [creating, setCreating] = useState(false)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [newSupplierId, setNewSupplierId] = useState('')

  const {
    data: quotations,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: _refresh,
  } = usePaginatedData<Quotation>({
    endpoint: '/api/supplier-quotations',
    entityType: 'supplier-quotation',
    storageKey: 'supplier-quotations-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : undefined,
  })

  useEffect(() => {
    fetch('/api/suppliers?all=true').then(r => r.json()).then(data => {
      setSuppliers(Array.isArray(data) ? data : data.data || [])
    }).catch(() => {})
  }, [])

  async function handleCreate() {
    if (!newSupplierId) return
    setCreating(true)
    try {
      const res = await fetch('/api/supplier-quotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplierId: newSupplierId }),
      })
      if (!res.ok) throw new Error('Failed')
      const data = await res.json()
      toast.success(t('quotations.list.created'))
      router.push(`/c/${tenantSlug}/supplier-quotations/${data.id}`)
    } catch {
      toast.error(t('quotations.list.createFailed'))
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
        <span className="text-pp-fg font-medium">{t('quotations.list.title')}</span>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg">{t('quotations.list.title')}</h1>
          <p className="text-sm text-pp-fg-muted mt-1">{t('quotations.list.subtitle')}</p>
        </div>
        <Button
          type="button"
          onClick={() => setShowCreateForm(!showCreateForm)}
          className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
        >
          <Plus className="h-4 w-4" /> {t('quotations.list.newQuotation')}
        </Button>
      </div>

      {/* Create form */}
      {showCreateForm && (
        <div className="bg-pp-surface rounded border border-pp-border p-4 flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1 w-full">
            <label className="text-xs text-pp-fg-muted">{t('quotations.list.supplierRequired')}</label>
            <select
              value={newSupplierId}
              onChange={e => setNewSupplierId(e.target.value)}
              className="w-full mt-1 min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg"
            >
              <option value="">{t('quotations.list.selectSupplier')}</option>
              {suppliers.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={handleCreate}
              disabled={!newSupplierId || creating}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {creating && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('quotations.list.create')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShowCreateForm(false)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
            >
              {tCommon('cancel')}
            </Button>
          </div>
        </div>
      )}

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
          placeholder={t('quotations.list.searchPlaceholder')}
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
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnQuotationNo')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnSupplier')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnStatus')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnValidUntil')}</th>
                <th className="text-center px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnLeadTime')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnTotal')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.list.columnCreated')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && quotations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                    {t('quotations.list.loading')}
                  </td>
                </tr>
              ) : quotations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                    <FileText className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>{t('quotations.list.empty')}</p>
                  </td>
                </tr>
              ) : (
                quotations.map(q => {
                  const status = statusConfig[q.status] || statusConfig.draft
                  return (
                    <tr
                      key={q.id}
                      onClick={() => router.push(`/c/${tenantSlug}/supplier-quotations/${q.id}`)}
                      className="border-b border-pp-border hover:bg-pp-surface-2 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap"><bdi dir="ltr">{q.quotationNo}</bdi></td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{q.supplierName || '-'}</td>
                      <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${status.color} ${status.bg}`}>
                          {status.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{q.validUntil ? formatting.formatCivilDate(q.validUntil) : '-'}</td>
                      <td className="px-4 py-3 text-center text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{q.deliveryDays ? t('common.daysCount', { count: q.deliveryDays, countText: String(q.deliveryDays) }) : '-'}</td>
                      <td className="px-4 py-3 text-end font-medium text-[12px] md:text-sm whitespace-nowrap">{formatting.formatMoney(q.total, { symbol: true })}</td>
                      <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{formatting.formatCivilDate(q.createdAt)}</td>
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

export default function SupplierQuotationsPage() {
  return (
    <CompanyScopeGuard>
      <SupplierQuotationsPageInner />
    </CompanyScopeGuard>
  )
}
