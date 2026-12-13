'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Filter, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import { useTranslations } from 'next-intl'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface FunnelStage {
  stage: string
  count: number
  value: number | null
}

interface PipelineData {
  summary: {
    totalInventoryAdded: number
    totalTestDrives: number
    totalSales: number
    totalSalesValue: number
    testDriveConversionRate: number
    closeRate: number
    overallConversionRate: number
  }
  funnel: FunnelStage[]
  testDrivesByStatus: Record<string, number>
  inventoryByStatus: Record<string, number>
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const FUNNEL_COLORS = ['#3b82f6', '#f59e0b', '#22c55e']

export default function SalesPipelinePage() {
  const formatting = useFormatting()
  const { currency } = useCurrency()
  const t = useTranslations('reports.salesPipeline')
  const tc = useTranslations('reports.common')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<PipelineData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/sales-pipeline?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const exportColumns: ExportColumn[] = [
    { key: 'stage', header: t('columns.stage'), width: 25 },
    { key: 'count', header: t('columns.count'), format: 'number', width: 12 },
    { key: 'value', header: t('columns.value'), format: 'currency', width: 18 },
  ]

  // The stages of the funnel, in the language of the screen. The report names
  // the stage in English and the screen shows that name in its own language.
  const STAGE_LABELS: Record<string, string> = {
    'Vehicles Listed': t('stages.vehiclesListed'),
    'Test Drives': t('stages.testDrives'),
    'Completed Sales': t('stages.completedSales'),
  }

  // The status of a test drive and the status of a vehicle of the inventory,
  // in the language of the screen. The report sends the raw code and the
  // screen shows the name of the status.
  const TEST_DRIVE_STATUS_LABELS: Record<string, string> = {
    scheduled: t('statuses.scheduled'),
    completed: t('statuses.completed'),
    cancelled: t('statuses.cancelled'),
    no_show: t('statuses.noShow'),
  }

  const INVENTORY_STATUS_LABELS: Record<string, string> = {
    available: t('statuses.available'),
    reserved: t('statuses.reserved'),
    sold: t('statuses.sold'),
    in_transit: t('statuses.inTransit'),
    in_preparation: t('statuses.inPreparation'),
  }

  const stageLabel = (stage: string): string => STAGE_LABELS[stage] ?? stage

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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Filter size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<Filter size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.funnel as any}
      exportColumns={exportColumns}
      exportName="Sales Pipeline"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.vehiclesListed')} value={data.summary.totalInventoryAdded.toString()} color="blue" />
        <SummaryCard label={t('summary.testDrives')} value={data.summary.totalTestDrives.toString()} color="amber" />
        <SummaryCard label={t('summary.salesClosed')} value={data.summary.totalSales.toString()} color="green" />
        <SummaryCard label={t('summary.overallConversion')} value={`${data.summary.overallConversionRate}%`} color="purple" />
      </> : undefined}
      chart={data ? (
        <BarChart
          labels={data.funnel.map(f => stageLabel(f.stage))}
          datasets={[{
            label: t('columns.count'),
            data: data.funnel.map(f => f.count),
            colors: FUNNEL_COLORS,
          }]}
          height={250}
          color="blue"
        />
      ) : undefined}
    >
      {data && (
        <>
          {/* Funnel Table */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="p-4 border-b border-pp-border">
              <h3 className="text-sm font-semibold text-pp-fg">{t('sections.conversionFunnel')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.stage')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.count')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.conversionRate')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.value')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.funnel.map((stage, i) => {
                    const prevCount = i > 0 ? data.funnel[i - 1].count : stage.count
                    const rate = prevCount > 0 && i > 0 ? formatting.formatPercent(stage.count / prevCount, { ratio: true, minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '-'
                    return (
                      <tr key={stage.stage} className="border-t border-pp-border">
                        <td className="px-4 py-2.5 text-sm font-medium text-pp-fg">{stageLabel(stage.stage)}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatting.formatCount(stage.count)}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-primary">{rate}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{stage.value !== null ? formatCurrency(stage.value, currency) : '-'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Breakdown Tables */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Test Drives by Status */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="p-4 border-b border-pp-border">
                <h3 className="text-sm font-semibold text-pp-fg">{t('sections.testDrivesByStatus')}</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{tc('columns.status')}</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.count')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.testDrivesByStatus).map(([status, count]) => (
                      <tr key={status} className="border-t border-pp-border">
                        <td className="px-4 py-2.5 text-sm text-pp-fg capitalize">{TEST_DRIVE_STATUS_LABELS[status] ?? status}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{count}</td>
                      </tr>
                    ))}
                    {Object.keys(data.testDrivesByStatus).length === 0 && (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-sm text-center text-pp-fg-muted">{t('messages.noTestDrives')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Current Inventory by Status */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="p-4 border-b border-pp-border">
                <h3 className="text-sm font-semibold text-pp-fg">{t('sections.currentInventoryByStatus')}</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{tc('columns.status')}</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.count')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.inventoryByStatus).map(([status, count]) => (
                      <tr key={status} className="border-t border-pp-border">
                        <td className="px-4 py-2.5 text-sm text-pp-fg capitalize">{INVENTORY_STATUS_LABELS[status] ?? status}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{count}</td>
                      </tr>
                    ))}
                    {Object.keys(data.inventoryByStatus).length === 0 && (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-sm text-center text-pp-fg-muted">{t('messages.noInventory')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </ReportPageLayout>
  )
}
