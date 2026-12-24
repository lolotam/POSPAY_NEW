'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import type { ErrorCode } from '@/lib/errors/catalogue'
import { isDeliveryDecisionRefusalCode, readRefusalCode } from '@/lib/pos/refusal'
import { displayMoney } from '@/lib/utils/money-values'

/** One future opening window returned for delivery refusal recovery. */
export type DeliveryRefusalWindow = {
  localDate?: string | null
  openLocal?: string | null
  closeLocal?: string | null
  cutoffLocal?: string | null
  openAt?: string | null
  closeAt?: string | null
  cutoffAt?: string | null
}

/**
 * The stable refusal body a delivery decision path answers with (plan §6.6).
 * The component reads only the machine code, the amounts and the calendar
 * fields; the raw English \`error\` sentence of the server is never shown.
 */
export type DeliveryRefusalPayload = {
  code?: string | null
  reason?: string | null
  outcome?: string | null
  error?: string | null
  currency?: string | null
  eligibleAmount?: string | null
  minimum?: string | null
  shortfall?: string | null
  cutoffLocal?: string | null
  closingLocal?: string | null
  nextOpening?: DeliveryRefusalWindow | null
  timeZone?: string | null
  policyMode?: string | null
  policyRevision?: number | null
  deliveryFee?: string | null
  previousDeliveryFee?: string | null
  previousTotal?: string | null
  newTotal?: string | null
  requiresManualFee?: boolean | null
  changedComponents?: string[] | null
  quotation?: Record<string, unknown> | null
}

/** Whether a value carries a delivery refusal shape. */
export function isDeliveryRefusalPayload(value: unknown): value is DeliveryRefusalPayload {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (Array.isArray(record.items)) return false
  return typeof record.code === 'string' ||
    typeof record.reason === 'string' ||
    record.outcome === 'REJECTED' ||
    record.outcome === 'FEE_CHANGED'
}

/**
 * Whether a value is a narrow delivery decision refusal: the destination,
 * zone, hours, minimum, quote or availability refusals. Unrelated refusals
 * (ledger, register, payment evidence) keep their own presentation.
 */
export function isDeliveryDecisionRefusal(value: unknown): value is DeliveryRefusalPayload {
  if (!isDeliveryRefusalPayload(value)) return false
  if (value.outcome === 'REJECTED' || value.outcome === 'FEE_CHANGED') return true
  return isDeliveryDecisionRefusalCode(readRefusalCode(value))
}

function hasChangedTerms(refusal: DeliveryRefusalPayload): boolean {
  if (
    refusal.previousDeliveryFee != null ||
    refusal.previousTotal != null ||
    refusal.newTotal != null
  ) {
    return true
  }
  const components = refusal.changedComponents
  return Array.isArray(components) && components.some((component) =>
    component === 'deliveryFee' || component === 'policyMode' || component === 'total')
}

function quotationFee(refusal: DeliveryRefusalPayload): string | null {
  const quotation = refusal.quotation
  if (!quotation || typeof quotation !== 'object') return null
  const fee = quotation.deliveryFee
  return typeof fee === 'string' ? fee : null
}

function nextOpeningText(window: DeliveryRefusalWindow): string {
  const time = window.openLocal && window.closeLocal
    ? window.openLocal + ' - ' + window.closeLocal
    : window.openLocal ?? ''
  return [window.localDate ?? '', time].filter((part) => part.length > 0).join(' ')
}

/**
 * The uniform delivery refusal presentation (spec FR-020–FR-026; plan §8.6;
 * T050). Changed totals and fees come first, then the translated machine code
 * (never the raw sentence of the server), then the threshold, timing and
 * recovery actions. Every screen that refuses a delivery commitment renders
 * this component, so the refusal reads the same in the POS, the register and
 * the Orders drawer.
 */
