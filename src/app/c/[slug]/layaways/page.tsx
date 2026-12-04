'use client'

import { useState, useMemo } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { Calendar, CreditCard, X } from 'lucide-react'
import { usePaginatedData, useTerminology, useDateFormat } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { CreateLayawayModal } from '@/components/modals/CreateLayawayModal'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface Layaway {
  id: string
  layawayNo: string
  customerId: string
  customerName: string | null
  subtotal: string
  taxAmount: string
  total: string
  depositAmount: string
  paidAmount: string
  balanceDue: string
  status: 'active' | 'completed' | 'cancelled' | 'forfeited'
  dueDate: string | null
  notes: string | null
  cancellationReason: string | null
  createdByName: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  active: 'bg-pp-info-soft text-pp-info',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  forfeited: 'bg-pp-warning-soft text-pp-warning',
}

const statusLabels: Record<string, string> = {
  active: 'Active',
  completed: 'Completed',
  cancelled: 'Cancelled',
  forfeited: 'Forfeited',
}

const statusOptions: [string, string][] = [
  ['active', 'Active'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
  ['forfeited', 'Forfeited'],
]

export default function LayawaysPage() {
  const t = useTerminology()
  const { currency: currencyCode } = useCurrency()
  const { tenantSlug } = useCompany()
  const { fDate, fDateTime } = useDateFormat()
  const router = useRouter()
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [showCreateModal, setShowCreateModal] = useState(false)

  const additionalParams = useMemo(() => {
    const params: Record<string, string> = {}
    if (statusFilter) params.status = statusFilter
    return params
  }, [statusFilter])

  const {
    data: layaways,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Layaway>({
    endpoint: '/api/layaways',
    entityType: 'layaway',
    storageKey: 'layaways-page-size',
    additionalParams,
  })

  function handleRowClick(layawayId: string) {
    router.push(`/c/${tenantSlug}/layaways/${layawayId}`)
  }

  // Date formatting now uses tenant settings via useDateFormat hook

  function isDueSoon(dueDate: string | null) {
    if (!dueDate) return false
    const due = new Date(dueDate)
    const now = new Date()
    const diffDays = Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    return diffDays <= 7 && diffDays >= 0
  }

  function isOverdue(dueDate: string | null) {
    if (!dueDate) return false
    return new Date(dueDate) < new Date()
  }

  if (loading && layaways.length === 0) {
    return <PageLoading text="Loading layaways..." />
  }

  const hasFilters = !!statusFilter

  return (
    <ListPageLayout
      module={t.sellingModule}
      moduleHref="/selling"
      title="Layaway"
      actionButton={{ label: 'New Layaway', onClick: () => setShowCreateModal(true) }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search by layaway number or customer..."
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="px-3 py-1.5 text-sm border border-pp-border rounded-pp-sm focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg"
          >
            <option value="">All Statuses</option>
            {statusOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          {hasFilters && (
            <button onClick={() => { setStatusFilter(''); setPage(1) }} className="text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded-pp-sm border border-pp-border overflow-hidden">
        <table className="w-full">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Layaway #</th>
              <th className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Customer</th>
              <th className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Total</th>
              <th className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Paid</th>
              <th className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Balance</th>
              <th className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Status</th>
              <th className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft hidden md:table-cell">Due Date</th>
              <th className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft hidden lg:table-cell">Created</th>
            </tr>
          </thead>
          <tbody>
            {layaways.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || hasFilters
                    ? 'No layaways match your filters'
                    : 'No layaways yet. Create your first layaway!'}
                </td>
              </tr>
            ) : (
              layaways.map((layaway) => (
                <tr
                  key={layaway.id}
                  onClick={() => handleRowClick(layaway.id)}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <CreditCard size={16} className="text-pp-fg-muted" />
                      <span className="font-medium text-pp-primary">
                        {layaway.layawayNo}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {layaway.customerName || 'Unknown Customer'}
                  </td>
                  <td className="px-4 py-3 text-end font-medium text-pp-fg">
                    {currencyCode} {displayMoney(parseFloat(layaway.total), currencyCode)}
                  </td>
                  <td className="px-4 py-3 text-end text-pp-success">
                    {currencyCode} {displayMoney(parseFloat(layaway.paidAmount), currencyCode)}
                  </td>
                  <td className="px-4 py-3 text-end">
                    {parseFloat(layaway.balanceDue) > 0 ? (
                      <span className="text-pp-warning font-medium">
                        {currencyCode} {displayMoney(parseFloat(layaway.balanceDue), currencyCode)}
                      </span>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusColors[layaway.status]}`}>
                      {statusLabels[layaway.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell">
                    {layaway.dueDate ? (
                      <div className="flex items-center gap-1">
                        <Calendar size={14} className="text-pp-fg-muted" />
                        <span className={`text-sm ${ layaway.status === 'active' && isOverdue(layaway.dueDate) ? 'text-pp-danger font-medium' : layaway.status === 'active' && isDueSoon(layaway.dueDate) ? 'text-pp-warning' : 'text-pp-fg-soft' }`}>
                          {fDate(layaway.dueDate)}
                          {layaway.status === 'active' && isOverdue(layaway.dueDate) && ' (Overdue)'}
                        </span>
                      </div>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted text-sm hidden lg:table-cell">
                    {fDateTime(layaway.createdAt)}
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

      <CreateLayawayModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={() => {
          setShowCreateModal(false)
          refresh()
        }}
      />
    </ListPageLayout>
  )
}
