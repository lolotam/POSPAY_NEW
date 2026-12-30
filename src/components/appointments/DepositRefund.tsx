'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { button, primary } from '@/components/attendance/presentation'
import { BookingSelect, bookingApi, bookingRequest, bookingWrite, control, isDecisiveBookingError, useBookingError } from './booking-ui'
import { usePendingBookingWrite } from './pending-write'

type Method = 'cash' | 'wamd' | 'bank_transfer' | 'credit'
type Refund = {
  id: string; appointmentId: string; state: 'due' | 'selected' | 'uncertain'; version: number
  amount: string; currency: string; method: Method | null; maskedDestination: string | null; methods: Method[]
  /** The whole money the salon still owes on the deposit of this request. */
  openTotal: string
}
type Opening = { id: string; name: string; profileId: string }
type Queue = { rows: Refund[]; openings: Opening[] }

function RefundCard({ refund, openings, reload }: { refund: Refund; openings: Opening[]; reload: () => void }) {
  const t = useTranslations('serviceAppointments')
  const describe = useBookingError()
  const [method, setMethod] = useState('')
  const [destination, setDestination] = useState('')
  const [revealed, setRevealed] = useState('')
  const [reference, setReference] = useState('')
  const [openingId, setOpeningId] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { pending, remember, clear } = usePendingBookingWrite<object, string>('manual-refund', refund.id)
  const opening = openings.find(row => row.id === openingId)
  const label = (value: Method) => value === 'bank_transfer' ? t('deposit.bankTransfer')
    : value === 'wamd' ? t('deposit.wamd') : value === 'credit' ? t('deposit.credit') : t('deposit.cash')
  const disabled = busy || !!pending

  async function submit(endpoint: string, body: object) {
    if (!navigator.onLine) { setError(t('errors.offline')); return }
    setError('')
    setBusy(true)
    const attempt = pending ?? remember(body, endpoint)
    try {
      await bookingRequest(`${bookingApi}/${refund.appointmentId}/deposit/refunds/${refund.id}/${attempt.display}`,
        bookingWrite('POST', attempt.body, attempt.key))
      clear(attempt)
      setDestination('')
      setReference('')
      setConfirmed(false)
      reload()
    } catch (cause) {
      if (isDecisiveBookingError(cause)) clear(attempt)
      setError(describe(cause))
    } finally { setBusy(false) }
  }

  const proof = { version: refund.version, reference, confirmed,
    ...(opening && { openingId: opening.id, profileId: opening.profileId }) }
  return <article className="grid gap-3 rounded-lg border border-pp-border p-3">
    <p>{t('refund.amount', { amount: refund.amount, currency: refund.currency })}</p>
    {refund.openTotal && <p>{t('refund.openTotal', { amount: refund.openTotal, currency: refund.currency })}</p>}
    {refund.method && <p>{label(refund.method)} {refund.maskedDestination && <bdi>{revealed || refund.maskedDestination}</bdi>}</p>}
    {refund.maskedDestination && <Button className={button} onClick={async () => {
      if (revealed) { setRevealed(''); return }
      try {
        const result = await bookingRequest<{ destination: string }>(
          `${bookingApi}/${refund.appointmentId}/deposit/refunds/${refund.id}/select`)
        setRevealed(result.destination)
      } catch (cause) { setError(describe(cause)) }
    }}>{t(revealed ? 'refund.hideDestination' : 'refund.showDestination')}</Button>}
    {refund.state === 'due' ? <>
      <BookingSelect label={t('refund.method')} rows={refund.methods.map(value => ({ id: value, label: label(value) }))}
        value={method} disabled={disabled} setValue={value => { setMethod(value); setDestination('') }} />
      {method && method !== 'cash' && method !== 'credit' && <Input
        aria-label={t(method === 'wamd' ? 'refund.mobile' : 'refund.iban')}
        value={destination} disabled={disabled} onValueChange={setDestination} className={control} />}
      <Button className={primary} disabled={disabled || !method
        || (method !== 'cash' && method !== 'credit' && !destination.trim())}
        onClick={() => submit('select', { version: refund.version, amount: refund.amount.replace(/(\.\d{2})0$/, '$1'),
          method, ...(method !== 'cash' && method !== 'credit' && { destination }) })}>{t('refund.claim')}</Button>
    </> : <>
      <p role="status">{t(refund.state === 'uncertain' ? 'refund.uncertain' : 'refund.selected')}</p>
      {refund.method === 'credit' ? <>
        <p>{t('refund.creditNotice')}</p>
        <Button className={primary} disabled={disabled}
          onClick={() => submit('confirm', { version: refund.version, confirmed: true })}>{t('refund.creditConfirm')}</Button>
      </> : <>
      {refund.method === 'cash' && (openings.length ? <BookingSelect label={t('deposit.shift')} disabled={disabled}
        rows={openings.map(row => ({ id: row.id, label: row.name }))} value={opening?.id ?? ''} setValue={setOpeningId} />
        : <p>{t('refund.noDrawer')}</p>)}
      <Input aria-label={t('refund.proof')} value={reference} onValueChange={setReference} disabled={disabled} className={control} />
      <label className="flex min-h-[44px] items-center gap-2"><Checkbox checked={confirmed}
        onCheckedChange={value => setConfirmed(value === true)} disabled={disabled}
        className="size-5 rounded border border-pp-border"><CheckboxIndicator>✓</CheckboxIndicator></Checkbox>{t('refund.verified')}</label>
      <div className="flex flex-wrap gap-2">
        <Button className={primary} disabled={disabled || !reference.trim() || !confirmed || (refund.method === 'cash' && !opening)}
          onClick={() => refund.state === 'uncertain' ? submit('reconcile', { ...proof, outcome: 'paid' })
            : submit('confirm', proof)}>{t(refund.state === 'uncertain' ? 'refund.provenPaid' : 'refund.confirm')}</Button>
        {refund.state === 'selected' ? <Button className={button} disabled={disabled || !reference.trim()}
          onClick={() => submit('reconcile', { version: refund.version, reference, outcome: 'unknown' })}>{t('refund.markUncertain')}</Button>
          : <Button className={button} disabled={disabled || !reference.trim()}
            onClick={() => submit('reconcile', { version: refund.version, reference, outcome: 'unpaid' })}>{t('refund.provenUnpaid')}</Button>}
      </div>
      </>}
    </>}
    {pending && !busy && <Button className={button} onClick={() => submit(pending.display ?? 'confirm', pending.body)}>
      {t('retryWrite')}
    </Button>}
    {error && <p role="alert">{error}</p>}
  </article>
}

