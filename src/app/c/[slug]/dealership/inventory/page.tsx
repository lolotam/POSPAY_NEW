'use client'

import { useState, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { Plus, Pencil, Trash2, Car } from 'lucide-react'
import { VehicleInventoryFormModal } from '@/components/modals/VehicleInventoryFormModal'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { Pagination } from '@/components/ui/pagination'
import { vehicleLabel, vehicleTitle } from '@/lib/dealership/vehicle-names'

interface VehicleInventoryItem {
  id: string
  stockNo: string
  vin: string | null
  make: string | null
  model: string | null
  makeName?: string | null
  modelName?: string | null
  year: number | null
  trim: string | null
  exteriorColor: string | null
  interiorColor: string | null
  mileage: number | null
  condition: string
  bodyType: string | null
  engine: string | null
  transmission: string | null
  fuelType: string | null
  drivetrain: string | null
  purchasePrice: string | null
  askingPrice: string | null
  minimumPrice: string | null
  location: string | null
  description: string | null
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  available: 'bg-pp-success-soft text-pp-success',
  reserved: 'bg-pp-warning-soft text-pp-warning',
  sold: 'bg-pp-info-soft text-pp-info',
  in_transit: 'bg-pp-surface text-pp-info border border-pp-info',
  in_preparation: 'bg-pp-surface text-pp-warning border border-pp-warning',
}

const statusLabels: Record<string, string> = {
  available: 'Available',
  reserved: 'Reserved',
  sold: 'Sold',
  in_transit: 'In Transit',
  in_preparation: 'In Preparation',
}

export default function VehicleInventoryPage() {
  // The formatting of the screen: the reading of a vehicle is a count, and
  // it is grouped by the language of the screen.
  const formatting = useFormatting()
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<VehicleInventoryItem | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const {
    data: vehicles,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<VehicleInventoryItem>({
    endpoint: '/api/vehicle-inventory',
    entityType: 'vehicle-inventory',
    storageKey: 'vehicle-inventory-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  // Fetch stats
  const [stats, setStats] = useState({ total: 0, available: 0, reserved: 0, sold: 0 })
  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-inventory/stats')
      if (res.ok) {
        const data = await res.json()
        setStats(data)
      }
    } catch (error) {
      console.error('Error fetching stats:', error)
    }
  }, [])

  // Fetch stats on mount and on data changes
  useState(() => { fetchStats() })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)

    try {
      const res = await fetch(`/api/vehicle-inventory/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        fetchStats()
        toast.success('Vehicle deleted successfully')
      } else {
        toast.error('Failed to delete vehicle')
      }
    } catch (error) {
      console.error('Error deleting vehicle:', error)
      toast.error('Error deleting vehicle')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  function handleEdit(item: VehicleInventoryItem) {
    setEditingItem(item)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingItem(null)
    setShowFormModal(true)
  }

  function handleModalSaved() {
    refresh()
    fetchStats()
  }

  function handleRowClick(id: string) {
    router.push(`/c/${tenantSlug}/dealership/inventory/${id}`)
  }

  if (loading && vehicles.length === 0) {
    return <PageLoading text="Loading vehicle inventory..." />
  }

  const statusTabs = [
    { key: 'all', label: 'All' },
    { key: 'available', label: 'Available' },
    { key: 'reserved', label: 'Reserved' },
    { key: 'in_preparation', label: 'In Preparation' },
    { key: 'sold', label: 'Sold' },
  ]

  return (
    <ListPageLayout
      module="Dealership"
      moduleHref="/dealership/inventory"
      title="Vehicle Inventory"
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={handleAdd}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            Add Vehicle
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Stock #, VIN, Make, Model..."
    >
      {/* Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 px-4 py-3">
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-fg tabular-nums">{stats.total}</div>
          <div className="text-xs text-pp-fg-muted">Total</div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-success tabular-nums">{stats.available}</div>
          <div className="text-xs text-pp-fg-muted">Available</div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-warning tabular-nums">{stats.reserved}</div>
          <div className="text-xs text-pp-fg-muted">Reserved</div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-info tabular-nums">{stats.sold}</div>
          <div className="text-xs text-pp-fg-muted">Sold</div>
        </div>
      </div>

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
          <caption className="sr-only">Vehicle inventory list</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Stock #</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Vehicle</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">VIN</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Condition</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Mileage</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Asking Price</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Status</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Actions</th>
            </tr>
          </thead>
          <tbody>
            {vehicles.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? 'No vehicles match your search' : 'No vehicles yet. Add your first vehicle!'}
                </td>
              </tr>
            ) : (
              vehicles.map((vehicle) => (
                <tr
                  key={vehicle.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => handleRowClick(vehicle.id)}
                >
                  <td className="px-4 py-3 font-medium text-pp-accent"><bdi dir="ltr">{vehicle.stockNo}</bdi></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Car size={16} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <div className="font-medium text-pp-fg">
                          {vehicleTitle(vehicle) || '-'}
                        </div>
                        <div className="text-xs text-pp-fg-muted">
                          {vehicle.year}{vehicle.trim ? ` ${vehicle.trim}` : ''}
                          {vehicle.exteriorColor ? ` - ${vehicle.exteriorColor}` : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted font-mono text-xs sm:text-sm">
                    {vehicle.vin ? <bdi dir="ltr">{`...${vehicle.vin.slice(-6)}`}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className="capitalize text-pp-fg-soft">{vehicle.condition}</span>
                  </td>
                  <td className="px-4 py-3 text-end text-pp-fg-muted tabular-nums">
                    {vehicle.mileage != null ? formatting.formatCount(vehicle.mileage) : '-'}
                  </td>
                  <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                    {vehicle.askingPrice ? <bdi dir="ltr">{displayMoney(parseFloat(vehicle.askingPrice), currency)}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[vehicle.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {statusLabels[vehicle.status] || vehicle.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => handleEdit(vehicle)}
                      aria-label={`Edit ${vehicleLabel(vehicle)}`}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-accent hover:bg-pp-accent-soft rounded"
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      onClick={() => setDeleteId(vehicle.id)}
                      aria-label={`Delete ${vehicleLabel(vehicle)}`}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded ms-2"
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

      {/* Vehicle Form Modal */}
      <VehicleInventoryFormModal
        isOpen={showFormModal}
        onClose={() => {
          setShowFormModal(false)
          setEditingItem(null)
        }}
        onSuccess={handleModalSaved}
        editItem={editingItem}
      />

      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Vehicle"
        message="Are you sure you want to delete this vehicle from inventory? This action cannot be undone."
        confirmText="Delete"
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
