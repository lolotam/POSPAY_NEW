'use client'

import { useMemo } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { X, Loader2, Wallet, Gift, Banknote, CreditCard, Building2, Smartphone, Search, CheckCircle, AlertTriangle } from 'lucide-react'
import { FormInput } from '@/components/ui/form-elements'
import { useCurrency } from '@/hooks/useCurrency'
import { getCurrencyNotes } from '@/lib/utils/countries'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import type { Customer, PaymentMethodConfig, LoyaltyProgram, GiftCardInfo } from './types'

const PAYMENT_METHOD_META: Record<string, { icon: typeof Banknote; label: string }> = {
  cash: { icon: Banknote, label: 'Cash' },
  card: { icon: CreditCard, label: 'Card' },
  bank_transfer: { icon: Building2, label: 'Transfer' },
  credit: { icon: Wallet, label: 'Credit' },
  gift_card: { icon: Gift, label: 'Gift Card' },
  mobile_payment: { icon: Smartphone, label: 'Mobile' },
}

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
  const payableTotal = Math.max(0, total - loyaltyRedeemValue + (tipAmount || 0))
  const creditUsed = parseFloat(creditAmount) || 0
  const remainingAfterCredit = Math.max(0, payableTotal - creditUsed)
  const cashCardPaid = parseFloat(amountPaid) || 0
  const effectiveCashCardPaid = paymentMethod === 'cash' ? cashCardPaid : Math.min(cashCardPaid, remainingAfterCredit)
  const totalPaid = effectiveCashCardPaid + creditUsed
  const change = paymentMethod === 'cash' ? Math.max(0, totalPaid - payableTotal) : 0
  const balanceDue = Math.max(0, payableTotal - totalPaid)

  const loyaltyConversionFactor = loyaltyProgram ? parseFloat(loyaltyProgram.conversionFactor) : 0
  const loyaltyRedeemValueCalc = loyaltyRedeemPoints * loyaltyConversionFactor * tierRedeemRate

  // Smart quick amount buttons — suggest banknote combinations based on currency
  const quickAmounts = useMemo(() => {
    const amounts: { label: string; value: number }[] = [
      { label: 'Exact', value: remainingAfterCredit }
    ]
    if (paymentMethod === 'cash' && payableTotal > 0) {
      const notes = getCurrencyNotes(currency || DEFAULT_CURRENCY_CODE)
      const seen = new Set<number>()
      // Find the smallest combination of notes >= payableTotal
      for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i]
        if (note <= payableTotal) continue
        // Single note that covers the total
        if (!seen.has(note)) {
          seen.add(note)
          amounts.push({ label: note.toLocaleString(), value: note })
        }
      }
      // Round up to multiples of common notes
      for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i]
        const rounded = Math.ceil(payableTotal / note) * note
        if (rounded > payableTotal && !seen.has(rounded)) {
          seen.add(rounded)
          amounts.push({ label: rounded.toLocaleString(), value: rounded })
        }
      }
      // Sort suggestions by value
      amounts.sort((a, b) => a.value - b.value)
      // Keep Exact first, then lowest suggestions
      const exact = amounts.splice(amounts.findIndex(a => a.label === 'Exact'), 1)
      amounts.unshift(...exact)
    }
    return amounts.slice(0, 5)
  }, [payableTotal, remainingAfterCredit, paymentMethod, currency])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-[var(--pp-overlay)] backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-pp-surface rounded-3xl shadow-pp-lg w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className={`px-6 py-5 ${isReturnMode ? 'bg-pp-danger-soft' : 'bg-gradient-to-r from-pp-primary to-pp-primary'}`}>
          <div className="flex items-center justify-between">
            <div>
              <h2 className={`text-xl font-bold ${isReturnMode ? 'text-pp-danger' : 'text-pp-primary-fg'}`}>
                {isReturnMode ? 'Process Refund' : 'Payment'}
              </h2>
              {selectedCustomer && (
                <p className={`text-sm ${isReturnMode ? 'text-pp-danger' : 'text-pp-primary'}`}>
                  {selectedCustomer.name}
                </p>
              )}
            </div>
            <button
              onClick={onClose}
              disabled={processing}
              className={`p-2 rounded-md ${isReturnMode ? 'hover:bg-pp-danger-soft' : 'hover:bg-pp-surface'} transition-colors`}
            >
              <X size={20} className={isReturnMode ? 'text-pp-danger' : 'text-pp-primary-fg'} />
            </button>
          </div>
          <div className={`mt-4 text-center py-4 rounded-2xl ${isReturnMode ? 'bg-pp-danger-soft' : 'bg-pp-surface'}`}>
            <p className={`text-sm ${isReturnMode ? 'text-pp-danger' : 'text-pp-primary'}`}>
              {isReturnMode ? 'Refund Amount' : 'Total Amount'}
              {!isReturnMode && (tipAmount || 0) > 0 && ' (incl. tip)'}
            </p>
            <p className={`text-4xl font-bold ${isReturnMode ? 'text-pp-danger' : 'text-pp-primary-fg'}`}>
              {currencyCode} {displayMoney(Math.abs(isReturnMode ? total : payableTotal), currencyCode)}
            </p>
          </div>
        </div>

        <div className="p-6 space-y-5 max-h-[60dvh] overflow-y-auto">
          {/* Refund Method */}
          {isReturnMode && (
            <div>
              <label className="block text-sm font-semibold text-pp-fg-soft mb-3">Refund Method</label>
              <div className={`grid gap-3 ${enabledRefundMethods.length <= 3 ? 'grid-cols-3' : 'grid-cols-4'}`}>
                {enabledRefundMethods.map(methodId => {
                  const meta = PAYMENT_METHOD_META[methodId] || { icon: Banknote, label: methodId }
                  const Icon = meta.icon
                  const isCredit = methodId === 'credit'
                  const disabled = isCredit && !selectedCustomer
                  return (
                    <button
                      key={methodId}
                      onClick={() => setRefundMethod(methodId)}
                      disabled={disabled}
                      className={`flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
                        refundMethod === methodId
                          ? 'border-pp-primary bg-pp-info-soft'
                          : 'border-pp-border hover:border-pp-border'
                      } ${disabled ? 'opacity-50' : ''}`}
                    >
                      <Icon size={24} className={refundMethod === methodId ? 'text-pp-primary' : 'text-pp-fg-muted'} />
                      <span className={`text-sm font-medium ${refundMethod === methodId ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                        {meta.label}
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
                  <Gift className="text-pp-accent" size={20} />
                  <span className="font-medium text-pp-accent">Loyalty Points</span>
                </div>
                <span className="text-lg font-bold text-pp-accent">{selectedCustomer.loyaltyPoints} pts</span>
              </div>
              {showLoyaltyRedeem ? (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <FormInput
                      type="number"
                      inputSize="md"
                      min={0}
                      max={selectedCustomer.loyaltyPoints}
                      value={loyaltyPointsToRedeem}
                      onChange={(e) => {
                        const val = Math.min(parseInt(e.target.value) || 0, selectedCustomer.loyaltyPoints || 0)
                        setLoyaltyPointsToRedeem(val > 0 ? String(val) : '')
                      }}
                      placeholder="Points to redeem"
                      className="flex-1"
                    />
                    <button
                      onClick={() => {
                        const pts = parseInt(loyaltyPointsToRedeem) || 0
                        if (pts < loyaltyProgram.minRedemptionPoints) {
                          return
                        }
                        const value = pts * loyaltyConversionFactor * tierRedeemRate
                        if (value > total) {
                          return
                        }
                        setShowLoyaltyRedeem(false)
                        const newTotal = Math.max(0, total - value)
                        setAmountPaid(moneyText(Math.max(0, newTotal - (parseFloat(creditAmount) || 0)), currencyCode))
                      }}
                      className="px-4 py-2 bg-pp-accent text-pp-primary-fg rounded-md font-medium hover:bg-pp-accent text-sm"
                    >
                      Apply
                    </button>
                  </div>
                  {loyaltyRedeemPoints > 0 && (
                    <p className="text-xs text-pp-accent">
                      = {currencyCode} {displayMoney(loyaltyRedeemValueCalc, currencyCode)} discount
                    </p>
                  )}
                  <button
                    onClick={() => { setLoyaltyPointsToRedeem(''); setShowLoyaltyRedeem(false) }}
                    className="text-xs text-pp-fg-muted hover:text-pp-fg-soft"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button
                    onClick={() => setShowLoyaltyRedeem(true)}
                    className="flex-1 py-2 bg-pp-accent text-pp-primary-fg rounded-md font-medium hover:bg-pp-accent"
                  >
                    Redeem Points
                  </button>
                  {loyaltyRedeemPoints > 0 && (
                    <button
                      onClick={() => {
                        setLoyaltyPointsToRedeem('')
                        setAmountPaid(moneyText(total, currencyCode))
                      }}
                      className="px-4 py-2 bg-pp-surface-3 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3"
                    >
                      Clear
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
                  <Wallet className="text-pp-success" size={20} />
                  <span className="font-medium text-pp-success">Customer Credit</span>
                </div>
                <span className="text-lg font-bold text-pp-success">{currencyCode} {displayMoney(customerCredit, currencyCode)}</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    const useAmount = Math.min(customerCredit, payableTotal)
                    setCreditAmount(moneyText(useAmount, currencyCode))
                    setAmountPaid(moneyText(Math.max(0, payableTotal - useAmount), currencyCode))
                  }}
                  className="flex-1 py-2 bg-pp-success text-pp-primary-fg rounded-md font-medium hover:bg-pp-success"
                >
                  Use Credit
                </button>
                {creditUsed > 0 && (
                  <button
                    onClick={() => {
                      setCreditAmount('')
                      setAmountPaid(moneyText(payableTotal, currencyCode))
                    }}
                    className="px-4 py-2 bg-pp-surface-3 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Payment Method */}
          {!isReturnMode && (
            <div>
              <label className="block text-sm font-semibold text-pp-fg-soft mb-3">Payment Method</label>
              <div className={`grid gap-3 ${enabledPaymentMethods.length <= 3 ? 'grid-cols-3' : enabledPaymentMethods.length <= 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
                {enabledPaymentMethods.map(pm => {
                  const meta = PAYMENT_METHOD_META[pm.paymentMethod] || { icon: Banknote, label: pm.paymentMethod }
                  const Icon = meta.icon
                  return (
                    <button
                      key={pm.paymentMethod}
                      onClick={() => {
                        setPaymentMethod(pm.paymentMethod)
                        if (pm.paymentMethod !== 'cash' && cashCardPaid > remainingAfterCredit) {
                          setAmountPaid(moneyText(remainingAfterCredit, currencyCode))
                        }
                      }}
                      className={`flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
                        paymentMethod === pm.paymentMethod
                          ? 'border-pp-primary bg-pp-info-soft'
                          : 'border-pp-border hover:border-pp-border'
                      }`}
                    >
                      <Icon size={24} className={paymentMethod === pm.paymentMethod ? 'text-pp-primary' : 'text-pp-fg-muted'} />
                      <span className={`text-sm font-medium ${paymentMethod === pm.paymentMethod ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                        {meta.label}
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
                <Gift className="text-pp-warning" size={20} />
                <span className="font-medium text-pp-warning">Gift Card</span>
              </div>
              <div className="flex gap-2">
                <FormInput
                  type="text"
                  inputSize="md"
                  value={giftCardNumber}
                  onChange={(e) => setGiftCardNumber(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') onLookupGiftCard() }}
                  placeholder="Enter card number"
                  className="flex-1"
                  autoFocus
                />
                <button
                  onClick={onLookupGiftCard}
                  disabled={giftCardLookupLoading || !giftCardNumber.trim()}
                  className="px-4 py-2 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning disabled:opacity-50"
                >
                  {giftCardLookupLoading ? <Loader2 className="animate-spin" size={18} /> : <Search size={18} />}
                </button>
              </div>
              {giftCardInfo && (
                <div className="mt-3 p-3 bg-pp-surface rounded-xl border border-pp-warning">
                  {giftCardInfo.status === 'active' ? (
                    <>
                      <div className="flex items-center gap-2 mb-2">
                        <CheckCircle size={16} className="text-pp-success" />
                        <span className="text-sm font-medium text-pp-success">Active Card</span>
                        <span className="ms-auto text-xs text-pp-fg-muted">{giftCardInfo.cardNumber}</span>
                      </div>
                      <div className="text-center">
                        <p className="text-xs text-pp-fg-muted">Available Balance</p>
                        <p className="text-2xl font-bold text-pp-warning">
                          {currencyCode} {displayMoney(giftCardInfo.currentBalance, currencyCode)}
                        </p>
                      </div>
                      {giftCardInfo.currentBalance < remainingAfterCredit && (
                        <p className="text-xs text-pp-warning mt-2 text-center">
                          Card balance is less than total. Remaining {currencyCode} {displayMoney((remainingAfterCredit - giftCardInfo.currentBalance), currencyCode)} will need another payment.
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="flex items-center gap-2">
                      <AlertTriangle size={16} className="text-pp-danger" />
                      <span className="text-sm font-medium text-pp-danger">
                        Card is {giftCardInfo.status} — cannot be used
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
                Amount Received
              </label>
              <FormInput
                type="number"
                inputSize="lg"
                step={moneyInputStep(currencyCode)}
                min={0}
                value={amountPaid}
                onChange={(e) => {
                  let val = Math.max(0, parseFloat(e.target.value) || 0)
                  if (paymentMethod !== 'cash' && val > remainingAfterCredit) val = remainingAfterCredit
                  setAmountPaid(val > 0 ? val.toString() : '0')
                }}
                className="text-xl font-bold"
              />
              <div className="flex gap-2 mt-3">
                {quickAmounts.map((qa, i) => (
                  <button
                    key={i}
                    onClick={() => setAmountPaid(moneyText(qa.value, currencyCode))}
                    className="px-4 py-2 bg-pp-surface-2 rounded text-sm font-medium hover:bg-pp-surface-3"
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
              <Wallet className="mx-auto text-pp-primary mb-2" size={24} />
              <p className="text-sm font-semibold text-pp-info">Full amount on credit</p>
              <p className="text-xs text-pp-primary mt-1">
                {selectedCustomer
                  ? `${selectedCustomer.name} will owe ${currencyCode} ${displayMoney(payableTotal, currencyCode)}`
                  : 'Please select a customer for credit sales'}
              </p>
            </div>
          )}

          {/* Change Display */}
          {!isReturnMode && change > 0 && (
            <div className="bg-pp-success-soft border-2 border-pp-success rounded-2xl p-5 text-center">
              <p className="text-sm text-pp-success font-medium uppercase tracking-wide">Change Due</p>
              <p className="text-4xl font-black text-pp-success mt-1">{currencyCode} {displayMoney(change, currencyCode)}</p>
            </div>
          )}

          {/* Balance Due */}
          {!isReturnMode && balanceDue > 0 && (
            <div className="bg-pp-warning-soft border-2 border-pp-warning rounded-2xl p-4 text-center">
              <p className="text-sm text-pp-warning font-medium">Balance Due</p>
              <p className="text-2xl font-bold text-pp-warning">{currencyCode} {displayMoney(balanceDue, currencyCode)}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-5 bg-pp-surface-2 border-t flex gap-3">
          <button
            onClick={onClose}
            disabled={processing}
            className="flex-1 py-3.5 border-2 border-pp-border text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-2 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onCompleteSale}
            disabled={processing || (isReturnMode && refundMethod === 'credit' && !selectedCustomer) || (!isReturnMode && paymentMethod === 'credit' && !selectedCustomer) || (!isReturnMode && paymentMethod === 'gift_card' && (!giftCardInfo || giftCardInfo.status !== 'active'))}
            className={`flex-1 py-3.5 text-pp-primary-fg rounded-md font-bold shadow-pp-lg transition-all disabled:opacity-50 ${
              isReturnMode
                ? 'bg-gradient-to-r from-pp-danger to-pp-danger'
                : balanceDue > 0
                ? 'bg-gradient-to-r from-pp-warning to-pp-warning'
                : 'bg-gradient-to-r from-pp-success to-pp-success'
            }`}
          >
            {processing ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 className="animate-spin" size={20} />
                Processing...
              </span>
            ) : isReturnMode ? (
              'Process Refund'
            ) : (
              'Complete Sale'
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
