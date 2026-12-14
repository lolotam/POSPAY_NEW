'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Plus, Eye, FileText } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'

interface JournalEntry {
  id: string
  entryNumber: string
  postingDate: string
  entryType: string
  totalDebit: string
  totalCredit: string
  status: string
  remarks: string | null
  createdAt: string
}

function JournalEntriesPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
  const formatting = useFormatting()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const router = useRouter()
  const [statusFilter, setStatusFilter] = useState('')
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
  } = usePaginatedData<JournalEntry>({
    endpoint: '/api/accounting/journal-entries',
    entityType: 'journal-entry',
    storageKey: 'journal-entries-page-size',
    additionalParams: {
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(fromDate ? { fromDate } : {}),
      ...(toDate ? { toDate } : {}),
    },
  })

  // The stored enum code stays untouched; only its display label is translated.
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
  const typeLabels: Record<string, string> = {
    journal: t('entryTypes.journal'),
    opening: t('entryTypes.opening'),
    adjustment: t('entryTypes.adjustment'),
    depreciation: t('entryTypes.depreciation'),
    closing: t('entryTypes.closing'),
  }

  if (loading && entries.length === 0 && !search) {
    return <PageLoading text={t('journalEntries.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('journalEntries.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('journalEntries.searchPlaceholder')}
      actionContent={
        <Link
          href={`/c/${tenantSlug}/accounting/journal-entries/new`}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('journalEntries.newEntry')}
        </Link>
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
        {(statusFilter || fromDate || toDate) && (
          <button
            onClick={() => { setStatusFilter(''); setFromDate(''); setToDate(''); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-primary hover:underline"
          >
            {t('common.clearFilters')}
          </button>
        )}
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('journalEntries.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.entryNoColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.dateColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.typeColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.totalDebitColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.totalCreditColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntries.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <FileText size={32} className="text-pp-fg-muted" />
                    <p>{search || statusFilter || fromDate || toDate
                      ? t('journalEntries.noMatch')
                      : t('journalEntries.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              entries.map((entry) => {
                const totalDebit = parseFloat(entry.totalDebit || '0')
                const totalCredit = parseFloat(entry.totalCredit || '0')
                return (
                  <tr
                    key={entry.id}
                    className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                    onClick={() => router.push(`/c/${tenantSlug}/accounting/journal-entries/${entry.id}`)}
                  >
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <Link
                        href={`/c/${tenantSlug}/accounting/journal-entries/${entry.id}`}
                        className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center text-sm font-medium text-pp-primary hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <bdi dir="ltr">{entry.entryNumber}</bdi>
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      <bdi dir="ltr">{formatting.formatCivilDate(entry.postingDate)}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      {typeLabels[entry.entryType] ?? entry.entryType}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums text-pp-fg">
                      {displayMoney(totalDebit, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums text-pp-fg">
                      {displayMoney(totalCredit, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[entry.status] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                        {statusLabels[entry.status] ?? entry.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end">
                      <Link
                        href={`/c/${tenantSlug}/accounting/journal-entries/${entry.id}`}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 inline-flex items-center justify-center gap-1 p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                        aria-label={t('journalEntries.viewEntry', { entryNumber: entry.entryNumber })}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Eye size={16} />
                      </Link>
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
          className="border-t border-pp-border px-4"
        />
      </div>
    </ListPageLayout>
  )
}

export default function JournalEntriesPage() {
  return (
    <CompanyScopeGuard>
      <JournalEntriesPageInner />
    </CompanyScopeGuard>
  )
}