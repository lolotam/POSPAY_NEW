'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import {
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Receipt,
  X,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'
import { ConfirmModal } from '@/components/ui/confirm-modal'

interface TaxTemplateItem {
  id?: string
  taxName: string
  rate: string
  accountId: string | null
  includedInPrice: boolean
}

interface TaxTemplate {
  id: string
  name: string
  isActive: boolean
  items?: TaxTemplateItem[]
  createdAt: string
  updatedAt: string
}

interface Account {
  id: string
  accountNumber: string
  name: string
  rootType: string
  accountType: string
}

const emptyItem: TaxTemplateItem = {
  taxName: '',
  rate: '',
  accountId: null,
  includedInPrice: false,
}

const emptyForm = {
  name: '',
  isActive: true,
  items: [{ ...emptyItem }] as TaxTemplateItem[],
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function TaxTemplatesPageInner() {
  const t = useTranslations('accounting')
  const [showModal, setShowModal] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<TaxTemplate | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [deleteTemplate, setDeleteTemplate] = useState<TaxTemplate | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])

  const {
    data: templates,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<TaxTemplate>({
    endpoint: '/api/accounting/tax-templates',
    entityType: 'tax-template',
    storageKey: 'tax-templates-page-size',
  })

  // Fetch accounts for the dropdown
  useEffect(() => {
    async function fetchAccounts() {
      try {
        const res = await fetch('/api/accounting/accounts?all=true')
        if (res.ok) {
          const data = await res.json()
          const list = Array.isArray(data) ? data : data.data || []
          setAccounts(list.filter((a: { isGroup?: boolean }) => !a.isGroup))
        }
      } catch {
        // silent fail - accounts dropdown will be empty
      }
    }
    fetchAccounts()
  }, [])

  function handleAdd() {
    setEditingTemplate(null)
    setForm({ ...emptyForm, items: [{ ...emptyItem }] })
    setShowModal(true)
  }

  function handleEdit(template: TaxTemplate) {
    setEditingTemplate(template)
    // Fetch the full template with items
    fetch(`/api/accounting/tax-templates/${template.id}`)
      .then((res) => res.json())
      .then((data) => {
        const payload = data.data || data
        setForm({
          name: payload.name,
          isActive: payload.isActive,
          items:
            payload.items && payload.items.length > 0
              ? payload.items.map((item: TaxTemplateItem) => ({
                  id: item.id,
                  taxName: item.taxName,
                  rate: String(item.rate),
                  accountId: item.accountId || null,
                  includedInPrice: item.includedInPrice,
                }))
              : [{ ...emptyItem }],
        })
        setShowModal(true)
      })
      .catch(() => {
        toast.error(t('taxTemplates.loadDetailsFailed'))
      })
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingTemplate(null)
    setForm({ ...emptyForm, items: [{ ...emptyItem }] })
  }

  function addItem() {
    setForm({ ...form, items: [...form.items, { ...emptyItem }] })
  }

  function removeItem(index: number) {
    if (form.items.length <= 1) return
    const newItems = form.items.filter((_, i) => i !== index)
    setForm({ ...form, items: newItems })
  }

  function updateItem(index: number, field: keyof TaxTemplateItem, value: string | boolean | null) {
    const newItems = [...form.items]
    newItems[index] = { ...newItems[index], [field]: value }
    setForm({ ...form, items: newItems })
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) {
      toast.error(t('taxTemplates.nameRequired'))
      return
    }

    // Validate items
    const validItems = form.items.filter((item) => item.taxName.trim() && item.rate)
    if (validItems.length === 0) {
      toast.error(t('taxTemplates.taxItemRequired'))
      return
    }

    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        isActive: form.isActive,
        items: validItems.map((item) => ({
          id: item.id,
          taxName: item.taxName.trim(),
          rate: parseFloat(item.rate),
          accountId: item.accountId || null,
          includedInPrice: item.includedInPrice,
        })),
      }

      const url = editingTemplate
        ? `/api/accounting/tax-templates/${editingTemplate.id}`
        : '/api/accounting/tax-templates'
      const method = editingTemplate ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingTemplate ? t('taxTemplates.templateUpdated') : t('taxTemplates.templateCreated'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('taxTemplates.saveFailed'))
      }
    } catch {
      toast.error(t('taxTemplates.saveError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!deleteTemplate) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/accounting/tax-templates/${deleteTemplate.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('taxTemplates.templateDeleted'))
        setDeleteTemplate(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('taxTemplates.deleteFailed'))
      }
    } catch {
      toast.error(t('taxTemplates.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  if (loading && templates.length === 0) {
    return <PageLoading text={t('taxTemplates.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('taxTemplates.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('taxTemplates.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('taxTemplates.addTaxTemplate')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('taxTemplates.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('taxTemplates.nameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('taxTemplates.taxItemsColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('taxTemplates.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('taxTemplates.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {templates.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <Receipt size={32} className="text-pp-fg-muted" />
                    <p>{t('taxTemplates.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              templates.map((template) => (
                <tr
                  key={template.id}
                  onClick={() => handleEdit(template)}
                  className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className="font-medium text-pp-fg whitespace-nowrap">
                      {template.name}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                      <bdi dir="ltr">{template.items?.length || 0}</bdi>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <StatusBadge status={template.isActive ? 'active' : 'inactive'} size="sm" />
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => handleEdit(template)}
                        aria-label={t('taxTemplates.editTemplate', { name: template.name })}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => setDeleteTemplate(template)}
                        aria-label={t('taxTemplates.deleteTemplate', { name: template.name })}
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

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-2xl p-6 max-h-[90dvh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingTemplate ? t('taxTemplates.editTitle') : t('taxTemplates.addTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('taxTemplates.templateNameLabel')}
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className={inputClass}
                    placeholder={t('taxTemplates.templateNamePlaceholder')}
                    required
                  />
                </div>
                <div className="flex items-end">
                  <div className="flex items-center gap-2 pb-2">
                    <input
                      type="checkbox"
                      id="isActive"
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                      className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                    />
                    <label htmlFor="isActive" className="text-sm text-pp-fg-soft">
                      {t('taxTemplates.activeLabel')}
                    </label>
                  </div>
                </div>
              </div>

              {/* Tax Items */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-pp-fg-soft">
                    {t('taxTemplates.taxItemsLabel')}
                  </label>
                  <button
                    type="button"
                    onClick={addItem}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                  >
                    <Plus size={14} />
                    {t('taxTemplates.addItem')}
                  </button>
                </div>

                <div className="border border-pp-border rounded overflow-x-auto">
                  <table className="w-full">
                    <thead className="bg-pp-surface-2">
                      <tr>
                        <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted whitespace-nowrap">
                          {t('taxTemplates.taxNameColumn')}
                        </th>
                        <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted w-24 whitespace-nowrap">
                          {t('taxTemplates.rateColumn')}
                        </th>
                        <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted whitespace-nowrap">
                          {t('taxTemplates.accountColumn')}
                        </th>
                        <th className="px-3 py-2 text-center text-xs font-medium text-pp-fg-muted w-20">
                          {t('taxTemplates.includedColumn')}
                        </th>
                        <th className="px-3 py-2 w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {form.items.map((item, index) => (
                        <tr key={index} className="bg-pp-surface">
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={item.taxName}
                              onChange={(e) => updateItem(index, 'taxName', e.target.value)}
                              className={inputClass}
                              placeholder={t('taxTemplates.taxNamePlaceholder')}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="100"
                              value={item.rate}
                              onChange={(e) => updateItem(index, 'rate', e.target.value)}
                              className={inputClass}
                              placeholder="0.00"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={item.accountId || ''}
                              onChange={(e) => updateItem(index, 'accountId', e.target.value || null)}
                              className={selectClass}
                            >
                              <option value="">{t('taxTemplates.selectAccount')}</option>
                              {accounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.accountNumber} - {acc.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={item.includedInPrice}
                              onChange={(e) => updateItem(index, 'includedInPrice', e.target.checked)}
                              className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                            />
                          </td>
                          <td className="px-3 py-2">
                            {form.items.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeItem(index)}
                                className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                                aria-label={t('taxTemplates.removeItem')}
                              >
                                <X size={14} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                  {editingTemplate ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteTemplate}
        onClose={() => setDeleteTemplate(null)}
        onConfirm={handleDelete}
        title={t('taxTemplates.deleteTitle')}
        message={t('taxTemplates.deleteMessage', { name: deleteTemplate?.name ?? '' })}
        confirmText={t('taxTemplates.deleteConfirmText')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}

export default function TaxTemplatesPage() {
  return (
    <CompanyScopeGuard>
      <TaxTemplatesPageInner />
    </CompanyScopeGuard>
  )
}