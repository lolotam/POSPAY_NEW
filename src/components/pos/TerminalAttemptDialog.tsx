'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { isKnet } from '@/lib/accounting/knet-method'
import { subMoney } from '@/lib/money'
import { isKnetBankAccountRefusal } from '@/lib/pos/payment-refusal'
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
  /** The deposit of the appointment the sale applies; the protection total is the rest. */
  depositApplied?: number | string
  creditAmount?: number | string
  loyaltyPointsRedeemed?: number
  posOpeningEntryId?: string
  /** The customer of the cart: the server prices the redemption against it. */
  customerId?: string
  /** The tip the sale collects: the pre-tip cap is counted without it. */
  tipAmount?: number | string
  /** Station 5.2: the accepted restaurant bill and service terms of the sale. */
  restaurantOrderId?: string
  expectedUpdatedAt?: string
  serviceAmount?: string
  serviceBase?: string
  serviceRateBps?: number
  servicePolicyRevision?: string
  serviceRemovalId?: string
}
type View = ReturnType<typeof paymentAttemptView> & { created?: boolean }
const endpoint = '/api/pos/payment-attempts'
/**
 * The touch target of every control of the dialog (fix round 2, P3-6).
 *
 * `min-h-11` is 2.75rem, and a rem is 14px in this app (src/app/globals.css),
 * so it is 38.5px and not 44px; and a utility of the `utilities` layer beats
 * the 44px of the base layer that the theme puts on the fields below 1280px.
 * The same class as the decision of the manager carries: 44 by 44 below xl,
 * the compact box on a desktop.
 */
const control = 'min-h-11 min-w-11 max-xl:min-h-[44px] max-xl:min-w-[44px] rounded-lg border px-3 disabled:opacity-50'
/**
 * True when the leg is paid with a terminal (a card or a KNET).
 *
 * The name of the method is normalised, so KNET is recognised whatever case it
 * was written in.
 */
export const isTerminal = (method?: string) => method === 'card' || isKnet(method)

/**
 * The reference of a leg of the sale.
 *
 * A leg that is paid with a terminal carries NO typed reference: the reference
 * of the terminal evidence is the one that is recorded (the terminal dialog
 * records it), and a second reference would be refused by the server with
 * POS_ATTEMPT_TERMS. A leg that is not paid with a terminal keeps the
 * reference the cashier typed.
 */
export function legReference(method: string, reference?: string): string | undefined {
  return isTerminal(method) ? undefined : reference || undefined
}

export function needsTerminalProtection(body: object) {
  const sale = body as SaleBody
  return !sale.restaurantBillPartId &&
    (sale.payments?.some(leg => isTerminal(leg.method)) ||
      (isTerminal(sale.paymentMethod) && Number(sale.amountPaid) > 0))
}

