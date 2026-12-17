'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { button, primary } from '@/components/attendance/presentation'
import { useFormatting } from '@/hooks/useFormatting'
import { invalidateServiceAppointmentNavigation } from './navigation'
import {
  bookingApi, bookingRequest, bookingWrite, BookingDate, BookingPicker, BookingRequestError, BookingSelect, BookingTime,
  type AppointmentBranch, type BookingOption, useBookingError,
} from './booking-ui'

export type BookingLine = { itemId: string; serviceName: string; position: number; durationMinutes: number; bufferMinutes: number }
type MoveBooking = { id: string; version: number; branchId: string; staffUserId: string; lines: BookingLine[] }
type Preview = { previewRevision: string; startsAt: string; serviceEndsAt: string; blockedUntil: string;
  timeZone: string; branchTimeZone: string; offsetMinutes: number }
const dialog = 'fixed inset-x-3 top-[5dvh] z-50 mx-auto grid max-h-[90dvh] w-auto max-w-2xl gap-4 overflow-auto rounded-xl border border-pp-border bg-pp-surface p-4 shadow-xl sm:p-6'

export function BookingDialog({ title, children, triggerVisible = true }: {
  title: string; children: (close: () => void) => React.ReactNode; triggerVisible?: boolean
}) {
  const t = useTranslations('serviceAppointments')
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    {(triggerVisible || open) && <DialogTrigger className={button}>{title}</DialogTrigger>}
    <DialogBackdrop className="fixed inset-0 z-40 bg-black/45" />
    <DialogContent className={dialog}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        <DialogClose className={button}>{t('close')}</DialogClose>
      </div>
      {open && children(() => setOpen(false))}
    </DialogContent>
  </Dialog>
}

