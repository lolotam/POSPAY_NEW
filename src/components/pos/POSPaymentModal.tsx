'use client'
import {BillSplitPanel} from './BillSplitPanel'
import { redemptionRefusal, type RedemptionRefusal } from './split-payment'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useCallback, useEffect, useId, useInsertionEffect, useMemo, useRef, useState } from 'react'
import { addMoney, compareMoney, fromMinor, moneyInputStep, normalizeMoneyDigits, roundMoney, subMoney, sumMoney, toMinor } from '@/lib/money'
import { redemptionValue } from '@/lib/loyalty/points'
import { displayMoney, moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import { Loader2, Wallet, Gift, Banknote, CreditCard, Building2, Smartphone, Search, CheckCircle, AlertTriangle, Plus, X, Landmark } from 'lucide-react'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { cn } from '@/lib/utils'
import { useCurrency } from '@/hooks/useCurrency'
import { intlLocaleOf, resolveLocale } from '@/i18n/config'
import { getCurrencyNotes } from '@/lib/utils/countries'
import { DEFAULT_CURRENCY_CODE, getCurrencySymbol } from '@/lib/money/currencies'
import { OfflineStatus } from './OfflineStatus'
import { useLocale, useTranslations } from 'next-intl'
import type { Customer, PaymentMethodConfig, LoyaltyProgram, GiftCardInfo, PosTender, RefundableTender } from './types'
import type { ConfirmedBill } from '@/lib/pos/restaurant-queue'
import { ServiceChargeRow, serviceChargeView } from '@/components/restaurant/ServiceChargeRow'

// The checkout surface keeps its own tender names ("Transfer", "Mobile"); the
// shift and the daily summary have their own maps.
const PAYMENT_METHOD_ICONS: Record<string, typeof Banknote> = {
  cash: Banknote,
  card: CreditCard,
  bank_transfer: Building2,
  credit: Wallet,
  gift_card: Gift,
  mobile_payment: Smartphone,
  knet: Landmark,
}

const CHECKOUT_PAYMENT_METHODS = [
  'cash',
  'card',
  'bank_transfer',
  'credit',
  'gift_card',
  'mobile_payment',
  'knet',
] as const

// The look of the buttons and the fields of the checkout, written on the ui-sdk
// parts: the components of the SDK ship no styles of their own.
//
// `border-0 bg-transparent` is the reset the wrapper of `@/components/ui/button`
// used to put on these four buttons through its private `data-pospay-button`
// marker (fix round 2, P3-5). A raw part of the SDK draws a 1px border in
// `--ui-input` and fills itself with `--ui-background`, so the ghost button
// that removes a tender and the notes of the quick amounts wore a frame and a
// surface they never had. `cn` merges the classes, so a button that names its
// own border or its own background keeps it.
const BUTTON_BASE =
  'inline-flex items-center justify-center whitespace-nowrap rounded border-0 bg-transparent text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60'
const INPUT_BASE =
  'flex w-full rounded border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm transition-colors placeholder:text-pp-fg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-ring disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm max-md:text-[16px] max-xl:min-h-[44px] max-xl:min-w-[44px]'

interface POSPaymentModalProps {
  isOpen: boolean
  onClose: () => void
  onCompleteSale: () => void
  appliedDeposit?: string
  excessControl?: React.ReactNode
  needsExcessChoice?: boolean

  isReturnMode: boolean
  total: number
  loyaltyRedeemValue: number
  selectedCustomer: Customer | null
  processing: boolean

  paymentMethod: string
  setPaymentMethod: (method: string) => void
  /**
   * The tenders of the sale (station 3.4).
   *
   * The last tender of the list is the one the screen edits: the method
   * buttons and the amount field belong to it. The list keeps its order, and
   * that order travels with the request.
   */
  tenders: PosTender[]
  onTendersChange: (tenders: PosTender[]) => void
  /**
   * The tenders of the original sale that can still be refunded (station 3.4,
   * decision D3).
   */
  refundableTenders: RefundableTender[]
  /** The split of the refund: the share of every tender of the original sale. */
  refundSplit: { method: string; amount: string }[]
  onRefundSplitChange: (split: { method: string; amount: string }[]) => void
  /**
   * The money that is paid back for this return (station 3.4, decision D4).
   *
   * It is the smaller of the amount of the return and the money that is still
   * refundable over the tenders of the original sale: cash that was never
   * handed over is never paid back. The split of the cashier adds up to this
   * amount, not to the whole return.
   */
  refundMoneyTotal?: string
  /**
   * The part of the return that reduces what the customer still owes on the
   * original sale (station 3.4, decision D4).
   */
  refundReceivableTotal?: string
  /**
   * The part of the return that goes to the store credit of the customer
   * (station 3.4, decision D4).
   */
  refundStoreCreditTotal?: string
  /**
   * The part of the return that goes back to the deposit of the appointment
   * (station 4.11). The money of a deposit is money of the customer: it never
   * leaves the drawer of the till.
   */
  depositRefundTotal?: string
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
  splitOrderId?: string
  confirmedRestaurantTotal?: string
  confirmedDeliveryFee?: string
  /** The confirmed restaurant bill whose accepted service is shown in the summary. */
  restaurantBill?: ConfirmedBill | null
  restaurantOrderType?: string | null
  deliveryPolicyState?: string | null
  tipAmount?: number
  currency?: string

  // Gift card
  giftCardNumber: string
  setGiftCardNumber: (value: string) => void
  giftCardInfo: GiftCardInfo | null
  giftCardLookupLoading: boolean
  onLookupGiftCard: () => void
}

/** A decimal with no grouping at all: the money module rounds it as it is. */
const PLAIN_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/

/**
 * A decimal whose whole part is grouped in threes, with the comma or with the
 * Arabic thousands separator (`٬`). A separator in any other place is not a
 * grouping: `1.250,500` is not read as a number at all.
 */
const GROUPED_DECIMAL = /^[+-]?\d{1,3}(?:[,٬]\d{3})+(?:\.\d*)?$/

/**
 * The money text of a field of the screen, at the decimals of the currency.
 *
 * A decimal keeps every digit and is rounded by the money module, grouped or
 * not, in ASCII digits or in Arabic-Indic digits: `1,250.500` and `١٬٢٥٠٫٥٠٠`
 * are both `1250.500` before the rounding, so a grouped amount is never read
 * differently from the same amount typed without its separators (fix round 1,
 * P1-3).
 *
 * A text that is no amount at all reads as zero. No float stands between a
 * field and its amount.
 *
 * The two shapes above are the ONLY ones that are read (fix round 2, P2-2).
 * The parser of the money module is NOT a fallback any more: it deletes EVERY
 * comma wherever it stands, so it read `'12,50'` as `1250` and a cashier who
 * typed twelve and a half with a comma paid a hundred times the amount, in
 * silence. A comma that is not a grouping of threes is not a separator at all,
 * so the text is not an amount and reads as zero, the way the documentation of
 * the shape above always said.
 */
export function parseInputMoneyText(raw: string, currency: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return roundMoney('0', currency)
  const normalized = normalizeMoneyDigits(trimmed)
  if (PLAIN_DECIMAL.test(normalized)) return roundMoney(normalized, currency)
  if (GROUPED_DECIMAL.test(normalized)) return roundMoney(normalized.replace(/[,٬]/g, ''), currency)
  return roundMoney('0', currency)
}

export function POSPaymentModal({
  isOpen,
  onClose,
  onCompleteSale,
  appliedDeposit = '0',
  excessControl,
  needsExcessChoice,
  isReturnMode,
  total,
  loyaltyRedeemValue,
  selectedCustomer,
  processing,
  paymentMethod,
  setPaymentMethod,
  tenders,
  onTendersChange,
  refundableTenders,
  refundSplit,
  onRefundSplitChange,
  refundMoneyTotal,
  refundReceivableTotal,
  refundStoreCreditTotal,
  depositRefundTotal,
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
  splitOrderId,
  confirmedRestaurantTotal,
  confirmedDeliveryFee,
  restaurantBill,
  restaurantOrderType = null,
  deliveryPolicyState = null,
  tipAmount,
  currency,
  giftCardNumber,
  setGiftCardNumber,
  giftCardInfo,
  giftCardLookupLoading,
  onLookupGiftCard,
}: POSPaymentModalProps) {
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('posCheckout')
  const tErrors = useTranslations('errors')
  const registerLocale = useLocale()
  const deliveryNotConfirmed = !isReturnMode && restaurantOrderType === 'delivery' &&
    deliveryPolicyState === 'draft'
  const zeroText = roundMoney('0', currencyCode)
  const restaurantServiceCharge = serviceChargeView(restaurantBill, currencyCode)

  // A tender the POS profile does not know keeps its raw code as its caption.
  const tenderLabel = (method: string) =>
    (CHECKOUT_PAYMENT_METHODS as readonly string[]).includes(method)
      ? t(`paymentMethods.checkout.${method}` as Parameters<typeof t>[0])
      : method
  // The confirmed bill already includes its tip. Loyalty is applied at checkout.
  const redemption = toAmountText(loyaltyRedeemValue)
  const rawPayableText = confirmedRestaurantTotal != null
    ? subMoney(confirmedRestaurantTotal, redemption, currencyCode)
    : addMoney(
        subMoney(toAmountText(total), redemption, currencyCode),
        toAmountText(tipAmount || 0),
        currencyCode,
      )
  const afterDepositText = subMoney(rawPayableText, appliedDeposit, currencyCode)
  const payableTotalText = compareMoney(afterDepositText, zeroText, currencyCode) < 0 ? zeroText : afterDepositText
  const creditUsedText = parseInputMoneyText(creditAmount, currencyCode)
  const rawRemainingAfterCredit = subMoney(payableTotalText, creditUsedText, currencyCode)
  const remainingAfterCreditText = compareMoney(rawRemainingAfterCredit, zeroText, currencyCode) < 0
    ? zeroText
    : rawRemainingAfterCredit
  const cashCardPaidText = parseInputMoneyText(amountPaid, currencyCode)

  // Station QA: the register may hold the same method twice, and the buttons
  // of the methods are the methods, not the rows of the register: the first row
  // of a method wins, and a method stays the default if any of its rows is the
  // default.
  const paymentMethodButtons = useMemo(() => {
    const buttons = new Map<string, PaymentMethodConfig>()
    for (const pm of enabledPaymentMethods) {
      const known = buttons.get(pm.paymentMethod)
      if (!known) {
        buttons.set(pm.paymentMethod, pm)
        continue
      }
      if (pm.isDefault && !known.isDefault) buttons.set(pm.paymentMethod, { ...known, isDefault: true })
    }
    return [...buttons.values()]
  }, [enabledPaymentMethods])

  // Station QA: a sale may be paid with the same method twice, and the refund
  // of a method is one share: the server refuses two shares of the same method
  // (REFUND_SPLIT_DUPLICATE_METHOD). The tenders of one method are merged
  // into one channel here, and the order of their first appearance is kept.
  const refundTenderChannels = useMemo(() => {
    const channels = new Map<string, RefundableTender>()
    for (const tender of refundableTenders) {
      const channel = channels.get(tender.method)
      if (!channel) {
        channels.set(tender.method, { ...tender })
        continue
      }
      channels.set(tender.method, {
        method: tender.method,
        amount: addMoney(channel.amount, tender.amount, currencyCode),
        refunded: addMoney(channel.refunded, tender.refunded, currencyCode),
        refundable: addMoney(channel.refundable, tender.refundable, currencyCode),
      })
    }
    return [...channels.values()]
  }, [refundableTenders, currencyCode])

  // Station 3.4: the tenders of the sale. The last one is the tender the
  // screen edits, so the amount that is still due for it is what is left
  // after the other tenders and the store credit.
  const activeTender = tenders.length > 0 ? tenders[tenders.length - 1] : null
  const tenderAmounts = tenders.map((tender) => parseInputMoneyText(tender.amount, currencyCode))
  const tenderTotalText = sumMoney(tenderAmounts, currencyCode)
  const otherTendersTotalText = sumMoney(tenderAmounts.slice(0, -1), currencyCode)
  const rawActiveRemainingText = subMoney(
    remainingAfterCreditText,
    otherTendersTotalText,
    currencyCode,
  )
  const activeRemainingText = compareMoney(rawActiveRemainingText, zeroText, currencyCode) > 0
    ? rawActiveRemainingText
    : zeroText

  // Station 3.4 (decision D3): the split of the refund. The shares are
  // prefilled in the proportion every tender of the original sale paid, and
  // the cashier may edit them. The server checks that they add up.
  const refundTotalText = isReturnMode ? roundMoney(toAmountText(Math.abs(total)), currencyCode) : zeroText
  const refundSplitTotalText = sumMoney(
    refundSplit.map((share) => parseInputMoneyText(share.amount, currencyCode)),
    currencyCode,
  )
  // Station 3.4 (decision D3): every share of the split stays inside what is
  // left of its tender, and the shares add up to the amount of the refund. A
  // share of zero is allowed: the cashier zeroed that tender to pay the
  // whole refund on another one, and the server drops the share that carries
  // no money.
  const refundSplitOverCap = refundSplit.some((share) => {
    const tender = refundTenderChannels.find((row) => row.method === share.method)
    if (!tender) return false
    const amount = parseInputMoneyText(share.amount, currencyCode)
    return (
      compareMoney(amount, zeroText, currencyCode) < 0 ||
      compareMoney(amount, tender.refundable, currencyCode) > 0
    )
  })
  // Station 3.4 (decision D4): the money that is paid back for this return.
  // The screen and the server read it from the same plan, so the split of
  // the cashier adds up to the money and never to the whole return.
  const refundMoneyText = isReturnMode
    ? refundMoneyTotal && refundMoneyTotal.trim() !== ''
      ? refundMoneyTotal
      : refundTotalText
    : zeroText
  const refundReceivableText = refundReceivableTotal ?? zeroText
  const refundStoreCreditText = refundStoreCreditTotal ?? zeroText
  // The part of the return that goes back to the deposit of the appointment.
  const depositRefundText = depositRefundTotal ?? zeroText
  const refundSplitValid =
    !refundSplitOverCap &&
    compareMoney(refundSplitTotalText, refundMoneyText, currencyCode) === 0
  const paidRefundMethods = new Set(refundTenderChannels
    .filter(tender => compareMoney(tender.refundable, zeroText, currencyCode) > 0)
    .map(tender => tender.method))
  const refundMethods = [...new Set([...enabledRefundMethods, ...paidRefundMethods])]

  const totalPaidText = addMoney(tenderTotalText, creditUsedText, currencyCode)
  const rawChangeText = subMoney(totalPaidText, payableTotalText, currencyCode)
  // The change comes out of the cash only.
  const changeText = compareMoney(rawChangeText, zeroText, currencyCode) > 0
    ? rawChangeText
    : zeroText
  const rawBalanceDueText = subMoney(payableTotalText, totalPaidText, currencyCode)
  const balanceDueText = compareMoney(rawBalanceDueText, zeroText, currencyCode) > 0
    ? rawBalanceDueText
    : zeroText

  // A sale that is put on the account of a customer may keep a balance: the
  // customer owes it.
  const hasOnAccountTender = tenders.some((tender) => tender.method === 'credit')

  const loyaltyRedeemValueCalc = loyaltyProgram && loyaltyRedeemPoints > 0
    ? moneyNumber(
        redemptionValue(loyaltyRedeemPoints, String(tierRedeemRate), loyaltyProgram.conversionFactor, currencyCode),
        currencyCode,
      )
    : 0

  // The redemption is priced before the sale leaves the screen, exactly as the server
  // prices it (priceRedemption): the points must reach the minimum of the program and
  // their value must not be more than the amount that is payable BEFORE the tip. A
  // redemption the server would refuse must never reach the terminal, or the card is
  // charged for a sale that is refused afterwards.
  const redemptionIssue: RedemptionRefusal | null =
    !isReturnMode && loyaltyProgram && selectedCustomer
      ? redemptionRefusal({
          points: loyaltyRedeemPoints,
          minPoints: loyaltyProgram.minRedemptionPoints,
          rate: String(tierRedeemRate),
          factor: loyaltyProgram.conversionFactor,
          currency: currencyCode,
          preTipPayable: toAmountText(total),
        })
      : null

  /** The sentence of a refused redemption, in the language of the cashier. */
  const loyaltyRefusalMessage = (issue: RedemptionRefusal) => {
    if (issue === 'LOYALTY_BELOW_MINIMUM') {
      return t('payment.loyaltyBelowMinimum', { min: loyaltyProgram?.minRedemptionPoints ?? 0 })
    }
    if (issue === 'LOYALTY_OVER_PRE_TIP_CAP') return t('payment.loyaltyOverCap')
    return t('payment.loyaltyError')
  }

  // T14: the balance of the customer as the screen holds it now.
  const loyaltyBalance = selectedCustomer?.loyaltyPoints || 0
  // T14: points count in a sale of a customer of the program, and only there.
  // A NEW redemption is started only while the balance of that customer
  // reaches the minimum of the program.
  const loyaltyInSale = !isReturnMode && selectedCustomer != null && loyaltyProgram != null
  const loyaltyStartEligible = loyaltyInSale && loyaltyBalance >= loyaltyProgram.minRedemptionPoints
  // The panel stays on the screen while the parent holds points, even when a
  // new redemption can no longer be started: it shows the balance the customer
  // has NOW, and the points that went invalid are cleared from it.
  const loyaltyPanelShown = loyaltyInSale && (loyaltyStartEligible || loyaltyRedeemPoints > 0)
  // The form that types a number of points is never shown while a new
  // redemption cannot be started: nothing could be applied from it.
  const loyaltyEntryOpen = showLoyaltyRedeem && loyaltyStartEligible

  // T14: the points the cashier typed ABOVE the balance of the customer.
  // They are no redemption: the parent is told that nothing is redeemed, so
  // that number never reaches the applied points, the payable or a terminal.
  // The field keeps them as they were typed, under the sentence that refuses
  // them, where it used to turn them into the balance in silence.
  const [overBalanceDraft, setOverBalanceDraft] = useState<string | null>(null)
  // The draft belongs to one customer with one balance, one program and one
  // opening of the form, in the sale it was typed in. A change of any of them
  // drops it during that very render, so an old draft is committed nowhere:
  // it never shows again when the dialog closes and reopens, when the sale
  // comes back from a return, or under another customer.
  const loyaltyDraftScope = [
    selectedCustomer?.id, loyaltyBalance, loyaltyProgram?.id, isOpen, loyaltyEntryOpen,
  ].join(':')
  const [keptDraftScope, setKeptDraftScope] = useState(loyaltyDraftScope)
  if (keptDraftScope !== loyaltyDraftScope) {
    setKeptDraftScope(loyaltyDraftScope)
    setOverBalanceDraft(null)
  }
  const loyaltyBalanceErrorId = useId()
  // The refusal is read at every render against the balance the customer has
  // NOW, from the draft or else from the points the parent holds. It does not
  // depend on whether a new redemption could be started: points that were
  // applied and went over the balance are refused until they are cleared or
  // corrected, whatever the balance is now.
  const loyaltyEntryText = overBalanceDraft ?? loyaltyPointsToRedeem
  const loyaltyEntryOverBalance = loyaltyInSale && (parseInt(loyaltyEntryText) || 0) > loyaltyBalance

  // Station 3.4, fix round 7 (Codex P2 #2): the gift card pre-fills the
  // amount of its tender with the balance of the card, or with what is
  // still due for that tender. The other tenders of the sale are already
  // paid, so they are not due any more: the card never carries more than
  // what the sale still owes.
  //
  // The prefill happens once per card: the cashier may edit the amount
  // afterwards, and the prefill must not come back over the edit.
  const giftCardPrefillRef = useRef<string | null>(null)
  useEffect(() => {
    if (!giftCardInfo || giftCardInfo.status !== 'active') {
      giftCardPrefillRef.current = null
      return
    }
    const cardKey = `${giftCardInfo.id}:${giftCardInfo.currentBalance}`
    if (giftCardPrefillRef.current === cardKey) return
    giftCardPrefillRef.current = cardKey

    const balanceText = moneyText(giftCardInfo.currentBalance, currencyCode)
    const amountText = compareMoney(balanceText, activeRemainingText, currencyCode) < 0
      ? balanceText
      : activeRemainingText
    if (tenders.length > 0) {
      onTendersChange(
        tenders.map((tender, index) =>
          index === tenders.length - 1 ? { ...tender, amount: amountText } : tender,
        ),
      )
    }
    setAmountPaid(moneyText(amountText, currencyCode))
    // The prefill runs when the card of the cashier changes, not when the
    // amount of the tender changes: the edit of the cashier is never
    // overwritten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftCardInfo])

  // The caption of the exact quick amount is display-only: the button keeps its
  // "exact" identity in every language.
  const exactLabel = t('payment.exactAmount')

  // Smart quick amount buttons — suggest banknote combinations based on currency
  // The React compiler keeps this one cheap: it is computed on every render.
  // Station 2.7d: the tender suggestions of the drawer are written with the
  // grouping of the language of the screen, and they keep the precision of
  // their own value. Every amount is decimal text of the money module: the
  // notes are read as text, the rounding up to a multiple of a note happens in
  // the minor units of the currency, and the caption is written at the decimals
  // of the currency (three for KWD), so no float rounds an amount.
  const quickAmounts = (() => {
    const zero = roundMoney('0', currencyCode)
    // The suggestions are the notes the cashier may hand over for the tender
    // that is edited: what is still due for THAT tender (fix round 1, P3-1).
    // The total of the invoice is not what the cashier is asked for once the
    // store credit, the confirmed bill or an earlier tender took its share.
    const dueText = activeRemainingText
    const amounts: { id: string; label: string; value: string }[] = [
      { id: 'exact', label: exactLabel, value: dueText }
    ]
    if (paymentMethod === 'cash' && compareMoney(dueText, zero, currencyCode) > 0) {
      const captionLocale = intlLocaleOf(resolveLocale(registerLocale, null))
      // The notes of the currency of the company: the optional prop is only a
      // hint of the caller, and the screen formats every amount with the
      // currency of the company (fix round 1, P2-3).
      const notes = getCurrencyNotes(currency || currencyCode || DEFAULT_CURRENCY_CODE)
      const noteTexts = notes.map((note) => roundMoney(toAmountText(note), currencyCode))
      const dueMinor = toMinor(dueText, currencyCode)
      const seen = new Set<string>()
      const captionOf = (value: string) => displayMoney(value, currencyCode, { locale: captionLocale })
      // Find the smallest combination of notes >= the amount that is still due
      for (let i = noteTexts.length - 1; i >= 0; i--) {
        const note = noteTexts[i]
        if (compareMoney(note, dueText, currencyCode) <= 0) continue
        // Single note that covers the amount that is still due
        if (!seen.has(note)) {
          seen.add(note)
          amounts.push({ id: `note-${note}`, label: captionOf(note), value: note })
        }
      }
      // Round up to multiples of common notes
      for (let i = noteTexts.length - 1; i >= 0; i--) {
        const noteMinor = toMinor(noteTexts[i], currencyCode)
        if (noteMinor <= BigInt(0)) continue
        const roundedMinor = ((dueMinor + noteMinor - BigInt(1)) / noteMinor) * noteMinor
        const rounded = fromMinor(roundedMinor, currencyCode)
        if (compareMoney(rounded, dueText, currencyCode) > 0 && !seen.has(rounded)) {
          seen.add(rounded)
          amounts.push({ id: `rounded-${rounded}`, label: captionOf(rounded), value: rounded })
        }
      }
      // Sort suggestions by value
      amounts.sort((a, b) => compareMoney(a.value, b.value, currencyCode))
      // Keep Exact first, then lowest suggestions
      const exact = amounts.splice(amounts.findIndex(a => a.id === 'exact'), 1)
      amounts.unshift(...exact)
    }
    return amounts.slice(0, 5)
  })()

  // Station 3.4: the list of tenders. A tender can be added and removed before
  // the sale is confirmed, and the list keeps its order.
  const addTender = () => {
    if (tenders.length >= 10) return
    const method =
      paymentMethodButtons.find((pm) => pm.isDefault)?.paymentMethod ??
      paymentMethodButtons[0]?.paymentMethod ??
      'cash'
    // Station QA: the new tender takes what is still due on the WHOLE list,
    // the last line included. `activeRemainingText` leaves the last line out
    // so that line can be edited, which made a new tender repeat the amount
    // of the line before it. `balanceDueText` counts every tender and the
    // store credit and never goes below zero, so a sale that is already
    // covered starts its new tender at zero.
    const amount = balanceDueText
    // The identity of the tender is the first free number: it is stable and
    // it never repeats, so a tender can be removed by it.
    const used = new Set(tenders.map((tender) => tender.id))
    let index = tenders.length
    while (used.has(`tender-${index}`)) index++
    const tender: PosTender = {
      id: `tender-${index}`,
      method,
      amount,
    }
    onTendersChange([...tenders, tender])
    setPaymentMethod(method)
    setAmountPaid(amount)
  }

  const ui = useTranslations('ui')
  const contentRef = useRef<HTMLDivElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  // The field React focused with its own autoFocus, kept for the effect below.
  const keptFocusRef = useRef<HTMLElement | null>(null)
  // While this is on, ui-sdk is told to leave the focus alone: it selects the
  // text of the field it focuses, which would replace a number the cashier
  // already has (fix round 2, P2-4).
  const [preserveInitialFocus, setPreserveInitialFocus] = useState(false)

  // The element the checkout was opened from is read BEFORE React runs the
  // autoFocus of a child (fix round 2, P2-4). ui-sdk returns the focus to its
  // own trigger when a popup closes, and this dialog is controlled and has no
  // trigger of its own: without this the focus fell back to the body and the
  // cashier lost the place in the cart.
  useInsertionEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      // The content of a shut dialog is not in the document yet, so the
      // document of the page is the one that is read.
      const content = contentRef.current
      const doc = content?.ownerDocument ?? document
      const active = doc.activeElement
      openerRef.current =
        active instanceof HTMLElement && active !== doc.body && !content?.contains(active)
          ? active
          : null
    }
    wasOpenRef.current = isOpen
  }, [isOpen])

  // The ref of the content is a callback so that it can read the focus BEFORE
  // ui-sdk runs its own step of the initial focus: React focuses a child with
  // autoFocus during the commit, and the ref of the content is attached after
  // its children. A field that already has the focus keeps it and its caret,
  // because ui-sdk selects the text of the field it focuses and the next
  // keystroke — the first digits a fast barcode scanner sends — would replace
  // a number the cashier already has (fix round 2, P2-4).
  const setContentRef = useCallback(
    (el: HTMLDivElement | null) => {
      contentRef.current = el
      if (!el || !isOpen) return
      const active = el.ownerDocument.activeElement
      if (
        active instanceof HTMLElement &&
        active !== el &&
        active !== closeButtonRef.current &&
        el.contains(active)
      ) {
        keptFocusRef.current = active
        setPreserveInitialFocus(true)
      }
    },
    [isOpen],
  )

  // Nothing is kept once the checkout is shut.
  useEffect(() => {
    if (isOpen) return
    keptFocusRef.current = null
    setPreserveInitialFocus(false)
  }, [isOpen])

  // ui-sdk was told to leave the focus alone; when the field lost it anyway
  // (a browser that drops the focus while a popup is being shown) it is given
  // back WITHOUT selecting its text.
  useEffect(() => {
    if (!isOpen || !preserveInitialFocus) return
    const content = contentRef.current
    if (!content) return
    const active = content.ownerDocument.activeElement
    if (active instanceof HTMLElement && active !== content && content.contains(active)) return
    const kept = keptFocusRef.current
    const target =
      kept && kept.isConnected && content.contains(kept)
        ? kept
        : (closeButtonRef.current ?? content)
    target.focus({ preventScroll: true })
  }, [isOpen, preserveInitialFocus])

  // A field React focused with its own autoFocus (the number of a gift card)
  // keeps the focus and its caret; otherwise the dialog opens on its close
  // button.
  const resolveInitialFocus = useCallback((): HTMLElement | undefined => {
    const content = contentRef.current
    if (!content) return undefined
    const active = content.ownerDocument.activeElement
    if (
      active instanceof HTMLElement &&
      active !== content &&
      active !== closeButtonRef.current &&
      content.contains(active)
    ) {
      return active
    }
    return closeButtonRef.current ?? content
  }, [])

  const resolveFinalFocus = useCallback((): HTMLElement | undefined => {
    const opener = openerRef.current
    return opener && opener.isConnected ? opener : undefined
  }, [])

  const removeTender = (id: string) => {
    // The sale always keeps one tender: a sale without a tender has nothing
    // to pay with.
    if (tenders.length <= 1) return
    const remaining = tenders.filter((tender) => tender.id !== id)
    onTendersChange(remaining)
    const last = remaining[remaining.length - 1]
    if (last) {
      setPaymentMethod(last.method)
      setAmountPaid(last.amount)
    }
  }

  const footer = (
    <div className="flex flex-wrap gap-3">
      {deliveryNotConfirmed && (
        <p
          role="alert"
          data-testid="delivery-not-confirmed"
          className="w-full rounded border border-pp-danger/40 bg-pp-danger-soft p-2 text-sm text-pp-danger"
        >
          {tErrors(ERROR_MESSAGE_KEYS.DELIVERY_NOT_CONFIRMED)}
        </p>
      )}
      {splitOrderId&&!isReturnMode&&!processing&&<BillSplitPanel orderId={splitOrderId} currency={currencyCode}
        minRedemptionPoints={loyaltyProgram?.minRedemptionPoints}/>}
      <Button
        type="button"
        onClick={onClose}
        disabled={processing}
        className={cn(BUTTON_BASE, 'h-auto min-h-[44px] min-w-[44px] xl:min-h-0 flex-1 px-3 py-3.5 border-2 border-pp-border bg-transparent text-pp-fg-soft rounded-md shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2')}
      >
        {t('payment.cancel')}
      </Button>
      <Button
        type="button"
        data-testid="pos-submit" onClick={onCompleteSale}
        disabled={
          processing ||
          deliveryNotConfirmed ||
          // A redemption the server would refuse never leaves the screen.
          (!isReturnMode && !!redemptionIssue) ||
          // T14: points above the balance of the customer never leave it either.
          (!isReturnMode && loyaltyEntryOverBalance) ||
          // The excess of a deposit that covers the whole bill is chosen
          // before the sale is confirmed.
          needsExcessChoice ||
          (isReturnMode && refundMethod === 'credit' && !selectedCustomer) ||
          (!isReturnMode && hasOnAccountTender && !selectedCustomer) ||
          (!isReturnMode && paymentMethod === 'credit' && !selectedCustomer) ||
          (!isReturnMode && paymentMethod === 'gift_card' && (!giftCardInfo || giftCardInfo.status !== 'active')) ||
          // Station 3.4: the sale is confirmed when nothing remains due. A
          // sale that is put on the account of a customer may keep a
          // balance: the customer owes it.
          (!isReturnMode && !hasOnAccountTender && compareMoney(balanceDueText, zeroText, currencyCode) > 0) ||
          // Station 3.4 (decision D3): the split of the refund has to add
          // up to the amount of the refund.
          (isReturnMode && refundMethod !== 'credit' && refundTenderChannels.length > 0 && !refundSplitValid)
        }
        className={`min-w-[44px] min-h-[44px] flex-1 py-3.5 text-pp-primary-fg rounded-md font-bold shadow-pp-lg transition-all disabled:opacity-50 ${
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
      </Button>
    </div>
  )

  return (
    <Dialog
      open={isOpen}
      modal
      closeOnOutsidePress={false}
      onOpenChange={(nextOpen, details) => {
        if (nextOpen) return
        // The back gesture of a phone never dismisses the checkout.
        if (details.reason === 'swipe' || details.reason === 'back') {
          details.cancel()
          return
        }
        // A sale or a refund in flight is never dismissed (fix round 2, P2-4):
        // the close is cancelled INSIDE ui-sdk, so the dialog really stays
        // open instead of being reopened by a caller that refused to close it.
        if (processing) {
          details.cancel()
          return
        }
        onClose()
      }}
    >
      <DialogBackdrop className="bg-[var(--pp-overlay)] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
      <DialogContent
        ref={setContentRef}
        initialFocus={preserveInitialFocus ? 'none' : resolveInitialFocus}
        finalFocus={resolveFinalFocus}
        className="fixed inset-0 z-50 m-auto h-fit max-h-[90dvh] w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-lg flex flex-col gap-0 overflow-hidden rounded-pp-md border-0 bg-pp-surface p-0 text-pp-fg shadow-pp-md transition-all duration-200 data-starting-style:opacity-0 data-starting-style:translate-y-4 data-ending-style:opacity-0 data-ending-style:translate-y-4"
      >
        <div className="flex flex-shrink-0 items-center justify-between border-b border-pp-border px-4 py-3">
          <DialogTitle className="m-0 pe-10 text-base font-semibold text-pp-fg">
            {isReturnMode ? t('payment.refundTitle') : t('payment.title')}
          </DialogTitle>
          {!processing && (
            <DialogClose
              ref={closeButtonRef}
              aria-label={ui('dialog.closeDialog')}
              className="absolute top-2 end-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-pp-sm border-0 bg-transparent p-1 text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg xl:min-h-8 xl:min-w-8"
            >
              <X size={18} className="size-[18px]" aria-hidden="true" />
            </DialogClose>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm text-pp-fg-soft">
      <div className="min-w-0 space-y-5">
        {excessControl && <div className="min-w-0 max-w-full">{excessControl}</div>}
        <OfflineStatus locale={registerLocale}/>
        <a href="/pos/register" className="inline-flex items-center min-h-[44px] min-w-[44px] text-xs">{t('queueAccess')}</a>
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
            {displayMoney(isReturnMode ? Math.abs(total) : payableTotalText, currencyCode, { symbol: true, locale: moneyLocale })}
          </p>
          {!isReturnMode && confirmedDeliveryFee && compareMoney(confirmedDeliveryFee,'0',currencyCode)>0 && (
            <p className="text-sm">
              {t('service.deliveryFee')} <bdi>{displayMoney(confirmedDeliveryFee,currencyCode,{symbol:true,locale:moneyLocale})}</bdi>
            </p>
          )}
          {!isReturnMode && <ServiceChargeRow view={restaurantServiceCharge} className="text-sm" />}
        </div>

        {/* Station 3.4 (decision D4): the money that is paid back for this
            return, and the part of the return that is not money: it reduces
            what the customer still owes, or it goes to the store credit of
            the customer. */}
        {isReturnMode && (
          <div className="rounded-2xl border-2 border-pp-border p-4 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-pp-fg-soft">{t('payment.refundMoneyPart')}</span>
              <span className="text-sm font-semibold text-pp-fg">
                {displayMoney(refundMoneyText, currencyCode, { symbol: true, locale: moneyLocale })}
              </span>
            </div>
            {compareMoney(refundReceivableText, zeroText, currencyCode) > 0 && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-pp-fg-soft">{t('payment.refundReceivablePart')}</span>
                <span className="text-sm font-semibold text-pp-fg">
                  {displayMoney(refundReceivableText, currencyCode, { symbol: true, locale: moneyLocale })}
                </span>
              </div>
            )}
            {compareMoney(refundStoreCreditText, zeroText, currencyCode) > 0 && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-pp-fg-soft">{t('payment.refundStoreCreditPart')}</span>
                <span className="text-sm font-semibold text-pp-fg">
                  {displayMoney(refundStoreCreditText, currencyCode, { symbol: true, locale: moneyLocale })}
                </span>
              </div>
            )}
            {compareMoney(depositRefundText, zeroText, currencyCode) > 0 && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-pp-fg-soft">{t('payment.depositRefundPart')}</span>
                <span className="text-sm font-semibold text-pp-fg">
                  {displayMoney(depositRefundText, currencyCode, { symbol: true, locale: moneyLocale })}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Refund Method */}
        {isReturnMode && (
          <div>
            <label className="block text-sm font-semibold text-pp-fg-soft mb-3">
              {t('payment.refundMethod')}
            </label>
            {refundTenderChannels.length > 0 && (
              <p className="mb-3 text-sm text-pp-fg-muted">{t('payment.refundPaidTenderOnly')}</p>
            )}
            <div className={`grid gap-3 ${refundMethods.length <= 3 ? 'grid-cols-3' : 'grid-cols-4'}`}>
              {refundMethods.map(methodId => {
                const Icon = PAYMENT_METHOD_ICONS[methodId] || Banknote
                const isCredit = methodId === 'credit'
                const disabled = isCredit
                  ? !selectedCustomer
                  : refundTenderChannels.length > 0 && !paidRefundMethods.has(methodId)
                const selected = !disabled && refundMethod === methodId
                return (
                  <Button
                    key={methodId}
                    type="button"
                    onClick={() => setRefundMethod(methodId)}
                    disabled={disabled}
                    className={`min-w-[44px] min-h-[44px] flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
                      selected
                        ? 'border-pp-primary bg-pp-info-soft'
                        : 'border-pp-border bg-transparent hover:border-pp-border'
                    } ${disabled ? 'opacity-50' : ''}`}
                  >
                    <span className="flex flex-col items-center gap-2">
                      <Icon size={24} className={selected ? 'text-pp-primary' : 'text-pp-fg-muted'} aria-hidden="true" />
                      <span className={`text-sm font-medium ${selected ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                        {tenderLabel(methodId)}
                      </span>
                    </span>
                  </Button>
                )
              })}
            </div>
          </div>
        )}

        {/* Station 3.4 (decision D3): the split of the refund. Every tender
            of the original sale that can still be refunded has a share, and
            the cashier may edit it. */}
        {isReturnMode && refundMethod !== 'credit' && refundTenderChannels.length > 0 && (
          <div>
            <label className="block text-sm font-semibold text-pp-fg-soft mb-3">
              {t('payment.refundSplitTitle')}
            </label>
            <div className="space-y-3">
              {refundTenderChannels.map((tender) => {
                const Icon = PAYMENT_METHOD_ICONS[tender.method] || Banknote
                const share = refundSplit.find((row) => row.method === tender.method)
                return (
                  <Field
                    key={tender.method}
                    name={`refund-${tender.method}`}
                    className="flex flex-col gap-2 rounded-2xl border-2 border-pp-border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-2">
                      <Icon size={20} className="text-pp-fg-muted" aria-hidden="true" />
                      <FieldLabel className="text-sm font-medium text-pp-fg">
                        {tenderLabel(tender.method)}
                      </FieldLabel>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <FieldDescription className="text-xs text-pp-fg-muted">
                        {t('payment.refundableAmount')}: {displayMoney(tender.refundable, currencyCode, { symbol: true, locale: moneyLocale })}
                      </FieldDescription>
                      <Input
                        type="number"
                        min={0}
                        step={moneyInputStep(currencyCode)}
                        value={share?.amount ?? ''}
                        onChange={(e) => {
                          const next = refundTenderChannels.map((row) => ({
                            method: row.method,
                            amount: row.method === tender.method
                              ? e.target.value
                              : refundSplit.find((s) => s.method === row.method)?.amount ?? '',
                          }))
                          onRefundSplitChange(next)
                        }}
                        aria-label={tenderLabel(tender.method)}
                        className={cn(INPUT_BASE, 'h-8 w-32 px-2.5 py-1 min-h-[44px] min-w-[44px] xl:min-h-0')}
                      />
                    </div>
                  </Field>
                )
              })}
            </div>
            {!refundSplitValid && (
              <p className="mt-2 text-sm text-pp-danger">
                {refundSplitOverCap ? t('payment.refundSplitOverCap') : t('payment.refundSplitMismatch')}
              </p>
            )}
          </div>
        )}
        {/* Loyalty Points Redemption */}
        {loyaltyPanelShown && (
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
            {loyaltyEntryOpen ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Input
                    type="number"
                    min={0}
                    max={selectedCustomer.loyaltyPoints}
                    value={loyaltyEntryText}
                    onChange={(e) => {
                      // T14: points above the balance stay in the draft of this
                      // field. The parent is told that nothing is redeemed, and
                      // only when it held something: on the POS page every call
                      // also drops the choice the cashier made for the excess of
                      // a deposit.
                      const typed = e.target.value
                      const points = parseInt(typed) || 0
                      if (points > loyaltyBalance) {
                        setOverBalanceDraft(typed)
                        if (loyaltyPointsToRedeem !== '') setLoyaltyPointsToRedeem('')
                        return
                      }
                      setOverBalanceDraft(null)
                      setLoyaltyPointsToRedeem(points > 0 ? String(points) : '')
                    }}
                    aria-invalid={loyaltyEntryOverBalance || undefined}
                    aria-describedby={loyaltyEntryOverBalance ? loyaltyBalanceErrorId : undefined}
                    placeholder={t('payment.pointsToRedeem')}
                    className={cn(INPUT_BASE, 'h-8 flex-1 px-2.5 py-1 min-h-[44px] min-w-[44px] xl:min-h-0')}
                  />
                  <Button
                    type="button"
                    disabled={loyaltyEntryOverBalance}
                    onClick={() => {
                      // The redemption is refused with a sentence of its own: the
                      // points are never applied and the tip is never reduced to
                      // pay for a redemption the server would refuse.
                      if (redemptionIssue) {
                        return
                      }
                      const pts = parseInt(loyaltyPointsToRedeem) || 0
                      const valueText = redemptionValue(pts, String(tierRedeemRate), loyaltyProgram.conversionFactor, currencyCode)
                      setShowLoyaltyRedeem(false)
                      const newTotalRaw = addMoney(
                        subMoney(toAmountText(total), valueText, currencyCode),
                        toAmountText(tipAmount || 0),
                        currencyCode,
                      )
                      const newTotalText = compareMoney(newTotalRaw, '0', currencyCode) < 0
                        ? roundMoney('0', currencyCode)
                        : newTotalRaw
                      const remainingRaw = subMoney(subMoney(newTotalText, appliedDeposit, currencyCode), creditUsedText, currencyCode)
                      setAmountPaid(compareMoney(remainingRaw, zeroText, currencyCode) < 0 ? zeroText : remainingRaw)
                    }}
                    className="min-w-[44px] min-h-[44px] px-4 py-2 bg-pp-accent text-pp-primary-fg rounded-md font-medium hover:bg-pp-accent active:bg-pp-accent text-sm disabled:opacity-50"
                  >
                    {t('payment.apply')}
                  </Button>
                </div>
                {loyaltyRedeemPoints > 0 && (
                  <p className="text-xs text-pp-accent">
                    {t('payment.discountValue', {
                      currency: getCurrencySymbol(currencyCode, moneyLocale),
                      amount: displayMoney(loyaltyRedeemValueCalc, currencyCode),
                    })}
                  </p>
                )}
                <Button
                  type="button"
                  onClick={() => { setLoyaltyPointsToRedeem(''); setShowLoyaltyRedeem(false) }}
                  className="min-w-[44px] min-h-[44px] text-xs text-pp-fg-muted hover:text-pp-fg-soft"
                >
                  {t('payment.cancel')}
                </Button>
              </div>
            ) : (
              <div className="flex gap-2">
                {/* T14: no new redemption is started while the balance of the
                    customer is under the minimum of the program. The points
                    that are held are still cleared here. */}
                {loyaltyStartEligible && (
                  <Button
                    type="button"
                    onClick={() => setShowLoyaltyRedeem(true)}
                    className="min-w-[44px] min-h-[44px] flex-1 py-2 bg-pp-accent text-pp-primary-fg rounded-md font-medium hover:bg-pp-accent active:bg-pp-accent"
                  >
                    {t('payment.redeemPoints')}
                  </Button>
                )}
                {loyaltyRedeemPoints > 0 && (
                  <Button
                    type="button"
                    onClick={() => {
                      setLoyaltyPointsToRedeem('')
                      const clearedRaw = addMoney(toAmountText(total), toAmountText(tipAmount || 0), currencyCode)
                      const clearedText = compareMoney(clearedRaw, '0', currencyCode) < 0
                        ? roundMoney('0', currencyCode)
                        : clearedRaw
                      // The money of the deposit of the appointment and the store
                      // credit of the customer are not paid at the till: what is
                      // still due is what is left of the total once both are
                      // taken off it, exactly like the button that applies the
                      // points.
                      const remainingRaw = subMoney(
                        subMoney(clearedText, appliedDeposit, currencyCode), creditUsedText, currencyCode)
                      setAmountPaid(compareMoney(remainingRaw, zeroText, currencyCode) < 0 ? zeroText : remainingRaw)
                    }}
                    className="min-w-[44px] min-h-[44px] px-4 py-2 bg-pp-surface-3 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 active:bg-pp-surface-3"
                  >
                    {t('payment.clear')}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* The refusal of a redemption: the points are not applied and the sale is not sent. */}
        {!isReturnMode && redemptionIssue && (
          <p role="alert" className="text-sm text-pp-danger">{loyaltyRefusalMessage(redemptionIssue)}</p>
        )}
        {/* T14: the refusal of points above the balance of the customer, typed or
            applied. Nothing more is applied, and the sale is not sent while the
            parent still holds them. */}
        {loyaltyEntryOverBalance && (
          <p id={loyaltyBalanceErrorId} role="alert" className="text-sm text-pp-danger">{t('payment.loyaltyError')}</p>
        )}

        {/* Customer Credit */}
        {!isReturnMode && selectedCustomer && customerCredit > 0 && (
          <div className="bg-pp-success-soft border-2 border-pp-success rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Wallet className="text-pp-success" size={20} aria-hidden="true" />
                <span className="font-medium text-pp-success">{t('payment.customerCredit')}</span>
              </div>
              <span className="text-lg font-bold text-pp-success">{displayMoney(customerCredit, currencyCode, { symbol: true, locale: moneyLocale })}</span>
            </div>
            <div className="flex gap-2">
              <Button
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
                className="min-w-[44px] min-h-[44px] flex-1 py-2 bg-pp-success text-pp-primary-fg rounded-md font-medium hover:bg-pp-success active:bg-pp-success"
              >
                {t('payment.useCredit')}
              </Button>
              {compareMoney(creditUsedText, zeroText, currencyCode) > 0 && (
                <Button
                  type="button"
                  onClick={() => {
                    setCreditAmount('')
                    setAmountPaid(payableTotalText)
                  }}
                  className="min-w-[44px] min-h-[44px] px-4 py-2 bg-pp-surface-3 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 active:bg-pp-surface-3"
                >
                  {t('payment.clear')}
                </Button>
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
            <div className={`grid gap-3 ${paymentMethodButtons.length <= 3 ? 'grid-cols-3' : paymentMethodButtons.length <= 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {paymentMethodButtons.map((pm) => {
                const Icon = PAYMENT_METHOD_ICONS[pm.paymentMethod] || Banknote
                return (
                  <Button
                    key={pm.paymentMethod}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(pm.paymentMethod)
                      if (pm.paymentMethod === 'credit') {
                        // The part of the sale that goes on the account of the
                        // customer is what is still due.
                        setAmountPaid(activeRemainingText)
                      } else if (
                        pm.paymentMethod !== 'cash' &&
                        compareMoney(cashCardPaidText, activeRemainingText, currencyCode) > 0
                      ) {
                        // Only the cash may be handed over too much.
                        setAmountPaid(activeRemainingText)
                      }
                    }}
                    className={`min-w-[44px] min-h-[44px] flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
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
                  </Button>
                )
              })}
            </div>
          </div>
        )}

        {/* The tenders of the sale (station 3.4) */}
        {!isReturnMode && (
          <div>
            <label className="block text-sm font-semibold text-pp-fg-soft mb-3">
              {t('payment.tenders')}
            </label>
            <ul className="space-y-2">
              {tenders.map((tender) => {
                const Icon = PAYMENT_METHOD_ICONS[tender.method] || Banknote
                const isActive = activeTender?.id === tender.id
                return (
                  <li
                    key={tender.id}
                    className={`flex items-center gap-3 rounded-xl border-2 p-3 ${
                      isActive ? 'border-pp-primary bg-pp-info-soft' : 'border-pp-border bg-pp-surface-2'
                    }`}
                  >
                    <Icon
                      size={18}
                      className={isActive ? 'text-pp-primary' : 'text-pp-fg-muted'}
                      aria-hidden="true"
                    />
                    <span className={`text-sm font-medium ${isActive ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                      {tenderLabel(tender.method)}
                    </span>
                    <span className="ms-auto flex items-baseline gap-1 text-sm font-bold text-pp-fg">
                      <span className="text-[10px] font-normal text-pp-fg-muted">{getCurrencySymbol(currencyCode, moneyLocale)}</span>
                      <span>{displayMoney(tender.amount, currencyCode)}</span>
                    </span>
                    <Button
                      type="button"
                      onClick={() => removeTender(tender.id)}
                      disabled={tenders.length <= 1}
                      // The control names the tender it removes: every row of
                      // the list carries its own tender.
                      aria-label={t('payment.removeTenderNamed', { method: tenderLabel(tender.method) })}
                      title={t('payment.removeTender')}
                      className={cn(BUTTON_BASE, 'h-8 w-8 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger active:bg-pp-surface-3 disabled:opacity-40')}
                    >
                      <X size={16} aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
            </ul>

            <Button
              type="button"
              onClick={addTender}
              disabled={tenders.length >= 10}
              className={cn(BUTTON_BASE, 'mt-3 w-full h-8 px-3 py-1.5 gap-2 min-h-[44px] min-w-[44px] xl:min-h-0 border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm hover:bg-pp-surface-2 active:bg-pp-surface-3 active:border-pp-fg-soft')}
            >
              <Plus size={16} aria-hidden="true" />
              {t('payment.addTender')}
            </Button>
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
                value={giftCardNumber}
                onChange={(e) => setGiftCardNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') onLookupGiftCard() }}
                placeholder={t('payment.giftCardNumberPlaceholder')}
                className={cn(INPUT_BASE, 'h-8 flex-1 px-2.5 py-1 min-h-[44px] min-w-[44px] xl:min-h-0')}
                autoFocus
              />
              <Button
                type="button"
                onClick={onLookupGiftCard}
                disabled={giftCardLookupLoading || !giftCardNumber.trim()}
                aria-label={t('payment.lookUpGiftCard')}
                title={t('payment.lookUpGiftCard')}
                className="min-h-[44px] min-w-[44px] px-4 py-2 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning active:bg-pp-warning disabled:opacity-50"
              >
                {giftCardLookupLoading ? <Loader2 className="animate-spin" size={18} aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}
              </Button>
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
                        {displayMoney(giftCardInfo.currentBalance, currencyCode, { symbol: true, locale: moneyLocale })}
                      </p>
                    </div>
                    {compareMoney(toAmountText(giftCardInfo.currentBalance), remainingAfterCreditText, currencyCode) < 0 && (
                      <p className="text-xs text-pp-warning mt-2 text-center">
                        {t('payment.cardBalanceLessThanTotal', {
                          currency: getCurrencySymbol(currencyCode, moneyLocale),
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
              step={moneyInputStep(currencyCode)}
              min={0}
              value={amountPaid}
              onChange={(e) => {
                const parsedText = parseInputMoneyText(e.target.value, currencyCode)
                const nonNegativeText = compareMoney(parsedText, zeroText, currencyCode) < 0
                  ? zeroText
                  : parsedText
                const clampedText = paymentMethod !== 'cash' && compareMoney(nonNegativeText, activeRemainingText, currencyCode) > 0
                  ? activeRemainingText
                  : nonNegativeText
                setAmountPaid(moneyText(clampedText, currencyCode))
              }}
              className={cn(INPUT_BASE, 'h-9 px-3 py-1.5 min-h-[44px] min-w-[44px] xl:min-h-0 text-xl sm:text-xl font-bold')}
            />
            <div className="flex flex-wrap gap-2 mt-3">
              {quickAmounts.map((qa) => (
                <Button
                  key={qa.id}
                  type="button"
                  onClick={() => setAmountPaid(moneyText(qa.value, currencyCode))}
                  className={cn(BUTTON_BASE, 'h-auto px-4 py-2 gap-1.5 min-h-[44px] min-w-[44px] shrink-0 bg-pp-surface-2 text-pp-fg-soft shadow-sm hover:bg-pp-surface-3 active:bg-pp-surface-3 active:brightness-90')}
                >
                  {qa.label}
                </Button>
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
                    currency: getCurrencySymbol(currencyCode, moneyLocale),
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
            <p className="text-4xl font-black text-pp-success mt-1">{displayMoney(changeText, currencyCode, { symbol: true, locale: moneyLocale })}</p>
          </div>
        )}

        {/* Balance Due */}
        {!isReturnMode && compareMoney(balanceDueText, zeroText, currencyCode) > 0 && (
          <div className="bg-pp-warning-soft border-2 border-pp-warning rounded-2xl p-4 text-center">
            <p className="text-sm text-pp-warning font-medium">{t('payment.balanceDue')}</p>
            <p className="text-2xl font-bold text-pp-warning">{displayMoney(balanceDueText, currencyCode, { symbol: true, locale: moneyLocale })}</p>
          </div>
        )}
      </div>
        </div>
        <div className="flex-shrink-0 rounded-b-pp-md border-t border-pp-border bg-pp-surface-2 px-4 py-3">
          {footer}
        </div>
      </DialogContent>
    </Dialog>
  )
}
