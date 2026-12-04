'use client'

import { useState, useEffect } from 'react'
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
  'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

export default function ModesOfPaymentPage() {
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
      toast.error('Name is required')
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
        toast.success(editingMode ? 'Mode of payment updated' : 'Mode of payment created')
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to save')
      }
    } catch {
      toast.error('Error saving mode of payment')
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
        toast.success('Mode of payment deleted')
        setDeleteMode(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete')
      }
    } catch {
      toast.error('Error deleting mode of payment')
    } finally {
      setDeleting(false)
    }
  }

  if (loading && modes.length === 0) {
    return <PageLoading text="Loading modes of payment..." />
  }

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Modes of Payment"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search modes..."
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          Add Mode
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Modes of Payment</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Name</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Type</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Default Account</th>
              <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">Status</th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {modes.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <CreditCard size={32} className="text-pp-fg-muted" />
                    <p>No modes of payment found. Add your first mode to get started.</p>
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
                  <td className="px-4 py-3">
                    <span className="font-medium text-pp-fg text-sm">{mode.name}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-pp-surface-2 text-pp-fg-soft capitalize">
                      {mode.type}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">
                    {mode.account ? `${mode.account.accountNumber} - ${mode.account.name}` : '-'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <StatusBadge status={mode.isEnabled ? 'active' : 'inactive'} size="sm" />
                  </td>
                  <td className="px-4 py-3 text-end">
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
              {editingMode ? 'Edit Mode of Payment' : 'Add Mode of Payment'}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Name *</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. Cash, Bank Transfer"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Type *</label>
                <select
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as 'cash' | 'bank' | 'general' })}
                  className={selectClass}
                >
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                  <option value="general">General</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Default Account</label>
                <select
                  value={form.defaultAccountId}
                  onChange={(e) => setForm({ ...form, defaultAccountId: e.target.value })}
                  className={selectClass}
                >
                  <option value="">Select account</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.accountNumber} - {acc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Sort Order</label>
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
                <label htmlFor="isEnabled" className="text-sm text-pp-fg-soft">Enabled</label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {editingMode ? 'Update' : 'Create'}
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
        title="Delete Mode of Payment"
        message={`Are you sure you want to delete "${deleteMode?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
