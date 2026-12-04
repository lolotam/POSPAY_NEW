'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Plus, Eye, RefreshCw } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'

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

const patternLabels: Record<string, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
}

export default function RecurringEntriesPage() {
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

  if (loading && templates.length === 0 && !search) {
    return <PageLoading text="Loading recurring entries..." />
  }

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Recurring Entries"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search recurring entries..."
      actionContent={
        <Link
          href={`/c/${tenantSlug}/accounting/recurring-entries/new`}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          New Template
        </Link>
      }
    >
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-pp-surface border-b border-pp-border">
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          className="border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        {statusFilter && (
          <button
            onClick={() => { setStatusFilter(''); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-primary hover:underline"
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Recurring journal entry templates</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Name
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Recurrence
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Next Run Date
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Last Generated
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Status
              </th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                Actions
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
                      ? 'No recurring entries match your filters'
                      : 'No recurring entries yet. Create your first template to get started.'}</p>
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
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/c/${tenantSlug}/accounting/recurring-entries/${template.id}`}
                      className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center text-sm font-medium text-pp-primary hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {template.name}
                    </Link>
                    <div className="text-xs text-pp-fg-muted capitalize">
                      {template.entryType}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                    {patternLabels[template.recurrencePattern] || template.recurrencePattern}
                  </td>
                  <td className="px-4 py-2.5 text-sm text-pp-fg-soft whitespace-nowrap">
                    {template.nextRunDate
                      ? new Date(template.nextRunDate + 'T00:00:00').toLocaleDateString()
                      : '-'}
                  </td>
                  <td className="px-4 py-2.5 text-sm text-pp-fg-soft whitespace-nowrap">
                    {template.lastGeneratedAt
                      ? new Date(template.lastGeneratedAt).toLocaleDateString()
                      : 'Never'}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={template.isActive ? 'active' : 'inactive'} size="sm" />
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <Link
                      href={`/c/${tenantSlug}/accounting/recurring-entries/${template.id}`}
                      className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 justify-center inline-flex items-center gap-1 p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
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
