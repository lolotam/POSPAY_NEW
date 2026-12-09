'use client'

import { useCallback, useMemo } from 'react'
import { addMoney, compareMoney, moneyInputStep, mulMoney, roundMoney, subMoney } from '@/lib/money'
import { displayMoney, moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { Loader2, Wallet, Gift, Banknote, CreditCard, Building2, Smartphone, Search, CheckCircle, AlertTriangle } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCurrency } from '@/hooks/useCurrency'
import { getCurrencyNotes } from '@/lib/utils/countries'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { useTranslations } from 'next-intl'
import type { Customer, PaymentMethodConfig, LoyaltyProgram, GiftCardInfo } from './types'

// The checkout surface keeps its own tender names ("Transfer", "Mobile"); the
// shift and the daily summary have their own maps.
const PAYMENT_METHOD_ICONS: Record<string, typeof Banknote> = {
  cash: Banknote,
  card: CreditCard,
  bank_transfer: Building2,
  credit: Wallet,
  gift_card: Gift,
  mobile_payment: Smartphone,
}

const CHECKOUT_PAYMENT_METHODS = [
  'cash',
  'card',
  'bank_transfer',
  'credit',
  'gift_card',
  'mobile_payment',
] as const

interface POSPaymentModalProps {
  isOpen: boolean
  onClose: () => void
  onCompleteSale: () => void

  isReturnMode: boolean
  total: number
  loyaltyRedeemValue: number
  selectedCustomer: Customer | null
  processing: boolean

  paymentMethod: string
  setPaymentMethod: (method: string) => void
  refundMethod: string
  setRefundMethod: (method: string) => void
  amountPaid: string
  setAmountPaid: (value: string) => void
  creditAmount: string
  setCreditAmount: (value: string) => void
  customerCredit: number

  enabledPaymentMethods: PaymentMethodConfig[]
  enabledRefundMethods: string[]

  loyaltyProgram: LoyaltyProgram | null
  loyaltyPointsToRedeem: string
  setLoyaltyPointsToRedeem: (value: string) => void
  showLoyaltyRedeem: boolean
  setShowLoyaltyRedeem: (show: boolean) => void
  tierRedeemRate: number
  loyaltyRedeemPoints: number
  tipAmount?: number
  currency?: string

  // Gift card
  giftCardNumber: string
  setGiftCardNumber: (value: string) => void
  giftCardInfo: GiftCardInfo | null
  giftCardLookupLoading: boolean
  onLookupGiftCard: () => void
}

function parseInputMoneyText(raw: string, currency: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return roundMoney('0', currency)
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return roundMoney(trimmed, currency)
  }
  const num = parseFloat(trimmed)
  return Number.isFinite(num) ? roundMoney(num, currency) : roundMoney('0', currency)
}

