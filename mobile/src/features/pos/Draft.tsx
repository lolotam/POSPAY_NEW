import { Button } from '@ui-sdk/react/button'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { draftBridge, supportsDrafts, type DraftQuote } from '../../api/drafts'
import type { Money } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { Notice } from '../shell/Notice'
import { cx } from '../shell/styles'

/**
 * Draft feature (037-C): keeps the register cart mirrored into the native
 * encrypted draft store, runs the mandatory live quote before any
 * confirmation, and shows the explicit review surface for revised terms and
 * stock refusals. The page never touches the installation ID, the binding
 * secret or content digests — the bridge layer keeps those native-only.
 */

export function Kwd({ value, className }: { value: Money; className?: string }) {
  return <bdi dir="ltr" className={cx('pos-money', className)}>{`KWD ${value}`}</bdi>
}

export interface DraftCartLine {
  itemId: string
  quantity: number
  price: Money
}

export interface RestoredDraft {
  quantities: Record<string, number>
  prices: Record<string, Money>
  customerId: string | null
}

export type QuoteOutcome =
  | { kind: 'ready' }
  | { kind: 'changed'; quote: DraftQuote }
  | { kind: 'insufficient'; quote: DraftQuote }
  | { kind: 'sealed' }
  | { kind: 'session-ended' }
  | { kind: 'failed'; failure: BridgeFailure }

export interface DraftInput {
  shiftId: string
  customerId: string | null
  lines: DraftCartLine[]
}

interface HandleState {
  draftId: string
  locked: boolean
}

function lineItems(lines: DraftCartLine[]): { itemId: string; quantity: number; price: string }[] {
  return lines.map(({ itemId, quantity, price }) => ({ itemId, quantity, price }))
}

function quoteOutcome(status: string, quote: DraftQuote): QuoteOutcome {
  if (status === 'ready') return { kind: 'ready' }
  if (status === 'changed') return { kind: 'changed', quote }
  return { kind: 'insufficient', quote }
}

/** Clamps a revealed draft against the current catalog; missing or empty lines mark the draft stale. */
function applyCatalog(
  catalog: { items: { id: string; stock: number; price: Money }[]; customers: { id: string }[] } | null,
  contents: { customerId?: string; lines: DraftQuote['lines'] },
): RestoredDraft & { changed: boolean } {
  const quantities: Record<string, number> = {}
  const prices: Record<string, Money> = {}
  let customerId: string | null = null
  let changed = false
  for (const line of contents.lines) {
    const item = catalog?.items.find((entry) => entry.id === line.itemId)
    if (!item) {
      changed = true
      continue
    }
    const bounded = Math.min(line.quantity, Math.max(item.stock, 0))
    if (bounded !== line.quantity) changed = true
    if (bounded <= 0) continue
    quantities[item.id] = bounded
    if (line.price !== item.price) prices[item.id] = line.price
  }
  if (contents.customerId !== undefined) {
    if (catalog?.customers.some((entry) => entry.id === contents.customerId)) customerId = contents.customerId
    else changed = true
  }
  return { quantities, prices, customerId, changed }
}

