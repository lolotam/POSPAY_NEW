'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Plus, Eye, RefreshCw } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'

interface RecurringTemplate {
  id: string
  name: string
  entryType: string
  recurrencePattern: string
  startDate: string
  endDate: string | null
  nextRunDate: string | null
  isActive: boolean
  lastGeneratedAt: string | null
  createdAt: string
}

function RecurringEntriesPageInner() {
  const t = useTranslations('accountingDocs')
  const formatting = useFormatting()
  const { tenantSlug } = useCompany()
  const router = useRouter()
  const [statusFilter, setStatusFilter] = useState('')

  const {
    data: templates,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<RecurringTemplate>({
    endpoint: '/api/accounting/recurring-entries',
    entityType: 'recurring-entry',
    storageKey: 'recurring-entries-page-size',
    additionalParams: {
      ...(statusFilter ? { status: statusFilter } : {}),
    },
  })

  // The stored enum code stays untouched; only its display label is translated.
  const patternLabels: Record<string, string> = {
    daily: t('recurrencePatterns.daily'),
    weekly: t('recurrencePatterns.weekly'),
    monthly: t('recurrencePatterns.monthly'),
    quarterly: t('recurrencePatterns.quarterly'),
    yearly: t('recurrencePatterns.yearly'),
  }

  const entryTypeLabels: Record<string, string> = {
    journal: t('entryTypes.journal'),
    opening: t('entryTypes.opening'),
    adjustment: t('entryTypes.adjustment'),
    depreciation: t('entryTypes.depreciation'),
    closing: t('entryTypes.closing'),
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
    active: t('statuses.active'),
    inactive: t('statuses.inactive'),
    requested: t('statuses.requested'),
    paid: t('statuses.paid'),
  }

  if (loading && templates.length === 0 && !search) {
    return <PageLoading text={t('recurringEntries.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('recurringEntries.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('recurringEntries.searchPlaceholder')}
      actionContent={
        <Link
          href={`/c/${tenantSlug}/accounting/recurring-entries/new`}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('recurringEntries.newTemplate')}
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
          <option value="active">{t('statuses.active')}</option>
          <option value="inactive">{t('statuses.inactive')}</option>
        </select>
        {statusFilter && (
          <button
            onClick={() => { setStatusFilter(''); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-primary hover:underline"
          >
            {t('common.clearFilters')}
          </button>
        )}
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('recurringEntries.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('recurringEntries.nameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('recurringEntries.recurrenceColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('recurringEntries.nextRunColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('recurringEntries.lastGeneratedColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('recurringEntries.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('recurringEntries.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {templates.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <RefreshCw size={32} className="text-pp-fg-muted" />
                    <p>{search || statusFilter
                      ? t('recurringEntries.noMatch')
                      : t('recurringEntries.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              templates.map((template) => (
                <tr
                  key={template.id}
                  className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => router.push(`/c/${tenantSlug}/accounting/recurring-entries/${template.id}`)}
                >
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <Link
                      href={`/c/${tenantSlug}/accounting/recurring-entries/${template.id}`}
                      className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center text-sm font-medium text-pp-primary hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {template.name}
                    </Link>
                    <div className="text-xs text-pp-fg-muted">
                      {entryTypeLabels[template.entryType] ?? template.entryType}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    {patternLabels[template.recurrencePattern] ?? template.recurrencePattern}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    {template.nextRunDate
                      ? <bdi dir="ltr">{formatting.formatCivilDate(template.nextRunDate)}</bdi>
                      : '-'}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    {template.lastGeneratedAt
                      ? <bdi dir="ltr">{formatting.formatCivilDate(template.lastGeneratedAt)}</bdi>
                      : t('recurringEntries.never')}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[template.isActive ? 'active' : 'inactive'] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {statusLabels[template.isActive ? 'active' : 'inactive'] ?? (template.isActive ? 'active' : 'inactive')}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <Link
                      href={`/c/${tenantSlug}/accounting/recurring-entries/${template.id}`}
                      className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 justify-center inline-flex items-center gap-1 p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                      aria-label={t('recurringEntries.viewTemplate', { name: template.name })}
                      title={template.name}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Eye size={16} />
                    </Link>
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
    </ListPageLayout>
  )
}

export default function RecurringEntriesPage() {
  return (
    <CompanyScopeGuard>
      <RecurringEntriesPageInner />
    </CompanyScopeGuard>
  )
}