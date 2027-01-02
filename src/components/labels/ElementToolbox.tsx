'use client'

import { useTranslations } from 'next-intl'
import { Barcode, QrCode, Type, Image, Minus, Square, RectangleHorizontal, Circle } from 'lucide-react'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { LabelElement, BarcodeFormat, PresetLabelSize, LabelShape } from '@/lib/labels/types'
import { PRESET_LABEL_SIZES } from '@/lib/labels/types'

interface ElementToolboxProps {
  widthMm: number
  heightMm: number
  labelShape: LabelShape
  cornerRadius: number | null
  onWidthChange: (w: number) => void
  onHeightChange: (h: number) => void
  onShapeChange: (shape: LabelShape) => void
  onCornerRadiusChange: (r: number | null) => void
  onAddElement: (element: LabelElement) => void
}

const PRESET_SIZE_GROUP_KEYS: Record<string, string> = {
  Standard: 'standard',
  Retail: 'retail',
  Supermarket: 'supermarket',
  Restaurant: 'restaurant',
  'Auto Service': 'autoService',
  Special: 'special',
}

const PRESET_SIZE_PART_KEYS: Record<string, string> = {
  'Hang Tag': 'hangTag',
  Jewelry: 'jewelry',
  Shelf: 'shelf',
  Scale: 'scale',
  Food: 'food',
  Kitchen: 'kitchen',
  'VIN Label': 'vinLabel',
  Parts: 'parts',
  'Key Tag': 'keyTag',
  Circle: 'circle',
  Oval: 'oval',
  Rounded: 'rounded',
}

let nextId = 1
function genId() {
  return `el-${Date.now()}-${nextId++}`
}

