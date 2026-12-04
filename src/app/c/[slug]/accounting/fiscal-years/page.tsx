'use client'

import { useState } from 'react'
import { Plus, Loader2, Pencil, Trash2, Lock, LockOpen } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'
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

export default function FiscalYearsPage() {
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
      toast.error('All fields are required')
      return
    }

    if (new Date(form.endDate) <= new Date(form.startDate)) {
      toast.error('End date must be after start date')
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
        toast.success(editingFY ? 'Fiscal year updated' : 'Fiscal year created')
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to save fiscal year')
      }
    } catch {
      toast.error('Error saving fiscal year')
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
        toast.success(fy.isClosed ? 'Fiscal year reopened' : 'Fiscal year closed')
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update fiscal year')
      }
    } catch {
      toast.error('Error updating fiscal year')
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
        toast.success('Fiscal year deleted')
        setDeleteFY(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete fiscal year')
      }
    } catch {
      toast.error('Error deleting fiscal year')
    } finally {
      setDeleting(false)
    }
  }

  if (loading && fiscalYears.length === 0) {
    return <PageLoading text="Loading fiscal years..." />
  }

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Fiscal Years"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search fiscal years..."
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          Add Fiscal Year
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">List of fiscal years</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Name
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Start Date
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                End Date
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Status
              </th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {fiscalYears.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                  {search ? 'No fiscal years match your search' : 'No fiscal years yet. Add your first fiscal year.'}
                </td>
              </tr>
            ) : (
              fiscalYears.map((fy) => (
                <tr
                  key={fy.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => handleEdit(fy)}
                >
                  <td className="px-4 py-3">
                    <span className="font-medium text-pp-fg">{fy.name}</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">
                    {new Date(fy.startDate).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">
                    {new Date(fy.endDate).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={fy.isClosed ? 'closed' : 'active'} />
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => handleEdit(fy)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1.5 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                        aria-label={`Edit ${fy.name}`}
                        title="Edit"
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
                        aria-label={fy.isClosed ? `Reopen ${fy.name}` : `Close ${fy.name}`}
                        title={fy.isClosed ? 'Reopen' : 'Close'}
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
                        aria-label={`Delete ${fy.name}`}
                        title="Delete"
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
              {editingFY ? 'Edit Fiscal Year' : 'Add Fiscal Year'}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Name *
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. FY 2025-2026"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Start Date *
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
                  End Date *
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
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {editingFY ? 'Update' : 'Create'}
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
        title="Delete Fiscal Year"
        message={`Are you sure you want to delete "${deleteFY?.name}"? This cannot be undone.`}
        confirmText="Delete"
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
