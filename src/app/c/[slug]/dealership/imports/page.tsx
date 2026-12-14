'use client'

import { useTranslations } from 'next-intl'
import { dealershipVehicleLabel, enumLabel } from '../_components/dealership-labels'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import Link from 'next/link'
import { Ship, ExternalLink } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency, usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { useFormatting } from '@/hooks/useFormatting'
import { type VehicleLabelSource } from '@/lib/dealership/vehicle-names'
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

const statusLabels = {
  pending: 'shared.pending',
  in_transit: 'shared.inTransit',
  at_port: 'imports.atPort',
  customs_clearing: 'imports.customsClearing',
  cleared: 'imports.cleared',
  registered: 'imports.registered',
} as const

function VehicleImportsPageInner() {
  const t = useTranslations('dealership')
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
    { key: 'all', label: t('shared.all') },
    { key: 'pending', label: t('shared.pending') },
    { key: 'in_transit', label: t('shared.inTransit') },
    { key: 'at_port', label: t('imports.atPort') },
    { key: 'customs_clearing', label: t('imports.customsClearing') },
    { key: 'cleared', label: t('imports.cleared') },
    { key: 'registered', label: t('imports.registered') },
  ]

  function formatAmount(value: string | null, itemCurrency: string): string {
    if (!value) return '-'
    return formatting.formatMoney(value, { currency: itemCurrency })
  }

  function formatDate(value: string | null): string {
    if (!value) return '-'
    return formatting.formatCivilDate(value)
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('imports.title')}
      actionContent={
        <div className="flex items-center gap-2">
          <Link
            href={`/c/${tenantSlug}/dealership/imports/new`}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Ship size={16} />
            {t('imports.newImport')}
          </Link>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('imports.importBolCustomsDeclaration')}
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
          <caption className="sr-only">{t('imports.vehicleImportsList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('imports.importNo')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.supplier')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('imports.cifValue')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('imports.totalTaxes')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('imports.landedCost')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.date')}</th>
            </tr>
          </thead>
          <tbody>
            {imports.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {loading ? t('shared.loading') : search ? t('imports.noImportsMatchYourSearch') : t('imports.noVehicleImportsYetCreateYourFirst')}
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
                          {t('imports.legacyLkr')}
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
                        {dealershipVehicleLabel(item, t('shared.vehicle'))}
                        <ExternalLink size={12} className="rtl:-scale-x-100" />
                      </Link>
                    ) : (
                      <span className="text-pp-fg-muted">{t('imports.notLinked')}</span>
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
                      {enumLabel(t, statusLabels, item.status)}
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