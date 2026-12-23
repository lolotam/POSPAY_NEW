'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useFormatting } from '@/hooks/useFormatting'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { useResolvedPermission } from '@/hooks/usePermission'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface ServiceChargeExceptionRow {
  originalSaleId: string | null
  originalInvoiceNumber: string | null
  returnId: string
  returnInvoiceNumber: string
  returnDate: string
  branchId: string
  branchName: string | null
  currency: string
  originalServiceAmount: string
  refundedServiceAmount: string
  evidenceStatus: string | null
  postingBasis: string | null
  exceptionMarker: string
  returnVoucherNumber: string | null
  status: string
}

interface ServiceChargeExceptionReport {
  data: ServiceChargeExceptionRow[]
  voided: ServiceChargeExceptionRow[]
  summary: {
    count: number
    voidedCount: number
    originalServiceTotal: string
    reversedServiceTotal: string
  }
  filters?: { fromDate: string | null; toDate: string | null; branchId: string | null }
}

const EVIDENCE_STATUS_KEYS: Record<string, string> = {
  missing: 'evidenceStatuses.missing',
  unusable: 'evidenceStatuses.unusable',
}

const POSTING_BASIS_KEYS: Record<string, string> = {
  original_posting: 'postingBases.originalPosting',
  current_income_mapping: 'postingBases.currentIncomeMapping',
  posting_disabled: 'postingBases.postingDisabled',
}

const MARKER_KEYS: Record<string, string> = {
  SERVICE_CHARGE_ORIGINAL_POSTING_MISSING: 'markers.SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
}

