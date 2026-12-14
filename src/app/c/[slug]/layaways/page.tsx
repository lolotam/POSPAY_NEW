'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { compareMoney } from '@/lib/money'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Calendar, CreditCard, X } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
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
  status: 'active' | 'fully_paid' | 'completed' | 'cancelled' | 'forfeited'
  dueDate: string | null
  notes: string | null
  cancellationReason: string | null
  createdByName: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  active: 'bg-pp-info-soft text-pp-info',
  fully_paid: 'bg-pp-accent-soft text-pp-accent',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  forfeited: 'bg-pp-warning-soft text-pp-warning',
}

function LayawaysPageInner() {
  const t = useTranslations('sales')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const company = useCompany()
  const { tenantSlug, businessType } = company
  // The business-type module terms keep the English contract of
  // `src/lib/terminology.ts` and are translated at this render site.
  const sellingModuleTerm =
    company.terms?.sellingModule ??
    (businessType === 'restaurant' ? t('business.restaurant.sellingModule')
      : businessType === 'supermarket' ? t('business.supermarket.sellingModule')
        : businessType === 'auto_service' ? t('business.auto_service.sellingModule')
          : businessType === 'dealership' ? t('business.dealership.sellingModule')
            : t('business.retail.sellingModule'))
  const statusLabels: Record<string, string> = {
    active: t('statuses.active'),
    fully_paid: t('statuses.fullyPaid'),
    completed: t('statuses.completed'),
    cancelled: t('statuses.cancelled'),
    forfeited: t('statuses.forfeited'),
  }
  const statusOptions: [string, string][] = [
    ['active', t('statuses.active')],
    ['fully_paid', t('statuses.fullyPaid')],
    ['completed', t('statuses.completed')],
    ['cancelled', t('statuses.cancelled')],
    ['forfeited', t('statuses.forfeited')],
  ]
  // Station 2.7d: the dates of the layaway are read through the shared
  // formatting layer.
  const formatting = useFormatting()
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
    return <PageLoading text={t('layaways.loading')} />
  }

  const hasFilters = !!statusFilter

  return (
    <ListPageLayout
      module={sellingModuleTerm}
      moduleHref="/selling"
      title={t('layaways.title')}
      actionButton={{ label: t('layaways.newLayaway'), onClick: () => setShowCreateModal(true) }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('layaways.searchPlaceholder')}
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded-pp-sm focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg"
          >
            <option value="">{t('layaways.allStatuses')}</option>
            {statusOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          {hasFilters && (
            <button onClick={() => { setStatusFilter(''); setPage(1) }} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded-pp-sm border border-pp-border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.layawayNoColumn')}</th>
              <th className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.customerColumn')}</th>
              <th className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.totalColumn')}</th>
              <th className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.paidColumn')}</th>
              <th className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.balanceColumn')}</th>
              <th className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.statusColumn')}</th>
              <th className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.dueDateColumn')}</th>
              <th className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('layaways.createdColumn')}</th>
            </tr>
          </thead>
          <tbody>
            {layaways.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || hasFilters
                    ? t('layaways.noMatch')
                    : t('layaways.empty')}
                </td>
              </tr>
            ) : (
              layaways.map((layaway) => (
                <tr
                  key={layaway.id}
                  onClick={() => handleRowClick(layaway.id)}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                >
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                    <div className="flex items-center gap-2">
                      <CreditCard size={16} className="text-pp-fg-muted" />
                      {/* The row opens the layaway: the number of the layaway is
                          a link of its own, the way the rows of the other lists
                          of the app link to their document. */}
                      <Link
                        href={`/c/${tenantSlug}/layaways/${layaway.id}`}
                        className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center font-medium text-pp-primary hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <bdi dir="ltr">{layaway.layawayNo}</bdi>
                      </Link>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                    {layaway.customerName || t('layaways.unknownCustomer')}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-end font-medium text-pp-fg">
                    {displayMoney(layaway.total, currencyCode, { symbol: true, locale: moneyLocale })}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-end text-pp-success">
                    {displayMoney(layaway.paidAmount, currencyCode, { symbol: true, locale: moneyLocale })}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-end">
                    {compareMoney(layaway.balanceDue, '0', currencyCode) > 0 ? (
                      <span className="text-pp-warning font-medium">
                        {displayMoney(layaway.balanceDue, currencyCode, { symbol: true, locale: moneyLocale })}
                      </span>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusColors[layaway.status]}`}>
                      {statusLabels[layaway.status]}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                    {layaway.dueDate ? (
                      <div className="flex items-center gap-1">
                        <Calendar size={14} className="text-pp-fg-muted" />
                        <span className={`text-sm ${ layaway.status === 'active' && isOverdue(layaway.dueDate) ? 'text-pp-danger font-medium' : layaway.status === 'active' && isDueSoon(layaway.dueDate) ? 'text-pp-warning' : 'text-pp-fg-soft' }`}>
                          {formatting.formatCivilDate(layaway.dueDate)}
                          {layaway.status === 'active' && isOverdue(layaway.dueDate) && ` ${t('layaways.overdue')}`}
                        </span>
                      </div>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-pp-fg-muted text-sm">
                    {formatting.formatDateTime(layaway.createdAt)}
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

export default function LayawaysPage() {
  return (
    <CompanyScopeGuard>
      <LayawaysPageInner />
    </CompanyScopeGuard>
  )
}