export function ElementToolbox({ widthMm, heightMm, labelShape, cornerRadius, onWidthChange, onHeightChange, onShapeChange, onCornerRadiusChange, onAddElement }: ElementToolboxProps) {
  const t = useTranslations('inventory')
  const centerX = (w: number) => Math.max(0, (widthMm - w) / 2)
  const centerY = (h: number) => Math.max(0, (heightMm - h) / 2)

  function addBarcode(format: BarcodeFormat = 'code128') {
    const is2D = ['qrcode', 'datamatrix', 'pdf417'].includes(format)
    const w = is2D ? Math.min(15, widthMm * 0.4) : Math.min(30, widthMm * 0.7)
    const h = is2D ? w : Math.min(10, heightMm * 0.4)
    onAddElement({
      id: genId(), type: 'barcode', x: centerX(w), y: centerY(h),
      width: w, height: h, rotation: 0, zIndex: 10,
      format, dataField: 'item.barcode', showText: !is2D, barWidth: 2,
    })
  }

  function addText() {
    const w = Math.min(25, widthMm * 0.6)
    onAddElement({
      id: genId(), type: 'text', x: centerX(w), y: 1,
      width: w, height: 5, rotation: 0, zIndex: 10,
      dataField: 'item.name', fontSize: 8, fontWeight: 'bold',
      textAlign: 'center', maxLines: 2,
    })
  }

  function addImage() {
    const s = Math.min(10, widthMm * 0.3, heightMm * 0.3)
    onAddElement({
      id: genId(), type: 'image', x: centerX(s), y: centerY(s),
      width: s, height: s, rotation: 0, zIndex: 5,
      source: 'logo',
    })
  }

  function addLine() {
    const w = widthMm * 0.8
    onAddElement({
      id: genId(), type: 'shape', x: centerX(w), y: heightMm / 2,
      width: w, height: 1, rotation: 0, zIndex: 5,
      shape: 'line', borderWidth: 1, borderColor: '#000000', borderStyle: 'solid',
    })
  }

  function addRect() {
    const w = Math.min(20, widthMm * 0.5)
    const h = Math.min(10, heightMm * 0.4)
    onAddElement({
      id: genId(), type: 'shape', x: centerX(w), y: centerY(h),
      width: w, height: h, rotation: 0, zIndex: 2,
      shape: 'rectangle', borderWidth: 1, borderColor: '#000000', borderStyle: 'solid',
    })
  }

  function addRoundedRect() {
    const w = Math.min(20, widthMm * 0.5)
    const h = Math.min(10, heightMm * 0.4)
    onAddElement({
      id: genId(), type: 'shape', x: centerX(w), y: centerY(h),
      width: w, height: h, rotation: 0, zIndex: 2,
      shape: 'rounded-rectangle', borderWidth: 1, borderColor: '#000000', borderStyle: 'solid',
      cornerRadius: 2,
    })
  }

  function addEllipse() {
    const s = Math.min(15, widthMm * 0.4, heightMm * 0.4)
    onAddElement({
      id: genId(), type: 'shape', x: centerX(s), y: centerY(s),
      width: s, height: s, rotation: 0, zIndex: 2,
      shape: 'ellipse', borderWidth: 1, borderColor: '#000000', borderStyle: 'solid',
    })
  }

  function handlePresetChange(preset: PresetLabelSize | null) {
    if (preset) {
      onWidthChange(preset.widthMm)
      onHeightChange(preset.heightMm)
      if (preset.shape) {
        onShapeChange(preset.shape)
        if (preset.cornerRadius !== undefined) onCornerRadiusChange(preset.cornerRadius)
      } else {
        onShapeChange('rectangle')
        onCornerRadiusChange(null)
      }
    }
  }

  const matchingPreset = PRESET_LABEL_SIZES.find(p => p.widthMm === widthMm && p.heightMm === heightMm)

  // Group presets by group name
  const groups = PRESET_LABEL_SIZES.reduce<Record<string, PresetLabelSize[]>>((acc, p) => {
    if (!acc[p.group]) acc[p.group] = []
    acc[p.group].push(p)
    return acc
  }, {})

  // The size and the descriptor are data; only their caption and unit are translated.
  function presetSizeLabel(raw: string): string {
    const parenthesised = /^(.*?)\s*\(([^()]+)\)$/.exec(raw)
    if (parenthesised) {
      const key = PRESET_SIZE_PART_KEYS[parenthesised[2]]
      if (!key) return raw
      return `${withUnit(parenthesised[1])} (${t(`labels.presetSizes.parts.${key}` as Parameters<typeof t>[0])})`
    }
    const trailing = /^(.*?\bmm)\s+([A-Za-z]+)$/.exec(raw)
    if (trailing) {
      const key = PRESET_SIZE_PART_KEYS[trailing[2]]
      if (!key) return raw
      return `${withUnit(trailing[1])} ${t(`labels.presetSizes.parts.${key}` as Parameters<typeof t>[0])}`
    }
    return withUnit(raw)
  }

  function withUnit(size: string): string {
    if (!size.endsWith('mm')) return size
    return `${size.slice(0, -2).trimEnd()} ${t('labels.sizeUnit')}`
  }

  function presetGroupLabel(group: string): string {
    const key = PRESET_SIZE_GROUP_KEYS[group]
    if (!key) return group
    return t(`labels.presetSizes.groups.${key}` as Parameters<typeof t>[0])
  }

  return (
    <div className="w-full lg:w-[200px] border-b lg:border-b-0 lg:border-e border-pp-border bg-pp-surface-2 p-3 flex flex-col gap-4 lg:overflow-y-auto">
      <div>
        <h3 className="text-xs font-semibold text-pp-fg-muted uppercase mb-2">{t('labels.toolbox.elements')}</h3>
        <div className="grid grid-cols-2 lg:flex lg:flex-col gap-1.5 lg:gap-1">
          <ToolButton icon={<Barcode size={16} />} label={t('labels.toolbox.tools.barcode')} onClick={() => addBarcode('code128')} />
          <ToolButton icon={<QrCode size={16} />} label={t('labels.toolbox.tools.qrCode')} onClick={() => addBarcode('qrcode')} />
          <ToolButton icon={<Type size={16} />} label={t('labels.toolbox.tools.text')} onClick={addText} />
          <ToolButton icon={<Image size={16} />} label={t('labels.toolbox.tools.image')} onClick={addImage} />
          <ToolButton icon={<Minus size={16} />} label={t('labels.toolbox.shapes.line')} onClick={addLine} />
          <ToolButton icon={<Square size={16} />} label={t('labels.toolbox.shapes.rectangle')} onClick={addRect} />
          <ToolButton icon={<RectangleHorizontal size={16} />} label={t('labels.toolbox.tools.roundedRect')} onClick={addRoundedRect} />
          <ToolButton icon={<Circle size={16} />} label={t('labels.toolbox.shapes.ellipse')} onClick={addEllipse} />
        </div>
      </div>

      <div>
        <h3 className="text-xs font-semibold text-pp-fg-muted uppercase mb-2">{t('labels.toolbox.labelSize')}</h3>
        <select
          value={matchingPreset ? matchingPreset.name : 'custom'}
          onChange={(e) => {
            const preset = PRESET_LABEL_SIZES.find(p => p.name === e.target.value)
            handlePresetChange(preset || null)
          }}
          className="min-h-[44px] xl:min-h-0 w-full px-2 py-1.5 text-[16px] sm:text-[16px] md:text-sm border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
        >
          {Object.entries(groups).map(([group, presets]) => (
            <optgroup key={group} label={presetGroupLabel(group)}>
              {presets.map(p => (
                <option key={p.name} value={p.name}>{presetSizeLabel(p.name)}</option>
              ))}
            </optgroup>
          ))}
          <option value="custom">{t('labels.toolbox.custom')}</option>
        </select>
        <div className="flex gap-2 mt-2">
          <Field className="flex-1 min-w-0">
            <FieldLabel className="text-[10px] text-pp-fg-muted">{t('labels.toolbox.widthMm')}</FieldLabel>
            <Input
              type="number"
              value={widthMm}
              onChange={(e) => onWidthChange(Math.max(10, Math.min(300, Number(e.target.value))))}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
              min={10}
              max={300}
            />
          </Field>
          <Field className="flex-1 min-w-0">
            <FieldLabel className="text-[10px] text-pp-fg-muted">{t('labels.toolbox.heightMm')}</FieldLabel>
            <Input
              type="number"
              value={heightMm}
              onChange={(e) => onHeightChange(Math.max(10, Math.min(300, Number(e.target.value))))}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
              min={10}
              max={300}
            />
          </Field>
        </div>
      </div>

      <div>
        <h3 className="text-xs font-semibold text-pp-fg-muted uppercase mb-2">{t('labels.toolbox.labelShape')}</h3>
        <select
          value={labelShape}
          onChange={(e) => {
            const shape = e.target.value as LabelShape
            onShapeChange(shape)
            if (shape === 'circle') {
              // Force equal width/height for circle
              const size = Math.min(widthMm, heightMm)
              onWidthChange(size)
              onHeightChange(size)
            }
          }}
          className="min-h-[44px] xl:min-h-0 w-full px-2 py-1.5 text-[16px] sm:text-[16px] md:text-sm border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
        >
          <option value="rectangle">{t('labels.toolbox.shapes.rectangle')}</option>
          <option value="rounded-rectangle">{t('labels.toolbox.shapes.roundedRectangle')}</option>
          <option value="circle">{t('labels.toolbox.shapes.circle')}</option>
          <option value="oval">{t('labels.toolbox.shapes.oval')}</option>
        </select>
        {labelShape === 'rounded-rectangle' && (
          <div className="mt-2">
            <label className="text-[10px] text-pp-fg-muted">{t('labels.toolbox.cornerRadius')}</label>
            <Input
              type="number"
              value={cornerRadius ?? 5}
              onChange={(e) => onCornerRadiusChange(Math.max(1, Math.min(50, Number(e.target.value))))}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary rounded"
              min={1}
              max={50}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function ToolButton({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={onClick}
      className="h-auto min-h-[44px] xl:min-h-0 justify-start px-2 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-info-soft hover:border-pp-primary active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-info-soft dark:active:bg-pp-surface-3 rounded transition-colors w-full text-start"
    >
      {icon}
      {label}
    </Button>
  )
}