function ServiceChargeExceptionsPageInner() {
  const t = useTranslations('reports.serviceChargeExceptions')
  const tc = useTranslations('reports.common')
  const formatting = useFormatting()
  const { referenceTime } = formatting.context
  const businessDay = formatting.formatDayNumber(referenceTime)
  const today = businessDay === null ? undefined : new Date(businessDay * 86_400_000).toISOString().slice(0, 10)
  const canManageAccounting = useResolvedPermission('manageAccounting')
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState<string>(today ?? '')
  const [toDate, setToDate] = useState<string>(today ?? '')
  const [data, setData] = useState<ServiceChargeExceptionReport | null>(null)
  const [loading, setLoading] = useState(false)

  const formatAmount = (amount: string): string => formatting.formatMoney(Number(amount), { symbol: true })

  const labelOf = (map: Record<string, string>, raw: string | null): string => {
    if (!raw) return '-'
    const key = map[raw]
    return key ? t(key as Parameters<typeof t>[0]) : raw
  }

  const markerText = (raw: string): string => {
    const key = MARKER_KEYS[raw]
    return key ? t(key as Parameters<typeof t>[0]) : raw
  }

  async function handleGenerate() {
    if (!canManageAccounting) return
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch('/api/accounting/service-charge-exceptions?' + params.toString())
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  // The report of the screen follows the branch selected in the header, like
  // the other financial reports: a change regenerates the report that is open.
  const branchIdRef = useRef(branchId)
  useEffect(() => {
    if (branchIdRef.current === branchId) return
    branchIdRef.current = branchId
    if (data === null || !canManageAccounting) return
    void handleGenerate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])

  // The report of the accounting screens fails closed: while the effective
  // permission cannot be read, or the reader holds none, the screen renders
  // its translated refusal and never reads the report.
  if (!canManageAccounting) {
    return (
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <p data-testid="access-denied" className="text-sm text-pp-fg-soft">{t('messages.accessDenied')}</p>
      </div>
    )
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const exportColumns: ExportColumn[] = [
    { key: 'originalInvoiceNumber', header: t('columns.originalInvoice'), width: 18 },
    { key: 'returnInvoiceNumber', header: t('columns.returnInvoice'), width: 18 },
    { key: 'returnDate', header: t('columns.returnDate'), width: 14 },
    { key: 'branchName', header: t('columns.branch'), width: 18 },
    { key: 'currency', header: t('columns.currency'), width: 8 },
    { key: 'originalServiceAmount', header: t('columns.originalService'), format: 'currency', width: 16 },
    { key: 'refundedServiceAmount', header: t('columns.refundedService'), format: 'currency', width: 16 },
    { key: 'evidenceStatus', header: t('columns.evidenceStatus'), width: 20 },
    { key: 'postingBasis', header: t('columns.postingBasis'), width: 22 },
    { key: 'exceptionMarker', header: t('columns.exceptionMarker'), width: 40 },
    { key: 'returnVoucherNumber', header: t('columns.returnVoucher'), width: 18 },
    { key: 'status', header: tc('columns.status'), width: 10 },
  ]

  const effectiveRows = data?.data ?? []
  const exportRows: Record<string, unknown>[] | undefined = data
    ? [...data.data, ...data.voided].map((row) => ({
        originalSaleId: row.originalSaleId,
        originalInvoiceNumber: row.originalInvoiceNumber,
        returnId: row.returnId,
        returnInvoiceNumber: row.returnInvoiceNumber,
        returnDate: row.returnDate,
        branchId: row.branchId,
        branchName: row.branchName,
        currency: row.currency,
        originalServiceAmount: row.originalServiceAmount,
        refundedServiceAmount: row.refundedServiceAmount,
        evidenceStatus: row.evidenceStatus,
        postingBasis: row.postingBasis,
        exceptionMarker: row.exceptionMarker,
        returnVoucherNumber: row.returnVoucherNumber,
        status: row.status,
      }))
    : undefined

  const renderTable = (rows: ServiceChargeExceptionRow[], testId: string) => (
    <div className="overflow-x-auto list-container-xl">
      <table data-testid={testId} className="w-full">
        <thead className="table-sticky-header bg-pp-surface-2">
          <tr>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.originalInvoice')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.returnInvoice')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.returnDate')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.branch')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.currency')}</th>
            <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.originalService')}</th>
            <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.refundedService')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.evidenceStatus')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.postingBasis')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.exceptionMarker')}</th>
            <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.returnVoucher')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.returnId} className="border-t border-pp-border">
              <td className="px-4 py-2.5 text-sm text-pp-fg">
                <bdi dir="ltr">{row.originalInvoiceNumber ?? '-'}</bdi>
              </td>
              <td className="px-4 py-2.5 text-sm text-pp-fg">
                <bdi dir="ltr">{row.returnInvoiceNumber}</bdi>
              </td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{formatting.formatCivilDate(row.returnDate)}</td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.branchName ?? '-'}</td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft"><bdi dir="ltr">{row.currency}</bdi></td>
              <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatAmount(row.originalServiceAmount)}</td>
              <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatAmount(row.refundedServiceAmount)}</td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{labelOf(EVIDENCE_STATUS_KEYS, row.evidenceStatus)}</td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{labelOf(POSTING_BASIS_KEYS, row.postingBasis)}</td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                <span data-testid="exception-marker" data-marker={row.exceptionMarker}>
                  {markerText(row.exceptionMarker)}
                </span>
                {MARKER_KEYS[row.exceptionMarker] && (
                  <span className="block text-xs text-pp-fg-muted"><bdi dir="ltr">{row.exceptionMarker}</bdi></span>
                )}
              </td>
              <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                {row.returnVoucherNumber
                  ? <bdi dir="ltr">{row.returnVoucherNumber}</bdi>
                  : t('messages.noVoucher')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <form
          className="flex items-end gap-4 flex-wrap"
          onSubmit={(event) => {
            event.preventDefault()
            void handleGenerate()
          }}
        >
          <div className="flex-1 min-w-[150px]">
            <label htmlFor="service-charge-exceptions-from" className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.fromDate')}</label>
            <input
              id="service-charge-exceptions-from"
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
              className={inputClass}
              disabled={!canManageAccounting}
            />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label htmlFor="service-charge-exceptions-to" className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.toDate')}</label>
            <input
              id="service-charge-exceptions-to"
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
              className={inputClass}
              disabled={!canManageAccounting}
            />
          </div>
          <button
            type="submit"
            disabled={loading || !canManageAccounting}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <AlertTriangle size={14} />}
            {tc('filters.generate')}
          </button>
        </form>
      }
      loading={loading}
      hasData={!!data && canManageAccounting}
      emptyIcon={<AlertTriangle size={40} />}
      emptyMessage={t('messages.empty')}
      exportData={canManageAccounting ? exportRows : undefined}
      exportColumns={exportColumns}
      exportName={t('title')}
      summaryCards={data && canManageAccounting ? (
        <>
          <SummaryCard label={t('summary.count')} value={formatting.formatCount(data.summary.count)} color="blue" />
          <SummaryCard label={t('summary.originalServiceTotal')} value={formatAmount(data.summary.originalServiceTotal)} color="green" />
          <SummaryCard label={t('summary.reversedServiceTotal')} value={formatAmount(data.summary.reversedServiceTotal)} color="red" />
          <SummaryCard label={t('summary.voidedCount')} value={formatting.formatCount(data.summary.voidedCount)} color="amber" />
        </>
      ) : undefined}
    >
      {data && (
        <div className="space-y-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-sm text-pp-fg-soft">{t('explanation')}</p>
          </div>
          <section className="bg-pp-surface rounded border border-pp-border">
            <h2 className="px-4 py-3 text-sm font-semibold text-pp-fg border-b border-pp-border">{t('sections.effective')}</h2>
            {effectiveRows.length > 0
              ? renderTable(effectiveRows, 'service-charge-exceptions-effective')
              : <p className="p-4 text-sm text-pp-fg-soft">{t('messages.empty')}</p>}
          </section>
          {data.voided.length > 0 && (
            <section className="bg-pp-surface rounded border border-pp-border">
              <h2 className="px-4 py-3 text-sm font-semibold text-pp-fg border-b border-pp-border">{t('sections.voided')}</h2>
              {renderTable(data.voided, 'service-charge-exceptions-voided')}
            </section>
          )}
        </div>
      )}
    </ReportPageLayout>
  )
}

export default function ServiceChargeExceptionsPage() {
  return (
    <CompanyScopeGuard>
      <ServiceChargeExceptionsPageInner />
    </CompanyScopeGuard>
  )
}
