'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { button, primary } from '@/components/attendance/presentation'
import { DepositCollection } from './DepositCollection'
import { useFormatting } from '@/hooks/useFormatting'
import { invalidateServiceAppointmentNavigation } from './navigation'
import { usePendingBookingWrite } from './pending-write'
import {
  bookingApi, bookingRequest, bookingWrite, BookingDate, BookingPicker, BookingRequestError, BookingSelect, BookingTime, control, isDecisiveBookingError,
  type AppointmentBranch, type BookingOption, useBookingError,
} from './booking-ui'

export type BookingLine = { itemId: string; serviceName: string; position: number; durationMinutes: number; bufferMinutes: number }
type MoveBooking = { id: string; version: number; branchId: string; staffUserId: string; lines: BookingLine[] }
type Preview = { previewRevision: string; startsAt: string; serviceEndsAt: string; blockedUntil: string;
  timeZone: string; branchTimeZone: string; offsetMinutes: number; depositQuote?: { currency: string; total: string } }
type EditorBody = { branchId: string; staffUserId: string; scheduledDate: string; scheduledTime: string;
  offsetMinutes?: number; customerId?: string; serviceItemIds?: string[]; appointmentId?: string; expectedVersion?: number;
  previewRevision: string; depositAmount?: string }
type DraftDisplay = { branch?: AppointmentBranch; staff?: BookingOption; customer?: BookingOption; services: BookingOption[] }
const dialog = 'fixed inset-x-3 top-[5dvh] z-50 mx-auto grid max-h-[90dvh] w-auto max-w-2xl gap-4 overflow-auto rounded-xl border border-pp-border bg-pp-surface p-4 shadow-xl sm:p-6'

