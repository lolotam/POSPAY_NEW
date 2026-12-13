'use client'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import { Plus, Pencil, Trash2, Calendar, Clock } from 'lucide-react'
import { TestDriveFormModal } from '@/components/modals/TestDriveFormModal'
import { CancellationReasonModal } from '@/components/modals'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { vehicleListLabel } from '@/lib/dealership/vehicle-names'

interface TestDrive {
  id: string
  vehicleInventoryId: string | null
  vehicleName: string | null
  vehicleMake?: string | null
  vehicleModel?: string | null
  vehicleYear?: number | null
  vehicleStockNo?: string | null
  customerName: string
  customerPhone: string | null
  customerEmail: string | null
  scheduledDate: string
  scheduledTime: string | null
  durationMinutes: number | null
  salesperson: string | null
  salespersonName?: string | null
  status: string
  notes: string | null
  cancellationReason: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  scheduled: 'bg-pp-info-soft text-pp-info',
  in_progress: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  no_show: 'bg-pp-surface-2 text-pp-fg-soft',
}

const statusLabels: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No Show',
}

export default function TestDrivesPage() {
  const formatting = useFormatting()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<TestDrive | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showCancellationModal, setShowCancellationModal] = useState(false)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)

  const {
    data: testDrives,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<TestDrive>({
    endpoint: '/api/test-drives',
    entityType: 'test-drive',
    storageKey: 'test-drives-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/test-drives/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success('Test drive deleted successfully')
      } else {
        toast.error('Failed to delete test drive')
      }
    } catch (error) {
      console.error('Error deleting test drive:', error)
      toast.error('Error deleting test drive')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  async function handleCancel(reason: string) {
    if (!cancellingId) return
    setCancelling(true)
    try {
      const res = await fetch(`/api/test-drives/${cancellingId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
      })
      if (res.ok) {
        refresh()
        toast.success('Test drive cancelled')
      } else {
        toast.error('Failed to cancel test drive')
      }
    } catch (error) {
      console.error('Error cancelling test drive:', error)
      toast.error('Error cancelling test drive')
    } finally {
      setCancelling(false)
      setCancellingId(null)
      setShowCancellationModal(false)
    }
  }

  function handleEdit(item: TestDrive) {
    setEditingItem(item)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingItem(null)
    setShowFormModal(true)
  }

  if (loading && testDrives.length === 0) {
    return <PageLoading text="Loading test drives..." />
  }

  const statusTabs = [
    { key: 'all', label: 'All' },
    { key: 'scheduled', label: 'Scheduled' },
    { key: 'completed', label: 'Completed' },
    { key: 'cancelled', label: 'Cancelled' },
  ]

  return (
    <ListPageLayout
      module="Dealership"
      moduleHref="/dealership/inventory"
      title="Test Drives"
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          Schedule Test Drive
        </button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Customer, vehicle..."
    >
      {/* Filter Tabs */}
      <div className="px-4 pb-2">
        <div className="flex gap-1 border-b border-pp-border overflow-x-auto">
          {statusTabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                setStatusFilter(tab.key)
                setPage(1)
              }}
              className={`min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
                statusFilter === tab.key
                  ? 'border-pp-accent text-pp-accent'
                  : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">Test drives list</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Date/Time</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Customer</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Vehicle</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Salesperson</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Duration</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Status</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Actions</th>
            </tr>
          </thead>
          <tbody>
            {testDrives.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? 'No test drives match your search' : 'No test drives scheduled yet.'}
                </td>
              </tr>
            ) : (
              testDrives.map((td) => (
                <tr key={td.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Calendar size={14} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <div className="font-medium text-pp-fg">
                          {formatting.formatCivilDate(td.scheduledDate)}
                        </div>
                        {td.scheduledTime && (
                          <div className="text-xs text-pp-fg-muted flex items-center gap-1">
                            <Clock size={10} />
                            {formatting.formatWallTime(td.scheduledTime)}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-pp-fg">{td.customerName}</div>
                    {td.customerPhone && (
                      <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{td.customerPhone}</bdi></div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {td.vehicleName ||
                      vehicleListLabel({
                        make: td.vehicleMake,
                        model: td.vehicleModel,
                        year: td.vehicleYear,
                        stockNo: td.vehicleStockNo,
                      }) ||
                      '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted">
                    {td.salesperson || td.salespersonName || '-'}
                  </td>
                  <td className="px-4 py-3 text-end text-pp-fg-muted">
                    {td.durationMinutes ? `${td.durationMinutes} min` : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[td.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {statusLabels[td.status] || td.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-1">
                      {td.status === 'scheduled' && (
                        <button
                          onClick={() => {
                            setCancellingId(td.id)
                            setShowCancellationModal(true)
                          }}
                          aria-label="Cancel test drive"
                          className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-danger hover:bg-pp-danger-soft rounded"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        onClick={() => handleEdit(td)}
                        aria-label={`Edit test drive for ${td.customerName}`}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-accent hover:bg-pp-accent-soft rounded"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => setDeleteId(td.id)}
                        aria-label={`Delete test drive for ${td.customerName}`}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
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

      {/* Form Modal */}
      <TestDriveFormModal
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
        title="Delete Test Drive"
        message="Are you sure you want to delete this test drive record? This action cannot be undone."
        confirmText="Delete"
        variant="danger"
        processing={deleting}
      />

      {/* Cancellation Modal */}
      <CancellationReasonModal
        isOpen={showCancellationModal}
        onClose={() => {
          setShowCancellationModal(false)
          setCancellingId(null)
        }}
        onConfirm={handleCancel}
        title="Cancel Test Drive"
        itemName="this test drive"
        processing={cancelling}
      />
    </ListPageLayout>
  )
}
