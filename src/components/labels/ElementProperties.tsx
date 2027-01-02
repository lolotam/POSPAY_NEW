'use client'

import { useTranslations } from 'next-intl'
import { Trash2, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field, FieldControl, FieldLabel } from '@ui-sdk/react/field'
import type { LabelElement, BarcodeFormat } from '@/lib/labels/types'
import { BARCODE_FORMATS, DYNAMIC_FIELDS } from '@/lib/labels/types'

const DYNAMIC_FIELD_KEYS: Record<string, { group: string; label: string }> = {
  'item.name': { group: 'item', label: 'itemName' },
  'item.sku': { group: 'item', label: 'sku' },
  'item.barcode': { group: 'item', label: 'barcodeValue' },
  'item.sellingPrice': { group: 'item', label: 'sellingPrice' },
  'item.costPrice': { group: 'item', label: 'costPrice' },
  'item.priceCode': { group: 'priceCode', label: 'priceCodeCost' },
  'item.discountCode': { group: 'priceCode', label: 'priceCodeSelling' },
  'item.brand': { group: 'item', label: 'brand' },
  'item.oemPartNumber': { group: 'item', label: 'oemPartNumber' },
  'item.pluCode': { group: 'item', label: 'pluCode' },
  'item.category': { group: 'item', label: 'category' },
  'item.unit': { group: 'item', label: 'unit' },
  'item.weight': { group: 'item', label: 'weight' },
  'item.dimensions': { group: 'item', label: 'dimensions' },
  'tenant.name': { group: 'company', label: 'companyName' },
  'custom': { group: 'other', label: 'customText' },
}

const BARCODE_FORMAT_LABEL_KEYS: Record<string, string> = {
  qrcode: 'qrCode',
}

interface ElementPropertiesProps {
  element: LabelElement | null
  onChange: (updated: LabelElement) => void
  onDelete: () => void
  onDuplicate: () => void
  codeWord?: string
}

