'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { button, primary } from '@/components/attendance/presentation'
import { useFormatting } from '@/hooks/useFormatting'
import { bookingApi, bookingRequest, BookingRequestError, bookingWrite, control, useBookingError, type AppointmentBranch } from './booking-ui'
import { BookingDialog, BookingEditor, type BookingLine } from './BookingEditor'
import { invalidateServiceAppointmentNavigation } from './navigation'
import type { BookingStatus } from './ServiceAppointments'

type Action = 'move' | 'cancel' | 'confirm' | 'arrive' | 'complete'
type History = { version: number; status: BookingStatus; startsAt: string; blockedUntil: string; reason: string | null }
type Detail = { id: string; version: number; branchId: string; staffUserId: string; startsAt: string; blockedUntil: string;
  scheduledDate: string; needsResolution: boolean; actions: Action[]; lines: BookingLine[]; events: History[]; nextCursor: string | null;
  destinations?: (AppointmentBranch & { nameAr: string | null })[] }
type Attempt = { key: string; body: { action: Exclude<Action, 'move'>; expectedVersion: number; reason?: string } }

export function BookingActions({ id, branches, refresh, close, changed }: {
  id: string; branches: AppointmentBranch[]; refresh: number; close: () => void; changed: () => void
}) {
  const t = useTranslations('serviceAppointments')
  const locale = useLocale()
  const text = useBookingError()
  const [data, setData] = useState<{ refresh: number; detail: Detail }>()
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState<Attempt>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const request = useRef<AbortController>(null)
  const detail = data?.refresh === refresh ? data.detail : undefined
  const destinations = detail?.destinations?.map(row => ({ ...row, name: locale === 'ar' && row.nameAr || row.name })) ?? branches
  const branch = branches.find(row => row.id === detail?.branchId) ?? destinations.find(row => row.id === detail?.branchId)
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

  async function status(attempt: Attempt) {
    if (!navigator.onLine) { setError(t('errors.offline')); return }
    setError('')
    try {
      await bookingRequest(path + '/status', bookingWrite('POST', attempt.body, attempt.key))
      setPending(undefined)
      setReason('')
      invalidateServiceAppointmentNavigation()
      changed()
    } catch (cause) {
      if (!(cause instanceof BookingRequestError) || ['REQUEST_IN_PROGRESS', 'BOOKING_DEPENDENCY_UNAVAILABLE'].includes(cause.code)) {
        setPending(attempt)
      } else setPending(undefined)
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
    {pending && <Button className={primary} onClick={() => status(pending)}>{t('retryWrite')}</Button>}
    {detail && <>
      {detail.needsResolution && <div className="grid gap-1" role="status">
        <p>{t(detail.actions.includes('move') ? 'resolutionBefore' : 'resolutionAfter')}</p>
        <p>{t('ordinarySale')}</p>
      </div>}
      <p>{t('release')} <bdi>{format.formatDateTime(detail.blockedUntil)}</bdi></p>
      <ol className="grid gap-1">{detail.lines.map(line => <li key={line.position} className="break-words">
        {line.serviceName} · {t('lineTime', { duration: String(line.durationMinutes), buffer: String(line.bufferMinutes) })}
      </li>)}</ol>
      {!pending && <div className="flex flex-wrap gap-2">
        {detail.actions.includes('move') && branch && <BookingDialog title={t('actions.move')}>
          {dismiss => <BookingEditor branches={destinations} initialBranch={branch.id} initialDay={detail.scheduledDate} moving={detail}
            saved={() => { dismiss(); changed() }} />}
        </BookingDialog>}
        {detail.actions.filter(action => action !== 'move' && action !== 'cancel').map(action =>
          <BookingDialog key={action} title={t(`actions.${action}`)}>
            {dismiss => <div className="grid gap-2">
              <p>{t('confirmChange', { action: t(`actions.${action}`) })}</p>
              <Button className={primary} onClick={async () => {
                await status({ key: crypto.randomUUID(), body: { action, expectedVersion: detail.version } })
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
            await status({ key: crypto.randomUUID(), body: { action: 'cancel', expectedVersion: detail.version, reason: reason.trim() } })
            dismiss()
          }}>{t('cancelVisit')}</Button>
        </div>}</BookingDialog>}
      </div>}
      <h3 className="font-medium">{t('history')}</h3>
      <ol className="grid gap-2">
        {detail.events.map(event => <li key={event.version} className="grid gap-1 rounded-lg bg-pp-surface-2 p-3 break-words">
          <p>{t('version', { version: String(event.version) })} · {t(`status.${event.status}`)}</p>
          <p>{t('start')} <bdi>{format.formatDateTime(event.startsAt)}</bdi></p>
          <p>{t('release')} <bdi>{format.formatDateTime(event.blockedUntil)}</bdi></p>
          {event.reason && <p>{event.reason}</p>}
        </li>)}
      </ol>
      {detail.nextCursor && <Button className={button} onClick={more}>{t('loadMore')}</Button>}
    </>}
  </section>
}
