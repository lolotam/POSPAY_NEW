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
import { DepositRefund } from './DepositRefund'
import { DepositCollection } from './DepositCollection'
import { DepositAuthority } from './DepositAuthority'
import { invalidateServiceAppointmentNavigation } from './navigation'
import { usePendingBookingWrite } from './pending-write'
import type { BookingStatus } from './ServiceAppointments'

type Action = 'move' | 'cancel' | 'confirm' | 'arrive' | 'complete' | 'no_show'
type History = { version: number; status: BookingStatus; startsAt: string; blockedUntil: string; reason: string | null }
type Detail = { id: string; version: number; branchId: string; staffUserId: string; startsAt: string; blockedUntil: string;
  scheduledDate: string; needsResolution: boolean; actions: Action[]; lines: BookingLine[]; events: History[]; nextCursor: string | null;
  destinations?: (AppointmentBranch & { nameAr: string | null })[]; canPreparePos?: boolean;
  /** The branch that collected the deposit of the appointment. */
  collectingBranchId?: string | null; /** The person may collect a deposit at that branch. */
  canCollect?: boolean
  /** The person may see the card of the deposit (they may view or schedule the appointment). */
  canSeeDeposit?: boolean }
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
  const [readError, setReadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [openAction, setOpenAction] = useState<StatusBody['action'] | null>(null)
  const inFlight = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const request = useRef<AbortController>(null)
  const detail = data?.detail.id === id ? data.detail : undefined
  const destinations = detail?.destinations?.map(row => ({ ...row, name: locale === 'ar' && row.nameAr || row.name })) ?? branches
  const branch = branches.find(row => row.id === detail?.branchId) ?? destinations.find(row => row.id === detail?.branchId)
  const canMove = !busy && !pending && (!!pendingMove || (!!branch && data?.refresh === refresh && detail?.actions.includes('move') === true))
  const showStatusActions = (!pending || busy) && data?.refresh === refresh
  const dialogShown = openAction !== null && showStatusActions && detail?.actions.includes(openAction)
  if (openAction !== null && !dialogShown) setOpenAction(null)
  const actionAlert = actionError && <p ref={alert} role="alert" tabIndex={-1}>{actionError}</p>
  const format = useFormatting({ timeZone: branch?.timeZone })
  const path = bookingApi + '/' + encodeURIComponent(id)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const abort = new AbortController()
    request.current = abort
    bookingRequest<Detail>(path, { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) { setData({ refresh, detail: result }); setReadError('') } })
      .catch(cause => { if (!abort.signal.aborted) setReadError(text(cause)) })
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, refresh, retry])

  function changeOpenAction(action: StatusBody['action'] | null) {
    setOpenAction(action)
    setActionError('')
  }

  async function status(body: StatusBody, dismiss?: () => void) {
    if (inFlight.current) return
    if (!navigator.onLine) { setActionError(t('errors.offline')); return }
    inFlight.current = true
    setBusy(true)
    const attempt = remember(body)
    setActionError('')
    try {
      await bookingRequest(path + '/status', bookingWrite('POST', attempt.body, attempt.key))
      clear(attempt)
      setReason('')
      dismiss?.()
      invalidateServiceAppointmentNavigation()
      changed()
    } catch (cause) {
      if (isDecisiveBookingError(cause)) clear(attempt)
      else dismiss?.()
      setActionError(text(cause))
      requestAnimationFrame(() => alert.current?.focus())
    } finally { inFlight.current = false; setBusy(false) }
  }
  async function more() {
    const signal = request.current?.signal
    if (!detail?.nextCursor || !signal) return
    setReadError('')
    try {
      const next = await bookingRequest<Detail>(path + '?cursor=' + encodeURIComponent(detail.nextCursor), { signal })
      if (!signal.aborted) setData({ refresh, detail: { ...detail, events: [...detail.events, ...next.events], nextCursor: next.nextCursor } })
    } catch (cause) {
      if (!signal.aborted) setReadError(text(cause))
    }
  }

  return <section className="grid min-w-0 gap-4 rounded-xl border border-pp-border bg-pp-surface p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 ref={heading} tabIndex={-1} className="text-lg font-medium">{t('details')}</h2>
      <Button className={button} onClick={close}>{t('close')}</Button>
    </div>
    {readError && <p role="alert">{readError}</p>}
    {!dialogShown && actionAlert}
    {!detail && (readError ? <Button className={button} onClick={() => setRetry(retry + 1)}>{t('retry')}</Button> : <p role="status">{t('loading')}</p>)}
    {pending && <Button className={primary} disabled={busy} onClick={() => status(pending.body)}>{t('retryWrite')}</Button>}
    {detail && <>
      <DepositAuthority appointmentId={id} branches={branches} refresh={refresh} />
      {/* Station 4.11 (Carbon round 4, finding 9): the card of the deposit is
          shown to the people who may view the appointment or schedule it. The
          tools of the collection stay inside the card: they are the ones the
          answer of GET /[id]/deposit offers (canAgree and methods).

          The card is only offered to the people the server named: the card
          reads the deposit on its own, so a card that the server did not
          offer would read a deposit nobody may see and would take the alert
          of the panel away from the actions of the appointment. */}
      {(detail.canSeeDeposit === true || detail.canCollect === true) &&
        <DepositCollection appointmentId={id} refresh={refresh} />}
      <DepositRefund key={detail.collectingBranchId ?? detail.branchId}
        branchId={detail.collectingBranchId ?? detail.branchId} appointmentId={id} refresh={refresh} />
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
        {showStatusActions && <>
        {!pending && detail.canPreparePos && <Link className={button}
          href={`${posPath}?appointment=${encodeURIComponent(id)}&version=${detail.version}`}>{t('convertToPos')}</Link>}
        {detail.actions.filter(action => action !== 'move' && action !== 'cancel').map(action =>
          <BookingDialog key={action} title={t(`actions.${action}`)} triggerDisabled={busy}
            onOpenChange={open => changeOpenAction(open ? action : null)}>
            {dismiss => <div className="grid gap-2">
              <p>{t('confirmChange', { action: t(`actions.${action}`) })}</p>
              {openAction === action && actionAlert}
              <Button className={primary} disabled={busy} onClick={() => status({ action, expectedVersion: detail.version }, dismiss)}>
                {t(`actions.${action}`)}
              </Button>
            </div>}
          </BookingDialog>
        )}
        {detail.actions.includes('cancel') && <BookingDialog title={t('actions.cancel')} triggerDisabled={busy}
          onOpenChange={open => changeOpenAction(open ? 'cancel' : null)}>{dismiss => <div className="grid gap-2">
          {openAction === 'cancel' && actionAlert}
          <Field className="grid gap-1"><FieldLabel>{t('reason')}</FieldLabel>
            <Textarea className={control} disabled={busy} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
          </Field>
          <Button className={primary} disabled={busy || !reason.trim() || [...reason.trim()].length > 500}
            onClick={() => status({ action: 'cancel', expectedVersion: detail.version, reason: reason.trim() }, dismiss)}>
            {t('cancelVisit')}
          </Button>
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