export function useDraftSync() {
  const unavailable = !supportsDrafts()
  const [bound, setBound] = useState<boolean | null>(unavailable ? false : null)
  const [bindFailure, setBindFailure] = useState<BridgeFailure | null>(null)
  const [saveFailure, setSaveFailure] = useState(false)
  const [handle, setHandleState] = useState<HandleState | null>(null)
  const handleRef = useRef<HandleState | null>(null)

  function setHandle(next: HandleState | null) {
    handleRef.current = next
    setHandleState(next)
  }

  useEffect(() => {
    if (unavailable) return
    let current = true
    void draftBridge.bind().then((result) => {
      if (!current) return
      setBound(result.ok ? result.value.bound : false)
      setBindFailure(result.ok ? null : result.failure)
    })
    return () => { current = false }
  }, [unavailable])

  const save = useCallback((input: DraftInput): Promise<boolean> => {
    if (!supportsDrafts()) return Promise.resolve(false)
    const existing = handleRef.current
    const request = draftBridge.save({
      ...(existing !== null && !existing.locked ? { draftId: existing.draftId } : {}),
      shiftId: input.shiftId,
      ...(input.customerId !== null ? { customerId: input.customerId } : {}),
      lines: lineItems(input.lines),
    })
    void request.then((result) => {
      if (!result.ok) {
        setSaveFailure(true)
        return
      }
      setSaveFailure(false)
      setHandle({ draftId: result.value.draftId, locked: false })
    })
    return request.then((result) => result.ok)
  }, [])

  /** Save-then-quote: the revision is persisted before the server compares it. */
  const quote = useCallback(async (input: DraftInput): Promise<QuoteOutcome> => {
    if (!supportsDrafts()) return { kind: 'failed', failure: 'bridge-unavailable' }
    const existing = handleRef.current
    const saved = await draftBridge.save({
      ...(existing !== null && !existing.locked ? { draftId: existing.draftId } : {}),
      shiftId: input.shiftId,
      ...(input.customerId !== null ? { customerId: input.customerId } : {}),
      lines: lineItems(input.lines),
    })
    if (!saved.ok) return { kind: 'failed', failure: saved.failure }
    setHandle({ draftId: saved.value.draftId, locked: false })
    const result = await draftBridge.quote(saved.value.draftId)
    if (!result.ok) {
      if (result.failure === 'denied') {
        setHandle(null)
        return { kind: 'sealed' }
      }
      if (result.failure === 'session-ended') {
        setHandle({ draftId: saved.value.draftId, locked: true })
        return { kind: 'session-ended' }
      }
      return { kind: 'failed', failure: result.failure }
    }
    return quoteOutcome(result.value.status, result.value)
  }, [])

  /** Revalidates the stored revision of a locked draft without saving the hidden page cart. */
  const revalidateLocked = useCallback(async (): Promise<QuoteOutcome> => {
    const existing = handleRef.current
    if (!supportsDrafts() || existing === null || !existing.locked) return { kind: 'failed', failure: 'bad-request' }
    const result = await draftBridge.quote(existing.draftId)
    if (!result.ok) {
      if (result.failure === 'denied') {
        setHandle(null)
        return { kind: 'sealed' }
      }
      if (result.failure === 'session-ended') return { kind: 'session-ended' }
      return { kind: 'failed', failure: result.failure }
    }
    return quoteOutcome(result.value.status, result.value)
  }, [])

  const restore = useCallback((catalog: Parameters<typeof applyCatalog>[0], onRestore: (data: RestoredDraft) => void) => {
    if (!supportsDrafts()) return
    let current = true
    void draftBridge.list().then((listed) => {
      if (!current || !listed.ok) return
      const editable = listed.value.find((entry) => entry.state === 'editable') ?? null
      const locked = listed.value.find((entry) => entry.state === 'locked') ?? null
      if (editable === null) {
        setHandle(locked === null ? null : { draftId: locked.draftId, locked: true })
        return
      }
      void draftBridge.reveal(editable.draftId).then((revealed) => {
        if (!current) return
        if (!revealed.ok) {
          setHandle(null)
          return
        }
        setHandle({ draftId: editable.draftId, locked: false })
        onRestore(applyCatalog(catalog, revealed.value))
      })
    })
    return () => { current = false }
  }, [])

  const discard = useCallback(() => {
    const existing = handleRef.current
    setHandle(null)
    if (existing !== null && supportsDrafts()) void draftBridge.discard(existing.draftId)
  }, [])

  /** Seals locally after a denied confirmation; the sealed cart leaves the cashier's reach entirely. */
  const seal = useCallback(() => {
    const existing = handleRef.current
    setHandle(null)
    if (existing !== null && supportsDrafts()) void draftBridge.seal(existing.draftId)
  }, [])

  const lock = useCallback(() => {
    const existing = handleRef.current
    if (existing !== null && supportsDrafts()) {
      setHandle({ draftId: existing.draftId, locked: true })
      void draftBridge.lock(existing.draftId)
    }
  }, [])

  return useMemo(() => ({
    unavailable,
    bound,
    bindFailure,
    saveFailure,
    handle,
    save,
    quote,
    revalidateLocked,
    restore,
    discard,
    seal,
    lock,
  }), [unavailable, bound, bindFailure, saveFailure, handle, save, quote, revalidateLocked, restore, discard, seal, lock])
}

/** Revised-terms review: nothing auto-applies and nothing auto-confirms; acceptance is one explicit button. */
export function RevisedQuoteCard({ quote, onAccept, onDismiss }: {
  quote: DraftQuote
  onAccept: () => void
  onDismiss: () => void
}) {
  const { t } = useI18n()
  return (
    <section className="card pos-card draft-review" aria-labelledby="draft-review-heading">
      <h2 id="draft-review-heading" className="text-lg font-semibold">{t('draft.quote.changedTitle')}</h2>
      <Notice tone="warning" message={t('draft.quote.changed')} />
      <ul className="pos-rows">
        {quote.lines.map((line) => (
          <li key={line.itemId} className="pos-line">
            <span><bdi dir="ltr">{line.itemId}</bdi> × {line.quantity}</span>
            <span className="pos-item-meta"><Kwd value={line.price} /></span>
          </li>
        ))}
      </ul>
      <div className="pos-total-row">
        <span>{t('pos.cart.total')}</span>
        <Kwd value={quote.total} />
      </div>
      <div className="draft-actions">
        <Button className="action action-primary" onClick={onAccept}>{t('draft.quote.accept')}</Button>
        <Button className="action action-secondary" onClick={onDismiss}>{t('common.cancel')}</Button>
      </div>
    </section>
  )
}

/** Stock refusal: quantities show what the branch can actually supply today. */
export function InsufficientCard({ quote, onDismiss }: { quote: DraftQuote; onDismiss: () => void }) {
  const { t } = useI18n()
  return (
    <section className="card pos-card draft-refusal" aria-labelledby="draft-refusal-heading">
      <h2 id="draft-refusal-heading" className="text-lg font-semibold">{t('draft.quote.insufficientTitle')}</h2>
      <Notice tone="warning" message={t('draft.quote.insufficient')} />
      <ul className="pos-rows">
        {quote.lines.map((line) => (
          <li key={line.itemId} className="pos-line">
            <span><bdi dir="ltr">{line.itemId}</bdi></span>
            <span className="pos-item-meta">
              {line.quantity > 0 ? <span>{t('pos.items.inStock')} {line.quantity}</span>
                : <span className="pos-stock-out">{t('pos.items.outOfStock')}</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="draft-actions">
        <Button className="action action-secondary" onClick={onDismiss}>{t('common.cancel')}</Button>
      </div>
    </section>
  )
}
