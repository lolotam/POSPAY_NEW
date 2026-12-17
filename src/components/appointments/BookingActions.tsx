'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { button, primary } from '@/components/attendance/presentation'
import { useFormatting } from '@/hooks/useFormatting'
import { bookingApi, bookingRequest, bookingWrite, control, isDecisiveBookingError, useBookingError, type AppointmentBranch } from './booking-ui'
import { BookingDialog, BookingEditor, type BookingLine } from './BookingEditor'
import { invalidateServiceAppointmentNavigation } from './navigation'
import { usePendingBookingWrite } from './pending-write'
import type { BookingStatus } from './ServiceAppointments'

type Action = 'move' | 'cancel' | 'confirm' | 'arrive' | 'complete'
type History = { version: number; status: BookingStatus; startsAt: string; blockedUntil: string; reason: string | null }
type Detail = { id: string; version: number; branchId: string; staffUserId: string; startsAt: string; blockedUntil: string;
  scheduledDate: string; needsResolution: boolean; actions: Action[]; lines: BookingLine[]; events: History[]; nextCursor: string | null;
  destinations?: (AppointmentBranch & { nameAr: string | null })[]; canPreparePos?: boolean }
type StatusBody = { action: Exclude<Action, 'move'>; expectedVersion: number; reason?: string }

