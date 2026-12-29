import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { operationsBridge } from '../../api/operations'
import type { SaleReceipt } from '../../api/pos'
import { KWD_PATTERN_SOURCE, INPUT_LIMITS, kwdFromMills, kwdMills, normalizeKwd, type Money } from '../../api/protocol'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { ChoiceField } from '../account/AccountFields'
import { LoaderCircleIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Kwd } from './Draft'

/**
 * Payment surface of one reserved operation (037-D T026, FR-009–FR-013).
 * The page only ever collects tender legs and reports what people saw on a
 * terminal: the frozen identity — revision, generation, fingerprint, cart —
 * stays native, and every action here is an explicit user one. The supported
 * demo tenders are cash (with change), knet, card and the on-account credit
 * of a named customer; knet/card may instead run as a simulated external
 * collection whose start is recorded before anyone touches the terminal.
 * An approved terminal result is evidence of exposure, never a settled
 * invoice: it keeps the operation in authorized review until the explicit
 * settlement, and every other outcome keeps collection blocked.
 */
export interface PaymentOperation {
  operationId: string
  state: 'reserved' | 'in_progress' | 'manual_review'
  revision?: number
  generation?: number
  /** The recorded external attempt, once a start has been accepted. */
  attempt: {
    attemptKey: string
    state: string
    attemptRevision: number
    amount?: string
    method?: 'knet' | 'card'
    /** The business date the start recorded; the evidence must repeat it. */
    businessDate?: string
    /** The terminal the start named; the evidence must repeat it. */
    terminalId?: string
  } | null
  /** The terminal result people reported, when one was recorded. */
  evidence: { outcome: 'approved' | 'declined' | 'unknown' | 'partial'; reference: string } | null
}

type TenderMethod = 'cash' | 'knet' | 'card' | 'credit'

