import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { kitchenOutputs, type KitchenOutput } from '@/lib/print/output-mode'

export function KitchenOutputField({restaurant,value,onChange}:{
  restaurant:boolean, value:KitchenOutput, onChange:(value:KitchenOutput)=>void
}) {
  const t = useTranslations('settings.kitchenOutput')
  if (!restaurant) return null
  return <fieldset className="min-w-0">
    <legend>{t('title')}</legend>
    <div className="grid gap-2 sm:grid-cols-2">
      {kitchenOutputs.map(mode => <Button type="button" key={mode}
        className="h-auto min-h-[44px] min-w-[44px] max-w-full whitespace-normal rounded border px-2 aria-pressed:border-pp-accent aria-pressed:font-bold"
        aria-pressed={mode===value} onClick={()=>onChange(mode)}>{t(mode)}</Button>)}
    </div>
    <p className="text-sm">{t('receipt')}</p>
  </fieldset>
}
