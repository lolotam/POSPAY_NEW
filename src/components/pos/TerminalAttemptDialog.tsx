'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import type { paymentAttemptView } from '@/lib/pos/payment-attempts'
import type { CheckoutAttempt } from '@/lib/pos/checkout-intent'
import { moneyText } from '@/lib/utils/money-values'
import { PendingAttemptDialog } from './PendingAttemptDialog'
import { ManagerDecision } from './TerminalManagerDecision'

type SalePayment = { method: string; amount: string | number; giftCardId?: string }
type SaleBody = {
  restaurantBillPartId?: string
  paymentMethod?: string
  payments?: SalePayment[]
  amountPaid?: number | string
  total: number | string
  creditAmount?: number | string
  loyaltyPointsRedeemed?: number
  posOpeningEntryId?: string
}
type View = ReturnType<typeof paymentAttemptView> & { created?: boolean }
const endpoint = '/api/pos/payment-attempts'
const control = 'min-h-11 rounded-lg border px-3 disabled:opacity-50'
const isTerminal = (method?: string) => method?.toLowerCase() === 'knet' || method === 'card'

export function needsTerminalProtection(body: object) {
  const sale = body as SaleBody
  return !sale.restaurantBillPartId &&
    (sale.payments?.some(leg => isTerminal(leg.method)) ||
      (isTerminal(sale.paymentMethod) && Number(sale.amountPaid) > 0))
}

export function TerminalAttemptDialog({ attemptKey, checkout, currency, processing, onClose, onFinish, onRelease }: {
  attemptKey: string
  checkout?: CheckoutAttempt
  currency: string
  processing?: boolean
  onClose: () => void
  onFinish?: () => Promise<void>
  onRelease?: () => void
}) {
  const t = useTranslations('posCheckout.terminalAttempt')
  const split = useTranslations('pos.billSplit')
  const [row, setRow] = useState<View>()
  const [missing, setMissing] = useState(false)
  const [mayCharge, setMayCharge] = useState(false)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const [terminalId, setTerminalId] = useState('')
  const [businessDate, setBusinessDate] = useState('')
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState('')
  const sale = checkout?.body as SaleBody | undefined
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setError(false)
    try {
      const response = await fetch(endpoint + '?attemptKey=' + encodeURIComponent(attemptKey), { signal, cache: 'no-store' })
      if (response.status === 404) { setMissing(true); return }
      if (!response.ok) throw new Error()
      setRow(await response.json())
      setMissing(false)
    } catch {
      if (!signal?.aborted) setError(true)
    }
  }, [attemptKey])
  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  async function command(body: object) {
    if (writing.current) return
    writing.current = true
    setBusy(true)
    setError(false)
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error()
      const updated: View = await response.json()
      setRow(updated)
      setMissing(false)
      if (updated.created) setMayCharge(true)
      setReference('')
      setAmount('')
    } catch {
      setMayCharge(false)
      await refresh()
      setError(true)
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  function protect() {
    if (!sale) return
    const legs = sale.payments ?? [{ method: sale.paymentMethod!, amount: sale.amountPaid ?? 0 }]
    return command({
      action: 'protect_payment', operation: 'pos_sale', attemptKey, currency, posOpeningEntryId: sale.posOpeningEntryId,
      total: moneyText(sale.total, currency), creditAmount: moneyText(sale.creditAmount ?? 0, currency),
      loyaltyPointsRedeemed: sale.loyaltyPointsRedeemed ?? 0,
      payments: legs.map(leg => ({
        method: leg.method.toLowerCase(), amount: moneyText(leg.amount, currency), giftCardId: leg.giftCardId,
        ...(isTerminal(leg.method) && { terminalId, businessDate }),
      })),
    })
  }

  const index = row?.terms.payments.findIndex((leg, i) => isTerminal(leg.method) && !row.results[i]) ?? -1
  const leg = row?.terms.payments[index]
  const pending = row?.state === 'pending'
  const approved = row?.state === 'approved'
  const released = row?.state === 'declined' || row?.state === 'compensated'
  const canFinish = !!onFinish && (approved || row?.state === 'settled')
  const working = busy || processing
  async function record(outcome: 'approved' | 'declined' | 'unknown' | 'partial') {
    if (!row || !leg) return
    await command({
      action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision: row.attemptRevision, legIndex: index,
      terminalId: leg.terminalId, businessDate: leg.businessDate, currency: row.terms.currency,
      reference, outcome, actualAmount: outcome === 'approved' ? leg.amount : outcome === 'partial' ? amount : '0',
      capturedAt: new Date().toISOString(),
    })
  }

  return (
    <PendingAttemptDialog isOpen aboveSplitPanel processing={working} onClose={onClose}
      message={row ? t('protected') : t('prepare')}
      onResend={canFinish ? onFinish : undefined} resendLabel={split('finish')}>
      {error && <p role="alert">{t('requestFailed')}</p>}
      <fieldset disabled={working} className="grid gap-2">
        {missing && sale && <>
          <label>{split('terminal')} <Input className={control} value={terminalId} onChange={event => setTerminalId(event.target.value)} maxLength={64} /></label>
          <label>{split('businessDate')} <Input className={control} type="date" value={businessDate} onChange={event => setBusinessDate(event.target.value)} /></label>
          <Button className={control} disabled={!terminalId.trim() || !businessDate} onClick={protect}>{split('prepare')}</Button>
        </>}
        {pending && leg && <>
          <p>{mayCharge ? t('chargeOnce') : t('recoverEvidence')}</p>
          <bdi>{leg.terminalId} · {leg.businessDate} · {leg.amount} {row.terms.currency}</bdi>
          <label>{split('reference')} <Input className={control} value={reference} onChange={event => setReference(event.target.value)} maxLength={255} /></label>
          <label>{split('verifiedAmount')} <Input className={control} inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            {(['approved', 'declined', 'unknown', 'partial'] as const).map(outcome =>
              <Button className={control} key={outcome} disabled={!reference.trim() ||
                (outcome === 'partial' && !/^\d{1,11}(\.\d{1,3})?$/.test(amount))}
              onClick={() => record(outcome)}>{outcome === 'partial' ? t('partial') : split(outcome)}</Button>)}
          </div>
        </>}
        {row && <p>{t('state', { state: t(row.state as 'pending' | 'approved' | 'review' | 'declined' | 'compensated' | 'settled') })}</p>}
        {row && row.canResolve && (pending || approved || row.state === 'review') &&
          <ManagerDecision key={row.attemptRevision} pending={{ ...row, revision: row.attemptRevision }}
            approveLabel={t('verifyApproval')} submit={command} />}
        {(released || (missing && !error)) && onRelease &&
          <Button className={control} onClick={onRelease}>{t('release')}</Button>}
        {(!row || row.state === 'review' || pending || approved) &&
          <Button className={control} onClick={() => { setMayCharge(false); void refresh() }}>{t('refresh')}</Button>}
      </fieldset>
    </PendingAttemptDialog>
  )
}
