'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { useLocale, useTranslations } from 'next-intl'
import type { OpenRegisterOrder } from '@/lib/pos/restaurant-open-orders'
import { useAllowedOrderTypes } from '@/hooks/usePermission'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { KitchenStationProgress } from '@/components/restaurant/KitchenStationProgress'
import { SCOPE_RECONNECTED_EVENT } from '@/lib/websocket/client'
import { hasVisibleStationProgress } from '@/lib/pos/kitchen-station-progress'

export const openOrderControl = 'min-h-[44px] min-w-[44px] rounded-md border border-pp-border px-3'
const OPEN_ORDERS_REFRESH_MS = 15000

export function OpenOrdersDialog({ branchId, resumeDisabled, onResume }: {
  branchId: string
  resumeDisabled: boolean
  onResume: (order: OpenRegisterOrder) => void
}) {
  const t = useTranslations('posCheckout.openOrders')
  const locale = useLocale()
  // The order types the person may take, as the server decided them: the
  // order of a type the role never takes cannot be resumed on the register.
  const allowedOrderTypes = useAllowedOrderTypes()
  const [open, setOpen] = useState(false)
  const [staleOnly, setStaleOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{
    url: string
    revision: number
    data?: OpenRegisterOrder[]
    hasNext?: boolean
  } | null>(null)
  const inFlightRef = useRef(false)
  const query = new URLSearchParams({ openRegisterBranchId: branchId, page: String(page), pageSize: '20' })
  if (staleOnly) query.set('staleOnly', 'true')
  const url = '/api/restaurant-orders?' + query
  const current = result?.url === url ? result : null
  const refreshing = open && (!current || current.revision !== revision)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    inFlightRef.current = true
    fetch(url, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('Open orders unavailable')
      const { data, hasNext } = await response.json()
      if (!controller.signal.aborted) {
        inFlightRef.current = false
        setResult({ url, revision, data, hasNext })
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        inFlightRef.current = false
        setResult({ url, revision })
      }
    })
    return () => {
      controller.abort()
      inFlightRef.current = false
    }
  }, [open, url, revision])

  useEffect(() => {
    if (!open) return
    const refreshWhenIdle = () => {
      if (!document.hidden && !inFlightRef.current) setRevision(value => value + 1)
    }
    const refreshOnReconnect = () => {
      if (!document.hidden) setRevision(value => value + 1)
    }
    const interval = window.setInterval(refreshWhenIdle, OPEN_ORDERS_REFRESH_MS)
    document.addEventListener('visibilitychange', refreshWhenIdle)
    window.addEventListener('online', refreshOnReconnect)
    window.addEventListener(SCOPE_RECONNECTED_EVENT, refreshOnReconnect)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshWhenIdle)
      window.removeEventListener('online', refreshOnReconnect)
      window.removeEventListener(SCOPE_RECONNECTED_EVENT, refreshOnReconnect)
    }
  }, [open])

  return (
    <Dialog open={open} modal onOpenChange={next => {
      if (next) {
        setPage(1)
        setStaleOnly(false)
        setResult(null)
        setRevision(value => value + 1)
      }
      setOpen(next)
    }}>
      <DialogTrigger className={openOrderControl}>{t('title')}</DialogTrigger>
      <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)]" />
      <DialogContent dir={locale === 'ar' ? 'rtl' : 'ltr'}
        className="fixed inset-x-[12px] top-[8dvh] z-50 mx-auto max-h-[84dvh] max-w-[680px] space-y-3 overflow-y-auto rounded-lg bg-pp-surface p-[16px] text-pp-fg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DialogTitle className="font-bold">{t('title')}</DialogTitle>
          <DialogClose className={openOrderControl}>{t('close')}</DialogClose>
        </div>
        <Button className={openOrderControl + ' aria-pressed:bg-pp-info-soft'} aria-pressed={staleOnly}
          onClick={() => { setStaleOnly(!staleOnly); setPage(1) }}>
          {t('staleOnly')}
        </Button>
        {!current && <p role="status">{t('loading')}</p>}
        {current && !current.data && <div>
          <p role="alert">{t('loadFailed')}</p>
          <Button className={openOrderControl} onClick={() => { setResult(null); setRevision(value => value + 1) }}>{t('retry')}</Button>
        </div>}
        {current?.data?.length === 0 && <p>{t('empty')}</p>}
        {!!current?.data?.length && <ul className="divide-y divide-pp-border">
          {current.data.map(order => (
            <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 break-words">
                <bdi className="font-semibold">{order.orderNo}</bdi>
                <p>{t(order.orderType)}</p>
                {order.stale && <p className="font-semibold">{t('stale')}</p>}
                {order.blocked && <p>{t('unavailable')}</p>}
                {hasVisibleStationProgress(order.stationProgress) && (
                  <KitchenStationProgress
                    progress={refreshing ? null : order.stationProgress}
                    statusState={refreshing ? 'loading' : undefined}
                    orderNo={order.orderNo}
                    compact
                    className="mt-1"
                  />
                )}
              </div>
              <Button className={openOrderControl}
                disabled={resumeDisabled || order.blocked || !allowedOrderTypes.includes(order.orderType as RestaurantOrderType)}
                aria-label={t('resumeOrder', { number: order.orderNo })}
                onClick={() => { onResume(order); setOpen(false) }}>{t('resume')}</Button>
            </li>
          ))}
        </ul>}
        {(page > 1 || current?.hasNext) && <div className="flex flex-wrap gap-2">
          <Button className={openOrderControl} disabled={page === 1} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
          <Button className={openOrderControl} disabled={!current?.hasNext} onClick={() => setPage(page + 1)}>{t('next')}</Button>
        </div>}
      </DialogContent>
    </Dialog>
  )
}
