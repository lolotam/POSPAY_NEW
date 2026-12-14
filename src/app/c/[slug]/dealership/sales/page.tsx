'use client'

import { useTranslations } from 'next-intl'
import { enumLabel } from '../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import { useCurrency } from '@/hooks/useCurrency'
import { Plus, Trash2, Receipt } from 'lucide-react'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { CancellationReasonModal } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface VehicleSale {
  id: string
  invoiceNo: string
  saleDate: string
  customerName: string | null
  vehicleName: string | null
  salePrice: string | null
  tradeInValue: string | null
  financeAmount: string | null
  salesperson: string | null
  status: string
  cancellationReason: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg-soft',
  pending: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  delivered: 'bg-pp-info-soft text-pp-info',
}

const statusLabels = {
  draft: 'sales.draft',
  pending: 'shared.pending',
  completed: 'shared.completed',
  cancelled: 'shared.cancelled',
  delivered: 'sales.delivered',
} as const

export default function VehicleSalesPage() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const { currency } = useCurrency()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Modal states
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showCancellationModal, setShowCancellationModal] = useState(false)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)

  const {
    data: sales,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<VehicleSale>({
    endpoint: '/api/vehicle-sales',
    entityType: 'vehicle-sale',
    storageKey: 'vehicle-sales-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/vehicle-sales/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success(t('sales.vehicleSaleDeleted'))
      } else {
        toast.error(t('sales.failedToDeleteVehicleSale'))
      }
    } catch (error) {
      console.error('Error deleting sale:', error)
      toast.error(t('sales.errorDeletingVehicleSale'))
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  async function handleCancel(reason: string) {
    if (!cancellingId) return
    setCancelling(true)
    try {
      const res = await fetch(`/api/vehicle-sales/${cancellingId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
      })
      if (res.ok) {
        refresh()
        toast.success(t('sales.vehicleSaleCancelled'))
      } else {
        toast.error(t('sales.failedToCancelVehicleSale'))
      }
    } catch (error) {
      console.error('Error cancelling sale:', error)
      toast.error(t('sales.errorCancellingVehicleSale'))
    } finally {
      setCancelling(false)
      setCancellingId(null)
      setShowCancellationModal(false)
    }
  }

  if (loading && sales.length === 0) {
    return <PageLoading text={t('sales.loadingVehicleSales')} />
  }

  const statusTabs = [
    { key: 'all', label: t('shared.all') },
    { key: 'draft', label: t('sales.draft') },
    { key: 'pending', label: t('shared.pending') },
    { key: 'completed', label: t('shared.completed') },
    { key: 'delivered', label: t('sales.delivered') },
    { key: 'cancelled', label: t('shared.cancelled') },
  ]

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('sales.title')}
      actionContent={
        <button
          onClick={() => toast.info(t('sales.vehicleSaleCreationComingSoon'))}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('sales.newSale')}
        </button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('sales.invoiceCustomerVehicle')}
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
          <caption className="sr-only">{t('sales.vehicleSalesList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('sales.invoice')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.date')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.customer')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('sales.salePrice')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('sales.tradeIn')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('sales.financeAmt')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.salesperson')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {sales.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? t('sales.noSalesMatchYourSearch') : t('sales.noVehicleSalesYet')}
                </td>
              </tr>
            ) : (
              sales.map((sale) => (
                <tr key={sale.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Receipt size={14} className="text-pp-fg-muted flex-shrink-0" />
                      <span className="font-medium text-pp-accent"><bdi dir="ltr">{sale.invoiceNo}</bdi></span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted">
                    {formatting.formatCivilDate(sale.saleDate)}
                  </td>
                  <td className="px-4 py-3 font-medium text-pp-fg">
                    {sale.customerName || '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {sale.vehicleName || '-'}
                  </td>
                  <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                    {sale.salePrice ? <bdi dir="ltr">{formatting.formatMoney(sale.salePrice, { currency, symbol: false })}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3 text-end text-pp-fg-muted tabular-nums">
                    {sale.tradeInValue ? <bdi dir="ltr">{formatting.formatMoney(sale.tradeInValue, { currency, symbol: false })}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3 text-end text-pp-fg-muted tabular-nums">
                    {sale.financeAmount ? <bdi dir="ltr">{formatting.formatMoney(sale.financeAmount, { currency, symbol: false })}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted">
                    {sale.salesperson || '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[sale.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {enumLabel(t, statusLabels, sale.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-1">
                      {(sale.status === 'draft' || sale.status === 'pending') && (
                        <button
                          onClick={() => {
                            setCancellingId(sale.id)
                            setShowCancellationModal(true)
                          }}
                          aria-label={t('sales.cancelSale')}
                          className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-danger hover:bg-pp-danger-soft rounded"
                        >
                          {t('shared.cancel')}
                        </button>
                      )}
                      <button
                        onClick={() => setDeleteId(sale.id)}
                        aria-label={t('sales.deleteSale', { name: sale.invoiceNo })}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-danger hover:bg-pp-danger-soft rounded"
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

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('sales.deleteVehicleSale')}
        message={t('sales.areYouSureYouWantToDelete')}
        confirmText={t('shared.delete')}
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
        title={t('sales.cancelVehicleSale')}
        itemName={t('sales.thisVehicleSale')}
        processing={cancelling}
      />
    </ListPageLayout>
  )
}
