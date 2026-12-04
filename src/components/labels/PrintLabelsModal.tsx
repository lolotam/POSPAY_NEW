'use client'

import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Printer, Minus, Plus } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LabelPreview } from './LabelPreview'
import { printLabels } from '@/lib/labels/label-print'
import { toast } from '@/components/ui/toast'
import { useTenantCurrency } from '@/hooks'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { LabelTemplate, LabelItemData, PrintLabelConfig } from '@/lib/labels/types'

interface PrintLabelsModalProps {
  isOpen: boolean
  onClose: () => void
  selectedItemIds: string[]
}

interface ItemWithQty {
  item: LabelItemData
  quantity: number
}

export function PrintLabelsModal({ isOpen, onClose, selectedItemIds }: PrintLabelsModalProps) {
  const { currency } = useCurrency()
  const [templates, setTemplates] = useState<LabelTemplate[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('')
  const [items, setItems] = useState<ItemWithQty[]>([])
  const [loading, setLoading] = useState(false)
  const [codeWord, setCodeWord] = useState<string>('')
  const [config, setConfig] = useState<PrintLabelConfig>({
    labelsPerRow: 3,
    gapMm: 3,
    pageSize: 'Label',
  })

  const { symbol: currencySymbol } = useTenantCurrency()
  const company = useCompanyOptional()

  // Fetch templates and label settings on open, reset state on close
  useEffect(() => {
    if (!isOpen) {
      // Reset state when modal closes to avoid stale data
      setTemplates([])
      setSelectedTemplateId('')
      setItems([])
      setCodeWord('')
      return
    }
    fetch('/api/label-templates')
      .then(r => r.json())
      .then((data: LabelTemplate[]) => {
        setTemplates(data)
        const defaultTpl = data.find(t => t.isDefault) || data[0]
        if (defaultTpl) setSelectedTemplateId(defaultTpl.id)
      })
      .catch(() => toast.error('Failed to load templates'))

    fetch('/api/label-settings')
      .then(r => { if (!r.ok) throw new Error('Failed'); return r.json() })
      .then(data => setCodeWord(data.codeWord || ''))
      .catch(() => {})
  }, [isOpen])

  // Fetch items and transform API shape to LabelItemData
  const fetchItems = useCallback(async () => {
    if (!isOpen || selectedItemIds.length === 0) return
    setLoading(true)
    try {
      const params = new URLSearchParams({ ids: selectedItemIds.join(',') })
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const data = await res.json()
        const itemsList = Array.isArray(data) ? data : data.data || []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setItems(itemsList.map((raw: any) => ({
          item: {
            id: raw.id,
            name: raw.name || '',
            sku: raw.sku || null,
            barcode: raw.barcode || null,
            sellingPrice: String(raw.sellingPrice ?? '0'),
            costPrice: String(raw.costPrice ?? '0'),
            brand: raw.brand || null,
            oemPartNumber: raw.oemPartNumber || null,
            pluCode: raw.pluCode || null,
            category: raw.category?.name || null,
            unit: raw.unit || 'pcs',
            weight: raw.weight ? String(raw.weight) : null,
            dimensions: raw.dimensions || null,
            imageUrl: raw.imageUrl || null,
          } as LabelItemData,
          quantity: 1,
        })))
      }
    } catch {
      toast.error('Failed to load items')
    } finally {
      setLoading(false)
    }
  }, [isOpen, selectedItemIds])

  useEffect(() => { fetchItems() }, [fetchItems])

  const selectedTemplate = templates.find(t => t.id === selectedTemplateId)
  const totalLabels = items.reduce((sum, i) => sum + i.quantity, 0)

  function updateQuantity(index: number, qty: number) {
    setItems(prev => prev.map((item, i) => i === index ? { ...item, quantity: Math.max(1, Math.min(999, qty)) } : item))
  }

  async function handlePrint() {
    if (!selectedTemplate) {
      toast.error('Please select a template')
      return
    }
    try {
      const success = await printLabels(
        selectedTemplate,
        items,
        config,
        currencySymbol,
        company?.tenantName,
        codeWord,
        currency
      )
      if (!success) {
        toast.error('Failed to open print dialog')
      }
    } catch {
      toast.error('Failed to generate labels')
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Print Barcode Labels"
      size="3xl"
    >
      <div className="flex flex-col gap-4 max-h-[70dvh] overflow-y-auto">
        {/* Template selector */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-full sm:flex-1">
            <label className="text-sm font-medium text-pp-fg-soft mb-1 block">Template</label>
            <select
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="">Select a template</option>
              {templates.map(t => (
                <option key={t.id} value={t.id}>
                  {t.name} ({parseFloat(String(t.widthMm))} x {parseFloat(String(t.heightMm))} mm)
                  {t.isDefault ? ' (Default)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="w-full sm:w-auto">
            <label className="text-sm font-medium text-pp-fg-soft mb-1 block">Page Size</label>
            <select
              value={config.pageSize}
              onChange={(e) => setConfig({ ...config, pageSize: e.target.value as 'Label' | 'A4' | 'Letter' })}
              className="min-h-[44px] xl:min-h-0 w-full sm:w-auto px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="Label">
                Label{selectedTemplate ? ` (${parseFloat(String(selectedTemplate.widthMm))} x ${parseFloat(String(selectedTemplate.heightMm))} mm)` : ''}
              </option>
              <option value="A4">A4 (Sheet)</option>
              <option value="Letter">Letter (Sheet)</option>
            </select>
          </div>
          {config.pageSize !== 'Label' && (
            <div className="w-full sm:w-auto">
              <label className="text-sm font-medium text-pp-fg-soft mb-1 block">Gap (mm)</label>
              <Input
                type="number"
                value={config.gapMm}
                onChange={(e) => setConfig({ ...config, gapMm: Math.max(0, Math.min(20, Number(e.target.value))) })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full sm:w-20 px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-1 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                min={0}
                max={20}
              />
            </div>
          )}
        </div>

        {/* Items table */}
        <div className="border border-pp-border rounded overflow-x-auto">
          <table className="w-full text-xs md:text-sm">
            <thead className="bg-pp-surface-2">
              <tr>
                <th className="px-3 py-2 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Item</th>
                <th className="px-3 py-2 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Barcode</th>
                <th className="px-3 py-2 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Price</th>
                <th className="px-3 py-2 text-center text-xs md:text-sm font-medium text-pp-fg-soft w-32">Quantity</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-pp-fg-muted">Loading items...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-pp-fg-muted">No items selected</td>
                </tr>
              ) : (
                items.map((row, idx) => (
                  <tr key={row.item.id} className="border-t">
                    <td className="px-3 py-2">
                      <div className="font-medium text-sm">{row.item.name}</div>
                      {row.item.sku && <div className="text-xs text-pp-fg-muted">SKU: <bdi dir="ltr">{row.item.sku}</bdi></div>}
                    </td>
                    <td className="px-3 py-2 text-xs md:text-sm text-pp-fg-soft font-mono">
                      {row.item.barcode ? <bdi dir="ltr">{row.item.barcode}</bdi> : '-'}
                    </td>
                    <td className="px-3 py-2 text-end text-xs md:text-sm font-medium">
                      {currencySymbol}{displayMoney(parseFloat(row.item.sellingPrice), currency)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => updateQuantity(idx, row.quantity - 1)}
                          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-muted dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                          disabled={row.quantity <= 1}
                          aria-label={`Decrease quantity for ${row.item.name}`}
                        >
                          <Minus size={12} />
                        </Button>
                        <Input
                          type="number"
                          value={row.quantity}
                          onChange={(e) => updateQuantity(idx, Number(e.target.value))}
                          className="h-auto min-h-[44px] xl:min-h-0 w-14 px-2 py-1 text-[16px] sm:text-[16px] md:text-sm text-center border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-1 focus-visible:ring-pp-ring dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                          min={1}
                          max={999}
                          aria-label={`Quantity for ${row.item.name}`}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => updateQuantity(idx, row.quantity + 1)}
                          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-muted dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                          aria-label={`Increase quantity for ${row.item.name}`}
                        >
                          <Plus size={12} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Preview */}
        {selectedTemplate && items.length > 0 && (
          <div>
            <h4 className="text-sm font-medium text-pp-fg-soft mb-2">Preview (first item)</h4>
            <LabelPreview
              template={selectedTemplate}
              item={items[0]?.item}
              currencySymbol={currencySymbol}
              tenantName={company?.tenantName}
              codeWord={codeWord}
              maxWidth={350}
            />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 mt-4 border-t">
        <span className="text-sm text-pp-fg-muted">
          Total: {totalLabels} label{totalLabels !== 1 ? 's' : ''} for {items.length} item{items.length !== 1 ? 's' : ''}
        </span>
        <div className="flex flex-wrap gap-2 justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="success"
            onClick={handlePrint}
            disabled={!selectedTemplate || items.length === 0}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-success hover:bg-pp-success active:bg-pp-success font-medium"
          >
            <Printer size={16} />
            Print Labels
          </Button>
        </div>
      </div>
    </Modal>
  )
}
