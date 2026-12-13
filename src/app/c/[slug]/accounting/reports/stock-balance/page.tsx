'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { Package, Loader2, AlertTriangle } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface StockRow {
  itemId: string
  itemName: string
  sku: string
  categoryName: string
  currentStock: number
  minStock: number
  costPrice: number
  sellingPrice: number
  stockValue: number
  belowReorder: boolean
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function StockBalancePage() {
  const formatting = useFormatting()
  const t = useTranslations('reports.stockBalance')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [data, setData] = useState<StockRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  // Station 1.8 (K1): the report on the screen belongs to the branch of the
  // header. When the branch changes, the report is generated again, so the
  // numbers never belong to another branch than the one in the header.
  const branchIdRef = useRef(branchId)
  useEffect(() => {
    if (branchIdRef.current === branchId) return
    branchIdRef.current = branchId
    if (data !== null) void handleGenerate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])
  const [belowReorder, setBelowReorder] = useState(false)

  async function handleGenerate() {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (belowReorder) params.set('belowReorder', 'true')
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/stock-balance?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const totalValue = data?.reduce((s, d) => s + d.stockValue, 0) || 0
  const belowReorderCount = data?.filter((d) => d.belowReorder).length || 0
  const totalItems = data?.length || 0

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'itemName', header: t('columns.item'), width: 25 },
    { key: 'sku', header: t('columns.sku'), width: 15 },
    { key: 'categoryName', header: t('columns.category'), width: 15 },
    { key: 'currentStock', header: t('columns.currentStock'), format: 'number', width: 12 },
    { key: 'minStock', header: t('columns.reorderLevel'), format: 'number', width: 12 },
    { key: 'costPrice', header: t('columns.costPrice'), format: 'currency', width: 12 },
    { key: 'stockValue', header: t('columns.stockValue'), format: 'currency', width: 15 },
  ]

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={belowReorder} onChange={(e) => setBelowReorder(e.target.checked)} className="rounded border-pp-border-strong" />
            <span className="text-sm text-pp-fg-soft">{t('filters.belowReorderOnly')}</span>
          </label>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Package size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Package size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Stock Balance"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalItems')} value={totalItems.toString()} color="blue" />
        <SummaryCard label={t('summary.totalStockValue')} value={formatCurrency(totalValue, currency)} color="green" />
        <SummaryCard label={t('summary.belowReorder')} value={belowReorderCount.toString()} color="red" />
      </> : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.item')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.sku')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.category')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.stock')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.reorderLevel')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.costPrice')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.stockValue')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className={`border-t border-pp-border ${row.belowReorder ? 'bg-pp-danger-soft' : ''}`}>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      <div className="flex items-center gap-1.5">
                        {row.belowReorder && <AlertTriangle size={14} className="text-pp-danger flex-shrink-0" />}
                        {row.itemName}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted font-mono"><bdi dir="ltr">{row.sku}</bdi></td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.categoryName}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-semibold ${row.belowReorder ? 'text-pp-danger' : 'text-pp-fg'}`}>{formatting.formatQuantity(row.currentStock)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-muted">{formatting.formatQuantity(row.minStock)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.costPrice, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.stockValue, currency)}</td>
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
