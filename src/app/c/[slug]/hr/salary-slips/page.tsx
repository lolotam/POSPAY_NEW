'use client'

import { useState } from 'react'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { displayMoney } from '@/lib/utils/money-values'
import { FileText, Loader2, Search, Eye } from 'lucide-react'
import Link from 'next/link'

interface SalarySlip {
  id: string
  slipNo: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  baseSalary: string
  grossPay: string
  totalDeductions: string
  netPay: string
  status: 'draft' | 'submitted' | 'cancelled'
  createdAt: string
}

const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const statusColors: Record<string, string> = {
  draft: 'bg-pp-warning-soft text-pp-warning',
  submitted: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function formatAmount(val: string | number, currency: string) {
  return displayMoney(val, currency)
}

export default function SalarySlipsPage() {
  const { tenantSlug: slug, currency } = useCompany()
  const currentYear = new Date().getFullYear()
  const [yearFilter, setYearFilter] = useState(String(currentYear))
  const [monthFilter, setMonthFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const additionalParams: Record<string, string> = {}
  if (yearFilter) additionalParams.year = yearFilter
  if (monthFilter) additionalParams.month = monthFilter
  if (statusFilter) additionalParams.status = statusFilter

  const {
    data: slips,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
  } = usePaginatedData<SalarySlip>({
    endpoint: '/api/salary-slips',
    entityType: 'salary-slip',
    storageKey: 'salary-slips-page-size',
    additionalParams,
  })

  return (
    <PermissionGuard permission="viewPayroll">
      <div className="p-6 space-y-6">
        <Breadcrumb items={[{ label: 'HR' }, { label: 'Salary Slips' }]} />

        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by employee name..."
              className="w-full ps-10 pe-4 py-2 border border-pp-border-strong rounded text-sm"
            />
          </div>
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-3 py-2 border border-pp-border-strong rounded text-sm"
          >
            {[currentYear, currentYear - 1, currentYear - 2].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="px-3 py-2 border border-pp-border-strong rounded text-sm"
          >
            <option value="">All Months</option>
            {MONTHS.slice(1).map((m, i) => (
              <option key={i + 1} value={i + 1}>{m}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-pp-border-strong rounded text-sm"
          >
            <option value="">All Status</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : slips.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <FileText className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>No salary slips found</p>
            </div>
          ) : (
            <>
              <table className="w-full">
                <thead className="table-sticky-header">
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    <th className="px-4 py-3">Slip No</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Period</th>
                    <th className="px-4 py-3 text-end">Gross Pay</th>
                    <th className="px-4 py-3 text-end">Deductions</th>
                    <th className="px-4 py-3 text-end">Net Pay</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {slips.map((slip) => (
                    <tr key={slip.id} className="hover:bg-pp-surface-2">
                      <td className="px-4 py-3 text-sm font-mono">{slip.slipNo}</td>
                      <td className="px-4 py-3 text-sm font-medium">{slip.employeeName}</td>
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        {MONTHS[slip.payrollMonth]} {slip.payrollYear}
                      </td>
                      <td className="px-4 py-3 text-sm text-end">{formatAmount(slip.grossPay, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end text-pp-danger">{formatAmount(slip.totalDeductions, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end font-medium">{formatAmount(slip.netPay, currency)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[slip.status] || ''}`}>
                          {slip.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/c/${slug}/hr/salary-slips/${slip.id}`}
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