export function DepositRefund({ branchId, appointmentId, refresh }: { branchId: string; appointmentId?: string; refresh?: number }) {
  const t = useTranslations('serviceAppointments')
  const [revision, setRevision] = useState(0)
  const [queue, setQueue] = useState<Queue>()
  const [failed, setFailed] = useState(false)
  const query = new URLSearchParams({ branchId, ...(appointmentId && { appointmentId }) }).toString()
  useEffect(() => {
    const abort = new AbortController()
    bookingRequest<Queue>(`${bookingApi}/deposit-refunds?${query}`, { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) { setQueue(result); setFailed(false) } })
      .catch(error => {
        if (!abort.signal.aborted) {
          setQueue(undefined)
          setFailed(error?.status !== 404 && error?.status !== 403)
        }
      })
    return () => abort.abort()
  }, [query, revision, refresh])
  if (failed) return <Button className={button} onClick={() => setRevision(value => value + 1)}>{t('refund.retry')}</Button>
  if (!queue?.rows.length) return null
  return <section className="grid gap-2" aria-label={t('refund.title')}>
    <h3 className="font-semibold">{t('refund.title')}</h3>
    {queue.rows.map(refund => <RefundCard key={refund.id} refund={refund} openings={queue.openings}
      reload={() => setRevision(value => value + 1)} />)}
  </section>
}
