'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Eye, Warehouse, ArrowRight, X } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { PermissionGuard } from '@/components/auth/PermissionGuard'

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}

interface StockTransfer {
  id: string
  transferNo: string
  status: 'draft' | 'pending_approval' | 'approved' | 'in_transit' | 'completed' | 'cancelled' | 'rejected'
  fromWarehouse: { id: string; name: string; code: string }
  toWarehouse: { id: string; name: string; code: string }
  // The list API names the person by relation; `requestedBy` is the id.
  requestedByUser: { id: string; fullName: string } | null
  approvedBy: { id: string; fullName: string } | null
  notes: string | null
  createdAt: string
  approvedAt: string | null
  shippedAt: string | null
  receivedAt: string | null
  _itemCount?: number
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg-soft',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-primary',
  in_transit: 'bg-pp-accent-soft text-pp-accent',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  rejected: 'bg-pp-danger-soft text-pp-danger',
}


export default function StockTransfersPage() {
  const t = useTranslations('inventory')
  const formatting = useFormatting()
  const tUi = useTranslations('ui')
  const { tenantSlug, businessType } = useCompany()
  const stockModuleTerm = t(`business.${resolveBusinessType(businessType)}.stockModule`)

  const statusLabels: Record<string, string> = {
    draft: tUi('status.draft'),
    pending_approval: t('common.statuses.pendingApproval'),
    approved: tUi('status.approved'),
    in_transit: t('common.statuses.inTransit'),
    completed: tUi('status.completed'),
    cancelled: tUi('status.cancelled'),
    rejected: t('common.statuses.rejected'),
  }

  const statusOptions: [string, string][] = [
    ['draft', tUi('status.draft')],
    ['pending_approval', t('common.statuses.pendingApproval')],
    ['approved', tUi('status.approved')],
    ['in_transit', t('common.statuses.inTransit')],
    ['completed', tUi('status.completed')],
    ['cancelled', tUi('status.cancelled')],
    ['rejected', t('common.statuses.rejected')],
  ]
  const router = useRouter()
  const [statusFilter, setStatusFilter] = useState<string>('')

  const {
    data: transfers,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<StockTransfer>({
    endpoint: '/api/stock-transfers',
    entityType: 'stock-transfer',
    storageKey: 'stock-transfers-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : undefined,
  })

  if (loading && transfers.length === 0) {
    return <PageLoading text={t('stockTransfers.list.loading')} />
  }

  return (
    <PermissionGuard permission="manageInventory">
    <ListPageLayout
      module={stockModuleTerm}
      moduleHref="/stock"
      title={t('stockTransfers.list.title')}
      actionButton={{ label: t('stockTransfers.list.newTransfer'), onClick: () => router.push(`/c/${tenantSlug}/stock-transfers/new`) }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('stockTransfers.list.searchPlaceholder')}
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('stockTransfers.list.allStatuses')}</option>
            {statusOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          {statusFilter && (
            <Button
              variant="ghost"
              onClick={() => { setStatusFilter(''); setPage(1) }}
              aria-label={t('stockTransfers.list.clearFilter')}
              className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-fg-muted hover:text-pp-danger hover:bg-transparent dark:hover:bg-transparent px-2 py-1.5 dark:hover:text-pp-danger"
            >
              <X size={14} />
            </Button>
          )}
        </>
      }
    >
      {/* Table */}
      <div className="bg-pp-surface rounded border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-xs md:text-sm">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockTransfers.list.columnTransferNo')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockTransfers.list.columnFromTo')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.status')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockTransfers.list.columnRequestedBy')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockTransfers.list.columnDate')}</th>
              <th className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {transfers.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || statusFilter ? t('stockTransfers.list.noMatch') : t('stockTransfers.list.empty')}
                </td>
              </tr>
            ) : (
              transfers.map((transfer) => (
                <tr key={transfer.id} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                    <Link
                      href={`/c/${tenantSlug}/stock-transfers/${transfer.id}`}
                      className="font-medium text-pp-primary hover:underline"
                    >
                      <bdi dir="ltr">{transfer.transferNo}</bdi>
                    </Link>
                    {transfer._itemCount !== undefined && (
                      <span className="text-xs text-pp-fg-muted ms-2">
                        ({t('stockTransfers.list.itemCount', { count: transfer._itemCount, countText: String(transfer._itemCount) })})
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="flex items-center gap-1">
                        <Warehouse size={14} className="text-pp-fg-muted" />
                        <bdi dir="ltr">{transfer.fromWarehouse?.code || '-'}</bdi>
                      </span>
                      <ArrowRight size={14} className="text-pp-fg-muted rtl:-scale-x-100" />
                      <span className="flex items-center gap-1">
                        <Warehouse size={14} className="text-pp-fg-muted" />
                        <bdi dir="ltr">{transfer.toWarehouse?.code || '-'}</bdi>
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${statusColors[transfer.status]}`}>
                      {statusLabels[transfer.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                    {transfer.requestedByUser?.fullName || '-'}
                  </td>
                  <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                    {formatting.formatCivilDate(transfer.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">
                    <Link
                      href={`/c/${tenantSlug}/stock-transfers/${transfer.id}`}
                      aria-label={t('stockTransfers.list.viewDetails')}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 items-center justify-center p-1.5 text-pp-fg-muted hover:bg-pp-surface-2 rounded inline-flex"
                      title={t('stockTransfers.list.viewDetails')}
                    >

                      <Eye size={18} />
                    </Link>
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
          className="border-t px-4"
        />
      </div>
    </ListPageLayout>
    </PermissionGuard>
  )
}
