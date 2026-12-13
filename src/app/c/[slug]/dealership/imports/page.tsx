'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import Link from 'next/link'
import { Ship, ExternalLink } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency, usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { formatMoney } from '@/lib/money'
import { useFormatting } from '@/hooks/useFormatting'
import { vehicleLabel, type VehicleLabelSource } from '@/lib/dealership/vehicle-names'
import {
  isLegacySriLankanImport,
  type LegacySriLankanTaxColumns,
} from '@/lib/dealership/import-tax-calculator'

interface VehicleImport extends LegacySriLankanTaxColumns, VehicleLabelSource {
  id: string
  importNo: string
  vehicleInventoryId: string | null
  supplierId: string | null
  supplierName: string | null
  cifCurrency?: string | null
  cifValueLocal: string | null
  totalTaxes: string | null
  totalLandedCost: string | null
  billOfLadingNo: string | null
  customsDeclarationNo: string | null
  portOfEntry: string | null
  arrivalDate: string | null
  clearanceDate: string | null
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-surface-2 text-pp-fg-soft',
  in_transit: 'bg-pp-info-soft text-pp-info',
  at_port: 'bg-pp-surface text-pp-info border border-pp-info',
  customs_clearing: 'bg-pp-warning-soft text-pp-warning',
  cleared: 'bg-pp-success-soft text-pp-success',
  registered: 'bg-pp-surface text-pp-success border border-pp-success',
}

const statusLabels: Record<string, string> = {
  pending: 'Pending',
  in_transit: 'In Transit',
  at_port: 'At Port',
  customs_clearing: 'Customs Clearing',
  cleared: 'Cleared',
  registered: 'Registered',
}

function VehicleImportsPageInner() {
  // The formatting of the screen: the day of an import is the civil day it
  // names. The amounts of the import keep the currency path of PM3: they
  // are the money of the import, not the money of the tenant.
  const formatting = useFormatting()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  const {
    data: imports,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<VehicleImport>({
    endpoint: '/api/vehicle-imports',
    entityType: 'vehicle-import',
    storageKey: 'vehicle-imports-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  const statusTabs = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'Pending' },
    { key: 'in_transit', label: 'In Transit' },
    { key: 'at_port', label: 'At Port' },
    { key: 'customs_clearing', label: 'Customs Clearing' },
    { key: 'cleared', label: 'Cleared' },
    { key: 'registered', label: 'Registered' },
  ]

  function formatAmount(value: string | null, itemCurrency: string): string {
    if (!value) return '-'
    return formatMoney(value, itemCurrency)
  }

  function formatDate(value: string | null): string {
    if (!value) return '-'
    return formatting.formatCivilDate(value)
  }

  return (
    <ListPageLayout
      module="Dealership"
      moduleHref="/dealership/inventory"
      title="Vehicle Imports"
      actionContent={
        <div className="flex items-center gap-2">
          <Link
            href={`/c/${tenantSlug}/dealership/imports/new`}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Ship size={16} />
            New Import
          </Link>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Import #, BOL, Customs Declaration..."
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
          <caption className="sr-only">Vehicle imports list</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Import No</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Vehicle</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Supplier</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">CIF Value</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Total Taxes</th>
              <th scope="col" className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Landed Cost</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Status</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Date</th>
            </tr>
          </thead>
          <tbody>
            {imports.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {loading ? 'Loading...' : search ? 'No imports match your search' : 'No vehicle imports yet. Create your first import!'}
                </td>
              </tr>
            ) : (
              imports.map((item) => {
                const isLegacy = isLegacySriLankanImport(item)
                const localCurrency = isLegacy ? 'LKR' : currency
                return (
                <tr
                  key={item.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                >
                  <td className="px-4 py-3 font-medium text-pp-accent">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/c/${tenantSlug}/dealership/imports/${item.id}`}>
                        <bdi dir="ltr">{item.importNo}</bdi>
                      </Link>
                      {isLegacy && (
                        <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-pp-warning-soft text-pp-warning">
                          Legacy LKR
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {item.vehicleInventoryId ? (
                      <Link
                        href={`/c/${tenantSlug}/dealership/inventory/${item.vehicleInventoryId}`}
                        className="text-pp-accent hover:underline inline-flex items-center gap-1"
                      >
                        {vehicleLabel(item)}
                        <ExternalLink size={12} className="rtl:-scale-x-100" />
                      </Link>
                    ) : (
                      <span className="text-pp-fg-muted">Not linked</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {item.supplierName || '-'}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm text-pp-fg tabular-nums">
                    <bdi dir="ltr">{formatAmount(item.cifValueLocal, localCurrency)}</bdi>
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm text-pp-fg-soft tabular-nums">
                    <bdi dir="ltr">{formatAmount(item.totalTaxes, localCurrency)}</bdi>
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm font-medium text-pp-fg tabular-nums">
                    <bdi dir="ltr">{formatAmount(item.totalLandedCost, localCurrency)}</bdi>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[item.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {statusLabels[item.status] || item.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-muted">
                    {formatDate(item.createdAt)}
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
    </ListPageLayout>
  )
}

export default function VehicleImportsPage() {
  return (
    <CompanyScopeGuard>
      <VehicleImportsPageInner />
    </CompanyScopeGuard>
  )
}