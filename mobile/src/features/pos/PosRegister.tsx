import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
import { operationsBridge, supportsOperations, type OperationPendingEntry } from '../../api/operations'
import { returnsBridge } from '../../api/returns'
import { posBridge, type PosItem, type PosState, type SaleReceipt, type ShiftOutcome } from '../../api/pos'
import { INPUT_LIMITS, KWD_PATTERN_SOURCE, kwdFromMills, kwdMills, normalizeKwd, type Money } from '../../api/protocol'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { ChoiceField } from '../account/AccountFields'
import { accountError } from '../account/useAccountTask'
import { BootScreen } from '../shell/BootScreen'
import { LoaderCircleIcon, ScanBarcodeIcon, ShieldCheckIcon, XIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { InsufficientCard, Kwd, RevisedQuoteCard, useDraftSync, type QuoteOutcome } from './Draft'
import type { DraftQuote } from '../../api/drafts'
import { PaymentPanel, type PaymentOperation } from './Payment'
import { PrintControls } from '../print/PrintControls'
import { ReturnPanel } from './Return'
import { ScanPanel, type ScanAddOutcome } from './Scan'

// Bridge failures the demo register phrases in its own words; the rest reuse
// the shared account wording.
const POS_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  denied: 'pos.denied',
  'bridge-unavailable': 'pos.unavailable',
  superseded: 'op.stale',
}

function posError(failure: BridgeFailure): MessageKey {
  return POS_ERRORS[failure] ?? accountError(failure)
}

// A UUID per confirmation attempt, retained across retries of the same cart so
// the server returns the same receipt instead of committing twice.
function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// Local stepper glyphs: the shell icon set has no plus/minus pair and the POS
// feature keeps its additions self-contained.
function StepIcon({ up }: { up: boolean }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" width="1em" height="1em" aria-hidden="true" focusable="false">
      {up ? <><path d="M5 12h14" /><path d="M12 5v14" /></> : <path d="M5 12h14" />}
    </svg>
  )
}

function MoneyField({ name, label, value, onValue, invalid, disabled }: {
  name: string
  label: string
  value: string
  onValue: (next: string) => void
  invalid: boolean
  disabled: boolean
}) {
  const { t } = useI18n()
  return (
    <Field name={name} className="form-field" disabled={disabled}>
      <FieldLabel>{label}</FieldLabel>
      <Input className="text-control text-ltr" type="text" inputMode="decimal" autoComplete="off" dir="ltr"
        pattern={KWD_PATTERN_SOURCE} maxLength={INPUT_LIMITS.money} enterKeyHint="done" spellCheck={false}
        value={value} onValueChange={onValue} required />
      {invalid && <p className="text-sm text-pm-danger">{t('pos.money.invalid')}</p>}
    </Field>
  )
}

