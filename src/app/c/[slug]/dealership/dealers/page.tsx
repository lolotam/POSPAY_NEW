'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { Plus, Users } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface Dealer {
  id: string
  code: string
  name: string
  type: string
  contactPerson: string | null
  email: string | null
  phone: string | null
  territory: string | null
  commissionRate: string | null
  creditLimit: string | null
  currentBalance: string | null
  status: string
  contractStartDate: string | null
  contractEndDate: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  active: 'bg-pp-success-soft text-pp-success',
  suspended: 'bg-pp-warning-soft text-pp-warning',
  inactive: 'bg-pp-danger-soft text-pp-danger',
}

const statusLabels: Record<string, string> = {
  active: 'Active',
  suspended: 'Suspended',
  inactive: 'Inactive',
}

const typeLabels: Record<string, string> = {
  authorized: 'Authorized',
  sub_dealer: 'Sub Dealer',
  agent: 'Agent',
  franchise: 'Franchise',
}

function DealersPageInner() {
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  const {
    data: dealers,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Dealer>({
    endpoint: '/api/dealers',
    entityType: 'dealer',
    storageKey: 'dealers-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  const statusTabs = [
    { key: 'all', label: 'All' },
    { key: 'active', label: 'Active' },
    { key: 'suspended', label: 'Suspended' },
    { key: 'inactive', label: 'Inactive' },
  ]

  function formatAmount(value: string | null, currency: string): string {
    if (!value) return '-'
    return displayMoney(value, currency)
  }

  function formatPercent(value: string | null): string {
    if (!value) return '-'
    return `${parseFloat(value)}%`
  }

  function handleRowClick(id: string) {
    router.push(`/c/${tenantSlug}/dealership/dealers/${id}`)
  }

  return (
    <ListPageLayout
      module="Dealership"
      moduleHref="/dealership/inventory"
      title="Dealer Network"
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/dealers/new`)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            Add Dealer
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search by name, code, territory..."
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
          <caption className="sr-only">Dealer network list</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Code</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Name</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Type</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Territory</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Commission</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Credit Limit</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Balance</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Status</th>
            </tr>
          </thead>
          <tbody>
            {dealers.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {loading ? 'Loading...' : search ? 'No dealers match your search' : 'No dealers yet. Add your first dealer!'}
                </td>
              </tr>
            ) : (
              dealers.map((dealer) => (
                <tr
                  key={dealer.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => handleRowClick(dealer.id)}
                >
                  <td className="px-4 py-3 font-medium text-pp-accent">
                    <bdi dir="ltr">{dealer.code}</bdi>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Users size={16} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <div className="font-medium text-pp-fg">{dealer.name}</div>
                        {dealer.contactPerson && (
                          <div className="text-xs text-pp-fg-muted">{dealer.contactPerson}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {typeLabels[dealer.type] || dealer.type}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {dealer.territory || '-'}
                  </td>
                  <td className="px-4 py-3 text-end text-pp-fg-soft tabular-nums">
                    <bdi dir="ltr">{formatPercent(dealer.commissionRate)}</bdi>
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm text-pp-fg-soft tabular-nums">
                    <bdi dir="ltr">{formatAmount(dealer.creditLimit, currency)}</bdi>
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm tabular-nums">
                    {dealer.currentBalance ? (
                      <span className={parseFloat(dealer.currentBalance) < 0 ? 'text-pp-danger' : 'text-pp-fg'}>
                        <bdi dir="ltr">{formatAmount(dealer.currentBalance, currency)}</bdi>
                      </span>
                    ) : (
                      <span className="text-pp-fg-muted"><bdi dir="ltr">0.00</bdi></span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[dealer.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {statusLabels[dealer.status] || dealer.status}
                    </span>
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
    </ListPageLayout>
  )
}

export default function DealersPage() {
  return (
    <CompanyScopeGuard>
      <DealersPageInner />
    </CompanyScopeGuard>
  )
}