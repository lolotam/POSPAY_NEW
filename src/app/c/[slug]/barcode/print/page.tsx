'use client'

import { intlLocaleOf } from '@/i18n/config'
import { useState, useEffect, useCallback } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { resolvePrintLocale } from '@/lib/print/print-executor'
import { useCurrency } from '@/hooks/useCurrency'
import { Printer, Minus, Plus, X, Search, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AsyncCreatableSelect } from '@/components/ui/async-creatable-select'
import { LabelPreview } from '@/components/labels/LabelPreview'
import { printLabels } from '@/lib/labels/label-print'
import { toast } from '@/components/ui/toast'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { LabelTemplate, LabelItemData, PrintLabelConfig } from '@/lib/labels/types'
import type { AsyncSelectOption } from '@/components/ui/async-creatable-select'

interface ItemWithQty {
  item: LabelItemData
  quantity: number
}

export default function BarcodePrintPage() {
  const t = useTranslations('inventory')
  const { currency } = useCurrency()
  const printLocale = resolvePrintLocale(useLocale())
  const currencySymbol = getCurrencySymbol(currency, printLocale)
  // The price a person reads is the text of the shared formatting layer: the
  // amount is read from the text it is stored as, and the language of the
  // print document writes it. The amount the label encodes is a different value, and
  // it travels to the printer as it is stored.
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

  const company = useCompanyOptional()

  // Fetch templates and label settings on mount
  useEffect(() => {
    fetch('/api/label-templates')
      .then(r => r.json())
      .then((data: LabelTemplate[]) => {
        setTemplates(data)
        const defaultTpl = data.find(tpl => tpl.isDefault) || data[0]
        if (defaultTpl) setSelectedTemplateId(defaultTpl.id)
      })
      .catch(() => toast.error(t('labels.templatesFailed')))

    fetch('/api/label-settings')
      .then(r => { if (!r.ok) throw new Error('Failed'); return r.json() })
      .then(data => setCodeWord(data.codeWord || ''))
      .catch(() => {})
  }, [t])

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
      toast.error(t('labels.selectTemplateFirst'))
      return
    }
    if (items.length === 0) {
      toast.error(t('barcode.print.addItemsToPrint'))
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
        currency,
        t('labels.printTitle'),
        printLocale
      )
      if (!success) {
        toast.error(t('labels.printDialogFailed'))
      }
    } catch {
      toast.error(t('labels.generateFailed'))
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg">{t('labels.printBarcodeLabels')}</h1>
          <p className="text-sm text-pp-fg-muted mt-0.5">{t('barcode.print.subtitle')}</p>
        </div>
        <Button
          type="button"
          variant="success"
          onClick={handlePrint}
          disabled={!selectedTemplate || items.length === 0}
          className="h-auto min-h-[44px] xl:min-h-0 w-full sm:w-auto px-4 py-2 text-sm text-pp-primary-fg bg-pp-success rounded hover:bg-pp-success active:bg-pp-success hover:shadow-pp-md active:shadow-none disabled:opacity-50 font-medium"
        >
          <Printer size={16} />
          {t('common.printLabels')}
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Left: Items List */}
        <div className="lg:col-span-2 space-y-3 min-w-0">
          {/* Item search */}
          <div className="bg-pp-surface rounded-lg border border-pp-border p-4">
            <label className="text-sm font-medium text-pp-fg-soft mb-2 block">
              <Search size={14} className="inline me-1" />
              {t('barcode.print.searchAddItems')}
            </label>
            <AsyncCreatableSelect
              fetchOptions={searchItems}
              cacheKey="barcode-print-items"
              value={searchValue}
              onChange={handleItemSelect}
              placeholder={t('barcode.print.searchPlaceholder')}
            />
          </div>

          {/* Items table */}
          <div className="bg-pp-surface rounded-lg border border-pp-border min-h-[300px] max-h-[70dvh] overflow-auto">
            <table className="w-full text-xs md:text-sm">
              <caption className="sr-only">{t('barcode.print.tableCaption')}</caption>
              <thead className="bg-pp-surface-2 sticky top-0 z-10">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.item')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.barcode')}</th>
                  <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.price')}</th>
                  <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-soft xl:w-36">{t('common.quantity')}</th>
                  <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-soft xl:w-12"></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                      <Tag size={32} className="mx-auto mb-2 opacity-40" />
                      <div>{t('barcode.print.emptyTitle')}</div>
                      <div className="text-xs mt-1">{t('barcode.print.emptyHint')}</div>
                    </td>
                  </tr>
                ) : (
                  items.map((row, idx) => (
                    <tr key={row.item.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                      <td className="px-4 py-2.5 text-[12px] md:text-sm whitespace-nowrap">
                        <div className="font-medium">{row.item.name}</div>
                        {row.item.sku && <div className="text-xs text-pp-fg-muted">{t('common.skuLabel')} <bdi dir="ltr">{row.item.sku}</bdi></div>}
                      </td>
                      <td className="px-4 py-2.5 text-[12px] md:text-sm text-pp-fg-soft font-mono whitespace-nowrap">
                        {row.item.barcode ? <bdi dir="ltr">{row.item.barcode}</bdi> : <span className="text-pp-fg-muted">-</span>}
                      </td>
                      <td className="px-4 py-2.5 text-end text-[12px] md:text-sm font-medium tabular-nums whitespace-nowrap">
                        <bdi>{displayMoney(row.item.sellingPrice, currency, { symbol: true, locale: intlLocaleOf(printLocale) })}</bdi>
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
                            aria-label={t('labels.decreaseQuantity', { name: row.item.name })}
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
                            aria-label={t('labels.quantityFor', { name: row.item.name })}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onClick={() => updateQuantity(idx, row.quantity + 1)}
                            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-muted dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3 rounded"
                            aria-label={t('labels.increaseQuantity', { name: row.item.name })}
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
                          title={t('barcode.print.removeItem')}
                          aria-label={t('barcode.print.removeItem')}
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
                {t('barcode.print.itemsTotal', {
                  items: items.length,
                  itemsText: String(items.length),
                  labels: totalLabels,
                  labelsText: String(totalLabels),
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Template & Preview */}
        <div className="space-y-3 min-w-0">
          {/* Template selector */}
          <div className="bg-pp-surface rounded-lg border border-pp-border p-4 space-y-3">
            <div>
              <label htmlFor="barcode-print-template" className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('labels.template')}</label>
              <select
                id="barcode-print-template"
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring text-[16px] md:text-sm"
              >
                <option value="">{t('labels.selectTemplate')}</option>
                {templates.map(tpl => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({parseFloat(String(tpl.widthMm))} x {parseFloat(String(tpl.heightMm))} {t('labels.sizeUnit')})
                    {tpl.isDefault ? t('labels.defaultSuffix') : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="barcode-print-page-size" className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('labels.pageSize')}</label>
              <select
                id="barcode-print-page-size"
                value={config.pageSize}
                onChange={(e) => setConfig({ ...config, pageSize: e.target.value as 'Label' | 'A4' | 'Letter' })}
                className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring text-[16px] md:text-sm"
              >
                <option value="Label">
                  {t('labels.pageSizeLabel')}{selectedTemplate ? ` (${parseFloat(String(selectedTemplate.widthMm))} x ${parseFloat(String(selectedTemplate.heightMm))} ${t('labels.sizeUnit')})` : ''}
                </option>
                <option value="A4">{t('labels.a4Sheet')}</option>
                <option value="Letter">{t('labels.letterSheet')}</option>
              </select>
            </div>
            {config.pageSize !== 'Label' && (
              <div>
                <label htmlFor="barcode-print-gap" className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('labels.gap')}</label>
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
            <h3 className="text-sm font-medium text-pp-fg-soft mb-3">{t('barcode.print.preview')}</h3>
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
                  ? t('barcode.print.previewNoTemplate')
                  : t('barcode.print.previewNoItems')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