function ItemRow({ item, quantity, onQuantity, disabled }: {
  item: PosItem
  quantity: number
  onQuantity: (item: PosItem, quantity: number) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const outOfStock = item.stock <= 0
  return (
    <li className="pos-row">
      <div className="pos-item-main">
        <p className="pos-item-name"><bdi>{item.name}</bdi></p>
        <p className="pos-item-meta">
          <Kwd value={item.price} />
          {outOfStock
            ? <span className="pos-stock-out">{t('pos.items.outOfStock')}</span>
            : <span>{t('pos.items.inStock')} {item.stock}</span>}
        </p>
      </div>
      {outOfStock ? null : quantity > 0 ? (
        <span className="pos-qty" role="group" aria-label={t('pos.items.quantity')}>
          <button type="button" className="qty-action" disabled={disabled} onClick={() => onQuantity(item, quantity - 1)}
            aria-label={t('pos.items.decrease')}>
            <StepIcon up={false} />
          </button>
          <span className="pos-qty-value">{quantity}</span>
          <button type="button" className="qty-action" disabled={disabled || quantity >= item.stock}
            onClick={() => onQuantity(item, quantity + 1)} aria-label={t('pos.items.increase')}>
            <StepIcon up />
          </button>
        </span>
      ) : (
        <Button className="action action-secondary" disabled={disabled} onClick={() => onQuantity(item, 1)}>{t('pos.cart.add')}</Button>
      )}
    </li>
  )
}

function ReceiptView({ receipt, onDone, onReturn }: { receipt: SaleReceipt; onDone: () => void; onReturn?: () => void }) {
  const { t } = useI18n()
  return (
    <section className="card pos-card pos-receipt" aria-labelledby="pos-receipt-heading">
      <div className="pos-receipt-head">
        <span className="pos-demo-tag">{t('pos.receipt.demo')}</span>
        <h2 id="pos-receipt-heading" className="text-lg font-semibold">{t('pos.receipt.title')}</h2>
        <span className="pos-item-meta">{t('pos.receipt.number')} <bdi dir="ltr">{receipt.receiptNo}</bdi></span>
      </div>
      <Notice tone="success" message={t('pos.receipt.saved')} />
      <ul className="pos-receipt-lines">
        {receipt.lines.map((line) => (
          <li key={line.itemId} className="pos-line">
            <span><bdi>{line.name}</bdi> × {line.quantity}</span>
            <Kwd value={line.subtotal} />
          </li>
        ))}
      </ul>
      <div className="pos-total-row">
        <span>{t('pos.cart.total')}</span>
        <Kwd value={receipt.total} />
      </div>
      {/* Print controls of the confirmed demo sale (FR-020). The receipt view
      mounts only on a fresh commit display, so the non-zero token below is
      the one automatic dispatch pass; recoveries replay elsewhere. */}
      <PrintControls documentKind="receipt" documentId={receipt.saleId} autoToken={1} />
      <p className="pos-item-meta">{t('pos.payment.simulated')}</p>
      <div className="draft-actions">
        {onReturn !== undefined && (
          <Button className="action action-secondary" onClick={onReturn}>{t('return.open')}</Button>
        )}
        <Button className="action action-primary" onClick={onDone}>{t('pos.receipt.done')}</Button>
      </div>
    </section>
  )
}

type CartLine = { item: PosItem; quantity: number; price: Money }

export function PosRegister() {
  const { t } = useI18n()
  const { controller } = useSession()
  const sync = useDraftSync()
  const [loaded, setLoaded] = useState<BridgeResult<PosState> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [priceOverrides, setPriceOverrides] = useState<Record<string, Money>>({})
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<SaleReceipt | null>(null)
  const [pending, setPending] = useState<'sale' | 'open' | 'close' | 'quote' | null>(null)
  const [actionError, setActionError] = useState<MessageKey | null>(null)
  const [shiftNotice, setShiftNotice] = useState<MessageKey | null>(null)
  const [closeSummary, setCloseSummary] = useState<ShiftOutcome | null>(null)
  const [revised, setRevised] = useState<DraftQuote | null>(null)
  const [refused, setRefused] = useState<DraftQuote | null>(null)
  const [openingCash, setOpeningCash] = useState('')
  const [openingInvalid, setOpeningInvalid] = useState(false)
  const [countedCash, setCountedCash] = useState('')
  const [countedInvalid, setCountedInvalid] = useState(false)
  const [session, setSession] = useState<PaymentOperation | null>(null)
  const [committedRecovery, setCommittedRecovery] = useState<{ operationId: string; resultRef: string } | null>(null)
  const [blockedRecovery, setBlockedRecovery] = useState<{ operationId: string; reference?: string }[]>([])
  const [closedRecovery, setClosedRecovery] = useState<string[]>([])
  const [unsentPending, setUnsentPending] = useState(0)
  const [opNotice, setOpNotice] = useState<MessageKey | null>(null)
  const [showReturns, setShowReturns] = useState(false)
  const [returnInvoice, setReturnInvoice] = useState<string | null>(null)
  const [returnCommitted, setReturnCommitted] = useState<{ operationId: string; resultRef: string }[]>([])
  // Looked-up items the loaded snapshot did not list yet (037-G FR-019): the
  // lookup result is the live branch answer, so a scanned item joins the cart
  // even when the register list was read earlier.
  const [scanItems, setScanItems] = useState<Record<string, PosItem>>({})
  const idempotency = useRef<{ signature: string; key: string } | null>(null)
  const restoredRef = useRef(false)
  const savedSignature = useRef<string | null>(null)
  const revalidateRef = useRef<() => Promise<void>>(async () => {})
  const recoverRef = useRef<(canReturn?: boolean) => Promise<void>>(async () => {})
  const sessionRef = useRef<PaymentOperation | null>(null)
  const forgetting = useRef<string | null>(null)

  useEffect(() => { sessionRef.current = session })

  useEffect(() => {
    let current = true
    const capture = controller.capture()
    void posBridge.state().then((result) => {
      if (!current || !capture()) return
      if (!result.ok && result.failure === 'session-ended') void controller.revalidate()
      else {
        setLoaded(result)
        const canReturn = result.ok && result.value.canProcessReturns === true
        if (!canReturn) {
          setShowReturns(false)
          setReturnInvoice(null)
          setReturnCommitted([])
        }
        void recoverRef.current(canReturn)
      }
    })
    return () => { current = false }
  }, [controller, attempt])

  // Handlers may reset synchronously; the load itself always runs in the effect above.
  function refresh() {
    setLoaded(null)
    setAttempt((next) => next + 1)
  }

  // Item entry (037-G FR-019): the looked-up item joins the cart through the
  // same quantity rules as the Add button — one step per scan, bounded by
  // stock, and never for an out-of-stock item.
  function addScannedItem(item: PosItem): ScanAddOutcome {
    if (item.stock <= 0) return 'out-of-stock'
    setQuantity(item, (quantities[item.id] ?? 0) + 1)
    if (!catalog?.items.some((entry) => entry.id === item.id)) {
      setScanItems((existing) => (existing[item.id] ? existing : { ...existing, [item.id]: item }))
    }
    return 'added'
  }

  function setQuantity(item: PosItem, next: number) {
    const bounded = Math.max(0, Math.min(item.stock, next))
    setQuantities((current) => {
      const updated = { ...current }
      if (bounded === 0) {
        delete updated[item.id]
        return updated
      }
      updated[item.id] = bounded
      return updated
    })
  }

  const catalog = loaded?.ok ? loaded.value : null
  const loadFailure = loaded && !loaded.ok ? posError(loaded.failure) : null

  // Scanned items missing from the loaded snapshot; the register list is the
  // price source of record, so a refreshed snapshot absorbs an extra back.
  const scanExtras = useMemo(() => {
    if (!catalog) return []
    return Object.values(scanItems).filter((item) => !catalog.items.some((entry) => entry.id === item.id))
  }, [catalog, scanItems])

  const cart = useMemo<CartLine[]>(() => {
    if (!catalog) return []
    return [...catalog.items, ...scanExtras].flatMap((item) => {
      const quantity = quantities[item.id] ?? 0
      return quantity > 0 ? [{ item, quantity, price: priceOverrides[item.id] ?? item.price }] : []
    })
  }, [catalog, scanExtras, quantities, priceOverrides])

  const totalMills = useMemo(() =>
    cart.reduce((sum, { price, quantity }) => sum + (kwdMills(price) ?? 0) * quantity, 0), [cart])

  // The same cart confirmed twice reuses the key; any change issues a new one.
  const cartSignature = useMemo(() =>
    JSON.stringify([cart.map(({ item, quantity, price }) => [item.id, quantity, price]), customerId]), [cart, customerId])

  const shift = catalog?.shift ?? null
  const busy = pending !== null
  const cartLocked = sync.handle?.locked === true
  const cartFrozen = session !== null
  const draftReady = sync.bound === true && !cartLocked && revised === null && refused === null
  // A stable callback reference: the restore effect must not depend on the whole
  // sync object, whose identity changes when bind or save state flips mid-flight.
  const restoreDraft = sync.restore

  function applySealed() {
    setQuantities({})
    setPriceOverrides({})
    setCustomerId(null)
    setScanItems({})
    setRevised(null)
    setRefused(null)
    setActionError('pos.denied')
    refresh()
  }

  function applyOutcome(outcome: QuoteOutcome) {
    switch (outcome.kind) {
      case 'sealed':
        applySealed()
        break
      case 'session-ended':
        void controller.revalidate()
        break
      case 'changed':
        setRefused(null)
        setRevised(outcome.quote)
        break
      case 'insufficient':
        setRevised(null)
        setRefused(outcome.quote)
        break
      case 'ready':
        setRevised(null)
        setRefused(null)
        break
      case 'failed':
        setActionError('draft.quote.failed')
        break
    }
  }

  // Live revalidation (FR-007/FR-008): a locked draft quotes its stored
  // revision; an active cart saves and quotes before anything else happens.
  async function revalidateQuote() {
    if (!shift || pending !== null) return
    const capture = controller.capture()
    setPending('quote')
    setActionError(null)
    let outcome: QuoteOutcome
    if (cartLocked) outcome = await sync.revalidateLocked()
    else if (cart.length > 0) {
      outcome = await sync.quote({
        shiftId: shift.id,
        customerId,
        lines: cart.map(({ item, quantity, price }) => ({ itemId: item.id, quantity, price })),
      })
    } else outcome = { kind: 'ready' }
    if (!capture()) return
    setPending(null)
    applyOutcome(outcome)
    if (outcome.kind === 'ready' && cartLocked) {
      restoredRef.current = false
      restoreDraft(catalog, (data) => {
        setQuantities(data.quantities)
        setPriceOverrides(data.prices)
        setCustomerId(data.customerId)
      })
    }
  }

  useEffect(() => { revalidateRef.current = revalidateQuote })

  // Reconnect revalidation: resume or network return re-quotes the current cart.
  useEffect(() => {
    function wake() {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      void revalidateRef.current()
      // Refresh live POS permissions before recovering protected operations.
      setAttempt((current) => current + 1)
    }
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    const onOnline = () => { if (navigator.onLine) wake() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  /**
   * Read-only recovery (037-D T026, FR-009/FR-010): after resume, reconnect
   * or a lost response, every scoped identity — including proposed ones, in
   * case a lost reserve actually took — is checked one by one through
   * authoritative GET status reads plus discovery. Nothing is ever written
   * on resume, not even for committed outcomes. A committed result clears
   * only its matching session and paid draft and is reported with its
   * reference; a closed one is reported until its explicit dismissal; an
   * in-progress, manual-review or attempt-linked operation is never adopted
   * as collectible and stays blocked with its reference retained. Only a
   * plain reserved operation of the current cart returns to the payment
   * surface. 404 and outages never unlock a collection.
   */
  async function recoverPayments(canReturn = catalog?.canProcessReturns === true) {
    if (!supportsOperations()) return
    const capture = controller.capture()
    // GET-only recovery: the locally pending identities plus the scoped
    // discovery read, so outstanding work stays recoverable even when the
    // local index was lost.
    const [pending, discovered] = await Promise.all([
      operationsBridge.pending(),
      operationsBridge.discover(),
    ])
    if (!pending.ok && !discovered.ok) return
    const entries: { operationId: string; kind: string; state: string; workRef: string }[] = []
    const seen = new Set<string>()
    if (pending.ok) {
      for (const entry of pending.value.operations as OperationPendingEntry[]) {
        seen.add(entry.operationId)
        entries.push({ operationId: entry.operationId, kind: entry.kind, state: entry.state, workRef: entry.workRef })
      }
    }
    if (discovered.ok) {
      for (const operation of discovered.value.operations) {
        if (seen.has(operation.operationId)) continue
        entries.push({
          operationId: operation.operationId, kind: operation.kind, state: operation.state, workRef: operation.workRef,
        })
      }
    }
    const committed: { operationId: string; resultRef: string }[] = []
    const blocked: { operationId: string; reference?: string }[] = []
    const closed: string[] = []
    let adopted: PaymentOperation | null = null
    let unsent = 0
    let clearMatching = false
    let returnUnresolved = false
    const returnCommittedFound: { operationId: string; resultRef: string }[] = []
    for (const entry of entries) {
      if (entry.kind === 'return') {
        // A submitted return of a permitted user is answered here GET-only
        // (037-D T030): a committed result surfaces its reference even after
        // a restart, an unresolved one opens the returns screen, and a closed
        // one joins the dismissible notices. A merely previewed intent
        // (absent on the service) never surfaces.
        if (!canReturn || showReturns) continue
        const answer = await returnsBridge.status(entry.operationId)
        if (!capture()) return
        if (!answer.ok) continue
        if (answer.value.state === 'committed') {
          returnCommittedFound.push({
            operationId: answer.value.operationId, resultRef: answer.value.resultRef ?? '',
          })
        } else if (answer.value.state === 'closed_no_effect') {
          closed.push(answer.value.operationId)
        } else {
          returnUnresolved = true
        }
        continue
      }
      // Proposed identities are checked too: a lost reserve may have taken.
      const status = await operationsBridge.status(entry.operationId)
      if (!capture()) return
      if (!status.ok) {
        if (status.failure === 'not-found' && entry.state === 'proposed') unsent += 1
        else blocked.push({ operationId: entry.operationId })
        continue
      }
      const outcome = status.value
      if (outcome.state === 'committed') {
        committed.push({ operationId: outcome.operationId, resultRef: outcome.resultRef ?? '' })
        if (sessionRef.current?.operationId === outcome.operationId
          || entry.workRef === sync.handle?.draftId) {
          clearMatching = true
        }
      } else if (outcome.state === 'closed_no_effect') {
        closed.push(outcome.operationId)
        if (sessionRef.current?.operationId === outcome.operationId) clearMatching = true
      } else if (outcome.state === 'in_progress' || outcome.state === 'manual_review'
        || outcome.paymentAttemptId !== undefined) {
        // Unresolved or exposed: never collectible, the reference stays.
        blocked.push({ operationId: outcome.operationId, reference: outcome.paymentAttemptId })
      } else if (entry.workRef === sync.handle?.draftId && sessionRef.current === null) {
        adopted = {
          operationId: outcome.operationId,
          state: 'reserved',
          revision: outcome.revision,
          generation: outcome.generation,
          attempt: null,
          evidence: null,
        }
      } else {
        blocked.push({ operationId: outcome.operationId, reference: outcome.paymentAttemptId })
      }
    }
    if (!capture()) return
    if (clearMatching) {
      setSession(null)
      setQuantities({})
      setPriceOverrides({})
      setCustomerId(null)
      setScanItems({})
      sync.discard()
    }
    // A permitted cashier with an unresolved submitted return lands on the
    // returns screen, where the protected id is checked GET-only.
    if (returnUnresolved && sessionRef.current === null && !showReturns) setShowReturns(true)
    setReturnCommitted(returnCommittedFound)
    setCommittedRecovery(committed[0] ?? null)
    setBlockedRecovery(blocked)
    setClosedRecovery(closed)
    setUnsentPending(unsent)
    if (adopted !== null) setSession(adopted)
  }

  useEffect(() => { recoverRef.current = recoverPayments })

  function dismissReturnCommitted(operationId: string) {
    void operationsBridge.forget(operationId)
    setReturnCommitted((current) => current.filter((entry) => entry.operationId !== operationId))
  }

  function dismissCommitted() {
    const entry = committedRecovery
    if (entry !== null) void operationsBridge.forget(entry.operationId)
    setCommittedRecovery(null)
  }

  function dismissClosed(operationId: string) {
    void operationsBridge.forget(operationId)
    setClosedRecovery((current) => current.filter((id) => id !== operationId))
  }

  /**
   * The explicit settlement of a blocked operation after an authorized
   * resolution (037-D T025): the confirm without tender legs commits only
   * when the recorded approval is verified — otherwise the server refuses
   * and the block stays exactly as it was.
   */
  async function settleBlocked(operationId: string) {
    const capture = controller.capture()
    const result = await operationsBridge.confirm(operationId, [])
    if (!capture()) return
    if (!result.ok) {
      if (result.failure === 'session-ended') void controller.revalidate()
      else setOpNotice(result.failure === 'conflict' ? 'op.blocked' : 'op.stale')
      return
    }
    setBlockedRecovery((current) => current.filter((entry) => entry.operationId !== operationId))
    setCommittedRecovery({ operationId, resultRef: result.value.resultRef })
    void operationsBridge.forget(operationId)
  }

  async function closeBlocked(operationId: string) {
    const capture = controller.capture()
    const closed = await operationsBridge.close(operationId)
    if (!capture()) return
    if (!closed.ok) {
      if (closed.failure === 'conflict' || closed.failure === 'superseded') setOpNotice('op.blocked')
      else if (closed.failure !== 'session-ended') setOpNotice('op.stale')
      else void controller.revalidate()
      return
    }
    if (closed.value.status === 'committed') {
      setBlockedRecovery((current) => current.filter((entry) => entry.operationId !== operationId))
      setCommittedRecovery({ operationId, resultRef: closed.value.resultRef ?? '' })
      return
    }
    if (closed.value.status === 'manual_review') {
      // The close refuses to seal a generation under review: the entry stays
      // blocked with its reference — never forgotten, never reported closed.
      setOpNotice('op.blocked')
      return
    }
    await operationsBridge.forget(operationId)
    if (!capture()) return
    setBlockedRecovery((current) => current.filter((entry) => entry.operationId !== operationId))
    setOpNotice('op.pending.closed')
  }

  // Draft restore happens once per mount; the register keeps its state across refreshes.
  useEffect(() => {
    if (sync.bound !== true || !catalog || restoredRef.current) return
    restoredRef.current = true
    return restoreDraft(catalog, (data) => {
      setQuantities(data.quantities)
      setPriceOverrides(data.prices)
      setCustomerId(data.customerId)
    })
  }, [catalog, restoreDraft, sync.bound])

  // Every visible cart change persists a new revision; an emptied cart discards the draft.
  // A frozen cart (payment in progress) never saves: the reserved terms stay untouched.
  useEffect(() => {
    if (!shift || cartLocked || cartFrozen || sync.bound !== true) return
    if (savedSignature.current === cartSignature) return
    savedSignature.current = cartSignature
    if (cart.length === 0) {
      sync.discard()
      return
    }
    void sync.save({
      shiftId: shift.id,
      customerId,
      lines: cart.map(({ item, quantity, price }) => ({ itemId: item.id, quantity, price })),
    })
  }, [cart, cartFrozen, cartLocked, cartSignature, customerId, shift, sync])

  function submitOpen() {
    const amount = normalizeKwd(openingCash)
    if (amount === null) {
      setOpeningInvalid(true)
      return
    }
    setOpeningInvalid(false)
    const capture = controller.capture()
    setPending('open')
    setActionError(null)
    setShiftNotice(null)
    void posBridge.open(amount).then((result) => {
      if (!capture()) return
      setPending(null)
      if (!result.ok) {
        if (result.failure === 'session-ended') void controller.revalidate()
        else setActionError(posError(result.failure))
        return
      }
      setOpeningCash('')
      setShiftNotice('pos.shift.opened')
      refresh()
    })
  }

  function submitClose() {
    const amount = normalizeKwd(countedCash)
    if (!shift) return
    if (amount === null) {
      setCountedInvalid(true)
      return
    }
    setCountedInvalid(false)
    const capture = controller.capture()
    setPending('close')
    setActionError(null)
    setShiftNotice(null)
    void posBridge.close(shift.id, amount).then((result) => {
      if (!capture()) return
      setPending(null)
      if (!result.ok) {
        if (result.failure === 'session-ended') void controller.revalidate()
        else setActionError(posError(result.failure))
        return
      }
      setCloseSummary(result.value)
      setShiftNotice('pos.shift.closed')
      setCountedCash('')
      refresh()
    })
  }

  // FR-008: confirmation always revalidates permission, prices and stock
  // first. Only a 'ready' quote reaches the sale request; 'changed' requires
  // the explicit review surface and 'insufficient' blocks until quantities fit.
  // On Android the sale is then fenced (037-D T025): reserve the reviewed
  // operation and confirm exactly those frozen terms — there is no unfenced
  // sale fallback behind the native plugin. The legacy demo sale path stays
  // only for synthetic environments where the native plugin is absent.
  async function confirmSale() {
    if (!shift || cart.length === 0 || totalMills <= 0 || !draftReady || session !== null) return
    const capture = controller.capture()
    setPending('quote')
    setActionError(null)
    const outcome = await sync.quote({
      shiftId: shift.id,
      customerId,
      lines: cart.map(({ item, quantity, price }) => ({ itemId: item.id, quantity, price })),
    })
    if (!capture()) return
    setPending(null)
    if (outcome.kind !== 'ready') {
      applyOutcome(outcome)
      return
    }
    setRevised(null)
    setRefused(null)
    const draftId = sync.handle?.draftId
    if (supportsOperations()) {
      if (draftId === undefined) {
        setActionError('draft.quote.failed')
        return
      }
      setPending('sale')
      const reserved = await operationsBridge.reserve(draftId)
      if (!capture()) return
      setPending(null)
      if (!reserved.ok) {
        if (reserved.failure === 'session-ended') {
          sync.lock()
          void controller.revalidate()
        } else if (reserved.failure === 'denied') {
          applySealed()
          sync.seal()
        } else {
          setActionError(posError(reserved.failure))
          if (reserved.failure === 'superseded' || reserved.failure === 'conflict') void recoverRef.current()
        }
        return
      }
      if (reserved.value.status !== 'reserved') {
        // review_required: another pending generation holds this work —
        // recover it instead of starting a new sale.
        setActionError('op.stale')
        void recoverRef.current()
        return
      }
      setSession({
        operationId: reserved.value.operationId,
        state: 'reserved',
        revision: reserved.value.revision,
        generation: reserved.value.generation,
        attempt: null,
        evidence: null,
      })
      return
    }
    const key = idempotency.current?.signature === cartSignature
      ? idempotency.current.key
      : newIdempotencyKey()
    idempotency.current = { signature: cartSignature, key }
    setPending('sale')
    void posBridge.sale({
      shiftId: shift.id,
      ...(customerId ? { customerId } : {}),
      lines: cart.map(({ item, quantity }) => ({ itemId: item.id, quantity })),
      payment: 'simulated',
      total: kwdFromMills(totalMills),
      idempotencyKey: key,
    }).then((result) => {
      if (!capture()) return
      setPending(null)
      if (!result.ok) {
        // A refused confirmation keeps the key: retrying the same cart must
        // still resolve to one receipt, so only clear it after a commit.
        if (result.failure === 'conflict') {
          setActionError('pos.sale.conflict')
          refresh()
        } else if (result.failure === 'session-ended') {
          sync.lock()
          void controller.revalidate()
        } else if (result.failure === 'denied') {
          applySealed()
          sync.seal()
        } else {
          setActionError(posError(result.failure))
        }
        return
      }
      idempotency.current = null
      sync.discard()
      setReceipt(result.value)
      setQuantities({})
      setPriceOverrides({})
      setCustomerId(null)
      setScanItems({})
      refresh()
    })
  }

  // Explicit acceptance applies the revised terms to the cart; confirmation
  // stays a separate user action afterwards.
  function acceptRevised() {
    if (!revised || !catalog) return
    const quantities: Record<string, number> = {}
    const prices: Record<string, Money> = {}
    for (const line of revised.lines) {
      const item = catalog.items.find((entry) => entry.id === line.itemId)
      if (!item || line.quantity <= 0) continue
      quantities[item.id] = Math.min(line.quantity, item.stock)
      prices[item.id] = line.price
    }
    setQuantities(quantities)
    setPriceOverrides(prices)
    setRevised(null)
  }

  if (!loaded) return <BootScreen message="pos.loading" />

  if (!catalog) return (
    <div className="card account-panel">
      <h2 className="screen-title text-xl">{t('pos.items.title')}</h2>
      <Notice tone="error" message={t(loadFailure ?? 'pos.loadFailed')} />
      <div className="account-secondary-actions">
        <Button className="action action-primary" onClick={refresh}>{t('common.checkAgain')}</Button>
      </div>
    </div>
  )

  function closeReceipt() {
    if (forgetting.current !== null) {
      void operationsBridge.forget(forgetting.current)
      forgetting.current = null
    }
    setReceipt(null)
  }

  if (receipt) return <ReceiptView receipt={receipt} onDone={closeReceipt} onReturn={catalog?.canProcessReturns === true ? () => {
    closeReceipt()
    setReturnInvoice(receipt.saleId)
    setShowReturns(true)
  } : undefined} />

  function committedPanel(operationId: string, resultRef: string) {
    return (
      <section className="card pos-card draft-review" aria-labelledby="op-committed-heading">
        <h2 id="op-committed-heading" className="text-lg font-semibold">{t('op.committed.title')}</h2>
        <Notice tone="info" message={t('op.committed.note')} />
        <p className="pos-item-meta">{t('op.recovery.reference')} <bdi dir="ltr">{resultRef}</bdi></p>
        <div className="draft-actions">
          <Button className="action action-secondary" onClick={dismissCommitted}>{t('op.recovery.dismiss')}</Button>
        </div>
      </section>
    )
  }

  if (showReturns && catalog?.canProcessReturns === true) {
    return (
      <div className="grid gap-4">
        <ReturnPanel
          shift={shift}
          draftBound={sync.bound === true}
          canProcessReturns={catalog?.canProcessReturns === true}
          initialInvoice={returnInvoice}
          onBack={() => {
            setShowReturns(false)
            setReturnInvoice(null)
          }}
        />
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      {actionError && <Notice tone="error" message={t(actionError)} />}
      {opNotice && <Notice tone="success" message={t(opNotice)} />}
      {sync.bound === false && !sync.unavailable && sync.bindFailure !== null && (
        <Notice tone="error" message={t(accountError(sync.bindFailure))} />
      )}
      {sync.saveFailure && <Notice tone="warning" message={t('draft.save.failed')} />}
      {revised && <RevisedQuoteCard quote={revised} onAccept={acceptRevised} onDismiss={() => setRevised(null)} />}
      {refused && <InsufficientCard quote={refused} onDismiss={() => setRefused(null)} />}
      {committedRecovery !== null && committedPanel(committedRecovery.operationId, committedRecovery.resultRef)}
      {returnCommitted.length > 0 && (
        <section className="card pos-card draft-review" aria-labelledby="return-committed-heading">
          <h2 id="return-committed-heading" className="text-lg font-semibold">{t('return.committed.title')}</h2>
          <Notice tone="info" message={t('pos.receipt.saved')} />
          <ul className="pos-rows">
            {returnCommitted.map((entry) => (
              <li key={entry.operationId} className="pos-row">
                <div className="pos-item-main">
                  <p className="pos-item-meta">
                    {t('return.committed.ref')} <bdi dir="ltr">{entry.resultRef}</bdi>
                  </p>
                </div>
                <Button className="action action-secondary" disabled={busy}
                  onClick={() => dismissReturnCommitted(entry.operationId)}>{t('op.recovery.dismiss')}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {closedRecovery.length > 0 && (
        <section className="card pos-card draft-review" aria-labelledby="op-closed-heading">
          <h2 id="op-closed-heading" className="text-lg font-semibold">{t('op.pending.title')}</h2>
          <Notice tone="info" message={t('op.pending.closed')} />
          <div className="draft-actions">
            {closedRecovery.map((operationId) => (
              <Button key={operationId} className="action action-secondary"
                onClick={() => dismissClosed(operationId)}>{t('op.recovery.dismiss')}</Button>
            ))}
          </div>
        </section>
      )}
      {blockedRecovery.length > 0 && (
        <section className="card pos-card draft-review" aria-labelledby="op-blocked-heading">
          <h2 id="op-blocked-heading" className="text-lg font-semibold">{t('op.recovery.title')}</h2>
          <Notice tone="warning" message={t('op.blocked')} />
          <p className="text-pm-fg-soft">{t('op.recovery.blocked')}</p>
          <ul className="pos-rows">
            {blockedRecovery.map((entry) => (
              <li key={entry.operationId} className="pos-row">
                <div className="pos-item-main">
                  <p className="pos-item-meta"><bdi dir="ltr">{entry.reference ?? entry.operationId}</bdi></p>
                </div>
                <span className="pos-qty">
                  <Button className="action action-secondary" disabled={busy}
                    onClick={() => void settleBlocked(entry.operationId)}>{t('op.settle.action')}</Button>
                  <Button className="action action-secondary" disabled={busy}
                    onClick={() => void closeBlocked(entry.operationId)}>{t('op.pending.close')}</Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {unsentPending > 0 && session === null && (
        <Notice tone="info" message={t('op.pending.unsent')} />
      )}
      <div className="pos-grid">
      <section className="card pos-card" aria-labelledby="pos-items-heading">
        <div className="pos-card-head">
          <span className="icon-tile icon-tile-teal"><ScanBarcodeIcon className="size-5" /></span>
          <h2 id="pos-items-heading" className="text-lg font-semibold leading-snug">{t('pos.items.title')}</h2>
          {catalog.canProcessReturns === true && (
            <Button className="action action-secondary justify-self-start" disabled={busy}
              onClick={() => setShowReturns(true)}>{t('return.open')}</Button>
          )}
        </div>
        {catalog.items.length === 0 ? <p className="text-pm-fg-soft">{t('pos.items.empty')}</p> : (
          <ul className="pos-rows">
            {catalog.items.map((item) => (
              <ItemRow key={item.id} item={item} quantity={quantities[item.id] ?? 0} onQuantity={setQuantity}
                disabled={busy || cartLocked || cartFrozen} />
            ))}
          </ul>
        )}
      </section>
      <ScanPanel disabled={busy || cartLocked || cartFrozen} onAdd={addScannedItem}
        onSessionEnded={() => { void controller.revalidate() }} />
      <div className="pos-side">
        <section className="card pos-card" aria-labelledby="pos-shift-heading">
          <div className="pos-card-head">
            <span className="icon-tile icon-tile-orange"><ShieldCheckIcon className="size-5" /></span>
            <h2 id="pos-shift-heading" className="text-lg font-semibold leading-snug">
              {t(shift ? 'pos.shift.closeTitle' : 'pos.shift.openTitle')}
            </h2>
          </div>
          {shift ? (
            <>
              <dl className="pos-meta">
                <div><dt>{t('pos.shift.openingCash')}</dt><dd><Kwd value={shift.openingCash} /></dd></div>
                <div><dt>{t('pos.shift.expectedCash')}</dt><dd><Kwd value={shift.expectedCash} /></dd></div>
              </dl>
              <p className="text-pm-fg-soft">{t('pos.shift.closeNote')}</p>
              <form className="grid gap-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); submitClose() }}>
                <MoneyField name="countedCash" label={t('pos.shift.countedCash')} value={countedCash}
                  onValue={(next) => { setCountedCash(next); setCountedInvalid(false) }}
                  invalid={countedInvalid} disabled={busy} />
                <Button className="action action-primary" type="submit" disabled={busy}
                  data-pending={pending === 'close' ? '' : undefined}>
                  {pending === 'close' && <LoaderSpinner />}
                  {t('pos.shift.close')}
                </Button>
              </form>
            </>
          ) : (
            <>
              <p className="text-pm-fg-soft">{t('pos.shift.openNote')}</p>
              <form className="grid gap-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); submitOpen() }}>
                <MoneyField name="openingCash" label={t('pos.shift.openingCash')} value={openingCash}
                  onValue={(next) => { setOpeningCash(next); setOpeningInvalid(false) }}
                  invalid={openingInvalid} disabled={busy} />
                <Button className="action action-primary" type="submit" disabled={busy}
                  data-pending={pending === 'open' ? '' : undefined}>
                  {pending === 'open' && <LoaderSpinner />}
                  {t('pos.shift.open')}
                </Button>
              </form>
            </>
          )}
          {shiftNotice && <Notice tone={closeSummary ? 'success' : 'info'} message={t(shiftNotice)} />}
          {closeSummary && (
            <dl className="pos-meta">
              <div><dt>{t('pos.shift.expectedCash')}</dt><dd><Kwd value={closeSummary.expectedCash} /></dd></div>
              <div><dt>{t('pos.shift.countedCash')}</dt><dd><Kwd value={closeSummary.countedCash} /></dd></div>
              <div><dt>{t('pos.shift.variance')}</dt><dd><Kwd value={closeSummary.variance} /></dd></div>
            </dl>
          )}
        </section>
        <section className="card pos-card" aria-labelledby="pos-cart-heading">
          <div className="pos-card-head">
            <span className="icon-tile icon-tile-teal"><CartGlyph /></span>
            <h2 id="pos-cart-heading" className="text-lg font-semibold leading-snug">{t('pos.cart.title')}</h2>
          </div>
          {cartFrozen ? (
            <>
              {session !== null && (
                <PaymentPanel
                  operation={session}
                  total={kwdFromMills(totalMills)}
                  customerId={customerId}
                  onChange={(next) => setSession(next)}
                  onCommitted={(committed) => {
                    forgetting.current = session.operationId
                    setSession(null)
                    sync.discard()
                    setReceipt(committed)
                    setQuantities({})
                    setPriceOverrides({})
                    setCustomerId(null)
                    setScanItems({})
                    setOpNotice(null)
                    refresh()
                  }}
                  onClosed={(notice) => {
                    void operationsBridge.forget(session.operationId)
                    setSession(null)
                    setOpNotice(notice)
                    refresh()
                  }}
                  onSessionEnded={() => {
                    sync.lock()
                    void controller.revalidate()
                  }}
                  onError={(message) => setActionError(message)}
                  onNotice={(message) => {
                    setActionError(null)
                    setOpNotice(message)
                  }}
                />
              )}
              <p className="text-pm-fg-soft">{t('op.pending.note')}</p>
            </>
          ) : cartLocked ? (
            <>
              <Notice tone="warning" message={t('draft.locked')} />
              <Button className="action action-primary justify-self-start" disabled={busy}
                data-pending={pending === 'quote' ? '' : undefined} onClick={() => void revalidateQuote()}>
                {pending === 'quote' && <LoaderSpinner />}
                {t('draft.revalidate')}
              </Button>
            </>
          ) : (
            <>
              {cart.length === 0 ? <p className="text-pm-fg-soft">{t('pos.cart.empty')}</p> : (
                <ul className="pos-rows">
                  {cart.map(({ item, quantity, price }) => (
                    <li key={item.id} className="pos-row">
                      <div className="pos-item-main">
                        <p className="pos-item-name"><bdi>{item.name}</bdi></p>
                        <p className="pos-item-meta">
                          <Kwd value={price} />
                          <span>× {quantity}</span>
                        </p>
                      </div>
                      <span className="pos-qty">
                        <button type="button" className="qty-action" disabled={busy} onClick={() => setQuantity(item, quantity - 1)}
                          aria-label={t('pos.items.decrease')}>
                          <StepIcon up={false} />
                        </button>
                        <span className="pos-qty-value">{quantity}</span>
                        <button type="button" className="qty-action" disabled={busy || quantity >= item.stock}
                          onClick={() => setQuantity(item, quantity + 1)} aria-label={t('pos.items.increase')}>
                          <StepIcon up />
                        </button>
                        <button type="button" className="qty-action" disabled={busy} onClick={() => setQuantity(item, 0)}
                          aria-label={t('pos.cart.remove')}>
                          <XIcon className="size-4" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {catalog.customers.length > 0 && (
                <ChoiceField
                  label={`${t('pos.cart.customer')} · ${t('pos.cart.customerOptional')}`}
                  placeholder={t('pos.cart.customer')}
                  items={[{ value: '', label: t('pos.cart.noCustomer') },
                    ...catalog.customers.map((customer) => ({ value: customer.id, label: customer.name }))]}
                  value={customerId ?? ''}
                  onChange={(next) => setCustomerId(next === '' ? null : next)}
                  disabled={busy}
                />
              )}
              <div className="pos-total-row">
                <span>{t('pos.cart.total')}</span>
                <Kwd value={kwdFromMills(totalMills)} />
              </div>
              <Button className="action action-primary" type="button"
                disabled={busy || !shift || !draftReady || cart.length === 0 || totalMills <= 0}
                data-pending={pending === 'sale' || pending === 'quote' ? '' : undefined}
                onClick={() => void confirmSale()}>
                {pending === 'sale' && <LoaderSpinner />}
                {pending === 'quote' && <LoaderSpinner />}
                {t('pos.cart.confirm')}
              </Button>
              <p className="pos-item-meta">{t('pos.payment.simulated')}</p>
            </>
          )}
        </section>
      </div>
    </div>
  </div>
  )
}

function LoaderSpinner() {
  return <LoaderCircleIcon className="spinner size-5" />
}

function CartGlyph() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden="true" focusable="false">
      <circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" />
      <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
    </svg>
  )
}
