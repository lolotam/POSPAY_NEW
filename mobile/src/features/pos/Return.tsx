import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useEffect, useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { operationsBridge, type OperationPendingEntry } from '../../api/operations'
import { KWD_PATTERN_SOURCE, kwdFromMills, kwdMills, normalizeKwd, UUID_PATTERN_SOURCE, type Money } from '../../api/protocol'
import { returnableQuantity, returnsBridge, supportsReturns, type ReturnPreview } from '../../api/returns'
import type { PosShift } from '../../api/pos'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { LoaderCircleIcon, XIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Kwd } from './Draft'

/**
 * Linked returns of one original invoice (037-D T030, FR-013/FR-014). The
 * cashier looks up an in-scope invoice, sees the remaining quantities and
 * refundable tender balances the preview promises, chooses full or partial
 * quantities, allocates the refund within those balances, reviews the exact
 * total and confirms explicitly — the refund is paid out of the open
 * shift's drawer. The operation identity is persisted natively before the
 * first confirm travels, a repeated tap cannot re-enter a running confirm,
 * and an ambiguous answer locks the surface until the read-only status
 * check of the same id answers. A committed return reports its reference;
 * a fresh distinct partial starts a new intent on a refreshed preview.
 */
const AMBIGUOUS: readonly BridgeFailure[] = ['offline', 'unavailable', 'unknown', 'invalid-response']

interface Selection {
  quantities: Record<string, number>
  allocations: Record<string, string>
}

