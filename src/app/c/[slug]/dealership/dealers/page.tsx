'use client'

import { useTranslations } from 'next-intl'
import { enumLabel } from '../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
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

const statusLabels = {
  active: 'shared.active',
  suspended: 'dealers.suspended',
  inactive: 'shared.inactive',
} as const

const typeLabels = {
  authorized: 'dealers.authorized',
  sub_dealer: 'dealers.subDealer',
  agent: 'dealers.agent',
  franchise: 'dealers.franchise',
} as const

function DealersPageInner() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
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
    { key: 'all', label: t('shared.all') },
    { key: 'active', label: t('shared.active') },
    { key: 'suspended', label: t('dealers.suspended') },
    { key: 'inactive', label: t('shared.inactive') },
  ]

  function formatAmount(value: string | null, currency: string): string {
    if (!value) return '-'
    return formatting.formatMoney(value, { currency, symbol: false })
  }

  function formatPercent(value: string | null): string {
    if (!value) return '-'
    return formatting.formatPercent(value)
  }

  function handleRowClick(id: string) {
    router.push(`/c/${tenantSlug}/dealership/dealers/${id}`)
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('dealers.title')}
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/dealers/new`)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('dealers.addDealer')}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('dealers.searchByNameCodeTerritory')}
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
          <caption className="sr-only">{t('dealers.dealerNetworkList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.code')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.name')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.type')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.territory')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.commission')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.creditLimit')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.balance')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
            </tr>
          </thead>
          <tbody>
            {dealers.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {loading ? t('shared.loading') : search ? t('dealers.noDealersMatchYourSearch') : t('dealers.noDealersYetAddYourFirstDealer')}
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
                    {enumLabel(t, typeLabels, dealer.type)}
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
                      {enumLabel(t, statusLabels, dealer.status)}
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