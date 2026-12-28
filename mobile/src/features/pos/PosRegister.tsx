import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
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

// Bridge failures the demo register phrases in its own words; the rest reuse
// the shared account wording.
const POS_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  denied: 'pos.denied',
  'bridge-unavailable': 'pos.unavailable',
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

function ReceiptView({ receipt, onDone }: { receipt: SaleReceipt; onDone: () => void }) {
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
      <p className="pos-item-meta">{t('pos.payment.simulated')}</p>
      <Button className="action action-primary justify-self-start" onClick={onDone}>{t('pos.receipt.done')}</Button>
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
  const idempotency = useRef<{ signature: string; key: string } | null>(null)
  const restoredRef = useRef(false)
  const savedSignature = useRef<string | null>(null)
  const revalidateRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    let current = true
    const capture = controller.capture()
    void posBridge.state().then((result) => {
      if (!current || !capture()) return
      if (!result.ok && result.failure === 'session-ended') void controller.revalidate()
      else setLoaded(result)
    })
    return () => { current = false }
  }, [controller, attempt])

  // Handlers may reset synchronously; the load itself always runs in the effect above.
  function refresh() {
    setLoaded(null)
    setAttempt((next) => next + 1)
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

  const cart = useMemo<CartLine[]>(() => {
    if (!catalog) return []
    return catalog.items.flatMap((item) => {
      const quantity = quantities[item.id] ?? 0
      return quantity > 0 ? [{ item, quantity, price: priceOverrides[item.id] ?? item.price }] : []
    })
  }, [catalog, quantities, priceOverrides])

  const totalMills = useMemo(() =>
    cart.reduce((sum, { price, quantity }) => sum + (kwdMills(price) ?? 0) * quantity, 0), [cart])

  // The same cart confirmed twice reuses the key; any change issues a new one.
  const cartSignature = useMemo(() =>
    JSON.stringify([cart.map(({ item, quantity, price }) => [item.id, quantity, price]), customerId]), [cart, customerId])

  const shift = catalog?.shift ?? null
  const busy = pending !== null
  const cartLocked = sync.handle?.locked === true
  const draftReady = sync.bound === true && !cartLocked && revised === null && refused === null
  // A stable callback reference: the restore effect must not depend on the whole
  // sync object, whose identity changes when bind or save state flips mid-flight.
  const restoreDraft = sync.restore

  function applySealed() {
    setQuantities({})
    setPriceOverrides({})
    setCustomerId(null)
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
  useEffect(() => {
    if (!shift || cartLocked || sync.bound !== true) return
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
  }, [cart, cartLocked, cartSignature, customerId, shift, sync])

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
  async function confirmSale() {
    if (!shift || cart.length === 0 || totalMills <= 0 || !draftReady) return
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

  if (receipt) return <ReceiptView receipt={receipt} onDone={() => setReceipt(null)} />

  return (
    <div className="grid gap-4">
      {actionError && <Notice tone="error" message={t(actionError)} />}
      {sync.bound === false && !sync.unavailable && sync.bindFailure !== null && (
        <Notice tone="error" message={t(accountError(sync.bindFailure))} />
      )}
      {sync.saveFailure && <Notice tone="warning" message={t('draft.save.failed')} />}
      {revised && <RevisedQuoteCard quote={revised} onAccept={acceptRevised} onDismiss={() => setRevised(null)} />}
      {refused && <InsufficientCard quote={refused} onDismiss={() => setRefused(null)} />}
      <div className="pos-grid">
      <section className="card pos-card" aria-labelledby="pos-items-heading">
        <div className="pos-card-head">
          <span className="icon-tile icon-tile-teal"><ScanBarcodeIcon className="size-5" /></span>
          <h2 id="pos-items-heading" className="text-lg font-semibold leading-snug">{t('pos.items.title')}</h2>
        </div>
        {catalog.items.length === 0 ? <p className="text-pm-fg-soft">{t('pos.items.empty')}</p> : (
          <ul className="pos-rows">
            {catalog.items.map((item) => (
              <ItemRow key={item.id} item={item} quantity={quantities[item.id] ?? 0} onQuantity={setQuantity}
                disabled={busy || cartLocked} />
            ))}
          </ul>
        )}
      </section>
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
          {cartLocked ? (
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
