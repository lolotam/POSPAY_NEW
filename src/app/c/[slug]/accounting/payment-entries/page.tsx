'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import {
  Plus,
  ArrowDownRight,
  ArrowUpRight,
  ArrowRightLeft,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'
import { format } from 'date-fns'

interface PaymentEntry {
  id: string
  entryNumber: string
  paymentType: 'receive' | 'pay' | 'internal_transfer'
  postingDate: string
  partyType: string | null
  partyName: string | null
  paidAmount: string
  totalAllocatedAmount: string
  unallocatedAmount: string
  status: 'draft' | 'submitted' | 'cancelled'
  referenceNo: string | null
  modeName: string | null
  createdAt: string
}

const typeIcons = {
  receive: ArrowDownRight,
  pay: ArrowUpRight,
  internal_transfer: ArrowRightLeft,
}

const typeColors = {
  receive: 'text-pp-success bg-pp-success-soft',
  pay: 'text-pp-danger bg-pp-danger-soft',
  internal_transfer: 'text-pp-info bg-pp-info-soft',
}

function PaymentEntriesPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const {
    data: entries,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<PaymentEntry>({
    endpoint: '/api/accounting/payment-entries',
    entityType: 'payment-entry',
    storageKey: 'payment-entries-page-size',
    additionalParams: {
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(typeFilter ? { paymentType: typeFilter } : {}),
      ...(fromDate ? { fromDate } : {}),
      ...(toDate ? { toDate } : {}),
    },
  })

  // The stored enum code stays untouched; only its display label is translated.
  const typeLabels: Record<string, string> = {
    receive: t('paymentTypes.receive'),
    pay: t('paymentTypes.pay'),
    internal_transfer: t('paymentTypes.internal_transfer'),
  }
  const statusColors: Record<string, string> = {
    draft: 'bg-pp-warning-soft text-pp-warning',
    submitted: 'bg-pp-info-soft text-pp-info',
    cancelled: 'bg-pp-surface-2 text-pp-fg-soft',
    requested: 'bg-pp-warning-soft text-pp-warning',
    paid: 'bg-pp-success-soft text-pp-success',
    active: 'bg-pp-success-soft text-pp-success',
    inactive: 'bg-pp-surface-2 text-pp-fg-soft',
    unmatched: 'bg-pp-warning-soft text-pp-warning',
    matched: 'bg-pp-info-soft text-pp-info',
    reconciled: 'bg-pp-success-soft text-pp-success',
  }
  const statusLabels: Record<string, string> = {
    draft: t('statuses.draft'),
    submitted: t('statuses.submitted'),
    cancelled: t('statuses.cancelled'),
    requested: t('statuses.requested'),
    paid: t('statuses.paid'),
    active: t('statuses.active'),
    inactive: t('statuses.inactive'),
    unmatched: t('statuses.unmatched'),
    matched: t('statuses.matched'),
    reconciled: t('statuses.reconciled'),
  }

  if (loading && entries.length === 0) {
    return <PageLoading text={t('paymentEntries.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('paymentEntries.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('paymentEntries.searchPlaceholder')}
      actionContent={
        <button
          onClick={() => router.push(`/c/${tenantSlug}/accounting/payment-entries/new`)}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('paymentEntries.newEntry')}
        </button>
      }
    >
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-pp-surface border-b border-pp-border">
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          aria-label={t('common.status')}
          className="min-h-[44px] xl:min-h-0 border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">{t('common.allStatuses')}</option>
          <option value="draft">{t('statuses.draft')}</option>
          <option value="submitted">{t('statuses.submitted')}</option>
          <option value="cancelled">{t('statuses.cancelled')}</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => { setTypeFilter(e.target.value); setPage(1) }}
          aria-label={t('common.type')}
          className="min-h-[44px] xl:min-h-0 border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">{t('common.allTypes')}</option>
          <option value="receive">{t('paymentTypes.receive')}</option>
          <option value="pay">{t('paymentTypes.pay')}</option>
          <option value="internal_transfer">{t('paymentTypes.internal_transfer')}</option>
        </select>
        <div className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
          <span>{t('common.from')}</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); setPage(1) }}
            aria-label={t('common.from')}
            className="min-h-[44px] xl:min-h-0 border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
          />
          <span>{t('common.to')}</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); setPage(1) }}
            aria-label={t('common.to')}
            className="min-h-[44px] xl:min-h-0 border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
          />
        </div>
        {(statusFilter || typeFilter || fromDate || toDate) && (
          <button
            onClick={() => { setStatusFilter(''); setTypeFilter(''); setFromDate(''); setToDate(''); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-primary hover:underline"
          >
            {t('common.clearFilters')}
          </button>
        )}
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('paymentEntries.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.entryNoColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.typeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.dateColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.partyColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.modeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.amountColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.unallocatedColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntries.statusColumn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <ArrowRightLeft size={32} className="text-pp-fg-muted" />
                    <p>{t('paymentEntries.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              entries.map((entry) => {
                const TypeIcon = typeIcons[entry.paymentType]
                return (
                  <tr
                    key={entry.id}
                    onClick={() => router.push(`/c/${tenantSlug}/accounting/payment-entries/${entry.id}`)}
                    className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <span className="font-medium text-pp-primary text-sm whitespace-nowrap">
                        <bdi dir="ltr">{entry.entryNumber}</bdi>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${typeColors[entry.paymentType]}`}>
                        <TypeIcon size={12} />
                        {typeLabels[entry.paymentType] ?? entry.paymentType}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      <bdi dir="ltr">{format(new Date(entry.postingDate), 'MMM dd, yyyy')}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg">
                      {entry.partyName ? <bdi dir="ltr">{entry.partyName}</bdi> : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                      {entry.modeName ? <bdi dir="ltr">{entry.modeName}</bdi> : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium text-pp-fg whitespace-nowrap">
                      {displayMoney(Number(entry.paidAmount), currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">
                      {Number(entry.unallocatedAmount) > 0 ? displayMoney(Number(entry.unallocatedAmount), currency, { symbol: true, locale: moneyLocale }) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[entry.status] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                        {statusLabels[entry.status] ?? entry.status}
                      </span>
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

export default function PaymentEntriesPage() {
  return (
    <CompanyScopeGuard>
      <PaymentEntriesPageInner />
    </CompanyScopeGuard>
  )
}