interface TenderLeg {
  method: TenderMethod
  amount: string
  change: string
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * The tender legs balance the total by their NET amounts: cash contributes
 * what the drawer keeps (gross tendered less change), every other leg its
 * amount — the same arithmetic the confirming transaction enforces. The
 * gross a customer handed over stays visible on the leg itself.
 */
function legsComplete(legs: TenderLeg[], totalMills: number, customerId: string | null): boolean {
  if (legs.length === 0) return false
  let net = 0
  for (const leg of legs) {
    const amount = kwdMills(leg.amount)
    if (amount === null || amount < 0) return false
    if (leg.method === 'credit' && customerId === null) return false
    if (leg.method === 'cash') {
      const change = leg.change === '' ? 0 : kwdMills(leg.change)
      if (change === null || change < 0 || change > amount) return false
      net += amount - change
    } else {
      if (leg.change !== '') return false
      net += amount
    }
  }
  return net === totalMills
}

/**
 * Failures that leave the outcome unknown: the request may have reached the
 * service and taken effect, so collection locks immediately and only the
 * read-only status check of the same operation may proceed. Definitive
 * refusals (bad input, denied, conflict, stale, unknown id) never happened,
 * so they surface as errors and the flow stays interactive.
 */
const AMBIGUOUS: readonly BridgeFailure[] = ['offline', 'unavailable', 'unknown', 'invalid-response']

export function PaymentPanel({ operation, total, customerId, onChange, onCommitted, onClosed, onSessionEnded, onError, onNotice }: {
  operation: PaymentOperation
  total: Money
  customerId: string | null
  onChange: (next: PaymentOperation) => void
  onCommitted: (receipt: SaleReceipt) => void
  onClosed: (notice: MessageKey) => void
  onSessionEnded: () => void
  onError: (message: MessageKey) => void
  onNotice: (message: MessageKey) => void
}) {
  const { t } = useI18n()
  const { controller } = useSession()
  const [legs, setLegs] = useState<TenderLeg[]>([])
  const [terminalId, setTerminalId] = useState('')
  const [outcome, setOutcome] = useState<'approved' | 'declined' | 'unknown'>('approved')
  const [reference, setReference] = useState('')
  const [observed, setObserved] = useState('')
  const [busy, setBusy] = useState<null | 'confirm' | 'start' | 'record' | 'settle'>(null)
  const [invalid, setInvalid] = useState<MessageKey | null>(null)
  /** Set when a write ended ambiguously: collection locks until a status check answers. */
  const [locked, setLocked] = useState<null | 'confirm' | 'start' | 'record' | 'settle'>(null)
  const [checking, setChecking] = useState(false)
  const [foundCommitted, setFoundCommitted] = useState(false)
  /** A recorded external attempt learned from a status read: collection can never repeat. */
  const [linkedAttemptId, setLinkedAttemptId] = useState<string | null>(null)

  const totalMills = kwdMills(total) ?? 0
  const changeMills = legs.reduce((sum, leg) => leg.method === 'cash' ? sum + (kwdMills(leg.change) ?? 0) : sum, 0)
  const cashMills = legs.reduce((sum, leg) => leg.method === 'cash' ? sum + (kwdMills(leg.amount) ?? 0) : sum, 0)
  const collectedMills = legs.reduce((sum, leg) => sum + (kwdMills(leg.amount) ?? 0), 0) - changeMills
  const complete = legsComplete(legs, totalMills, customerId)

  function handleFailure(failure: BridgeFailure, action: 'confirm' | 'start' | 'record' | 'settle'): void {
    if (failure === 'session-ended') {
      onSessionEnded()
      return
    }
    if (AMBIGUOUS.includes(failure)) {
      // The outcome is unknown: lock collection, allow the read-only check only.
      setLocked(action)
      return
    }
    onError(failure === 'superseded' || failure === 'not-found' ? 'op.stale'
      : failure === 'conflict' ? 'op.blocked'
      : failure === 'shift-closed' ? 'payment.shiftClosed' : 'draft.quote.failed')
  }

  async function run(kind: 'confirm' | 'start' | 'record' | 'settle', action: (capture: () => boolean) => Promise<void>) {
    if (busy !== null) return
    setBusy(kind)
    setInvalid(null)
    try {
      await action(controller.capture())
    } finally {
      setBusy(null)
    }
  }

  function confirmLegs() {
    if (!complete) {
      setInvalid('payment.legsIncomplete')
      return
    }
    void run('confirm', async (capture) => {
      const result = await operationsBridge.confirm(operation.operationId, legs.map(({ method, amount, change }) => ({
        method,
        amount,
        ...(method === 'cash' && change !== '' ? { change } : {}),
      })))
      if (!capture()) return
      if (!result.ok) {
        handleFailure(result.failure, 'confirm')
        return
      }
      onCommitted(result.value.receipt)
    })
  }

  function startExternal(method: 'knet' | 'card') {
    if (normalizeKwd(total) === null || terminalId.trim().length === 0 || terminalId.trim().length > INPUT_LIMITS.terminalId) {
      setInvalid('op.external.invalid')
      return
    }
    void run('start', async (capture) => {
      const businessDate = today()
      const result = await operationsBridge.externalStart(operation.operationId, {
        method,
        amount: total,
        terminalId: terminalId.trim(),
        businessDate,
      })
      if (!capture()) return
      if (!result.ok) {
        handleFailure(result.failure, 'start')
        return
      }
      setObserved(result.value.attempt.amount)
      onChange({
        ...operation,
        state: result.value.operationState === 'manual_review' ? 'manual_review' : operation.state,
        attempt: {
          attemptKey: result.value.attempt.attemptKey,
          state: result.value.attempt.state,
          attemptRevision: result.value.attempt.attemptRevision,
          amount: result.value.attempt.amount,
          method,
          terminalId: terminalId.trim(),
          businessDate,
        },
      })
      onNotice('op.external.started')
    })
  }

  function reportEvidence() {
    const attempt = operation.attempt
    // The started terminal is the evidence terminal: when the attempt
    // carries it, the input state cannot drift; otherwise the typed one.
    const terminal = attempt?.terminalId ?? terminalId.trim()
    if (attempt === null || attempt.method === undefined || terminal.length === 0
      || reference.trim().length === 0 || reference.trim().length > INPUT_LIMITS.reference
      || normalizeKwd(observed) === null) {
      setInvalid('op.external.invalid')
      return
    }
    void run('record', async (capture) => {
      const result = await operationsBridge.externalRecord(operation.operationId, {
        legIndex: 0,
        terminalId: terminal,
        // The start's business date is the evidence's business date: the
        // terminal leg is one and the same, even across midnight.
        businessDate: attempt.businessDate ?? today(),
        currency: 'KWD',
        reference: reference.trim(),
        actualAmount: outcome === 'declined' ? '0' : normalizeKwd(observed) ?? attempt.amount ?? total,
        outcome,
        capturedAt: new Date().toISOString(),
      })
      if (!capture()) return
      if (!result.ok) {
        handleFailure(result.failure, 'record')
        return
      }
      if (result.value.operationState === 'closed_no_effect') {
        onClosed('op.external.declined')
        return
      }
      const reported = result.value.evidence.outcome
      onChange({
        ...operation,
        state: result.value.operationState === 'manual_review' ? 'manual_review' : operation.state,
        attempt: {
          ...attempt,
          state: result.value.attempt.state,
          attemptRevision: result.value.attempt.attemptRevision,
        },
        evidence: { outcome: reported, reference: result.value.evidence.reference },
      })
      onNotice(reported === 'approved' ? 'op.external.approved' : 'op.external.unknown')
    })
  }

  function settle() {
    const attempt = operation.attempt
    if (attempt?.amount === undefined || attempt.method === undefined) return
    void run('settle', async (capture) => {
      const result = await operationsBridge.confirm(operation.operationId, [
        { method: attempt.method as 'knet', amount: attempt.amount as string },
      ])
      if (!capture()) return
      if (!result.ok) {
        handleFailure(result.failure, 'settle')
        return
      }
      onCommitted(result.value.receipt)
    })
  }

  /**
   * The read-only answer for a locked outcome (FR-009/FR-010): one status
   * GET decides. Committed offers the authoritative receipt replay, closed
   * releases the cart, manual review switches to the blocked surface,
   * reserved with a linked attempt never becomes collectible again, and a
   * plain reserved proves nothing committed — collection may continue.
   */
  async function checkOperation() {
    if (checking || busy !== null) return
    setChecking(true)
    try {
      const result = await operationsBridge.status(operation.operationId)
      if (!result.ok) {
        if (result.failure === 'not-found') {
          // No server record: nothing could have taken effect.
          setLocked(null)
          onError('op.stale')
        } else if (result.failure === 'session-ended') onSessionEnded()
        return
      }
      const outcome = result.value
      if (outcome.state === 'committed') {
        setFoundCommitted(true)
      } else if (outcome.state === 'closed_no_effect') {
        setLocked(null)
        onClosed('op.pending.closed')
      } else if (outcome.state === 'manual_review') {
        setLocked(null)
        onChange({ ...operation, state: 'manual_review', attempt: operation.attempt, evidence: operation.evidence })
      } else if (outcome.state === 'in_progress') {
        // A write may hold the fence: stay locked and check again.
      } else if (outcome.paymentAttemptId !== undefined) {
        setLinkedAttemptId(outcome.paymentAttemptId)
        setLocked(null)
      } else {
        setLocked(null)
        onNotice('op.ambiguous.reserved')
      }
    } finally {
      setChecking(false)
    }
  }

  /** Receipt retrieval after a committed answer; the replay returns the stored result once. */
  function retrieveReceipt() {
    void run('confirm', async (capture) => {
      const result = await operationsBridge.confirm(operation.operationId,
        complete ? legs.map(({ method, amount, change }) => ({
          method,
          amount,
          ...(method === 'cash' && change !== '' ? { change } : {}),
        })) : [])
      if (!capture()) return
      if (!result.ok) {
        handleFailure(result.failure, 'confirm')
        return
      }
      onCommitted(result.value.receipt)
    })
  }

  function addLeg(method: TenderMethod) {
    setLegs((current) => [...current, { method, amount: '', change: '' }])
  }

  function updateLeg(index: number, patch: Partial<TenderLeg>) {
    setLegs((current) => current.map((leg, position) => position === index ? { ...leg, ...patch } : leg))
  }

  function removeLeg(index: number) {
    setLegs((current) => current.filter((_, position) => position !== index))
  }

  const attempt = operation.attempt
  const settled = operation.state === 'manual_review' && operation.evidence?.outcome === 'approved'
    && attempt?.state === 'approved'
  const blockedReview = operation.state === 'manual_review' && !settled
  const spinner = <LoaderCircleIcon className="spinner size-5" />

  return (
    <section className="card pos-card payment-card" aria-labelledby="payment-heading">
      <div className="pos-card-head">
        <h2 id="payment-heading" className="text-lg font-semibold leading-snug">{t('payment.title')}</h2>
        <span className="pos-item-meta">{t('pos.receipt.demo')}</span>
      </div>
      <div className="pos-total-row">
        <span>{t('pos.cart.total')}</span>
        <Kwd value={total} />
      </div>
      {invalid && <Notice tone="warning" message={t(invalid)} />}

      {locked !== null && (
        <>
          <Notice tone="warning" message={t('op.ambiguous')} />
          <p className="pos-item-meta">
            {t('op.recovery.reference')} <bdi dir="ltr">{operation.operationId}</bdi>
          </p>
          {foundCommitted ? (
            <>
              <Notice tone="info" message={t('op.ambiguous.committed')} />
              <Button className="action action-primary justify-self-start" disabled={busy !== null || checking}
                data-pending={busy === 'confirm' ? '' : undefined} onClick={() => void retrieveReceipt()}>
                {busy === 'confirm' && spinner}
                {t('op.ambiguous.retrieve')}
              </Button>
            </>
          ) : (
            <Button className="action action-secondary justify-self-start" disabled={checking || busy !== null}
              data-pending={checking ? '' : undefined} onClick={() => void checkOperation()}>
              {checking && spinner}
              {t('op.ambiguous.check')}
            </Button>
          )}
        </>
      )}

      {linkedAttemptId !== null && locked === null && (
        <>
          <Notice tone="warning" message={t('op.blocked')} />
          <p className="pos-item-meta">
            {t('op.recovery.reference')} <bdi dir="ltr">{linkedAttemptId}</bdi>
          </p>
          <p className="text-pm-fg-soft">{t('op.recovery.blocked')}</p>
        </>
      )}

      {locked === null && linkedAttemptId === null && settled && attempt?.amount !== undefined && attempt.method !== undefined && (
        <>
          <Notice tone="info" message={t('op.settle.note')} />
          <h3 className="text-base font-semibold">{t('op.settle.title')}</h3>
          <ul className="pos-rows">
            <li className="pos-row">
              <div className="pos-item-main">
                <p className="pos-item-name">{t(`payment.method.${attempt.method}` as MessageKey)}</p>
                <p className="pos-item-meta">{t('op.recovery.reference')} <bdi dir="ltr">{operation.evidence?.reference}</bdi></p>
              </div>
              <Kwd value={attempt.amount} />
            </li>
          </ul>
          <Button className="action action-primary justify-self-start" disabled={busy !== null}
            data-pending={busy === 'settle' ? '' : undefined} onClick={() => void settle()}>
            {busy === 'settle' && spinner}
            {t('op.settle.action')}
          </Button>
        </>
      )}

      {locked === null && linkedAttemptId === null && blockedReview && (
        <>
          <Notice tone="warning" message={t('op.blocked')} />
          <p className="text-pm-fg-soft">{t('op.recovery.blocked')}</p>
          {operation.evidence && (
            <p className="pos-item-meta">
              {t('op.external.outcome')} <bdi dir="ltr">{operation.evidence.outcome}</bdi> ·{' '}
              {t('op.recovery.reference')} <bdi dir="ltr">{operation.evidence.reference}</bdi>
            </p>
          )}
        </>
      )}

      {locked === null && linkedAttemptId === null && !settled && !blockedReview && attempt === null && (
        <>
          <p className="text-pm-fg-soft">{t('pos.payment.simulated')}</p>
          <ul className="pos-rows">
            {legs.map((leg, index) => (
              <li key={index} className="pos-row">
                <div className="payment-leg">
                  <ChoiceField
                    label={t('payment.method')}
                    placeholder={t('payment.method')}
                    items={[
                      { value: 'cash', label: t('payment.method.cash') },
                      { value: 'knet', label: t('payment.method.knet') },
                      { value: 'card', label: t('payment.method.card') },
                      ...(customerId !== null ? [{ value: 'credit', label: t('payment.method.credit') }] : []),
                    ]}
                    value={leg.method}
                    onChange={(next) => updateLeg(index, { method: next as TenderMethod, change: '' })}
                    disabled={busy !== null}
                  />
                  <Field name={`leg-amount-${index}`} className="form-field" disabled={busy !== null}>
                    <FieldLabel>{leg.method === 'cash' ? t('payment.cashGross') : t('payment.amount')}</FieldLabel>
                    <Input className="text-control text-ltr" type="text" inputMode="decimal" autoComplete="off"
                      dir="ltr" pattern={KWD_PATTERN_SOURCE} maxLength={INPUT_LIMITS.money} spellCheck={false}
                      value={leg.amount} onValueChange={(next) => updateLeg(index, { amount: next })} required />
                  </Field>
                  {leg.method === 'cash' && (
                    <Field name={`leg-change-${index}`} className="form-field" disabled={busy !== null}>
                      <FieldLabel>{t('payment.change')}</FieldLabel>
                      <Input className="text-control text-ltr" type="text" inputMode="decimal" autoComplete="off"
                        dir="ltr" pattern={KWD_PATTERN_SOURCE} maxLength={INPUT_LIMITS.money} spellCheck={false}
                        value={leg.change} onValueChange={(next) => updateLeg(index, { change: next })} />
                    </Field>
                  )}
                </div>
                <button type="button" className="qty-action" disabled={busy !== null}
                  onClick={() => removeLeg(index)} aria-label={t('payment.remove')}>✕</button>
              </li>
            ))}
          </ul>
          <div className="payment-leg-actions">
            <Button className="action action-secondary" disabled={busy !== null} onClick={() => addLeg('cash')}>
              {t('payment.add')}
            </Button>
            <Button className="action action-secondary" disabled={busy !== null || customerId === null}
              onClick={() => addLeg('credit')}>{t('payment.method.credit')}</Button>
          </div>
          {customerId === null && <p className="pos-item-meta">{t('payment.creditNeedsCustomer')}</p>}
          <div className="pos-total-row">
            <span>{t('payment.collected')}</span>
            <Kwd value={kwdFromMills(collectedMills)} />
          </div>
          {collectedMills !== totalMills && (
            <div className="pos-total-row">
              <span>{t('payment.remaining')}</span>
              <Kwd value={kwdFromMills(Math.max(totalMills - collectedMills, 0))} />
            </div>
          )}
          {changeMills > 0 && (
            <>
              <div className="pos-total-row">
                <span>{t('payment.change')}</span>
                <Kwd value={kwdFromMills(changeMills)} />
              </div>
              <div className="pos-total-row">
                <span>{t('payment.cashKept')}</span>
                <Kwd value={kwdFromMills(Math.max(cashMills - changeMills, 0))} />
              </div>
            </>
          )}
          <Button className="action action-primary justify-self-start" disabled={busy !== null || !complete}
            data-pending={busy === 'confirm' ? '' : undefined} onClick={() => void confirmLegs()}>
            {busy === 'confirm' && spinner}
            {t('payment.confirm')}
          </Button>

          <h3 className="text-base font-semibold">{t('op.external.title')}</h3>
          <p className="text-pm-fg-soft">{t('op.external.note')}</p>
          <div className="payment-leg">
            <Field name="external-terminal" className="form-field" disabled={busy !== null}>
              <FieldLabel>{t('op.external.terminal')}</FieldLabel>
              <Input className="text-control text-ltr" type="text" autoComplete="off" dir="ltr" spellCheck={false}
                maxLength={INPUT_LIMITS.terminalId} value={terminalId}
                onValueChange={setTerminalId} required />
            </Field>
          </div>
          <div className="payment-leg-actions">
            <Button className="action action-secondary" disabled={busy !== null || terminalId.trim().length === 0}
              data-pending={busy === 'start' ? '' : undefined}
              onClick={() => void startExternal('knet')}>{t('payment.method.knet')}</Button>
            <Button className="action action-secondary" disabled={busy !== null || terminalId.trim().length === 0}
              data-pending={busy === 'start' ? '' : undefined}
              onClick={() => void startExternal('card')}>{t('payment.method.card')}</Button>
          </div>
        </>
      )}

      {locked === null && linkedAttemptId === null && !settled && !blockedReview && attempt !== null && (
        <>
          <Notice tone="info" message={t('op.external.started')} />
          <p className="pos-item-meta">
            {t('op.recovery.reference')} <bdi dir="ltr">{attempt.attemptKey}</bdi>
            {attempt.amount !== undefined && <> · <Kwd value={attempt.amount} /></>}
          </p>
          <h3 className="text-base font-semibold">{t('op.external.report')}</h3>
          <div className="payment-leg">
            <ChoiceField
              label={t('op.external.outcome')}
              placeholder={t('op.external.outcome')}
              items={[
                { value: 'approved', label: t('op.external.outcome.approved') },
                { value: 'declined', label: t('op.external.outcome.declined') },
                { value: 'unknown', label: t('op.external.outcome.unknown') },
              ]}
              value={outcome}
              onChange={(next) => setOutcome(next as 'approved' | 'declined' | 'unknown')}
              disabled={busy !== null}
            />
            <Field name="evidence-reference" className="form-field" disabled={busy !== null}>
              <FieldLabel>{t('op.external.reference')}</FieldLabel>
              <Input className="text-control text-ltr" type="text" autoComplete="off" dir="ltr" spellCheck={false}
                maxLength={INPUT_LIMITS.reference} value={reference} onValueChange={setReference} required />
            </Field>
            {outcome !== 'declined' && (
              <Field name="evidence-amount" className="form-field" disabled={busy !== null}>
                <FieldLabel>{t('op.external.amount')}</FieldLabel>
                <Input className="text-control text-ltr" type="text" inputMode="decimal" autoComplete="off" dir="ltr"
                  pattern={KWD_PATTERN_SOURCE} maxLength={INPUT_LIMITS.money} spellCheck={false}
                  value={observed} onValueChange={setObserved} required />
              </Field>
            )}
          </div>
          <Button className="action action-primary justify-self-start" disabled={busy !== null}
            data-pending={busy === 'record' ? '' : undefined} onClick={() => void reportEvidence()}>
            {busy === 'record' && spinner}
            {t('op.external.record')}
          </Button>
        </>
      )}
    </section>
  )
}
