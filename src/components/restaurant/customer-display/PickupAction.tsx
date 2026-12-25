'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { CheckIcon } from 'lucide-react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useCustomerDisplayAccess } from '@/hooks/useCustomerDisplayAccess'
import { intlLocaleOf, toAppLocale } from '@/i18n/config'
import { compareMoney } from '@/lib/money'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import type {
  RestaurantPickupResult,
  StaffCollectionState,
} from '@/lib/restaurant/customer-display/contracts'
import { displayMoney } from '@/lib/utils/money-values'

export interface PickupActionProps {
  orderId: string
  orderNo?: string | null
  orderType: RestaurantOrderType
  orderStatus: string
  collection?: StaffCollectionState | null
  outstanding?: string | null
  invoiceTotal?: string | null
  paid?: boolean
  currency: string
  paymentVerificationPending?: boolean
  online?: boolean
  onCollected?: (result: RestaurantPickupResult) => void
  onRefresh?: () => void
}

const PICKUP_ERROR_CODES = [
  'CUSTOMER_DISPLAY_INELIGIBLE',
  'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
  'CUSTOMER_DISPLAY_INVALID_TYPES',
  'CUSTOMER_DISPLAY_INVALID_REQUEST',
  'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED',
  'CUSTOMER_DISPLAY_FORBIDDEN',
  'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN',
  'BRANCH_OUT_OF_SCOPE',
  'ORDER_TYPE_NOT_ALLOWED',
  'INSUFFICIENT_PERMISSIONS',
  'ROW_NOT_FOUND',
  'CUSTOMER_DISPLAY_DISABLED',
  'CUSTOMER_DISPLAY_KDS_REQUIRED',
  'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
  'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  'CUSTOMER_DISPLAY_NOT_READY',
  'CUSTOMER_DISPLAY_PREPARATION_CHANGED',
  'CUSTOMER_DISPLAY_ALREADY_PICKED_UP',
  'PAYMENT_VERIFICATION_PENDING',
  'CONFLICT',
  'SPLIT_INELIGIBLE',
] as const

type PickupErrorCode = (typeof PICKUP_ERROR_CODES)[number]

const STALE_PICKUP_CODES: readonly PickupErrorCode[] = [
  'CUSTOMER_DISPLAY_PREPARATION_CHANGED',
  'CUSTOMER_DISPLAY_ALREADY_PICKED_UP',
  'CUSTOMER_DISPLAY_NOT_READY',
  'PAYMENT_VERIFICATION_PENDING',
]

type PickupFailure =
  | { kind: 'retry' }
  | { kind: 'error'; code: PickupErrorCode | null; refresh: boolean }

const actionClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-2 disabled:pointer-events-none disabled:opacity-50'
const secondaryClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-2'

