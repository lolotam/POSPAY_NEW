'use client'

import {restaurantCommandSucceeded} from '@/lib/pos/checkout-intent'
import { Button } from '@ui-sdk/react/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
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
  routingVersion?: number
  stationPortionId?: string | null
  stationId?: string | null
  stationName?: string | null
  stationNameAr?: string | null
}

export function Retractions({
  fetcher = fetch,
  visible,
  printable,
  readOnly = false,
  branchId,
  stationId,
  allStations,
  expectedScope,
}: {
  readOnly?: boolean
  printable?: (id: string) => boolean
  fetcher?: typeof fetch
  visible?: (branchId: string) => boolean
  branchId?: string
  stationId?: string
  allStations?: boolean
  expectedScope?: string | null
}) {
  const t = useTranslations('restaurant.drawer')
  const printing = useTranslations('restaurant.printing')
  const tStations = useTranslations('restaurant.kitchen.stations')
  const sales = useTranslations('sales')
  const locale = useLocale()
  const [notices,setNotices] = useState<Notice[]>([])
  const [failed,setFailed] = useState(false)
  const [mismatch,setMismatch] = useState(false)
  const [busyIds,setBusyIds] = useState<Record<string, boolean>>({})
  const inFlight = useRef(new Set<string>())
  const keys = useRef(new Map<string,string>())
  const generation = useRef(0)
  const scopeGen = useRef(0)
  const path = (() => {
    if (!branchId) return '/api/kitchen-orders/retractions'
    const params = new URLSearchParams({ branchId })
    if (stationId) params.set('stationId', stationId)
    return '/api/kitchen-orders/retractions?' + params.toString()
  })()
  const reload = useCallback(async (preserveError = false) => {
    const current = ++generation.current
    try {
      const response = await fetcher(path)
      if (current === generation.current && [401,403].includes(response.status)) setNotices([])
      const scopeHeader = response.headers?.get?.('X-Kitchen-Scope')
      if (expectedScope && scopeHeader && scopeHeader !== expectedScope) {
        if (current === generation.current) {
          setNotices([])
          setMismatch(false)
          setFailed(true)
        }
        return
      }
      if (!response.ok) throw new Error()
      const rows = await response.json()
      if (!Array.isArray(rows)) throw new Error()
      if (current === generation.current) {
        setNotices(rows)
        if (!preserveError) {
          setFailed(false)
          setMismatch(false)
        }
      }
    } catch {
      if (current === generation.current) {
        setMismatch(false)
        setFailed(true)
      }
    }
  }, [fetcher, path, expectedScope])
  useEffect(() => {
    const activeGeneration = generation
    const activeScopeGen = scopeGen
    const onRefresh = () => { void reload() }
    void reload()
    const timer = setInterval(onRefresh, 15000)
    window.addEventListener('online', onRefresh)
    return () => { ++activeGeneration.current; ++activeScopeGen.current; clearInterval(timer); window.removeEventListener('online', onRefresh) }
  }, [reload])

  async function acknowledge(row: Notice) {
    if (inFlight.current.has(row.id)) return
    const id = row.id
    const activeScope = scopeGen.current
    inFlight.current.add(id)
    const key = keys.current.get(id) ?? crypto.randomUUID()
    keys.current.set(id,key)
    setBusyIds(prev => ({ ...prev, [id]: true }))
    const body = stationId
      ? JSON.stringify({ stationId })
      : allStations || row.routingVersion === 1
        ? JSON.stringify({ allStations: true })
        : '{}'
    try {
      const response = await fetcher('/api/kitchen-orders/retractions/'+id+'/acknowledge',{method:'POST',body,
        headers:{'Content-Type':'application/json','Idempotency-Key':key}})
      if (activeScope !== scopeGen.current) return
      if (response.status === 409) {
        const data = (typeof response.json === 'function'
          ? await response.json().catch(() => null)
          : null) as { code?: unknown } | null
        if (activeScope !== scopeGen.current) return
        keys.current.delete(id)
        setMismatch(data?.code === 'KITCHEN_STATION_MISMATCH')
        setFailed(true)
        await reload(true)
        return
      }
      if (!response.ok) throw new Error()
      const result = await response.json()
      if (activeScope !== scopeGen.current) return
      if (result.id !== id || !restaurantCommandSucceeded('acknowledge',result)) throw new Error()
      keys.current.delete(id)
      if (activeScope !== scopeGen.current) return
      await reload()
    } catch {
      if (activeScope !== scopeGen.current) return
      setMismatch(false)
      setFailed(true)
    } finally {
      inFlight.current.delete(id)
      if (activeScope === scopeGen.current) {
        setBusyIds(prev => {
          const next = { ...prev }
          delete next[id]
          return next
        })
      }
    }
  }

  function stationLabel(row: Notice): string {
    const name = locale === 'ar'
      ? row.stationNameAr || row.stationName
      : row.stationName || row.stationNameAr
    return name || tStations('general')
  }

  return <section aria-label={t('withdraw')} className="max-h-[32dvh] min-w-0 shrink-0 overflow-y-auto">
    {failed && <p role="alert">{mismatch ? t('noticeMismatch') : t('noticeError')}</p>}
    {notices.filter(row=>!visible || visible(row.branchId)).map(row => {
      const reason = restaurantReasonKey(row.reason)
      const label = stationLabel(row)
      return <div className="bg-pp-warning-soft p-2 flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere] [&>*]:min-w-0 [&>*]:max-w-full" key={row.id}>
        <strong>{t('withdraw')} · <bdi>{publicNumber(row.orderNo)}</bdi> · {row.batchNo??printing('legacy')}</strong>
        {row.routingVersion === 1 || row.stationName || row.stationNameAr ? (
          <span dir={locale === 'ar' ? 'rtl' : 'ltr'} aria-label={t('noticeStation', { station: label })}
            className="rounded bg-pp-surface px-1.5 py-0.5 text-xs font-medium text-pp-fg">
            <bdi>{t('noticeStation', { station: label })}</bdi>
          </span>
        ) : row.routingVersion === 0 && (stationId || allStations) ? (
          <span dir={locale === 'ar' ? 'rtl' : 'ltr'} aria-label={t('noticeStation', { station: tStations('general') })}
            className="rounded bg-pp-surface px-1.5 py-0.5 text-xs font-medium text-pp-fg">
            <bdi>{t('noticeStation', { station: tStations('general') })}</bdi>
          </span>
        ) : null}
        <span>{row.quantity} × {row.itemName} {row.modifiers?.map(m=>m.name).join(', ')} {row.notes}</span>
        <span className="min-w-0 break-words max-sm:basis-full">{reason ? sales(reason) : row.reason}</span>
        {printable?.(row.branchId) && <KitchenPrintActions onlyVoid branchId={row.branchId} mode="kitchen_pc" screen="kds"
          batch={{id:row.kitchenOrderId,orderNo:row.orderNo,batchNo:row.batchNo,withdrawals:[row]}}/>}
        {!readOnly && <Button className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3 bg-pp-surface rounded" disabled={!!busyIds[row.id]}
          onClick={()=>void acknowledge(row)}>{t('acknowledge')}</Button>}
      </div>
    })}
  </section>
}
