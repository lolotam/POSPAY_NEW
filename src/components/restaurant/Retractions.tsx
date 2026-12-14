'use client'

import {restaurantCommandSucceeded} from '@/lib/pos/checkout-intent'
import { Button } from '@ui-sdk/react/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { restaurantReasonKey } from '@/components/modals/cancellation-reasons'

import { publicNumber } from '@/lib/print/documents'
import { KitchenPrintActions } from './KitchenPrintActions'

interface Notice {
  kitchenOrderId:string
  branchId:string
  id: string
  orderNo: string
  itemName: string
  quantity: number
  notes?: string
  modifiers?: {name:string}[]
  reason: string
  batchNo?: number|null
}

export function Retractions({fetcher = fetch,visible,printable,readOnly=false}:{readOnly?:boolean,printable?:(id:string)=>boolean,fetcher?:typeof fetch,visible?:(branchId:string)=>boolean}) {
  const t = useTranslations('restaurant.drawer')
  const printing = useTranslations('restaurant.printing')
  const sales = useTranslations('sales')
  const [notices,setNotices] = useState<Notice[]>([])
  const [failed,setFailed] = useState(false)
  const [busy,setBusy] = useState<string>()
  const keys = useRef(new Map<string,string>())
  const generation = useRef(0)
  const path = '/api/kitchen-orders/retractions'
  const reload = useCallback(async () => {
    const current = ++generation.current
    try {
      const response = await fetcher(path)
      if (current===generation.current && [401,403].includes(response.status)) setNotices([])
      if (!response.ok) throw new Error()
      const rows = await response.json()
      if (!Array.isArray(rows)) throw new Error()
      if (current === generation.current) {
        setNotices(rows)
        setFailed(false)
      }
    } catch {
      if (current === generation.current) setFailed(true)
    }
  }, [fetcher])
  useEffect(() => {
    const activeGeneration = generation
    void reload()
    const timer = setInterval(reload,15000)
    window.addEventListener('online',reload)
    return () => { ++activeGeneration.current; clearInterval(timer); window.removeEventListener('online',reload) }
  },[reload])

  async function acknowledge(id:string) {
    const key = keys.current.get(id) ?? crypto.randomUUID()
    keys.current.set(id,key)
    setBusy(id)
    try {
      const response = await fetcher(path+'/'+id+'/acknowledge',{method:'POST',body:'{}',
        headers:{'Content-Type':'application/json','Idempotency-Key':key}})
      if (!response.ok) throw new Error()
      const result = await response.json()
      if (result.id !== id || !restaurantCommandSucceeded('acknowledge',result)) throw new Error()
      keys.current.delete(id)
      await reload()
    } catch {
      setFailed(true)
    } finally {
      setBusy(undefined)
    }
  }

  return <section aria-label={t('withdraw')} className="max-h-[32dvh] min-w-0 shrink-0 overflow-y-auto">
    {failed && <p role="alert">{t('noticeError')}</p>}
    {notices.filter(row=>!visible || visible(row.branchId)).map(row => {
      const reason = restaurantReasonKey(row.reason)
      return <div className="bg-pp-warning-soft p-2 flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere] [&>*]:min-w-0 [&>*]:max-w-full" key={row.id}>
        <strong>{t('withdraw')} · <bdi>{publicNumber(row.orderNo)}</bdi> · {row.batchNo??printing('legacy')}</strong>
        <span>{row.quantity} × {row.itemName} {row.modifiers?.map(m=>m.name).join(', ')} {row.notes}</span>
        <span className="min-w-0 break-words max-sm:basis-full">{reason ? sales(reason) : row.reason}</span>
        {printable?.(row.branchId) && <KitchenPrintActions onlyVoid branchId={row.branchId} mode="kitchen_pc" screen="kds"
          batch={{id:row.kitchenOrderId,orderNo:row.orderNo,batchNo:row.batchNo,withdrawals:[row]}}/>}
        {!readOnly && <Button className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3 bg-pp-surface rounded" disabled={!!busy}
          onClick={()=>void acknowledge(row.id)}>{t('acknowledge')}</Button>}
      </div>
    })}
  </section>
}
