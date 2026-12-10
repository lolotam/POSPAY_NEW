'use client'

import { useState, useCallback, useRef, use } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useRealtimeDocument } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@/components/ui/button'
import { useStaffMonths } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { Loader2, ArrowLeft, Printer } from 'lucide-react'
import Link from 'next/link'

interface SlipComponent {
  componentName: string
  componentType: string
  abbreviation: string
  amount: string
  isPayableByEmployer: boolean
  doNotIncludeInTotal: boolean
}

interface SlipDetail {
  id: string
  slipNo: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  baseSalary: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  commissionAmount: string | null
  advanceDeduction: string | null
  totalWorkingDays: number
  paymentDays: number
  status: string
  paidAt: string | null
  components: SlipComponent[]
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

export default function MySalarySlipDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('staff')
  const { full: months } = useStaffMonths()
  const { id } = use(params)
  const { tenantSlug: slug, currency } = useCompany()
  const [slip, setSlip] = useState<SlipDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const printRef = useRef<HTMLDivElement>(null)

  function handlePrint() {
    window.print()
  }

  const fetchSlip = useCallback(async () => {
    try {
      const res = await fetch(`/api/my/salary-slips/${id}`)
      if (res.ok) setSlip(await res.json())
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

  const earnings = slip.components.filter((c) => c.componentType === 'earning' && !c.doNotIncludeInTotal)
  const deductions = slip.components.filter((c) => c.componentType === 'deduction' && !c.isPayableByEmployer)
  const employerContributions = slip.components.filter((c) => c.isPayableByEmployer)

  return (
    <PermissionGuard permission="viewOwnPaySlips">
      <div className="p-6 space-y-6 max-w-3xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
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
                { label: slip.slipNo },
              ]}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={handlePrint}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 flex items-center gap-2 px-3 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
          >
            <Printer className="w-4 h-4" /> {t('mySalarySlipDetail.print')}
          </Button>
        </div>

        <div ref={printRef} className="space-y-4">
          <div className="bg-pp-surface rounded border border-pp-border p-6">
            <div className="flex flex-col sm:flex-row justify-between items-start gap-3">
              <div className="min-w-0">
                <h1 className="text-xl font-bold">
                  <bdi dir="ltr">{slip.slipNo}</bdi>
                </h1>
                <p className="text-pp-fg-soft">{slip.employeeName}</p>
                <p className="text-sm text-pp-fg-muted mt-1">
                  <bdi dir="ltr">
                    {months[slip.payrollMonth - 1]} {slip.payrollYear}
                  </bdi>
                </p>
              </div>
              <div className="text-end text-sm text-pp-fg-muted">
                <p>
                  {t('mySalarySlipDetail.workingDaysLabel')}{' '}
                  <bdi dir="ltr">
                    {slip.paymentDays}/{slip.totalWorkingDays}
                  </bdi>
                </p>
                <p>
                  {t('mySalarySlipDetail.baseSalaryLabel')}{' '}
                  {fmt(slip.baseSalary, currency)}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border bg-pp-success-soft">
                <h3 className="text-sm font-semibold text-pp-success">{t('mySalarySlipDetail.earnings')}</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <tbody className="divide-y divide-pp-border">
                    {earnings.map((c, i) => (
                      <tr key={i}>
                        <td className="px-4 py-2 text-sm">{c.componentName}</td>
                        <td className="px-4 py-2 text-sm text-end font-medium">{fmt(c.amount, currency)}</td>
                      </tr>
                    ))}
                    {slip.commissionAmount && Number(slip.commissionAmount) > 0 && (
                      <tr>
                        <td className="px-4 py-2 text-sm">{t('mySalarySlipDetail.commission')}</td>
                        <td className="px-4 py-2 text-sm text-end font-medium">{fmt(slip.commissionAmount, currency)}</td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-pp-border bg-pp-success-soft">
                      <td className="px-4 py-2 text-sm font-semibold">{t('mySalarySlipDetail.totalEarnings')}</td>
                      <td className="px-4 py-2 text-sm text-end font-bold">{fmt(slip.grossPay, currency)}</td>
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
                <table className="w-full">
                  <tbody className="divide-y divide-pp-border">
                    {deductions.map((c, i) => (
                      <tr key={i}>
                        <td className="px-4 py-2 text-sm">{c.componentName}</td>
                        <td className="px-4 py-2 text-sm text-end font-medium">{fmt(c.amount, currency)}</td>
                      </tr>
                    ))}
                    {slip.advanceDeduction && Number(slip.advanceDeduction) > 0 && (
                      <tr>
                        <td className="px-4 py-2 text-sm">{t('mySalarySlipDetail.advanceRecovery')}</td>
                        <td className="px-4 py-2 text-sm text-end font-medium">{fmt(slip.advanceDeduction, currency)}</td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-pp-border bg-pp-danger-soft">
                      <td className="px-4 py-2 text-sm font-semibold">{t('mySalarySlipDetail.totalDeductions')}</td>
                      <td className="px-4 py-2 text-sm text-end font-bold">{fmt(slip.totalDeductions, currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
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
                <table className="w-full">
                  <tbody className="divide-y divide-pp-border">
                    {employerContributions.map((c, i) => (
                      <tr key={i}>
                        <td className="px-4 py-2 text-sm">{c.componentName}</td>
                        <td className="px-4 py-2 text-sm text-end font-medium">{fmt(c.amount, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-pp-border bg-pp-accent-soft">
                      <td className="px-4 py-2 text-sm font-semibold">
                        {t('mySalarySlipDetail.totalEmployerContributions')}
                      </td>
                      <td className="px-4 py-2 text-sm text-end font-bold">{fmt(slip.totalEmployerContributions, currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex justify-between items-center gap-3">
              <span className="text-lg font-bold">{t('mySalarySlipDetail.netPay')}</span>
              <span className="text-2xl font-bold text-pp-success">{fmt(slip.netPay, currency)}</span>
            </div>
          </div>
        </div>
      </div>
    </PermissionGuard>
  )
}
