'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useEffect, useRef, useState } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, Upload, Loader2, CheckCircle, AlertCircle } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslations } from 'next-intl'

interface PriceUpdate {
  itemId: string
  costPrice?: number
  sellingPrice?: number
}

interface PreviewRow {
  itemId: string
  name?: string
  sku?: string | null
  currentCostPrice?: string
  newCostPrice?: string
  costPriceChanged?: boolean
  currentSellingPrice?: string
  newSellingPrice?: string
  sellingPriceChanged?: boolean
  error?: string
}

function BulkPriceUpdatePageInner() {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const t = useTranslations('inventory')
  const tNav = useTranslations('nav')
  const { tenantSlug, currency } = useCompany()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewRequest = useRef<AbortController | null>(null)
  const csvReader = useRef<FileReader | null>(null)

  const [updates, setUpdates] = useState<PriceUpdate[]>([])
  const [preview, setPreview] = useState<PreviewRow[]>([])
  const [loading, setLoading] = useState(false)
  const [readingCsv, setReadingCsv] = useState(false)
  const [applying, setApplying] = useState(false)
  const [result, setResult] = useState<{ updated: number; total: number; errors: string[] } | null>(null)

  // Manual entry
  const [manualItemId, setManualItemId] = useState('')
  const [manualCost, setManualCost] = useState('')
  const [manualSelling, setManualSelling] = useState('')

  useEffect(() => () => {
    previewRequest.current?.abort()
    previewRequest.current = null
    csvReader.current?.abort()
    csvReader.current = null
  }, [])

  function retirePreview() {
    previewRequest.current?.abort()
    previewRequest.current = null
    setPreview([])
    setLoading(false)
  }

  function retireCsv() {
    const reader = csvReader.current
    csvReader.current = null
    reader?.abort()
    setReadingCsv(false)
  }

  function clearUpdates() {
    retireCsv()
    retirePreview()
    setUpdates([])
    setResult(null)
  }

  function handleCSVUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    csvReader.current?.abort()
    retirePreview()
    const reader = new FileReader()
    csvReader.current = reader
    setReadingCsv(true)
    reader.onerror = () => {
      if (csvReader.current === reader) retireCsv()
    }
    reader.onload = (event) => {
      if (csvReader.current !== reader) return
      csvReader.current = null
      setReadingCsv(false)
      const text = event.target?.result as string
      const lines = text.trim().split('\n')
      const parsed: PriceUpdate[] = []

      // Skip header row
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map(c => c.trim().replace(/"/g, ''))
        if (cols.length < 2) continue

        const itemId = cols[0]
        if (!itemId) continue

        const update: PriceUpdate = { itemId }
        if (cols[1]) update.costPrice = parseFloat(cols[1])
        if (cols[2]) update.sellingPrice = parseFloat(cols[2])
        if (update.costPrice !== undefined || update.sellingPrice !== undefined) {
          parsed.push(update)
        }
      }

      retirePreview()
      setUpdates(parsed)
      setResult(null)
      toast.success(t('bulkPrice.parsedToast', { countText: formatting.formatCount(parsed.length) }))
    }
    reader.readAsText(file)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function addManualEntry() {
    if (!manualItemId) return
    const update: PriceUpdate = { itemId: manualItemId }
    if (manualCost) update.costPrice = parseFloat(manualCost)
    if (manualSelling) update.sellingPrice = parseFloat(manualSelling)

    retireCsv()
    retirePreview()
    setUpdates(prev => [...prev, update])
    setManualItemId('')
    setManualCost('')
    setManualSelling('')
    setResult(null)
  }

  async function handlePreview() {
    if (updates.length === 0 || csvReader.current) return
    previewRequest.current?.abort()
    const request = new AbortController()
    previewRequest.current = request
    setLoading(true)
    try {
      const res = await fetch('/api/items/bulk-price-update/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
        signal: request.signal,
      })
      if (previewRequest.current !== request) return
      if (!res.ok) throw new Error('Preview failed')
      const data = await res.json()
      if (previewRequest.current === request) setPreview(data)
    } catch {
      if (previewRequest.current === request) toast.error(t('bulkPrice.previewFailed'))
    } finally {
      if (previewRequest.current === request) {
        previewRequest.current = null
        setLoading(false)
      }
    }
  }

  async function handleApply() {
    // The queue on screen is the old one while a replacement CSV is being read.
    if (updates.length === 0 || csvReader.current) return
    if (!confirm(t('bulkPrice.applyConfirm', { countText: formatting.formatCount(updates.length) }))) return
    setApplying(true)
    try {
      const res = await fetch('/api/items/bulk-price-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      })
      if (!res.ok) throw new Error('Failed')
      const data = await res.json()
      setResult(data)
      toast.success(t('bulkPrice.updatedOfTotal', { updated: formatting.formatCount(data.updated), total: formatting.formatCount(data.total) }))
    } catch {
      toast.error(t('bulkPrice.applyFailed'))
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Link href={`/c/${tenantSlug}/dashboard`} aria-label={tNav('labels.dashboard')} className="hover:text-foreground inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"><Home className="h-4 w-4" /></Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/items`} className="hover:text-foreground inline-flex items-center min-h-[44px] xl:min-h-0">{t('bulkPrice.breadcrumbItems')}</Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-foreground font-medium">{t('bulkPrice.title')}</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('bulkPrice.title')}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t('bulkPrice.subtitle')}</p>
      </div>

      {/* CSV Upload */}
      <div className="bg-card rounded border p-4">
        <h3 className="text-sm font-medium text-foreground mb-2">{t('bulkPrice.uploadCsv')}</h3>
        <p className="text-xs text-muted-foreground mb-3">
          {t.rich('bulkPrice.csvFormat', { headers: chunks => <bdi dir="ltr" className="font-mono">{chunks}</bdi> })}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Upload className="h-4 w-4" /> {t('bulkPrice.uploadCsv')}
          </Button>
          <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={handleCSVUpload} />
          <span className="text-sm text-muted-foreground">{t('bulkPrice.itemsQueued', { count: updates.length, countText: formatting.formatCount(updates.length) })}</span>
        </div>
      </div>

      {/* Manual entry */}
      <div className="bg-card rounded border p-4">
        <h3 className="text-sm font-medium text-foreground mb-2">{t('bulkPrice.manualEntry')}</h3>
        <div className="flex flex-col md:flex-row md:items-end gap-3 flex-wrap">
          <div className="w-full md:w-auto">
            <label htmlFor="bulk-price-itemId" className="text-xs text-muted-foreground">{t('bulkPrice.itemId')}</label>
            <Input id="bulk-price-itemId" value={manualItemId} onChange={e => setManualItemId(e.target.value)} placeholder={t('bulkPrice.itemIdPlaceholder')} className="mt-1 h-auto min-h-[44px] xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border w-full md:w-64 dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary" />
          </div>
          <div className="w-full md:w-auto">
            <label htmlFor="bulk-price-costPrice" className="text-xs text-muted-foreground">{t('bulkPrice.costPrice')}</label>
            <Input id="bulk-price-costPrice" type="number" value={manualCost} onChange={e => setManualCost(e.target.value)} step={moneyInputStep(currency)} min="0" className="mt-1 h-auto min-h-[44px] xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border w-full md:w-32 dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary" />
          </div>
          <div className="w-full md:w-auto">
            <label htmlFor="bulk-price-sellingPrice" className="text-xs text-muted-foreground">{t('bulkPrice.sellingPrice')}</label>
            <Input id="bulk-price-sellingPrice" type="number" value={manualSelling} onChange={e => setManualSelling(e.target.value)} step={moneyInputStep(currency)} min="0" className="mt-1 h-auto min-h-[44px] xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border w-full md:w-32 dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary" />
          </div>
          <Button type="button" onClick={addManualEntry} disabled={!manualItemId} className="h-auto min-h-[44px] xl:min-h-0 w-full md:w-auto px-3 py-2 text-sm bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover">
            {t('bulkPrice.add')}
          </Button>
        </div>
      </div>

      {/* Actions */}
      {updates.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={handlePreview} disabled={loading || readingCsv} className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />} {t('bulkPrice.previewChanges')}
          </Button>
          <Button type="button" variant="success" onClick={handleApply} disabled={applying || readingCsv} className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-success text-pp-primary-fg text-sm hover:bg-pp-success active:bg-pp-success">
            {applying && <Loader2 className="h-4 w-4 animate-spin" />} {t('bulkPrice.applyUpdates')}
          </Button>
          <Button type="button" variant="ghost" onClick={clearUpdates} className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 text-sm text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg">
            {t('bulkPrice.clearAll')}
          </Button>
        </div>
      )}

      {/* Result */}
      {result && (
        <div className={`rounded border p-4 ${result.errors.length > 0 ? 'bg-pp-warning-soft border-pp-warning' : 'bg-pp-success-soft border-pp-success'}`}>
          <div className="flex items-center gap-2">
            <CheckCircle className="h-5 w-5 text-pp-success" />
            <span className="font-medium text-foreground">{t('bulkPrice.updatedOfTotal', { updated: formatting.formatCount(result.updated), total: formatting.formatCount(result.total) })}</span>
          </div>
          {result.errors.length > 0 && (
            <div className="mt-2 space-y-1">
              {result.errors.map((err, i) => (
                <div key={i} className="flex items-center gap-2 text-sm text-pp-warning">
                  <AlertCircle className="h-3.5 w-3.5" /> {err}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Preview table */}
      {preview.length > 0 && (
        <div className="bg-card rounded border">
          <div className="p-4 border-b">
            <h3 className="text-sm font-medium text-foreground">{t('bulkPrice.previewTitle', { count: preview.length, countText: formatting.formatCount(preview.length) })}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="table-sticky-header">
                <tr className="border-b bg-muted/50">
                  <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('common.item')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('bulkPrice.columnCurrentCost')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('bulkPrice.columnNewCost')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('bulkPrice.columnCurrentSelling')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('bulkPrice.columnNewSelling')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((row, i) => (
                  <tr key={i} className="border-b">
                    <td className="px-4 py-3">
                      {row.error ? (
                        <span className="text-pp-danger"><bdi dir="ltr">{row.itemId}</bdi> - {row.error}</span>
                      ) : (
                        <div>
                          <span className="font-medium text-foreground">{row.name}</span>
                          {row.sku && <span className="text-xs text-muted-foreground ms-2"><bdi dir="ltr">{row.sku}</bdi></span>}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-end text-muted-foreground">{row.currentCostPrice ? displayMoney(parseFloat(row.currentCostPrice), currency, { symbol: true, locale: moneyLocale }) : '-'}</td>
                    <td className={`px-4 py-3 text-end font-medium ${row.costPriceChanged ? 'text-pp-primary' : 'text-muted-foreground'}`}>
                      {row.newCostPrice ? displayMoney(parseFloat(row.newCostPrice), currency, { symbol: true, locale: moneyLocale }) : '-'}
                    </td>
                    <td className="px-4 py-3 text-end text-muted-foreground">{row.currentSellingPrice ? displayMoney(parseFloat(row.currentSellingPrice), currency, { symbol: true, locale: moneyLocale }) : '-'}</td>
                    <td className={`px-4 py-3 text-end font-medium ${row.sellingPriceChanged ? 'text-pp-primary' : 'text-muted-foreground'}`}>
                      {row.newSellingPrice ? displayMoney(parseFloat(row.newSellingPrice), currency, { symbol: true, locale: moneyLocale }) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

export default function BulkPriceUpdatePage() {
  return (
    <CompanyScopeGuard>
      <BulkPriceUpdatePageInner />
    </CompanyScopeGuard>
  )
}