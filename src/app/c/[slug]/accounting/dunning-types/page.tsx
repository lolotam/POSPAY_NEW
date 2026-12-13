'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney } from '@/lib/utils/money-values'
import {
  Plus,
  Loader2,
  Pencil,
  Trash2,
  AlertTriangle,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'

interface DunningType {
  id: string
  name: string
  startDay: number
  endDay: number
  dunningFee: string
  interestRate: string
  bodyText: string | null
  isActive: boolean
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

const initialForm = {
  name: '',
  startDay: 0,
  endDay: 30,
  dunningFee: '0',
  interestRate: '0',
  bodyText: '',
  isActive: true,
}

function DunningTypesPageInner() {
  const t = useTranslations('accounting')
  const formatting = useFormatting()
  const { currency } = useCurrency()
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(initialForm)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const {
    data: types,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<DunningType>({
    endpoint: '/api/accounting/dunning-types',
    entityType: 'dunning-type',
    storageKey: 'dunning-types-page-size',
  })

  function openCreate() {
    setEditingId(null)
    setForm(initialForm)
    setShowModal(true)
  }

  function openEdit(dt: DunningType) {
    setEditingId(dt.id)
    setForm({
      name: dt.name,
      startDay: dt.startDay,
      endDay: dt.endDay,
      dunningFee: dt.dunningFee,
      interestRate: dt.interestRate,
      bodyText: dt.bodyText || '',
      isActive: dt.isActive,
    })
    setShowModal(true)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) {
      toast.error(t('dunningTypes.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const url = editingId
        ? `/api/accounting/dunning-types/${editingId}`
        : '/api/accounting/dunning-types'
      const res = await fetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          startDay: Number(form.startDay),
          endDay: Number(form.endDay),
          dunningFee: Number(form.dunningFee),
          interestRate: Number(form.interestRate),
        }),
      })

      if (res.ok) {
        toast.success(editingId ? t('dunningTypes.updated') : t('dunningTypes.created'))
        setShowModal(false)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('dunningTypes.saveFailed'))
      }
    } catch {
      toast.error(t('dunningTypes.saveError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm(t('dunningTypes.deleteConfirm'))) return
    setDeleting(id)
    try {
      const res = await fetch(`/api/accounting/dunning-types/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('dunningTypes.deleted'))
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('dunningTypes.deleteFailed'))
      }
    } catch {
      toast.error(t('dunningTypes.deleteError'))
    } finally {
      setDeleting(null)
    }
  }

  if (loading && types.length === 0) {
    return <PageLoading text={t('dunningTypes.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('dunningTypes.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('dunningTypes.searchPlaceholder')}
      actionContent={
        <button
          onClick={openCreate}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('dunningTypes.newDunningType')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('dunningTypes.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunningTypes.nameColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunningTypes.dayRangeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunningTypes.feeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunningTypes.interestRateColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunningTypes.activeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('dunningTypes.actionsColumn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {types.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <AlertTriangle size={32} className="text-pp-fg-muted" />
                    <p>{t('dunningTypes.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              types.map((dunningType) => (
                <tr key={dunningType.id} className="hover:bg-pp-surface-2 transition-colors">
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg whitespace-nowrap">{dunningType.name}</td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-center text-pp-fg-soft whitespace-nowrap">
                    {t('dunningTypes.dayRange', { start: dunningType.startDay, end: dunningType.endDay })}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{displayMoney(dunningType.dunningFee, currency)}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{formatting.formatPercent(dunningType.interestRate, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className={`inline-block w-2 h-2 rounded-full ${dunningType.isActive ? 'bg-pp-success' : 'bg-pp-surface-3'}`} />
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => openEdit(dunningType)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                        title={t('dunningTypes.editAction')}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => handleDelete(dunningType.id)}
                        disabled={deleting === dunningType.id}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors disabled:opacity-50"
                        title={t('dunningTypes.deleteAction')}
                      >
                        {deleting === dunningType.id ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                      </button>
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

      {/* Create/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-lg p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingId ? t('dunningTypes.editTitle') : t('dunningTypes.addTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunningTypes.nameLabel')}</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder={t('dunningTypes.namePlaceholder')}
                  autoFocus
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunningTypes.startDayLabel')}</label>
                  <input
                    type="number"
                    min="0"
                    value={form.startDay}
                    onChange={(e) => setForm({ ...form, startDay: parseInt(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunningTypes.endDayLabel')}</label>
                  <input
                    type="number"
                    min="0"
                    value={form.endDay}
                    onChange={(e) => setForm({ ...form, endDay: parseInt(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunningTypes.dunningFeeLabel')}</label>
                  <input
                    type="number"
                    step={moneyInputStep(currency)}
                    min="0"
                    value={form.dunningFee}
                    onChange={(e) => setForm({ ...form, dunningFee: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunningTypes.interestRateLabel')}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.interestRate}
                    onChange={(e) => setForm({ ...form, interestRate: e.target.value })}
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('dunningTypes.emailBodyLabel')}</label>
                <textarea
                  value={form.bodyText}
                  onChange={(e) => setForm({ ...form, bodyText: e.target.value })}
                  rows={3}
                  className={inputClass}
                  placeholder={t('dunningTypes.emailBodyPlaceholder')}
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                />
                <span className="text-sm font-medium text-pp-fg-soft">{t('dunningTypes.activeLabel')}</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {editingId ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ListPageLayout>
  )
}

export default function DunningTypesPage() {
  return (
    <CompanyScopeGuard>
      <DunningTypesPageInner />
    </CompanyScopeGuard>
  )
}