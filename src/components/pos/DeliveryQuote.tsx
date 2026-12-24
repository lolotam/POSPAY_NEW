'use client'

import { Input } from '@ui-sdk/react/input'
import { Button } from '@ui-sdk/react/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Check, ChevronDown, User } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState } from 'react'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { usePermissionsPending, useResolvedPermission } from '@/hooks/usePermission'
import { displayMoney } from '@/lib/utils/money-values'
import type { DeliveryExceptionRequest, DeliveryQuotation } from '@/lib/pos/delivery/types'
import { DeliveryExceptionDialog } from './DeliveryExceptionDialog'
import {
  DeliveryRefusal,
  isDeliveryRefusalPayload,
  type DeliveryRefusalPayload,
  type DeliveryRefusalWindow,
} from './DeliveryRefusal'
import { DeliveryOrderFields, parseDeliveryFee, type DeliveryOrderDraft } from './DeliveryOrderFields'

/** The destination fields a delivery quote/confirmation form edits. */
export type DeliveryQuoteValue = DeliveryOrderDraft & {
  deliveryAreaId?: string | null
  deliveryAreaName?: string | null
}

/** One proposed merchandise line sent to the proposed-basket quotation. */
export type DeliveryQuoteItem = {
  itemId: string
  quantity: number
  modifiers?: { id: string }[]
  notes?: string | null
  unitPrice?: string | number
}

export type DeliveryQuoteArea = {
  id: string
  nameAr: string
  nameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
}

/** Authoritative quotation as the server returns it (plan §8.4). */
export type DeliveryQuoteData = {
  exceptionReview?: DeliveryQuotation['exceptionReview']
  outcome: 'ELIGIBLE' | 'REJECTED'
  code: string | null
  policyMode: 'governed' | 'manual'
  policyRevision: number | null
  currency: string
  eligibleAmount: string
  minimum: string | null
  shortfall: string | null
  baseFee: string | null
  freeDeliveryFrom: string | null
  ordinaryFee: string | null
  deliveryFee: string | null
  amountDue: string | null
  areaId: string | null
  areaNameAr: string | null
  areaNameEn: string | null
  quoteFingerprint: string
  timeZone?: string | null
  cutoffLocal?: string | null
  closingLocal?: string | null
  nextOpening?: DeliveryRefusalWindow | null
  exceptions?: unknown[]
}

export type DeliveryConfirmBody = {
  exception?: DeliveryExceptionRequest
  expectedUpdatedAt: string
  destination: {
    areaId: string | null
    areaName: string | null
    address: string | null
    phone: string | null
    notes: string | null
  }
  quotationFingerprint: string
  reviewedDeliveryFee: string
}

export type DeliveryQuoteOrder = {
  id: string
  updatedAt: string
  deliveryPolicyState?: string | null
  deliveryFee?: string | null
  deliveryAddress?: string | null
  deliveryPhone?: string | null
  deliveryNotes?: string | null
  deliveryAreaId?: string | null
  deliveryAreaName?: string | null
  deliveryTerms?: Record<string, unknown> | null
}

type DeliveryTermsView = {
  state: 'accepted' | 'manual'
  deliveryFee: string
  amountDue: string | null
  eligibleAmount: string | null
}

function readTerms(value: Record<string, unknown> | null | undefined): DeliveryTermsView | null {
  if (!value || typeof value !== 'object') return null
  const state = value.state
  const fee = value.deliveryFee
  if ((state !== 'accepted' && state !== 'manual') || typeof fee !== 'string') return null
  return {
    state,
    deliveryFee: fee,
    amountDue: typeof value.amountDue === 'string' ? value.amountDue : null,
    eligibleAmount: typeof value.eligibleAmount === 'string' ? value.eligibleAmount : null,
  }
}

function trimOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Delivery quotation, governed ordering area and transactional confirmation
 * (spec FR-011–FR-024; plan §8.3–§8.5; T042).
 *
 * The component is read-only until the person confirms: the quotation route
 * never creates an order, a kitchen ticket or an invoice. The permission gate
 * is fail closed through useResolvedPermission, so no branch tariff is read
 * and no confirmation is sent while the effective permissions are unknown.
 */