export function BookingDialog({ title, children, triggerVisible = true, triggerDisabled, onOpenChange }: {
  title: string; children: (close: () => void) => React.ReactNode; triggerVisible?: boolean; triggerDisabled?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const t = useTranslations('serviceAppointments')
  const [open, setOpen] = useState(false)
  const changeOpen = (next: boolean) => { setOpen(next); onOpenChange?.(next) }
  return <Dialog open={open} onOpenChange={changeOpen}>
    {(triggerVisible || open) && <DialogTrigger className={button} disabled={triggerDisabled}>{title}</DialogTrigger>}
    <DialogBackdrop className="fixed inset-0 z-40 bg-[var(--pp-overlay)]" />
    <DialogContent className={dialog}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        <DialogClose className={button}>{t('close')}</DialogClose>
      </div>
      {open && children(() => changeOpen(false))}
    </DialogContent>
  </Dialog>
}

export function BookingEditor({ branches, initialBranch, initialDay, moving, saved, refresh }: {
  branches: AppointmentBranch[]; initialBranch: string; initialDay: string; moving?: MoveBooking; saved: (branchId: string) => void; refresh?: () => void
}) {
  const t = useTranslations('serviceAppointments')
  const errorText = useBookingError()
  // A company user has one unresolved create draft across agenda filters.
  const { pending, remember, clear } = usePendingBookingWrite<EditorBody, DraftDisplay>(moving ? 'move' : 'create', moving?.id)
  const [branchId, setBranchId] = useState(pending?.body.branchId ?? initialBranch)
  const [staff, setStaff] = useState<BookingOption | undefined>(() => pending && {
    id: pending.body.staffUserId, label: pending.display?.staff?.label ?? pending.body.staffUserId,
  })
  const [customer, setCustomer] = useState<BookingOption | undefined>(() => {
    const id = pending?.body.customerId
    return id ? { id, label: pending?.display?.customer?.label ?? id } : undefined
  })
  const [service, setService] = useState<BookingOption>()
  const [lines, setLines] = useState<{ key: string; service: BookingOption }[]>(() =>
    pending?.body.serviceItemIds?.map((id, index) => ({ key: `${id}:${index}`, service: pending.display?.services[index] ?? { id, label: id } })) ?? [])
  const [day, setDay] = useState(pending?.body.scheduledDate ?? initialDay)
  const [time, setTime] = useState(pending?.body.scheduledTime ?? '')
  const [offset, setOffset] = useState(pending?.body.offsetMinutes)
  const [choices, setChoices] = useState<number[]>(() => pending?.body.offsetMinutes === undefined ? [] : [pending.body.offsetMinutes])
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [depositAmount, setDepositAmount] = useState(pending?.body.depositAmount ?? '')
  const [created, setCreated] = useState<{ id: string; branchId: string }>()
  const alert = useRef<HTMLParagraphElement>(null)
  const branch = branches.find(row => row.id === branchId) ?? pending?.display?.branch
  const branchOptions = branch && !branches.some(row => row.id === branch.id) ? [...branches, branch] : branches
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
    branchId, staffUserId: staff?.id ?? '', scheduledDate: day, scheduledTime: time, ...(offset !== undefined && { offsetMinutes: offset }),
    ...(moving ? { appointmentId: moving.id, expectedVersion: moving.version } : { customerId: customer?.id, serviceItemIds: lines.map(row => row.service.id) }),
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
    const attempt = pending ?? remember({ ...intent, previewRevision: preview!.previewRevision,
      ...(!moving && depositAmount.trim() && { depositAmount: depositAmount.trim() }) },
      { branch, staff, customer, services: lines.map(row => row.service) })
    setBusy(true)
    setError('')
    try {
      const result = await bookingRequest<{ id: string }>(moving ? `${bookingApi}/${moving.id}/move` : bookingApi,
        bookingWrite('POST', attempt.body, attempt.key))
      clear(attempt)
      invalidateServiceAppointmentNavigation()
      if (!moving && attempt.body.depositAmount !== undefined && result.id) setCreated({ id: result.id, branchId: attempt.body.branchId })
      else saved(attempt.body.branchId)
    } catch (cause) {
      if (isDecisiveBookingError(cause)) {
        clear(attempt)
        setPreview(undefined)
      }
      fail(cause)
    } finally { setBusy(false) }
  }

  if (created) return <div className="grid gap-3">
    <DepositCollection appointmentId={created.id} />
    <Button className={primary} onClick={() => saved(created.branchId)}>{t('deposit.done')}</Button>
  </div>
  return <div className="grid min-w-0 gap-4">
    {source && <p className="break-words">{t('fromBranch', { branch: source.name })}</p>}
    <fieldset disabled={busy || !!pending} className="grid min-w-0 gap-4">
      <BookingSelect label={t('branch')} rows={branchOptions.map(row => ({ id: row.id, label: row.name }))} value={branchId}
        setValue={id => { invalidate(); setBranchId(id); setStaff(undefined); setCustomer(undefined); setService(undefined) }} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <BookingPicker key={branchId + '/staff'} branchId={branchId} kind="staff" value={staff?.id ?? ''} initialSelection={staff}
          pick={row => { invalidate(); setStaff(row) }} />
        {!moving && <BookingPicker key={branchId + '/customer'} branchId={branchId} kind="customer" value={customer?.id ?? ''} initialSelection={customer}
          pick={row => { invalidate(); setCustomer(row) }} />}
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
      {!moving && <label className="grid gap-1">{t('deposit.amount')}
        <Input className={control} inputMode="decimal" value={depositAmount} onValueChange={setDepositAmount} />
      </label>}
    </fieldset>
    {preview && <div aria-live="polite" className="grid min-w-0 gap-1 rounded-lg bg-pp-surface-2 p-3 break-words">
      {preview.depositQuote && <p>{t('deposit.quote', {
        amount: preview.depositQuote.total, currency: preview.depositQuote.currency,
      })}</p>}
      <p>{t('tenantInstant')} <bdi>{tenant.formatDateTime(preview.startsAt)} · {preview.timeZone}</bdi></p>
      <p>{t('start')} <bdi>{format.formatDateTime(preview.startsAt)} · {preview.branchTimeZone}</bdi></p>
      <p>{t('finish')} <bdi>{format.formatDateTime(preview.serviceEndsAt)}</bdi></p>
      <p>{t('release')} <bdi>{format.formatDateTime(preview.blockedUntil)}</bdi></p>
      <p>{t('previewAdvisory')}</p>
    </div>}
    {error && <p role="alert" ref={alert} tabIndex={-1} className="break-words">{error}</p>}
    {pending && !busy && !error && <p role="status">{t('errors.uncertain')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button className={button} disabled={busy || !!pending || !complete} onClick={check}>{t('preview')}</Button>
      {pending && refresh && <Button className={button} onClick={refresh}>{t('reloadAgenda')}</Button>}
      <Button className={primary} disabled={busy || (!pending && !preview)} onClick={save}>{t(pending ? 'retryWrite' : 'save')}</Button>
    </div>
    {moving && <DepositCollection appointmentId={moving.id} />}
  </div>
}
