'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { Plus, Trash2 } from 'lucide-react'
import { button, touchTarget } from '@/components/attendance/presentation'
import {
  DELIVERY_AREA_NAME_MAX,
  DELIVERY_MAX_AREAS,
} from '@/lib/validation/schemas/restaurant-delivery'

export interface DeliveryAreaDraft {
  key: string
  id?: string
  nameAr: string
  nameEn: string
  fee: string
  minimumOrder: string
  freeDeliveryFrom: string
  isActive: boolean
}

interface DeliveryAreaEditorProps {
  areas: DeliveryAreaDraft[]
  currency: string
  disabled?: boolean
  onChange: (areas: DeliveryAreaDraft[]) => void
}

const control =
  touchTarget +
  ' w-full min-w-0 rounded-lg border border-pp-border-strong bg-pp-surface px-3 py-2 text-sm text-pp-fg'

function newArea(): DeliveryAreaDraft {
  return {
    key: crypto.randomUUID(),
    nameAr: '',
    nameEn: '',
    fee: '',
    minimumOrder: '',
    freeDeliveryFrom: '',
    isActive: true,
  }
}

export function DeliveryAreaEditor({
  areas,
  currency,
  disabled = false,
  onChange,
}: DeliveryAreaEditorProps) {
  const t = useTranslations('restaurant.deliverySettings')

  function updateArea(index: number, patch: Partial<DeliveryAreaDraft>) {
    onChange(areas.map((area, i) => (i === index ? { ...area, ...patch } : area)))
  }

  function addArea() {
    onChange([...areas, newArea()])
  }

  function removeArea(index: number) {
    onChange(areas.filter((_, i) => i !== index))
  }

  return (
    <section className="grid min-w-0 gap-3 rounded-xl border border-pp-border bg-pp-surface p-3">
      <header className="grid min-w-0 gap-1">
        <h2 className="text-lg font-semibold">{t('areasTitle')}</h2>
        <p className="text-sm text-pp-fg-soft">{t('areasHelp')}</p>
        <p className="text-xs text-pp-fg-soft">
          {t('currency')}: <bdi>{currency}</bdi>
        </p>
      </header>
      {areas.length === 0 && <p className="text-sm text-pp-fg-soft">{t('noAreas')}</p>}
      {areas.map((area, index) => (
        <div
          key={area.key}
          role="group"
          aria-label={t('areaGroup', { index: index + 1 })}
          className="grid min-w-0 gap-3 rounded-lg border border-pp-border p-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          <label className="grid min-w-0 gap-1 text-sm">
            <span>{t('nameAr')}</span>
            <Input
              className={control}
              dir="auto"
              value={area.nameAr}
              onValueChange={(value) => updateArea(index, { nameAr: value })}
              disabled={disabled}
              maxLength={DELIVERY_AREA_NAME_MAX}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span>{t('nameEn')}</span>
            <Input
              className={control}
              dir="auto"
              value={area.nameEn}
              onValueChange={(value) => updateArea(index, { nameEn: value })}
              disabled={disabled}
              maxLength={DELIVERY_AREA_NAME_MAX}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span>{t('fee')}</span>
            <Input
              className={control}
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              value={area.fee}
              onValueChange={(value) => updateArea(index, { fee: value })}
              disabled={disabled}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span>{t('minimumOrder')}</span>
            <Input
              className={control}
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              value={area.minimumOrder}
              onValueChange={(value) => updateArea(index, { minimumOrder: value })}
              disabled={disabled}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span>{t('freeDeliveryFrom')}</span>
            <Input
              className={control}
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              value={area.freeDeliveryFrom}
              onValueChange={(value) => updateArea(index, { freeDeliveryFrom: value })}
              disabled={disabled}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3">
            <div className="flex min-h-[44px] items-center gap-2 text-sm">
              <Switch
                checked={area.isActive}
                onCheckedChange={(next) => updateArea(index, { isActive: next })}
                disabled={disabled}
                aria-label={`${t('active')} ${index + 1}`}
                className="min-h-[44px] min-w-[44px]"
              >
                <SwitchThumb />
              </Switch>
              <span>{t('active')}</span>
            </div>
            <Button
              type="button"
              className={button + ' inline-flex items-center gap-2'}
              onClick={() => removeArea(index)}
              disabled={disabled}
            >
              <Trash2 size={16} aria-hidden />
              {t('removeArea')}
            </Button>
          </div>
        </div>
      ))}
      <div>
        <Button
          type="button"
          className={button + ' inline-flex items-center gap-2'}
          onClick={addArea}
          disabled={disabled || areas.length >= DELIVERY_MAX_AREAS}
        >
          <Plus size={16} aria-hidden />
          {t('addArea')}
        </Button>
      </div>
    </section>
  )
}