function isPickupErrorCode(value: string): value is PickupErrorCode {
  return (PICKUP_ERROR_CODES as readonly string[]).includes(value)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readErrorCode(body: unknown): string | null {
  const record = asRecord(body)
  const code = record?.code ?? record?.error
  return typeof code === 'string' && code.length > 0 ? code : null
}

function parsePickupResult(body: unknown): RestaurantPickupResult | null {
  const record = asRecord(body)
  if (
    !record ||
    record.pickedUp !== true ||
    typeof record.handedAt !== 'string' ||
    typeof record.orderNo !== 'string'
  ) {
    return null
  }
  return { pickedUp: true, handedAt: record.handedAt, orderNo: record.orderNo }
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function formatHandedAt(value: string, locale: string, timeZone?: string | null): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const tag = intlLocaleOf(toAppLocale(locale) ?? 'en')
  const options: Intl.DateTimeFormatOptions = {
    calendar: 'gregory',
    numberingSystem: 'latn',
    dateStyle: 'medium',
    timeStyle: 'short',
  }
  if (timeZone) options.timeZone = timeZone
  try {
    return new Intl.DateTimeFormat(tag, options).format(date)
  } catch {
    return new Intl.DateTimeFormat(tag, {
      calendar: 'gregory',
      numberingSystem: 'latn',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date)
  }
}

export function PickupAction({
  orderId,
  orderNo,
  orderType,
  collection,
  outstanding,
  paid,
  currency,
  paymentVerificationPending = false,
  online,
  onCollected,
  onRefresh,
}: PickupActionProps) {
  const t = useTranslations('restaurant')
  const locale = useLocale()
  const company = useCompanyOptional()
  const access = useCustomerDisplayAccess(orderType)

  const [navigatorOnline, setNavigatorOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  const [paymentChecked, setPaymentChecked] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [collectedResult, setCollectedResult] = useState<{
    target: string
    result: RestaurantPickupResult
  } | null>(null)
  const [failure, setFailure] = useState<PickupFailure | null>(null)

  const pendingKeyRef = useRef<{ target: string; key: string } | null>(null)
  const requestSeqRef = useRef(0)
  const submittingRef = useRef(false)

  useEffect(() => {
    if (typeof online === 'boolean' || typeof window === 'undefined') return
    const update = () => {
      setNavigatorOnline(typeof navigator === 'undefined' ? true : navigator.onLine)
    }
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [online])

  const preparationRevision = collection?.preparationRevision ?? null
  const target = preparationRevision ? `${orderId}:${preparationRevision}` : null
  const resetKey = `${orderId}:${preparationRevision ?? ''}`
  const targetRef = useRef<string | null>(target)

  useEffect(() => {
    targetRef.current = target
    requestSeqRef.current += 1
    pendingKeyRef.current = null
    submittingRef.current = false
    setPaymentChecked(false)
    setSubmitting(false)
    setFailure(null)
    setCollectedResult(null)
  }, [resetKey, target])

  useEffect(
    () => () => {
      requestSeqRef.current += 1
    },
    [],
  )

  const isOnline = typeof online === 'boolean' ? online : navigatorOnline
  const localResult = collectedResult?.target === target ? collectedResult.result : null

  async function submitPickup() {
    if (
      !collection?.available ||
      !collection.preparationRevision ||
      !paymentChecked ||
      submitting ||
      submittingRef.current ||
      !isOnline ||
      paymentVerificationPending
    ) {
      return
    }
    const requestTarget = `${orderId}:${collection.preparationRevision}`
    if (targetRef.current !== requestTarget) return

    const seq = ++requestSeqRef.current
    // The same key survives transport retries for one preparation revision:
    // a lost response can only replay the same accepted pickup, never repeat it.
    const key =
      pendingKeyRef.current?.target === requestTarget
        ? pendingKeyRef.current.key
        : newIdempotencyKey()
    pendingKeyRef.current = { target: requestTarget, key }
    submittingRef.current = true
    setSubmitting(true)
    setFailure(null)

    try {
      const response = await fetch(
        `/api/restaurant-orders/${encodeURIComponent(orderId)}/picked-up`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
          },
          body: JSON.stringify({
            expectedPreparationRevision: collection.preparationRevision,
            paymentChecked: true,
          }),
        },
      )
      if (requestSeqRef.current !== seq || targetRef.current !== requestTarget) return
      if (response.status === 503) {
        setFailure({ kind: 'retry' })
        return
      }
      if (response.status === 409) {
        const body: unknown = await response.json().catch(() => null)
        if (requestSeqRef.current !== seq || targetRef.current !== requestTarget) return
        pendingKeyRef.current = null
        const code = readErrorCode(body)
        const known = code !== null && isPickupErrorCode(code) ? code : null
        setFailure({
          kind: 'error',
          code: known,
          refresh: known !== null && STALE_PICKUP_CODES.includes(known),
        })
        return
      }
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null)
        if (requestSeqRef.current !== seq || targetRef.current !== requestTarget) return
        pendingKeyRef.current = null
        const code = readErrorCode(body)
        setFailure({
          kind: 'error',
          code: code !== null && isPickupErrorCode(code) ? code : null,
          refresh: false,
        })
        return
      }
      const body: unknown = await response.json()
      if (requestSeqRef.current !== seq || targetRef.current !== requestTarget) return
      const result = parsePickupResult(body)
      if (!result) {
        setFailure({ kind: 'retry' })
        return
      }
      pendingKeyRef.current = null
      setPaymentChecked(false)
      setCollectedResult({ target: requestTarget, result })
      onCollected?.(result)
    } catch {
      if (requestSeqRef.current !== seq || targetRef.current !== requestTarget) return
      setFailure({ kind: 'retry' })
    } finally {
      if (requestSeqRef.current === seq) {
        submittingRef.current = false
        setSubmitting(false)
      }
    }
  }

  if (collection?.collected) {
    const handedAt = collection.handedAt
      ? formatHandedAt(collection.handedAt, locale, company?.timezone)
      : null
    return (
      <section role="status" className="space-y-2 rounded border border-pp-border p-4">
        <h3 className="text-sm font-semibold text-pp-fg">{t('customerDisplay.pickup.title')}</h3>
        <p className="text-sm font-medium text-pp-success">
          {t('customerDisplay.pickup.alreadyCollected')}
        </p>
        {paymentVerificationPending ? (
          <p role="alert" className="text-sm text-pp-warning">
            {t('customerDisplay.errors.PAYMENT_VERIFICATION_PENDING')}
          </p>
        ) : null}
        {orderNo ? (
          <p className="text-sm text-pp-fg">
            <bdi dir="ltr">{orderNo}</bdi>
          </p>
        ) : null}
        {handedAt ? (
          <p className="text-sm text-pp-fg-soft">
            <span>{t('customerDisplay.pickup.handedAt')}: </span>
            <bdi className="tabular-nums">{handedAt}</bdi>
          </p>
        ) : null}
      </section>
    )
  }

  if (localResult) {
    return (
      <section
        role="status"
        className="space-y-2 rounded border border-pp-success/40 bg-pp-success-soft p-4"
      >
        <p className="text-sm font-medium text-pp-fg">{t('customerDisplay.pickup.success')}</p>
        <p className="text-sm text-pp-fg">
          <bdi dir="ltr">{localResult.orderNo}</bdi>
        </p>
        <p className="text-sm text-pp-fg-soft">
          <span>{t('customerDisplay.pickup.handedAt')}: </span>
          <bdi className="tabular-nums">
            {formatHandedAt(localResult.handedAt, locale, company?.timezone)}
          </bdi>
        </p>
      </section>
    )
  }

  if (!access.canRecordPickup || access.pending || !collection) return null

  if (!collection.available) {
    if (!paymentVerificationPending) return null
    return (
      <section
        role="status"
        className="space-y-2 rounded border border-pp-warning bg-pp-warning-soft p-4"
      >
        <h3 className="text-sm font-semibold text-pp-fg">{t('customerDisplay.pickup.title')}</h3>
        <p className="text-sm text-pp-fg">
          {t('customerDisplay.errors.PAYMENT_VERIFICATION_PENDING')}
        </p>
      </section>
    )
  }

  if (!collection.preparationRevision) return null

  const hasBalance =
    typeof outstanding === 'string' &&
    outstanding.trim() !== '' &&
    compareMoney(outstanding, '0', currency) > 0
  const failureMessage =
    failure === null
      ? null
      : failure.kind === 'retry'
        ? t('customerDisplay.pickup.retryNotice')
        : failure.code !== null
          ? t(`customerDisplay.errors.${failure.code}`)
          : t('customerDisplay.errors.generic')

  return (
    <section className="space-y-3 rounded border border-pp-border p-4">
      <h3 className="text-sm font-semibold text-pp-fg">{t('customerDisplay.pickup.title')}</h3>

      {hasBalance ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-pp-fg-muted">{t('customerDisplay.pickup.balanceDue')}</span>
          <span className="font-medium text-pp-fg tabular-nums">
            <bdi>{displayMoney(Number(outstanding), currency)}</bdi>
          </span>
        </div>
      ) : paid === true ? (
        <p className="text-sm text-pp-fg-soft">
          {t('customerDisplay.pickup.billSettled')}
        </p>
      ) : paid === false ? (
        <p className="text-sm text-pp-fg-soft">
          {t('customerDisplay.pickup.unpaidNotice')}
        </p>
      ) : null}

      {paymentVerificationPending ? (
        <p
          role="alert"
          className="rounded-lg border border-pp-warning bg-pp-warning-soft px-3 py-2 text-sm text-pp-fg"
        >
          {t('customerDisplay.errors.PAYMENT_VERIFICATION_PENDING')}
        </p>
      ) : null}

      {!isOnline ? (
        <p
          role="status"
          className="rounded-lg border border-pp-border bg-pp-surface-2 px-3 py-2 text-sm text-pp-fg"
        >
          {t('customerDisplay.pickup.offlineDisabled')}
        </p>
      ) : null}

      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-pp-fg">
        <Checkbox
          aria-label={t('customerDisplay.pickup.confirmPaymentCheck')}
          checked={paymentChecked}
          disabled={submitting || !isOnline || paymentVerificationPending}
          onCheckedChange={(checked) => setPaymentChecked(checked === true)}
        >
          <CheckboxIndicator>
            <CheckIcon aria-hidden="true" className="size-[12px]" />
          </CheckboxIndicator>
        </Checkbox>
        <span>{t('customerDisplay.pickup.confirmPaymentCheck')}</span>
      </label>

      <Button
        type="button"
        className={actionClass}
        disabled={submitting || !isOnline || paymentVerificationPending || !paymentChecked}
        onClick={() => void submitPickup()}
      >
        {submitting
          ? t('customerDisplay.pickup.submitting')
          : t('customerDisplay.pickup.action')}
      </Button>

      {failureMessage ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-pp-danger bg-pp-danger-soft px-3 py-2 text-sm text-pp-fg"
        >
          <p>{failureMessage}</p>
          {failure?.kind === 'error' && failure.refresh ? (
            <Button
              type="button"
              className={secondaryClass}
              onClick={() => onRefresh?.()}
            >
              {t('customerDisplay.pickup.refreshState')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
