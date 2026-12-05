'use client'

import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Printer, Minus, Plus, X, Search, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AsyncCreatableSelect } from '@/components/ui/async-creatable-select'
import { LabelPreview } from '@/components/labels/LabelPreview'
import { printLabels } from '@/lib/labels/label-print'
import { toast } from '@/components/ui/toast'
import { useTenantCurrency } from '@/hooks'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { LabelTemplate, LabelItemData, PrintLabelConfig } from '@/lib/labels/types'
import type { AsyncSelectOption } from '@/components/ui/async-creatable-select'

interface ItemWithQty {
  item: LabelItemData
  quantity: number
}

export default function BarcodePrintPage() {
  const { currency } = useCurrency()
  const [templates, setTemplates] = useState<LabelTemplate[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('')
  const [items, setItems] = useState<ItemWithQty[]>([])
  const [searchValue, setSearchValue] = useState('')
  const [codeWord, setCodeWord] = useState<string>('')
  const [config, setConfig] = useState<PrintLabelConfig>({
    labelsPerRow: 3,
    gapMm: 3,
    pageSize: 'Label',
  })

  const { symbol: currencySymbol } = useTenantCurrency()
  const company = useCompanyOptional()

  // Fetch templates and label settings on mount
  useEffect(() => {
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
  }, [])

  const searchItems = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/items?${params}`)
    const result = await res.json()
    const data = result.data || result
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return data.map((item: any) => ({
      value: item.id,
      label: `${item.name}${item.sku ? ` (${item.sku})` : ''}${item.barcode ? ` [${item.barcode}]` : ''}`,
      data: {
        name: item.name || '',
        sku: item.sku || null,
        barcode: item.barcode || null,
        sellingPrice: String(item.sellingPrice ?? '0'),
        costPrice: String(item.costPrice ?? '0'),
        brand: item.brand || null,
        oemPartNumber: item.oemPartNumber || null,
        pluCode: item.pluCode || null,
        category: item.category?.name || null,
        unit: item.unit || 'pcs',
        weight: item.weight ? String(item.weight) : null,
        dimensions: item.dimensions || null,
        imageUrl: item.imageUrl || null,
      },
    }))
  }, [])

  function handleItemSelect(value: string, option: AsyncSelectOption | null) {
    if (!option || !value) return

    // Check if already in list
    const existing = items.find(i => i.item.id === value)
    if (existing) {
      setItems(prev => prev.map(i =>
        i.item.id === value ? { ...i, quantity: i.quantity + 1 } : i
      ))
    } else {
      const d = option.data || {}
      setItems(prev => [...prev, {
        item: {
          id: value,
          name: (d.name as string) || option.label,
          sku: (d.sku as string) || null,
          barcode: (d.barcode as string) || null,
          sellingPrice: (d.sellingPrice as string) || '0',
          costPrice: (d.costPrice as string) || '0',
          brand: (d.brand as string) || null,
          oemPartNumber: (d.oemPartNumber as string) || null,
          pluCode: (d.pluCode as string) || null,
          category: (d.category as string) || null,
          unit: (d.unit as string) || 'pcs',
          weight: (d.weight as string) || null,
          dimensions: (d.dimensions as string) || null,
          imageUrl: (d.imageUrl as string) || null,
        },
        quantity: 1,
      }])
    }

    // Clear search
    setSearchValue('')
  }

  function updateQuantity(index: number, qty: number) {
    setItems(prev => prev.map((item, i) =>
      i === index ? { ...item, quantity: Math.max(1, Math.min(999, qty)) } : item
    ))
  }

  function removeItem(index: number) {
    setItems(prev => prev.filter((_, i) => i !== index))
  }

  const selectedTemplate = templates.find(t => t.id === selectedTemplateId)
  const totalLabels = items.reduce((sum, i) => sum + i.quantity, 0)

  async function handlePrint() {
    if (!selectedTemplate) {
      toast.error('Please select a template')
      return
    }
    if (items.length === 0) {
      toast.error('Please add items to print')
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
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg">Print Barcode Labels</h1>
          <p className="text-sm text-pp-fg-muted mt-0.5">Search items, configure labels, and print</p>
        </div>
        <Button
          type="button"
          variant="success"
          onClick={handlePrint}
          disabled={!selectedTemplate || items.length === 0}
          className="h-auto min-h-[44px] xl:min-h-0 w-full sm:w-auto px-4 py-2 text-sm text-pp-primary-fg bg-pp-success rounded hover:bg-pp-success active:bg-pp-success hover:shadow-pp-md active:shadow-none disabled:opacity-50 font-medium"
        >
          <Printer size={16} />
          Print Labels
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Left: Items List */}
        <div className="lg:col-span-2 space-y-3 min-w-0">
          {/* Item search */}
          <div className="bg-pp-surface rounded-lg border border-pp-border p-4">
            <label className="text-sm font-medium text-pp-fg-soft mb-2 block">
              <Search size={14} className="inline me-1" />
              Search & Add Items
            </label>
            <AsyncCreatableSelect
              fetchOptions={searchItems}
              value={searchValue}
              onChange={handleItemSelect}
              placeholder="Search by name, SKU, or barcode..."
            />
          </div>

          {/* Items table */}
          <div className="bg-pp-surface rounded-lg border border-pp-border min-h-[300px] max-h-[70dvh] overflow-auto">
            <table className="w-full text-xs md:text-sm">
              <caption className="sr-only">Items to print barcode labels for</caption>
              <thead className="bg-pp-surface-2 sticky top-0 z-10">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Item</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Barcode</th>
                  <th scope="col" className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Price</th>
                  <th scope="col" className="px-4 py-3 text-center text-xs md:text-sm font-medium text-pp-fg-soft xl:w-36">Quantity</th>
                  <th scope="col" className="px-4 py-3 text-center text-xs md:text-sm font-medium text-pp-fg-soft xl:w-12"></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                      <Tag size={32} className="mx-auto mb-2 opacity-40" />
                      <div>No items added yet</div>
                      <div className="text-xs mt-1">Search for items above to add them to the print list</div>
                    </td>
                  </tr>
                ) : (
                  items.map((row, idx) => (
                    <tr key={row.item.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                      <td className="px-4 py-2.5 text-xs md:text-sm">
                        <div className="font-medium">{row.item.name}</div>
                        {row.item.sku && <div className="text-xs text-pp-fg-muted">SKU: <bdi dir="ltr">{row.item.sku}</bdi></div>}
                      </td>
                      <td className="px-4 py-2.5 text-xs md:text-sm text-pp-fg-soft font-mono">
                        {row.item.barcode ? <bdi dir="ltr">{row.item.barcode}</bdi> : <span className="text-pp-fg-muted">-</span>}
                      </td>
                      <td className="px-4 py-2.5 text-end text-xs md:text-sm font-medium tabular-nums">
                        {currencySymbol}<bdi>{displayMoney(parseFloat(row.item.sellingPrice), currency)}</bdi>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onClick={() => updateQuantity(idx, row.quantity - 1)}
                            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-muted dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3 rounded"
                            disabled={row.quantity <= 1}
                            aria-label={`Decrease quantity for ${row.item.name}`}
                          >
                            <Minus size={12} />
                          </Button>
                          <Input
                            type="number"
                            value={row.quantity}
                            onChange={(e) => updateQuantity(idx, Number(e.target.value))}
                            className="h-auto min-h-[44px] xl:min-h-0 shrink-0 w-16 px-2 py-1 text-[16px] sm:text-[16px] md:text-sm text-center border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
                            min={1}
                            max={999}
                            aria-label={`Quantity for ${row.item.name}`}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onClick={() => updateQuantity(idx, row.quantity + 1)}
                            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-muted dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3 rounded"
                            aria-label={`Increase quantity for ${row.item.name}`}
                          >
                            <Plus size={12} />
                          </Button>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeItem(idx)}
                          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger rounded"
                          title="Remove item"
                          aria-label="Remove item"
                        >
                          <X size={16} />
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            {items.length > 0 && (
              <div className="px-4 py-2 border-t border-pp-border bg-pp-surface-2 text-sm text-pp-fg-soft">
                {items.length} item{items.length !== 1 ? 's' : ''} &middot; {totalLabels} label{totalLabels !== 1 ? 's' : ''} total
              </div>
            )}
          </div>
        </div>

        {/* Right: Template & Preview */}
        <div className="space-y-3 min-w-0">
          {/* Template selector */}
          <div className="bg-pp-surface rounded-lg border border-pp-border p-4 space-y-3">
            <div>
              <label htmlFor="barcode-print-template" className="text-sm font-medium text-pp-fg-soft mb-1 block">Template</label>
              <select
                id="barcode-print-template"
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring text-[16px] md:text-sm"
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
            <div>
              <label htmlFor="barcode-print-page-size" className="text-sm font-medium text-pp-fg-soft mb-1 block">Page Size</label>
              <select
                id="barcode-print-page-size"
                value={config.pageSize}
                onChange={(e) => setConfig({ ...config, pageSize: e.target.value as 'Label' | 'A4' | 'Letter' })}
                className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring text-[16px] md:text-sm"
              >
                <option value="Label">
                  Label{selectedTemplate ? ` (${parseFloat(String(selectedTemplate.widthMm))} x ${parseFloat(String(selectedTemplate.heightMm))} mm)` : ''}
                </option>
                <option value="A4">A4 (Sheet)</option>
                <option value="Letter">Letter (Sheet)</option>
              </select>
            </div>
            {config.pageSize !== 'Label' && (
              <div>
                <label htmlFor="barcode-print-gap" className="text-sm font-medium text-pp-fg-soft mb-1 block">Gap (mm)</label>
                <Input
                  id="barcode-print-gap"
                  type="number"
                  value={config.gapMm}
                  onChange={(e) => setConfig({ ...config, gapMm: Math.max(0, Math.min(20, Number(e.target.value))) })}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded text-[16px] sm:text-[16px] md:text-sm"
                  min={0}
                  max={20}
                />
              </div>
            )}
          </div>

          {/* Preview */}
          <div className="bg-pp-surface rounded-lg border border-pp-border p-4 overflow-x-auto">
            <h3 className="text-sm font-medium text-pp-fg-soft mb-3">Preview</h3>
            {selectedTemplate && items.length > 0 ? (
              <LabelPreview
                template={selectedTemplate}
                item={items[0]?.item}
                currencySymbol={currencySymbol}
                tenantName={company?.tenantName}
                codeWord={codeWord}
                maxWidth={350}
              />
            ) : (
              <div className="text-center py-8 text-pp-fg-muted text-sm">
                {!selectedTemplate
                  ? 'Select a template to see preview'
                  : 'Add items to see preview'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
