'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, use } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useRealtimeDocument } from '@/hooks'
import { useResolvedPermission } from '@/hooks/usePermission'
import { hasPermission, type UserRole } from '@/lib/auth/roles'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { CancellationReasonModal } from '@/components/modals'
import { Loader2, ArrowLeft, Play, XCircle, Eye } from 'lucide-react'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { useStaffMonths, useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import Link from 'next/link'
import { PayrollPendingItems } from '@/components/leave/PayrollPendingItems'
import { touchTarget } from '@/components/attendance/presentation'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { SalonPayrollReviewPanel } from '@/components/payroll/SalonPayrollReviewPanel'

interface PayrollRunDetail {
  id: string
  runNo: string
  payrollMonth: number
  payrollYear: number
  totalEmployees: number
  totalGrossPay: string
  totalDeductions: string
  totalEmployerContributions: string
  totalNetPay: string
  totalCommissions: string
  status: string
  reviewVersion?: number | null
  branchId?: string | null
  cancellationReason: string | null
  notes: string | null
  salarySlips: Array<{
    id: string
    slipNo: string
    employeeName: string
    grossPay: string
    totalDeductions: string
    netPay: string
    status: string
    baseSalary?: string
    advanceDeduction?: string
    evidence?: unknown
  }>
}

function fmt(val: string | number, currency: string) {
  return displayMoney(val, currency)
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-warning-soft text-pp-warning',
  processing: 'bg-pp-info-soft text-pp-info',
  completed: 'bg-pp-success-soft text-pp-success',
  failed: 'bg-pp-danger-soft text-pp-danger',
  cancelled: 'bg-pp-surface-2 text-pp-fg-soft',
  submitted: 'bg-pp-success-soft text-pp-success',
}

function PayrollRunDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('staff')
  const { full: months } = useStaffMonths()
  const statusLabel = useStaffStatusLabel()
  const company = useCompanyOptional()
  const { currency: hookCurrency } = useCurrency()
  const { data: session } = useSession()
  const resolvedProcess = useResolvedPermission('processPayroll')
  const canProcess = session?.user?.tenantId
    ? resolvedProcess
    : hasPermission((session?.user?.role ?? '') as UserRole, 'processPayroll')
  const currency = company?.currency ?? hookCurrency
  const { slug, id } = use(params)
  const [run, setRun] = useState<PayrollRunDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [confirmRun, setConfirmRun] = useState<string>()
  const [showCancelModal, setShowCancelModal] = useState(false)

  const fetchRun = useCallback(async () => {
    try {
      const res = await fetch(`/api/payroll-runs/${id}`, { cache: 'no-store' })
      if (res.ok) setRun(await res.json())
    } catch {
      toast.error(t('payrollRunDetail.messages.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useRealtimeDocument('payroll-run', id, fetchRun)

  async function handleProcess() {
    const reviewVersion = run?.reviewVersion
    const res = reviewVersion !== null && reviewVersion !== undefined
      ? await fetch(`/api/payroll-runs/${id}/process`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reviewVersion }),
        })
      : await fetch(`/api/payroll-runs/${id}/process`, { method: 'POST' })
    if (res.ok) {
      toast.success(t('payrollRunDetail.messages.processed'))
      fetchRun()
    } else {
      const err = await res.json()
      toast.error(err.error || t('payrollRunDetail.messages.processFailed'))
    }
  }

  async function handleCancel(reason: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/payroll-runs/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancellationReason: reason }),
      })
      if (res.ok) {
        toast.success(t('payrollRunDetail.messages.cancelled'))
        setShowCancelModal(false)
        fetchRun()
      } else {
        const err = await res.json()
        toast.error(err.error || t('payrollRunDetail.messages.cancelFailed'))
      }
    } catch {
      toast.error(t('payrollRunDetail.messages.cancelFailed'))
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

  if (!run) {
    return <div className="p-6 text-center text-pp-fg-muted">{t('payrollRunDetail.notFound')}</div>
  }

  const reviewVersion = run.reviewVersion
  const isSalonRun = reviewVersion !== null && reviewVersion !== undefined

  return (
    <PermissionGuard permission="viewPayroll">
      <div className="p-6 space-y-6 max-w-5xl mx-auto">
        <div className="flex items-center gap-4">
          <Link
            href={`/c/${slug}/hr/payroll-runs`}
            aria-label={t('common.actions.back')}
            className={touchTarget + ' inline-flex items-center justify-center text-pp-fg-muted hover:text-pp-fg-soft'}
          >
            <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
          </Link>
          <Breadcrumb
            items={[
              { label: t('common.breadcrumb.hr') },
              { label: t('payrollRuns.title'), href: `/c/${slug}/hr/payroll-runs` },
              { label: run.runNo },
            ]}
          />
        </div>

        {/* Header */}
        <div className="bg-pp-surface rounded border border-pp-border p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold">
                <bdi dir="ltr">{run.runNo}</bdi>
              </h1>
              <p className="text-pp-fg-soft mt-1">
                <bdi dir="ltr">
                  {months[run.payrollMonth - 1]} {run.payrollYear}
                </bdi>
              </p>
              <p className="text-sm text-pp-fg-muted mt-1">
                {t('payrollRunDetail.employeeCount', {
                  count: run.totalEmployees,
                  countText: String(run.totalEmployees),
                })}
              </p>
            </div>
            <span className={`px-3 py-1 text-sm font-medium rounded-full flex-shrink-0 ${statusColors[run.status] || ''}`}>
              {statusLabel(run.status)}
            </span>
          </div>

          {run.cancellationReason && (
            <div className="mt-4 p-3 bg-pp-danger-soft border border-pp-danger rounded text-sm text-pp-danger">
              <strong>{t('payrollRunDetail.cancelled')}</strong> {run.cancellationReason}
            </div>
          )}
        </div>

        {/* Summary */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('payrollRunDetail.summary.totalGross')}</p>
            <p className="text-lg font-semibold mt-1"><bdi dir="ltr">{fmt(run.totalGrossPay, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('payrollRunDetail.summary.totalDeductions')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-danger"><bdi dir="ltr">{fmt(run.totalDeductions, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('payrollRunDetail.summary.employerContributions')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-accent-soft-fg"><bdi dir="ltr">{fmt(run.totalEmployerContributions, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('payrollRunDetail.summary.totalNetPay')}</p>
            <p className="text-lg font-bold mt-1"><bdi dir="ltr">{fmt(run.totalNetPay, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('payrollRunDetail.summary.commissions')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-primary"><bdi dir="ltr">{fmt(run.totalCommissions, currency)}</bdi></p>
          </div>
        </div>

        {/* Salary Slips Table */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border">
            <h3 className="text-sm font-semibold">{t('payrollRunDetail.salarySlips')}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="table-sticky-header">
                <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                  <th className="px-4 py-3">{t('payrollRunDetail.columns.slipNo')}</th>
                  <th className="px-4 py-3">{t('payrollRunDetail.columns.employee')}</th>
                  <th className="px-4 py-3 text-end">{t('payrollRunDetail.columns.grossPay')}</th>
                  <th className="px-4 py-3 text-end">{t('payrollRunDetail.columns.deductions')}</th>
                  <th className="px-4 py-3 text-end">{t('payrollRunDetail.columns.netPay')}</th>
                  <th className="px-4 py-3">{t('payrollRunDetail.columns.status')}</th>
                  <th className="px-4 py-3 w-16"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {(run.salarySlips || []).map((slip) => (
                  <tr key={slip.id} className="hover:bg-pp-surface-2">
                    <td className="px-4 py-3 text-sm font-mono">
                      <bdi dir="ltr">{slip.slipNo}</bdi>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium">{slip.employeeName}</td>
                    <td className="px-4 py-3 text-sm text-end"><bdi dir="ltr">{fmt(slip.grossPay, currency)}</bdi></td>
                    <td className="px-4 py-3 text-sm text-end text-pp-danger"><bdi dir="ltr">{fmt(slip.totalDeductions, currency)}</bdi></td>
                    <td className="px-4 py-3 text-sm text-end font-medium"><bdi dir="ltr">{fmt(slip.netPay, currency)}</bdi></td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[slip.status] || ''}`}>
                        {statusLabel(slip.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/c/${slug}/hr/salary-slips/${slip.id}`}
                        aria-label={t('payrollRunDetail.viewSlip')}
                        title={t('payrollRunDetail.viewSlip')}
                        className={touchTarget + ' p-1 text-pp-fg-muted hover:text-pp-primary inline-flex items-center justify-center'}
                      >
                        <Eye className="w-4 h-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {reviewVersion !== null && reviewVersion !== undefined && (
          <SalonPayrollReviewPanel
            runId={run.id}
            runNo={run.runNo}
            status={run.status}
            reviewVersion={reviewVersion}
            currency={currency}
            slips={run.salarySlips ?? []}
            onReviewed={fetchRun}
          />
        )}

        {/* Comments & Activity */}
        <DocumentCommentsAndActivity
          documentType="payroll_run"
          documentId={id}
          entityType="payroll-run"
        />

        {/* Action Bar */}
        <DetailPageActions actions={(() => {
          const a: ActionConfig[] = []
          if (run.status === 'draft' && canProcess && !isSalonRun) {
            a.push({
              key: 'cancel',
              className: touchTarget + ' xl:min-h-[44px]',
              label: t('payrollRunDetail.actions.cancel'),
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              onClick: () => setShowCancelModal(true),
            })
            a.push({
              key: 'process',
              label: t('payrollRunDetail.actions.process'),
              icon: <Play className="w-4 h-4" />,
              variant: 'success',
              className: touchTarget + ' xl:min-h-[44px]',
              onClick: () => setConfirmRun(run.id),
            })
          }
          return a
        })()} />

        {run.status === 'draft' && canProcess && !isSalonRun && confirmRun === run.id && <PayrollPendingItems key={run.id} run={run}
          onClose={() => setConfirmRun(undefined)} onConfirm={handleProcess} />}

        <CancellationReasonModal
          isOpen={showCancelModal}
          onClose={() => setShowCancelModal(false)}
          onConfirm={handleCancel}
          title={t('payrollRunDetail.cancelModal.title')}
          itemName={t('payrollRunDetail.cancelModal.itemName', { runNo: run.runNo })}
          processing={processing}
        />
      </div>
    </PermissionGuard>
  )
}

export default function PayrollRunDetailPage(props: Parameters<typeof PayrollRunDetailPageInner>[0]) {
  return (
    <CompanyScopeGuard>
      <PayrollRunDetailPageInner {...props} />
    </CompanyScopeGuard>
  )
}