'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { button, primary } from '@/components/attendance/presentation'
import { roundMoney } from '@/lib/money/money'
import { BookingSelect, bookingApi, bookingRequest, bookingWrite, control, isDecisiveBookingError, useBookingError } from './booking-ui'

type Detail = {
  canApprove: boolean; branchId: string; currency: string; salonMobile: string | null
  deposit: { version: number; state: string; agreedAmount: string; currency: string; collectingBranchId: string | null; earnedBranchId: string | null } | null
  history: { id: string; kind: string; fromBranchId: string | null; toBranchId: string | null }[]
  adjustmentOpenings?: { id: string; profileId: string; name: string }[]
}

export function DepositAuthority({ appointmentId, branches, refresh }: {
  appointmentId: string; branches: { id: string; name: string }[]; refresh?: number
}) {
  const t = useTranslations('serviceAppointments')
  const describe = useBookingError()
  const path = `${bookingApi}/${appointmentId}/deposit`
  const [detail, setDetail] = useState<Detail>()
  const [revision, reload] = useState(0)
  const [action, setAction] = useState('decrease')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [method, setMethod] = useState('')
  const [proof, setProof] = useState('')
  const [openingId, setOpeningId] = useState('')
  const [approvalId, setApprovalId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [write, setWrite] = useState<{ key: string; path: string; payload: object }>()
  useEffect(() => {
    const controller = new AbortController()
    bookingRequest<Detail>(path, { signal: controller.signal }).then(
      result => { if (!controller.signal.aborted) setDetail(result) },
      () => { if (!controller.signal.aborted) setDetail(undefined) },
    )
    return () => controller.abort()
  }, [path, refresh, revision])
  if (!detail?.deposit) return null
  const deposit = detail.deposit
  const name = (id: string | null) => branches.find(branch => branch.id === id)?.name ?? t('authority.unavailable')
  const unpaid = ['awaiting', 'link_pending'].includes(deposit.state)
  const runningAction = unpaid ? 'waive' : action
  const counter = method === 'cash' || method === 'knet' || method === 'card'
  const opening = detail.adjustmentOpenings?.find(row => row.id === openingId)
  const canExecute = runningAction !== 'increase' || (counter ? !!opening : !!proof.trim())
  const lockedFields = busy || !!approvalId || !!write

  async function send(issue: boolean) {
    if (!navigator.onLine) { setError(t('errors.offline')); return }
    const payload = {
      action: runningAction, expectedVersion: deposit.version, reason,
      amount: unpaid ? roundMoney(deposit.agreedAmount, deposit.currency) : amount,
      ...(runningAction === 'increase' && { method }),
      ...(!issue && { approvalId, ...(runningAction === 'increase' && (counter
        ? { openingId, profileId: opening?.profileId }
        : { reference: proof, confirmed: true, ...(method === 'wamd' && { salonMobile: detail?.salonMobile }) })) }),
    }
    const attempt = write ?? { key: crypto.randomUUID(), path: issue ? 'approval' : 'adjust', payload }
    setWrite(attempt)
    setBusy(true)
    setError('')
    try {
      const result = await bookingRequest<{ approvalId?: string }>(path + '/' + attempt.path, bookingWrite('POST', attempt.payload, attempt.key))
      setWrite(undefined)
      setApprovalId(result.approvalId ?? '')
      if (!result.approvalId) { setReason(''); setAmount(''); reload(value => value + 1) }
    } catch (cause) {
      // A refusal that is final releases the fields: the manager can correct
      // the reference and try again without losing the approval that was
      // issued for it.
      if (isDecisiveBookingError(cause)) setWrite(undefined)
      setError(describe(cause))
    } finally { setBusy(false) }
  }
  return <section className="grid gap-2 border-pp-border rounded-lg border p-3">
    <p>{t('authority.collected', { branch: name(deposit.collectingBranchId) })}</p>
    <p>{t('authority.current', { branch: name(detail.branchId) })}</p>
    {deposit.earnedBranchId && <p>{t('authority.earned', { branch: name(deposit.earnedBranchId) })}</p>}
    {detail.history.filter(event => event.kind === 'move').map(event =>
      <p key={event.id}>{t('authority.moved', { from: name(event.fromBranchId), to: name(event.toBranchId) })}</p>)}
    {detail.canApprove && (unpaid || deposit.state === 'held') && <>
      {unpaid ? <p>{t('authority.waive')}</p> : <>
        <BookingSelect label={t('authority.action')} rows={['decrease', 'increase'].map(id => ({
          id, label: id === 'decrease' ? t('authority.decrease') : t('authority.increase'),
        }))} value={action} disabled={lockedFields} setValue={setAction} />
        <Input aria-label={t('deposit.amount')} inputMode="decimal" className={control}
          value={amount} onValueChange={setAmount} disabled={lockedFields} />
      </>}
      {runningAction === 'increase' && <BookingSelect label={t('deposit.method')}
        rows={[{ id: 'cash', label: t('deposit.cash') }, { id: 'card', label: t('deposit.card') },
          { id: 'knet', label: t('deposit.knet') }, { id: 'bank_transfer', label: t('deposit.bankTransfer') },
          ...(detail.salonMobile ? [{ id: 'wamd', label: t('deposit.wamd') }] : [])]}
        value={method} setValue={setMethod} disabled={lockedFields} />}
      <Input aria-label={t('reason')} className={control} value={reason} onValueChange={setReason} disabled={lockedFields} />
      {!approvalId ? <Button className={button} disabled={busy || (!write && (!reason.trim() ||
        (!unpaid && !amount.trim()) || (runningAction === 'increase' && !method)))}
        onClick={() => send(true)}>{t(write ? 'retryWrite' : 'authority.approve')}</Button>
        : <>
          {runningAction === 'increase' && (counter
            ? <BookingSelect label={t('deposit.shift')} value={openingId} setValue={setOpeningId} disabled={busy || !!write}
              rows={(detail.adjustmentOpenings ?? []).map(row => ({ id: row.id, label: row.name }))} />
            : <Input aria-label={t('deposit.reference')} className={control} value={proof} onValueChange={setProof} disabled={busy || !!write} />)}
          <Button className={primary} disabled={busy || (!write && !canExecute)}
            onClick={() => send(false)}>{t(write ? 'retryWrite' : 'authority.apply')}</Button>
        </>}
      {(approvalId || error) && !busy && <Button className={button} onClick={() => {
        setApprovalId(''); setWrite(undefined); setError(''); reload(value => value + 1)
      }}>{t('reloadAgenda')}</Button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}
