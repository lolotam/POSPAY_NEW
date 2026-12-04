'use client'

import { useState } from 'react'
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

const exportColumns: ExportColumn[] = [
  { key: 'createdAt', header: 'Date', format: 'date', width: 15 },
  { key: 'invoiceNo', header: 'Invoice', width: 15 },
  { key: 'customerName', header: 'Customer', width: 20 },
  { key: 'vehicleInfo', header: 'Vehicle', width: 25 },
  { key: 'vin', header: 'VIN', width: 20 },
  { key: 'warrantyType', header: 'Warranty Type', width: 18 },
  { key: 'provider', header: 'Provider', width: 18 },
  { key: 'price', header: 'Cost', format: 'currency', width: 12 },
  { key: 'status', header: 'Status', width: 12 },
]

export default function WarrantyTrackerPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<WarrantyData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/warranty-tracker?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const chartLabels = data ? Object.keys(data.byType) : []
  const chartValues = data ? Object.values(data.byType) : []

  return (
    <ReportPageLayout
      title="Warranty Tracker"
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">From Date</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">To Date</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<ShieldCheck size={40} />}
      emptyMessage="Select a date range to view warranty claims."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Warranty Tracker"
      summaryCards={data ? <>
        <SummaryCard label="Total Claims" value={data.summary.totalClaims.toString()} color="blue" />
        <SummaryCard label="Total Cost" value={formatCurrency(data.summary.totalCost, currency)} color="red" />
        <SummaryCard label="Avg Cost / Claim" value={formatCurrency(data.summary.avgCostPerClaim, currency)} color="amber" />
        <SummaryCard label="Warranty Types" value={Object.keys(data.byType).length.toString()} color="purple" />
      </> : undefined}
      chart={chartLabels.length > 0 ? (
        <BarChart labels={chartLabels} datasets={[{ label: 'Claims by Type', data: chartValues }]} height={250} color="blue" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Date</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Customer</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Vehicle</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Type</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Provider</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Cost</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{new Date(row.createdAt).toLocaleDateString()}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.customerName}
                      <span className="ms-2 text-xs text-pp-fg-muted font-mono">{row.invoiceNo}</span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.vehicleInfo}
                      {row.vin && <span className="ms-2 text-xs text-pp-fg-muted font-mono">{row.vin}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">{row.warrantyType.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.provider}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.price, currency)}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${STATUS_COLORS[row.status] || ''}`}>
                        {row.status}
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
