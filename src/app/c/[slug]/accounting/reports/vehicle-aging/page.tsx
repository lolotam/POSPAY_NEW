'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Car, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface VehicleAgingRow {
  id: string
  make: string
  model: string
  year: number
  vin: string
  stockNo: string
  status: string
  vehicleCondition: string
  acquiredDate: string
  listPrice: number
  purchasePrice: number
  daysInInventory: number
}

interface AgingBucket {
  label: string
  count: number
  totalValue: number
}

interface VehicleAgingData {
  summary: {
    totalVehicles: number
    avgDaysInInventory: number
    totalInventoryValue: number
  }
  agingBuckets: AgingBucket[]
  data: VehicleAgingRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const STATUS_COLORS: Record<string, string> = {
  available: 'text-pp-success bg-pp-success-soft',
  reserved: 'text-pp-warning bg-pp-warning-soft',
  in_transit: 'text-pp-info bg-pp-info-soft',
  in_preparation: 'text-pp-accent-soft-fg bg-pp-accent-soft',
}

const AGING_COLORS: Record<string, string> = {
  '0-30 days': 'text-pp-success',
  '31-60 days': 'text-pp-primary',
  '61-90 days': 'text-pp-warning',
  '91-120 days': 'text-pp-warning font-semibold',
  '120+ days': 'text-pp-danger',
}

// The aging bucket, the status and the condition come from the API: the raw
// value stays for the logic and the report, and the label that is shown is
// translated.
const AGING_BUCKET_KEYS: Record<string, string> = {
  '0-30 days': 'buckets.days0to30',
  '31-60 days': 'buckets.days31to60',
  '61-90 days': 'buckets.days61to90',
  '91-120 days': 'buckets.days91to120',
  '120+ days': 'buckets.days120plus',
}

const STATUS_KEYS: Record<string, string> = {
  available: 'statuses.available',
  reserved: 'statuses.reserved',
  sold: 'statuses.sold',
  in_transit: 'statuses.inTransit',
  in_preparation: 'statuses.inPreparation',
}

const CONDITION_KEYS: Record<string, string> = {
  new: 'conditions.new',
  used: 'conditions.used',
  certified_preowned: 'conditions.certifiedPreowned',
  demo: 'conditions.demo',
}

export default function VehicleAgingPage() {
  const t = useTranslations('reports.vehicleAging')
  const formatting = useFormatting()
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().split('T')[0])
  const [data, setData] = useState<VehicleAgingData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    setLoading(true)
    try {
      const params = new URLSearchParams({ asOfDate })
      const res = await fetch(`/api/reports/vehicle-aging?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  function getAgingBucketLabel(days: number): string {
    if (days <= 30) return '0-30 days'
    if (days <= 60) return '31-60 days'
    if (days <= 90) return '61-90 days'
    if (days <= 120) return '91-120 days'
    return '120+ days'
  }

  // The name of an aging bucket, of a status and of a condition: the label
  // that is shown is translated, and a value the report does not know keeps
  // its raw value.
  function bucketLabel(label: string): string {
    const key = AGING_BUCKET_KEYS[label]
    return key ? t(key as Parameters<typeof t>[0]) : label
  }

  function statusLabel(status: string | null): string {
    if (!status) return ''
    const key = STATUS_KEYS[status]
    return key ? t(key as Parameters<typeof t>[0]) : status.replace(/_/g, ' ')
  }

  function conditionLabel(condition: string): string {
    if (condition === 'N/A') return t('messages.notAvailable')
    const key = CONDITION_KEYS[condition]
    return key ? t(key as Parameters<typeof t>[0]) : condition
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'stockNo', header: t('columns.stockNo'), width: 12 },
    { key: 'make', header: t('columns.make'), width: 15 },
    { key: 'model', header: t('columns.model'), width: 15 },
    { key: 'year', header: t('columns.year'), format: 'number', width: 8 },
    { key: 'vin', header: t('columns.vin'), width: 20 },
    { key: 'status', header: t('columns.status'), width: 15 },
    { key: 'vehicleCondition', header: t('columns.condition'), width: 12 },
    { key: 'acquiredDate', header: t('columns.acquired'), format: 'date', width: 15 },
    { key: 'daysInInventory', header: t('columns.days'), format: 'number', width: 8 },
    { key: 'listPrice', header: t('columns.listPrice'), format: 'currency', width: 15 },
  ]

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.asOfDate')}</label>
            <input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className={inputClass} />
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Car size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Car size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Vehicle Aging Report"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalVehicles')} value={data.summary.totalVehicles.toString()} color="blue" />
        <SummaryCard label={t('summary.avgDaysInInventory')} value={data.summary.avgDaysInInventory.toString()} color="amber" />
        <SummaryCard label={t('summary.totalInventoryValue')} value={formatCurrency(data.summary.totalInventoryValue, currency)} color="green" />
        <SummaryCard label={t('summary.over120Days')} value={(data.agingBuckets.find(b => b.label === '120+ days')?.count || 0).toString()} color="red" />
      </> : undefined}
      chart={data && data.agingBuckets.length > 0 ? (
        <BarChart
          labels={data.agingBuckets.map(b => bucketLabel(b.label))}
          datasets={[{ label: t('columns.vehicles'), data: data.agingBuckets.map(b => b.count) }]}
          height={250}
          color="blue"
        />
      ) : undefined}
    >
      {data && (
        <>
          {/* Aging Buckets Summary Table */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="p-4 border-b border-pp-border">
              <h3 className="text-sm font-semibold text-pp-fg">{t('sections.agingSummary')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.agingBucket')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.vehicles')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.totalValue')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.agingBuckets.map((bucket) => (
                    <tr key={bucket.label} className="border-t border-pp-border">
                      <td className="px-4 py-2.5 text-sm font-medium text-pp-fg">{bucketLabel(bucket.label)}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{bucket.count}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(bucket.totalValue, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detail Table */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="overflow-x-auto list-container-xl">
              <table className="w-full">
                <thead className="table-sticky-header bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.stockNo')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.vehicle')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.vin')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.status')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.acquired')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.days')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.listPrice')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((row) => (
                    <tr key={row.id} className="border-t border-pp-border">
                      <td className="px-4 py-2.5 text-sm font-mono text-pp-fg-soft"><bdi dir="ltr">{row.stockNo || '-'}</bdi></td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg">
                        {[row.year, row.make, row.model].filter(Boolean).join(' ')}
                        <span className="ms-2 text-xs text-pp-fg-muted capitalize">{conditionLabel(row.vehicleCondition)}</span>
                      </td>
                      <td className="px-4 py-2.5 text-sm font-mono text-pp-fg-soft"><bdi dir="ltr">{row.vin || '-'}</bdi></td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${STATUS_COLORS[row.status] || ''}`}>
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.acquiredDate ? formatting.formatCivilDate(row.acquiredDate) : '-'}</td>
                      <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${AGING_COLORS[getAgingBucketLabel(row.daysInInventory)] || ''}`}>
                        {row.daysInInventory}
                      </td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.listPrice, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </ReportPageLayout>
  )
}
