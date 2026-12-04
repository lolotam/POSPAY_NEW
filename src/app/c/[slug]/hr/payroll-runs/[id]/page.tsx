'use client'

import { useState, useCallback, use } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useRealtimeDocument } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { CancellationReasonModal } from '@/components/modals'
import { Loader2, ArrowLeft, Play, XCircle, Eye } from 'lucide-react'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import Link from 'next/link'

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
  }>
}

const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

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

export default function PayrollRunDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { currency } = useCurrency()
  const { slug, id } = use(params)
  const [run, setRun] = useState<PayrollRunDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)

  const fetchRun = useCallback(async () => {
    try {
      const res = await fetch(`/api/payroll-runs/${id}`)
      if (res.ok) setRun(await res.json())
    } catch {
      toast.error('Failed to load payroll run')
    } finally {
      setLoading(false)
    }
  }, [id])

  useRealtimeDocument('payroll-run', id, fetchRun)

  async function handleProcess() {
    const res = await fetch(`/api/payroll-runs/${id}/process`, { method: 'POST' })
    if (res.ok) {
      toast.success('Payroll run processed successfully')
      fetchRun()
    } else {
      const err = await res.json()
      toast.error(err.error || 'Failed to process')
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
        toast.success('Payroll run cancelled')
        setShowCancelModal(false)
        fetchRun()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to cancel')
      }
    } catch {
      toast.error('Failed to cancel')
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
    return <div className="p-6 text-center text-pp-fg-muted">Payroll run not found</div>
  }

  return (
    <PermissionGuard permission="processPayroll">
      <div className="p-6 space-y-6 max-w-5xl mx-auto">
        <div className="flex items-center gap-4">
          <Link href={`/c/${slug}/hr/payroll-runs`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-pp-fg-muted hover:text-pp-fg-soft">
            <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
          </Link>
          <Breadcrumb items={[
            { label: 'HR' },
            { label: 'Payroll Runs', href: `/c/${slug}/hr/payroll-runs` },
            { label: run.runNo },
          ]} />
        </div>

        {/* Header */}
        <div className="bg-pp-surface rounded border border-pp-border p-6">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-2xl font-bold">{run.runNo}</h1>
              <p className="text-pp-fg-soft mt-1">{MONTHS[run.payrollMonth]} {run.payrollYear}</p>
              <p className="text-sm text-pp-fg-muted mt-1">{run.totalEmployees} employees</p>
            </div>
            <span className={`px-3 py-1 text-sm font-medium rounded-full ${statusColors[run.status] || ''}`}>
              {run.status}
            </span>
          </div>


          {run.cancellationReason && (
            <div className="mt-4 p-3 bg-pp-danger-soft border border-pp-danger rounded text-sm text-pp-danger">
              <strong>Cancelled:</strong> {run.cancellationReason}
            </div>
          )}
        </div>

        {/* Summary */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">Total Gross</p>
            <p className="text-lg font-semibold mt-1">{fmt(run.totalGrossPay, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">Total Deductions</p>
            <p className="text-lg font-semibold mt-1 text-pp-danger">{fmt(run.totalDeductions, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">Employer Contributions</p>
            <p className="text-lg font-semibold mt-1 text-pp-accent-soft-fg">{fmt(run.totalEmployerContributions, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">Total Net Pay</p>
            <p className="text-lg font-bold mt-1">{fmt(run.totalNetPay, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">Commissions</p>
            <p className="text-lg font-semibold mt-1 text-pp-primary">{fmt(run.totalCommissions, currency)}</p>
          </div>
        </div>

        {/* Salary Slips Table */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border">
            <h3 className="text-sm font-semibold">Salary Slips</h3>
          </div>
          <table className="w-full">
            <thead className="table-sticky-header">
              <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                <th className="px-4 py-3">Slip No</th>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3 text-end">Gross Pay</th>
                <th className="px-4 py-3 text-end">Deductions</th>
                <th className="px-4 py-3 text-end">Net Pay</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 w-16"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {(run.salarySlips || []).map((slip) => (
                <tr key={slip.id} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3 text-sm font-mono">{slip.slipNo}</td>
                  <td className="px-4 py-3 text-sm font-medium">{slip.employeeName}</td>
                  <td className="px-4 py-3 text-sm text-end">{fmt(slip.grossPay, currency)}</td>
                  <td className="px-4 py-3 text-sm text-end text-pp-danger">{fmt(slip.totalDeductions, currency)}</td>
                  <td className="px-4 py-3 text-sm text-end font-medium">{fmt(slip.netPay, currency)}</td>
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
        </div>

        {/* Comments & Activity */}
        <DocumentCommentsAndActivity
          documentType="payroll_run"
          documentId={id}
          entityType="payroll-run"
        />

        {/* Action Bar */}
        <DetailPageActions actions={(() => {
          const a: ActionConfig[] = []
          if (run.status === 'draft') {
            a.push({
              key: 'cancel',
              label: 'Cancel',
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              onClick: () => setShowCancelModal(true),
            })
            a.push({
              key: 'process',
              label: 'Process Payroll',
              icon: <Play className="w-4 h-4" />,
              variant: 'success',
              onClick: handleProcess,
              confirmation: {
                title: 'Process Payroll Run',
                message: `Process ${run.runNo}? This will submit all ${run.totalEmployees} draft salary slips.`,
                variant: 'success',
                confirmText: 'Process',
              },
            })
          }
          return a
        })()} />

        <CancellationReasonModal
          isOpen={showCancelModal}
          onClose={() => setShowCancelModal(false)}
          onConfirm={handleCancel}
          title="Cancel Payroll Run"
          itemName={`Payroll run ${run.runNo}`}
          processing={processing}
        />
      </div>
    </PermissionGuard>
  )
}
