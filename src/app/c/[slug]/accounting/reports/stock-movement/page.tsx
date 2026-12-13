'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { History, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'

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
  const [report, setReport] = useState<{ data: MovementRow[]; timeZone: string | null } | null>(null)
  const [loading, setLoading] = useState(false)
  const activeRequest = useRef<AbortController | null>(null)
  const dateId = useId()
  const formatting = useFormatting({ timeZone: report?.timeZone })
  const data = report?.data ?? null

  // Station 1.8 (K1): the report on the screen belongs to the branch of the
  // header. When the branch changes, the report is generated again, so the
  // numbers never belong to another branch than the one in the header.
  const branchIdRef = useRef(branchId)
  useEffect(() => {
    if (branchIdRef.current === branchId) return
    branchIdRef.current = branchId
    if (data !== null || activeRequest.current) {
      setReport(null)
      void handleGenerate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])

  useEffect(() => () => activeRequest.current?.abort(), [])

  async function handleGenerate() {
    activeRequest.current?.abort()
    if (!fromDate || !toDate) {
      activeRequest.current = null
      setLoading(false)
      toast.error(tc('messages.selectBothDates'))
      return
    }
    const request = new AbortController()
    activeRequest.current = request
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      if (movementType) params.set('movementType', movementType)
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/stock-movement?${params}`, { signal: request.signal })
      if (res.ok) {
        const data: MovementRow[] = await res.json()
        if (!request.signal.aborted) setReport({ data, timeZone: res.headers.get('X-PosPay-Branch-Timezone') })
      }
      else if (!request.signal.aborted) toast.error(tc('messages.failedToGenerate'))
    } catch {
      if (!request.signal.aborted) toast.error(tc('messages.errorGenerating'))
    } finally {
      if (activeRequest.current === request && !request.signal.aborted) {
        activeRequest.current = null
        setLoading(false)
      }
    }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'
  const movementOptions = [
    { value: 'all', label: tc('filters.all') },
    { value: 'in', label: t('filters.stockIn') },
    { value: 'out', label: t('filters.stockOut') },
    { value: 'adjustment', label: t('filters.adjustment') },
  ]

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
            <label htmlFor={`${dateId}-from`} className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.fromDate')}</label>
            <Input id={`${dateId}-from`} name="fromDate" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label htmlFor={`${dateId}-to`} className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.toDate')}</label>
            <Input id={`${dateId}-to`} name="toDate" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <Select items={movementOptions} value={movementType || 'all'} onValueChange={(value) => setMovementType(value && value !== 'all' ? value : '')}>
              <SelectLabel className="block text-sm font-medium text-pp-fg-soft mb-1">{t('filters.type')}</SelectLabel>
              <SelectTrigger data-testid="stock-movement-type" className={`${inputClass} text-start`}><SelectValue /></SelectTrigger>
              <SelectContent className="z-50 max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-auto rounded border border-pp-border bg-pp-surface shadow-pp-lg">
                {movementOptions.map(({ value, label }) => (
                  <SelectItem key={value} value={value} className="flex min-h-[44px] xl:min-h-0 cursor-pointer items-center px-3 py-2 data-highlighted:bg-pp-surface-2">{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <History size={14} />}
            {tc('filters.generate')}
          </Button>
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
                    <td className="px-4 py-2.5 text-xs md:text-sm text-pp-fg-soft">{formatting.formatCivilDate(row.date)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.sku}</bdi></span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${TYPE_COLORS[row.type] || ''}`}>
                        {typeLabel(row.type)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono text-pp-success">{row.qtyIn ? formatting.formatQuantity(row.qtyIn) : '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono text-pp-danger">{row.qtyOut ? formatting.formatQuantity(row.qtyOut) : '-'}</td>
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
