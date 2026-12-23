'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { button } from '@/components/attendance/presentation'
import Link from 'next/link'
import { bookingApi, bookingRequest, bookingWrite, useBookingError, isDecisiveBookingError } from './booking-ui'
import { usePendingBookingWrite } from './pending-write'

type AttentionRow = {
  id: string; version: number; depositVersion: number; status: string; state: string
  startsAt: string; amount: string; currency: string; canDecide: boolean
  customerName?: string
}
type Attention = { count: number; rows: AttentionRow[] }

export function NoShowAttention({ customerId }: { customerId?: string }) {
  const t = useTranslations('serviceAppointments.noShow')
  const describe = useBookingError()
  const { pending, remember, clear } = usePendingBookingWrite<object, string>('no-show-attention', customerId)
  const [data, setData] = useState<Attention>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const writing = useRef(false)
  const invalidate = useCallback(() => { ++generation.current }, [])
  const path = bookingApi + '/attention' + (customerId ? '?customerId=' + encodeURIComponent(customerId) : '')
  const refresh = useCallback(async () => {
    const current = ++generation.current
    try {
      const result = await bookingRequest<Attention>(path)
      if (current === generation.current) setData(result)
    } catch { if (current === generation.current) setData(undefined) }
  }, [path])
  useEffect(() => {
    void refresh()
    const timer = setInterval(refresh, 30_000)
    return () => { invalidate(); clearInterval(timer) }
  }, [refresh, invalidate])

  async function act(row: AttentionRow, method?: 'credit' | 'refund') {
    const target = bookingApi + '/' + row.id + (method ? '/deposit/disposition' : '/status')
    const body = method ? { method, amount: row.amount, expectedAppointmentVersion: row.version,
      expectedDepositVersion: row.depositVersion } : { action: 'no_show', expectedVersion: row.version }
    return submit(target, body)
  }

  async function submit(target: string, body: object) {
    if (writing.current) return
    if (!navigator.onLine) { setError(describe(new Error('offline'))); return }
    const attempt = pending ?? remember(body, target)
    writing.current = true
    setBusy(true)
    setError('')
    try {
      await bookingRequest(attempt.display!, bookingWrite('POST', attempt.body, attempt.key))
      clear(attempt)
    } catch (cause) { if (isDecisiveBookingError(cause)) clear(attempt); setError(describe(cause)) }
    finally { await refresh(); writing.current = false; setBusy(false) }
  }

  if (!data && !pending && !error) return null
  if (customerId) return data ? <p>{t('count', { count: data.count })}</p> : null
  if (!data?.rows.length && !error && !pending) return null
  return <section className="grid gap-2 rounded-lg border border-pp-border p-3">
    <h3>{t('title')}</h3>
    {error && <p role="alert">{error}</p>}
    {pending && <Button className={button} disabled={busy} onClick={() => submit(pending.display!, pending.body)}>{t('retry')}</Button>}
    {data?.rows.map(row => <div key={row.id} className="grid gap-2 border-b border-pp-border py-2">
      <p>{row.status !== 'no_show' ? t('overdue') : row.state === 'refund_due' ? t('refundDue') : t('pending')}</p>
      <p>{row.customerName}</p>
      <Link className="inline-flex min-h-[44px] min-w-[44px] items-center underline" href={`./service-appointments?appointment=${encodeURIComponent(row.id)}`}>{t('openVisit')}</Link>
      <p>{row.amount} {row.currency}</p>
      {row.status !== 'no_show' && <Button className={button} disabled={busy || !!pending} onClick={() => act(row)}>{t('mark')}</Button>}
      {row.state === 'decision_due' && row.canDecide && <>
        <Button className={button} disabled={busy || !!pending} onClick={() => act(row, 'refund')}>{t('refund')}</Button>
        <Button className={button} disabled={busy || !!pending} onClick={() => act(row, 'credit')}>{t('credit')}</Button>
      </>}
    </div>)}
  </section>
}
