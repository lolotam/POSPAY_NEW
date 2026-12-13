'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Loader2, Pencil, Trash2, Lock, LockOpen } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Badge, Pagination } from '@/components/ui'
import { ConfirmModal } from '@/components/ui/confirm-modal'

interface FiscalYear {
  id: string
  name: string
  startDate: string
  endDate: string
  isClosed: boolean
  createdAt: string
}

const emptyForm = {
  name: '',
  startDate: '',
  endDate: '',
}

function FiscalYearsPageInner() {
  const t = useTranslations('accounting')
  const formatting = useFormatting()
  const [showModal, setShowModal] = useState(false)
  const [editingFY, setEditingFY] = useState<FiscalYear | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [deleteFY, setDeleteFY] = useState<FiscalYear | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [closingId, setClosingId] = useState<string | null>(null)

  const {
    data: fiscalYears,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<FiscalYear>({
    endpoint: '/api/accounting/fiscal-years',
    entityType: 'fiscal-year',
    storageKey: 'fiscal-years-page-size',
  })

  function handleAdd() {
    setEditingFY(null)
    setForm(emptyForm)
    setShowModal(true)
  }

  function handleEdit(fy: FiscalYear) {
    setEditingFY(fy)
    setForm({
      name: fy.name,
      startDate: fy.startDate.slice(0, 10),
      endDate: fy.endDate.slice(0, 10),
    })
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingFY(null)
    setForm(emptyForm)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim() || !form.startDate || !form.endDate) {
      toast.error(t('fiscalYears.allFieldsRequired'))
      return
    }

    if (new Date(form.endDate) <= new Date(form.startDate)) {
      toast.error(t('fiscalYears.endDateAfterStart'))
      return
    }

    setSaving(true)
    try {
      const url = editingFY
        ? `/api/accounting/fiscal-years/${editingFY.id}`
        : '/api/accounting/fiscal-years'
      const method = editingFY ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          startDate: form.startDate,
          endDate: form.endDate,
        }),
      })

      if (res.ok) {
        toast.success(editingFY ? t('fiscalYears.fiscalYearUpdated') : t('fiscalYears.fiscalYearCreated'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('fiscalYears.saveFailed'))
      }
    } catch {
      toast.error(t('fiscalYears.saveError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleClose(fy: FiscalYear) {
    setClosingId(fy.id)
    try {
      const res = await fetch(`/api/accounting/fiscal-years/${fy.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isClosed: !fy.isClosed }),
      })
      if (res.ok) {
        toast.success(fy.isClosed ? t('fiscalYears.fiscalYearReopened') : t('fiscalYears.fiscalYearClosed'))
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('fiscalYears.updateFailed'))
      }
    } catch {
      toast.error(t('fiscalYears.updateError'))
    } finally {
      setClosingId(null)
    }
  }

  async function handleDelete() {
    if (!deleteFY) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/accounting/fiscal-years/${deleteFY.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('fiscalYears.fiscalYearDeleted'))
        setDeleteFY(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('fiscalYears.deleteFailed'))
      }
    } catch {
      toast.error(t('fiscalYears.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  if (loading && fiscalYears.length === 0) {
    return <PageLoading text={t('fiscalYears.loading')} />
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('fiscalYears.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('fiscalYears.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('fiscalYears.addFiscalYear')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('fiscalYears.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('fiscalYears.nameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('fiscalYears.startDateColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('fiscalYears.endDateColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('fiscalYears.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('fiscalYears.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {fiscalYears.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                  {search ? t('fiscalYears.noMatch') : t('fiscalYears.empty')}
                </td>
              </tr>
            ) : (
              fiscalYears.map((fy) => (
                <tr
                  key={fy.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => handleEdit(fy)}
                >
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className="font-medium text-pp-fg whitespace-nowrap">{fy.name}</span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{formatting.formatCivilDate(fy.startDate)}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{formatting.formatCivilDate(fy.endDate)}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    {fy.isClosed ? (
                      <Badge variant="secondary">{t('fiscalYears.statuses.closed')}</Badge>
                    ) : (
                      <Badge variant="success">{t('fiscalYears.statuses.active')}</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => handleEdit(fy)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1.5 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                        aria-label={t('fiscalYears.editFiscalYear', { name: fy.name })}
                        title={t('fiscalYears.editAction')}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        onClick={() => handleToggleClose(fy)}
                        disabled={closingId === fy.id}
                        className={`min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1.5 rounded transition-colors ${
                          fy.isClosed
                            ? 'text-pp-success hover:bg-pp-success-soft'
                            : 'text-pp-warning hover:bg-pp-warning-soft'
                        }`}
                        aria-label={fy.isClosed ? t('fiscalYears.reopenFiscalYear', { name: fy.name }) : t('fiscalYears.closeFiscalYear', { name: fy.name })}
                        title={fy.isClosed ? t('fiscalYears.reopenAction') : t('fiscalYears.closeAction')}
                      >
                        {closingId === fy.id ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : fy.isClosed ? (
                          <LockOpen size={15} />
                        ) : (
                          <Lock size={15} />
                        )}
                      </button>
                      <button
                        onClick={() => setDeleteFY(fy)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1.5 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                        aria-label={t('fiscalYears.deleteFiscalYear', { name: fy.name })}
                        title={t('fiscalYears.deleteAction')}
                      >
                        <Trash2 size={15} />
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
          className="border-t border-pp-border px-4"
        />
      </div>

      {/* Add/Edit Fiscal Year Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingFY ? t('fiscalYears.editTitle') : t('fiscalYears.addTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('fiscalYears.nameLabel')}
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder={t('fiscalYears.namePlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('fiscalYears.startDateLabel')}
                </label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                  className={inputClass}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('fiscalYears.endDateLabel')}
                </label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                  className={inputClass}
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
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
                  {editingFY ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteFY}
        onClose={() => setDeleteFY(null)}
        onConfirm={handleDelete}
        title={t('fiscalYears.deleteTitle')}
        message={t('fiscalYears.deleteMessage', { name: deleteFY?.name ?? '' })}
        confirmText={t('fiscalYears.deleteConfirmText')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}

export default function FiscalYearsPage() {
  return (
    <CompanyScopeGuard>
      <FiscalYearsPageInner />
    </CompanyScopeGuard>
  )
}