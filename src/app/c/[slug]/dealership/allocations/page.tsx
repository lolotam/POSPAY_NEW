'use client'

import { useTranslations } from 'next-intl'
import { enumLabel } from '../_components/dealership-labels'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { Plus, Car, Filter } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface DealerAllocation {
  id: string
  dealerId: string
  dealerName: string | null
  dealerCode: string | null
  vehicleInventoryId: string
  stockNo: string | null
  vehicleDescription: string | null
  allocatedAt: string
  allocatedByName: string | null
  returnedAt: string | null
  returnReason: string | null
  status: string
  askingPrice: string | null
  minimumPrice: string | null
  notes: string | null
  createdAt: string
}

interface DealerOption {
  id: string
  name: string
  code: string
}

const statusColors: Record<string, string> = {
  allocated: 'bg-pp-info-soft text-pp-info',
  returned: 'bg-pp-warning-soft text-pp-warning',
  sold: 'bg-pp-success-soft text-pp-success',
}

const statusLabels = {
  allocated: 'allocations.allocated',
  returned: 'allocations.returned',
  sold: 'shared.sold',
} as const

function DealerAllocationsPageInner() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const { tenantSlug, currency } = useCompany()
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [dealerFilter, setDealerFilter] = useState<string>('')
  const [dealerOptions, setDealerOptions] = useState<DealerOption[]>([])

  const {
    data: allocations,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<DealerAllocation>({
    endpoint: '/api/dealer-allocations',
    entityType: 'dealer-allocation',
    storageKey: 'dealer-allocations-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
      ...(dealerFilter && { dealerId: dealerFilter }),
    },
  })

  // Fetch dealer options for filter dropdown
  const fetchDealers = useCallback(async () => {
    try {
      const res = await fetch('/api/dealers?all=true')
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : data.data || []
        setDealerOptions(list.map((d: DealerOption) => ({ id: d.id, name: d.name, code: d.code })))
      }
    } catch {
      // Silently fail - dropdown just won't have options
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDealers()
  }, [fetchDealers])

  const statusTabs = [
    { key: 'all', label: t('shared.all') },
    { key: 'allocated', label: t('allocations.allocated') },
    { key: 'returned', label: t('allocations.returned') },
    { key: 'sold', label: t('shared.sold') },
  ]

  function formatAmount(value: string | null, currency: string): string {
    if (!value) return '-'
    return formatting.formatMoney(value, { currency, symbol: false })
  }

  function formatDate(value: string | null): string {
    if (!value) return '-'
    return formatting.formatCivilDate(value)
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('allocations.title')}
      actionContent={
        <div className="flex items-center gap-2">
          <Link
            href={`/c/${tenantSlug}/dealership/allocations/new`}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('allocations.newAllocation')}
          </Link>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('allocations.searchByStockDealer')}
    >
      {/* Filter Tabs + Dealer Filter */}
      <div className="px-4 pb-2 space-y-2">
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
        {dealerOptions.length > 0 && (
          <div className="flex items-center gap-2">
            <Filter size={14} className="text-pp-fg-muted flex-shrink-0" />
            <select
              value={dealerFilter}
              onChange={(e) => {
                setDealerFilter(e.target.value)
                setPage(1)
              }}
              className="min-h-[44px] xl:min-h-0 text-sm border border-pp-border-strong rounded px-2 py-1.5 bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="">{t('allocations.allDealers')}</option>
              {dealerOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} - {d.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('allocations.dealerAllocationsList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.dealer')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('allocations.allocatedDate')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.askingPrice')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
            </tr>
          </thead>
          <tbody>
            {allocations.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-pp-fg-muted">
                  {loading ? t('shared.loading') : search ? t('allocations.noAllocationsMatchYourSearch') : t('allocations.noDealerAllocationsYetCreateYourFirst')}
                </td>
              </tr>
            ) : (
              allocations.map((alloc) => (
                <tr
                  key={alloc.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Car size={16} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <Link
                          href={`/c/${tenantSlug}/dealership/inventory/${alloc.vehicleInventoryId}`}
                          className="font-medium text-pp-accent hover:underline"
                        >
                          {alloc.stockNo ? <bdi dir="ltr">{alloc.stockNo}</bdi> : t('allocations.nA')}
                        </Link>
                        {alloc.vehicleDescription && (
                          <div className="text-xs text-pp-fg-muted">{alloc.vehicleDescription}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-pp-fg">{alloc.dealerName || '-'}</div>
                    {alloc.dealerCode && (
                      <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{alloc.dealerCode}</bdi></div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted">
                    {formatDate(alloc.allocatedAt)}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm font-medium text-pp-fg tabular-nums">
                    <bdi dir="ltr">{formatAmount(alloc.askingPrice, currency)}</bdi>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[alloc.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {enumLabel(t, statusLabels, alloc.status)}
                    </span>
                    {alloc.status === 'returned' && alloc.returnedAt && (
                      <div className="text-xs text-pp-fg-muted mt-0.5">
                        {t('allocations.returnedOn', { date: formatDate(alloc.returnedAt) })}
                      </div>
                    )}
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

export default function DealerAllocationsPage() {
  return (
    <CompanyScopeGuard>
      <DealerAllocationsPageInner />
    </CompanyScopeGuard>
  )
}