export function ElementProperties({ element, onChange, onDelete, onDuplicate, codeWord }: ElementPropertiesProps) {
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')

  if (!element) {
    return (
      <div className="w-full lg:w-[280px] border-t lg:border-t-0 lg:border-s border-pp-border bg-pp-surface-2 p-4 flex items-center justify-center">
        <p className="text-sm text-pp-fg-muted">{t('labels.properties.empty')}</p>
      </div>
    )
  }

  function update(partial: Partial<LabelElement>) {
    onChange({ ...element!, ...partial } as LabelElement)
  }

  // The field and format captions are data; only their display caption is translated.
  function dataFieldLabel(field: { value: string; label: string; group: string }): string {
    const key = DYNAMIC_FIELD_KEYS[field.value]
    if (!key) return `${field.group}: ${field.label}`
    const group = t(`labels.fields.groups.${key.group}` as Parameters<typeof t>[0])
    const label = t(`labels.fields.${key.label}` as Parameters<typeof t>[0])
    return `${group}: ${label}`
  }

  function barcodeFormatLabel(format: { value: string; label: string }): string {
    const key = BARCODE_FORMAT_LABEL_KEYS[format.value]
    if (!key) return format.label
    return t(`labels.barcodeFormats.${key}` as Parameters<typeof t>[0])
  }

  return (
    <div className="w-full lg:w-[280px] border-t lg:border-t-0 lg:border-s border-pp-border bg-pp-surface-2 p-3 lg:overflow-y-auto">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-semibold text-pp-fg-muted uppercase">
          {element.type === 'barcode' ? t('labels.toolbox.tools.barcode') :
           element.type === 'text' ? t('labels.toolbox.tools.text') :
           element.type === 'image' ? t('labels.toolbox.tools.image') : t('labels.properties.typeShape')}
        </h3>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDuplicate}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-primary dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary rounded"
            title={t('labels.properties.duplicate')}
            aria-label={t('labels.properties.duplicate')}
          >
            <Copy size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDelete}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger rounded"
            title={tCommon('delete')}
            aria-label={tCommon('delete')}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      </div>

      {/* Position & Size */}
      <Section title={t('labels.properties.sectionPosition')}>
        <div className="grid grid-cols-2 gap-2">
          <NumField label={t('labels.properties.labelX')} value={element.x} onChange={(v) => update({ x: v })} min={0} step={0.5} />
          <NumField label={t('labels.properties.labelY')} value={element.y} onChange={(v) => update({ y: v })} min={0} step={0.5} />
          <NumField label={t('labels.toolbox.widthMm')} value={element.width} onChange={(v) => update({ width: v })} min={1} step={0.5} />
          <NumField label={t('labels.toolbox.heightMm')} value={element.height} onChange={(v) => update({ height: v })} min={1} step={0.5} />
        </div>
        <NumField label={t('labels.properties.rotation')} value={element.rotation} onChange={(v) => update({ rotation: v })} min={-360} max={360} />
        <NumField label={t('labels.properties.zIndex')} value={element.zIndex} onChange={(v) => update({ zIndex: v })} min={0} max={200} />
      </Section>

      {/* Type-specific properties */}
      {element.type === 'barcode' && (
        <Section title={t('labels.toolbox.tools.barcode')}>
          <SelectField label={t('labels.properties.format')} value={element.format} options={BARCODE_FORMATS.map(f => ({ value: f.value, label: barcodeFormatLabel(f) }))} onChange={(v) => update({ format: v as BarcodeFormat })} />
          <SelectField label={t('labels.properties.dataField')} value={element.dataField} options={DYNAMIC_FIELDS.map(f => ({ value: f.value, label: dataFieldLabel(f) }))} onChange={(v) => update({ dataField: v as LabelElement['type'] extends 'barcode' ? typeof element.dataField : never })} />
          {element.dataField === 'custom' && (
            <TextField label={t('labels.properties.customValue')} value={element.customValue || ''} onChange={(v) => update({ customValue: v })} />
          )}
          <CheckboxField label={t('labels.properties.showTextBelow')} checked={element.showText} onChange={(v) => update({ showText: v })} />
          <NumField label={t('labels.properties.barWidth')} value={element.barWidth} onChange={(v) => update({ barWidth: v })} min={1} max={4} />
        </Section>
      )}

      {element.type === 'text' && (
        <Section title={t('labels.toolbox.tools.text')}>
          <SelectField label={t('labels.properties.dataField')} value={element.dataField} options={DYNAMIC_FIELDS.map(f => ({ value: f.value, label: dataFieldLabel(f) }))} onChange={(v) => update({ dataField: v as typeof element.dataField })} />
          {element.dataField === 'custom' && (
            <TextField label={t('labels.properties.customText')} value={element.customValue || ''} onChange={(v) => update({ customValue: v })} />
          )}
          <NumField label={element.autoFit ? t('labels.properties.maxFontSize') : t('labels.properties.fontSize')} value={element.fontSize} onChange={(v) => update({ fontSize: v })} min={4} max={72} />
          <CheckboxField label={t('labels.properties.autoFitText')} checked={element.autoFit || false} onChange={(v) => update({ autoFit: v })} />
          <SelectField label={t('labels.properties.weight')} value={element.fontWeight} options={[{ value: 'normal', label: t('labels.properties.weightNormal') }, { value: 'bold', label: t('labels.properties.weightBold') }]} onChange={(v) => update({ fontWeight: v as 'normal' | 'bold' })} />
          <SelectField label={t('labels.properties.align')} value={element.textAlign} options={[{ value: 'left', label: t('labels.properties.alignLeft') }, { value: 'center', label: t('labels.properties.alignCenter') }, { value: 'right', label: t('labels.properties.alignRight') }]} onChange={(v) => update({ textAlign: v as 'left' | 'center' | 'right' })} />
          <TextField label={t('labels.properties.prefix')} value={element.prefix || ''} onChange={(v) => update({ prefix: v })} placeholder={t('labels.properties.prefixPlaceholder')} />
          <TextField label={t('labels.properties.suffix')} value={element.suffix || ''} onChange={(v) => update({ suffix: v })} />
          <NumField label={t('labels.properties.maxLines')} value={element.maxLines} onChange={(v) => update({ maxLines: v })} min={1} max={10} />
          <CheckboxField label={t('labels.properties.formatAsCurrency')} checked={element.isCurrency || false} onChange={(v) => update({ isCurrency: v })} />
          {(element.dataField === 'item.priceCode' || element.dataField === 'item.discountCode') && (
            codeWord?.length === 10 ? (
              <p className="text-[10px] text-pp-success flex items-center gap-1">
                <span className="inline-block w-1.5 h-1.5 bg-pp-success rounded-full" />
                {t('labels.properties.codeWordConfigured')}
              </p>
            ) : (
              <div className="p-2 bg-pp-warning-soft border border-pp-warning rounded text-[10px] text-pp-warning">
                {t('labels.properties.codeWordMissing')}{' '}
                <span className="font-medium">{t('labels.properties.codeWordMissingLink')}</span>
              </div>
            )
          )}
        </Section>
      )}

      {element.type === 'image' && (
        <Section title={t('labels.toolbox.tools.image')}>
          <SelectField label={t('labels.properties.source')} value={element.source} options={[{ value: 'logo', label: t('labels.properties.sourceLogo') }, { value: 'item-image', label: t('labels.properties.sourceItemImage') }, { value: 'custom', label: t('labels.properties.sourceCustomUrl') }]} onChange={(v) => update({ source: v as 'logo' | 'item-image' | 'custom' })} />
          {element.source === 'custom' && (
            <TextField label={t('labels.properties.imageUrl')} value={element.customUrl || ''} onChange={(v) => update({ customUrl: v })} placeholder="https://..." />
          )}
        </Section>
      )}

      {element.type === 'shape' && (
        <Section title={t('labels.properties.typeShape')}>
          <SelectField label={t('labels.properties.typeShape')} value={element.shape} options={[
            { value: 'line', label: t('labels.toolbox.shapes.line') },
            { value: 'rectangle', label: t('labels.toolbox.shapes.rectangle') },
            { value: 'rounded-rectangle', label: t('labels.toolbox.shapes.roundedRectangle') },
            { value: 'ellipse', label: t('labels.toolbox.shapes.ellipse') },
          ]} onChange={(v) => update({ shape: v as 'line' | 'rectangle' | 'rounded-rectangle' | 'ellipse' })} />
          <NumField label={t('labels.properties.borderWidth')} value={element.borderWidth} onChange={(v) => update({ borderWidth: v })} min={0} max={10} />
          <ColorField label={t('labels.properties.borderColor')} value={element.borderColor} onChange={(v) => update({ borderColor: v })} />
          <SelectField label={t('labels.properties.borderStyle')} value={element.borderStyle} options={[{ value: 'solid', label: t('labels.properties.borderStyleSolid') }, { value: 'dashed', label: t('labels.properties.borderStyleDashed') }, { value: 'dotted', label: t('labels.properties.borderStyleDotted') }]} onChange={(v) => update({ borderStyle: v as 'solid' | 'dashed' | 'dotted' })} />
          {element.shape === 'rounded-rectangle' && (
            <NumField label={t('labels.toolbox.cornerRadius')} value={element.cornerRadius || 0} onChange={(v) => update({ cornerRadius: v })} min={0} max={50} step={0.5} />
          )}
          {element.shape !== 'line' && (
            <ColorField label={t('labels.properties.fillColor')} value={element.fillColor || ''} onChange={(v) => update({ fillColor: v || undefined })} />
          )}
        </Section>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <h4 className="text-[10px] font-semibold text-pp-fg-muted uppercase mb-2">{title}</h4>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  )
}

