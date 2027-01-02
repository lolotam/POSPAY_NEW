'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { usePaginatedData } from '@/hooks'
import { useResolvedPermission } from '@/hooks/usePermission'
import { Pagination } from '@/components/ui/pagination'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { PayrollViewGate } from '@/components/payroll/PayrollViewGate'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { displayMoney } from '@/lib/utils/money-values'
import { Input } from '@/components/ui/input'
import { useStaffMonths, useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { FileText, Loader2, Search, Eye, Plus } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@ui-sdk/react/button'
import { primary, touchTarget } from '@/components/attendance/presentation'
import { hasPermission, type UserRole } from '@/lib/auth/roles'
import { SalonCreateSlipDialog } from '@/components/payroll/SalonCreateSlipDialog'
import type { SalonSlipCreateReceipt } from '@/components/payroll/salon-payroll-types'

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

const statusColors: Record<string, string> = {
  draft: 'bg-pp-warning-soft text-pp-warning',
  submitted: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function formatAmount(val: string | number, currency: string) {
  return displayMoney(val, currency)
}

function SalarySlipsPageInner() {
  const t = useTranslations('staff')
  const { short: months } = useStaffMonths()
  const statusLabel = useStaffStatusLabel()
  const { tenantSlug: slug, currency, businessType } = useCompany()
  const { data: session } = useSession()
  const resolvedProcess = useResolvedPermission('processPayroll')
  const canProcess = session?.user?.tenantId
    ? resolvedProcess
    : hasPermission((session?.user?.role ?? '') as UserRole, 'processPayroll')
  const canCreateSlip = businessType === 'salon' && canProcess
  const currentYear = new Date().getFullYear()
  const [yearFilter, setYearFilter] = useState(String(currentYear))
  const [monthFilter, setMonthFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [createdReceipt, setCreatedReceipt] = useState<SalonSlipCreateReceipt | null>(null)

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
    refresh,
  } = usePaginatedData<SalarySlip>({
    endpoint: '/api/salary-slips',
    entityType: 'salary-slip',
    storageKey: 'salary-slips-page-size',
    additionalParams,
  })

  async function handleCreated(receipt: SalonSlipCreateReceipt) {
    setCreatedReceipt(receipt)
    refresh()
  }

  return (
    <PermissionGuard permission="viewPayroll">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('common.breadcrumb.hr') },
            { label: t('salarySlips.title') },
          ]}
        />

        {canCreateSlip && (
          <div className="flex justify-end">
            <Button
              type="button"
              className={primary + ' inline-flex items-center gap-2'}
              onClick={() => setShowCreateDialog(true)}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              {t('salonPayroll.createSlip.newSlip')}
            </Button>
          </div>
        )}

        {createdReceipt && (
          <div role="status" className="grid gap-2 rounded border border-pp-success/40 bg-pp-success-soft p-4 text-sm text-pp-success">
            <p className="font-medium">{t('salonPayroll.createSlip.created')}</p>
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/c/${slug}/hr/payroll-runs/${createdReceipt.payrollRunId}`}
                className={touchTarget + ' inline-flex items-center justify-center rounded border border-pp-border px-3 py-2 font-medium hover:bg-pp-surface-2'}
              >
                {t('salonPayroll.createSlip.viewRun')}
              </Link>
              <Link
                href={`/c/${slug}/hr/salary-slips/${createdReceipt.id}`}
                className={touchTarget + ' inline-flex items-center justify-center rounded border border-pp-border px-3 py-2 font-medium hover:bg-pp-surface-2'}
              >
                {t('salonPayroll.createSlip.viewSlip')}
              </Link>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('salarySlips.searchPlaceholder')}
              aria-label={t('salarySlips.searchPlaceholder')}
              className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:min-h-0 w-full ps-10 pe-4 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted"
            />
          </div>
          <select
            value={yearFilter}
            aria-label={t('payrollRuns.fields.year')}
            onChange={(e) => setYearFilter(e.target.value)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
          >
            {[currentYear, currentYear - 1, currentYear - 2].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <select
            value={monthFilter}
            aria-label={t('payrollRuns.fields.month')}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
          >
            <option value="">{t('salarySlips.allMonths')}</option>
            {months.map((m, i) => (
              <option key={i + 1} value={i + 1}>{m}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            aria-label={t('salarySlips.columns.status')}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
          >
            <option value="">{t('salarySlips.allStatus')}</option>
            <option value="draft">{t('common.status.draft')}</option>
            <option value="submitted">{t('common.status.submitted')}</option>
            <option value="cancelled">{t('common.status.cancelled')}</option>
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
              <p>{t('salarySlips.empty')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('salarySlips.columns.slipNo')}</th>
                      <th className="px-4 py-3">{t('salarySlips.columns.employee')}</th>
                      <th className="px-4 py-3">{t('salarySlips.columns.period')}</th>
                      <th className="px-4 py-3 text-end">{t('salarySlips.columns.grossPay')}</th>
                      <th className="px-4 py-3 text-end">{t('salarySlips.columns.deductions')}</th>
                      <th className="px-4 py-3 text-end">{t('salarySlips.columns.netPay')}</th>
                      <th className="px-4 py-3">{t('salarySlips.columns.status')}</th>
                      <th className="px-4 py-3 w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {slips.map((slip) => (
                      <tr key={slip.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-mono">
                          <bdi dir="ltr">{slip.slipNo}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm font-medium">{slip.employeeName}</td>
                        <td className="px-4 py-3 text-sm text-pp-fg-soft">
                          <bdi dir="ltr">
                            {months[slip.payrollMonth - 1]} {slip.payrollYear}
                          </bdi>
                        </td>
                        <td className="px-4 py-3 text-sm text-end">{formatAmount(slip.grossPay, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end text-pp-danger">{formatAmount(slip.totalDeductions, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end font-medium">{formatAmount(slip.netPay, currency)}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[slip.status] || ''}`}>
                            {statusLabel(slip.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/c/${slug}/hr/salary-slips/${slip.id}`}
                            aria-label={t('salarySlips.viewSlip')}
                            title={t('salarySlips.viewSlip')}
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

        {canCreateSlip && (
          <SalonCreateSlipDialog
            open={showCreateDialog}
            onClose={() => setShowCreateDialog(false)}
            onCreated={handleCreated}
          />
        )}
      </div>
    </PermissionGuard>
  )
}

export default function SalarySlipsPage() {
  return (
    <CompanyScopeGuard>
      <PayrollViewGate><SalarySlipsPageInner /></PayrollViewGate>
    </CompanyScopeGuard>
  )
}