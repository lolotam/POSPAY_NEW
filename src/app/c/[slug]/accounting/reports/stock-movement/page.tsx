'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { History, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface MovementRow {
  id: string
  date: string
  itemName: string
  sku: string
  type: string
  qtyIn: number
  qtyOut: number
  adjustment: number
  referenceType: string
  notes: string | null
}

const TYPE_COLORS: Record<string, string> = {
  in: 'text-pp-success bg-pp-success-soft',
  out: 'text-pp-danger bg-pp-danger-soft',
  adjustment: 'text-pp-warning bg-pp-warning-soft',
}

export default function StockMovementPage() {
  const t = useTranslations('reports.stockMovement')
  const tc = useTranslations('reports.common')
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [movementType, setMovementType] = useState('')
  const [data, setData] = useState<MovementRow[] | null>(null)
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

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      if (movementType) params.set('movementType', movementType)
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/stock-movement?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The type of the movement comes from the API: the raw value stays for the
  // logic and the request, the label that is shown is translated.
  function typeLabel(type: string): string {
    if (type === 'in') return t('types.in')
    if (type === 'out') return t('types.out')
    if (type === 'adjustment') return t('types.adjustment')
    return type
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'date', header: t('columns.date'), format: 'date', width: 18 },
    { key: 'itemName', header: t('columns.item'), width: 25 },
    { key: 'sku', header: t('columns.sku'), width: 15 },
    { key: 'type', header: t('columns.type'), width: 12 },
    { key: 'qtyIn', header: t('columns.qtyIn'), format: 'number', width: 10 },
    { key: 'qtyOut', header: t('columns.qtyOut'), format: 'number', width: 10 },
    { key: 'referenceType', header: t('columns.reference'), width: 15 },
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
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('filters.type')}</label>
            <select value={movementType} onChange={(e) => setMovementType(e.target.value)} className={inputClass}>
              <option value="">{tc('filters.all')}</option>
              <option value="in">{t('filters.stockIn')}</option>
              <option value="out">{t('filters.stockOut')}</option>
              <option value="adjustment">{t('filters.adjustment')}</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <History size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<History size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Stock Movement"
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.date')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.item')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.type')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.qtyIn')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.qtyOut')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.reference')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{new Date(row.date).toLocaleDateString()}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.sku}</bdi></span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${TYPE_COLORS[row.type] || ''}`}>
                        {typeLabel(row.type)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono text-pp-success">{row.qtyIn || '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono text-pp-danger">{row.qtyOut || '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted"><bdi dir="ltr">{row.referenceType}</bdi></td>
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
