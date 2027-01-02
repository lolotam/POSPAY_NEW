'use client'

import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { Home, ChevronRight, Loader2, CheckCircle, AlertCircle, Plus, Trash2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AsyncCreatableSelect } from '@/components/ui/async-creatable-select'

interface Warehouse {
  id: string
  name: string
}

interface AdjustmentRow {
  itemId: string
  itemName: string
  newQuantity: number
  reason: string
}

interface PreviewRow {
  itemId: string
  name?: string
  sku?: string | null
  currentQuantity?: number
  newQuantity?: number
  variance?: number
  reason?: string
  error?: string
}

export default function BulkStockAdjustmentPage() {
  const t = useTranslations('inventory')
  const tLayout = useTranslations('layout')
  const { tenantSlug } = useCompany()

  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [warehouseId, setWarehouseId] = useState('')
  const [rows, setRows] = useState<AdjustmentRow[]>([])
  const [preview, setPreview] = useState<PreviewRow[]>([])
  const [loading, setLoading] = useState(false)
  const previewRequest = useRef(0)
  const applyInFlight = useRef(false)

  useEffect(() => () => { previewRequest.current += 1 }, [])

  function invalidatePreview() {
    previewRequest.current += 1
    setPreview([])
    setLoading(false)
  }
  const [applying, setApplying] = useState(false)
  const [applyUnconfirmed, setApplyUnconfirmed] = useState(false)
  const editLocked = applying || applyUnconfirmed
  const [result, setResult] = useState<{ adjusted: number; total: number; errors: string[] } | null>(null)

  // New row state
  const [addItemName, setAddItemName] = useState('')
  const [addItemId, setAddItemId] = useState('')
  const [addQty, setAddQty] = useState('')
  const [addReason, setAddReason] = useState('')

  useEffect(() => {
    fetch('/api/warehouses?all=true').then(r => r.json()).then(data => {
      const list = Array.isArray(data) ? data : data.data || []
      setWarehouses(list)
      if (list.length === 1) setWarehouseId(list[0].id)
    }).catch(() => {})
  }, [])

  async function searchItems(search: string) {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/items?${params}`)
    const result = await res.json()
    const data = result.data || result
    return data.map((item: { id: string; name: string }) => ({
      value: item.id,
      label: item.name,
    }))
  }

  function handleAddRow() {
    if (!addItemId || !addQty) return
    setRows(prev => [...prev, {
      itemId: addItemId,
      itemName: addItemName,
      newQuantity: parseFloat(addQty) || 0,
      reason: addReason,
    }])
    setAddItemId('')
    setAddItemName('')
    setAddQty('')
    setAddReason('')
    invalidatePreview()
    setResult(null)
  }

  function removeRow(index: number) {
    setRows(prev => prev.filter((_, i) => i !== index))
    invalidatePreview()
    setResult(null)
  }

  async function handlePreview() {
    if (!warehouseId || rows.length === 0) return
    const request = ++previewRequest.current
    setPreview([])
    setLoading(true)
    try {
      const res = await fetch('/api/stock-adjustments/bulk/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseId,
          adjustments: rows.map(r => ({ itemId: r.itemId, newQuantity: r.newQuantity, reason: r.reason })),
        }),
      })
      if (!res.ok) throw new Error('Preview failed')
      const data = await res.json()
      if (request === previewRequest.current) setPreview(data)
    } catch {
      if (request === previewRequest.current) toast.error(t('bulkPrice.previewFailed'))
    } finally {
      if (request === previewRequest.current) setLoading(false)
    }
  }

  async function handleApply() {
    if (!warehouseId || rows.length === 0 || applyInFlight.current || applyUnconfirmed) return
    if (!confirm(t('stock.bulkAdjustment.applyConfirm', { countText: String(rows.length) }))) return
    applyInFlight.current = true
    invalidatePreview()
    setResult(null)
    setApplying(true)
    try {
      const res = await fetch('/api/stock-adjustments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseId,
          adjustments: rows.map(r => ({ itemId: r.itemId, newQuantity: r.newQuantity, reason: r.reason })),
        }),
      })
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          toast.error(t('stock.bulkAdjustment.applyFailed'))
          return
        }
        throw new Error('Unconfirmed adjustment')
      }
      const data = await res.json()
      if (!data || !Number.isInteger(data.adjusted) || data.adjusted < 0 ||
        data.total !== rows.length || data.adjusted > data.total || !Array.isArray(data.errors) ||
        !data.errors.every((error: unknown) => typeof error === 'string')) {
        throw new Error('Unconfirmed adjustment')
      }
      setResult(data)
      toast.success(t('stock.bulkAdjustment.adjustedOfTotal', { adjusted: data.adjusted, total: data.total }))
    } catch {
      setApplyUnconfirmed(true)
    } finally {
      applyInFlight.current = false
      setApplying(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link href={`/c/${tenantSlug}/dashboard`} aria-label={tLayout('listPage.dashboard')} className="hover:text-foreground inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"><Home className="h-4 w-4" /></Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-foreground font-medium">{t('stock.bulkAdjustment.title')}</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('stock.bulkAdjustment.title')}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t('stock.bulkAdjustment.subtitle')}</p>
      </div>

      {applyUnconfirmed && (
        <p role="alert" className="rounded border border-pp-warning bg-pp-warning-soft p-4 text-sm text-pp-fg">
          {t('stock.bulkAdjustment.applyUnconfirmed')}
        </p>
      )}

      {/* Warehouse selection */}
      <div className="bg-card rounded border p-4">
        <label className="text-xs text-muted-foreground">{t('stock.bulkAdjustment.warehouseLabel')}</label>
        <select
          value={warehouseId}
          disabled={editLocked}
          onChange={e => { setWarehouseId(e.target.value); invalidatePreview(); setResult(null) }}
          className="block mt-1 min-h-[44px] xl:min-h-0 px-3 py-2 border rounded text-sm bg-background text-foreground w-full max-w-md"
        >
          <option value="">{t('stock.bulkAdjustment.selectWarehouse')}</option>
          {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </div>

      {/* Add items */}
      {warehouseId && (
        <div className="bg-card rounded border p-4">
          <h3 className="text-sm font-medium text-foreground mb-3">{t('stock.bulkAdjustment.addItems')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="text-xs text-muted-foreground">{t('common.item')}</label>
              <AsyncCreatableSelect
                disabled={editLocked}
                fetchOptions={searchItems}
                cacheKey="bulk-adjustment-items"
                value={addItemId}
                onChange={(value, option) => {
                  if (option) {
                    setAddItemId(value)
                    setAddItemName(option.label)
                  }
                }}
                placeholder={t('stock.bulkAdjustment.searchItems')}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">{t('stock.bulkAdjustment.newQuantity')}</label>
              <Input disabled={editLocked} type="number" value={addQty} onChange={e => setAddQty(e.target.value)} min="0" step="any" className="h-auto min-h-[44px] xl:min-h-0 block mt-1 px-3 py-2 border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg w-full focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">{t('stock.bulkAdjustment.reason')}</label>
              <Input disabled={editLocked} value={addReason} onChange={e => setAddReason(e.target.value)} placeholder={t('stock.bulkAdjustment.reasonPlaceholder')} className="h-auto min-h-[44px] xl:min-h-0 block mt-1 px-3 py-2 border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg w-full focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted" />
            </div>
            <Button onClick={handleAddRow} disabled={editLocked || !addItemId || !addQty} className="h-auto min-h-[44px] xl:min-h-0 xl:h-10 flex items-center gap-1.5 px-3 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover rounded text-sm disabled:opacity-50">
              <Plus className="h-4 w-4" /> {t('common.add')}
            </Button>
          </div>
        </div>
      )}

      {/* Items table */}
      {rows.length > 0 && (
        <div className="bg-card rounded border">
          <div className="p-4 border-b flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-foreground">{t('stock.bulkAdjustment.itemsCount', { count: rows.length, countText: String(rows.length) })}</h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={handlePreview} disabled={loading || editLocked} className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 disabled:opacity-50 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3">
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t('stock.bulkAdjustment.preview')}
              </Button>
              <Button onClick={handleApply} disabled={editLocked} className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success active:bg-pp-success disabled:opacity-50">
                {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t('stock.bulkAdjustment.apply')}
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="table-sticky-header">
                <tr className="border-b bg-muted/50">
                  <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('common.item')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('stock.bulkAdjustment.newQty')}</th>
                  <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('stock.bulkAdjustment.reason')}</th>
                  <th className="w-10"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className="border-b">
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap font-medium text-foreground">{row.itemName}</td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-end">{row.newQuantity}</td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-muted-foreground">{row.reason || '-'}</td>
                    <td className="px-2 py-3">
                      <Button variant="ghost" disabled={editLocked} onClick={() => removeRow(i)} aria-label={t('stock.bulkAdjustment.removeItem', { name: row.itemName })} className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 hover:bg-pp-danger-soft dark:hover:bg-pp-danger-soft rounded hover:text-pp-danger dark:hover:text-pp-danger">
                        <Trash2 className="h-3.5 w-3.5 text-pp-danger" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Result */}
      {result && (
        <div className={`rounded border p-4 ${result.errors.length > 0 ? 'bg-pp-warning-soft' : 'bg-pp-success-soft'}`}>
          <div className="flex items-center gap-2">
            <CheckCircle className="h-5 w-5 text-pp-success" />
            <span className="font-medium text-foreground">{t('stock.bulkAdjustment.adjustedOfTotal', { adjusted: result.adjusted, total: result.total })}</span>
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

      {/* Preview */}
      {preview.length > 0 && (
        <div className="bg-card rounded border">
          <div className="p-4 border-b">
            <h3 className="text-sm font-medium text-foreground">{t('stock.bulkAdjustment.preview')}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="table-sticky-header">
                <tr className="border-b bg-muted/50">
                  <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('common.item')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('stock.bulkAdjustment.current')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('stock.bulkAdjustment.new')}</th>
                  <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('stock.bulkAdjustment.variance')}</th>
                  <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-muted-foreground">{t('stock.bulkAdjustment.reason')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((row, i) => (
                  <tr key={i} className="border-b">
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      {row.error ? (
                        <span className="text-pp-danger">{row.itemId} - {row.error}</span>
                      ) : (
                        <span className="font-medium text-foreground">{row.name}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-end text-muted-foreground">{row.currentQuantity ?? '-'}</td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-end font-medium">{row.newQuantity ?? '-'}</td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-end">
                      {row.variance !== undefined && (
                        <span className={row.variance > 0 ? 'text-pp-success' : row.variance < 0 ? 'text-pp-danger' : 'text-muted-foreground'}>
                          {row.variance > 0 ? '+' : ''}{row.variance}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-muted-foreground">{row.reason || '-'}</td>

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
