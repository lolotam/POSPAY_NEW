'use client'

import { useState } from 'react'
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
import { Pagination, StatusBadge } from '@/components/ui'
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

const typeLabels = {
  receive: 'Receive',
  pay: 'Pay',
  internal_transfer: 'Internal Transfer',
}

const typeColors = {
  receive: 'text-pp-success bg-pp-success-soft',
  pay: 'text-pp-danger bg-pp-danger-soft',
  internal_transfer: 'text-pp-info bg-pp-info-soft',
}

export default function PaymentEntriesPage() {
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

  if (loading && entries.length === 0) {
    return <PageLoading text="Loading payment entries..." />
  }

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Payment Entries"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search entries..."
      actionContent={
        <button
          onClick={() => router.push(`/c/${tenantSlug}/accounting/payment-entries/new`)}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          New Payment Entry
        </button>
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
        <select
          value={typeFilter}
          onChange={(e) => { setTypeFilter(e.target.value); setPage(1) }}
          className="border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">All Types</option>
          <option value="receive">Receive</option>
          <option value="pay">Pay</option>
          <option value="internal_transfer">Internal Transfer</option>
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
        {(statusFilter || typeFilter || fromDate || toDate) && (
          <button
            onClick={() => { setStatusFilter(''); setTypeFilter(''); setFromDate(''); setToDate(''); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-primary hover:underline"
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Payment Entries</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Entry #</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Type</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Date</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Party</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Mode</th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Amount</th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Unallocated</th>
              <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <ArrowRightLeft size={32} className="text-pp-fg-muted" />
                    <p>No payment entries found.</p>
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
                    <td className="px-4 py-3">
                      <span className="font-medium text-pp-primary text-sm">{entry.entryNumber}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${typeColors[entry.paymentType]}`}>
                        <TypeIcon size={12} />
                        {typeLabels[entry.paymentType]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg-soft">
                      {format(new Date(entry.postingDate), 'MMM dd, yyyy')}
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg">
                      {entry.partyName || '-'}
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg-soft">
                      {entry.modeName || '-'}
                    </td>
                    <td className="px-4 py-3 text-end text-sm font-medium text-pp-fg">
                      {displayMoney(Number(entry.paidAmount), currency, { symbol: true })}
                    </td>
                    <td className="px-4 py-3 text-end text-sm text-pp-fg-soft">
                      {Number(entry.unallocatedAmount) > 0 ? displayMoney(Number(entry.unallocatedAmount), currency, { symbol: true }) : '-'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <StatusBadge status={entry.status} size="sm" />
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
