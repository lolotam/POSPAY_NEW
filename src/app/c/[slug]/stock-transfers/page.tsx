'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Eye, Warehouse, ArrowRight, X } from 'lucide-react'
import { usePaginatedData, useTerminology } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { PermissionGuard } from '@/components/auth/PermissionGuard'

interface StockTransfer {
  id: string
  transferNo: string
  status: 'draft' | 'pending_approval' | 'approved' | 'in_transit' | 'completed' | 'cancelled'
  fromWarehouse: { id: string; name: string; code: string }
  toWarehouse: { id: string; name: string; code: string }
  requestedBy: { id: string; fullName: string } | null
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
}

const statusLabels: Record<string, string> = {
  draft: 'Draft',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  in_transit: 'In Transit',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

const statusOptions: [string, string][] = [
  ['draft', 'Draft'],
  ['pending_approval', 'Pending Approval'],
  ['approved', 'Approved'],
  ['in_transit', 'In Transit'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
]

export default function StockTransfersPage() {
  const t = useTerminology()
  const { tenantSlug } = useCompany()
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

  function formatDate(dateString: string | null) {
    if (!dateString) return '-'
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  if (loading && transfers.length === 0) {
    return <PageLoading text="Loading transfers..." />
  }

  return (
    <PermissionGuard permission="manageInventory">
    <ListPageLayout
      module={t.stockModule}
      moduleHref="/stock"
      title="Stock Transfer"
      actionButton={{ label: "New Transfer", onClick: () => router.push(`/c/${tenantSlug}/stock-transfers/new`) }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search by transfer number..."
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Statuses</option>
            {statusOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          {statusFilter && (
            <Button
              variant="ghost"
              onClick={() => { setStatusFilter(''); setPage(1) }}
              aria-label="Clear filter"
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
              <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Transfer #</th>
              <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">From / To</th>
              <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Status</th>
              <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Requested By</th>
              <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Date</th>
              <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {transfers.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || statusFilter ? 'No transfers match your filters' : 'No transfers yet. Create your first transfer!'}
                </td>
              </tr>
            ) : (
              transfers.map((transfer) => (
                <tr key={transfer.id} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <Link
                      href={`/c/${tenantSlug}/stock-transfers/${transfer.id}`}
                      className="font-medium text-pp-primary hover:underline"
                    >
                      <bdi dir="ltr">{transfer.transferNo}</bdi>
                    </Link>
                    {transfer._itemCount !== undefined && (
                      <span className="text-xs text-pp-fg-muted ms-2">
                        ({transfer._itemCount} items)
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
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
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${statusColors[transfer.status]}`}>
                      {statusLabels[transfer.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-soft">
                    {transfer.requestedBy?.fullName || '-'}
                  </td>
                  <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-soft">
                    {formatDate(transfer.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Link
                      href={`/c/${tenantSlug}/stock-transfers/${transfer.id}`}
                      aria-label="View Details"
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 items-center justify-center p-1.5 text-pp-fg-muted hover:bg-pp-surface-2 rounded inline-flex"
                      title="View Details"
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