export function BookingEditor({ branches, initialBranch, initialDay, moving, saved, refresh }: {
  branches: AppointmentBranch[]; initialBranch: string; initialDay: string; moving?: MoveBooking; saved: () => void; refresh?: () => void
}) {
  const t = useTranslations('serviceAppointments')
  const errorText = useBookingError()
  const [branchId, setBranchId] = useState(initialBranch)
  const [staff, setStaff] = useState('')
  const [customer, setCustomer] = useState('')
  const [service, setService] = useState<BookingOption>()
  const [lines, setLines] = useState<{ key: string; service: BookingOption }[]>([])
  const [day, setDay] = useState(initialDay)
  const [time, setTime] = useState('')
  const [offset, setOffset] = useState<number>()
  const [choices, setChoices] = useState<number[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<{ key: string; body: object }>()
  const alert = useRef<HTMLParagraphElement>(null)
  const branch = branches.find(row => row.id === branchId)
  const source = branches.find(row => row.id === moving?.branchId)
  const format = useFormatting({ timeZone: preview?.branchTimeZone ?? branch?.timeZone })
  const tenant = useFormatting({ timeZone: preview?.timeZone })
  const complete = !!(branchId && staff && day && time && (moving || (customer && lines.length)))
  const invalidate = () => { setPreview(undefined); setError(''); setChoices([]); setOffset(undefined) }
  const fail = (cause: unknown) => {
    setError(errorText(cause))
    requestAnimationFrame(() => alert.current?.focus())
  }
  const intent = {
    branchId, staffUserId: staff, scheduledDate: day, scheduledTime: time, ...(offset !== undefined && { offsetMinutes: offset }),
    ...(moving ? { appointmentId: moving.id, expectedVersion: moving.version } : { customerId: customer, serviceItemIds: lines.map(row => row.service.id) }),
  }

  async function check() {
    if (!complete || busy || !navigator.onLine) { if (!navigator.onLine) fail(null); return }
    setBusy(true)
    setError('')
    setPreview(undefined)
    try {
      setPreview(await bookingRequest<Preview>(bookingApi + '/preview', bookingWrite('POST', intent)))
    } catch (cause) {
      if (cause instanceof BookingRequestError && cause.code === 'OFFSET_REQUIRED') setChoices(cause.offsets ?? [])
      fail(cause)
    } finally { setBusy(false) }
  }

  async function save() {
    if ((!pending && !preview) || busy || !navigator.onLine) { if (!navigator.onLine) fail(null); return }
    const attempt = pending ?? { key: crypto.randomUUID(), body: { ...intent, previewRevision: preview!.previewRevision } }
    setBusy(true)
    setError('')
    try {
      await bookingRequest(moving ? `${bookingApi}/${moving.id}/move` : bookingApi, bookingWrite('POST', attempt.body, attempt.key))
      setPending(undefined)
      invalidateServiceAppointmentNavigation()
      saved()
    } catch (cause) {
      if (cause instanceof BookingRequestError && cause.code !== 'REQUEST_IN_PROGRESS' && cause.code !== 'BOOKING_DEPENDENCY_UNAVAILABLE') {
        setPending(undefined)
        setPreview(undefined)
      } else setPending(attempt)
      fail(cause)
    } finally { setBusy(false) }
  }

  return <div className="grid min-w-0 gap-4">
    {source && <p className="break-words">{t('fromBranch', { branch: source.name })}</p>}
    <fieldset disabled={busy || !!pending} className="grid min-w-0 gap-4">
      <BookingSelect label={t('branch')} rows={branches.map(row => ({ id: row.id, label: row.name }))} value={branchId}
        setValue={id => { invalidate(); setBranchId(id); setStaff(''); setCustomer(''); setService(undefined) }} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <BookingPicker key={branchId + '/staff'} branchId={branchId} kind="staff" value={staff}
          pick={row => { invalidate(); setStaff(row.id) }} />
        {!moving && <BookingPicker key={branchId + '/customer'} branchId={branchId} kind="customer" value={customer}
          pick={row => { invalidate(); setCustomer(row.id) }} />}
      </div>
      {!moving && <div className="grid gap-2">
        <BookingPicker key={branchId + '/service'} branchId={branchId} kind="service" value={service?.id ?? ''} pick={setService} />
        <Button className={button} disabled={!service} onClick={() => {
          if (!service) return
          invalidate()
          setLines([...lines, { key: crypto.randomUUID(), service }])
        }}>{t('addService')}</Button>
      </div>}
      <ol className="grid gap-2">
        {moving?.lines.map(line => <li key={line.position} className="break-words">{line.serviceName} · {t('lineTime', {
          duration: String(line.durationMinutes), buffer: String(line.bufferMinutes),
        })}</li>)}
        {lines.map((line, index) => <li key={line.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pp-border p-2">
          <span className="min-w-0 break-words">{line.service.label} · {t('lineTime', {
            duration: String(line.service.durationMinutes), buffer: String(line.service.bufferMinutes),
          })}</span>
          <Button className={button} onClick={() => { invalidate(); setLines(lines.filter(row => row.key !== line.key)) }}
            aria-label={t('removeLine', { position: String(index + 1), service: line.service.label })}>{t('remove')}</Button>
        </li>)}
      </ol>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <BookingDate label={t('tenantDate')} value={day} setValue={value => { invalidate(); setDay(value) }} />
        <BookingTime label={t('time')} value={time} setValue={value => { invalidate(); setTime(value) }} />
      </div>
      {!!choices.length && <BookingSelect label={t('offset')} value={offset === undefined ? '' : String(offset)}
        rows={choices.map(value => ({ id: String(value), label: t('offsetMinutes', { offset: String(value) }) }))}
        setValue={value => { setOffset(Number(value)); setPreview(undefined); setError('') }} />}
    </fieldset>
    {preview && <div aria-live="polite" className="grid min-w-0 gap-1 rounded-lg bg-pp-surface-2 p-3 break-words">
      <p>{t('tenantInstant')} <bdi>{tenant.formatDateTime(preview.startsAt)} · {preview.timeZone}</bdi></p>
      <p>{t('start')} <bdi>{format.formatDateTime(preview.startsAt)} · {preview.branchTimeZone}</bdi></p>
      <p>{t('finish')} <bdi>{format.formatDateTime(preview.serviceEndsAt)}</bdi></p>
      <p>{t('release')} <bdi>{format.formatDateTime(preview.blockedUntil)}</bdi></p>
      <p>{t('previewAdvisory')}</p>
    </div>}
    {error && <p role="alert" ref={alert} tabIndex={-1} className="break-words">{error}</p>}
    {pending && <p role="status">{t('errors.uncertain')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button className={button} disabled={busy || !!pending || !complete} onClick={check}>{t('preview')}</Button>
      {pending && refresh && <Button className={button} onClick={refresh}>{t('reloadAgenda')}</Button>}
      <Button className={primary} disabled={busy || (!pending && !preview)} onClick={save}>{t(pending ? 'retryWrite' : 'save')}</Button>
    </div>
  </div>
}
