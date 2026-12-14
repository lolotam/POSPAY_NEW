'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { displayMoney } from '@/lib/utils/money-values'
import {
  Plus,
  Loader2,
  AlertTriangle,
  Send,
  CheckCircle,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'
import { getStatusColor } from '@/lib/ui/tokens'
import { cn } from '@/lib/utils'
import { format } from 'date-fns'

interface Dunning {
  id: string
  dunningNumber: string
  dunningTypeId: string
  customerId: string
  saleId: string
  outstandingAmount: string
  dunningFee: string
  dunningInterest: string
  grandTotal: string
  status: 'draft' | 'unresolved' | 'resolved' | 'cancelled'
  sentAt: string | null
  createdAt: string
  dunningTypeName: string | null
  customerName: string | null
}

interface DunningType {
  id: string
  name: string
  startDay: number
  endDay: number
}

interface Customer {
  id: string
  name: string
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function DunningStatusBadge({ status, label }: { status: string; label: string }) {
  const colors = getStatusColor(status)
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-medium rounded-full whitespace-nowrap px-2 py-0.5 text-xs',
        colors.bg,
        colors.text,
      )}
    >
      <span className={cn('w-1.5 h-1.5 rounded-full', colors.dot)} />
      {label}
    </span>
  )
}

function DunningPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accounting')
  const { currency } = useCurrency()
  const [showModal, setShowModal] = useState(false)
  const [form, setForm] = useState({ dunningTypeId: '', customerId: '', saleId: '' })
  const [saving, setSaving] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')
  const [dunningTypes, setDunningTypes] = useState<DunningType[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])

  const {
    data: dunnings,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Dunning>({
    endpoint: '/api/accounting/dunnings',
    entityType: 'dunning',
    storageKey: 'dunnings-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : {},
  })

  // The stored status code stays untouched; only its display label is translated.
  const statusLabels: Record<string, string> = {
    draft: t('dunning.statuses.draft'),
    unresolved: t('dunning.statuses.unresolved'),
    resolved: t('dunning.statuses.resolved'),
    cancelled: t('dunning.statuses.cancelled'),
  }

  useEffect(() => {
    Promise.all([
      fetch('/api/accounting/dunning-types?all=true').then((r) => r.json()),
      fetch('/api/customers?all=true').then((r) => r.json()),
    ]).then(([dt, c]) => {
      setDunningTypes(Array.isArray(dt) ? dt : dt.data || [])
      setCustomers(Array.isArray(c) ? c : c.data || [])
    }).catch(() => {})
  }, [])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.dunningTypeId || !form.customerId || !form.saleId) {
      toast.error(t('dunning.allFieldsRequired'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/accounting/dunnings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })

      if (res.ok) {
        toast.success(t('dunning.created'))
        setShowModal(false)
        setForm({ dunningTypeId: '', customerId: '', saleId: '' })
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('dunning.createFailed'))
      }
    } catch {
      toast.error(t('dunning.createError'))
    } finally {
      setSaving(false)
    }
  }

  async function updateStatus(id: string, status: string) {
    try {
      const res = await fetch(`/api/accounting/dunnings/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (res.ok) {
        toast.success(status === 'unresolved' ? t('dunning.sent') : t('dunning.resolved'))
        refresh()
      }
    } catch {
      toast.error(t('dunning.updateFailed'))
    }
  }

  if (loading && dunnings.length === 0) {
    return <PageLoading text={t('dunning.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('dunning.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('dunning.searchPlaceholder')}
      actionContent={
        <button
          onClick={() => { setForm({ dunningTypeId: '', customerId: '', saleId: '' }); setShowModal(true) }}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('dunning.newDunning')}
        </button>
      }
    >
      {/* Filters */}
      <div className="flex items-center gap-3 px-4 py-2 bg-pp-surface border-b border-pp-border">
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          className="min-h-[44px] xl:min-h-0 border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">{t('dunning.allStatuses')}</option>
          <option value="draft">{t('dunning.statuses.draft')}</option>
          <option value="unresolved">{t('dunning.statuses.unresolved')}</option>
          <option value="resolved">{t('dunning.statuses.resolved')}</option>
          <option value="cancelled">{t('dunning.statuses.cancelled')}</option>
        </select>
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('dunning.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.dunningNumberColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.typeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.customerColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.outstandingColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.totalColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.statusColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.dateColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunning.actionsColumn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {dunnings.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <AlertTriangle size={32} className="text-pp-fg-muted" />
                    <p>{t('dunning.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              dunnings.map((d) => (
                <tr key={d.id} className="hover:bg-pp-surface-2 transition-colors">
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-primary whitespace-nowrap">
                    <bdi dir="ltr">{d.dunningNumber}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">{d.dunningTypeName || '-'}</td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg whitespace-nowrap">{d.customerName || '-'}</td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{displayMoney(Number(d.outstandingAmount), currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium text-pp-fg whitespace-nowrap">
                    <bdi dir="ltr">{displayMoney(Number(d.grandTotal), currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <DunningStatusBadge status={d.status} label={statusLabels[d.status] || d.status} />
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{format(new Date(d.createdAt), 'MMM dd, yyyy')}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <div className="flex items-center justify-end gap-1">
                      {d.status === 'draft' && (
                        <button
                          onClick={() => updateStatus(d.id, 'unresolved')}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                          title={t('dunning.sendAction')}
                        >
                          <Send size={16} />
                        </button>
                      )}
                      {d.status === 'unresolved' && (
                        <button
                          onClick={() => updateStatus(d.id, 'resolved')}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-success hover:bg-pp-success-soft rounded transition-colors"
                          title={t('dunning.resolveAction')}
                        >
                          <CheckCircle size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4 pagination-sticky"
        />
      </div>

      {/* Create Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">{t('dunning.newTitle')}</h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunning.dunningTypeLabel')}</label>
                <select value={form.dunningTypeId} onChange={(e) => setForm({ ...form, dunningTypeId: e.target.value })} className={selectClass} required>
                  <option value="">{t('dunning.selectType')}</option>
                  {dunningTypes.map((dt) => (
                    <option key={dt.id} value={dt.id}>
                      {dt.name} ({t('dunning.dayRange', { start: dt.startDay, end: dt.endDay })})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunning.customerLabel')}</label>
                <select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className={selectClass} required>
                  <option value="">{t('dunning.selectCustomer')}</option>
                  {customers.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunning.saleInvoiceIdLabel')}</label>
                <input type="text" value={form.saleId} onChange={(e) => setForm({ ...form, saleId: e.target.value })} className={inputClass} placeholder={t('dunning.saleInvoiceIdPlaceholder')} required />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowModal(false)} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors">{t('common.cancel')}</button>
                <button type="submit" disabled={saving} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ListPageLayout>
  )
}

export default function DunningPage() {
  return (
    <CompanyScopeGuard>
      <DunningPageInner />
    </CompanyScopeGuard>
  )
}
