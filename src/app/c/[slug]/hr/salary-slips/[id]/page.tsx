'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, use } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useRealtimeDocument } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { CancellationReasonModal } from '@/components/modals'
import { Loader2, ArrowLeft, CheckCircle, XCircle, Printer } from 'lucide-react'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { useStaffMonths, useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import Link from 'next/link'

interface SlipComponent {
  id: string
  componentName: string
  componentType: 'earning' | 'deduction'
  abbreviation: string
  formulaUsed: string | null
  amount: string
  isStatutory: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  sortOrder: number
}

interface SalarySlipDetail {
  id: string
  slipNo: string
  employeeName: string
  payrollMonth: number
  payrollYear: number
  startDate: string
  endDate: string
  totalWorkingDays: string
  paymentDays: string
  baseSalary: string
  grossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  netPay: string
  commissionAmount: string
  advanceDeduction: string
  salaryStructureName: string | null
  status: 'draft' | 'submitted' | 'cancelled'
  cancellationReason: string | null
  components: SlipComponent[]
  employeeProfile?: { user?: { fullName: string; email: string } }
}

function fmt(val: string | number, currency: string) {
  return displayMoney(val, currency)
}

function SalarySlipDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('staff')
  const { full: months } = useStaffMonths()
  const statusLabel = useStaffStatusLabel()
  const { currency } = useCurrency()
  const { slug, id } = use(params)
  const [slip, setSlip] = useState<SalarySlipDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)

  const fetchSlip = useCallback(async () => {
    try {
      const res = await fetch(`/api/salary-slips/${id}`)
      if (res.ok) {
        const data = await res.json()
        setSlip(data)
      }
    } catch {
      toast.error(t('salarySlipDetail.messages.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useRealtimeDocument('salary-slip', id, fetchSlip)

  async function handleSubmit() {
    const res = await fetch(`/api/salary-slips/${id}/submit`, { method: 'POST' })
    if (res.ok) {
      toast.success(t('salarySlipDetail.messages.submitted'))
      fetchSlip()
    } else {
      const err = await res.json()
      toast.error(err.error || t('salarySlipDetail.messages.submitFailed'))
    }
  }

  async function handleCancel(reason: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/salary-slips/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancellationReason: reason }),
      })
      if (res.ok) {
        toast.success(t('salarySlipDetail.messages.cancelled'))
        setShowCancelModal(false)
        fetchSlip()
      } else {
        const err = await res.json()
        toast.error(err.error || t('salarySlipDetail.messages.cancelFailed'))
      }
    } catch {
      toast.error(t('salarySlipDetail.messages.cancelFailed'))
    } finally {
      setProcessing(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  if (!slip) {
    return (
      <div className="p-6 text-center text-pp-fg-muted">
        {t('salarySlipDetail.notFound')}
      </div>
    )
  }

  const earnings = slip.components.filter((c) => c.componentType === 'earning')
  const deductions = slip.components.filter((c) => c.componentType === 'deduction' && !c.isPayableByEmployer)
  const employerContributions = slip.components.filter((c) => c.isPayableByEmployer)

  return (
    <PermissionGuard permission="viewPayroll">
      <div className="p-6 space-y-6 max-w-4xl mx-auto">
        <div className="flex items-center gap-4">
          <Link
            href={`/c/${slug}/hr/salary-slips`}
            aria-label={t('common.actions.back')}
            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-pp-fg-muted hover:text-pp-fg-soft"
          >
            <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
          </Link>
          <Breadcrumb
            items={[
              { label: t('common.breadcrumb.hr') },
              { label: t('salarySlips.title'), href: `/c/${slug}/hr/salary-slips` },
              { label: slip.slipNo },
            ]}
          />
        </div>

        {/* Header */}
        <div className="bg-pp-surface rounded border border-pp-border p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold">
                <bdi dir="ltr">{slip.slipNo}</bdi>
              </h1>
              <p className="text-pp-fg-soft mt-1">{slip.employeeName}</p>
              <p className="text-sm text-pp-fg-muted mt-1">
                <bdi dir="ltr">
                  {months[slip.payrollMonth - 1]} {slip.payrollYear}
                </bdi>
                {slip.salaryStructureName && ` • ${slip.salaryStructureName}`}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <span className={`px-3 py-1 text-sm font-medium rounded-full ${
                slip.status === 'draft' ? 'bg-pp-warning-soft text-pp-warning' :
                slip.status === 'submitted' ? 'bg-pp-success-soft text-pp-success' :
                'bg-pp-danger-soft text-pp-danger'
              }`}>
                {statusLabel(slip.status)}
              </span>
            </div>
          </div>

          {slip.cancellationReason && (
            <div className="mt-4 p-3 bg-pp-danger-soft border border-pp-danger rounded text-sm text-pp-danger">
              <strong>{t('salarySlipDetail.cancelled')}</strong> {slip.cancellationReason}
            </div>
          )}
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.baseSalary')}</p>
            <p className="text-lg font-semibold mt-1">{fmt(slip.baseSalary, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.grossPay')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-success">{fmt(slip.grossPay, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.totalDeductions')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-danger">{fmt(slip.totalDeductions, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.netPay')}</p>
            <p className="text-xl font-bold mt-1">{fmt(slip.netPay, currency)}</p>
          </div>
        </div>

        {/* Working Days */}
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <span className="text-pp-fg-muted">{t('salarySlipDetail.workingDays')}</span>{' '}
              <span className="font-medium">
                <bdi dir="ltr">{slip.totalWorkingDays}</bdi>
              </span>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('salarySlipDetail.paymentDays')}</span>{' '}
              <span className="font-medium">
                <bdi dir="ltr">{slip.paymentDays}</bdi>
              </span>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('salarySlipDetail.period')}</span>{' '}
              <span className="font-medium">
                <bdi dir="ltr">
                  {t('salarySlipDetail.periodRange', { start: slip.startDate, end: slip.endDate })}
                </bdi>
              </span>
            </div>
          </div>
        </div>

        {/* Earnings */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border bg-pp-success-soft">
            <h3 className="text-sm font-semibold text-pp-success">{t('salarySlipDetail.earnings')}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                  <th className="px-4 py-2">{t('salarySlipDetail.columns.component')}</th>
                  <th className="px-4 py-2">{t('salarySlipDetail.columns.abbreviation')}</th>
                  <th className="px-4 py-2">{t('salarySlipDetail.columns.formula')}</th>
                  <th className="px-4 py-2 text-end">{t('salarySlipDetail.columns.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {earnings.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 text-sm">{c.componentName}</td>
                    <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                      <bdi dir="ltr">{c.abbreviation}</bdi>
                    </td>
                    <td className="px-4 py-2 text-sm text-pp-fg-muted font-mono">
                      {c.formulaUsed ? <bdi dir="ltr">{c.formulaUsed}</bdi> : '—'}
                    </td>
                    <td className="px-4 py-2 text-sm text-end font-medium">{fmt(c.amount, currency)}</td>
                  </tr>
                ))}
                {Number(slip.commissionAmount) > 0 && (
                  <tr className="bg-pp-info-soft">
                    <td className="px-4 py-2 text-sm">{t('salarySlipDetail.commission')}</td>
                    <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                      <bdi dir="ltr">COMM</bdi>
                    </td>
                    <td className="px-4 py-2 text-sm text-pp-fg-muted">—</td>
                    <td className="px-4 py-2 text-sm text-end font-medium">{fmt(slip.commissionAmount, currency)}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-pp-border bg-pp-success-soft font-semibold">
                  <td className="px-4 py-2 text-sm" colSpan={3}>{t('salarySlipDetail.totalEarnings')}</td>
                  <td className="px-4 py-2 text-sm text-end">{fmt(slip.grossPay, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Deductions */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border bg-pp-danger-soft">
            <h3 className="text-sm font-semibold text-pp-danger">{t('salarySlipDetail.deductions')}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                  <th className="px-4 py-2">{t('salarySlipDetail.columns.component')}</th>
                  <th className="px-4 py-2">{t('salarySlipDetail.columns.abbreviation')}</th>
                  <th className="px-4 py-2">{t('salarySlipDetail.columns.formula')}</th>
                  <th className="px-4 py-2 text-end">{t('salarySlipDetail.columns.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {deductions.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 text-sm">
                      {c.componentName}
                      {c.isStatutory && (
                        <span className="ms-1 text-xs text-pp-warning">{t('salarySlipDetail.statutory')}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                      <bdi dir="ltr">{c.abbreviation}</bdi>
                    </td>
                    <td className="px-4 py-2 text-sm text-pp-fg-muted font-mono">
                      {c.formulaUsed ? <bdi dir="ltr">{c.formulaUsed}</bdi> : '—'}
                    </td>
                    <td className="px-4 py-2 text-sm text-end font-medium text-pp-danger">{fmt(c.amount, currency)}</td>
                  </tr>
                ))}
                {Number(slip.advanceDeduction) > 0 && (
                  <tr className="bg-pp-warning-soft">
                    <td className="px-4 py-2 text-sm">{t('salarySlipDetail.advanceRecovery')}</td>
                    <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                      <bdi dir="ltr">ADV</bdi>
                    </td>
                    <td className="px-4 py-2 text-sm text-pp-fg-muted">—</td>
                    <td className="px-4 py-2 text-sm text-end font-medium text-pp-danger">{fmt(slip.advanceDeduction, currency)}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-pp-border bg-pp-danger-soft font-semibold">
                  <td className="px-4 py-2 text-sm" colSpan={3}>{t('salarySlipDetail.totalDeductions')}</td>
                  <td className="px-4 py-2 text-sm text-end text-pp-danger">{fmt(slip.totalDeductions, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Employer Contributions */}
        {employerContributions.length > 0 && (
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border bg-pp-accent-soft">
              <h3 className="text-sm font-semibold text-pp-accent-soft-fg">
                {t('salarySlipDetail.employerContributions')}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <tbody className="divide-y divide-pp-border">
                  {employerContributions.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2 text-sm">{c.componentName}</td>
                      <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{c.abbreviation}</bdi>
                      </td>
                      <td className="px-4 py-2 text-sm text-end font-medium text-pp-accent-soft-fg">{fmt(c.amount, currency)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-pp-border bg-pp-accent-soft font-semibold">
                    <td className="px-4 py-2 text-sm" colSpan={2}>{t('salarySlipDetail.totalEmployerContributions')}</td>
                    <td className="px-4 py-2 text-sm text-end text-pp-accent-soft-fg">{fmt(slip.totalEmployerContributions, currency)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Net Pay */}
        <div className="bg-pp-info-soft rounded border border-pp-info p-6 text-center">
          <p className="text-sm text-pp-info font-medium">{t('salarySlipDetail.netPayLabel')}</p>
          <p className="text-3xl font-bold text-pp-info mt-1">{fmt(slip.netPay, currency)}</p>
        </div>

        {/* Comments & Activity */}
        <DocumentCommentsAndActivity
          documentType="salary_slip"
          documentId={id}
          entityType="salary-slip"
        />

        <DetailPageActions actions={(() => {
          const a: ActionConfig[] = []
          if (slip.status === 'draft') {
            a.push({
              key: 'cancel',
              label: t('salarySlipDetail.actions.cancel'),
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              onClick: () => setShowCancelModal(true),
            })
            a.push({
              key: 'submit',
              label: t('salarySlipDetail.actions.submit'),
              icon: <CheckCircle className="w-4 h-4" />,
              variant: 'success',
              onClick: handleSubmit,
              confirmation: {
                title: t('salarySlipDetail.confirmSubmit.title'),
                message: t('salarySlipDetail.confirmSubmit.message', {
                  slipNo: slip.slipNo,
                  employeeName: slip.employeeName,
                }),
                variant: 'success',
                confirmText: t('salarySlipDetail.confirmSubmit.confirm'),
              },
            })
          }
          if (slip.status === 'submitted') {
            a.push({
              key: 'cancel',
              label: t('salarySlipDetail.actions.cancel'),
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              onClick: () => setShowCancelModal(true),
            })
            a.push({
              key: 'print',
              label: t('salarySlipDetail.actions.print'),
              icon: <Printer className="w-4 h-4" />,
              variant: 'outline',
              onClick: () => window.print(),
            })
          }
          return a
        })()} />

        <CancellationReasonModal
          isOpen={showCancelModal}
          onClose={() => setShowCancelModal(false)}
          onConfirm={handleCancel}
          title={t('salarySlipDetail.cancelModal.title')}
          itemName={t('salarySlipDetail.cancelModal.itemName', {
            slipNo: slip.slipNo,
            employeeName: slip.employeeName,
          })}
          processing={processing}
        />
      </div>
    </PermissionGuard>
  )
}

export default function SalarySlipDetailPage(props: Parameters<typeof SalarySlipDetailPageInner>[0]) {
  return (
    <CompanyScopeGuard>
      <SalarySlipDetailPageInner {...props} />
    </CompanyScopeGuard>
  )
}