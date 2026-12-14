'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useFormatting } from '@/hooks/useFormatting'
import { useCurrency } from '@/hooks/useCurrency'
import { useRouter, useSearchParams, useParams } from 'next/navigation'
import { Car, Download, X } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui/pagination'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface Customer {
  id: string
  name: string
  phone: string | null
}

interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
  customerId: string | null
}

interface User {
  id: string
  fullName: string
}

interface WorkOrder {
  id: string
  orderNo: string
  status: 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'
  priority: string
  subtotal: string
  total: string
  createdAt: string
  customerId: string | null
  vehicleId: string | null
  customer: Customer | null
  vehicle: Vehicle | null
  assignedUser: User | null
  cancellationReason: string | null
  paymentStatus: 'paid' | 'partial' | 'unpaid' | 'void' | null
  invoiceNo: string | null
}

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

// Workflow status display
const statusColors: Record<string, string> = {
  draft: 'bg-pp-warning-soft text-pp-warning',
  confirmed: 'bg-pp-info-soft text-pp-info',
  in_progress: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
  invoiced: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

const statusLabelKeys = {
  draft: 'shared.workOrderStatus.draft',
  confirmed: 'shared.workOrderStatus.confirmed',
  in_progress: 'shared.workOrderStatus.in_progress',
  completed: 'shared.workOrderStatus.completed',
  invoiced: 'shared.workOrderStatus.invoiced',
  cancelled: 'shared.workOrderStatus.cancelled',
} satisfies Record<WorkOrder['status'], AutoServiceKey>

const paymentStatusColors: Record<string, string> = {
  paid: 'bg-pp-success-soft text-pp-success',
  partial: 'bg-pp-warning-soft text-pp-warning',
  unpaid: 'bg-pp-danger-soft text-pp-danger',
  void: 'bg-pp-surface-2 text-pp-fg-muted',
}

const paymentStatusLabelKeys = {
  paid: 'shared.paymentStatus.paid',
  partial: 'shared.paymentStatus.partial',
  unpaid: 'shared.paymentStatus.unpaid',
  void: 'shared.paymentStatus.void',
} satisfies Record<NonNullable<WorkOrder['paymentStatus']>, AutoServiceKey>

export default function WorkOrdersPage() {
  const t = useTranslations('autoService')
  // Station 2.7d: the day and the time of the order are read through the
  // shared formatting layer, in the zone of the screen.
  const formatting = useFormatting()
  const { currency } = useCurrency()
  const router = useRouter()
  const params = useParams()
  const { showExportDialog, openExport, closeExport } = useExport()
  const slug = params.slug as string
  const searchParams = useSearchParams()
  const urlStatus = searchParams.get('status')

  const [statusFilter, setStatusFilter] = useState(urlStatus || '')

  // Navigate to detail page
  function handleRowClick(workOrderId: string) {
    router.push(`/c/${slug}/work-orders/${workOrderId}`)
  }

  // Paginated work orders data with server-side filtering
  const {
    data: workOrders,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<WorkOrder>({
    endpoint: '/api/work-orders',
    entityType: 'work-order',
    storageKey: 'work-orders-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : {},
  })

  if (loading && workOrders.length === 0) {
    return <PageLoading text={t('workOrders.list.loading')} />
  }

  return (
    <>
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/auto-service"
      title={t('workOrders.list.title')}
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Download size={14} />
            {t('shared.export')}
          </button>
          <button
            onClick={() => router.push(`/c/${slug}/work-orders/new`)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            {t('workOrders.list.new')}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('workOrders.list.search')}
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('shared.allStatuses')}</option>
            {Object.entries(statusLabelKeys).map(([value, labelKey]) => (
              <option key={value} value={value}>{t(labelKey)}</option>
            ))}
          </select>
          {statusFilter && (
            <button onClick={() => setStatusFilter('')} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('workOrders.list.caption')}</caption>
          <thead className="bg-pp-surface-2">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('workOrders.list.columns.number')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.customer')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.total')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('workOrders.list.columns.payment')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.created')}</th>
            </tr>
          </thead>
          <tbody>
            {workOrders.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || statusFilter ? t('workOrders.list.noResults') : t('workOrders.list.empty')}
                </td>
              </tr>
            ) : (
              workOrders.map((wo) => (
                <tr
                  key={wo.id}
                  onClick={() => handleRowClick(wo.id)}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                >
                  <td className="px-4 py-3">
                    <span className="font-medium text-pp-accent">
                      <bdi dir="ltr">{wo.orderNo}</bdi>
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${Object.hasOwn(statusColors, wo.status) ? statusColors[wo.status] : ''}`}>
                      {Object.hasOwn(statusLabelKeys, wo.status) ? t(statusLabelKeys[wo.status]) : wo.status}
                    </span>
                    {wo.status === 'cancelled' && wo.cancellationReason && (
                      <p className="text-xs text-pp-danger mt-1" title={wo.cancellationReason}>
                        {wo.cancellationReason.length > 30 ? `${wo.cancellationReason.slice(0, 30)}...` : wo.cancellationReason}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {wo.customer?.name || '-'}
                  </td>
                  <td className="px-4 py-3">
                    {wo.vehicle ? (
                      <div className="flex items-center gap-2">
                        <Car size={16} className="text-pp-fg-muted" />
                        <span className="text-pp-fg-soft">
                          {wo.vehicle.licensePlate && <span className="font-medium">[<bdi dir="ltr">{wo.vehicle.licensePlate}</bdi>]</span>}{' '}
                          {wo.vehicle.year ? `${wo.vehicle.year} ` : ''}{wo.vehicle.make} {wo.vehicle.model}
                        </span>
                      </div>
                    ) : '-'}
                  </td>
                  <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                    <bdi dir="ltr">{displayMoney(wo.total, currency)}</bdi>
                  </td>
                  <td className="px-4 py-3">
                    {wo.paymentStatus ? (
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${Object.hasOwn(paymentStatusColors, wo.paymentStatus) ? paymentStatusColors[wo.paymentStatus] : ''}`}>
                        {Object.hasOwn(paymentStatusLabelKeys, wo.paymentStatus) ? t(paymentStatusLabelKeys[wo.paymentStatus]) : wo.paymentStatus}
                      </span>
                    ) : (
                      <span className="text-pp-fg-muted text-xs">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted text-xs sm:text-sm">
                    {formatting.formatCivilDate(wo.createdAt)}{' '}
                    {formatting.formatWallTime(wo.createdAt)}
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
    </ListPageLayout>

    <ExportDialog
      isOpen={showExportDialog}
      onClose={closeExport}
      entity="work-orders"
      currentFilters={{ search, status: statusFilter }}
    />
    </>
  )
}
