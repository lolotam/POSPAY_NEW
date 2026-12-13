'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Building2, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface SupplierRow {
  supplierId: string | null
  supplierName: string
  orderCount: number
  totalAmount: number
  outstanding: number
  lastPurchaseDate: string
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function PurchaseBySupplierPage() {
  const t = useTranslations('reports.purchaseBySupplier')
  const formatting = useFormatting()
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<SupplierRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/purchase-by-supplier?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'supplierName', header: t('columns.supplier'), width: 25 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
    { key: 'totalAmount', header: t('columns.totalAmount'), format: 'currency', width: 15 },
    { key: 'outstanding', header: t('columns.outstanding'), format: 'currency', width: 15 },
    { key: 'lastPurchaseDate', header: t('columns.lastPurchase'), width: 15 },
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Building2 size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Building2 size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Purchase by Supplier"
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.supplier')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.totalAmount')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.outstanding')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.lastPurchase')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg">{row.supplierName}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalAmount, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${row.outstanding > 0 ? 'text-pp-danger' : 'text-pp-fg-muted'}`}>{formatCurrency(row.outstanding, currency)}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end text-pp-fg-muted">{row.lastPurchaseDate ? formatting.formatCivilDate(row.lastPurchaseDate) : '-'}</td>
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
