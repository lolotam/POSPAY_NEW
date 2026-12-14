'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Plus, Pencil, Trash2, Car, User, Download, Upload } from 'lucide-react'
import { VehicleFormModal } from '@/components/modals'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import { usePaginatedData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import {
  Pagination,
  EmptyState,
  Button,
  ConfirmModal,
} from '@/components/ui'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface Customer {
  id: string
  name: string
  phone: string | null
}

interface VehicleType {
  id: string
  name: string
  bodyType: string
}

interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  vin: string | null
  licensePlate: string | null
  color: string | null
  currentMileage: number | null
  notes: string | null
  customerId: string | null
  vehicleTypeId: string | null
  customer: Customer | null
  vehicleType: VehicleType | null
  createdAt: string
}

export default function VehiclesPage() {
  const t = useTranslations('autoService')
  // Station 2.7d: the day of the vehicle is read through the shared
  // formatting layer.
  const formatting = useFormatting()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })

  const {
    data: vehicles,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Vehicle>({
    endpoint: '/api/vehicles',
    entityType: 'vehicle',
    storageKey: 'vehicles-page-size',
  })

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/vehicles/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success(t('vehicles.deleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('vehicles.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting vehicle:', error)
      toast.error(t('vehicles.deleteFailed'))
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleEdit(vehicle: Vehicle) {
    setEditingVehicle(vehicle)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingVehicle(null)
  }

  if (loading && vehicles.length === 0) {
    return <PageLoading text={t('vehicles.loading')} />
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/auto-service"
      title={t('vehicles.title')}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openImport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Upload size={16} />
            {t('shared.import')}
          </button>
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Download size={16} />
            {t('shared.export')}
          </button>
          <button
            onClick={() => setShowModal(true)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('vehicles.add')}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('vehicles.search')}
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <caption className="sr-only">{t('vehicles.caption')}</caption>
            <thead className="bg-pp-surface-2 sticky top-0 z-10">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('vehicles.title')}</th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('vehicles.columns.type')}</th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.columns.plate')}</th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.columns.customer')}</th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.columns.created')}</th>
                <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.columns.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {vehicles.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      icon={<Car size={24} />}
                      title={search ? t('vehicles.noResults') : t('vehicles.empty')}
                      description={search ? 'Try adjusting your search terms' : t('vehicles.emptyHint')}
                      action={
                        !search && (
                          <Button
                            onClick={() => setShowModal(true)}
                            size="sm"
                            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                          >
                            <Plus size={16} className="me-1" />
                            {t('vehicles.add')}
                          </Button>
                        )
                      }
                    />
                  </td>
                </tr>
              ) : (
                vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="hover:bg-pp-surface-2 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-pp-info-soft rounded-full flex items-center justify-center flex-shrink-0">
                          <Car className="w-5 h-5 text-pp-info" />
                        </div>
                        <div>
                          <div className="font-medium text-pp-fg">
                            {vehicle.year ? `${vehicle.year} ` : ''}{vehicle.make} {vehicle.model}
                          </div>
                          {vehicle.color && (
                            <div className="text-xs text-pp-fg-muted">{vehicle.color}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {vehicle.vehicleType ? (
                        <Badge variant="secondary" size="sm">{vehicle.vehicleType.name}</Badge>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {vehicle.licensePlate ? (
                        <span className="font-mono text-sm font-medium text-pp-accent">
                          <bdi dir="ltr">{vehicle.licensePlate}</bdi>
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {vehicle.customer ? (
                        <div className="flex items-center gap-1.5 text-sm text-pp-fg-soft">
                          <User size={14} className="text-pp-fg-muted" />
                          {vehicle.customer.name}
                        </div>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg-muted">
                      {formatting.formatCivilDate(vehicle.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-end">
                      <button
                        onClick={() => handleEdit(vehicle)}
                        aria-label={t('shared.editNamed', { name: `${vehicle.make} ${vehicle.model}` })}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => setDeleteConfirm({ open: true, id: vehicle.id, name: `${vehicle.make} ${vehicle.model}` })}
                        aria-label={t('shared.deleteNamed', { name: `${vehicle.make} ${vehicle.model}` })}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded ms-1 transition-colors"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4 bg-pp-surface sticky bottom-0 z-10"
        />
      </div>

      <VehicleFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          refresh()
          handleCloseModal()
        }}
        editVehicle={editingVehicle}
      />

      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={t('vehicles.deleteTitle')}
        message={t('shared.confirmDelete', { name: deleteConfirm.name })}
        confirmText={t('shared.delete')}
        variant="danger"
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="vehicles"
        currentFilters={{ search }}
      />

      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="vehicles"
        onComplete={() => refresh()}
      />
    </ListPageLayout>
  )
}
