'use client'

import { useState, useCallback, use } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useRealtimeDocument } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { PayslipDownloadButton } from '@/components/payroll/PayslipDownloadButton'
import { useStaffMonths } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { Loader2, ArrowLeft } from 'lucide-react'
import Link from 'next/link'

interface SlipComponent {
  componentName: string
  componentType: 'earning' | 'deduction'
  abbreviation: string
  amount: string
  isStatutory: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  sortOrder: number
}

interface SlipAdjustments {
  absenceReduction: string
  unpaidReduction: string
  overtimePay: string
}

interface SlipDetail {
  id: string
  slipNo: string
  companyName: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  startDate: string
  endDate: string
  currency: string
  totalWorkingDays: string
  paymentDays: string
  baseSalary: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  commissionAmount: string
  advanceDeduction: string
  advanceRemainingBalance: string | null
  adjustments: SlipAdjustments
  status: 'submitted'
  paidAt: string | null
  components: SlipComponent[]
}

function fmt(val: string | number | null | undefined, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

export default function MySalarySlipDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('staff')
  const locale = useLocale() === 'ar' ? 'ar' : 'en'
  const { full: months } = useStaffMonths()
  const { id } = use(params)
  const { tenantSlug: slug, currency: companyCurrency } = useCompany()
  const [slip, setSlip] = useState<SlipDetail | null>(null)
  const [loading, setLoading] = useState(true)

  const fetchSlip = useCallback(async () => {
    try {
      const res = await fetch(`/api/my/salary-slips/${id}`, { cache: 'no-store' })
      if (res.ok) {
        const data = (await res.json()) as SlipDetail
        setSlip(data)
      } else if (res.status === 404) {
        setSlip(null)
      } else {
        toast.error(t('salarySlipDetail.messages.loadFailed'))
      }
    } catch {
      toast.error(t('salarySlipDetail.messages.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useRealtimeDocument('salary-slip', id, fetchSlip)

  if (loading) {
    return <div className="flex items-center justify-center py-24"><Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" /></div>
  }
  if (!slip) {
    return <div className="p-6 text-center text-pp-fg-muted">{t('mySalarySlipDetail.notFound')}</div>
  }

  const currency = slip.currency || companyCurrency
  const earnings = slip.components.filter(
    (c) => c.componentType === 'earning' && !c.isPayableByEmployer && !c.doNotIncludeInTotal,
  )
  const deductions = slip.components.filter(
    (c) => c.componentType === 'deduction' && !c.isPayableByEmployer && !c.doNotIncludeInTotal,
  )
  const employerContributions = slip.components.filter((c) => c.isPayableByEmployer)
  const adjustments = slip.adjustments
  const hasAbsenceReduction = Number(adjustments.absenceReduction) !== 0
  const hasUnpaidReduction = Number(adjustments.unpaidReduction) !== 0
  const hasOvertimePay = Number(adjustments.overtimePay) !== 0
  const hasAdjustments = hasAbsenceReduction || hasUnpaidReduction || hasOvertimePay

  return (
    <PermissionGuard permission="viewOwnPaySlips">
      <div className="p-6 space-y-6 max-w-3xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              href={`/c/${slug}/my/salary-slips`}
              aria-label={t('common.actions.back')}
              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-pp-fg-muted hover:text-pp-fg-soft"
            >
              <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
            </Link>
            <Breadcrumb
              items={[
                { label: t('myPortal.title'), href: `/c/${slug}/my` },
                { label: t('mySalarySlips.title'), href: `/c/${slug}/my/salary-slips` },
              ]}
            />
          </div>
          <PayslipDownloadButton
            url={`/api/my/salary-slips/${slip.id}/pdf`}
            fallbackFilename={`payslip-${slip.slipNo}-${locale}.pdf`}
          />
        </div>

        <div className="bg-pp-surface rounded border border-pp-border p-6">
          <div className="flex flex-col gap-4">
            <div className="min-w-0 break-words">
              <h1 className="text-xl font-bold break-words">
                <bdi dir="ltr">{slip.slipNo}</bdi>
              </h1>
              <p className="text-pp-fg-soft mt-1 break-words">{slip.employeeName}</p>
              <p className="text-sm text-pp-fg-muted mt-2 break-words">
                <span>{t('mySalarySlipDetail.companyLabel')}</span>{' '}
                <span className="break-words">{slip.companyName}</span>
              </p>
            </div>

            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-pp-fg-muted">{t('mySalarySlipDetail.periodLabel')}</dt>
                <dd className="font-medium">
                  <bdi dir="ltr">{slip.startDate} – {slip.endDate}</bdi>
                  {' '}
                  <bdi dir="ltr">{months[slip.payrollMonth - 1]} {slip.payrollYear}</bdi>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-pp-fg-muted">{t('mySalarySlipDetail.workingDaysLabel')}</dt>
                <dd className="font-medium">
                  <bdi dir="ltr">{slip.paymentDays}/{slip.totalWorkingDays}</bdi>
                  {' · '}
                  <bdi dir="ltr">{currency}</bdi>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-pp-fg-muted">{t('mySalarySlipDetail.baseSalaryLabel')}</dt>
                <dd className="font-medium">
                  <bdi dir="ltr">{fmt(slip.baseSalary, currency)}</bdi>
                </dd>
              </div>
            </dl>
          </div>
        </div>

        {hasAdjustments && (
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              {hasAbsenceReduction && (
                <div className="min-w-0">
                  <dt className="text-pp-fg-muted break-words">{t('mySalarySlipDetail.absenceReduction')}</dt>
                  <dd className="font-medium">
                    <bdi dir="ltr">{fmt(adjustments.absenceReduction, currency)}</bdi>
                  </dd>
                </div>
              )}
              {hasUnpaidReduction && (
                <div className="min-w-0">
                  <dt className="text-pp-fg-muted break-words">{t('mySalarySlipDetail.unpaidReduction')}</dt>
                  <dd className="font-medium">
                    <bdi dir="ltr">{fmt(adjustments.unpaidReduction, currency)}</bdi>
                  </dd>
                </div>
              )}
              {hasOvertimePay && (
                <div className="min-w-0">
                  <dt className="text-pp-fg-muted break-words">{t('mySalarySlipDetail.overtimePay')}</dt>
                  <dd className="font-medium">
                    <bdi dir="ltr">{fmt(adjustments.overtimePay, currency)}</bdi>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border bg-pp-success-soft">
              <h3 className="text-sm font-semibold text-pp-success">{t('mySalarySlipDetail.earnings')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                    <th className="px-4 py-2">{t('salarySlipDetail.columns.component')}</th>
                    <th className="px-4 py-2">{t('salarySlipDetail.columns.abbreviation')}</th>
                    <th className="px-4 py-2 text-end">{t('salarySlipDetail.columns.amount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {earnings.map((c, index) => (
                    <tr key={`${c.abbreviation}-${index}`}>
                      <td className="px-4 py-2">
                        {c.componentName}
                        {c.isStatutory && (
                          <span className="ms-1 text-xs text-pp-warning">{t('mySalarySlipDetail.statutory')}</span>
                        )}
                      </td>
                      <td className="px-4 py-2 font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{c.abbreviation}</bdi>
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        <bdi dir="ltr">{fmt(c.amount, currency)}</bdi>
                      </td>
                    </tr>
                  ))}
                  {Number(slip.commissionAmount) > 0 && (
                    <tr>
                      <td className="px-4 py-2">{t('mySalarySlipDetail.commission')}</td>
                      <td className="px-4 py-2 font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{'COMM'}</bdi>
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        <bdi dir="ltr">{fmt(slip.commissionAmount, currency)}</bdi>
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-pp-border bg-pp-success-soft">
                    <td className="px-4 py-2 font-semibold" colSpan={2}>{t('mySalarySlipDetail.totalEarnings')}</td>
                    <td className="px-4 py-2 text-end font-bold">
                      <bdi dir="ltr">{fmt(slip.grossPay, currency)}</bdi>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border bg-pp-danger-soft">
              <h3 className="text-sm font-semibold text-pp-danger">{t('mySalarySlipDetail.deductions')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                    <th className="px-4 py-2">{t('salarySlipDetail.columns.component')}</th>
                    <th className="px-4 py-2">{t('salarySlipDetail.columns.abbreviation')}</th>
                    <th className="px-4 py-2 text-end">{t('salarySlipDetail.columns.amount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {deductions.map((c, index) => (
                    <tr key={`${c.abbreviation}-${index}`}>
                      <td className="px-4 py-2">
                        {c.componentName}
                        {c.isStatutory && (
                          <span className="ms-1 text-xs text-pp-warning">{t('mySalarySlipDetail.statutory')}</span>
                        )}
                      </td>
                      <td className="px-4 py-2 font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{c.abbreviation}</bdi>
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        <bdi dir="ltr">{fmt(c.amount, currency)}</bdi>
                      </td>
                    </tr>
                  ))}
                  {Number(slip.advanceDeduction) !== 0 && (
                    <tr>
                      <td className="px-4 py-2">{t('mySalarySlipDetail.advanceRecovery')}</td>
                      <td className="px-4 py-2 font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{'ADV'}</bdi>
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        <bdi dir="ltr">{fmt(slip.advanceDeduction, currency)}</bdi>
                      </td>
                    </tr>
                  )}
                  {slip.advanceRemainingBalance !== null && (
                    <tr>
                      <td className="px-4 py-2">{t('mySalarySlipDetail.advanceRemaining')}</td>
                      <td className="px-4 py-2 font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{'ADV'}</bdi>
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        <bdi dir="ltr">{fmt(slip.advanceRemainingBalance, currency)}</bdi>
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-pp-border bg-pp-danger-soft">
                    <td className="px-4 py-2 font-semibold" colSpan={2}>{t('mySalarySlipDetail.totalDeductions')}</td>
                    <td className="px-4 py-2 text-end font-bold">
                      <bdi dir="ltr">{fmt(slip.totalDeductions, currency)}</bdi>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {employerContributions.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border bg-pp-accent-soft">
                <h3 className="text-sm font-semibold text-pp-accent-soft-fg">
                  {t('mySalarySlipDetail.employerContributions')}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                      <th className="px-4 py-2">{t('salarySlipDetail.columns.component')}</th>
                      <th className="px-4 py-2">{t('salarySlipDetail.columns.abbreviation')}</th>
                      <th className="px-4 py-2 text-end">{t('salarySlipDetail.columns.amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {employerContributions.map((c, index) => (
                      <tr key={`${c.abbreviation}-${index}`}>
                        <td className="px-4 py-2">
                          {c.componentName}
                          {c.isStatutory && (
                            <span className="ms-1 text-xs text-pp-warning">{t('mySalarySlipDetail.statutory')}</span>
                          )}
                        </td>
                        <td className="px-4 py-2 font-mono text-pp-fg-muted">
                          <bdi dir="ltr">{c.abbreviation}</bdi>
                        </td>
                        <td className="px-4 py-2 text-end font-medium">
                          <bdi dir="ltr">{fmt(c.amount, currency)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-pp-border bg-pp-accent-soft">
                      <td className="px-4 py-2 font-semibold" colSpan={2}>
                        {t('mySalarySlipDetail.totalEmployerContributions')}
                      </td>
                      <td className="px-4 py-2 text-end font-bold">
                        <bdi dir="ltr">{fmt(slip.totalEmployerContributions, currency)}</bdi>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex justify-between items-center gap-3">
              <span className="text-lg font-bold">{t('mySalarySlipDetail.netPay')}</span>
              <span className="text-2xl font-bold text-pp-success">
                <bdi dir="ltr">{fmt(slip.netPay, currency)}</bdi>
              </span>
            </div>
          </div>
        </div>
      </div>
    </PermissionGuard>
  )
}
