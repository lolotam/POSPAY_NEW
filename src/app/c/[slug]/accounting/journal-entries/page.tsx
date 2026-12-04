'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Plus, Eye, FileText } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'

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

export default function JournalEntriesPage() {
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

  if (loading && entries.length === 0 && !search) {
    return <PageLoading text="Loading journal entries..." />
  }

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Journal Entries"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search journal entries..."
      actionContent={
        <Link
          href={`/c/${tenantSlug}/accounting/journal-entries/new`}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          New Journal Entry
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
          <option value="draft">Draft</option>
          <option value="submitted">Submitted</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <div className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
          <span>From</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); setPage(1) }}
            className="border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
          />
          <span>To</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); setPage(1) }}
            className="border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
          />
        </div>
        {(statusFilter || fromDate || toDate) && (
          <button
            onClick={() => { setStatusFilter(''); setFromDate(''); setToDate(''); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-primary hover:underline"
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Journal entries</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Entry #
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Date
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Type
              </th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                Total Debit
              </th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                Total Credit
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
            {entries.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <FileText size={32} className="text-pp-fg-muted" />
                    <p>{search || statusFilter || fromDate || toDate
                      ? 'No journal entries match your filters'
                      : 'No journal entries yet. Create your first journal entry to get started.'}</p>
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
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/c/${tenantSlug}/accounting/journal-entries/${entry.id}`}
                        className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center text-sm font-medium text-pp-primary hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {entry.entryNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft whitespace-nowrap">
                      {new Date(entry.postingDate).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">
                      {entry.entryType}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {displayMoney(totalDebit, currency, { symbol: true })}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {displayMoney(totalCredit, currency, { symbol: true })}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={entry.status} size="sm" />
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      <Link
                        href={`/c/${tenantSlug}/accounting/journal-entries/${entry.id}`}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 justify-center inline-flex items-center gap-1 p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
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
