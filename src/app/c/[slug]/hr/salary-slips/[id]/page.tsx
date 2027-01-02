'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useRef, use } from 'react'
import { useSession } from 'next-auth/react'
import { useLocale, useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useRealtimeDocument } from '@/hooks'
import { useResolvedPermission } from '@/hooks/usePermission'
import { hasPermission, type UserRole } from '@/lib/auth/roles'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { PayrollViewGate } from '@/components/payroll/PayrollViewGate'
import { Breadcrumb } from '@/components/ui/page-header'
import { CancellationReasonModal } from '@/components/modals'
import { Loader2, ArrowLeft, CheckCircle, XCircle, Download } from 'lucide-react'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import {
  downloadPayslipPdf,
  type PayslipPdfErrorMessageKey,
} from '@/components/payroll/PayslipDownloadButton'
import { useStaffMonths, useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { readSlipAdjustments, selectPayslipTableComponents } from '@/lib/payroll/payslip-selection'
import { PayrollPendingItems } from '@/components/leave/PayrollPendingItems'
import { touchTarget } from '@/components/attendance/presentation'
import type { Submission } from '@/components/attendance/submission'
import {
  parseSalonPostingOutcome,
  salonPayrollErrorKey,
  type SalonPayrollErrorKey,
} from '@/components/payroll/salon-payroll-types'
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
  evidence?: unknown
  paidAt?: string | null
  paymentReference?: string | null
  paymentMethod?: string | null
  payrollRunId?: string | null
  payrollRun?: {
    id: string
    runNo: string
    status: string
    reviewVersion: number | null
    totalEmployees: number
    posting: unknown
  } | null
}

interface SalonSlipRetry {
  kind: 'submit' | 'cancel'
  signature: string
  request: Submission
}

function readErrorCode(data: unknown): unknown {
  if (typeof data === 'object' && data !== null && 'code' in data) {
    return (data as { code?: unknown }).code
  }
  return undefined
}

function fmt(val: string | number, currency: string) {
  return displayMoney(val, currency)
}

function SalarySlipDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('staff')
  const locale = useLocale() === 'ar' ? 'ar' : 'en'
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
  const [slip, setSlip] = useState<SalarySlipDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showSubmitModal, setShowSubmitModal] = useState(false)
  type MessageKey = Parameters<typeof t>[0]
  const salonKeysRef = useRef<Partial<Record<'submit' | 'cancel', { signature: string; key: string }>>>({})
  const [salonError, setSalonError] = useState<SalonPayrollErrorKey | null>(null)
  const [salonNotice, setSalonNotice] = useState<MessageKey | null>(null)
  const [salonRetry, setSalonRetry] = useState<SalonSlipRetry | null>(null)
  const [pdfDownloading, setPdfDownloading] = useState(false)
  const [pdfError, setPdfError] = useState<PayslipPdfErrorMessageKey | null>(null)

  const fetchSlip = useCallback(async () => {
    try {
      const res = await fetch(`/api/salary-slips/${id}`, { cache: 'no-store' })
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

  function salonKey(kind: 'submit' | 'cancel', signature: string): string {
    const current = salonKeysRef.current[kind]
    if (current && current.signature === signature) return current.key
    const key = crypto.randomUUID()
    salonKeysRef.current = { ...salonKeysRef.current, [kind]: { signature, key } }
    return key
  }

  function clearSalonKey(kind: 'submit' | 'cancel', signature: string) {
    const current = salonKeysRef.current[kind]
    if (!current || current.signature !== signature) return
    const next = { ...salonKeysRef.current }
    delete next[kind]
    salonKeysRef.current = next
  }

  async function sendSalonSlipAction(pending: SalonSlipRetry) {
    if (processing) return
    setProcessing(true)
    setSalonError(null)
    setSalonNotice(null)
    setSalonRetry(null)
    try {
      let response: Response
      try {
        response = await fetch(`/api/salary-slips/${id}/${pending.kind}`, {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': pending.request.key,
          },
          body: pending.request.body,
        })
      } catch {
        setSalonRetry(pending)
        setSalonError('GENERIC')
        return
      }

      let data: unknown = null
      try {
        data = await response.json()
      } catch {
        data = null
      }

      if (response.status >= 500) {
        setSalonRetry(pending)
        setSalonError(salonPayrollErrorKey(readErrorCode(data), response.status))
        return
      }

      if (!response.ok) {
        const error = salonPayrollErrorKey(readErrorCode(data), response.status)
        clearSalonKey(pending.kind, pending.signature)
        setSalonError(error)
        if (error === 'PAYROLL_REVIEW_CHANGED' || error === 'PAYROLL_REVIEW_VERSION_MISMATCH') {
          await fetchSlip()
          setSalonNotice('salonPayroll.feedback.reviewChangedRefresh')
        }
        return
      }

      clearSalonKey(pending.kind, pending.signature)
      toast.success(
        t(
          pending.kind === 'submit'
            ? 'salarySlipDetail.messages.submitted'
            : 'salarySlipDetail.messages.cancelled',
        ),
      )
      await fetchSlip()
    } finally {
      setProcessing(false)
    }
  }

  async function handleSalonSubmit() {
    const version = slip?.payrollRun?.reviewVersion
    if (version === null || version === undefined) return
    const signature = String(version)
    const pending: SalonSlipRetry = {
      kind: 'submit',
      signature,
      request: {
        key: salonKey('submit', signature),
        body: JSON.stringify({ reviewVersion: version }),
      },
    }
    await sendSalonSlipAction(pending)
  }

  async function handleSalonCancel(reason: string) {
    const version = slip?.payrollRun?.reviewVersion
    if (version === null || version === undefined) return
    const trimmedReason = reason.trim()
    if (!trimmedReason) return
    const signature = `${version}|${trimmedReason}`
    const pending: SalonSlipRetry = {
      kind: 'cancel',
      signature,
      request: {
        key: salonKey('cancel', signature),
        body: JSON.stringify({ reviewVersion: version, cancellationReason: trimmedReason }),
      },
    }
    await sendSalonSlipAction(pending)
    setShowCancelModal(false)
  }

  function handleSalonRetry() {
    if (!salonRetry || processing) return
    void sendSalonSlipAction(salonRetry)
  }

  async function handleDownloadPdf() {
    if (pdfDownloading || !slip) return
    setPdfDownloading(true)
    setPdfError(null)
    try {
      const error = await downloadPayslipPdf({
        url: `/api/salary-slips/${slip.id}/pdf`,
        locale,
        fallbackFilename: `payslip-${slip.slipNo}-${locale}.pdf`,
      })
      setPdfError(error)
    } finally {
      setPdfDownloading(false)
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

  const { earnings, deductions, employerContributions } = selectPayslipTableComponents(slip.components)
  const adjustments = readSlipAdjustments(slip.evidence)
  const hasAbsenceReduction = Number(adjustments.absenceReduction) !== 0
  const hasUnpaidReduction = Number(adjustments.unpaidReduction) !== 0
  const hasOvertimePay = Number(adjustments.overtimePay) !== 0
  const hasAdjustments = hasAbsenceReduction || hasUnpaidReduction || hasOvertimePay
  const isSalonSlip = slip.evidence != null && slip.payrollRun != null && slip.payrollRun.reviewVersion !== null
  const isPaidSlip = slip.paidAt != null || slip.paymentReference != null || slip.paymentMethod != null
  const isMultiMember = isSalonSlip && (slip.payrollRun?.totalEmployees ?? 0) > 1
  const isSingleMember = isSalonSlip && slip.payrollRun?.totalEmployees === 1
  const salonPosting = isSalonSlip ? parseSalonPostingOutcome(slip.payrollRun?.posting) : null
  const pendingRun = slip.payrollRun
    ? {
        id: slip.payrollRun.id,
        runNo: slip.payrollRun.runNo,
        totalEmployees: slip.payrollRun.totalEmployees,
      }
    : null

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

        {isMultiMember && slip.payrollRun && (
          <div
            role="status"
            className="rounded border border-pp-info/40 bg-pp-info-soft p-4 text-sm text-pp-info break-words"
          >
            <p>{t('salonPayroll.feedback.multiMemberBanner')}</p>
            <Link
              href={`/c/${slug}/hr/payroll-runs/${slip.payrollRun.id}`}
              className={
                touchTarget +
                ' mt-3 inline-flex items-center justify-center rounded border border-pp-info px-3 text-sm font-medium'
              }
            >
              {t('salonPayroll.feedback.openParentRun')}
            </Link>
          </div>
        )}

        {salonError && (
          <div
            role="alert"
            className="grid gap-2 rounded border border-pp-danger bg-pp-danger-soft p-4 text-sm text-pp-danger break-words"
          >
            <p className="font-semibold">{t('salonPayroll.feedback.rollbackNotice')}</p>
            <p>{t(`salonPayroll.errors.${salonError}` as MessageKey)}</p>
            {salonRetry && (
              <button
                type="button"
                disabled={processing}
                onClick={handleSalonRetry}
                className={
                  touchTarget +
                  ' inline-flex w-fit items-center justify-center rounded border border-pp-danger px-3 font-medium disabled:opacity-60'
                }
              >
                {t('salonPayroll.feedback.retryAction')}
              </button>
            )}
          </div>
        )}

        {salonNotice && (
          <p
            role="status"
            className="rounded border border-pp-info/40 bg-pp-info-soft p-3 text-sm text-pp-info break-words"
          >
            {t(salonNotice)}
          </p>
        )}

        {pdfError && (
          <div
            role="alert"
            className="grid gap-2 rounded border border-pp-danger bg-pp-danger-soft p-4 text-sm text-pp-danger break-words"
          >
            <p>{t(pdfError)}</p>
            <button
              type="button"
              disabled={pdfDownloading}
              onClick={handleDownloadPdf}
              className={
                touchTarget +
                ' inline-flex w-fit items-center justify-center rounded border border-pp-danger px-3 font-medium disabled:opacity-60'
              }
            >
              {t('payslipPdf.retryDownload')}
            </button>
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.baseSalary')}</p>
            <p className="text-lg font-semibold mt-1"><bdi dir="ltr">{fmt(slip.baseSalary, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.grossPay')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-success"><bdi dir="ltr">{fmt(slip.grossPay, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.totalDeductions')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-danger"><bdi dir="ltr">{fmt(slip.totalDeductions, currency)}</bdi></p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('salarySlipDetail.summary.netPay')}</p>
            <p className="text-xl font-bold mt-1"><bdi dir="ltr">{fmt(slip.netPay, currency)}</bdi></p>
          </div>
        </div>

        {/* Salon adjustments (payroll corrections §4.2): the frozen
            absence/unpaid/overtime values of the slip's evidence, gated
            per-row on non-zero exactly like the employee view and the PDF.
            Legacy slips without evidence and all-zero evidence show nothing. */}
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
            <table className="w-full text-xs sm:text-sm">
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
                    <td className="px-4 py-2 text-sm text-end font-medium"><bdi dir="ltr">{fmt(c.amount, currency)}</bdi></td>
                  </tr>
                ))}
                {Number(slip.commissionAmount) > 0 && (
                  <tr className="bg-pp-info-soft">
                    <td className="px-4 py-2 text-sm">{t('salarySlipDetail.commission')}</td>
                    <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                      <bdi dir="ltr">COMM</bdi>
                    </td>
                    <td className="px-4 py-2 text-sm text-pp-fg-muted">—</td>
                    <td className="px-4 py-2 text-sm text-end font-medium"><bdi dir="ltr">{fmt(slip.commissionAmount, currency)}</bdi></td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-pp-border bg-pp-success-soft font-semibold">
                  <td className="px-4 py-2 text-sm" colSpan={3}>{t('salarySlipDetail.totalEarnings')}</td>
                  <td className="px-4 py-2 text-sm text-end"><bdi dir="ltr">{fmt(slip.grossPay, currency)}</bdi></td>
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
            <table className="w-full text-xs sm:text-sm">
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
                    <td className="px-4 py-2 text-sm text-end font-medium text-pp-danger"><bdi dir="ltr">{fmt(c.amount, currency)}</bdi></td>
                  </tr>
                ))}
                {Number(slip.advanceDeduction) > 0 && (
                  <tr className="bg-pp-warning-soft">
                    <td className="px-4 py-2 text-sm">{t('salarySlipDetail.advanceRecovery')}</td>
                    <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                      <bdi dir="ltr">ADV</bdi>
                    </td>
                    <td className="px-4 py-2 text-sm text-pp-fg-muted">—</td>
                    <td className="px-4 py-2 text-sm text-end font-medium text-pp-danger"><bdi dir="ltr">{fmt(slip.advanceDeduction, currency)}</bdi></td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-pp-border bg-pp-danger-soft font-semibold">
                  <td className="px-4 py-2 text-sm" colSpan={3}>{t('salarySlipDetail.totalDeductions')}</td>
                  <td className="px-4 py-2 text-sm text-end text-pp-danger"><bdi dir="ltr">{fmt(slip.totalDeductions, currency)}</bdi></td>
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
              <table className="w-full text-xs sm:text-sm">
                <tbody className="divide-y divide-pp-border">
                  {employerContributions.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2 text-sm">{c.componentName}</td>
                      <td className="px-4 py-2 text-sm font-mono text-pp-fg-muted">
                        <bdi dir="ltr">{c.abbreviation}</bdi>
                      </td>
                      <td className="px-4 py-2 text-sm text-end font-medium text-pp-accent-soft-fg"><bdi dir="ltr">{fmt(c.amount, currency)}</bdi></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-pp-border bg-pp-accent-soft font-semibold">
                    <td className="px-4 py-2 text-sm" colSpan={2}>{t('salarySlipDetail.totalEmployerContributions')}</td>
                    <td className="px-4 py-2 text-sm text-end text-pp-accent-soft-fg"><bdi dir="ltr">{fmt(slip.totalEmployerContributions, currency)}</bdi></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Net Pay */}
        <div className="bg-pp-info-soft rounded border border-pp-info p-6 text-center">
          <p className="text-sm text-pp-info font-medium">{t('salarySlipDetail.netPayLabel')}</p>
          <p className="text-3xl font-bold text-pp-info mt-1"><bdi dir="ltr">{fmt(slip.netPay, currency)}</bdi></p>
        </div>

        {salonPosting && (
          <section
            aria-label={t('salonPayroll.posting.title')}
            className="min-w-0 rounded border border-pp-border bg-pp-surface p-4 break-words"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-sm font-semibold">{t('salonPayroll.posting.title')}</h3>
              {salonPosting.reversal && (
                <span className="inline-flex rounded-full bg-pp-warning-soft px-2 py-0.5 text-xs font-medium text-pp-warning">
                  {t('salonPayroll.posting.reversedTitle')}
                </span>
              )}
            </div>
            <p className="mt-2 text-sm font-medium">
              {salonPosting.outcome === 'posted'
                ? t('salonPayroll.posting.outcomePosted')
                : salonPosting.outcome === 'skipped_auto_post_off'
                  ? t('salonPayroll.posting.outcomeAutoPostOff')
                  : t('salonPayroll.posting.outcomeZeroAccrual')}
            </p>
            <dl className="mt-3 grid min-w-0 grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs text-pp-fg-muted">{t('salonPayroll.posting.processingDay')}</dt>
                <dd className="font-medium">
                  <bdi dir="ltr">{salonPosting.processingDay}</bdi>
                </dd>
              </div>
              {salonPosting.outcome === 'posted' && salonPosting.voucher && (
                <div className="min-w-0">
                  <dt className="text-xs text-pp-fg-muted">{t('salonPayroll.posting.voucherNumber')}</dt>
                  <dd className="font-medium">
                    <bdi dir="ltr">{salonPosting.voucher.number}</bdi>
                  </dd>
                </div>
              )}
              {salonPosting.outcome === 'skipped_auto_post_off' && salonPosting.reason !== null && (
                <div className="min-w-0">
                  <dt className="text-xs text-pp-fg-muted">{t('salonPayroll.posting.autoPostOffReason')}</dt>
                  <dd className="font-medium">
                    {t('salonPayroll.posting.outcomeAutoPostOff')}
                  </dd>
                </div>
              )}
              {salonPosting.outcome === 'zero_accrual' && salonPosting.reason !== null && (
                <div className="min-w-0">
                  <dt className="text-xs text-pp-fg-muted">{t('salonPayroll.posting.zeroAccrualReason')}</dt>
                  <dd className="font-medium">
                    {t('salonPayroll.posting.outcomeZeroAccrual')}
                  </dd>
                </div>
              )}
              {salonPosting.reversal && (
                <div className="min-w-0">
                  <dt className="text-xs text-pp-fg-muted">{t('salonPayroll.posting.reversedEntriesCount')}</dt>
                  <dd className="font-medium">
                    <bdi dir="ltr">{String(salonPosting.reversal.entryIds.length)}</bdi>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {/* Comments & Activity */}
        <DocumentCommentsAndActivity
          documentType="salary_slip"
          documentId={id}
          entityType="salary-slip"
        />

        <DetailPageActions actions={(() => {
          const a: ActionConfig[] = []
          if (!isSalonSlip) {
            if (slip.status === 'draft') {
              a.push({
                key: 'cancel',
                className: touchTarget + ' xl:min-h-[44px]',
                label: t('salarySlipDetail.actions.cancel'),
                icon: <XCircle className="w-4 h-4" aria-hidden="true" />,
                variant: 'danger',
                position: 'left',
                disabled: processing,
                onClick: () => setShowCancelModal(true),
              })
              a.push({
                key: 'submit',
                className: touchTarget + ' xl:min-h-[44px]',
                label: t('salarySlipDetail.actions.submit'),
                icon: <CheckCircle className="w-4 h-4" aria-hidden="true" />,
                variant: 'success',
                disabled: processing,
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
                className: touchTarget + ' xl:min-h-[44px]',
                label: t('salarySlipDetail.actions.cancel'),
                icon: <XCircle className="w-4 h-4" aria-hidden="true" />,
                variant: 'danger',
                position: 'left',
                disabled: processing,
                onClick: () => setShowCancelModal(true),
              })
              a.push({
                key: 'downloadPdf',
                className: touchTarget + ' xl:min-h-[44px]',
                label: pdfDownloading ? t('payslipPdf.downloadingPdf') : t('payslipPdf.downloadPdf'),
                icon: <Download className="w-4 h-4" aria-hidden="true" />,
                variant: 'outline',
                loading: pdfDownloading,
                onClick: handleDownloadPdf,
              })
            }
            return a
          }
          if (slip.status === 'draft' && canProcess && isSingleMember) {
            a.push({
              key: 'cancel',
              className: touchTarget + ' xl:min-h-[44px]',
              label: t('salarySlipDetail.actions.cancel'),
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              disabled: processing,
              onClick: () => {
                setSalonError(null)
                setSalonNotice(null)
                setShowCancelModal(true)
              },
            })
            a.push({
              key: 'submit',
              className: touchTarget + ' xl:min-h-[44px]',
              label: t('salarySlipDetail.actions.submit'),
              icon: <CheckCircle className="w-4 h-4" />,
              variant: 'success',
              disabled: processing,
              onClick: () => {
                setSalonError(null)
                setSalonNotice(null)
                setShowSubmitModal(true)
              },
            })
          }
          if (slip.status === 'submitted' && canProcess && !isPaidSlip && isSingleMember) {
            a.push({
              key: 'cancel',
              className: touchTarget + ' xl:min-h-[44px]',
              label: t('salarySlipDetail.actions.cancel'),
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              disabled: processing,
              onClick: () => {
                setSalonError(null)
                setSalonNotice(null)
                setShowCancelModal(true)
              },
            })
          }
          if (slip.status === 'submitted') {
            a.push({
              key: 'downloadPdf',
              className: touchTarget + ' xl:min-h-[44px]',
              label: pdfDownloading ? t('payslipPdf.downloadingPdf') : t('payslipPdf.downloadPdf'),
              icon: <Download className="w-4 h-4" aria-hidden="true" />,
              variant: 'outline',
              loading: pdfDownloading,
              onClick: handleDownloadPdf,
            })
          }
          return a
        })()} />

        {isSingleMember && pendingRun && slip.status === 'draft' && canProcess && showSubmitModal && (
          <PayrollPendingItems
            key={pendingRun.id}
            run={pendingRun}
            onClose={() => setShowSubmitModal(false)}
            onConfirm={handleSalonSubmit}
          />
        )}

        <CancellationReasonModal
          isOpen={showCancelModal}
          onClose={() => setShowCancelModal(false)}
          onConfirm={isSalonSlip ? handleSalonCancel : handleCancel}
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
      <PayrollViewGate><SalarySlipDetailPageInner {...props} /></PayrollViewGate>
    </CompanyScopeGuard>
  )
}