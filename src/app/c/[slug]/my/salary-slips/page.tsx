'use client'

import { usePaginatedData } from '@/hooks'
import { displayMoney } from '@/lib/utils/money-values'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Pagination } from '@/components/ui/pagination'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Loader2, FileText, Eye } from 'lucide-react'
import Link from 'next/link'

interface MySalarySlip {
  id: string
  slipNo: string
  payrollMonth: number
  payrollYear: number
  grossPay: string
  totalDeductions: string
  netPay: string
  status: string
  paidAt: string | null
}

const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

export default function MySalarySlipsPage() {
  const { tenantSlug: slug, currency } = useCompany()

  const {
    data: slips,
    pagination,
    loading,
    setPage,
    setPageSize,
  } = usePaginatedData<MySalarySlip>({
    endpoint: '/api/my/salary-slips',
    entityType: 'salary-slip',
    storageKey: 'my-salary-slips-page-size',
  })

  return (
    <PermissionGuard permission="viewOwnPaySlips">
      <div className="p-6 space-y-6">
        <Breadcrumb items={[
          { label: 'My Portal', href: `/c/${slug}/my` },
          { label: 'Salary Slips' },
        ]} />

        <h2 className="text-lg font-semibold">My Salary Slips</h2>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : slips.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <FileText className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>No salary slips found</p>
              <p className="text-sm mt-1">Your salary slips will appear here once submitted</p>
            </div>
          ) : (
            <>
              <table className="w-full">
                <thead className="table-sticky-header">
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    <th className="px-4 py-3">Slip No</th>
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
                      <td className="px-4 py-3 text-sm">{MONTHS[slip.payrollMonth]} {slip.payrollYear}</td>
                      <td className="px-4 py-3 text-sm text-end">{fmt(slip.grossPay, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end text-pp-danger">{fmt(slip.totalDeductions, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end font-semibold">{fmt(slip.netPay, currency)}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex px-2 py-0.5 text-xs font-medium rounded-full bg-pp-success-soft text-pp-success">
                          {slip.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/c/${slug}/my/salary-slips/${slip.id}`}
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
