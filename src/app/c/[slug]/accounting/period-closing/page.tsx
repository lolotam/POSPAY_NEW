'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useParams } from 'next/navigation'
import { Plus, Loader2, Trash2, CheckCircle } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge, ConfirmDialog } from '@/components/ui'

interface FiscalYear {
  id: string
  name: string
  startDate: string
  endDate: string
  isClosed: boolean
}

interface Account {
  id: string
  accountNumber: string
  accountName: string
  rootType: string
  isGroup: boolean
}

interface PeriodClosingVoucher {
  id: string
  fiscalYearId: string
  fiscalYearName: string
  closingDate: string
  closingAccountId: string
  closingAccountName: string
  netProfitLoss: number
  status: 'draft' | 'submitted'
  createdAt: string
}

const emptyForm = {
  fiscalYearId: '',
  closingDate: '',
  closingAccountId: '',
}

function PeriodClosingPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accounting')
  const formatting = useFormatting()
  const params = useParams()
  const _slug = params.slug as string
  const { currency } = useCurrency()

  const [showModal, setShowModal] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)

  const [fiscalYears, setFiscalYears] = useState<FiscalYear[]>([])
  const [equityAccounts, setEquityAccounts] = useState<Account[]>([])
  const [loadingDropdowns, setLoadingDropdowns] = useState(false)

  // Confirm dialog state
  const [confirmAction, setConfirmAction] = useState<{ type: 'submit' | 'delete'; id: string } | null>(null)
  const [processing, setProcessing] = useState(false)

  const {
    data: vouchers,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<PeriodClosingVoucher>({
    endpoint: '/api/accounting/period-closing',
    entityType: 'period-closing',
    storageKey: 'period-closing-page-size',
  })

  const fetchDropdowns = useCallback(async () => {
    setLoadingDropdowns(true)
    try {
      const [fyRes, accRes] = await Promise.all([
        fetch('/api/accounting/fiscal-years?all=true'),
        fetch('/api/accounting/accounts?all=true'),
      ])

      if (fyRes.ok) {
        const fyData = await fyRes.json()
        const allFy = Array.isArray(fyData) ? fyData : fyData.data || []
        setFiscalYears(allFy.filter((fy: FiscalYear) => !fy.isClosed))
      }

      if (accRes.ok) {
        const accData = await accRes.json()
        const allAcc = Array.isArray(accData) ? accData : accData.data || []
        setEquityAccounts(allAcc.filter((a: Account) => a.rootType === 'equity' && !a.isGroup))
      }
    } catch {
      toast.error(t('periodClosing.loadDropdownsFailed'))
    } finally {
      setLoadingDropdowns(false)
    }
  }, [t])

  useEffect(() => {
    if (showModal) {
      fetchDropdowns()
    }
  }, [showModal, fetchDropdowns])

  function handleAdd() {
    setForm(emptyForm)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setForm(emptyForm)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.fiscalYearId || !form.closingDate || !form.closingAccountId) {
      toast.error(t('periodClosing.allFieldsRequired'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/accounting/period-closing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fiscalYearId: form.fiscalYearId,
          closingDate: form.closingDate,
          closingAccountId: form.closingAccountId,
        }),
      })

      if (res.ok) {
        toast.success(t('periodClosing.created'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('periodClosing.createFailed'))
      }
    } catch {
      toast.error(t('periodClosing.createError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit(id: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/accounting/period-closing/${id}/submit`, {
        method: 'POST',
      })

      if (res.ok) {
        toast.success(t('periodClosing.submitted'))
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('periodClosing.submitFailed'))
      }
    } catch {
      toast.error(t('periodClosing.submitError'))
    } finally {
      setProcessing(false)
      setConfirmAction(null)
    }
  }

  async function handleDelete(id: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/accounting/period-closing/${id}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success(t('periodClosing.deleted'))
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('periodClosing.deleteFailed'))
      }
    } catch {
      toast.error(t('periodClosing.deleteError'))
    } finally {
      setProcessing(false)
      setConfirmAction(null)
    }
  }

  if (loading && vouchers.length === 0) {
    return <PageLoading text={t('periodClosing.loading')} />
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('periodClosing.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('periodClosing.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('periodClosing.newPeriodClosing')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('periodClosing.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('periodClosing.fiscalYearColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('periodClosing.closingDateColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('periodClosing.closingAccountColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('periodClosing.netProfitLossColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('periodClosing.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('periodClosing.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {vouchers.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                  {search ? t('periodClosing.noMatch') : t('periodClosing.empty')}
                </td>
              </tr>
            ) : (
              vouchers.map((v) => (
                <tr key={v.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className="font-medium text-pp-fg whitespace-nowrap">{v.fiscalYearName}</span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{formatting.formatCivilDate(v.closingDate)}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    {v.closingAccountName}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums whitespace-nowrap">
                    <span className={v.netProfitLoss >= 0 ? 'text-pp-success' : 'text-pp-danger'}>
                      <bdi dir="ltr">{displayMoney(Math.abs(v.netProfitLoss), currency, { symbol: true, locale: moneyLocale })}</bdi>
                      {v.netProfitLoss < 0 && ` ${t('periodClosing.loss')}`}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <StatusBadge status={v.status} />
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    {v.status === 'draft' && (
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => setConfirmAction({ type: 'submit', id: v.id })}
                          className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-pp-success bg-pp-success-soft border border-pp-success rounded hover:brightness-95 transition-colors"
                        >
                          <CheckCircle size={12} />
                          {t('periodClosing.submit')}
                        </button>
                        <button
                          onClick={() => setConfirmAction({ type: 'delete', id: v.id })}
                          className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-pp-danger bg-pp-danger-soft border border-pp-danger rounded hover:brightness-95 transition-colors"
                        >
                          <Trash2 size={12} />
                          {t('periodClosing.delete')}
                        </button>
                      </div>
                    )}
                    {v.status === 'submitted' && (
                      <span className="text-xs text-pp-fg-muted">{t('periodClosing.readOnly')}</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4"
        />
      </div>

      {/* New Period Closing Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {t('periodClosing.newTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('periodClosing.fiscalYearLabel')}
                </label>
                {loadingDropdowns ? (
                  <div className="flex items-center gap-2 text-sm text-pp-fg-muted py-2">
                    <Loader2 size={14} className="animate-spin" />
                    {t('common.loading')}
                  </div>
                ) : (
                  <select
                    value={form.fiscalYearId}
                    onChange={(e) => setForm({ ...form, fiscalYearId: e.target.value })}
                    className={inputClass}
                    required
                  >
                    <option value="">{t('periodClosing.selectFiscalYear')}</option>
                    {fiscalYears.map((fy) => (
                      <option key={fy.id} value={fy.id}>
                        {fy.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('periodClosing.closingDateLabel')}
                </label>
                <input
                  type="date"
                  value={form.closingDate}
                  onChange={(e) => setForm({ ...form, closingDate: e.target.value })}
                  className={inputClass}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('periodClosing.closingAccountLabel')}
                </label>
                {loadingDropdowns ? (
                  <div className="flex items-center gap-2 text-sm text-pp-fg-muted py-2">
                    <Loader2 size={14} className="animate-spin" />
                    {t('common.loading')}
                  </div>
                ) : (
                  <select
                    value={form.closingAccountId}
                    onChange={(e) => setForm({ ...form, closingAccountId: e.target.value })}
                    className={inputClass}
                    required
                  >
                    <option value="">{t('periodClosing.selectEquityAccount')}</option>
                    {equityAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountNumber} - {acc.accountName}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving || loadingDropdowns}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Submit Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmAction?.type === 'submit'}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => confirmAction && handleSubmit(confirmAction.id)}
        title={t('periodClosing.submitTitle')}
        message={t('periodClosing.submitMessage')}
        confirmText={t('periodClosing.submit')}
        variant="warning"
        processing={processing}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmAction?.type === 'delete'}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => confirmAction && handleDelete(confirmAction.id)}
        title={t('periodClosing.deleteTitle')}
        message={t('periodClosing.deleteMessage')}
        confirmText={t('periodClosing.delete')}
        variant="danger"
        processing={processing}
      />
    </ListPageLayout>
  )
}

export default function PeriodClosingPage() {
  return (
    <CompanyScopeGuard>
      <PeriodClosingPageInner />
    </CompanyScopeGuard>
  )
}