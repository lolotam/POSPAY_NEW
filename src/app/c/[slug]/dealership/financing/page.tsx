'use client'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import { Plus, Pencil, Trash2, Building2 } from 'lucide-react'
import { FinancingOptionFormModal } from '@/components/modals/FinancingOptionFormModal'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface FinancingOption {
  id: string
  lenderName: string
  contactInfo: string | null
  loanType: string
  minAmount: string | null
  maxAmount: string | null
  minTermMonths: number | null
  maxTermMonths: number | null
  interestRateMin: string | null
  interestRateMax: string | null
  isActive: boolean
  notes: string | null
  createdAt: string
}

const loanTypeLabels: Record<string, string> = {
  new_vehicle: 'New Vehicle',
  used_vehicle: 'Used Vehicle',
  refinance: 'Refinance',
  lease: 'Lease',
  balloon: 'Balloon',
}

export default function FinancingOptionsPage() {
  const formatting = useFormatting()
  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<FinancingOption | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const {
    data: options,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<FinancingOption>({
    endpoint: '/api/financing-options',
    entityType: 'financing-option',
    storageKey: 'financing-options-page-size',
  })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/financing-options/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success('Financing option deleted')
      } else {
        toast.error('Failed to delete financing option')
      }
    } catch (error) {
      console.error('Error deleting financing option:', error)
      toast.error('Error deleting financing option')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  function handleEdit(item: FinancingOption) {
    setEditingItem(item)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingItem(null)
    setShowFormModal(true)
  }

  if (loading && options.length === 0) {
    return <PageLoading text="Loading financing options..." />
  }

  return (
    <ListPageLayout
      module="Dealership"
      moduleHref="/dealership/inventory"
      title="Financing Options"
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          Add Lender
        </button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Lender name..."
    >
      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">Financing options list</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Lender</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Loan Type</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Rate Range</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Term Range</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Amount Range</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Status</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Actions</th>
            </tr>
          </thead>
          <tbody>
            {options.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? 'No financing options match your search' : 'No financing options yet. Add your first lender!'}
                </td>
              </tr>
            ) : (
              options.map((opt) => (
                <tr key={opt.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Building2 size={16} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <div className="font-medium text-pp-fg">{opt.lenderName}</div>
                        {opt.contactInfo && (
                          <div className="text-xs text-pp-fg-muted"><bdi>{opt.contactInfo}</bdi></div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {loanTypeLabels[opt.loanType] || opt.loanType}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted tabular-nums">
                    {opt.interestRateMin && opt.interestRateMax
                      ? `${formatting.formatPercent(opt.interestRateMin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} - ${formatting.formatPercent(opt.interestRateMax, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
                      : opt.interestRateMin
                        ? `From ${formatting.formatPercent(opt.interestRateMin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
                        : opt.interestRateMax
                          ? `Up to ${formatting.formatPercent(opt.interestRateMax, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
                          : '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted tabular-nums">
                    {opt.minTermMonths && opt.maxTermMonths
                      ? `${formatting.formatCount(opt.minTermMonths)} - ${formatting.formatCount(opt.maxTermMonths)} mo`
                      : opt.maxTermMonths
                        ? `Up to ${formatting.formatCount(opt.maxTermMonths)} mo`
                        : '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted tabular-nums">
                    {opt.minAmount && opt.maxAmount
                      ? `${formatting.formatMoney(opt.minAmount, { symbol: false })} - ${formatting.formatMoney(opt.maxAmount, { symbol: false })}`
                      : opt.maxAmount
                        ? `Up to ${formatting.formatMoney(opt.maxAmount, { symbol: false })}`
                        : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      opt.isActive
                        ? 'bg-pp-success-soft text-pp-success'
                        : 'bg-pp-surface-2 text-pp-fg-muted'
                    }`}>
                      {opt.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <button
                      onClick={() => handleEdit(opt)}
                      aria-label={`Edit ${opt.lenderName}`}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-accent hover:bg-pp-accent-soft rounded"
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      onClick={() => setDeleteId(opt.id)}
                      aria-label={`Delete ${opt.lenderName}`}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-danger hover:bg-pp-danger-soft rounded ms-2"
                    >
                      <Trash2 size={18} />
                    </button>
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

      {/* Form Modal */}
      <FinancingOptionFormModal
        isOpen={showFormModal}
        onClose={() => {
          setShowFormModal(false)
          setEditingItem(null)
        }}
        onSuccess={refresh}
        editItem={editingItem}
      />

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Financing Option"
        message="Are you sure you want to delete this financing option? This action cannot be undone."
        confirmText="Delete"
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