export function POSPaymentModal({
  isOpen,
  onClose,
  onCompleteSale,
  isReturnMode,
  total,
  loyaltyRedeemValue,
  selectedCustomer,
  processing,
  paymentMethod,
  setPaymentMethod,
  refundMethod,
  setRefundMethod,
  amountPaid,
  setAmountPaid,
  creditAmount,
  setCreditAmount,
  customerCredit,
  enabledPaymentMethods,
  enabledRefundMethods,
  loyaltyProgram,
  loyaltyPointsToRedeem,
  setLoyaltyPointsToRedeem,
  showLoyaltyRedeem,
  setShowLoyaltyRedeem,
  tierRedeemRate,
  loyaltyRedeemPoints,
  tipAmount,
  currency,
  giftCardNumber,
  setGiftCardNumber,
  giftCardInfo,
  giftCardLookupLoading,
  onLookupGiftCard,
}: POSPaymentModalProps) {
  const { currency: currencyCode } = useCurrency()
  const t = useTranslations('posCheckout')
  const zeroText = roundMoney('0', currencyCode)

  // A tender the POS profile does not know keeps its raw code as its caption.
  const tenderLabel = (method: string) =>
    (CHECKOUT_PAYMENT_METHODS as readonly string[]).includes(method)
      ? t(`paymentMethods.checkout.${method}` as Parameters<typeof t>[0])
      : method
  const rawPayableText = addMoney(
    subMoney(toAmountText(total), toAmountText(loyaltyRedeemValue), currencyCode),
    toAmountText(tipAmount || 0),
    currencyCode,
  )
  const payableTotalText = compareMoney(rawPayableText, zeroText, currencyCode) < 0 ? zeroText : rawPayableText
  const creditUsedText = parseInputMoneyText(creditAmount, currencyCode)
  const rawRemainingAfterCredit = subMoney(payableTotalText, creditUsedText, currencyCode)
  const remainingAfterCreditText = compareMoney(rawRemainingAfterCredit, zeroText, currencyCode) < 0
    ? zeroText
    : rawRemainingAfterCredit
  const cashCardPaidText = parseInputMoneyText(amountPaid, currencyCode)
  const effectiveCashCardPaidText = paymentMethod === 'cash'
    ? cashCardPaidText
    : (compareMoney(cashCardPaidText, remainingAfterCreditText, currencyCode) < 0 ? cashCardPaidText : remainingAfterCreditText)
  const totalPaidText = addMoney(effectiveCashCardPaidText, creditUsedText, currencyCode)
  const rawChangeText = subMoney(totalPaidText, payableTotalText, currencyCode)
  const changeText = paymentMethod === 'cash' && compareMoney(rawChangeText, zeroText, currencyCode) > 0
    ? rawChangeText
    : zeroText
  const rawBalanceDueText = subMoney(payableTotalText, totalPaidText, currencyCode)
  const balanceDueText = compareMoney(rawBalanceDueText, zeroText, currencyCode) > 0
    ? rawBalanceDueText
    : zeroText

  const loyaltyRedeemValueCalc = loyaltyProgram && loyaltyRedeemPoints > 0
    ? moneyNumber(
        mulMoney(
          loyaltyProgram.conversionFactor,
          mulMoney(String(loyaltyRedeemPoints), toAmountText(tierRedeemRate), currencyCode),
          currencyCode,
        ),
        currencyCode,
      )
    : 0

  // The caption of the exact quick amount is display-only: the button keeps its
  // "exact" identity in every language.
  const exactLabel = t('payment.exactAmount')

  // Smart quick amount buttons — suggest banknote combinations based on currency
  const quickAmounts = useMemo(() => {
    const zero = roundMoney('0', currencyCode)
    const rawPayable = addMoney(
      subMoney(toAmountText(total), toAmountText(loyaltyRedeemValue), currencyCode),
      toAmountText(tipAmount || 0),
      currencyCode,
    )
    const payableText = compareMoney(rawPayable, zero, currencyCode) < 0 ? zero : rawPayable
    const rawRemaining = subMoney(payableText, parseInputMoneyText(creditAmount, currencyCode), currencyCode)
    const remainingText = compareMoney(rawRemaining, zero, currencyCode) < 0 ? zero : rawRemaining
    const exactValue = moneyNumber(remainingText, currencyCode)
    const payableValue = moneyNumber(payableText, currencyCode)
    const amounts: { id: string; label: string; value: number }[] = [
      { id: 'exact', label: exactLabel, value: exactValue }
    ]
    if (paymentMethod === 'cash' && payableValue > 0) {
      const notes = getCurrencyNotes(currency || DEFAULT_CURRENCY_CODE)
      const seen = new Set<number>()
      // Find the smallest combination of notes >= payableTotal
      for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i]
        if (note <= payableValue) continue
        // Single note that covers the total
        if (!seen.has(note)) {
          seen.add(note)
          amounts.push({ id: `note-${note}`, label: note.toLocaleString(), value: note })
        }
      }
      // Round up to multiples of common notes
      for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i]
        const rounded = Math.ceil(payableValue / note) * note
        if (rounded > payableValue && !seen.has(rounded)) {
          seen.add(rounded)
          amounts.push({ id: `rounded-${rounded}`, label: rounded.toLocaleString(), value: rounded })
        }
      }
      // Sort suggestions by value
      amounts.sort((a, b) => a.value - b.value)
      // Keep Exact first, then lowest suggestions
      const exact = amounts.splice(amounts.findIndex(a => a.id === 'exact'), 1)
      amounts.unshift(...exact)
    }
    return amounts.slice(0, 5)
  }, [total, loyaltyRedeemValue, tipAmount, creditAmount, currencyCode, paymentMethod, currency, exactLabel])

  // A sale or refund in flight must not be dismissed: the old overlay disabled its close button while processing.
  const closeUnlessProcessing = useCallback(() => {
    if (!processing) onClose()
  }, [processing, onClose])

  return (
    <Modal
      isOpen={isOpen}
      onClose={closeUnlessProcessing}
      showCloseButton={!processing}
      title={isReturnMode ? t('payment.refundTitle') : t('payment.title')}
      size="md"
      footer={
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={processing}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-3.5 border-2 border-pp-border bg-transparent text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-2 transition-colors bg-transparent text-pp-fg-soft shadow-none active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2"
          >
            {t('payment.cancel')}
          </Button>
          <button
            type="button"
            onClick={onCompleteSale}
            disabled={processing || (isReturnMode && refundMethod === 'credit' && !selectedCustomer) || (!isReturnMode && paymentMethod === 'credit' && !selectedCustomer) || (!isReturnMode && paymentMethod === 'gift_card' && (!giftCardInfo || giftCardInfo.status !== 'active'))}
            className={`min-h-[44px] flex-1 py-3.5 text-pp-primary-fg rounded-md font-bold shadow-pp-lg transition-all disabled:opacity-50 ${
              isReturnMode
                ? 'bg-pp-danger hover:bg-pp-danger active:bg-pp-danger'
                : compareMoney(balanceDueText, zeroText, currencyCode) > 0
                ? 'bg-pp-warning hover:bg-pp-warning active:bg-pp-warning'
                : 'bg-pp-success hover:bg-pp-success active:bg-pp-success'
            }`}
          >
            {processing ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 className="animate-spin" size={20} aria-hidden="true" />
                {t('payment.processing')}
              </span>
            ) : isReturnMode ? (
              t('payment.refundTitle')
            ) : (
              t('payment.completeSale')
            )}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Customer name */}
        {selectedCustomer && (
          <p className={`text-sm ${isReturnMode ? 'text-pp-danger' : 'text-pp-primary'}`}>
            {selectedCustomer.name}
          </p>
        )}

        {/* Total amount */}
        <div className={`text-center py-4 rounded-2xl ${isReturnMode ? 'bg-pp-danger-soft' : 'bg-pp-surface-2'}`}>
          <p className={`text-sm ${isReturnMode ? 'text-pp-danger' : 'text-pp-primary'}`}>
            {isReturnMode
              ? t('payment.refundAmount')
              : (tipAmount || 0) > 0
                ? t('payment.totalAmountInclTip')
                : t('payment.totalAmount')}
          </p>
          <p className={`text-4xl font-bold ${isReturnMode ? 'text-pp-danger' : 'text-pp-fg'}`}>
            {currencyCode} {isReturnMode ? displayMoney(Math.abs(total), currencyCode) : displayMoney(payableTotalText, currencyCode)}
          </p>
        </div>

        {/* Refund Method */}
        {isReturnMode && (
          <div>
            <label className="block text-sm font-semibold text-pp-fg-soft mb-3">
              {t('payment.refundMethod')}
            </label>
            <div className={`grid gap-3 ${enabledRefundMethods.length <= 3 ? 'grid-cols-3' : 'grid-cols-4'}`}>
              {enabledRefundMethods.map(methodId => {
                const Icon = PAYMENT_METHOD_ICONS[methodId] || Banknote
                const isCredit = methodId === 'credit'
                const disabled = isCredit && !selectedCustomer
                return (
                  <button
                    key={methodId}
                    type="button"
                    onClick={() => setRefundMethod(methodId)}
                    disabled={disabled}
                    className={`min-h-[44px] flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
                      refundMethod === methodId
                        ? 'border-pp-primary bg-pp-info-soft'
                        : 'border-pp-border bg-transparent hover:border-pp-border'
                    } ${disabled ? 'opacity-50' : ''}`}
                  >
                    <span className="flex flex-col items-center gap-2">
                      <Icon size={24} className={refundMethod === methodId ? 'text-pp-primary' : 'text-pp-fg-muted'} aria-hidden="true" />
                      <span className={`text-sm font-medium ${refundMethod === methodId ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                        {tenderLabel(methodId)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Loyalty Points Redemption */}
        {!isReturnMode && selectedCustomer && loyaltyProgram && (selectedCustomer.loyaltyPoints || 0) >= loyaltyProgram.minRedemptionPoints && (
          <div className="bg-pp-accent-soft border-2 border-pp-accent rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Gift className="text-pp-accent" size={20} aria-hidden="true" />
                <span className="font-medium text-pp-accent">{t('payment.loyaltyPoints')}</span>
              </div>
              <span className="text-lg font-bold text-pp-accent">
                {t('payment.pointsSuffix', { countText: String(selectedCustomer.loyaltyPoints) })}
              </span>
            </div>
            {showLoyaltyRedeem ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Input
                    type="number"
                    size="default"
                    min={0}
                    max={selectedCustomer.loyaltyPoints}
                    value={loyaltyPointsToRedeem}
                    onChange={(e) => {
                      const val = Math.min(parseInt(e.target.value) || 0, selectedCustomer.loyaltyPoints || 0)
                      setLoyaltyPointsToRedeem(val > 0 ? String(val) : '')
                    }}
                    placeholder={t('payment.pointsToRedeem')}
                    className="flex-1 min-h-[44px] xl:min-h-0"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const pts = parseInt(loyaltyPointsToRedeem) || 0
                      if (pts < loyaltyProgram.minRedemptionPoints) {
                        return
                      }
                      const valueText = mulMoney(
                        loyaltyProgram.conversionFactor,
                        mulMoney(String(pts), toAmountText(tierRedeemRate), currencyCode),
                        currencyCode,
                      )
                      if (compareMoney(valueText, toAmountText(total), currencyCode) > 0) {
                        return
                      }
                      setShowLoyaltyRedeem(false)
                      const newTotalRaw = addMoney(
                        subMoney(toAmountText(total), valueText, currencyCode),
                        toAmountText(tipAmount || 0),
                        currencyCode,
                      )
                      const newTotalText = compareMoney(newTotalRaw, '0', currencyCode) < 0
                        ? roundMoney('0', currencyCode)
                        : newTotalRaw
                      const remainingRaw = subMoney(newTotalText, creditUsedText, currencyCode)
                      setAmountPaid(compareMoney(remainingRaw, zeroText, currencyCode) < 0 ? zeroText : remainingRaw)
                    }}
                    className="min-h-[44px] px-4 py-2 bg-pp-accent text-pp-primary-fg rounded-md font-medium hover:bg-pp-accent active:bg-pp-accent text-sm"
                  >
                    {t('payment.apply')}
                  </button>
                </div>
                {loyaltyRedeemPoints > 0 && (
                  <p className="text-xs text-pp-accent">
                    {t('payment.discountValue', {
                      currency: currencyCode,
                      amount: displayMoney(loyaltyRedeemValueCalc, currencyCode),
                    })}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => { setLoyaltyPointsToRedeem(''); setShowLoyaltyRedeem(false) }}
                  className="min-h-[44px] text-xs text-pp-fg-muted hover:text-pp-fg-soft"
                >
                  {t('payment.cancel')}
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowLoyaltyRedeem(true)}
                  className="min-h-[44px] flex-1 py-2 bg-pp-accent text-pp-primary-fg rounded-md font-medium hover:bg-pp-accent active:bg-pp-accent"
                >
                  {t('payment.redeemPoints')}
                </button>
                {loyaltyRedeemPoints > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoyaltyPointsToRedeem('')
                      const clearedRaw = addMoney(toAmountText(total), toAmountText(tipAmount || 0), currencyCode)
                      const clearedText = compareMoney(clearedRaw, '0', currencyCode) < 0
                        ? roundMoney('0', currencyCode)
                        : clearedRaw
                      setAmountPaid(clearedText)
                    }}
                    className="min-h-[44px] px-4 py-2 bg-pp-surface-3 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 active:bg-pp-surface-3"
                  >
                    {t('payment.clear')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Customer Credit */}
        {!isReturnMode && selectedCustomer && customerCredit > 0 && (
          <div className="bg-pp-success-soft border-2 border-pp-success rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Wallet className="text-pp-success" size={20} aria-hidden="true" />
                <span className="font-medium text-pp-success">{t('payment.customerCredit')}</span>
              </div>
              <span className="text-lg font-bold text-pp-success">{currencyCode} {displayMoney(customerCredit, currencyCode)}</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const customerCreditText = moneyText(customerCredit, currencyCode)
                  const useAmountText = compareMoney(customerCreditText, payableTotalText, currencyCode) < 0
                    ? customerCreditText
                    : payableTotalText
                  const remainingRaw = subMoney(payableTotalText, useAmountText, currencyCode)
                  const remainingText = compareMoney(remainingRaw, zeroText, currencyCode) < 0 ? zeroText : remainingRaw
                  setCreditAmount(useAmountText)
                  setAmountPaid(remainingText)
                }}
                className="min-h-[44px] flex-1 py-2 bg-pp-success text-pp-primary-fg rounded-md font-medium hover:bg-pp-success active:bg-pp-success"
              >
                {t('payment.useCredit')}
              </button>
              {compareMoney(creditUsedText, zeroText, currencyCode) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCreditAmount('')
                    setAmountPaid(payableTotalText)
                  }}
                  className="min-h-[44px] px-4 py-2 bg-pp-surface-3 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 active:bg-pp-surface-3"
                >
                  {t('payment.clear')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Payment Method */}
        {!isReturnMode && (
          <div>
            <label className="block text-sm font-semibold text-pp-fg-soft mb-3">
              {t('payment.paymentMethod')}
            </label>
            <div className={`grid gap-3 ${enabledPaymentMethods.length <= 3 ? 'grid-cols-3' : enabledPaymentMethods.length <= 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {enabledPaymentMethods.map(pm => {
                const Icon = PAYMENT_METHOD_ICONS[pm.paymentMethod] || Banknote
                return (
                  <button
                    key={pm.paymentMethod}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(pm.paymentMethod)
                      if (pm.paymentMethod !== 'cash' && compareMoney(cashCardPaidText, remainingAfterCreditText, currencyCode) > 0) {
                        setAmountPaid(remainingAfterCreditText)
                      }
                    }}
                    className={`min-h-[44px] flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
                      paymentMethod === pm.paymentMethod
                        ? 'border-pp-primary bg-pp-info-soft'
                        : 'border-pp-border bg-transparent hover:border-pp-border'
                    }`}
                  >
                    <span className="flex flex-col items-center gap-2">
                      <Icon size={24} className={paymentMethod === pm.paymentMethod ? 'text-pp-primary' : 'text-pp-fg-muted'} aria-hidden="true" />
                      <span className={`text-sm font-medium ${paymentMethod === pm.paymentMethod ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                        {tenderLabel(pm.paymentMethod)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Gift Card Lookup */}
        {!isReturnMode && paymentMethod === 'gift_card' && (
          <div className="bg-pp-warning-soft border-2 border-pp-warning rounded-2xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <Gift className="text-pp-warning" size={20} aria-hidden="true" />
              <span className="font-medium text-pp-warning">{t('payment.giftCard')}</span>
            </div>
            <div className="flex gap-2">
              <Input
                type="text"
                size="default"
                value={giftCardNumber}
                onChange={(e) => setGiftCardNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') onLookupGiftCard() }}
                placeholder={t('payment.giftCardNumberPlaceholder')}
                className="flex-1 min-h-[44px] xl:min-h-0"
                autoFocus
              />
              <button
                type="button"
                onClick={onLookupGiftCard}
                disabled={giftCardLookupLoading || !giftCardNumber.trim()}
                aria-label={t('payment.lookUpGiftCard')}
                title={t('payment.lookUpGiftCard')}
                className="min-h-[44px] min-w-[44px] px-4 py-2 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning active:bg-pp-warning disabled:opacity-50"
              >
                {giftCardLookupLoading ? <Loader2 className="animate-spin" size={18} aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}
              </button>
            </div>
            {giftCardInfo && (
              <div className="mt-3 p-3 bg-pp-surface rounded-xl border border-pp-warning">
                {giftCardInfo.status === 'active' ? (
                  <>
                    <div className="flex items-center gap-2 mb-2">
                      <CheckCircle size={16} className="text-pp-success" aria-hidden="true" />
                      <span className="text-sm font-medium text-pp-success">{t('payment.activeCard')}</span>
                      <span className="ms-auto text-xs text-pp-fg-muted">
                        <bdi dir="ltr">{giftCardInfo.cardNumber}</bdi>
                      </span>
                    </div>
                    <div className="text-center">
                      <p className="text-xs text-pp-fg-muted">{t('payment.availableBalance')}</p>
                      <p className="text-2xl font-bold text-pp-warning">
                        {currencyCode} {displayMoney(giftCardInfo.currentBalance, currencyCode)}
                      </p>
                    </div>
                    {compareMoney(toAmountText(giftCardInfo.currentBalance), remainingAfterCreditText, currencyCode) < 0 && (
                      <p className="text-xs text-pp-warning mt-2 text-center">
                        {t('payment.cardBalanceLessThanTotal', {
                          currency: currencyCode,
                          amount: displayMoney(subMoney(remainingAfterCreditText, toAmountText(giftCardInfo.currentBalance), currencyCode), currencyCode),
                        })}
                      </p>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    <AlertTriangle size={16} className="text-pp-danger" aria-hidden="true" />
                    <span className="text-sm font-medium text-pp-danger">
                      {t('payment.cardNotUsable', { status: giftCardInfo.status })}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Amount Input — hidden for credit sales (no money received) */}
        {!isReturnMode && paymentMethod !== 'credit' && (
          <div>
            <label className="block text-sm font-semibold text-pp-fg-soft mb-2">
              {t('payment.amountReceived')}
            </label>
            <Input
              type="number"
              size="lg"
              step={moneyInputStep(currencyCode)}
              min={0}
              value={amountPaid}
              onChange={(e) => {
                const parsedText = parseInputMoneyText(e.target.value, currencyCode)
                const nonNegativeText = compareMoney(parsedText, zeroText, currencyCode) < 0
                  ? zeroText
                  : parsedText
                const clampedText = paymentMethod !== 'cash' && compareMoney(nonNegativeText, remainingAfterCreditText, currencyCode) > 0
                  ? remainingAfterCreditText
                  : nonNegativeText
                setAmountPaid(compareMoney(clampedText, zeroText, currencyCode) > 0 ? String(Number(clampedText)) : '0')
              }}
              className="min-h-[44px] xl:min-h-0 text-xl sm:text-xl font-bold"
            />
            <div className="flex gap-2 mt-3">
              {quickAmounts.map((qa) => (
                <button
                  key={qa.id}
                  type="button"
                  onClick={() => setAmountPaid(moneyText(qa.value, currencyCode))}
                  className="min-h-[44px] px-4 py-2 bg-pp-surface-2 text-pp-fg-soft rounded text-sm font-medium hover:bg-pp-surface-3 active:bg-pp-surface-3"
                >
                  {qa.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Credit sale notice */}
        {!isReturnMode && paymentMethod === 'credit' && (
          <div className="bg-pp-info-soft border-2 border-pp-primary rounded-2xl p-4 text-center">
            <Wallet className="mx-auto text-pp-primary mb-2" size={24} aria-hidden="true" />
            <p className="text-sm font-semibold text-pp-info">{t('payment.fullAmountOnCredit')}</p>
            <p className="text-xs text-pp-primary mt-1">
              {selectedCustomer
                ? t('payment.customerWillOwe', {
                    name: selectedCustomer.name,
                    currency: currencyCode,
                    amount: displayMoney(payableTotalText, currencyCode),
                  })
                : t('payment.selectCustomerForCredit')}
            </p>
          </div>
        )}

        {/* Change Display */}
        {!isReturnMode && compareMoney(changeText, zeroText, currencyCode) > 0 && (
          <div className="bg-pp-success-soft border-2 border-pp-success rounded-2xl p-5 text-center">
            <p className="text-sm text-pp-success font-medium uppercase tracking-wide">
              {t('payment.changeDue')}
            </p>
            <p className="text-4xl font-black text-pp-success mt-1">{currencyCode} {displayMoney(changeText, currencyCode)}</p>
          </div>
        )}

        {/* Balance Due */}
        {!isReturnMode && compareMoney(balanceDueText, zeroText, currencyCode) > 0 && (
          <div className="bg-pp-warning-soft border-2 border-pp-warning rounded-2xl p-4 text-center">
            <p className="text-sm text-pp-warning font-medium">{t('payment.balanceDue')}</p>
            <p className="text-2xl font-bold text-pp-warning">{currencyCode} {displayMoney(balanceDueText, currencyCode)}</p>
          </div>
        )}
      </div>
    </Modal>
  )
}
