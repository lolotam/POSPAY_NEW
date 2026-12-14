'use client'

import { useTranslations } from 'next-intl'
import { enumLabel } from '../_components/dealership-labels'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import Link from 'next/link'
import { Plus, ArrowDownLeft, ArrowUpRight, CreditCard } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface DealerPayment {
  id: string
  paymentNo: string
  dealerId: string
  dealerName: string | null
  dealerCode: string | null
  type: string
  direction: string
  amount: string
  paymentMethod: string | null
  referenceNo: string | null
  vehicleInventoryId: string | null
  balanceBefore: string | null
  balanceAfter: string | null
  paymentDate: string | null
  dueDate: string | null
  status: string
  cancellationReason: string | null
  notes: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  confirmed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

const statusLabels = {
  pending: 'shared.pending',
  confirmed: 'payments.confirmed',
  cancelled: 'shared.cancelled',
} as const

const typeLabels = {
  advance: 'payments.advance',
  settlement: 'payments.settlement',
  commission: 'shared.commission',
  refund: 'payments.refund',
  adjustment: 'payments.adjustment',
} as const

const directionLabels = {
  inbound: 'payments.inbound',
  outbound: 'payments.outbound',
} as const

const methodLabels = {
  cash: 'payments.cash',
  bank_transfer: 'payments.bankTransfer',
  cheque: 'payments.cheque',
  offset: 'payments.offset',
} as const

function DealerPaymentsPageInner() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const { tenantSlug, currency } = useCompany()
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [typeFilter, setTypeFilter] = useState<string>('')
  const [directionFilter, setDirectionFilter] = useState<string>('')

  const {
    data: payments,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<DealerPayment>({
    endpoint: '/api/dealer-payments',
    entityType: 'dealer-payment',
    storageKey: 'dealer-payments-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
      ...(typeFilter && { type: typeFilter }),
      ...(directionFilter && { direction: directionFilter }),
    },
  })

  const statusTabs = [
    { key: 'all', label: t('shared.all') },
    { key: 'pending', label: t('shared.pending') },
    { key: 'confirmed', label: t('payments.confirmed') },
    { key: 'cancelled', label: t('shared.cancelled') },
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
      title={t('payments.title')}
      actionContent={
        <div className="flex items-center gap-2">
          <Link
            href={`/c/${tenantSlug}/dealership/payments/new`}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('payments.newPayment')}
          </Link>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('payments.searchByPaymentDealerReference')}
    >
      {/* Filter Tabs + Extra Filters */}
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
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value)
              setPage(1)
            }}
            className="min-h-[44px] xl:min-h-0 text-sm border border-pp-border-strong rounded px-2 py-1.5 bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('payments.allTypes')}</option>
            <option value="advance">{t('payments.advance')}</option>
            <option value="settlement">{t('payments.settlement')}</option>
            <option value="commission">{t('shared.commission')}</option>
            <option value="refund">{t('payments.refund')}</option>
            <option value="adjustment">{t('payments.adjustment')}</option>
          </select>
          <select
            value={directionFilter}
            onChange={(e) => {
              setDirectionFilter(e.target.value)
              setPage(1)
            }}
            className="min-h-[44px] xl:min-h-0 text-sm border border-pp-border-strong rounded px-2 py-1.5 bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('payments.allDirections')}</option>
            <option value="inbound">{t('payments.inboundDealerToCompany')}</option>
            <option value="outbound">{t('payments.outboundCompanyToDealer')}</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('payments.dealerPaymentsList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('payments.paymentNo')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.dealer')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.type')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('payments.direction')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.amount')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('payments.method')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.date')}</th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {loading ? t('shared.loading') : search ? t('payments.noPaymentsMatchYourSearch') : t('payments.noDealerPaymentsYetRecordYourFirst')}
                </td>
              </tr>
            ) : (
              payments.map((payment) => (
                <tr
                  key={payment.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                >
                  <td className="px-4 py-3 font-medium text-pp-accent">
                    <Link href={`/c/${tenantSlug}/dealership/payments/${payment.id}`}>
                      <bdi dir="ltr">{payment.paymentNo}</bdi>
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-pp-fg">{payment.dealerName || '-'}</div>
                    {payment.dealerCode && (
                      <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{payment.dealerCode}</bdi></div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 text-sm text-pp-fg-soft">
                      <CreditCard size={14} className="text-pp-fg-muted" />
                      {enumLabel(t, typeLabels, payment.type)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 text-sm ${
                      payment.direction === 'inbound'
                        ? 'text-pp-success'
                        : 'text-pp-warning'
                    }`}>
                      {payment.direction === 'inbound' ? (
                        <ArrowDownLeft size={14} />
                      ) : (
                        <ArrowUpRight size={14} />
                      )}
                      {enumLabel(t, directionLabels, payment.direction)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs sm:text-sm font-medium text-pp-fg tabular-nums">
                    <bdi dir="ltr">{formatAmount(payment.amount, currency)}</bdi>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">
                    {payment.paymentMethod ? enumLabel(t, methodLabels, payment.paymentMethod) : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[payment.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {enumLabel(t, statusLabels, payment.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-muted">
                    {formatDate(payment.paymentDate || payment.createdAt)}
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

export default function DealerPaymentsPage() {
  return (
    <CompanyScopeGuard>
      <DealerPaymentsPageInner />
    </CompanyScopeGuard>
  )
}