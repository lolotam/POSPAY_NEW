'use client'

import { intlLocaleOf } from '@/i18n/config'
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
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { LabelTemplate, LabelItemData, PrintLabelConfig } from '@/lib/labels/types'
import { useLocale, useTranslations } from 'next-intl'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { resolvePrintLocale } from '@/lib/print/print-executor'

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
  const printLocale = resolvePrintLocale(useLocale())
  const currencySymbol = getCurrencySymbol(currency, printLocale)
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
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
      .catch(() => toast.error(t('labels.templatesFailed')))

    fetch('/api/label-settings')
      .then(r => { if (!r.ok) throw new Error('Failed'); return r.json() })
      .then(data => setCodeWord(data.codeWord || ''))
      .catch(() => {})
  }, [isOpen, t])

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
      toast.error(t('labels.itemsFailed'))
    } finally {
      setLoading(false)
    }
  }, [isOpen, selectedItemIds, t])

  useEffect(() => { fetchItems() }, [fetchItems])

  const selectedTemplate = templates.find(t => t.id === selectedTemplateId)
  const totalLabels = items.reduce((sum, i) => sum + i.quantity, 0)

  function updateQuantity(index: number, qty: number) {
    setItems(prev => prev.map((item, i) => i === index ? { ...item, quantity: Math.max(1, Math.min(999, qty)) } : item))
  }

  async function handlePrint() {
    if (!selectedTemplate) {
      toast.error(t('labels.selectTemplateFirst'))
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
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('labels.printBarcodeLabels')}
      size="3xl"
    >
      <div className="flex flex-col gap-4 max-h-[70dvh] overflow-y-auto">
        {/* Template selector */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-full sm:flex-1">
            <label className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('labels.template')}</label>
            <select
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="">{t('labels.selectTemplate')}</option>
              {templates.map(tpl => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({parseFloat(String(tpl.widthMm))} x {parseFloat(String(tpl.heightMm))} mm)
                  {tpl.isDefault ? t('labels.defaultSuffix') : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="w-full sm:w-auto">
            <label className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('labels.pageSize')}</label>
            <select
              value={config.pageSize}
              onChange={(e) => setConfig({ ...config, pageSize: e.target.value as 'Label' | 'A4' | 'Letter' })}
              className="min-h-[44px] xl:min-h-0 w-full sm:w-auto px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="Label">
                {t('labels.pageSizeLabel')}{selectedTemplate ? ` (${parseFloat(String(selectedTemplate.widthMm))} x ${parseFloat(String(selectedTemplate.heightMm))} ${t('labels.sizeUnit')})` : ''}
              </option>
              <option value="A4">{t('labels.a4Sheet')}</option>
              <option value="Letter">{t('labels.letterSheet')}</option>
            </select>
          </div>
          {config.pageSize !== 'Label' && (
            <div className="w-full sm:w-auto">
              <label className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('labels.gap')}</label>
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
                <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.item')}</th>
                <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.barcode')}</th>
                <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.price')}</th>
                <th className="px-3 py-2 text-center text-[11px] md:text-xs font-medium text-pp-fg-soft w-32">{t('labels.columnQuantity')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-pp-fg-muted">{t('labels.loadingItems')}</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-pp-fg-muted">{t('labels.noItemsSelected')}</td>
                </tr>
              ) : (
                items.map((row, idx) => (
                  <tr key={row.item.id} className="border-t">
                    <td className="px-3 py-2">
                      <div className="font-medium text-sm">{row.item.name}</div>
                      {row.item.sku && <div className="text-xs text-pp-fg-muted">{t('common.skuLabel')} <bdi dir="ltr">{row.item.sku}</bdi></div>}
                    </td>
                    <td className="px-3 py-2 text-xs md:text-sm text-pp-fg-soft font-mono">
                      {row.item.barcode ? <bdi dir="ltr">{row.item.barcode}</bdi> : '-'}
                    </td>
                    <td className="px-3 py-2 text-end text-xs md:text-sm font-medium">
                      {displayMoney(row.item.sellingPrice, currency, { symbol: true, locale: intlLocaleOf(printLocale) })}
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
                          aria-label={t('labels.decreaseQuantity', { name: row.item.name })}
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
                          aria-label={t('labels.quantityFor', { name: row.item.name })}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => updateQuantity(idx, row.quantity + 1)}
                          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-muted dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                          aria-label={t('labels.increaseQuantity', { name: row.item.name })}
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
            <h4 className="text-sm font-medium text-pp-fg-soft mb-2">{t('labels.previewFirstItem')}</h4>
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
          {t('labels.totalLabels', { labels: totalLabels, labelsText: String(totalLabels), items: items.length, itemsText: String(items.length) })}
        </span>
        <div className="flex flex-wrap gap-2 justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            type="button"
            variant="success"
            onClick={handlePrint}
            disabled={!selectedTemplate || items.length === 0}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-success hover:bg-pp-success active:bg-pp-success font-medium"
          >
            <Printer size={16} />
            {t('common.printLabels')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
