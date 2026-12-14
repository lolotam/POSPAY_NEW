'use client'

import { useTranslations } from 'next-intl'
import { enumLabel } from '../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import { Trash2, ShieldCheck } from 'lucide-react'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface VehicleWarranty {
  id: string
  vehicleName: string | null
  warrantyType: string
  provider: string
  policyNumber: string | null
  startDate: string | null
  endDate: string | null
  coverageDetails: string | null
  deductible: string | null
  maxCoverage: string | null
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  active: 'bg-pp-success-soft text-pp-success',
  expired: 'bg-pp-danger-soft text-pp-danger',
  pending: 'bg-pp-warning-soft text-pp-warning',
  claimed: 'bg-pp-info-soft text-pp-info',
  cancelled: 'bg-pp-surface-2 text-pp-fg-muted',
}

const statusLabels = {
  active: 'shared.active',
  expired: 'warranties.expired',
  pending: 'shared.pending',
  claimed: 'warranties.claimed',
  cancelled: 'shared.cancelled',
} as const

const warrantyTypeLabels = {
  manufacturer: 'warranties.manufacturer',
  extended: 'warranties.extended',
  powertrain: 'warranties.powertrain',
  bumper_to_bumper: 'warranties.bumperToBumper',
  certified_preowned: 'shared.certifiedPreOwned',
  third_party: 'warranties.thirdParty',
} as const

export default function VehicleWarrantiesPage() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Modal states - no create modal since warranties are typically linked to sales
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const {
    data: warranties,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<VehicleWarranty>({
    endpoint: '/api/vehicle-warranties',
    entityType: 'vehicle-warranty',
    storageKey: 'vehicle-warranties-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/vehicle-warranties/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success(t('warranties.warrantyRecordDeleted'))
      } else {
        toast.error(t('warranties.failedToDeleteWarrantyRecord'))
      }
    } catch (error) {
      console.error('Error deleting warranty:', error)
      toast.error(t('warranties.errorDeletingWarrantyRecord'))
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  if (loading && warranties.length === 0) {
    return <PageLoading text={t('warranties.loadingVehicleWarranties')} />
  }

  const statusTabs = [
    { key: 'all', label: t('shared.all') },
    { key: 'active', label: t('shared.active') },
    { key: 'expired', label: t('warranties.expired') },
    { key: 'pending', label: t('shared.pending') },
    { key: 'claimed', label: t('warranties.claimed') },
  ]

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('warranties.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('warranties.vehicleProviderPolicy')}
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
          <caption className="sr-only">{t('warranties.vehicleWarrantiesList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('warranties.warrantyType')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('warranties.provider')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('warranties.policy')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('warranties.startDate')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('warranties.endDate')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {warranties.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? t('warranties.noWarrantiesMatchYourSearch') : t('warranties.noWarrantyRecordsYet')}
                </td>
              </tr>
            ) : (
              warranties.map((w) => {
                const isExpiringSoon = w.endDate && w.status === 'active' &&
                  (new Date(w.endDate).getTime() - Date.now()) < 30 * 24 * 60 * 60 * 1000

                return (
                  <tr key={w.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <ShieldCheck size={16} className="text-pp-fg-muted flex-shrink-0" />
                        <span className="font-medium text-pp-fg">{w.vehicleName || '-'}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-pp-fg-soft">
                      {w.warrantyType && enumLabel(t, warrantyTypeLabels, w.warrantyType)}
                    </td>
                    <td className="px-4 py-3 text-pp-fg-muted">{w.provider}</td>
                    <td className="px-4 py-3 text-pp-fg-muted font-mono text-xs sm:text-sm">
                      {w.policyNumber ? <bdi dir="ltr">{w.policyNumber}</bdi> : '-'}
                    </td>
                    <td className="px-4 py-3 text-pp-fg-muted">
                      {w.startDate ? formatting.formatCivilDate(w.startDate) : '-'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={isExpiringSoon ? 'text-pp-warning font-medium' : 'text-pp-fg-muted'}>
                        {w.endDate ? formatting.formatCivilDate(w.endDate) : '-'}
                        {isExpiringSoon && ' (expiring soon)'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[w.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                        {enumLabel(t, statusLabels, w.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <button
                        onClick={() => setDeleteId(w.id)}
                        aria-label={t('warranties.deleteWarrantyFor', { name: w.vehicleName || t('shared.vehicleLowercase') })}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
                      >
                        <Trash2 size={18} />
                      </button>
                    </td>
                  </tr>
                )
              })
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

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('warranties.deleteWarrantyRecord')}
        message={t('warranties.areYouSureYouWantToDelete')}
        confirmText={t('shared.delete')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