export function ReturnPanel({ shift, draftBound, canProcessReturns, initialInvoice, onBack }: {
  shift: PosShift | null
  draftBound: boolean
  /** The live processReturns projection of the POS snapshot; without it the panel stays closed. */
  canProcessReturns: boolean
  /** A sale id handed over from a receipt: looked up once on mount. */
  initialInvoice?: string | null
  onBack: () => void
}) {
  const { t } = useI18n()
  const { controller } = useSession()
  const [invoiceInput, setInvoiceInput] = useState('')
  const [invoice, setInvoice] = useState<string | null>(null)
  const [operationId, setOperationId] = useState<string | null>(null)
  const [preview, setPreview] = useState<ReturnPreview | null>(null)
  const [selection, setSelection] = useState<Selection>({ quantities: {}, allocations: {} })
  const [result, setResult] = useState<{ resultRef: string; total: Money | null } | null>(null)
  const [pendingUnresolved, setPendingUnresolved] = useState(false)
  const [locked, setLocked] = useState(false)
  const [denied, setDenied] = useState(false)
  const [invalid, setInvalid] = useState<MessageKey | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const [busy, setBusy] = useState<null | 'lookup' | 'check' | 'confirm'>(null)

  // ---- automatic return recovery (037-D T030, GET-only) ----

  const [recovered, setRecovered] = useState<{
    committed: { operationId: string; resultRef: string }[]
    unresolved: { operationId: string; invoiceId: string }[]
    closed: string[]
  }>({ committed: [], unresolved: [], closed: [] })
  const recoverRef = useRef<() => Promise<void>>(async () => {})
  const startLookupRef = useRef<(id: string) => void>(() => {})
  const initialRef = useRef(false)

  const available = supportsReturns() && draftBound && canProcessReturns
  const spinner = <LoaderCircleIcon className="spinner size-5" />

  const selectedLines = preview === null ? [] : preview.lines
    .filter((line) => (selection.quantities[line.lineId] ?? 0) > 0)
    .map((line) => ({ lineId: line.lineId, quantity: selection.quantities[line.lineId] }))
  const totalMills = preview === null ? 0 : selectedLines.reduce((sum, selected) => {
    const line = preview.lines.find((entry) => entry.lineId === selected.lineId)
    return sum + (line ? (kwdMills(line.price) ?? 0) * selected.quantity : 0)
  }, 0)
  const allocatedMills = Object.values(selection.allocations).reduce((sum, amount) => sum + (kwdMills(amount) ?? 0), 0)
  const allocationFits = preview !== null && preview.tenders.every((tender) => {
    const amount = selection.allocations[tender.tenderId]
    if (amount === undefined || amount === '') return true
    const mills = kwdMills(amount)
    return mills !== null && mills > 0 && mills <= (kwdMills(tender.remaining) ?? 0)
  })
  const exact = totalMills > 0 && allocatedMills === totalMills && allocationFits
    && Object.values(selection.allocations).some((amount) => (kwdMills(amount) ?? 0) > 0)

  function failureMessage(failure: BridgeFailure): MessageKey | null {
    switch (failure) {
      case 'session-ended': void controller.revalidate(); return null
      case 'denied': setDenied(true); return 'pos.denied'
      case 'not-found': return 'return.notFound'
      case 'superseded': case 'conflict': return 'op.stale'
      case 'bad-request': return 'return.lookupFailed'
      default: return 'return.lookupFailed'
    }
  }

  /** GET returns/[id]: the only way a locked or unresolved return moves. */
  async function checkOperation(id: string): Promise<
    | { kind: 'committed'; resultRef: string; total?: Money }
    | { kind: 'unresolved' }
    | { kind: 'closed' }
    | { kind: 'absent' }
    | { kind: 'failed' }
  > {
    const status = await returnsBridge.status(id)
    if (!status.ok) {
      if (status.failure === 'not-found') return { kind: 'absent' }
      if (status.failure === 'session-ended') void controller.revalidate()
      return { kind: 'failed' }
    }
    if (status.value.state === 'committed') {
      return { kind: 'committed', resultRef: status.value.resultRef ?? '' }
    }
    if (status.value.state === 'closed_no_effect') return { kind: 'closed' }
    return { kind: 'unresolved' }
  }

  function resetIntent() {
    setOperationId(null)
    setPreview(null)
    setSelection({ quantities: {}, allocations: {} })
    setPendingUnresolved(false)
    setLocked(false)
    setResult(null)
  }

  async function runLookup(id: string): Promise<void> {
    const capture = controller.capture()
    // The identity is persisted before anything travels; an unresolved
    // earlier intent reuses its id, so the check below answers that one.
    const prepared = await returnsBridge.prepare(id)
    if (!capture()) return
    if (!prepared.ok) {
      setError(prepared.failure === 'denied' ? 'pos.denied' : 'return.lookupFailed')
      if (prepared.failure === 'denied') setDenied(true)
      return
    }
    setOperationId(prepared.value.operationId)
    const checked = await checkOperation(prepared.value.operationId)
    if (!capture()) return
    if (checked.kind === 'failed') {
      setError('return.lookupFailed')
      return
    }
    if (checked.kind === 'unresolved') {
      // The invoice is set before the blocked surface renders (037-D T030).
      setInvoice(id)
      setPendingUnresolved(true)
      setLocked(false)
      setError(null)
      return
    }
    if (checked.kind === 'committed') {
      setInvoice(id)
      setPendingUnresolved(false)
      setLocked(false)
      setResult({ resultRef: checked.resultRef, total: checked.total ?? null })
      setError(null)
      return
    }
    if (checked.kind === 'closed') {
      void returnsBridge.forget(prepared.value.operationId)
    }
    const view = await returnsBridge.preview(id)
    if (!capture()) return
    if (!view.ok) {
      const message = failureMessage(view.failure)
      setError(message ?? null)
      return
    }
    setInvoice(id)
    setPreview(view.value)
    setSelection({ quantities: {}, allocations: {} })
    setPendingUnresolved(false)
    setLocked(false)
    setResult(null)
    setError(null)
  }

  function startLookup(id: string) {
    if (busy !== null) return
    const capture = controller.capture()
    setBusy('lookup')
    setInvalid(null)
    setError(null)
    setNotice(null)
    resetIntent()
    void runLookup(id).finally(() => {
      if (capture()) setBusy(null)
    })
  }

  function submitLookup() {
    const id = invoiceInput.trim()
    if (!new RegExp(`^${UUID_PATTERN_SOURCE}$`, 'i').test(id)) {
      setInvalid('return.invoiceRequired')
      return
    }
    startLookup(id)
  }

  function setQuantity(lineId: string, remainingQuantity: number, next: number) {
    const bounded = Math.max(0, Math.min(returnableQuantity(remainingQuantity), next))
    setSelection((current) => ({
      ...current,
      quantities: { ...current.quantities, [lineId]: bounded },
    }))
  }

  function setAllocation(tenderId: string, next: string) {
    setSelection((current) => ({
      ...current,
      allocations: { ...current.allocations, [tenderId]: next },
    }))
  }

  function submitConfirm() {
    if (operationId === null || invoice === null || shift === null || !exact) return
    if (busy !== null) return
    const capture = controller.capture()
    setBusy('confirm')
    setInvalid(null)
    setError(null)
    const refunds = (preview?.tenders ?? [])
      .map((tender) => ({ tenderId: tender.tenderId, amount: normalizeKwd(selection.allocations[tender.tenderId] ?? '') }))
      .filter((leg): leg is { tenderId: string; amount: string } => leg.amount !== null)
    void returnsBridge.confirm(operationId, {
      invoiceId: invoice,
      shiftId: shift.id,
      lines: selectedLines,
      refunds,
    }).then((outcome) => {
      if (!capture()) return
      setBusy(null)
      if (!outcome.ok) {
        if (AMBIGUOUS.includes(outcome.failure)) {
          // The refund may or may not have happened: locked, GET-only check.
          setLocked(true)
          return
        }
        if (outcome.failure === 'session-ended') {
          void controller.revalidate()
          return
        }
        if (outcome.failure === 'denied') {
          setDenied(true)
          setError('pos.denied')
          return
        }
        if (outcome.failure === 'not-found') {
          setError('return.notFound')
          return
        }
        if (outcome.failure === 'exceeds-remaining') {
          setError('return.exceeds')
          void runLookup(invoice)
          return
        }
        if (outcome.failure === 'drawer-limit') {
          setError('return.drawer')
          return
        }
        if (outcome.failure === 'shift-closed') {
          setError('return.shiftClosed')
          return
        }
        if (outcome.failure === 'conflict' || outcome.failure === 'superseded') {
          setError('op.stale')
          return
        }
        setError('return.lookupFailed')
        return
      }
      setResult({ resultRef: outcome.value.resultRef, total: outcome.value.total })
      setPreview(null)
      setOperationId(null)
      setSelection({ quantities: {}, allocations: {} })
    })
  }

  /** The read-only answer for a locked refund: one status GET decides. */
  async function checkLocked() {
    if (operationId === null || busy !== null) return
    const capture = controller.capture()
    setBusy('check')
    try {
      const checked = await checkOperation(operationId)
      if (!capture()) return
      if (checked.kind === 'committed') {
        setLocked(false)
        setResult({ resultRef: checked.resultRef, total: checked.total ?? null })
      } else if (checked.kind === 'closed') {
        setLocked(false)
        void returnsBridge.forget(operationId)
        resetIntent()
        setNotice('op.pending.closed')
      } else if (checked.kind === 'absent') {
        setLocked(false)
        resetIntent()
        // The operation id, not the invoice, is what could not be found.
        setError('op.notFound')
      }
      // unresolved or failed: stay locked, check again.
    } finally {
      if (capture()) setBusy(null)
    }
  }

  /**
   * Restores submitted returns after a restart, resume or reconnect
   * (037-D T030, FR-009): the protected ids from the encrypted index are
   * answered by GET status only — no POST, no replay. A committed return is
   * surfaced with its reference, a still-unresolved one stays blocked with
   * its check, a closed one is dismissed explicitly, and a merely previewed
   * intent (absent on the service) never surfaces as a submission.
   */
  async function recoverReturns() {
    if (!available) return
    const capture = controller.capture()
    const pending = await operationsBridge.pending()
    if (!pending.ok) return
    const committed: { operationId: string; resultRef: string }[] = []
    const unresolved: { operationId: string; invoiceId: string }[] = []
    const closed: string[] = []
    for (const entry of pending.value.operations as OperationPendingEntry[]) {
      if (entry.kind !== 'return') continue
      const status = await returnsBridge.status(entry.operationId)
      if (!capture()) return
      if (!status.ok) continue
      const outcome = status.value
      // The active locked surface owns its own answer: a committed result
      // replaces the locked form, a closed one releases it, and a still
      // unresolved fence keeps it locked with its check.
      const active = entry.operationId === operationId
      if (outcome.state === 'committed') {
        if (active) {
          setLocked(false)
          setResult({ resultRef: outcome.resultRef ?? '', total: null })
          setPreview(null)
          setSelection({ quantities: {}, allocations: {} })
        } else {
          committed.push({ operationId: outcome.operationId, resultRef: outcome.resultRef ?? '' })
        }
      } else if (outcome.state === 'closed_no_effect') {
        if (active) {
          setLocked(false)
          void returnsBridge.forget(outcome.operationId)
          resetIntent()
          setNotice('op.pending.closed')
        } else {
          closed.push(outcome.operationId)
        }
      } else if (!active) {
        unresolved.push({ operationId: outcome.operationId, invoiceId: outcome.workRef })
      }
    }
    if (!capture()) return
    setRecovered({ committed, unresolved, closed })
  }

  useEffect(() => { recoverRef.current = recoverReturns })
  useEffect(() => { startLookupRef.current = startLookup })

  useEffect(() => {
    function wake() {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      void recoverRef.current()
    }
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    const onOnline = () => { if (navigator.onLine) wake() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    void recoverRef.current()
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  // A receipt hands the original sale id over: look it up once on mount.
  useEffect(() => {
    if (initialRef.current || !available || shift === null || initialInvoice == null) return
    initialRef.current = true
    setInvoiceInput(initialInvoice)
    startLookupRef.current(initialInvoice)
  }, [available, shift, initialInvoice])

  async function checkRecovered(entry: { operationId: string; invoiceId: string }) {
    if (busy !== null) return
    const capture = controller.capture()
    setBusy('check')
    try {
      const checked = await checkOperation(entry.operationId)
      if (!capture()) return
      if (checked.kind === 'committed') {
        setRecovered((current) => ({
          ...current,
          unresolved: current.unresolved.filter((item) => item.operationId !== entry.operationId),
          committed: [...current.committed, { operationId: entry.operationId, resultRef: checked.resultRef }],
        }))
      } else if (checked.kind === 'closed') {
        void returnsBridge.forget(entry.operationId)
        setRecovered((current) => ({
          ...current,
          unresolved: current.unresolved.filter((item) => item.operationId !== entry.operationId),
        }))
      }
      // unresolved or failed: the entry stays listed, check again.
    } finally {
      if (capture()) setBusy(null)
    }
  }

  function dismissCommittedReturn(operationId: string) {
    void returnsBridge.forget(operationId)
    setRecovered((current) => ({
      ...current,
      committed: current.committed.filter((item) => item.operationId !== operationId),
    }))
  }

  function dismissClosedReturn(operationId: string) {
    void returnsBridge.forget(operationId)
    setRecovered((current) => ({ ...current, closed: current.closed.filter((id) => id !== operationId) }))
  }

  /** A fresh distinct partial return: a fresh intent on a refreshed preview. */
  function startFresh() {
    resetIntent()
    setNotice(null)
    setError(null)
  }

  if (!available) {
    return (
      <section className="card pos-card" aria-labelledby="return-heading">
        <h2 id="return-heading" className="text-lg font-semibold">{t('return.title')}</h2>
        <Notice tone="info" message={t(shift === null ? 'return.shiftRequired' : 'pos.unavailable')} />
        <div className="account-secondary-actions">
          <Button className="action action-ink" onClick={onBack}>{t('account.back')}</Button>
        </div>
      </section>
    )
  }

  if (result !== null) {
    return (
      <section className="card pos-card pos-receipt" aria-labelledby="return-result-heading">
        <div className="pos-receipt-head">
          <span className="pos-demo-tag">{t('pos.receipt.demo')}</span>
          <h2 id="return-result-heading" className="text-lg font-semibold">{t('return.committed.title')}</h2>
        </div>
        <Notice tone="success" message={t('pos.receipt.saved')} />
        <dl className="pos-meta">
          <div><dt>{t('return.committed.ref')}</dt><dd><bdi dir="ltr">{result.resultRef}</bdi></dd></div>
          <div><dt>{t('return.committed.total')}</dt><dd>{result.total !== null ? <Kwd value={result.total} /> : t('op.recovery.reference')}</dd></div>
        </dl>
        <div className="draft-actions">
          <Button className="action action-primary" onClick={() => {
            startFresh()
            if (invoice !== null) void runLookup(invoice)
          }}>{t('return.newPartial')}</Button>
          <Button className="action action-secondary" onClick={onBack}>{t('account.back')}</Button>
        </div>
      </section>
    )
  }

  return (
    <section className="card pos-card" aria-labelledby="return-heading">
      <div className="pos-card-head">
        <h2 id="return-heading" className="text-lg font-semibold leading-snug">{t('return.title')}</h2>
        <button type="button" className="qty-action" onClick={onBack} aria-label={t('account.back')}>
          <XIcon className="size-4" />
        </button>
      </div>
      {denied && <Notice tone="error" message={t('pos.denied')} />}
      {error && <Notice tone="error" message={t(error)} />}
      {notice && <Notice tone="success" message={t(notice)} />}
      {invalid && <Notice tone="warning" message={t(invalid)} />}

      {recovered.committed.length > 0 && (
        <section className="card pos-card draft-review" aria-labelledby="return-recovered-committed">
          <h3 id="return-recovered-committed" className="text-base font-semibold">{t('return.committed.title')}</h3>
          <ul className="pos-rows">
            {recovered.committed.map((entry) => (
              <li key={entry.operationId} className="pos-row">
                <div className="pos-item-main">
                  <p className="pos-item-meta">
                    {t('return.committed.ref')} <bdi dir="ltr">{entry.resultRef}</bdi>
                  </p>
                </div>
                <Button className="action action-secondary" disabled={busy !== null}
                  onClick={() => dismissCommittedReturn(entry.operationId)}>{t('op.recovery.dismiss')}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {recovered.unresolved.length > 0 && (
        <section className="card pos-card draft-review" aria-labelledby="return-recovered-unresolved">
          <h3 id="return-recovered-unresolved" className="text-base font-semibold">{t('return.pending')}</h3>
          <Notice tone="warning" message={t('op.blocked')} />
          <ul className="pos-rows">
            {recovered.unresolved.map((entry) => (
              <li key={entry.operationId} className="pos-row">
                <div className="pos-item-main">
                  <p className="pos-item-meta">{t('return.invoice')} <bdi dir="ltr">{entry.invoiceId}</bdi></p>
                </div>
                <Button className="action action-secondary" disabled={busy !== null}
                  data-pending={busy === 'check' ? '' : undefined}
                  onClick={() => void checkRecovered(entry)}>{t('op.ambiguous.check')}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {recovered.closed.length > 0 && (
        <section className="card pos-card draft-review" aria-labelledby="return-recovered-closed">
          <Notice tone="info" message={t('op.pending.closed')} />
          <div className="draft-actions">
            {recovered.closed.map((id) => (
              <Button key={id} className="action action-secondary" disabled={busy !== null}
                onClick={() => dismissClosedReturn(id)}>{t('op.recovery.dismiss')}</Button>
            ))}
          </div>
        </section>
      )}
      {invoice === null && (
        <form className="grid gap-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); submitLookup() }}>
          <Field name="return-invoice" className="form-field" disabled={busy !== null}>
            <FieldLabel>{t('return.invoice')}</FieldLabel>
            <Input className="text-control text-ltr" type="text" autoComplete="off" dir="ltr" spellCheck={false}
              pattern={UUID_PATTERN_SOURCE} maxLength={36} value={invoiceInput} onValueChange={(next) => {
                setInvoiceInput(next)
                setInvalid(null)
              }} required />
          </Field>
          {shift === null && <Notice tone="info" message={t('return.shiftRequired')} />}
          <Button className="action action-primary justify-self-start" type="submit" disabled={busy !== null || shift === null}
            data-pending={busy === 'lookup' ? '' : undefined}>
            {busy === 'lookup' && spinner}
            {t('return.lookup')}
          </Button>
        </form>
      )}
      {invoice !== null && pendingUnresolved && (
        <>
          <Notice tone="warning" message={t('return.pending')} />
          <Button className="action action-secondary justify-self-start" disabled={busy !== null}
            data-pending={busy === 'check' ? '' : undefined} onClick={() => void checkLocked()}>
            {busy === 'check' && spinner}
            {t('op.ambiguous.check')}
          </Button>
        </>
      )}
      {invoice !== null && locked && (
        <>
          <Notice tone="warning" message={t('op.ambiguous')} />
          <p className="pos-item-meta">
            {t('op.recovery.reference')} <bdi dir="ltr">{operationId}</bdi>
          </p>
          <Button className="action action-secondary justify-self-start" disabled={busy !== null}
            data-pending={busy === 'check' ? '' : undefined} onClick={() => void checkLocked()}>
            {busy === 'check' && spinner}
            {t('op.ambiguous.check')}
          </Button>
        </>
      )}
      {invoice !== null && !pendingUnresolved && !locked && preview !== null && result === null && (
        <>
          <p className="pos-item-meta">
            {t('op.recovery.reference')} <bdi dir="ltr">{preview.invoiceId}</bdi>
          </p>
          <h3 className="text-base font-semibold">{t('return.lines')}</h3>
          <ul className="pos-rows">
            {preview.lines.map((line) => {
              const max = returnableQuantity(line.remainingQuantity)
              const quantity = selection.quantities[line.lineId] ?? 0
              return (
                <li key={line.lineId} className="pos-row">
                  <div className="pos-item-main">
                    <p className="pos-item-name">{line.itemId !== undefined ? <bdi>{line.itemId}</bdi> : <bdi dir="ltr">{line.lineId}</bdi>}</p>
                    <p className="pos-item-meta">
                      <Kwd value={line.price} />
                      <span> · {t('return.remaining')} {line.remainingQuantity}</span>
                    </p>
                  </div>
                  {max <= 0 ? <span className="pos-stock-out">{t('pos.items.outOfStock')}</span> : quantity > 0 ? (
                    <span className="pos-qty" role="group" aria-label={t('pos.items.quantity')}>
                      <button type="button" className="qty-action" disabled={busy !== null}
                        onClick={() => setQuantity(line.lineId, line.remainingQuantity, quantity - 1)}
                        aria-label={t('pos.items.decrease')}>−</button>
                      <span className="pos-qty-value">{quantity}</span>
                      <button type="button" className="qty-action" disabled={busy !== null || quantity >= max}
                        onClick={() => setQuantity(line.lineId, line.remainingQuantity, quantity + 1)}
                        aria-label={t('pos.items.increase')}>+</button>
                    </span>
                  ) : (
                    <Button className="action action-secondary" disabled={busy !== null}
                      onClick={() => setQuantity(line.lineId, line.remainingQuantity, 1)}>{t('pos.cart.add')}</Button>
                  )}
                </li>
              )
            })}
          </ul>
          <h3 className="text-base font-semibold">{t('return.refunds')}</h3>
          <ul className="pos-rows">
            {preview.tenders.map((tender) => (
              <li key={tender.tenderId} className="pos-row">
                <div className="pos-item-main">
                  <p className="pos-item-name"><bdi dir="ltr">{tender.method}</bdi></p>
                  <p className="pos-item-meta">
                    {t('return.remainingBalance')} <Kwd value={tender.remaining} />
                  </p>
                </div>
                <Field name={`refund-${tender.tenderId}`} className="form-field" disabled={busy !== null}>
                  <FieldLabel>{t('payment.amount')}</FieldLabel>
                  <Input className="text-control text-ltr" type="text" inputMode="decimal" autoComplete="off" dir="ltr"
                    pattern={KWD_PATTERN_SOURCE} maxLength={10} spellCheck={false}
                    value={selection.allocations[tender.tenderId] ?? ''}
                    onValueChange={(next) => setAllocation(tender.tenderId, next)} />
                </Field>
              </li>
            ))}
          </ul>
          <div className="pos-total-row">
            <span>{t('return.total')}</span>
            <Kwd value={kwdFromMills(totalMills)} />
          </div>
          {totalMills > 0 && allocatedMills !== totalMills && (
            <Notice tone="warning" message={t('return.allocateExactly')} />
          )}
          <Button className="action action-primary justify-self-start" disabled={busy !== null || !exact}
            data-pending={busy === 'confirm' ? '' : undefined} onClick={() => void submitConfirm()}>
            {busy === 'confirm' && spinner}
            {t('return.confirm')}
          </Button>
          <p className="pos-item-meta">{t('pos.payment.simulated')}</p>
        </>
      )}
    </section>
  )
}