export function DeliveryQuote({
  currency,
  value,
  onChange,
  orderId,
  order,
  branchId,
  posOpeningEntryId,
  quoteItems,
  discountType,
  discountValue,
  customer,
  policyMode: policyModeProp,
  onPolicyModeChange,
  onQuoteChange,
  onConfirmDelivery,
  onPrepareException,
  disabled = false,
  restaurantPending = false,
}: {
  currency: string
  value: DeliveryQuoteValue
  onChange: (value: DeliveryQuoteValue) => void
  orderId?: string | null
  order?: DeliveryQuoteOrder | null
  branchId?: string | null
  posOpeningEntryId?: string | null
  quoteItems?: DeliveryQuoteItem[]
  discountType?: 'fixed' | 'percentage' | null
  discountValue?: string | null
  customer?: { name?: string | null; phone?: string | null; address?: string | null } | null
  policyMode?: 'governed' | 'manual' | null
  onPolicyModeChange?: (mode: 'governed' | 'manual') => void
  onQuoteChange?: (quote: DeliveryQuoteData | null) => void
  onConfirmDelivery?: (body: DeliveryConfirmBody) => Promise<unknown>
  onPrepareException?: () => void
  disabled?: boolean
  restaurantPending?: boolean
}) {
  const tQuote = useTranslations('pos.deliveryQuote')
  const locale = useLocale()
  const moneyLocale = useMoneyLocale()
  const areaLabelId = useId()

  const allowed = useResolvedPermission('takeRestaurantOrders')
  const permissionsPending = usePermissionsPending()

  const [areas, setAreas] = useState<DeliveryQuoteArea[]>([])
  const [fetchedMode, setFetchedMode] = useState<'governed' | 'manual' | null>(null)
  const [quote, setQuote] = useState<DeliveryQuoteData | null>(null)
  const [quotePending, setQuotePending] = useState(false)
  const [quoteFailed, setQuoteFailed] = useState(false)
  const [confirmPending, setConfirmPending] = useState(false)
  const [confirmFailed, setConfirmFailed] = useState(false)
  const [confirmRefusal, setConfirmRefusal] = useState<DeliveryRefusalPayload | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const quoteSeq = useRef(0)

  const policyModeChangeRef = useRef(onPolicyModeChange)
  policyModeChangeRef.current = onPolicyModeChange
  const quoteChangeRef = useRef(onQuoteChange)
  quoteChangeRef.current = onQuoteChange

  const rawTerms = readTerms(order?.deliveryTerms)
  const orderState = order?.deliveryPolicyState ?? null
  const terms = rawTerms && (orderState === null || orderState === 'accepted' || orderState === 'manual')
    ? rawTerms
    : null

  const policyMode: 'governed' | 'manual' = policyModeProp ?? fetchedMode ??
    (orderState === 'draft' ? 'governed' : 'manual')

  const areaQueryKey = JSON.stringify({
    allowed,
    confirmed: !!terms,
    orderId: orderId ?? null,
    branchId: branchId ?? null,
    posOpeningEntryId: posOpeningEntryId ?? null,
  })

  useEffect(() => {
    const parsed = JSON.parse(areaQueryKey) as {
      allowed: boolean
      confirmed: boolean
      orderId: string | null
      branchId: string | null
      posOpeningEntryId: string | null
    }
    if (!parsed.allowed || parsed.confirmed) return
    const params = new URLSearchParams()
    if (parsed.orderId) params.set('orderId', parsed.orderId)
    else if (parsed.posOpeningEntryId) params.set('posOpeningEntryId', parsed.posOpeningEntryId)
    else if (parsed.branchId) params.set('branchId', parsed.branchId)
    const query = params.toString()
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch(
          '/api/restaurant-orders/delivery-areas' + (query ? '?' + query : ''),
        )
        if (cancelled) return
        if (!response.ok) return
        const data = await response.json() as {
          policyMode?: unknown
          areas?: unknown
        }
        if (cancelled) return
        const mode = data?.policyMode === 'governed' ? 'governed' : 'manual'
        setFetchedMode(mode)
        setAreas(Array.isArray(data?.areas) ? data.areas as DeliveryQuoteArea[] : [])
        policyModeChangeRef.current?.(mode)
      } catch {
        // A failed read keeps the fail-closed default of the current context.
      }
    })()
    return () => { cancelled = true }
  }, [areaQueryKey])

  const destination = {
    areaId: value.deliveryAreaId ?? null,
    areaName: trimOrNull(value.deliveryAreaName),
    address: trimOrNull(value.deliveryAddress),
    phone: trimOrNull(value.deliveryPhone),
    notes: trimOrNull(value.deliveryNotes),
  }
  const manualFee = parseDeliveryFee(value.deliveryFee, currency)
  const invalidFee = value.deliveryFee.trim().length > 0 && manualFee === null
  const hasOrder = !!orderId
  const items = quoteItems ?? []
  const hasArea = destination.areaId !== null || destination.areaName !== null
  // The policy mode decides whether a destination or a manual fee opens the
  // quotation. Until the mode is known (the explicit prop, the branch read or
  // the state of a saved order), no speculative manual quote is sent.
  const modeResolved = !!(policyModeProp ?? fetchedMode) ||
    orderState === 'draft' || orderState === 'accepted' || orderState === 'manual'
  const launch = allowed && modeResolved && !terms && (hasOrder || items.length > 0) &&
    (policyMode === 'governed' ? hasArea : manualFee !== null)
  const requestBody: Record<string, unknown> = hasOrder
    ? {
        orderId,
        destination,
        manualFee: policyMode === 'manual' ? manualFee : null,
      }
    : {
        ...(branchId ? { branchId } : {}),
        ...(posOpeningEntryId ? { posOpeningEntryId } : {}),
        destination,
        manualFee: policyMode === 'manual' ? manualFee : null,
        ...(discountType && discountValue ? { discountType, discountValue } : {}),
        items: items.map((item) => ({
          itemId: item.itemId,
          quantity: item.quantity,
          ...(item.modifiers && item.modifiers.length > 0 ? { modifiers: item.modifiers } : {}),
          notes: item.notes ?? null,
        })),
      }
  const quoteKey = JSON.stringify({
    launch,
    retryTick,
    version: order?.updatedAt,
    request: requestBody,
  })

  useEffect(() => {
    const parsed = JSON.parse(quoteKey) as {
      launch: boolean
      request: Record<string, unknown>
    }
    const seq = ++quoteSeq.current
    if (!parsed.launch) {
      setQuote(null)
      setQuotePending(false)
      setQuoteFailed(false)
      setConfirmRefusal(null)
      quoteChangeRef.current?.(null)
      return
    }
    setQuote(null)
    quoteChangeRef.current?.(null)
    setQuotePending(true)
    setQuoteFailed(false)
    setConfirmFailed(false)
    setConfirmRefusal(null)
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch('/api/restaurant-orders/delivery-quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.request),
        })
        const data = await response.json().catch(() => null) as Partial<DeliveryQuoteData> | null
        if (cancelled || seq !== quoteSeq.current) return
        if (
          !response.ok || !data ||
          (data.outcome !== 'ELIGIBLE' && data.outcome !== 'REJECTED') ||
          typeof data.quoteFingerprint !== 'string'
        ) {
          setQuote(null)
          setQuoteFailed(true)
          quoteChangeRef.current?.(null)
          return
        }
        const nextQuote = data as DeliveryQuoteData
        setQuote(nextQuote)
        quoteChangeRef.current?.(nextQuote)
      } catch {
        if (cancelled || seq !== quoteSeq.current) return
        setQuote(null)
        setQuoteFailed(true)
        quoteChangeRef.current?.(null)
      } finally {
        if (!cancelled && seq === quoteSeq.current) setQuotePending(false)
      }
    })()
    return () => { cancelled = true }
  }, [quoteKey])

  function applyCustomer() {
    if (!customer) return
    onChange({
      ...value,
      deliveryPhone: customer.phone ?? value.deliveryPhone,
      deliveryAddress: customer.address ?? value.deliveryAddress,
    })
  }

  function readConfirmRefusal(value: unknown): DeliveryRefusalPayload | null {
    if (isDeliveryRefusalPayload(value)) return value
    if (value && typeof value === 'object') {
      const nested = (value as { refusal?: unknown }).refusal
      if (isDeliveryRefusalPayload(nested)) return nested
    }
    return null
  }

  function applyConfirmRefusal(next: DeliveryRefusalPayload) {
    setConfirmRefusal(next)
    const quotation = next.quotation
    if (
      quotation && typeof quotation === 'object' &&
      (quotation.outcome === 'ELIGIBLE' || quotation.outcome === 'REJECTED') &&
      typeof quotation.quoteFingerprint === 'string'
    ) {
      const nextQuote = quotation as unknown as DeliveryQuoteData
      setQuote(nextQuote)
      quoteChangeRef.current?.(nextQuote)
    }
  }

  async function handleConfirm(exception?: DeliveryExceptionRequest, fee = quote?.deliveryFee) {
    if (!onConfirmDelivery || !order || !quote || !fee) return
    if (exception ? !navigator.onLine : quote.outcome !== 'ELIGIBLE') return
    if (!allowed || permissionsPending || quotePending || confirmPending || restaurantPending || disabled) return
    setConfirmPending(true)
    setConfirmFailed(false)
    setConfirmRefusal(null)
    try {
      const saved = await onConfirmDelivery({
        expectedUpdatedAt: order.updatedAt,
        destination,
        quotationFingerprint: quote.quoteFingerprint,
        reviewedDeliveryFee: fee,
        ...(exception && { exception }),
      })
      const returnedRefusal = readConfirmRefusal(saved)
      if (returnedRefusal) {
        applyConfirmRefusal(returnedRefusal)
        return
      }
      if (!saved) setConfirmFailed(true)
    } catch (error) {
      const caughtRefusal = readConfirmRefusal(error)
      if (caughtRefusal) applyConfirmRefusal(caughtRefusal)
      else setConfirmFailed(true)
    } finally {
      setConfirmPending(false)
    }
  }

  const money = (amount: string) => displayMoney(amount, currency, { symbol: true, locale: moneyLocale })

  if (terms) {
    const confirmedTotal = terms.amountDue ?? terms.eligibleAmount
    return (
      <div data-testid="delivery-quote-confirmed" className="space-y-2 rounded border border-pp-border bg-pp-surface-2 p-3">
        <div className="flex justify-between text-sm">
          <span>{tQuote('confirmedFee')}</span>
          <bdi data-testid="delivery-quote-confirmed-fee">{money(terms.deliveryFee)}</bdi>
        </div>
        {confirmedTotal !== null && (
          <div className="flex justify-between text-sm font-medium">
            <span>{tQuote('confirmedTotal')}</span>
            <bdi data-testid="delivery-quote-confirmed-total">{money(confirmedTotal)}</bdi>
          </div>
        )}
      </div>
    )
  }

  const activeRefusal: DeliveryRefusalPayload | null = confirmRefusal ??
    (quote?.outcome === 'REJECTED' ? quote : null)
  const confirmRefusalBlocks = !!confirmRefusal && confirmRefusal.code !== 'DELIVERY_QUOTE_CHANGED'

  const customerHasDetails = !!customer && (!!customer.phone || !!customer.address)
  const canConfirm = allowed && !permissionsPending && !!orderId && order?.deliveryPolicyState === 'draft' &&
    !!onConfirmDelivery && quote?.outcome === 'ELIGIBLE' && !!quote.deliveryFee &&
    !confirmRefusalBlocks && !quotePending && !confirmPending && !restaurantPending && !disabled

  return (
    <div className="space-y-2" data-testid="delivery-quote">
      {policyMode === 'governed' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label id={areaLabelId} className="block text-sm">{tQuote('areaLabel')}</label>
            <Select
              value={value.deliveryAreaId ?? null}
              onValueChange={(next) => {
                if (typeof next !== 'string') return
                onChange({ ...value, deliveryAreaId: next, deliveryAreaName: '' })
              }}
              disabled={disabled || restaurantPending}
            >
              <SelectTrigger
                aria-labelledby={areaLabelId}
                className="mt-1 min-h-[44px] w-full rounded border border-pp-border bg-pp-surface px-3 text-start text-sm text-pp-fg"
              >
                <SelectValue placeholder={tQuote('areaPlaceholder')} />
                <ChevronDown size={14} aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className="z-50 rounded-pp-lg border border-pp-border bg-pp-surface text-pp-fg shadow-pp-md">
                {areas.map((area) => {
                  const label = locale === 'ar' ? area.nameAr : area.nameEn
                  return (
                    <SelectItem
                      key={area.id}
                      value={area.id}
                      label={label}
                      className="flex min-h-[44px] cursor-pointer items-center gap-2 px-3 py-2 text-sm outline-none data-highlighted:bg-pp-surface-2 xl:min-h-0"
                    >
                      <span className="flex-1 truncate">{label}</span>
                      <SelectItemIndicator className="text-pp-accent">
                        <Check size={14} aria-hidden="true" />
                      </SelectItemIndicator>
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          </div>
          <label className="sm:col-span-2">
            {tQuote('uncoveredAreaLabel')}
            <Input
              value={value.deliveryAreaName ?? ''}
              placeholder={tQuote('uncoveredAreaPlaceholder')}
              maxLength={120}
              disabled={disabled || restaurantPending}
              onChange={(event) => onChange({
                ...value,
                deliveryAreaName: event.currentTarget.value,
                deliveryAreaId: null,
              })}
              className="mt-1 block min-h-[44px] w-full rounded border border-pp-border bg-pp-surface px-3 text-start"
            />
          </label>
          {!hasArea && !quotePending && (
            <p className="text-sm text-pp-fg-muted sm:col-span-2">{tQuote('selectAreaHint')}</p>
          )}
        </div>
      ) : null}

      {customerHasDetails && (
        <Button
          type="button"
          onClick={applyCustomer}
          disabled={disabled || restaurantPending}
          className="min-h-[44px] min-w-[44px] px-3 text-sm"
        >
          <User size={14} aria-hidden="true" />
          {tQuote('useCustomerDetails')}
        </Button>
      )}

      <DeliveryOrderFields
        value={value}
        invalidFee={policyMode === 'manual' && invalidFee}
        disabled={disabled || restaurantPending}
        hideFee={policyMode === 'governed'}
        onChange={onChange}
      />

      {quotePending && <p role="status" className="text-sm text-pp-fg-muted">{tQuote('quotePending')}</p>}
      {quoteFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-pp-danger">{tQuote('quoteFailed')}</p>
          <Button
            type="button"
            onClick={() => setRetryTick((tick) => tick + 1)}
            disabled={disabled || restaurantPending}
            className="min-h-[44px] min-w-[44px] px-3 text-sm"
          >
            {tQuote('retry')}
          </Button>
        </div>
      )}

      {quote?.outcome === 'ELIGIBLE' && quote.deliveryFee !== null && (
        <div className="space-y-1 rounded border border-pp-border bg-pp-surface-2 p-3 text-sm">
          <div className="flex justify-between">
            <span>{tQuote('estimatedFee')}</span>
            <bdi data-testid="delivery-quote-estimated-fee">{money(quote.deliveryFee)}</bdi>
          </div>
          {quote.amountDue !== null && (
            <div className="flex justify-between font-medium">
              <span>{tQuote('estimatedTotal')}</span>
              <bdi data-testid="delivery-quote-estimated-total">{money(quote.amountDue)}</bdi>
            </div>
          )}
        </div>
      )}

      {activeRefusal && (
        <DeliveryRefusal
          refusal={activeRefusal}
          currency={activeRefusal.currency ?? quote?.currency ?? currency}
          testId="delivery-quote-refusal"
          onRetry={allowed && !permissionsPending
            ? () => setRetryTick((tick) => tick + 1)
            : undefined}
          retrying={quotePending || confirmPending}
          disabled={disabled || restaurantPending}
        />
      )}

      {quote?.exceptionReview && allowed && !permissionsPending && !disabled && !quotePending &&
        !restaurantPending && !confirmPending && confirmRefusal?.code !== 'DELIVERY_OVERRIDE_FORBIDDEN' && (
          <DeliveryExceptionDialog
            key={quoteKey}
            quote={quote}
            onPrepare={orderId ? undefined : onPrepareException}
            onConfirm={orderId && order?.deliveryPolicyState === 'draft' && onConfirmDelivery
              ? (request, fee) => { void handleConfirm(request, fee) } : undefined}
          />
        )}

      {orderId && order?.deliveryPolicyState === 'draft' && onConfirmDelivery && (
        <div className="space-y-2">
          <Button
            type="button"
            data-testid="delivery-quote-confirm"
            onClick={() => { void handleConfirm() }}
            disabled={!canConfirm}
            className="min-h-[44px] min-w-[44px] w-full px-3 text-sm"
          >
            {confirmPending ? tQuote('confirming') : tQuote('confirmDelivery')}
          </Button>
          {confirmFailed && <p role="alert" className="text-sm text-pp-danger">{tQuote('confirmFailed')}</p>}
        </div>
      )}
    </div>
  )
}