export function TerminalAttemptDialog({ attemptKey, checkout, currency, processing, onClose, onFinish, onRelease, onSettled }: {
  attemptKey: string
  checkout?: CheckoutAttempt
  currency: string
  processing?: boolean
  onClose: () => void
  onFinish?: () => Promise<void>
  onRelease?: () => void
  /**
   * Called when a command of this dialog settled the attempt (the sale of a
   * verified approval exists). The caller reads its own numbers again: the sale
   * is on the shift the attempt was protected on.
   */
  onSettled?: () => void
}) {
  const t = useTranslations('posCheckout.terminalAttempt')
  const checkoutErrors = useTranslations('posCheckout')
  const split = useTranslations('pos.billSplit')
  const [row, setRow] = useState<View>()
  const [missing, setMissing] = useState(false)
  const [mayCharge, setMayCharge] = useState(false)
  const [error, setError] = useState(false)
  // The refusal of the sale of a verified approval names the setting the
  // cashier has to fix (fix round 1, P1-1).
  const [refusal, setRefusal] = useState(false)
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  // The terminal of every leg that is paid with one: a sale may be paid with two
  // terminals, and each leg names the terminal it is charged on.
  const [terminals, setTerminals] = useState<Record<number, { terminalId: string; businessDate: string }>>({})
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState('')
  const sale = checkout?.body as SaleBody | undefined
  const saleLegs: SalePayment[] = sale
    ? sale.payments ?? [{ method: sale.paymentMethod!, amount: sale.amountPaid ?? 0 }]
    : []
  const terminalLegs = saleLegs
    .map((leg, index) => (isTerminal(leg.method) ? index : -1))
    .filter(index => index >= 0)
  const terminalsReady = terminalLegs.every(index =>
    !!terminals[index]?.terminalId.trim() && !!terminals[index]?.businessDate)
  function setTerminal(index: number, field: 'terminalId' | 'businessDate', value: string) {
    setTerminals(current => ({
      ...current,
      [index]: { terminalId: current[index]?.terminalId ?? '', businessDate: current[index]?.businessDate ?? '', [field]: value },
    }))
  }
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
    setRefusal(false)
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!response.ok) {
        // A manager verified the approval and the sale of the snapshot was
        // refused: the answer carries the refusal of the sale route in `sale`,
        // and a refusal that names the setting the cashier has to fix is
        // answered with the sentence of that setting.
        const answer = await response.json().catch(() => null)
        const sale = answer && typeof answer === 'object' ? (answer as { sale?: unknown }).sale : null
        if (isKnetBankAccountRefusal(sale)) setRefusal(true)
        throw new Error()
      }
      const updated: View = await response.json()
      setRow(updated)
      setMissing(false)
      if (updated.created) setMayCharge(true)
      setReference('')
      setAmount('')
      // The attempt is settled: the sale exists. The caller has to read its own
      // numbers again (the money of the shift the attempt was settled on).
      if (updated.state === 'settled') onSettled?.()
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
    const legs = saleLegs
    // The invoice total stays the full total of the sale; the terminal protects
    // the money that is due after the deposit of the appointment, which is what
    // the tenders of the sale cover.
    const depositApplied = moneyText(sale.depositApplied ?? 0, currency)
    const due = subMoney(moneyText(sale.total, currency), depositApplied, currency)
    return command({
      action: 'protect_payment', operation: 'pos_sale', attemptKey, currency, posOpeningEntryId: sale.posOpeningEntryId,
      total: due, depositApplied, creditAmount: moneyText(sale.creditAmount ?? 0, currency),
      loyaltyPointsRedeemed: sale.loyaltyPointsRedeemed ?? 0,
      // The customer is named by the terms: the server prices the redemption
      // against the account of that customer before the terminal is charged.
      // A client that redeems points without naming the customer cannot be
      // priced there, so the field is only sent when there is a customer.
      ...(sale.customerId ? { customerId: sale.customerId } : {}),
      // The tip of the sale: the pre-tip cap is counted without it.
      tipAmount: moneyText(sale.tipAmount ?? 0, currency),
      // Station 5.2: the protected attempt is bound to the accepted bill,
      // its version and its service terms.
      ...(sale.restaurantOrderId ? { restaurantOrderId: sale.restaurantOrderId } : {}),
      ...(sale.expectedUpdatedAt ? { restaurantOrderVersion: sale.expectedUpdatedAt } : {}),
      ...(sale.serviceAmount !== undefined ? {
        serviceAmount: sale.serviceAmount,
        ...(sale.serviceBase !== undefined ? { serviceBase: sale.serviceBase } : {}),
        ...(sale.serviceRateBps !== undefined ? { serviceRateBps: sale.serviceRateBps } : {}),
        ...(sale.servicePolicyRevision !== undefined ? { servicePolicyRevision: sale.servicePolicyRevision } : {}),
        ...(sale.serviceRemovalId !== undefined ? { serviceRemovalId: sale.serviceRemovalId } : {}),
      } : {}),
      // The request of the sale the terminal is charged for. The server keeps
      // it with the terms, once, and creates the sale from it when a manager
      // verifies the approval: the sale that is recorded is the sale the
      // terminal was charged for.
      sale: { ...sale, attemptKey },
      // Every leg that is paid with a terminal names the terminal it is charged on:
      // a sale with two terminal legs is charged on two terminals.
      payments: legs.map((leg, index) => ({
        method: leg.method.toLowerCase(), amount: moneyText(leg.amount, currency), giftCardId: leg.giftCardId,
        ...(isTerminal(leg.method) && {
          terminalId: terminals[index]?.terminalId ?? '',
          businessDate: terminals[index]?.businessDate ?? '',
        }),
      })),
    })
  }

  // The answer of the server may be an attempt without terms (a row of an older
  // server): the dialog shows what it knows and nothing else.
  const index = row?.terms?.payments?.findIndex((leg, i) => isTerminal(leg.method) && !row.results?.[i]) ?? -1
  const leg = row?.terms?.payments?.[index]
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
      {error && <p role="alert">{refusal ? checkoutErrors('errors.knetBankAccountMissing') : t('requestFailed')}</p>}
      <fieldset disabled={working} className="grid gap-2">
        {missing && sale && <>
          {terminalLegs.map(index => {
            const leg = saleLegs[index]
            return <div key={index} className="grid gap-2">
              <p className="text-xs text-pp-fg-muted">
                <bdi>{leg.method.toUpperCase()} · {moneyText(leg.amount, currency)} {currency}</bdi>
              </p>
              <label>{split('terminal')} <Input className={control} value={terminals[index]?.terminalId ?? ''}
                onChange={event => setTerminal(index, 'terminalId', event.target.value)} maxLength={64} /></label>
              <label>{split('businessDate')} <Input className={control} type="date" value={terminals[index]?.businessDate ?? ''}
                onChange={event => setTerminal(index, 'businessDate', event.target.value)} /></label>
            </div>
          })}
          <Button className={control} disabled={!terminalsReady} onClick={protect}>{split('prepare')}</Button>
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
        {row && row.state && <p>{t('state', { state: t(row.state as 'pending' | 'approved' | 'review' | 'declined' | 'compensated' | 'settled') })}</p>}
        {row && row.canResolve && (pending || approved || row.state === 'review') &&
          <ManagerDecision key={row.attemptRevision} pending={{ ...row, revision: row.attemptRevision }}
            approveLabel={t('verifyApproval')} submit={command} />}
        {(released || (missing && !error)) && onRelease &&
          <Button className={control} onClick={onRelease}>{t('release')}</Button>}
        {(!row || row.state === 'review' || pending || approved) &&
          // A refresh by hand starts again: the refusal of the command that
          // failed before it is over, so a read that fails now is answered
          // with the generic sentence and never with the sentence of the bank
          // account of KNET (fix round 2, P3-6). The refusal is cleared HERE
          // and not in `refresh` itself: `refresh` is also what a failed
          // command calls to read the row again, and that call has to keep the
          // refusal of the command it answers.
          <Button className={control} onClick={() => { setMayCharge(false); setRefusal(false); void refresh() }}>{t('refresh')}</Button>}
      </fieldset>
    </PendingAttemptDialog>
  )
}