function NumField({ label, value, onChange, min, max, step }: {
  label: string; value: number; onChange: (v: number) => void
  min?: number; max?: number; step?: number
}) {
  return (
    <div>
      <label className="text-[10px] text-pp-fg-muted">{label}</label>
      <Input
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        min={min} max={max} step={step}
        className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
      />
    </div>
  )
}

function TextField({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string
}) {
  return (
    <div>
      <label className="text-[10px] text-pp-fg-muted">{label}</label>
      <Input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
      />
    </div>
  )
}

function SelectField({ label, value, options, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void
}) {
  return (
    <Field>
      <FieldLabel className="text-[10px] text-pp-fg-muted">{label}</FieldLabel>
      <FieldControl
        render={<select />}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-[16px] md:text-sm border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
      >
        {options.map(o => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </FieldControl>
    </Field>
  )
}

function CheckboxField({ label, checked, onChange }: {
  label: string; checked: boolean; onChange: (v: boolean) => void
}) {
  return (
    <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0 text-sm text-pp-fg-soft cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="rounded" />
      {label}
    </label>
  )
}

function ColorField({ label, value, onChange }: {
  label: string; value: string; onChange: (v: string) => void
}) {
  return (
    <div>
      <label className="text-[10px] text-pp-fg-muted">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={value || '#000000'}
          onChange={(e) => onChange(e.target.value)}
          className="w-[44px] h-[44px] xl:w-8 xl:h-8 p-0 border border-pp-border rounded cursor-pointer"
        />
        <Input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#000000"
          className="h-auto min-h-[44px] xl:min-h-0 flex-1 px-2 py-1 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
        />
      </div>
    </div>
  )
}

