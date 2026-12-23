'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { submission, type Submission } from '../attendance/submission'
import { button, touchTarget } from '../attendance/presentation'
import type { AppMessages } from '@/i18n/messages'

export const field = touchTarget + ' w-full rounded-lg border border-slate-500 px-3 py-2'
export const card = 'grid min-w-0 gap-3 rounded-xl border p-4 break-words'
export const group = 'flex flex-wrap items-center gap-2'
export const selected = button + ' aria-pressed:bg-teal-800 aria-pressed:text-white'
export type State = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'cancelled'
export type Item = {
  id: string; typeName: string; paid: boolean; startDate: string; endDate: string; state: State; version: number;
  reason?: string; requestReason?: string; canWithdraw?: boolean; slices: { year: number; days: number }[]
}
export type Slice = { year: number; days: number; available: number | null; projected: number | null; pending: number }
type Messages = AppMessages['staff']['leave']
type Key = { [K in keyof Messages]: Messages[K] extends string ? K : never }[keyof Messages]
const errors: Record<string, Key> = {
  SOURCE_CHANGED: 'stale', PERIOD_CHANGED: 'stale', ALREADY_DECIDED: 'stale', INVALID_MINUTES: 'invalidMinutes',
  STALE_VERSION: 'stale', DUPLICATE_TYPE: 'duplicate',
  BALANCE_UNSET: 'unset', INSUFFICIENT_DAYS: 'insufficient', PERIOD_PROTECTED: 'periodProtected',
  REQUEST_STALE: 'stale', INVALID_CURSOR: 'stale', IDEMPOTENCY_CONFLICT: 'stale', ROSTER_CHANGED: 'roster',
  BOOKING_DEPENDENCY: 'bookingDependency', DATE_CONFLICT: 'conflict', DATE_LIMIT: 'lookback', DATE_ORDER: 'dateOrder', INVALID_REQUEST: 'invalid', ROSTER_DAY_LIMIT: 'limit',
  ATTENDANCE_PAGE_SIZE_LIMIT: 'pageLimit', LEAVE_FORBIDDEN: 'denied', LEAVE_UNAVAILABLE: 'denied',
  UNAUTHENTICATED: 'denied', REPLAY_FORBIDDEN: 'denied', INVALID_IDEMPOTENCY_KEY: 'invalid',
}
export function errorKey(error: unknown) {
  return error instanceof Error ? errors[error.message] ?? 'error' : 'error'
}
export async function read<T>(url: string, signal?: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store', signal, ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.code)
  return data
}

export function useLeaveWrite(refresh: () => Promise<void>) {
  const t = useTranslations('staff.leave')
  const [retry, setRetry] = useState<Submission & { url: string }>()
  const [message, setMessage] = useState<Key>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  async function send(change: Submission & { url: string }) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const response = await fetch(change.url, {
        method: 'POST', body: change.body, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': change.key }
      })
      const data = await response.json()
      if (response.status >= 500 || !data) throw Error()
      setRetry(undefined)
      setMessage(response.ok ? data.state ?? 'saved' : errors[data.code] ?? 'error')
    } catch {
      setMessage('lost')
      setRetry(change)
    } finally {
      try { await refresh() } finally { lock.current = false; setBusy(false) }
    }
  }
  return {
    disabled: busy || !!retry, write: (url: string, body: object) => send({ ...submission(body), url }),
    status: <div aria-live="polite">{busy ? t('busy') : message && t(message)}
      {!busy && retry && <Button className={button} onClick={() => send(retry)}>{t('retry')}</Button>}
    </div>
  }
}

export function Projection({ slices }: { slices: Slice[] }) {
  const t = useTranslations('staff.leave')
  return slices.map(s => <div key={s.year} className={group}>
    <strong>{s.year} · {t('quantity', { days: s.days })}</strong>
    {s.available === null ? t('unset') : <>
      <span>{t('available', { value: String(s.available) })}</span>
      {s.pending !== undefined && <span>{t('reserved', { value: String(s.pending) })}</span>}
      <span>{t('projected', { value: String(s.projected) })}</span>
      {s.available < s.days && <strong>{t('insufficient')}</strong>}
    </>}
  </div>)
}
