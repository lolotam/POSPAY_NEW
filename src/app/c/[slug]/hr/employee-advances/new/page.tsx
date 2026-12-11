'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { FormField, FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { Button } from '@/components/ui/button'
import { Loader2, ArrowLeft } from 'lucide-react'
import Link from 'next/link'

interface EmployeeOption {
  id: string
  fullName: string
  employeeCode: string | null
}

function NewAdvancePageInner() {
  const t = useTranslations('staff')
  const { tenantSlug: slug, currency } = useCompany()
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [employees, setEmployees] = useState<EmployeeOption[]>([])

  const [form, setForm] = useState({
    employeeProfileId: '',
    requestedAmount: '',
    recoveryMethod: 'salary_deduction',
    recoveryInstallments: '1',
    purpose: '',
    reason: '',
    notes: '',
  })

  useEffect(() => {
    fetch('/api/employee-profiles?all=true&status=active')
      .then((r) => r.json())
      .then((data) => {
        const list = Array.isArray(data) ? data : data.data || []
        setEmployees(list.map((e: { id: string; fullName?: string; employeeName?: string; employeeCode: string }) => ({
          id: e.id,
          fullName: e.fullName || e.employeeName || t('advanceForm.unknownEmployee'),
          employeeCode: e.employeeCode,
        })))
      })
      .catch(() => {})
  }, [t])

  async function handleSave() {
    if (!form.employeeProfileId || !form.requestedAmount) {
      toast.error(t('advanceForm.messages.required'))
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/employee-advances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeProfileId: form.employeeProfileId,
          requestedAmount: Number(form.requestedAmount),
          recoveryMethod: form.recoveryMethod,
          recoveryInstallments: Number(form.recoveryInstallments) || 1,
          purpose: form.purpose || null,
          reason: form.reason || null,
          notes: form.notes || null,
        }),
      })
      if (res.ok) {
        const advance = await res.json()
        toast.success(t('advanceForm.messages.created'))
        router.push(`/c/${slug}/hr/employee-advances/${advance.id}`)
      } else {
        const err = await res.json()
        toast.error(err.error || t('advanceForm.messages.createFailed'))
      }
    } catch {
      toast.error(t('advanceForm.messages.createAdvanceFailed'))
    } finally {
      setSaving(false)
    }
  }

  const installmentAmount = form.requestedAmount && form.recoveryInstallments
    ? moneyText((Number(form.requestedAmount) / (Number(form.recoveryInstallments) || 1)), currency)
    : moneyText(0, currency)

  return (
    <PermissionGuard permission="approveAdvances">
      <div className="p-6 space-y-6 max-w-2xl mx-auto">
        <div className="flex items-center gap-4">
          <Link
            href={`/c/${slug}/hr/employee-advances`}
            aria-label={t('common.actions.back')}
            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-pp-fg-muted hover:text-pp-fg-soft"
          >
            <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
          </Link>
          <Breadcrumb
            items={[
              { label: t('common.breadcrumb.hr') },
              { label: t('advances.title'), href: `/c/${slug}/hr/employee-advances` },
              { label: t('advanceForm.title') },
            ]}
          />
        </div>

        <div className="bg-pp-surface rounded border border-pp-border p-6 space-y-4">
          <h2 className="text-lg font-semibold">{t('advanceForm.title')}</h2>

          <FormField>
            <FormLabel required>{t('advanceForm.fields.employee')}</FormLabel>
            <FormSelect
              value={form.employeeProfileId}
              onChange={(e) => setForm((p) => ({ ...p, employeeProfileId: e.target.value }))}
            >
              <option value="">{t('advanceForm.selectEmployee')}</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} {e.employeeCode ? `(${e.employeeCode})` : ''}
                </option>
              ))}
            </FormSelect>
          </FormField>

          <FormField>
            <FormLabel required>{t('advanceForm.fields.requestedAmount')}</FormLabel>
            <FormInput
              type="number"
              step={moneyInputStep(currency)}
              value={form.requestedAmount}
              onChange={(e) => setForm((p) => ({ ...p, requestedAmount: e.target.value }))}
              placeholder={moneyText(0, currency)}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField>
              <FormLabel>{t('advanceForm.fields.recoveryMethod')}</FormLabel>
              <FormSelect
                value={form.recoveryMethod}
                onChange={(e) => setForm((p) => ({ ...p, recoveryMethod: e.target.value }))}
              >
                <option value="salary_deduction">{t('advanceForm.recoveryMethods.salaryDeduction')}</option>
                <option value="lump_sum">{t('advanceForm.recoveryMethods.lumpSum')}</option>
              </FormSelect>
            </FormField>
            <FormField>
              <FormLabel>{t('advanceForm.fields.recoveryInstallments')}</FormLabel>
              <FormInput
                type="number"
                min="1"
                value={form.recoveryInstallments}
                onChange={(e) => setForm((p) => ({ ...p, recoveryInstallments: e.target.value }))}
              />
            </FormField>
          </div>

          {Number(form.requestedAmount) > 0 && (
            <div className="p-3 bg-pp-info-soft border border-pp-info rounded text-sm">
              <strong>{t('advanceForm.recoveryPerInstallment')}</strong> {installmentAmount}
            </div>
          )}

          <FormField>
            <FormLabel>{t('advanceForm.fields.purpose')}</FormLabel>
            <FormInput
              value={form.purpose}
              onChange={(e) => setForm((p) => ({ ...p, purpose: e.target.value }))}
              placeholder={t('advanceForm.placeholders.purpose')}
            />
          </FormField>

          <FormField>
            <FormLabel>{t('advanceForm.fields.reason')}</FormLabel>
            <textarea
              value={form.reason}
              onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
              className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
              rows={3}
              placeholder={t('advanceForm.placeholders.reason')}
            />
          </FormField>

          <FormField>
            <FormLabel>{t('advanceForm.fields.notes')}</FormLabel>
            <textarea
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
              rows={2}
              placeholder={t('advanceForm.placeholders.notes')}
            />
          </FormField>

          <div className="flex justify-end gap-2 pt-4 border-t border-pp-border">
            <Link
              href={`/c/${slug}/hr/employee-advances`}
              className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
            >
              {t('common.actions.cancel')}
            </Link>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('advanceForm.createAdvance')}
            </Button>
          </div>
        </div>
      </div>
    </PermissionGuard>
  )
}

export default function NewAdvancePage() {
  return (
    <CompanyScopeGuard>
      <NewAdvancePageInner />
    </CompanyScopeGuard>
  )
}