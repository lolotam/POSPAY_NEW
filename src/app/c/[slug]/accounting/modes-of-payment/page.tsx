'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import {
  Plus,
  Pencil,
  Trash2,
  Loader2,
  CreditCard,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'
import { ConfirmModal } from '@/components/ui/confirm-modal'

interface ModeOfPayment {
  id: string
  name: string
  type: 'cash' | 'bank' | 'general'
  defaultAccountId: string | null
  isEnabled: boolean
  sortOrder: number
  createdAt: string
  account?: { id: string; name: string; accountNumber: string } | null
}

interface Account {
  id: string
  accountNumber: string
  name: string
}

const emptyForm = {
  name: '',
  type: 'cash' as 'cash' | 'bank' | 'general',
  defaultAccountId: '',
  isEnabled: true,
  sortOrder: 0,
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function ModesOfPaymentPageInner() {
  const t = useTranslations('accounting')
  const [showModal, setShowModal] = useState(false)
  const [editingMode, setEditingMode] = useState<ModeOfPayment | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [deleteMode, setDeleteMode] = useState<ModeOfPayment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])

  const {
    data: modes,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<ModeOfPayment>({
    endpoint: '/api/accounting/modes-of-payment',
    entityType: 'mode-of-payment',
    storageKey: 'modes-of-payment-page-size',
  })

  // The stored enum code stays untouched; only its display label is translated.
  const typeLabels: Record<string, string> = {
    cash: t('modesOfPayment.types.cash'),
    bank: t('modesOfPayment.types.bank'),
    general: t('modesOfPayment.types.general'),
  }

  useEffect(() => {
    async function fetchAccounts() {
      try {
        const res = await fetch('/api/accounting/accounts?all=true')
        if (res.ok) {
          const data = await res.json()
          const list = Array.isArray(data) ? data : data.data || []
          setAccounts(list.filter((a: { isGroup?: boolean }) => !a.isGroup))
        }
      } catch { /* silent */ }
    }
    fetchAccounts()
  }, [])

  function handleAdd() {
    setEditingMode(null)
    setForm(emptyForm)
    setShowModal(true)
  }

  function handleEdit(mode: ModeOfPayment) {
    setEditingMode(mode)
    setForm({
      name: mode.name,
      type: mode.type,
      defaultAccountId: mode.defaultAccountId || '',
      isEnabled: mode.isEnabled,
      sortOrder: mode.sortOrder,
    })
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingMode(null)
    setForm(emptyForm)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) {
      toast.error(t('modesOfPayment.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        type: form.type,
        defaultAccountId: form.defaultAccountId || null,
        isEnabled: form.isEnabled,
        sortOrder: form.sortOrder,
      }

      const url = editingMode
        ? `/api/accounting/modes-of-payment/${editingMode.id}`
        : '/api/accounting/modes-of-payment'
      const method = editingMode ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingMode ? t('modesOfPayment.modeUpdated') : t('modesOfPayment.modeCreated'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modesOfPayment.saveFailed'))
      }
    } catch {
      toast.error(t('modesOfPayment.saveError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!deleteMode) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/accounting/modes-of-payment/${deleteMode.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('modesOfPayment.modeDeleted'))
        setDeleteMode(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modesOfPayment.deleteFailed'))
      }
    } catch {
      toast.error(t('modesOfPayment.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  if (loading && modes.length === 0) {
    return <PageLoading text={t('modesOfPayment.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('modesOfPayment.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('modesOfPayment.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('modesOfPayment.addMode')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('modesOfPayment.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('modesOfPayment.nameColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('modesOfPayment.typeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('modesOfPayment.defaultAccountColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('modesOfPayment.statusColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('modesOfPayment.actionsColumn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {modes.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <CreditCard size={32} className="text-pp-fg-muted" />
                    <p>{t('modesOfPayment.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              modes.map((mode) => (
                <tr
                  key={mode.id}
                  onClick={() => handleEdit(mode)}
                  className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className="font-medium text-pp-fg whitespace-nowrap">{mode.name}</span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                      {typeLabels[mode.type] || mode.type}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    {mode.account ? (
                      <bdi dir="ltr">{mode.account.accountNumber} - {mode.account.name}</bdi>
                    ) : '-'}
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <StatusBadge status={mode.isEnabled ? 'active' : 'inactive'} size="sm" />
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => handleEdit(mode)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => setDeleteMode(mode)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                      >
                        <Trash2 size={16} />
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

      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingMode ? t('modesOfPayment.editTitle') : t('modesOfPayment.addTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modesOfPayment.nameLabel')}</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder={t('modesOfPayment.namePlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modesOfPayment.typeLabel')}</label>
                <select
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as 'cash' | 'bank' | 'general' })}
                  className={selectClass}
                >
                  <option value="cash">{t('modesOfPayment.types.cash')}</option>
                  <option value="bank">{t('modesOfPayment.types.bank')}</option>
                  <option value="general">{t('modesOfPayment.types.general')}</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modesOfPayment.defaultAccountLabel')}</label>
                <select
                  value={form.defaultAccountId}
                  onChange={(e) => setForm({ ...form, defaultAccountId: e.target.value })}
                  className={selectClass}
                >
                  <option value="">{t('modesOfPayment.selectAccount')}</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.accountNumber} - {acc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modesOfPayment.sortOrderLabel')}</label>
                <input
                  type="number"
                  value={form.sortOrder}
                  onChange={(e) => setForm({ ...form, sortOrder: parseInt(e.target.value) || 0 })}
                  className={inputClass}
                  min="0"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isEnabled"
                  checked={form.isEnabled}
                  onChange={(e) => setForm({ ...form, isEnabled: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                />
                <label htmlFor="isEnabled" className="text-sm text-pp-fg-soft">{t('modesOfPayment.enabledLabel')}</label>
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
                  {editingMode ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!deleteMode}
        onClose={() => setDeleteMode(null)}
        onConfirm={handleDelete}
        title={t('modesOfPayment.deleteTitle')}
        message={t('modesOfPayment.deleteMessage', { name: deleteMode?.name ?? '' })}
        confirmText={t('modesOfPayment.deleteConfirmText')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}

export default function ModesOfPaymentPage() {
  return (
    <CompanyScopeGuard>
      <ModesOfPaymentPageInner />
    </CompanyScopeGuard>
  )
}