export function BookingActions({ id, branches, refresh, close, changed }: {
  id: string; branches: AppointmentBranch[]; refresh: number; close: () => void; changed: (destination?: string) => void
}) {
  const t = useTranslations('serviceAppointments')
  const locale = useLocale()
  const pathname = usePathname()
  const posPath = (pathname?.match(/^\/c\/[^/]+/)?.[0] ?? '') + '/pos'
  const text = useBookingError()
  const [data, setData] = useState<{ refresh: number; detail: Detail }>()
  const [moveDraft, setMoveDraft] = useState<{ detail: Detail; destinations: AppointmentBranch[] }>()
  const [reason, setReason] = useState('')
  const { pending, remember, clear } = usePendingBookingWrite<StatusBody>('status', id)
  const { pending: pendingMove } = usePendingBookingWrite('move', id)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const request = useRef<AbortController>(null)
  const detail = data?.detail.id === id ? data.detail : undefined
  const destinations = detail?.destinations?.map(row => ({ ...row, name: locale === 'ar' && row.nameAr || row.name })) ?? branches
  const branch = branches.find(row => row.id === detail?.branchId) ?? destinations.find(row => row.id === detail?.branchId)
  const canMove = !pending && (!!pendingMove || (!!branch && data?.refresh === refresh && detail?.actions.includes('move') === true))
  const format = useFormatting({ timeZone: branch?.timeZone })
  const path = bookingApi + '/' + encodeURIComponent(id)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const abort = new AbortController()
    request.current = abort
    bookingRequest<Detail>(path, { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) { setData({ refresh, detail: result }); setError('') } })
      .catch(cause => { if (!abort.signal.aborted) setError(text(cause)) })
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, refresh, retry])

  async function status(body: StatusBody) {
    if (!navigator.onLine) { setError(t('errors.offline')); return }
    const attempt = remember(body)
    setError('')
    try {
      await bookingRequest(path + '/status', bookingWrite('POST', attempt.body, attempt.key))
      clear(attempt)
      setReason('')
      invalidateServiceAppointmentNavigation()
      changed()
    } catch (cause) {
      if (isDecisiveBookingError(cause)) clear(attempt)
      setError(text(cause))
      requestAnimationFrame(() => alert.current?.focus())
    }
  }
  async function more() {
    const signal = request.current?.signal
    if (!detail?.nextCursor || !signal) return
    setError('')
    try {
      const next = await bookingRequest<Detail>(path + '?cursor=' + encodeURIComponent(detail.nextCursor), { signal })
      if (!signal.aborted) setData({ refresh, detail: { ...detail, events: [...detail.events, ...next.events], nextCursor: next.nextCursor } })
    } catch (cause) {
      if (!signal.aborted) setError(text(cause))
    }
  }

  return <section className="grid min-w-0 gap-4 rounded-xl border border-pp-border bg-pp-surface p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 ref={heading} tabIndex={-1} className="text-lg font-medium">{t('details')}</h2>
      <Button className={button} onClick={close}>{t('close')}</Button>
    </div>
    {error && <p ref={alert} role="alert" tabIndex={-1}>{error}</p>}
    {!detail && (error ? <Button className={button} onClick={() => setRetry(retry + 1)}>{t('retry')}</Button> : <p role="status">{t('loading')}</p>)}
    {pending && <Button className={primary} onClick={() => status(pending.body)}>{t('retryWrite')}</Button>}
    {detail && <>
      {detail.needsResolution && <div className="grid gap-1" role="status">
        <p>{t(detail.actions.includes('move') ? 'resolutionBefore' : 'resolutionAfter')}</p>
        <p>{t('ordinarySale')}</p>
      </div>}
      <p>{t('release')} <bdi>{format.formatDateTime(detail.blockedUntil)}</bdi></p>
      <ol className="grid gap-1">{detail.lines.map(line => <li key={line.position} className="break-words">
        {line.serviceName} · {t('lineTime', { duration: String(line.durationMinutes), buffer: String(line.bufferMinutes) })}
      </li>)}</ol>
      <div className="flex flex-wrap gap-2">
        <BookingDialog title={t('actions.move')} triggerVisible={canMove}
          onOpenChange={open => setMoveDraft(open ? { detail, destinations } : undefined)}>
          {dismiss => moveDraft && <BookingEditor branches={moveDraft.destinations} initialBranch={moveDraft.detail.branchId}
            initialDay={moveDraft.detail.scheduledDate} moving={moveDraft.detail}
            saved={destination => { dismiss(); changed(destination) }} />}
        </BookingDialog>
        {!pending && data?.refresh === refresh && <>
        {detail.canPreparePos && <Link className={button}
          href={`${posPath}?appointment=${encodeURIComponent(id)}&version=${detail.version}`}>{t('convertToPos')}</Link>}
        {detail.actions.filter(action => action !== 'move' && action !== 'cancel').map(action =>
          <BookingDialog key={action} title={t(`actions.${action}`)}>
            {dismiss => <div className="grid gap-2">
              <p>{t('confirmChange', { action: t(`actions.${action}`) })}</p>
              <Button className={primary} onClick={async () => {
                await status({ action, expectedVersion: detail.version })
                dismiss()
              }}>{t(`actions.${action}`)}</Button>
            </div>}
          </BookingDialog>
        )}
        {detail.actions.includes('cancel') && <BookingDialog title={t('actions.cancel')}>{dismiss => <div className="grid gap-2">
          <Field className="grid gap-1"><FieldLabel>{t('reason')}</FieldLabel>
            <Textarea className={control} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
          </Field>
          <Button className={primary} disabled={!reason.trim() || [...reason.trim()].length > 500} onClick={async () => {
            await status({ action: 'cancel', expectedVersion: detail.version, reason: reason.trim() })
            dismiss()
          }}>{t('cancelVisit')}</Button>
        </div>}</BookingDialog>}
        </>}
      </div>
      <h3 className="font-medium">{t('history')}</h3>
      <ol className="grid gap-2">
        {detail.events.map(event => <li key={event.version} className="grid gap-1 rounded-lg bg-pp-surface-2 p-3 break-words">
          <p>{t('version', { version: String(event.version) })} · {t(`status.${event.status}`)}</p>
          <p>{t('start')} <bdi>{format.formatDateTime(event.startsAt)}</bdi></p>
          <p>{t('release')} <bdi>{format.formatDateTime(event.blockedUntil)}</bdi></p>
          {event.reason && <p>{event.reason}</p>}
        </li>)}
      </ol>
      {data?.refresh === refresh && detail.nextCursor && <Button className={button} onClick={more}>{t('loadMore')}</Button>}
    </>}
  </section>
}
