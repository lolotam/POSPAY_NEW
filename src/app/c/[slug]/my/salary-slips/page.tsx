'use client'

import { useTranslations } from 'next-intl'
import { usePaginatedData } from '@/hooks'
import { displayMoney } from '@/lib/utils/money-values'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Pagination } from '@/components/ui/pagination'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useStaffMonths, useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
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

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

export default function MySalarySlipsPage() {
  const t = useTranslations('staff')
  const { full: months } = useStaffMonths()
  const statusLabel = useStaffStatusLabel()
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
        <Breadcrumb
          items={[
            { label: t('myPortal.title'), href: `/c/${slug}/my` },
            { label: t('mySalarySlips.title') },
          ]}
        />

        <h2 className="text-lg font-semibold">{t('mySalarySlips.title')}</h2>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : slips.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <FileText className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('mySalarySlips.empty')}</p>
              <p className="text-sm mt-1">{t('mySalarySlips.emptyHint')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('mySalarySlips.columns.slipNo')}</th>
                      <th className="px-4 py-3">{t('mySalarySlips.columns.period')}</th>
                      <th className="px-4 py-3 text-end">{t('mySalarySlips.columns.grossPay')}</th>
                      <th className="px-4 py-3 text-end">{t('mySalarySlips.columns.deductions')}</th>
                      <th className="px-4 py-3 text-end">{t('mySalarySlips.columns.netPay')}</th>
                      <th className="px-4 py-3">{t('mySalarySlips.columns.status')}</th>
                      <th className="px-4 py-3 w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {slips.map((slip) => (
                      <tr key={slip.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-mono">
                          <bdi dir="ltr">{slip.slipNo}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm">
                          <bdi dir="ltr">
                            {months[slip.payrollMonth - 1]} {slip.payrollYear}
                          </bdi>
                        </td>
                        <td className="px-4 py-3 text-sm text-end">{fmt(slip.grossPay, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end text-pp-danger">{fmt(slip.totalDeductions, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end font-semibold">{fmt(slip.netPay, currency)}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex px-2 py-0.5 text-xs font-medium rounded-full bg-pp-success-soft text-pp-success">
                            {statusLabel(slip.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/c/${slug}/my/salary-slips/${slip.id}`}
                            aria-label={t('mySalarySlips.viewSlip')}
                            title={t('mySalarySlips.viewSlip')}
                            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-primary inline-flex items-center justify-center xl:inline-block"
                          >
                            <Eye className="w-4 h-4" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
