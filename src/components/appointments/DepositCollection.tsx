'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Input } from '@ui-sdk/react/input'
import { button, primary } from '@/components/attendance/presentation'
import { BookingSelect, bookingApi, bookingRequest, bookingWrite, control, isDecisiveBookingError, useBookingError } from './booking-ui'
import { usePendingBookingWrite } from './pending-write'
import { DepositLink } from './DepositLink'

type Method = 'cash' | 'card' | 'knet' | 'wamd' | 'bank_transfer'
type Detail = {
  appointmentVersion: number
  branchId: string
  currency: string
  quotedTotal: string | null
  canAgree: boolean
  deposit: { version: number; state: string; agreedAmount: string; remaining: string; pendingLinkExpiresAt?: string | null } | null
  salonMobile: string | null
  methods: Method[]
  openings: { id: string; profileId: string; name: string }[]
}

function eligibleMethods(detail: Detail) {
  const openings = detail.openings ?? []
  return (detail.methods ?? []).filter(value => value === 'bank_transfer'
    || (value === 'wamd' ? !!detail.salonMobile : openings.length > 0))
}

type Choices = { detail?: Detail; method: string; openingId: string; reference: string; confirmed: boolean }

function settle(current: Choices, detail: Detail): Choices {
  const methods = eligibleMethods(detail)
  const method = methods.some(value => value === current.method) ? current.method : ''
  const kept = method === current.method
  return {
    detail,
    method,
    openingId: (detail.openings ?? []).some(row => row.id === current.openingId) ? current.openingId : '',
    reference: kept ? current.reference : '',
    confirmed: kept && current.confirmed,
  }
}

const EMPTY: Choices = { method: '', openingId: '', reference: '', confirmed: false }

export function DepositCollection({ appointmentId, refresh }: { appointmentId: string; refresh?: number }) {
  // Bind card local state and descendant lifetimes (e.g. DepositLink) to
  // appointmentId when a mounted host switches appointments.
  return <DepositCollectionCard key={appointmentId} appointmentId={appointmentId} refresh={refresh} />
}

