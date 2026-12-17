'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'

export type InitialLine = { itemId: string; quantity: number; unitPrice: string }
interface Product { id: string; name: string; sellingPrice: string }

export function FirstOrderItem({ items, value, onChange }: {
  items?: Product[]
  value: InitialLine | null
  onChange: (line: InitialLine) => void
}) {
  const t = useTranslations('restaurant.orders.create')
  const [products, setProducts] = useState<Product[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (items) return
    const controller = new AbortController()
    fetch('/api/items?all=true&type=product', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Menu unavailable')
      const result = await response.json()
      setProducts(Array.isArray(result) ? result : result.data)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [items])
  return <fieldset>
    <legend className="text-sm font-medium">{t('firstItem')}</legend>
    {failed && <p role="alert">{t('menuFailed')}</p>}
    <div className="max-h-40 overflow-auto grid grid-cols-2 gap-2">
      {(items ?? products).map(item => (
        <Button key={item.id} type="button" aria-pressed={value?.itemId === item.id}
          className="min-h-[44px] min-w-[44px] rounded border border-pp-border p-2 text-sm aria-pressed:bg-pp-info-soft"
          onClick={() => onChange({itemId:item.id, quantity:1, unitPrice:String(item.sellingPrice)})}>
          {item.name}
        </Button>
      ))}
    </div>
  </fieldset>
}
