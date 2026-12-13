'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { ShieldCheck, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface WarrantyRow {
  id: string
  warrantyType: string
  provider: string
  policyNumber: string
  startDate: string
  endDate: string
  mileageLimit: number | null
  coverageDetails: string | null
  price: number
  status: string
  createdAt: string
  invoiceNo: string
  customerName: string
  vehicleInfo: string
  vin: string
}

interface WarrantyData {
  summary: {
    totalClaims: number
    totalCost: number
    avgCostPerClaim: number
  }
  byType: Record<string, number>
  data: WarrantyRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const STATUS_COLORS: Record<string, string> = {
  active: 'text-pp-success bg-pp-success-soft',
  expired: 'text-pp-fg-soft bg-pp-surface-2',
  claimed: 'text-pp-warning bg-pp-warning-soft',
  cancelled: 'text-pp-danger bg-pp-danger-soft',
}

// The warranty type and the status come from the API: the raw value stays
// for the logic and the report, and the label that is shown is translated.
const WARRANTY_TYPE_KEYS: Record<string, string> = {
  manufacturer: 'warrantyTypes.manufacturer',
  extended: 'warrantyTypes.extended',
  certified_preowned: 'warrantyTypes.certifiedPreowned',
  powertrain: 'warrantyTypes.powertrain',
}

const STATUS_KEYS: Record<string, string> = {
  active: 'statuses.active',
  expired: 'statuses.expired',
  claimed: 'statuses.claimed',
  cancelled: 'statuses.cancelled',
}

export default function WarrantyTrackerPage() {
  const t = useTranslations('reports.warrantyTracker')
  const formatting = useFormatting()
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<WarrantyData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/warranty-tracker?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const chartLabels = data ? Object.keys(data.byType) : []
  const chartValues = data ? Object.values(data.byType) : []

  // The name of a warranty type and of a status: the label that is shown is
  // translated, and a value the report does not know keeps its raw value.
  function warrantyTypeLabel(warrantyType: string): string {
    if (warrantyType === 'N/A') return t('messages.notAvailable')
    const key = WARRANTY_TYPE_KEYS[warrantyType]
    return key ? t(key as Parameters<typeof t>[0]) : warrantyType.replace(/_/g, ' ')
  }

  // The customer of a claim without a name is the walk-in customer: the
  // report sends that word as the name, and the screen shows it in its own
  // language.
  function customerNameLabel(customerName: string): string {
    return customerName === 'Walk-in' ? t('messages.walkIn') : customerName
  }

  function statusLabel(status: string | null): string {
    if (!status) return ''
    const key = STATUS_KEYS[status]
    return key ? t(key as Parameters<typeof t>[0]) : status
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'createdAt', header: t('columns.date'), format: 'date', width: 15 },
    { key: 'invoiceNo', header: t('columns.invoice'), width: 15 },
    { key: 'customerName', header: t('columns.customer'), width: 20 },
    { key: 'vehicleInfo', header: t('columns.vehicle'), width: 25 },
    { key: 'vin', header: t('columns.vin'), width: 20 },
    { key: 'warrantyType', header: t('columns.warrantyType'), width: 18 },
    { key: 'provider', header: t('columns.provider'), width: 18 },
    { key: 'price', header: t('columns.cost'), format: 'currency', width: 12 },
    { key: 'status', header: t('columns.status'), width: 12 },
  ]

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.fromDate')}</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.toDate')}</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<ShieldCheck size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Warranty Tracker"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalClaims')} value={data.summary.totalClaims.toString()} color="blue" />
        <SummaryCard label={t('summary.totalCost')} value={formatCurrency(data.summary.totalCost, currency)} color="red" />
        <SummaryCard label={t('summary.avgCostPerClaim')} value={formatCurrency(data.summary.avgCostPerClaim, currency)} color="amber" />
        <SummaryCard label={t('summary.warrantyTypes')} value={Object.keys(data.byType).length.toString()} color="purple" />
      </> : undefined}
      chart={chartLabels.length > 0 ? (
        <BarChart labels={chartLabels.map(warrantyTypeLabel)} datasets={[{ label: t('charts.claimsByType'), data: chartValues }]} height={250} color="blue" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.date')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.customer')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.vehicle')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.warrantyType')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.provider')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.cost')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.status')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{formatting.formatCivilDate(row.createdAt)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {customerNameLabel(row.customerName)}
                      <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.invoiceNo}</bdi></span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.vehicleInfo}
                      {row.vin && <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.vin}</bdi></span>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">{warrantyTypeLabel(row.warrantyType)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.provider === 'N/A' ? t('messages.notAvailable') : row.provider}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.price, currency)}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${STATUS_COLORS[row.status] || ''}`}>
                        {statusLabel(row.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}