function DepositCollectionCard({ appointmentId, refresh }: { appointmentId: string; refresh?: number }) {
  const t = useTranslations('serviceAppointments')
  const describe = useBookingError()
  const path = `${bookingApi}/${appointmentId}/deposit`
  const [state, setState] = useState<Choices>(EMPTY)
  const { detail, method, openingId, reference, confirmed } = state
  const [amount, setAmount] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, reload] = useState(0)
  const [parentReads, setParentReads] = useState(0)
  const { pending, remember, clear } = usePendingBookingWrite<object, boolean>('deposit', appointmentId)
  const uncertain = !!pending
  // Station 4.11 (Carbon round 4, finding 9): the card reads the deposit again
  // when the appointment changes (a new version of the booking, a waiver of an
  // exception), so the amount and the state it shows are never the ones of a
  // deposit that was changed by somebody else.
  useEffect(() => {
    let active = true
    bookingRequest<Detail>(path).then(value => {
      if (!active) return
      setState(current => settle(current, value))
      setParentReads(count => count + 1)
    }, () => {
      if (active) setError(t('deposit.loadFailed'))
    })
    return () => { active = false }
  }, [path, revision, refresh, t])

  // The card of the deposit never takes the alert of the panel of the
  // appointment: its own failure is a polite line of the card, and the alert
  // of the panel stays for the actions of the appointment.
  if (!detail) return error ? <p role="status">{error}</p> : <p role="status">{t('deposit.loading')}</p>
  const deposit = detail.deposit ?? null
  // Station 4.11 (Carbon round 4, finding 9): the card is a card of the
  // deposit. When there is no deposit and the person may not agree one, it has
  // nothing to say, and it renders nothing at all: a card that shows nothing
  // is only noise on the panel of the appointment. A write that is still
  // pending keeps its card, because the cashier has to be able to retry it.
  if (!deposit && !detail.canAgree && !pending) return null
  const manual = method === 'wamd' || method === 'bank_transfer'
  // The answer of the server is read as it comes: a card never crashes the
  // panel of the appointment because an answer was not the answer it wanted.
  const openings = detail.openings ?? []
  const opening = openings.find(row => row.id === openingId)
  const methods = eligibleMethods(detail)
  const label = (value: Method) => ({
    cash: t('deposit.cash'), card: t('deposit.card'), knet: t('deposit.knet'),
    wamd: t('deposit.wamd'), bank_transfer: t('deposit.bankTransfer'),
  })[value]

  async function send(collection: boolean, body: object) {
    if (!navigator.onLine) { setError(t('deposit.offline')); return }
    const current = pending ?? remember(body, collection)
    setBusy(true)
    setError('')
    try {
      const result = await bookingRequest<{ version?: number; amount?: string }>(current.display ? path + '/collect' : path,
        bookingWrite(current.display ? 'POST' : 'PUT', current.body, current.key))
      clear(current)
      if (current.display && deposit) setState(previous => previous.detail ? { ...previous,
        detail: { ...previous.detail, methods: [],
          deposit: { ...deposit, state: 'held', remaining: result.amount ?? deposit.agreedAmount,
            version: result.version ?? deposit.version } } } : previous)
      else reload(value => value + 1)
    } catch (cause) {
      setError(describe(cause))
      if (isDecisiveBookingError(cause) && cause.status < 500) {
        clear(current)
        if (cause.status === 409) reload(value => value + 1)
      }
    } finally { setBusy(false) }
  }

  return <section className="grid gap-3 rounded-lg border border-pp-border p-3" aria-label={t('deposit.title')}>
    <h3 className="font-semibold">{t('deposit.title')}</h3>
    {detail.quotedTotal !== null && <p>{t('deposit.quote', { amount: detail.quotedTotal, currency: detail.currency })}</p>}
    {deposit && <p>{t('deposit.agreed', { amount: deposit.agreedAmount, currency: detail.currency })}</p>}
    {deposit && ['held', 'refund_due', 'decision_due', 'settled'].includes(deposit.state) &&
      <p>{t('deposit.remaining', { amount: deposit.remaining, currency: detail.currency })}</p>}
    {deposit?.state === 'held' && <p role="status">{t('deposit.collected')}</p>}
    {deposit?.state === 'zero' && <p>{t('deposit.zero')}</p>}
    {deposit && <DepositLink appointmentId={appointmentId} branchId={detail.branchId}
      appointmentVersion={detail.appointmentVersion} depositVersion={deposit.version}
      parentRefresh={parentReads}
      pendingText={deposit.state === 'link_pending' ? t('deposit.pending') : undefined}
      pendingDeadline={deposit.pendingLinkExpiresAt}
      onChange={() => reload(value => value + 1)} />}
    {detail.canAgree && <div className="grid gap-2">
      <Input className={control} aria-label={t('deposit.amount')} inputMode="decimal"
        value={amount} onValueChange={setAmount} disabled={busy || uncertain} />
      <Button className={primary} disabled={busy || (!uncertain && !amount.trim())}
        onClick={() => send(false, { amount, expectedAppointmentVersion: detail.appointmentVersion })}>
        {t(uncertain ? 'retryWrite' : 'deposit.agree')}
      </Button>
    </div>}
    {deposit && ['awaiting', 'link_pending'].includes(deposit.state) && methods.length > 0 && <div className="grid gap-2">
      <BookingSelect label={t('deposit.method')} rows={methods.map(value => ({ id: value, label: label(value) }))}
        value={method} setValue={value => setState(current => current.detail
          && eligibleMethods(current.detail).some(option => option === value)
          ? { ...current, method: value, reference: '', confirmed: false } : current)} disabled={busy || uncertain} />
      {method && !manual && <BookingSelect label={t('deposit.shift')}
        rows={openings.map(row => ({ id: row.id, label: row.name }))}
        value={openingId} setValue={value => setState(current => current.detail
          && (current.detail.openings ?? []).some(row => row.id === value)
          ? { ...current, openingId: value } : current)} disabled={busy || uncertain} />}
      {manual && <div className="grid gap-2">
        {method === 'wamd' && <p><bdi>{detail.salonMobile}</bdi></p>}
        <Input className={control} aria-label={t('deposit.reference')} value={reference}
          onValueChange={value => setState(current => current.method === 'wamd' || current.method === 'bank_transfer'
            ? { ...current, reference: value } : current)} disabled={busy || uncertain} />
        <label className="flex min-h-[44px] items-center gap-2">
          <Checkbox checked={confirmed} onCheckedChange={value => setState(current =>
            current.method === 'wamd' || current.method === 'bank_transfer'
              ? { ...current, confirmed: value === true } : current)}
            disabled={busy || uncertain} className="size-5 rounded border border-pp-border">
            <CheckboxIndicator>✓</CheckboxIndicator>
          </Checkbox>
          {t('deposit.verified')}
        </label>
      </div>}
      <Button className={button} disabled={busy || (!uncertain && (!methods.some(value => value === method) || (manual ? !confirmed || !reference.trim() : !opening)))}
        onClick={() => send(true, {
          method, amount: deposit.agreedAmount.replace(/(\.\d{2})0$/, '$1'),
          branchId: detail.branchId, expectedDepositVersion: deposit.version,
          expectedAppointmentVersion: detail.appointmentVersion,
          ...(manual ? { reference, confirmed, ...(method === 'wamd' && { salonMobile: detail.salonMobile }) }
            : { openingId, profileId: opening?.profileId }),
        })}>{t(uncertain ? 'retryWrite' : 'deposit.collect')}</Button>
    </div>}
    {deposit?.state === 'awaiting' && methods.length === 0 && <p>{t('deposit.unavailable')}</p>}
    {pending && !detail.canAgree && !(deposit?.state === 'awaiting' && methods.length > 0) &&
      <Button className={button} disabled={busy} onClick={() => send(!!pending.display, pending.body)}>{t('retryWrite')}</Button>}
    {error && <p role="status">{error}</p>}
  </section>
}
