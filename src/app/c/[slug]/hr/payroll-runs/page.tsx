'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { usePaginatedData } from '@/hooks'
import { useResolvedPermission } from '@/hooks/usePermission'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormField, FormInput, FormLabel, FormSelect } from '@/components/ui/form-elements'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { PayrollViewGate } from '@/components/payroll/PayrollViewGate'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@/components/ui/button'
import { useStaffMonths, useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { hasPermission, type UserRole } from '@/lib/auth/roles'
import { SalonCreateRunDialog } from '@/components/payroll/SalonCreateRunDialog'
import {
  SALON_EXCLUSION_KEYS,
  type SalonPayrollRunReceipt,
} from '@/components/payroll/salon-payroll-types'
import { touchTarget } from '@/components/attendance/presentation'
import { Play, Loader2, Eye, Plus } from 'lucide-react'
import Link from 'next/link'

interface PayrollRun {
  id: string
  runNo: string
  payrollMonth: number
  payrollYear: number
  totalEmployees: number
  totalGrossPay: string
  totalNetPay: string
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-warning-soft text-pp-warning',
  processing: 'bg-pp-info-soft text-pp-info',
  completed: 'bg-pp-success-soft text-pp-success',
  failed: 'bg-pp-danger-soft text-pp-danger',
  cancelled: 'bg-pp-surface-2 text-pp-fg-soft',
}

function fmt(val: string | number, currency: string) {
  return displayMoney(val, currency)
}

function PayrollRunsPageInner() {
  const t = useTranslations('staff')
  const { short: months } = useStaffMonths()
  const statusLabel = useStaffStatusLabel()
  const { tenantSlug: slug, currency, businessType } = useCompany()
  const { data: session } = useSession()
  const resolvedProcess = useResolvedPermission('processPayroll')
  const canProcess = session?.user?.tenantId
    ? resolvedProcess
    : hasPermission((session?.user?.role ?? '') as UserRole, 'processPayroll')
  const currentYear = new Date().getFullYear()
  const currentMonth = new Date().getMonth() + 1

  const [showCreateModal, setShowCreateModal] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createdReceipt, setCreatedReceipt] = useState<SalonPayrollRunReceipt | null>(null)
  const [createForm, setCreateForm] = useState({
    payrollMonth: currentMonth,
    payrollYear: currentYear,
    totalWorkingDays: 30,
  })

  const {
    data: runs,
    pagination,
    loading,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<PayrollRun>({
    endpoint: '/api/payroll-runs',
    entityType: 'payroll-run',
    storageKey: 'payroll-runs-page-size',
  })

  async function handleSalonCreated(receipt: SalonPayrollRunReceipt) {
    setCreatedReceipt(receipt)
    refresh()
    toast.success(t('salonPayroll.createRun.created'))
  }

  async function handleCreate() {
    setCreating(true)
    try {
      const res = await fetch('/api/payroll-runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createForm),
      })
      if (res.ok) {
        toast.success(t('payrollRuns.messages.created'))
        const created: { warnings?: string[] } = await res.json()
        for (const warning of created.warnings ?? []) toast.warning(warning)
        setShowCreateModal(false)
        refresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('payrollRuns.messages.createFailed'))
      }
    } catch {
      toast.error(t('payrollRuns.messages.createRunFailed'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <PermissionGuard permission="viewPayroll">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('common.breadcrumb.hr') },
            { label: t('payrollRuns.title') },
          ]}
        />

        {createdReceipt && createdReceipt.exclusionCodes.length > 0 && (
          <div role="status" className="grid gap-2 rounded border border-pp-warning/40 bg-pp-warning-soft p-4 text-sm text-pp-warning">
            <p className="font-medium">{t('salonPayroll.createRun.exclusionsNotice')}</p>
            <ul className="list-disc ps-5">
              {createdReceipt.exclusionCodes.map((code, index) => {
                const key = SALON_EXCLUSION_KEYS[code as keyof typeof SALON_EXCLUSION_KEYS]
                return (
                  <li key={`${code}-${index}`}>
                    {key ? t(`salonPayroll.exclusions.${key}` as Parameters<typeof t>[0]) : code}
                  </li>
                )
              })}
            </ul>
            <Link
              href={`/c/${slug}/hr/payroll-runs/${createdReceipt.id}`}
              className={touchTarget + ' inline-flex w-fit items-center justify-center rounded border border-pp-border px-3 py-2 font-medium text-pp-fg hover:bg-pp-surface-2'}
            >
              {t('salonPayroll.createRun.openRun')}
            </Link>
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold">{t('payrollRuns.title')}</h2>
          {canProcess && (
            <Button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="h-auto min-h-[44px] min-w-[44px] flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
            >
              <Plus className="w-4 h-4" />
              {t('payrollRuns.newRun')}
            </Button>
          )}
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : runs.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Play className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('payrollRuns.empty')}</p>
              <p className="text-sm mt-1">{t('payrollRuns.emptyHint')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('payrollRuns.columns.runNo')}</th>
                      <th className="px-4 py-3">{t('payrollRuns.columns.period')}</th>
                      <th className="px-4 py-3 text-end">{t('payrollRuns.columns.employees')}</th>
                      <th className="px-4 py-3 text-end">{t('payrollRuns.columns.totalGross')}</th>
                      <th className="px-4 py-3 text-end">{t('payrollRuns.columns.totalNet')}</th>
                      <th className="px-4 py-3">{t('payrollRuns.columns.status')}</th>
                      <th className="px-4 py-3 w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {runs.map((run) => (
                      <tr key={run.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-mono">
                          <bdi dir="ltr">{run.runNo}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm">
                          <bdi dir="ltr">
                            {months[run.payrollMonth - 1]} {run.payrollYear}
                          </bdi>
                        </td>
                        <td className="px-4 py-3 text-sm text-end">{run.totalEmployees}</td>
                        <td className="px-4 py-3 text-sm text-end"><bdi dir="ltr">{fmt(run.totalGrossPay, currency)}</bdi></td>
                        <td className="px-4 py-3 text-sm text-end font-medium"><bdi dir="ltr">{fmt(run.totalNetPay, currency)}</bdi></td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[run.status] || ''}`}>
                            {statusLabel(run.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/c/${slug}/hr/payroll-runs/${run.id}`}
                            aria-label={t('payrollRuns.viewRun')}
                            title={t('payrollRuns.viewRun')}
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

        {canProcess && (businessType === 'salon' ? (
          <SalonCreateRunDialog
            open={showCreateModal}
            onClose={() => setShowCreateModal(false)}
            onCreated={handleSalonCreated}
          />
        ) : (
        <Modal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          title={t('payrollRuns.createTitle')}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <FormField>
                <FormLabel required>{t('payrollRuns.fields.month')}</FormLabel>
                <FormSelect
                  value={createForm.payrollMonth}
                  onChange={(e) => setCreateForm((p) => ({ ...p, payrollMonth: parseInt(e.target.value) }))}
                >
                  {months.map((m, i) => (
                    <option key={i + 1} value={i + 1}>{m}</option>
                  ))}
                </FormSelect>
              </FormField>
              <FormField>
                <FormLabel required>{t('payrollRuns.fields.year')}</FormLabel>
                <FormInput
                  type="number"
                  value={createForm.payrollYear}
                  onChange={(e) => setCreateForm((p) => ({ ...p, payrollYear: parseInt(e.target.value) }))}
                />
              </FormField>
            </div>
            <FormField>
              <FormLabel>{t('payrollRuns.fields.totalWorkingDays')}</FormLabel>
              <FormInput
                type="number"
                value={createForm.totalWorkingDays}
                onChange={(e) => setCreateForm((p) => ({ ...p, totalWorkingDays: parseInt(e.target.value) }))}
              />
            </FormField>
            <p className="text-sm text-pp-fg-muted">
              {t('payrollRuns.generateHint')}
            </p>
          </div>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCreateModal(false)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
            >
              {t('common.actions.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleCreate}
              disabled={creating}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {creating && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('payrollRuns.createAndGenerate')}
            </Button>
          </ModalFooter>
        </Modal>
        ))}
      </div>
    </PermissionGuard>
  )
}

export default function PayrollRunsPage() {
  return (
    <CompanyScopeGuard>
      <PayrollViewGate><PayrollRunsPageInner /></PayrollViewGate>
    </CompanyScopeGuard>
  )
}