export function DeliveryRefusal({
  refusal,
  currency,
  testId,
  onRetry,
  onEdit,
  retrying = false,
  disabled = false,
  className,
}: {
  refusal: DeliveryRefusalPayload
  currency?: string | null
  testId?: string
  onRetry?: () => void
  onEdit?: () => void
  retrying?: boolean
  disabled?: boolean
  className?: string
}) {
  const t = useTranslations('pos.deliveryRefusal')
  const tErrors = useTranslations('errors')
  const moneyLocale = useMoneyLocale()
  const currencyCode = refusal.currency ?? currency ?? 'KWD'
  const code = readRefusalCode(refusal)
  const message = code !== null && code in ERROR_MESSAGE_KEYS
    ? tErrors(ERROR_MESSAGE_KEYS[code as ErrorCode])
    : t('unknown')
  const changed = hasChangedTerms(refusal)
  const showMessage = !(changed && code === 'DELIVERY_QUOTE_CHANGED')
  const previousFee = refusal.previousDeliveryFee ?? null
  const newFee = refusal.requiresManualFee
    ? null
    : (refusal.deliveryFee ?? quotationFee(refusal))
  const changedTitle = previousFee !== null || newFee !== null || refusal.requiresManualFee
    ? t('feeChanged')
    : t('totalChanged')
  const manualFeeRequired = refusal.requiresManualFee === true ||
    (Array.isArray(refusal.changedComponents) && refusal.changedComponents.includes('policyMode'))
  const hasThreshold = refusal.eligibleAmount != null ||
    refusal.minimum != null ||
    refusal.shortfall != null
  const hasTiming = refusal.cutoffLocal != null || refusal.closingLocal != null
  const nextOpening = refusal.nextOpening && typeof refusal.nextOpening === 'object'
    ? refusal.nextOpening
    : null
  const nextOpeningLabel = nextOpening ? nextOpeningText(nextOpening) : ''
  const hasNextOpening = nextOpeningLabel.length > 0
  const showTiming = hasTiming || hasNextOpening
  const rootClass = [
    'space-y-2 rounded border border-pp-danger/40 bg-pp-danger-soft p-3 text-sm text-pp-danger',
    className ?? '',
  ].filter(Boolean).join(' ')
  const money = (amount: string) =>
    displayMoney(amount, currencyCode, { symbol: true, locale: moneyLocale })

  return (
    <div role="alert" data-testid={testId ?? 'delivery-refusal'} className={rootClass}>
      {changed && (
        <div data-testid="delivery-refusal-changed" className="space-y-1">
          <p className="font-medium">{changedTitle}</p>
          {previousFee !== null && (
            <p data-testid="delivery-refusal-previous-fee">
              {t('previousFee')}: <bdi>{money(previousFee)}</bdi>
            </p>
          )}
          {newFee !== null && (
            <p data-testid="delivery-refusal-new-fee">
              {t('newFee')}: <bdi>{money(newFee)}</bdi>
            </p>
          )}
          {refusal.previousTotal != null && (
            <p data-testid="delivery-refusal-previous-total">
              {t('previousTotal')}: <bdi>{money(refusal.previousTotal)}</bdi>
            </p>
          )}
          {refusal.newTotal != null && (
            <p data-testid="delivery-refusal-new-total">
              {t('newTotal')}: <bdi>{money(refusal.newTotal)}</bdi>
            </p>
          )}
          {manualFeeRequired && (
            <p data-testid="delivery-refusal-manual-fee">{t('manualFeeRequired')}</p>
          )}
        </div>
      )}

      {showMessage && <p data-testid="delivery-refusal-message" className="font-medium">{message}</p>}

      {hasThreshold && (
        <div data-testid="delivery-refusal-threshold" className="space-y-1">
          {refusal.eligibleAmount != null && (
            <p>
              {t('eligibleAmount')}: <bdi>{money(refusal.eligibleAmount)}</bdi>
            </p>
          )}
          {refusal.minimum != null && (
            <p>
              {t('minimum')}: <bdi>{money(refusal.minimum)}</bdi>
            </p>
          )}
          {refusal.shortfall != null && (
            <p>
              {t('shortfall')}: <bdi>{money(refusal.shortfall)}</bdi>
            </p>
          )}
        </div>
      )}

      {showTiming && (
        <div data-testid="delivery-refusal-timing" className="space-y-1">
          {refusal.cutoffLocal != null && (
            <p>
              {t('cutoff')}: <bdi dir="ltr">{refusal.cutoffLocal}</bdi>
            </p>
          )}
          {refusal.closingLocal != null && (
            <p>
              {t('closing')}: <bdi dir="ltr">{refusal.closingLocal}</bdi>
            </p>
          )}
          {hasNextOpening && (
            <p data-testid="delivery-refusal-next-opening">
              {t('nextOpening')}: <bdi dir="ltr">{nextOpeningLabel}</bdi>
            </p>
          )}
          {!hasNextOpening && hasTiming && (
            <p data-testid="delivery-refusal-no-next-opening">{t('noNextOpening')}</p>
          )}
        </div>
      )}

      {(onRetry || onEdit) && (
        <div className="flex flex-wrap items-center gap-2">
          {onRetry && (
            <Button
              type="button"
              onClick={onRetry}
              disabled={disabled || retrying}
              className="min-h-[44px] min-w-[44px] px-3 text-sm"
            >
              {t('retry')}
            </Button>
          )}
          {onEdit && (
            <Button
              type="button"
              onClick={onEdit}
              disabled={disabled || retrying}
              className="min-h-[44px] min-w-[44px] px-3 text-sm"
            >
              {t('edit')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
