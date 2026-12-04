'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Banknote, Loader2, Search, Eye, Plus } from 'lucide-react'
import Link from 'next/link'

interface EmployeeAdvance {
  id: string
  advanceNo: string
  employeeName: string
  requestedAmount: string
  approvedAmount: string | null
  disbursedAmount: string | null
  recoveredAmount: string
  balanceAmount: string
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  disbursed: 'border border-pp-info text-pp-info',
  partially_recovered: 'border border-pp-warning text-pp-warning',
  fully_recovered: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

function statusLabel(status: string) {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export default function EmployeeAdvancesPage() {
  const { tenantSlug: slug, currency } = useCompany()
  const [statusFilter, setStatusFilter] = useState('')

  const {
    data: advances,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
  } = usePaginatedData<EmployeeAdvance>({
    endpoint: '/api/employee-advances',
    entityType: 'employee-advance',
    storageKey: 'employee-advances-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : undefined,
  })

  return (
    <PermissionGuard permission="approveAdvances">
      <div className="p-6 space-y-6">
        <Breadcrumb items={[{ label: 'HR' }, { label: 'Employee Advances' }]} />

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by employee..."
                className="w-full ps-10 pe-4 py-2 border border-pp-border-strong rounded text-sm"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 border border-pp-border-strong rounded text-sm"
            >
              <option value="">All Status</option>
              <option value="draft">Draft</option>
              <option value="pending_approval">Pending Approval</option>
              <option value="approved">Approved</option>
              <option value="disbursed">Disbursed</option>
              <option value="partially_recovered">Partially Recovered</option>
              <option value="fully_recovered">Fully Recovered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <Link
            href={`/c/${slug}/hr/employee-advances/new`}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus className="w-4 h-4" />
            New Advance
          </Link>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : advances.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Banknote className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>No employee advances found</p>
            </div>
          ) : (
            <>
              <table className="w-full">
                <thead className="table-sticky-header">
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    <th className="px-4 py-3">Advance No</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3 text-end">Requested</th>
                    <th className="px-4 py-3 text-end">Approved</th>
                    <th className="px-4 py-3 text-end">Balance</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {advances.map((adv) => (
                    <tr key={adv.id} className="hover:bg-pp-surface-2">
                      <td className="px-4 py-3 text-sm font-mono">{adv.advanceNo}</td>
                      <td className="px-4 py-3 text-sm font-medium">{adv.employeeName}</td>
                      <td className="px-4 py-3 text-sm text-end">{fmt(adv.requestedAmount, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end">{fmt(adv.approvedAmount, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end font-medium">
                        {Number(adv.balanceAmount) > 0 ? fmt(adv.balanceAmount, currency) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[adv.status] || ''}`}>
                          {statusLabel(adv.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/c/${slug}/hr/employee-advances/${adv.id}`}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-primary inline-flex items-center justify-center xl:inline-block"
                        >
                          <Eye className="w-4 h-4" />
                        </Link>
                      </td>
                    </tr>
                  ))}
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
            </>
          )}
        </div>
      </div>
    </PermissionGuard>
  )
}
