'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Pagination } from '@/components/ui/pagination'
import { Breadcrumb } from '@/components/ui/page-header'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormField, FormInput, FormLabel } from '@/components/ui/form-elements'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@/components/ui/button'
import { useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { Loader2, Banknote, Plus } from 'lucide-react'

interface MyAdvance {
  id: string
  advanceNo: string
  requestedAmount: string
  approvedAmount: string | null
  recoveredAmount: string
  balanceAmount: string
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  disbursed: 'border border-pp-info text-pp-info',
  partially_recovered: 'border border-pp-warning text-pp-warning',
  fully_recovered: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

export default function MyAdvancesPage() {
  const t = useTranslations('staff')
  const formatting = useFormatting()
  const statusLabel = useStaffStatusLabel()
  const { tenantSlug: slug, currency } = useCompany()
  const [showRequestModal, setShowRequestModal] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [requestForm, setRequestForm] = useState({
    requestedAmount: '',
    purpose: '',
    reason: '',
  })

  const {
    data: advances,
    pagination,
    loading,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<MyAdvance>({
    endpoint: '/api/my/advances',
    entityType: 'employee-advance',
    storageKey: 'my-advances-page-size',
  })

  async function handleRequest() {
    if (!requestForm.requestedAmount) {
      toast.error(t('myAdvances.messages.amountRequired'))
      return
    }
    setRequesting(true)
    try {
      const res = await fetch('/api/my/advances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestedAmount: Number(requestForm.requestedAmount),
          purpose: requestForm.purpose || null,
          reason: requestForm.reason || null,
        }),
      })
      if (res.ok) {
        toast.success(t('myAdvances.messages.submitted'))
        setShowRequestModal(false)
        setRequestForm({ requestedAmount: '', purpose: '', reason: '' })
        refresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('myAdvances.messages.submitFailed'))
      }
    } catch {
      toast.error(t('myAdvances.messages.submitFailed'))
    } finally {
      setRequesting(false)
    }
  }

  return (
    <PermissionGuard permission="requestAdvance">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('myPortal.title'), href: `/c/${slug}/my` },
            { label: t('myAdvances.title') },
          ]}
        />

        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold">{t('myAdvances.title')}</h2>
          <Button
            type="button"
            onClick={() => setShowRequestModal(true)}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus className="w-4 h-4" />
            {t('myAdvances.requestAdvance')}
          </Button>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : advances.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Banknote className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('myAdvances.empty')}</p>
              <p className="text-sm mt-1">{t('myAdvances.emptyHint')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('myAdvances.columns.advanceNo')}</th>
                      <th className="px-4 py-3">{t('myAdvances.columns.date')}</th>
                      <th className="px-4 py-3 text-end">{t('myAdvances.columns.requested')}</th>
                      <th className="px-4 py-3 text-end">{t('myAdvances.columns.balance')}</th>
                      <th className="px-4 py-3">{t('myAdvances.columns.status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {advances.map((adv) => (
                      <tr key={adv.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-mono">
                          <bdi dir="ltr">{adv.advanceNo}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm">
                          <bdi dir="ltr">{formatting.formatCivilDate(adv.createdAt)}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm text-end">{fmt(adv.requestedAmount, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end font-medium">
                          {Number(adv.balanceAmount) > 0 ? fmt(adv.balanceAmount, currency) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[adv.status] || ''}`}>
                            {statusLabel(adv.status)}
                          </span>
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

        <Modal
          isOpen={showRequestModal}
          onClose={() => setShowRequestModal(false)}
          title={t('myAdvances.modalTitle')}
        >
          <div className="space-y-4">
            <FormField>
              <FormLabel required>{t('myAdvances.fields.amount')}</FormLabel>
              <FormInput
                type="number"
                step={moneyInputStep(currency)}
                value={requestForm.requestedAmount}
                onChange={(e) => setRequestForm((p) => ({ ...p, requestedAmount: e.target.value }))}
                placeholder={moneyText(0, currency)}
              />
            </FormField>
            <FormField>
              <FormLabel>{t('myAdvances.fields.purpose')}</FormLabel>
              <FormInput
                value={requestForm.purpose}
                onChange={(e) => setRequestForm((p) => ({ ...p, purpose: e.target.value }))}
                placeholder={t('myAdvances.placeholders.purpose')}
              />
            </FormField>
            <FormField>
              <FormLabel>{t('myAdvances.fields.reason')}</FormLabel>
              <textarea
                value={requestForm.reason}
                onChange={(e) => setRequestForm((p) => ({ ...p, reason: e.target.value }))}
                className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
                rows={3}
                placeholder={t('myAdvances.placeholders.reason')}
              />
            </FormField>
            <p className="text-sm text-pp-fg-muted">
              {t('myAdvances.note')}
            </p>
          </div>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowRequestModal(false)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
            >
              {t('common.actions.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleRequest}
              disabled={requesting}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {requesting && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('myAdvances.submitRequest')}
            </Button>
          </ModalFooter>
        </Modal>
      </div>
    </PermissionGuard>
  )
}
