'use client'

import { TerminalAttemptDialog, legReference, needsTerminalProtection } from '@/components/pos/TerminalAttemptDialog'
import { protectedTerminalCheckout, releasableAttempt } from '@/lib/pos/checkout-intent'
import { redemptionRefusal, type RedemptionRefusal } from '@/components/pos/split-payment'

import { isKnet } from '@/lib/accounting/knet-method'
import { CancellationReasonModal } from '@/components/modals/CancellationReasonModal'
import { InstructionEditor } from '@/components/restaurant/InstructionEditor'
import { BookingDraft, type BookingPosDraft } from '@/components/pos/BookingDraft'
import { bookingApi, bookingRequest } from '@/components/appointments/booking-ui'
import { DepositExcess } from '@/components/pos/DepositExcess'
import type { ExcessMethod } from '@/lib/appointments/deposits/checkout-plan'
import { bookingDepositAmounts, canImportBookingDraft, prepareBookingImport } from '@/lib/pos/booking-import'
import { createInitialSaleState, defaultSalePaymentMethod, type SaleState } from '@/lib/pos/sale-state'
import { RunningBillsModal } from '@/components/pos/RunningBillsModal'
import { OrderDetailDrawer } from '@/components/restaurant/OrderDetailDrawer'
import { serviceChargeView } from '@/components/restaurant/ServiceChargeRow'
import { RemoveServiceChargeDialog, type ServiceChargeRemovalResult } from '@/components/restaurant/RemoveServiceChargeDialog'
import { Button as BillButton } from '@ui-sdk/react/button'
import { OpenOrdersDialog, openOrderControl } from '@/components/pos/OpenOrdersDialog'
import { canParkRegisterOrder, hasPendingRegisterOrderAttempt, isOpenRegisterOrder, type OpenRegisterOrder } from '@/lib/pos/restaurant-open-orders'
import { canCollectPaymentFor } from '@/lib/pos/collect-payment-policy'
import { adoptSplitReview, canPayRestaurant, recoverPaid, createRestaurantQueue, type ConfirmedBill, type ConfirmedLine, type FallbackWarning, type RestaurantVersion, type SplitVersionChange, type StationSummary } from '@/lib/pos/restaurant-queue'
import { createStationProgressRefreshGuard, deriveOrderStationProgress, hasVisibleStationProgress, type OrderStationProgress } from '@/lib/pos/kitchen-station-progress'
import { publicOrderNumber } from '@/lib/restaurant/customer-display/contracts'
import { Suspense, useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react'
import { CancelOutcomeContext } from '@/components/pos/BillSplitPanel'
import { displayMoney, moneyText, moneyNumber, toAmountText } from '@/lib/utils/money-values'
import {
  isRepresentableQuantity,
  parseQuantityMills,
  quantityMillsToNumber,
} from '@/lib/utils/quantity-values'
import { absMoney, addMoney, compareMoney, fromMinor, mulMoney, percentOf, roundMoney, subMoney, sumMoney, toMinor, type MoneyInput } from '@/lib/money'
import { discountableSubtotal, discountedLineTotals as discountedLineTotalsForCart } from '@/lib/pos/gift-discount'
import { redemptionValue } from '@/lib/loyalty/points'
import {
  cartPricesEqual,
  computePosTotal,
  computeWeightedLinePrice,
  normalizeCartPrice,
} from '@/lib/pos/cart-money'
import { addCartQuantity, assertScanEligibleForCart, isNonBasePackagingScan, normalizeCartQuantity, sumCartQuantities, type BarcodeScanLookupResult } from '@/lib/pos/cart-quantity'
import { isUomError } from '@/lib/uom/errors'
import { useRouter, useParams } from 'next/navigation'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { Clock, Loader2 } from 'lucide-react'
import { CustomerFormModal, VehicleModal } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { DEFAULT_CURRENCY_CODE, getCurrencySymbol } from '@/lib/money/currencies'
import {
  ShiftOpenModal,
  ShiftCloseModal,
  DiscountModal,
  ProductGrid,
  CartPanel,
  POSPaymentModal,
  HeldSalesModal,
  ReturnLookupModal,
  VehicleMismatchDialog,
  SaleSuccessModal,
  PendingAttemptDialog,
} from '@/components/pos'
import { isShiftRefusalCode, readRefusalCode } from '@/lib/pos/refusal'
import { hasSaleRefusalMessage, reloadsBookingDepositDraft, saleRefusalAnswer } from '@/lib/pos/sale-refusal'
import { isKnetBankAccountRefusal, isStaffProfileMissingRefusal, namedPaymentRefusal } from '@/lib/pos/payment-refusal'
import type { DeliveryConfirmBody } from '@/components/pos/DeliveryQuote'
import { WeightInputModal } from '@/components/pos/WeightInputModal'
import { SerialPickerModal } from '@/components/pos/SerialPickerModal'
import { ModifierPickerModal } from '@/components/pos/ModifierPickerModal'
import { RegisterFrame, RegisterLayout } from '@/components/pos/RegisterLayout'
import type {
  Item,
  Category,
  CartItem,
  Customer,
  Vehicle,
  VehicleMake,
  HeldSale,
  SaleForReturn,
  ActiveShift,
  TenantInfo,
  LoyaltyProgram,
  PaymentMethodConfig,
  RestaurantTable,
  SelectedModifier,
  GiftCardInfo,
  PosTender,
  RefundableTender,
  ReturnLineData,
  ReturnSaleData,
  PerformerShare,
  StaffOption,
} from '@/components/pos/types'
import { toast } from '@/components/ui/toast'
import { LoadingSpinner } from '@/components/ui/loading-spinner'
import { useUnsavedChangesWarning } from '@/hooks/useUnsavedChangesWarning'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useMyScope } from '@/hooks/useMyScope'
import { useDebouncedValue } from '@/hooks/useDebounce'
import { POSPAY_PHASE2_ENABLED } from '@/lib/navigation/product-theme'
import { useCurrency } from '@/hooks/useCurrency'
import { calculateItemTaxForCurrency, aggregateTaxBreakdownForCurrency, type ResolvedTaxTemplate, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import { POS_ITEMS_LIMIT } from '@/components/pos/types'
import { computeReturnRefundPlan, computeStoreCreditRefundPlan, splitRefundByTender, type ReturnRefundBasis } from '@/lib/sales/tenders'
import { isRefundMethod } from '@/lib/sales/refund-methods'
import { depositReturnShareMinor } from '@/lib/appointments/deposits/return-share'
import { depositExcessChoices } from '@/lib/appointments/deposits/excess-choices'
import {fraction} from '@/lib/pos/restaurant-bill-split'
import {computeSplitReturn,remainingShare} from '@/lib/sales/split-return'
import { computeReturnAmount, computeRemainingReturnQuantities } from '@/lib/sales/return-amount'
import type { ReturnAmount } from '@/lib/sales/return-amount'
// Station 3.4 (loyalty returns): the screen of the return computes the
// proportion of the money of a return of a sale that redeemed points with
// the same functions the server runs, so the two never disagree.
import { lineTotalOf, loyaltyReturnBasis, loyaltyReturnMoney, returnedLineTotalOf } from '@/lib/sales/loyalty-return'
import type { LoyaltyReturnBasis } from '@/lib/sales/loyalty-return'
import { originalServiceChargeEvidence, serviceChargeEntitlementForReturn, sumPriorServiceReversals } from '@/lib/sales/service-charge-return'
import { includedDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { capReturnQuantity } from '@/lib/pos/return-cart'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { usePOSBusinessConfig } from '@/hooks/usePOSBusinessConfig'
import * as permissionHooks from '@/hooks/usePermission'
import { usePermission, useAllowedOrderTypes } from '@/hooks/usePermission'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useSession } from 'next-auth/react'
import {
  attemptMatchesCheckout,
  beginIntent,
  clearIntent,
  classifyResponse,
  getPendingAttempt,restaurantPayment,
  isDefinitivePriceRefusal,
  markAttemptUnknown,
  recordOutcome,
  restaurantCommandSucceeded,
  resolveSubmitAttempt,
  submitCheckout,
  type CheckoutAttempt,
  type CheckoutIntentKind,
  type CurrentCheckout,
} from '@/lib/pos/checkout-intent'
import { formatItemLabel } from '@/lib/utils/item-display'
import { PERFORMER_SHARE_TOTAL_BPS, performersSignature, validatePerformerShares } from '@/lib/sales/performers'
import { describePerformerError } from '@/lib/sales/performer-error'
import { recalledHoldAddBack } from '@/lib/pos/hold-stock'
import { printSavedReceipt } from '@/lib/print/saved-receipt'
import { CashierAutoPrint } from '@/components/restaurant/KitchenAutoPrintToggle'
import { KitchenPrintBaseline } from '@/components/restaurant/KitchenPrintBaseline'
import { creationEvent } from '@/hooks/useKitchenAutoPrint'
import { CashierBatches } from '@/components/restaurant/KitchenPrintActions'
import { checkoutRecovery } from '@/lib/pos/offline/queue'
import type { Prepared } from '@/lib/pos/offline/local'
import { PreparedRegister } from '@/components/pos/PreparedRegister'
import { OfflineReview } from '@/components/pos/OfflineReview'
import { OfflinePreparation } from '@/components/pos/OfflinePreparation'
import { useLocale, useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { checkoutStockMessage } from '@/lib/sales/checkout-stock-message'

/** The answer of a sale: the fields the POS needs after the write. */
type SaleResponse = {
  depositRefundDue?: boolean
  /** The money the salon still owes on the deposit of the sale. */
  depositRefundAmount?: string
  /** The money that is paid back now: a return of a deposit-funded sale pays
   * back only the part that no deposit funded. */
  refundAmount?: number
  /** The share of a return that went back to the deposit of the booking. */
  depositReturned?: number
  restaurantOrderUpdatedAt?: string
  id?: string
  invoiceNo?: string
  total?: string
  generatedGiftCards?: { cardNumber: string; balance: number }[]
}

// The receipt has its own tender names; an unknown method falls back to the raw
// code, exactly as the receipt does today.
/**
 * True when a tender carries money: an amount that was entered on it.
 *
 * A tender without an amount is a tender nobody has put money on yet, so the
 * default method of the POS profile may still be applied to it.
 */
function tenderCarriesAmount(amount: string | undefined): boolean {
  const text = (amount ?? '').trim()
  if (text === '') return false
  const value = Number(text)
  return Number.isFinite(value) && value > 0
}

/**
 * Reads the basis of the plan of the return that the server sends with the
 * sale (station 3.4, decision D4).
 *
 * The screen runs the same function over it as the server, so the money that
 * is paid back and the part of the return that reduces what the customer
 * still owes are the same numbers on both sides. A basis that does not hold
 * up is refused: the screen then falls back to what the cashier picks.
 */
function readRefundBasis(raw: unknown): ReturnRefundBasis | null {
  if (!raw || typeof raw !== 'object') return null
  const basis = raw as Partial<ReturnRefundBasis>
  if (!Array.isArray(basis.rows)) return null
  if (!Array.isArray(basis.refundedByMethod)) return null
  if (typeof basis.saleTotal !== 'string') return null
  if (typeof basis.creditedOverpayment !== 'string') return null
  if (typeof basis.receivableOutstanding !== 'string') return null

  const isMoneyRow = (row: unknown): row is { method: string; amount: string } =>
    typeof (row as { method?: unknown } | null)?.method === 'string' &&
    typeof (row as { amount?: unknown } | null)?.amount === 'string'

  if (!basis.rows.every(isMoneyRow)) return null
  if (!basis.refundedByMethod.every(isMoneyRow)) return null

  return {
    rows: basis.rows,
    saleTotal: basis.saleTotal,
    creditedOverpayment: basis.creditedOverpayment,
    refundedByMethod: basis.refundedByMethod,
    receivableOutstanding: basis.receivableOutstanding,
    headerPaymentMethod:
      typeof basis.headerPaymentMethod === 'string' ? basis.headerPaymentMethod : undefined,
    headerPaidAmount:
      typeof basis.headerPaidAmount === 'string' ? basis.headerPaidAmount : undefined,
    // The money of the sale that was paid before the tenders existed: it is
    // a tender of the sale, and the screen has to plan the return with it
    // exactly like the server does.
    legacyHeaderAmount:
      typeof basis.legacyHeaderAmount === 'string' ? basis.legacyHeaderAmount : undefined,
  }
}

/**
 * Reads the basis of the share of the return that goes back to the deposit
 * (station 4.11, Carbon round 4, finding 1).
 *
 * The share of a return is a share of the goods that came back SO FAR: the
 * screen needs the money the deposit applied before the returns took it back,
 * and the money the earlier returns took back. A basis that does not hold up
 * is refused: the screen then plans the return without a deposit share.
 */
function readDepositReturnBasis(raw: unknown): SaleState['depositReturnBasis'] {
  if (!raw || typeof raw !== 'object') return null
  const basis = raw as Partial<{ grossApplied: string; netApplied: string; priorUnapplied: string }>
  if (typeof basis.grossApplied !== 'string') return null
  if (typeof basis.netApplied !== 'string') return null
  if (typeof basis.priorUnapplied !== 'string') return null
  return {
    grossApplied: basis.grossApplied,
    netApplied: basis.netApplied,
    priorUnapplied: basis.priorUnapplied,
  }
}

/**
 * Reads the original sale of a return and the returns that were already
 * posted against it (station 3.4, decision D4).
 *
 * The screen computes the amount of the return with these rows, running the
 * same function the server runs, so the amount the screen shows and the
 * amount the server accepts are the same number. A sale that does not hold
 * up is refused: the screen then falls back to what the cashier picks.
 */
function readReturnSaleData(raw: unknown): ReturnSaleData | null {
  if (!raw || typeof raw !== 'object') return null
  const sale = raw as Partial<ReturnSaleData>
  if (typeof sale.total !== 'string') return null
  if (typeof sale.subtotal !== 'string') return null
  if (!Array.isArray(sale.items)) return null
  if (!Array.isArray(sale.returns)) return null

  const isLine = (line: unknown): line is ReturnLineData => {
    if (!line || typeof line !== 'object') return false
    const row = line as Partial<ReturnLineData>
    if (row.itemId !== null && typeof row.itemId !== 'string') return false
    return (
      typeof row.itemName === 'string' &&
      typeof row.unitPrice === 'string' &&
      typeof row.quantity === 'string' &&
      typeof row.total === 'string'
    )
  }

  if (!sale.items.every(isLine)) return null
  if (
    !sale.returns.every(
      (returned) =>
        typeof returned?.total === 'string' && Array.isArray(returned?.items) && returned.items.every(isLine),
    )
  ) {
    return null
  }

  return {
    splitRefundBasis:sale.splitRefundBasis,
    total: sale.total,
    // Station 5.2: the stored service of the original sale and its evidence.
    serviceAmount: typeof sale.serviceAmount === 'string' ? sale.serviceAmount : null,
    serviceBase: typeof sale.serviceBase === 'string' ? sale.serviceBase : null,
    serviceRateBps: typeof sale.serviceRateBps === 'number' ? sale.serviceRateBps : null,
    servicePolicyRevision: typeof sale.servicePolicyRevision === 'number' ? sale.servicePolicyRevision : null,
    serviceRemovalId: typeof sale.serviceRemovalId === 'string' ? sale.serviceRemovalId : null,
    subtotal: sale.subtotal,
    discountAmount: typeof sale.discountAmount === 'string' ? sale.discountAmount : null,
    // Station 3.4 (loyalty returns): the tip of the invoice and the points
    // it redeemed. The screen needs them to compute the amount of the return
    // the way the server computes it.
    tipAmount: typeof sale.tipAmount === 'string' ? sale.tipAmount : null,
    redeemedPoints: typeof sale.redeemedPoints === 'number' ? sale.redeemedPoints : 0,
    // Station 3.4 (loyalty returns): the delivery fee the original sale
    // charged. It is part of the base of the proportion, on both sides, so
    // the screen has to read it the way the server reads it: without it the
    // screen computes a different refund than the server accepts.
    deliveryFeeCharged: typeof sale.deliveryFeeCharged === 'string' ? sale.deliveryFeeCharged : null,
    // The tax of the invoice and of the returns that were already posted,
    // split over the components of the template: the proportion of a return
    // of a sale that redeemed points runs on the lines with the tax that is
    // not in the price, and the screen reads the same rows the server reads.
    taxBreakdown: sale.taxBreakdown,
    items: sale.items,
    returns: sale.returns.map((returned) => ({
      total: returned.total,
      subtotal: typeof returned.subtotal === 'string' ? returned.subtotal : null,
      discountAmount: typeof returned.discountAmount === 'string' ? returned.discountAmount : null,
      serviceAmount: typeof returned.serviceAmount === 'string' ? returned.serviceAmount : null,
      taxBreakdown: returned.taxBreakdown,
      items: returned.items,
    })),
  }
}

type PosTaxTemplate = {
  id: string
  name: string
  isActive?: boolean
  items: Array<{ id: string; taxName: string; rate: string; accountId: string | null; includedInPrice: boolean }>
}

const emptyTaxTemplates = new Map<string, ResolvedTaxTemplate>()

/**
 * Station QA (fix round 3, P2-5): the key of a line of an invoice: the item
 * it carries and the price it was sold for. Two lines of the same item and
 * the same price are two rows of the same invoice, and the order of the rows
 * tells them apart.
 */
function invoiceLineKey(itemId: string | null | undefined, itemName: string, unitPrice: string): string {
  return `${itemId ?? ''}|${itemName}|${unitPrice}`
}

/**
 * Station QA (fix round 3, P2-5): the key of the item of a line of an
 * invoice. An item that was sold on several lines of the same invoice is
 * ambiguous, and an ambiguous line is never offered on its own.
 */
function invoiceItemKey(itemId: string | null | undefined, itemName: string): string {
  return itemId && itemId.length > 0 ? itemId : itemName
}

/**
 * Whether a line of a sale is a gift-card issuance line.
 *
 * The joined catalogue row of the sale line is authoritative; the loaded
 * catalogue of the register is the fallback for an answer that does not carry
 * the relation.
 */
function saleLineIsGiftCard(
  line: { itemId?: string | null; item?: { isGiftCard?: boolean } | null },
  catalogGiftCardIds: ReadonlySet<string>,
): boolean {
  if (typeof line.item?.isGiftCard === 'boolean') return line.item.isGiftCard
  return !!line.itemId && catalogGiftCardIds.has(line.itemId)
}

async function readPaymentData(url: string) {
  try {
    const response = await fetch(url)
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

async function readPosTaxContext(isCompanyScope: boolean, mayViewAccounting: boolean) {
  let templates: PosTaxTemplate[] | null = null
  let defaultTemplateId: string | null = null
  // The flag of the active cost centers, when the tax context of the sale
  // carries it: the screens that may not read the accounting module still
  // have to know whether a cost center is required at checkout.
  let hasCostCenters: boolean | null = null

  if (isCompanyScope && mayViewAccounting) {
    // Wait for both accounting reads, even if one is refused.
    const [result, settings] = await Promise.all([
      readPaymentData('/api/accounting/tax-templates?all=true'),
      readPaymentData('/api/accounting/settings'),
    ])
    const list = Array.isArray(result) ? result : result?.data
    // Accounting caps the all-mode list at 1,000 templates.
    if (Array.isArray(list) && list.length < 1000 && settings && !Array.isArray(settings)) {
      templates = (list as PosTaxTemplate[]).filter((template) => template.isActive)
      defaultTemplateId = settings.defaultTaxTemplateId ?? null
    }
  }

  // The accounting endpoints answer only the people who may view the
  // accounting (viewAccounting). A cashier prices with the sales tax context
  // instead, so the register never sends a read the company refuses.
  if (!templates) {
    const context = await readPaymentData('/api/sales/tax-context')
    if (Array.isArray(context?.templates)) {
      templates = context.templates
      defaultTemplateId = context.defaultTemplateId ?? null
    }
    if (typeof context?.hasCostCenters === 'boolean') {
      hasCostCenters = context.hasCostCenters
    }
  }

  if (!templates) return null

  try {
    const map = new Map<string, ResolvedTaxTemplate>()
    for (const template of templates) {
      map.set(template.id, {
        id: template.id,
        name: template.name,
        items: template.items.map((item) => ({
          // The server keys the breakdown amounts by the stable component id.
          taxComponentId: item.id ?? null,
          taxName: item.taxName,
          rate: Number(item.rate),
          accountId: item.accountId,
          includedInPrice: item.includedInPrice,
        })),
      })
    }
    return { map, defaultTemplate: map.get(defaultTemplateId ?? '') ?? null, hasCostCenters }
  } catch {
    // Checkout stays blocked until a retry supplies valid tax context.
    return null
  }
}

function hasCardPayment(attempt: CheckoutAttempt | null) {
  const body = attempt?.body as { paymentMethod?: string; payments?: { method?: string }[] } | null | undefined
  const terminalCard = (method?: string) => method === 'card' || isKnet(method)
  return attempt?.kind === 'sale' &&
    (terminalCard(body?.paymentMethod) || !!body?.payments?.some(payment => terminalCard(payment.method)))
}

function keepCardStockRefusal(attempt: CheckoutAttempt, response: unknown) {
  return !restaurantPayment(attempt) && hasCardPayment(attempt) &&
    readRefusalCode(response) === 'INSUFFICIENT_STOCK'
}

// The send feedback speaks the language of the screen and names the stations
// the server accepted, so a station the company renamed keeps its name.
function formatAcceptedStations(summaries: StationSummary[], locale: 'ar'|'en'): string {
  const accepted = summaries.filter(summary => summary.submittedQuantity > 0)
  if (!accepted.length) return ''
  return new Intl.ListFormat(locale).format(accepted.map(summary =>
    `${locale === 'ar' ? summary.stationNameAr : summary.stationName} × ${summary.submittedQuantity}`))
}

// A fallback is only warned about when its station is one of the accepted
// summaries: a warning without a summary has no name to show, and a raw id
// would tell the cashier nothing.
function formatFallbackStations(warnings: FallbackWarning[], summaries: StationSummary[], locale: 'ar'|'en'): string {
  const names = new Set<string>()
  for (const warning of warnings) {
    const summary = summaries.find(row => row.stationId === warning.stationId)
    if (summary) names.add(locale === 'ar' ? summary.stationNameAr : summary.stationName)
  }
  return names.size ? new Intl.ListFormat(locale).format([...names]) : ''
}

// The suites of the register that mock the permission module may not carry the
// pending flag: the register then lets its reads start as before.
const usePermissionsPendingHook =
  (permissionHooks as { usePermissionsPending?: () => boolean }).usePermissionsPending ?? (() => false)
// The gates that open a read the server may refuse use the closed hook (the
// effective map only): a suite that mocks the permission module without it
// keeps its own answer.
const useResolvedPermissionHook =
  (permissionHooks as {
    useResolvedPermission?: (permission: Parameters<typeof usePermission>[0]) => boolean
  }).useResolvedPermission ?? usePermission

export default function POSPage() {
  const [prepared,setPrepared] = useState<Prepared>()
  const locale = useLocale()
  // The kitchen reads of the register ask for one of the two permissions of
  // the kitchen-orders route. The effective grants wait before a read starts:
  // the default of the role is not the grant of the company while the map is
  // on its way.
  const canTakeRestaurantOrders = useResolvedPermissionHook('takeRestaurantOrders')
  const canManageRestaurantOrders = useResolvedPermissionHook('manageRestaurantOrders')
  const permissionsPending = usePermissionsPendingHook()
  const canReadKitchenOrders =
    !permissionsPending && (canTakeRestaurantOrders || canManageRestaurantOrders)
  if (prepared) return <PreparedRegister key={prepared.snapshotId} row={prepared} locale={locale === 'ar' ? 'ar' : 'en'}/>
  return <KitchenPrintBaseline register mayRead={canReadKitchenOrders}><RegisterPage onPrepared={setPrepared} canReadKitchenOrders={canReadKitchenOrders}/></KitchenPrintBaseline>
}

function RegisterPage({onPrepared,canReadKitchenOrders}:{onPrepared:(row:Prepared)=>void;canReadKitchenOrders:boolean}) {
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('posCheckout')
  // The refusal of the server is shown in the language of the cashier: the
  // code of the outcome is read through the shared error mapping, and the
  // sentence of the server is only the fallback.
  const errorDisplay = useErrorDisplay()
  const kitchenText = useTranslations('pos.cart')
  // The label of the accepted order number reuses the kitchen printing
  // strings, so this change ships no new translation.
  const restaurantPrintText = useTranslations('restaurant.printing')
  const restaurantText = useTranslations('restaurant')
  const actorRef=useRef<{tenantId:string;userId:string}|null>(null)
  const tableUnavailable = useRef(false)
  const restaurantFetch = useCallback<typeof fetch>(async (...args) => {
    tableUnavailable.current = false
    const response = await fetch(...args)
    if (response.status === 409) {
      const refusal = await response.clone().json().catch(() => null)
      tableUnavailable.current = refusal?.code === 'TABLE_UNAVAILABLE'
    }
    return response
  }, [])
  const [restaurantQueue, setRestaurantQueue] = useState(() => createRestaurantQueue(restaurantFetch,()=>actorRef.current))
  const [mobilePrintAlert,setMobilePrintAlert]=useState<HTMLDivElement|null>(null)
  const [restaurantPending, setRestaurantPending] = useState(false)
  const [editingInstructions, setEditingInstructions] = useState<CartItem | null>(null)
  const [withdrawal, setWithdrawal] = useState<{ line: CartItem; fields: object } | null>(null)
  const [reviewOpen,setReviewOpen]=useState(false)
  const [restaurantError, setRestaurantError] = useState('')
  const [restaurantVersion, setRestaurantVersion] = useState<RestaurantVersion>()
  const [serviceChargeRemoval, setServiceChargeRemoval] = useState<ConfirmedBill | null>(null)
  const needsRestaurantReview = !!restaurantVersion && restaurantVersion.bill === restaurantQueue.current() &&
    restaurantVersion.latest !== restaurantVersion.bill.updatedAt
  const locale = useLocale()
  // The receipt prints the date of the sale with the app formatter, in the language
  // of the screen: an Arabic screen does not print an English date.
  // Station 2.7d: the formatters of the register and of the receipt. The
  // receipt reads its values through the same layer, so the language, the
  // pattern and the clock of the tenant and the zone of the screen decide the
  // text of the printed document.
  const formatting = useFormatting({ channel: 'receipt' })

  // The zone of every branch the register may sell in (station 2.7d, review
  // round 1, P2-8): the receipt of a sale prints the day and the hour of the
  // branch the sale happened at, not the day and the hour of the tenant. The
  // zones are read once and kept in a ref, so the receipt of a sale that is
  // printed long after the read still finds the zone of its branch.
  const branchZonesRef = useRef<Record<string, string>>({})

  /** Reads the zone of every branch of the company the register may sell in. */
  const fetchBranchZones = useCallback(async () => {
    try {
      // The closed branches travel with the active ones (review round 2,
      // P2-10): the receipt of a sale of a branch that was closed prints the
      // day and the hour of that branch.
      const res = await fetch('/api/branches/options?includeInactive=true')
      if (!res.ok) return
      const data = await res.json()
      if (!Array.isArray(data)) return
      const zones: Record<string, string> = {}
      for (const branch of data as Array<{ id?: unknown; timezone?: unknown }>) {
        if (!branch || typeof branch.id !== 'string') continue
        // A zone the runtime does not know is no zone: the receipt falls back
        // to the zone of the tenant.
        if (typeof branch.timezone !== 'string' || !branch.timezone) continue
        if (!isValidTimeZone(branch.timezone)) continue
        zones[branch.id] = branch.timezone
      }
      branchZonesRef.current = zones
    } catch (error) {
      // The receipt of a sale whose branch is unknown keeps the zone of the
      // tenant: a receipt of the day of the company is better than no receipt.
      console.error('Error fetching branch timezones:', error)
    }
  }, [])

  const config = usePOSBusinessConfig()
  const company = useCompany()
  const { data: session } = useSession()
  // The permissions of the screen: a control the role of the person may not
  // use is not shown, so no button of the screen answers 403.
  const canTakeRestaurantOrders = useResolvedPermissionHook('takeRestaurantOrders')
  const canManageRestaurantOrders = useResolvedPermissionHook('manageRestaurantOrders')
  const canCreateSales = useResolvedPermissionHook('createSales')
  const canRemoveServiceCharge = useResolvedPermissionHook('removeServiceCharge')
  // The refund is the work of the people who may process returns: it does not
  // follow the collection of the money, so a role that may process a return
  // without taking the orders of the restaurant keeps it.
  const canProcessReturns = useResolvedPermissionHook('processReturns')
  // The company-only accounting reads of the register (tax templates,
  // accounting settings, cost centers) need the permission of the accounting
  // module; every other role reads its tax context from the sales route.
  const canViewAccounting = useResolvedPermissionHook('viewAccounting')
  // The effective grants wait before the accounting reads start: the default
  // of the role is not the grant of the company while the map is on its way.
  const permissionsPending = usePermissionsPendingHook()
  // The branch options and the performers of the branch are two reads behind
  // permissions of their own routes: GET /api/branches/options with
  // includeInactive needs viewReports, managePOS or createSales, and
  // GET /api/pos/performers needs createSales. A role without them starts no
  // read the server refuses, and the effective grants wait while the map is on
  // its way so the default of the role never opens a gate.
  const canViewReports = useResolvedPermissionHook('viewReports')
  const canManagePOS = useResolvedPermissionHook('managePOS')
  const canReadBranchOptions =
    !permissionsPending && (canViewReports || canManagePOS || canCreateSales)
  const canReadPosPerformers = !permissionsPending && canCreateSales
  // The money is collected by the people who may create a sale: the
  // permission to open the register is not the permission to take the money.
  // In a restaurant every sale of the company asks the permission of the
  // order taking, so the button of the payment follows it there.
  // The rule is the one of the policy, so the screen and the routes answer
  // the same way.
  const canCollectPayment = canCollectPaymentFor(
    company.businessType,
    canCreateSales,
    canTakeRestaurantOrders,
  )
  // The order types the person may take, as the server decided them: the
  // waiter takes the orders of the tables and of the cars, and never a
  // takeaway or a delivery.
  const orderTypesOfRole = useAllowedOrderTypes()
  const router = useRouter()
  const params = useParams()

  // Dealership redirect
  useEffect(() => {
    if (config.redirectToDealPipeline) {
      router.replace(`/c/${params.slug}/dealership/sales`)
    }
  }, [config.redirectToDealPipeline, router, params.slug])

  // Core state
  const [items, setItems] = useState<Item[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [hasMoreItems, setHasMoreItems] = useState(false)
  const [searchingItems, setSearchingItems] = useState(false)

  const [initialSale] = useState(() => createInitialSaleState())
  // Ignore payment lookups that finish after their cart was cleared.
  const saleGeneration = useRef(0)

  // Cart state
  const [cart, setCart] = useState(initialSale.cart)
  // The newest cart synchronously: a path that fires its toast outside the
  // state updater reads this ref so consecutive additions in one batch
  // accumulate instead of replacing each other.
  const cartRef = useRef<CartItem[]>(initialSale.cart)
  useEffect(() => { cartRef.current = cart }, [cart])
  const [selectedCustomer, setSelectedCustomer] = useState(initialSale.selectedCustomer)
  const paymentGeneration = useRef(0)
  const [selectedVehicle, setSelectedVehicle] = useState(initialSale.selectedVehicle)

  // Payment state
  const [showPayment, setShowPayment] = useState(initialSale.showPayment)
  const [bookingCheckout, setBookingCheckout] = useState<BookingPosDraft>()
  const [excessChoice, setExcessChoice] = useState<{ amount: string; method: ExcessMethod }>()
  const [paymentMethod, setPaymentMethodValue] = useState(initialSale.paymentMethod)
  const [refundMethod, setRefundMethod] = useState(initialSale.refundMethod)
  const [amountPaid, setAmountPaidValue] = useState(initialSale.amountPaid)
  // Station 3.4: the tenders of the sale. The last one is the tender the
  // payment screen edits; the order of the list travels with the request.
  const [tenders, setTenders] = useState(initialSale.tenders)
  const [creditAmount, setCreditAmount] = useState(initialSale.creditAmount)
  const [customerCredit, setCustomerCredit] = useState(initialSale.customerCredit)
  const [processing, setProcessing] = useState(false)
  // Idempotency (station 1.10): the tenant, the cashier and the pending checkout attempt
  const tenantId = company.tenantId
  const userId = session?.user?.id ?? null
  useEffect(()=>{actorRef.current=userId?{tenantId,userId}:null},[tenantId,userId])
  const [checkoutIntent, setCheckoutIntent] = useState(initialSale.checkoutIntent)
  const [pendingAttempt, setPendingAttempt] = useState<CheckoutAttempt | null>(null)
  // The recovery window is only a window: closing it hides the dialog, it never drops the
  // stored attempt (station 1.10, F2).
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const [conflictNotice, setConflictNotice] = useState<{ open: boolean; kind: CheckoutIntentKind }>({ open: false, kind: 'sale' })
  // Gift card state
  const [giftCardNumber, setGiftCardNumber] = useState(initialSale.giftCardNumber)
  const [giftCardInfo, setGiftCardInfo] = useState(initialSale.giftCardInfo)
  const [giftCardLookupLoading, setGiftCardLookupLoading] = useState(initialSale.giftCardLookupLoading)
  // Modal states
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [showVehicleModal, setShowVehicleModal] = useState(false)
  const [pendingCustomerName, setPendingCustomerName] = useState('')

  // Held sales state
  const [heldSales, setHeldSales] = useState<HeldSale[]>([])
  // The hold that was recalled into the cart. The sale consumes it, nothing deletes it here (K4).
  const [recalledHeldSaleId, setRecalledHeldSaleId] = useState<string | null>(null)
  // The quantities of the recalled hold. The hold still reserves them until the sale
  // consumes it, so they are free again for the cart that recalled it (station 1.10, F8).
  const [recalledHoldQuantities, setRecalledHoldQuantities] = useState<Record<string, number>>({})
  // The revision of the recalled hold: the moment it expires. Every re-hold renews it, so
  // it tells whether the hold the cashier pays is still the hold the server has
  // (station 1.10, R2).
  const [recalledHoldRevision, setRecalledHoldRevision] = useState<string | null>(null)
  // The warehouse of the recalled hold: the stock of another warehouse was never reserved
  // by it, so its quantity is not free again here (station 1.10, R4).
  const [recalledHoldWarehouseId, setRecalledHoldWarehouseId] = useState<string | null>(null)
  const [showHeldSalesModal, setShowHeldSalesModal] = useState(false)
  const [holdingInProgress, setHoldingInProgress] = useState(false)

  // Return mode state
  const [isReturnMode, setIsReturnMode] = useState(initialSale.isReturnMode)
  const [returnAgainstSale, setReturnAgainstSale] = useState(initialSale.returnAgainstSale)
  // Station 3.4 (decision D3): the tenders of the original sale that can still
  // be refunded, and the split of the refund the cashier chose.
  const [refundableTenders, setRefundableTenders] = useState(initialSale.refundableTenders)
  // Station 3.4 (decision D4): the basis of the plan of the return. The
  // server sends it with the sale, so the screen and the server run the same
  // function over the same numbers.
  const [refundBasis, setRefundBasis] = useState(initialSale.refundBasis)
  // Station 4.11: the money of the deposit of the appointment that the sale
  // still holds. The share of the return that goes back to the deposit is
  // computed with the SAME function the server runs.
  const [depositApplied, setDepositApplied] = useState(initialSale.depositApplied)
  // Station 4.11 (Carbon round 4, finding 1): the money the deposit applied on
  // the sale BEFORE the returns took it back, and the total of the returns
  // that were already posted against the sale. The share of a return is a
  // share of the goods that came back SO FAR.
  const [depositReturnBasis, setDepositReturnBasis] = useState(initialSale.depositReturnBasis)
  const [depositPriorReturnedTotal, setDepositPriorReturnedTotal] = useState(initialSale.depositPriorReturnedTotal)
  // Station 3.4 (decision D4): the original sale of the return and the
  // returns that were already posted against it. The screen computes the
  // amount of the return with them, the way the server computes it.
  const [returnSale, setReturnSale] = useState(initialSale.returnSale)
  // Station QA (fix round 1, item 3): what is left of every line of the
  // invoice of the return, by the id of the line. A line of the cart can
  // never carry more than what is left of the line it comes from.
  const [returnRemainingByLine, setReturnRemainingByLine] = useState(initialSale.returnRemainingByLine)
  // Station QA (fix round 3, P2-5): what is left of a line of the invoice that
  // carries no id of its own. Such a line cannot be looked up by its id, so
  // what is left of it is kept by its item: the line of the cart that comes
  // from it carries what is left of it, and never the quantity that was sold.
  const [returnRemainingByItem, setReturnRemainingByItem] = useState(initialSale.returnRemainingByItem)
  const [refundSplit, setRefundSplit] = useState(initialSale.refundSplit)
  const [refundSplitEdited, setRefundSplitEdited] = useState(initialSale.refundSplitEdited)
  const [showReturnLookupModal, setShowReturnLookupModal] = useState(false)
  const [returnSearchQuery, setReturnSearchQuery] = useState('')
  const [returnSearchResults, setReturnSearchResults] = useState<SaleForReturn[]>([])
  const [searchingReturns, setSearchingReturns] = useState(false)
  const [returnModeConfirm, setReturnModeConfirm] = useState(false)

  // Confirm dialogs
  const [recallConfirm, setRecallConfirm] = useState<{ open: boolean; heldSale: HeldSale | null }>({ open: false, heldSale: null })
  const [deleteHeldConfirm, setDeleteHeldConfirm] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })

  // Shift Management State
  const [activeShift, setActiveShift] = useState<ActiveShift | null>(null)
  const [shiftLoading, setShiftLoading] = useState(true)
  const [showShiftOpenModal, setShowShiftOpenModal] = useState(false)
  // While the cash of a checkout was refused for want of an open shift, the register
  // stays on screen under the dialog that opens a shift: the cart, the tenders and the
  // credit of the cashier must not be unmounted while the shift is opened.
  const [shiftRecovery, setShiftRecovery] = useState(false)
  const [showShiftCloseModal, setShowShiftCloseModal] = useState(false)

  // Vehicle mismatch
  const [showMismatchDialog, setShowMismatchDialog] = useState(initialSale.showMismatchDialog)
  const [mismatchInfo, setMismatchInfo] = useState(initialSale.mismatchInfo)
  const [pendingVehicle, setPendingVehicle] = useState(initialSale.pendingVehicle)

  // Discount state
  const [saleDiscount, setSaleDiscount] = useState(initialSale.saleDiscount)
  const [showDiscountModal, setShowDiscountModal] = useState(initialSale.showDiscountModal)

  // Supermarket: weighable item state
  const [weightInputItem, setWeightInputItem] = useState<Item | null>(null)

  // Serial number picker state
  const [serialPickerItem, setSerialPickerItem] = useState<Item | null>(null)

  // Restaurant state
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'delivery' | 'drive_through'>('dine_in')
  const [tables, setTables] = useState<RestaurantTable[]>([])
  const [selectedTableId, setSelectedTableId] = useState(initialSale.selectedTableId)
  const [restaurantOrderId, setRestaurantOrderId] = useState(initialSale.restaurantOrderId)
  const refreshVersionGuardRef = useRef(createStationProgressRefreshGuard())
  const [liveStationProgress, setLiveStationProgress] = useState<{
    orderId: string
    billUpdatedAt: string
    progress?: OrderStationProgress
    unavailable?: boolean
  } | null>(null)
  useEffect(() => {
    refreshVersionGuardRef.current.invalidate()
  }, [restaurantOrderId])
  // Store the attempt before sending. Events and async continuations need
  // the same guard as the UI, even before React commits the next render.
  const [cancelAttempt, renderCancelAttempt] = useState<{
    orderId: string; expectedUpdatedAt: string; key: string; body: string; reason: string
  } | null>(null)
  const cancelAttemptRef = useRef(cancelAttempt)
  const setCancelAttempt = useCallback((attempt: typeof cancelAttempt) => {
    cancelAttemptRef.current = attempt
    renderCancelAttempt(attempt)
  }, [])
  const cancelOutcomeUnknown = cancelAttempt !== null
  const cancelOrderInFlightRef = useRef(false)
  const cancelOutcomeUnknownNow = useCallback(() =>
    cancelOrderInFlightRef.current || cancelAttemptRef.current !== null, [])
  useLayoutEffect(() => {
    paymentGeneration.current += 1
  }, [selectedCustomer?.id, canCollectPayment, canProcessReturns, restaurantOrderId, isReturnMode])
  const [tipAmount, setTipAmount] = useState(initialSale.tipAmount)
  const tipAmountRef = useRef(tipAmount)
  useEffect(() => { tipAmountRef.current = tipAmount }, [tipAmount])
  const [showModifierPicker, setShowModifierPicker] = useState(false)
  const [modifierPickerItem, setModifierPickerItem] = useState<Item | null>(null)

  // Receipt / tenant info state
  const [tenantInfo, setTenantInfo] = useState<TenantInfo | null>(null)
  const [printingReceipt] = useState(false)

  // Sale success modal state
  const [lastSale, setLastSale] = useState<{ invoiceNo: string; total: number; isReturn: boolean; refundAmount?: number; depositReturned?: number } | null>(null)
  const [lastSaleId, setLastSaleId] = useState<string | null>(null)

  const [taxRetry, setTaxRetry] = useState(0)
  const [paymentData, setPaymentData] = useState<{
    key: string
    taxContext: Awaited<ReturnType<typeof readPosTaxContext>>
    hasCostCenters: boolean
  } | null>(null)

  // Loyalty state
  const [loyaltyProgram, setLoyaltyProgram] = useState<LoyaltyProgram | null>(null)
  const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState(initialSale.loyaltyPointsToRedeem)
  const [showLoyaltyRedeem, setShowLoyaltyRedeem] = useState(initialSale.showLoyaltyRedeem)

  // Station 4.3: the people who may serve a line in the branch of the sale,
  // and the staff the new lines of the cart start with.
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [defaultStaffId, setDefaultStaffId] = useState<string | null>(null)
  // Station 4.3: the state of the list of the staff of the branch. The list
  // can be on its way, or its fetch can fail. A person of a hold is never
  // dropped because the list was not there: the refs carry the state of the
  // last fetch, so a check that waits for the list sees its answer.
  const staffStatusRef = useRef<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const staffListRef = useRef<StaffOption[]>([])
  const staffFetchRef = useRef<Promise<void> | null>(null)

  // Derived values
  const posWarehouse = activeShift?.warehouse || null
  const posProfile = activeShift?.posProfile
  // Station 4.3: the branch of the shift is the branch of the sale, and the
  // staff of that branch are the people the picker offers.
  const activeBranchId = activeShift?.branchId ?? null

  // Station 4.3: the performers a new line of the cart starts with. The staff
  // of the header is a default: a line can still be changed after that.
  //
  // The default only applies to the lines where the picker shows (the lines
  // of a service, and every line of a salon). A line of a product in another
  // business type is never assigned behind the back of the cashier.
  const performersForNewLine = (itemKind?: 'product' | 'service'): PerformerShare[] => {
    if (company.businessType !== 'salon' && itemKind !== 'service') return []
    if (!defaultStaffId) return []
    return [{ userId: defaultStaffId, shareBps: PERFORMER_SHARE_TOTAL_BPS }]
  }
  const taxInclusive = tenantInfo?.taxInclusive || false
  const allowDiscount = posProfile?.allowDiscountChange !== false
  const maxDiscountPct = posProfile ? parseFloat(posProfile.maxDiscountPercent) : 100
  // The gift-card classification of the tenant catalogue is authoritative
  // for every line of the register (cart, hold, barcode, restaurant, return).
  const catalogGiftCardIds = useMemo(
    () => new Set(items.filter((item) => item.isGiftCard === true).map((item) => item.id)),
    [items],
  )

  // Enabled payment methods from profile
  const enabledPaymentMethods: PaymentMethodConfig[] = useMemo(() => {
    const methods = posProfile?.paymentMethods
    if (methods && methods.length > 0) {
      return [...methods].sort((a, b) => a.sortOrder - b.sortOrder)
    }
    return [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 0 },
      { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'bank_transfer', isDefault: false, allowInReturns: true, sortOrder: 2 },
    ]
  }, [posProfile?.paymentMethods])

  const enabledRefundMethods = useMemo(() => {
    const methods = enabledPaymentMethods
      .filter(pm => pm.allowInReturns && isRefundMethod(pm.paymentMethod))
      .map(pm => pm.paymentMethod)
    if (!methods.includes('credit')) methods.push('credit')
    return methods
  }, [enabledPaymentMethods])

  // The tenders as the default of the profile sees them. The effect below
  // reads the list through this ref, so an edit of the cashier never re-runs
  // the effect and never re-applies the default over it.
  const tendersRef = useRef(tenders)
  useEffect(() => {
    tendersRef.current = tenders
  }, [tenders])

  // The methods of the profile are compared by their content: a shift that is
  // read again answers with the same methods in a new array, and the default
  // must not be applied a second time for it.
  const enabledPaymentMethodsKey = enabledPaymentMethods
    .map(pm => `${pm.paymentMethod}:${pm.isDefault ? 1 : 0}:${pm.allowInReturns ? 1 : 0}:${pm.sortOrder}`)
    .join('|')

  useEffect(() => {
    // Tenders the cashier already has are never rewritten: a list of more than
    // one tender, or a tender that carries an amount, keeps its methods. A
    // shift that is read again, or a shift that opens, must not turn a saved
    // split of cash and card into cash and cash before the cashier confirms
    // the payment again.
    const list = tendersRef.current
    if (list.length > 1) return
    if (list.length === 1 && tenderCarriesAmount(list[0].amount)) return

    const method = defaultSalePaymentMethod(posProfile)
    setPaymentMethodValue(method)
    if (list.length === 1) {
      // The list is checked again inside the update: an edit that landed
      // between the render and this effect is never overwritten.
      setTenders(current =>
        current.length === 1 && !tenderCarriesAmount(current[0].amount)
          ? [{ ...current[0], method }]
          : current,
      )
    }
    // The default is applied when the content of the methods of the profile
    // changes, not when the profile answers with a new array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledPaymentMethodsKey])

  useUnsavedChangesWarning(cart.length > 0, t('posPage.unsavedCartWarning'))

  /**
   * The tender the payment screen edits is the last one of the list: the
   * method buttons and the amount field belong to it (station 3.4).
   */
  function updateActiveTender(list: PosTender[], patch: Partial<PosTender>): PosTender[] {
    if (list.length === 0) return list
    return list.map((tender, index) =>
      index === list.length - 1 ? { ...tender, ...patch } : tender,
    )
  }

  /** The method of the tender the screen edits. */
  function setPaymentMethod(method: string) {
    setPaymentMethodValue(method)
    setTenders(list => updateActiveTender(list, { method }))
  }

  /** The amount of the tender the screen edits. */
  function setAmountPaid(value: string) {
    setAmountPaidValue(value)
    setTenders(list => updateActiveTender(list, { amount: value }))
  }

  const debouncedReturnSearchQuery = useDebouncedValue(returnSearchQuery, 300)
  const debouncedItemSearch = useDebouncedValue(search, 300)

  // ─── Data Fetchers ────────────────────────────────────────────

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/categories?all=true')
      if (res.ok) {
        const data = await res.json()
        setCategories(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching categories:', error)
    }
  }, [])

  const fetchItems = useCallback(async (searchQuery?: string, warehouseId?: string | null, categoryId?: string | null) => {
    try {
      setSearchingItems(true)
      const params = new URLSearchParams()
      params.set('pageSize', String(POS_ITEMS_LIMIT))
      params.set('inStockOnly', 'true')
      if (searchQuery) params.set('search', searchQuery)
      if (warehouseId) params.set('warehouseId', warehouseId)
      if (categoryId) params.set('categoryId', categoryId)

      const res = await fetch(`/api/items?${params.toString()}`)
      if (res.ok) {
        const response = await res.json()
        const data = response.data || response
        const pagination = response.pagination
        setItems(data)
        setHasMoreItems(pagination && pagination.total > POS_ITEMS_LIMIT)
      } else {
        toast.error(t('posPage.failedToLoadItems'))
      }
    } catch (error) {
      console.error('Error fetching items:', error)
      toast.error(t('posPage.failedToLoadItems'))
    } finally {
      setSearchingItems(false)
    }
  }, [t])

  const fetchCustomers = useCallback(async () => {
    try {
      const res = await fetch('/api/customers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCustomers(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching customers:', error)
    }
  }, [])

  const fetchVehicles = useCallback(async () => {
    if (!config.showVehicleSelector) return
    try {
      const res = await fetch('/api/vehicles?all=true')
      if (res.ok) {
        const data = await res.json()
        setVehicles(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching vehicles:', error)
    }
  }, [config.showVehicleSelector])

  const fetchMakes = useCallback(async () => {
    if (!config.showVehicleSelector) return
    try {
      const res = await fetch('/api/vehicle-makes?all=true')
      if (res.ok) {
        const data = await res.json()
        setMakes(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching makes:', error)
    }
  }, [config.showVehicleSelector])

  const fetchHeldSales = useCallback(async () => {
    try {
      const res = await fetch('/api/held-sales?all=true')
      if (res.ok) {
        const data = await res.json()
        setHeldSales(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching held sales:', error)
    }
  }, [])

  // Station 4.3: the people who may serve a line in the branch of the
  // sale. The server answers with the same set it checks a line against, so
  // the picker never offers a person the server refuses.
  const fetchBranchStaff = useCallback(async (branchId: string) => {
    staffStatusRef.current = 'loading'
    try {
      // Station 4.3: the staff of the branch come from the route of the POS.
      // The route answers with the same set the server checks a line against.
      const res = await fetch(`/api/pos/performers?branchId=${encodeURIComponent(branchId)}`)
      if (res.ok) {
        const data = await res.json()
        const members = Array.isArray(data)
          ? data.map((member: { id: string; name: string }) => ({ id: member.id, fullName: member.name }))
          : []
        staffListRef.current = members
        setStaff(members)
        // The list of the branch is known: a person who is not in it may not
        // serve a line of this branch.
        staffStatusRef.current = 'ready'
      } else {
        // The list could not be read: nobody is dropped because of it, and
        // the server checks the people of a line again when the sale is paid.
        staffStatusRef.current = 'error'
      }
    } catch (error) {
      console.error('Error fetching branch staff:', error)
      staffStatusRef.current = 'error'
    }
  }, [])

  // The staff of the branch of the shift are loaded when the shift (and
  // with it the branch) changes.
  useEffect(() => {
    // The default staff belongs to the branch of the shift: it is dropped
    // when the branch changes, so a person of another branch is never the
    // default of a new line.
    setDefaultStaffId(null)
    // The route of the performers asks for createSales: a role without it
    // starts no read the server refuses, and has no staff of a branch.
    if (!canReadPosPerformers) {
      staffStatusRef.current = 'idle'
      staffListRef.current = []
      setStaff([])
      return
    }
    if (!activeBranchId) {
      staffStatusRef.current = 'idle'
      staffListRef.current = []
      setStaff([])
      return
    }
    // The list of the branch is loaded again: the people of the previous
    // branch are never the people of this one, and the list of this branch
    // is on its way until the fetch settles.
    staffStatusRef.current = 'loading'
    staffListRef.current = []
    setStaff([])
    const request = fetchBranchStaff(activeBranchId)
    staffFetchRef.current = request
    void request
  }, [activeBranchId, canReadPosPerformers, fetchBranchStaff])

  const fetchActiveShift = useCallback(async () => {
    try {
      const res = await fetch('/api/pos-opening-entries?current=true')
      if (res.ok) {
        const data = await res.json()
        setActiveShift(data.shift || null)
      }
    } catch (error) {
      console.error('Error fetching active shift:', error)
    } finally {
      setShiftLoading(false)
    }
  }, [])

  /**
   * The server refused the cash of this checkout because the shift it named is not
   * open for this cashier any more. The refusal is definitive: nothing was written.
   *
   * Nothing is lost and nothing is sent again by itself: the cart, the tenders and the
   * credit stay exactly as the cashier left them, the state of the shift is read again,
   * and the register offers to open a shift. After the shift is opened the cashier
   * confirms the payment.
   */
  async function handleShiftRefusal(reason?: string) {
    setShiftRecovery(true)
    setShowShiftOpenModal(true)
    toast.error(
      reason === 'SHIFT_NOT_OPEN'
        ? t('errors.shiftNotOpen')
        : reason === 'OPEN_SHIFT_REQUIRED'
          ? t('errors.openShiftRequired')
          // A reason the screen does not know is answered in the words of the
          // screen, never with the English sentence of the server (fix round 2,
          // P2-11).
          : t('errors.shiftRefusalGeneric')
    )
    await fetchActiveShift()
  }

  const fetchTenantInfo = useCallback(async () => {
    try {
      const res = await fetch('/api/tenant')
      if (res.ok) {
        const tenant = await res.json()
        setTenantInfo({
          name: tenant.name || '',
          phone: tenant.phone || null,
          address: tenant.address || null,
          email: tenant.email || null,
          currency: tenant.currency || DEFAULT_CURRENCY_CODE,
          taxRate: parseFloat(tenant.taxRate) || 0,
          taxInclusive: tenant.taxInclusive || false,
        })
      }
    } catch (error) {
      console.error('Error fetching tenant info:', error)
    }
  }, [])

  const { scope } = useMyScope()
  const fetchTables = useCallback(async () => {
    if (!config.showTableSelector || scope?.mode!=='company') return
    try {
      const res = await fetch('/api/restaurant-tables?all=true')
      if (res.ok) {
        const data = await res.json()
        const items = Array.isArray(data) ? data : (data.data || [])
        setTables(items.filter((t: RestaurantTable) => t.status !== undefined))
      }
    } catch (error) {
      console.error('Error fetching tables:', error)
    }
  }, [config.showTableSelector,scope?.mode])

  const fetchLoyaltyProgram = useCallback(async () => {
    try {
      const res = await fetch('/api/loyalty-programs')
      if (res.ok) {
        const data = await res.json()
        if (data && data.id) {
          setLoyaltyProgram(data)
        }
      }
    } catch (error) {
      console.error('Error fetching loyalty program:', error)
    }
  }, [])

  // ─── Effects ──────────────────────────────────────────────────

  // The tax templates, the accounting settings and the cost centers are
  // company-only reads: they run only for a person known to be at company
  // level, so a branch-limited person never starts a request the server
  // refuses. The rest of the register works without them (station 1.9c,
  // part C).
  const isCompanyScope = scope?.mode === 'company'
  // Order takers need the same pricing rules even when they cannot collect.
  const needsPaymentData = canCollectPayment || (isReturnMode && canProcessReturns)
  const displayOnly = !needsPaymentData && company.businessType === 'restaurant' && canTakeRestaurantOrders
  const paymentDataKey = scope && !permissionsPending && (needsPaymentData || displayOnly)
    ? `${company.tenantId}:${company.userId}:${scope.mode}:${displayOnly ? 'display' : 'payment'}` : null
  // Wait for the known scope and its tax reads. Company payment also waits for
  // cost centers so it cannot skip a cost center the POS profile requires.
  const currentPaymentData = paymentData?.key === paymentDataKey ? paymentData : null
  const taxContextFailed = currentPaymentData !== null && !currentPaymentData.taxContext
  const taxTemplatesMap = currentPaymentData?.taxContext?.map ?? emptyTaxTemplates
  const defaultTaxTemplate = currentPaymentData?.taxContext?.defaultTemplate ?? null
  const hasCostCenters = currentPaymentData?.hasCostCenters ?? false

  useEffect(() => {
    setPaymentData(null)
    if (!paymentDataKey) return
    let cancelled = false

    // The reads settle independently, including network and HTTP failures.
    void Promise.all([
      readPosTaxContext(isCompanyScope, !displayOnly && canViewAccounting),
      !displayOnly && isCompanyScope && canViewAccounting ? readPaymentData('/api/accounting/cost-centers?all=true') : null,
    ]).then(([taxContext, costCenters]) => {
      if (cancelled) return
      const list = Array.isArray(costCenters) ? costCenters : costCenters?.data
      setPaymentData({
        key: paymentDataKey,
        taxContext,
        // When the accounting list is not read (a cashier, or a refused
        // read), the pricing context carries the flag of the company.
        hasCostCenters: costCenters !== null
          ? Array.isArray(list) && list.some((center: { isGroup?: boolean; isActive?: boolean }) => !center.isGroup && center.isActive !== false)
          : (taxContext?.hasCostCenters ?? false),
      })
    })
    return () => {
      cancelled = true
    }
  }, [isCompanyScope, canViewAccounting, displayOnly, paymentDataKey, taxRetry])

  // The read follows the key: when the role may not collect the payment the
  // key is null and the state of the payment data is cleared.

  useEffect(() => {
    Promise.all([fetchCategories(), fetchCustomers(), fetchVehicles(), fetchMakes(), fetchHeldSales(), fetchActiveShift(), fetchTenantInfo(), fetchLoyaltyProgram()])
      .finally(() => setLoading(false))
  }, [fetchCategories, fetchCustomers, fetchVehicles, fetchMakes, fetchHeldSales, fetchActiveShift, fetchTenantInfo, fetchLoyaltyProgram])

  // The zones of the branches are read only when the person may read the
  // branch options: the route refuses a role that holds none of its
  // permissions, so that role starts no read the server would refuse.
  useEffect(() => {
    if (!canReadBranchOptions) return
    void fetchBranchZones()
  }, [canReadBranchOptions, fetchBranchZones])

  // Resolving table scope must not reload the shift or reset checkout state.
  useEffect(() => {
    void fetchTables()
  }, [fetchTables])

  useEffect(() => {
    if (posWarehouse) {
      fetchItems(undefined, posWarehouse.id, selectedCategory)
    }
  }, [posWarehouse, fetchItems, selectedCategory])

  useEffect(() => {
    if (loading || !posWarehouse) return
    fetchItems(debouncedItemSearch || undefined, posWarehouse.id, selectedCategory)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedItemSearch, posWarehouse?.id, selectedCategory, loading, fetchItems])

  const handleItemsUpdate = useCallback(() => {
    fetchItems(debouncedItemSearch || undefined, posWarehouse?.id, selectedCategory)
  }, [fetchItems, debouncedItemSearch, posWarehouse?.id, selectedCategory])

  useRealtimeData(handleItemsUpdate, { entityType: ['item', 'warehouse-stock'], refreshOnMount: false })
  useRealtimeData(fetchCustomers, { entityType: 'customer', refreshOnMount: false })
  useRealtimeData(fetchVehicles, { entityType: 'vehicle', refreshOnMount: false })
  useRealtimeData(fetchHeldSales, { entityType: ['held-sale', 'pos-closing'], refreshOnMount: false })
  useRealtimeData(fetchActiveShift, { entityType: 'pos-shift', refreshOnMount: false })
  useRealtimeData(fetchTables, { entityType: 'table', reconcile:true, refreshOnMount: false })
  const refreshRestaurantVersion = useCallback(async () => {
    const current=restaurantQueue.current()
    if(!current || restaurantQueue.pending())return
    const token = refreshVersionGuardRef.current.begin()
    try {
      const response=await fetch('/api/restaurant-orders/'+current.id, { cache: 'no-store' })
      if (!refreshVersionGuardRef.current.isLatest(token) || current !== restaurantQueue.current()) return
      if(!response.ok){
        if (refreshVersionGuardRef.current.isLatest(token) && current === restaurantQueue.current()) {
          setLiveStationProgress({
            orderId: current.id,
            billUpdatedAt: current.updatedAt,
            unavailable: true,
          })
        }
        return
      }
      const latest=await response.json()
      if (!refreshVersionGuardRef.current.isLatest(token) || current !== restaurantQueue.current()) return
      if (latest.id === current.id && latest.stationProgress && typeof latest.stationProgress === 'object') {
        setLiveStationProgress({
          orderId: current.id,
          billUpdatedAt: current.updatedAt,
          progress: latest.stationProgress as OrderStationProgress,
        })
      } else if (latest.id === current.id) {
        setLiveStationProgress({
          orderId: current.id,
          billUpdatedAt: current.updatedAt,
          unavailable: true,
        })
      }
      if (latest.updatedAt === current.updatedAt) {
        setRestaurantVersion(review => review?.bill === current && review.latest !== current.updatedAt ? undefined : review)
      } else if (Date.parse(latest.updatedAt) > Date.parse(current.updatedAt)) {
        setRestaurantVersion({ bill: current, latest: latest.updatedAt })
        if(latest.paid && ['open','closed'].includes(latest.status))setRecovery(current.id)
      }
    } catch {
      if (refreshVersionGuardRef.current.isLatest(token) && current === restaurantQueue.current()) {
        setLiveStationProgress({
          orderId: current.id,
          billUpdatedAt: current.updatedAt,
          unavailable: true,
        })
      }
    }
  }, [restaurantQueue])
  useRealtimeData(refreshRestaurantVersion,
    {entityType:'restaurant-order',enabled:!!restaurantOrderId,refreshOnMount:false,reconcile:true})
  useRealtimeData(refreshRestaurantVersion, {entityType:'kitchen-order',enabled:!!restaurantOrderId,refreshOnMount:false,reconcile:true})

  const addToCartRef = useRef(addToCart)
  useLayoutEffect(() => {
    addToCartRef.current = addToCart
  })

  // Supermarket: barcode auto-add effect
  useLayoutEffect(() => {
    if (!config.enableBarcodeAutoAdd || !search || !posWarehouse || isReturnMode) return
    const barcode = search.trim()
    if (!barcode || barcode.length < 3) return
    const warehouseId = posWarehouse.id
    let cancelled = false
    const controller = new AbortController()
    const isStale = () => cancelled || controller.signal.aborted

    async function tryBarcodeAutoAdd() {
      if (isStale()) return
      try {
        const res = await fetch(
          `/api/items/barcode-lookup?barcode=${encodeURIComponent(barcode)}&warehouseId=${warehouseId}`,
          { signal: controller.signal },
        )
        if (isStale()) return
        if (res.ok) {
          const item: Item & BarcodeScanLookupResult = await res.json()
          if (isStale()) return
          // A packaging unit (a carton of 24, a box of 12) is never added as
          // its own cart line before unit-aware checkout exists: the cashier
          // is told to pick the base item instead (station 6.1, FR-073).
          if (isNonBasePackagingScan(item)) {
            toast.warning(t('posPage.packagingScanUnsupported', { unit: item.unitCode || '' }))
            setSearch('')
            return
          }
          try {
            // A weighable item is priced from the scale and a serial item
            // from its picker: the scan carries no quantity yet, so the
            // eligibility is checked without one and the picker opens below.
            assertScanEligibleForCart({
              context: 'sale',
              item: {
                isActive: item.isActive ?? true,
                isWeighable: item.isWeighable ?? false,
                trackSerialNumbers: item.trackSerialNumbers ?? false,
                requiresWholeQuantity: item.requiresWholeQuantity ?? false,
              },
              mapping: item.itemUnitId != null
                ? {
                    isActive: true,
                    allowSale: item.allowSale ?? true,
                    conversionFactor: item.conversionFactor ?? '1',
                    quantityIncrement: item.quantityIncrement ?? null,
                  }
                : null,
              ...(item.isWeighable || item.trackSerialNumbers ? {} : { quantity: '1' }),
            })
          } catch (error) {
            if (isUomError(error)) {
              toast.error(error.message)
              setSearch('')
              return
            }
            throw error
          }
          addToCartRef.current(item)
          setSearch('')
        } else if (res.status === 400 || res.status === 409) {
          // A named refusal of the lookup (a unit that is inactive, a context
          // that is not allowed, an ambiguous code) is shown with its stable
          // message. A 404 stays silent, so typing an item name into the same
          // field keeps working.
          const data: unknown = await res.json().catch(() => null)
          if (isStale()) return
          if (typeof data === 'object' && data !== null) {
            const code = (data as { code?: unknown }).code
            const error = (data as { error?: unknown }).error
            if (typeof code === 'string' && code.startsWith('UOM_') && typeof error === 'string') {
              toast.error(error)
              setSearch('')
            }
          }
        }
      } catch {
        // Not a barcode match, ignore
      }
    }

    const timer = setTimeout(() => {
      if (!isStale()) {
        void tryBarcodeAutoAdd()
      }
    }, 300)

    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.enableBarcodeAutoAdd, search, posWarehouse?.id, isReturnMode])

  // Return search effect
  useEffect(() => {
    async function searchSalesForReturn() {
      if (!debouncedReturnSearchQuery.trim()) {
        setReturnSearchResults([])
        return
      }
      setSearchingReturns(true)
      try {
        const res = await fetch(`/api/sales?search=${encodeURIComponent(debouncedReturnSearchQuery)}&status=completed&pageSize=20&all=true`)
        if (res.ok) {
          const data = await res.json()
          setReturnSearchResults(Array.isArray(data) ? data : [])
        }
      } catch (error) {
        console.error('Error searching sales:', error)
        toast.error(t('posPage.failedToSearchSales'))
      } finally {
        setSearchingReturns(false)
      }
    }
    searchSalesForReturn()
  }, [debouncedReturnSearchQuery, t])

  // ─── Cart Functions ───────────────────────────────────────────

  // ─── Checkout Intent (station 1.10) ─────────────────────────────

  // The key and the id of the checkout are minted when the cart starts, not when Pay is
  // pressed. The id lives as long as the cart is edited and is renewed only when the cart is
  // reset (station 1.10, R1).
  useEffect(() => {
    if (!userId || cart.length === 0) return
    const kind: CheckoutIntentKind = isReturnMode ? 'return' : 'sale'
    setCheckoutIntent((previous) => {
      const billId=kind==='sale'?restaurantOrderId??undefined:undefined
      if(previous && previous.kind===kind && previous.billId===billId)return previous
      const intent = beginIntent({ tenantId, userId, kind,billId })
      return { kind,billId, key: intent.key, checkoutId: intent.checkoutId }
    })
  }, [cart.length, isReturnMode, tenantId, userId,restaurantOrderId])

  // A checkout of this cashier that was never confirmed is offered for a resend.
  useEffect(() => {
    if (!userId) return
    const kinds: CheckoutIntentKind[] = ['sale', 'return']
    for (const kind of kinds) {
      const billId=kind==='sale'?restaurantOrderId??undefined:undefined
      const stored = getPendingAttempt({ tenantId, userId, kind,billId })
      if (!stored) continue
      // The page was loaded again: the answer of a request that is still marked as sent is
      // unknown, so the attempt is marked as unknown before it is offered again.
      const attempt = markAttemptUnknown({ tenantId, userId, kind,billId }) ?? stored
      setPendingAttempt(attempt)
      setRecoveryOpen(true)
      toast.warning(t('posPage.earlierCheckoutNotConfirmed'))
      return
    }
  }, [tenantId, userId,restaurantOrderId, t])

  /**
   * The checkout that is on screen: the request the cart would send now.
   *
   * A recovered attempt is compared with it: only an attempt of this checkout may empty
   * the cart (station 1.10, F1). The identity of the checkout is its id: the id lives as
   * long as the cart is edited, so a payment dialog that was closed and opened again is
   * still the same checkout (station 1.10, R1). The body of the request is the fallback
   * for an attempt that was stored without an id: it carries the serial numbers, the
   * batch, the price and the modifiers of the lines (station 1.10, F9).
   */
  function currentCheckout(): CurrentCheckout {
    const kind: CheckoutIntentKind = isReturnMode ? 'return' : 'sale'
    return {
      kind,
      body: kind === 'return' ? buildReturnRequestBody() : buildSaleRequestBody().body,
      // The id of the checkout that is on screen: a recovered attempt clears the cart only
      // when it is the same checkout, even when the payment fields changed since the first
      // send (station 1.10, R1).
      checkoutId: checkoutIntent?.kind === kind ? checkoutIntent.checkoutId : undefined,
    }
  }

  /**
   * Sends the stored attempt again: the same body with the same key.
   *
   * The attempt is read from the storage again, so an attempt that expired or that belongs to
   * another cashier is never sent (station 1.10, F2).
   */
  async function resendPendingAttempt(protectedSale = false) {
    if (cancelOutcomeUnknownNow()) return
    if (!pendingAttempt || !userId) return
    const scope = { tenantId, userId, kind: pendingAttempt.kind,billId:pendingAttempt.billId }
    const stored = getPendingAttempt(scope)
    if (!stored) {
      setPendingAttempt(null)
      setRecoveryOpen(false)
      setCheckoutIntent(null)
      toast.error(t('posPage.pendingAttemptUnavailable'))
      return
    }
    if (protectedTerminalCheckout(stored) !== protectedSale) return
    setPendingAttempt(stored)
    setProcessing(true)
    try {
      const result = await submitCheckout({
        fetchImpl: fetch,
        attempt: protectedSale ? { ...stored, body: { ...(stored.body as object), attemptKey: stored.key } } : stored,
      })
      // F3: a 2xx is only a finished write when the answer of the sale can be read.
      // T12: the certain refusal of a stale price settles the attempt on the answer to its own key.
      const stalePriceRefused = isDefinitivePriceRefusal(stored, result)
      const outcome = stalePriceRefused ? 'rejected'
        : result.networkError || (restaurantPayment(stored) && result.status>=200 && result.status<300 && checkoutRecovery(stored,result.json).state==='review') ? 'retry-same' : classifyResponse(result.status, { body: result.json })
      const keepPending = outcome === 'rejected' && keepCardStockRefusal(stored, result.json)
      if (protectedSale && outcome !== 'done') {
        recordOutcome(scope, 'retry-same')
        // The sale the terminal was charged for was refused. A refusal that
        // names the setting the cashier has to fix (the bank account of KNET,
        // the assignment of the cashier on the register of the shift) is
        // answered with the sentence of that setting: the generic sentence
        // would send the cashier nowhere (fix round 1, P1-1).
        const named = namedPaymentRefusal(result.status, result.json)
        toast.error(
          named === 'knetBankAccount'
            ? t('errors.knetBankAccountMissing')
            : named === 'staffProfileMissing'
              ? t('posPage.staffProfileMissing')
              : t('terminalAttempt.saleRefused'),
        )
        return
      }
      recordOutcome(scope, keepPending ? 'retry-same' : outcome)
      if (outcome === 'done') {
        const sale = (result.json ?? {}) as SaleResponse
        // F1/F9: the recovered attempt is the checkout that is on screen when its stored
        // body is the body the cart would send now. An attempt of another checkout
        // keeps the cart of the cashier.
        const matchesCurrentCheckout = attemptMatchesCheckout(stored, currentCheckout())
        setPendingAttempt(null)
        setRecoveryOpen(false)
        setCheckoutIntent(null)
        toast.success(t('posPage.earlierCheckoutCompleted'))
        // F10: the resend goes through the same handler as a normal payment: the
        // receipt, the gift cards of the sale and the reset of the screen.
        handleSaleSuccess(stored, sale, { resetCart: matchesCurrentCheckout })
      } else if (outcome === 'retry-same') {
        setPendingAttempt(stored)
        // F4: the session may have expired. The attempt stays pending and is resumed
        // with the same key after the cashier signs in again.
        toast.error(
          isStaffProfileMissingRefusal(result.status, result.json)
            ? t('posPage.staffProfileMissing')
            : result.status === 401 || result.status === 403
              ? t('posPage.sessionExpiredSale')
              : t('posPage.serverDidNotConfirm')
        )
      } else if (outcome === 'conflict') {
        if (!restaurantPayment(stored)) setConflictNotice({ open: true, kind: pendingAttempt.kind })
        toast.error(t('posPage.conflictDifferentContentShort'))
      } else {
        // A card checkout with a stock refusal still needs the cashier to resolve the charge.
        if (!keepPending) {
          setPendingAttempt(null)
          setRecoveryOpen(false)
        }
        const error = result.json as { error?: string; code?: string } | null
        const descriptor = resolveErrorDescriptor(result.json)
        const mapped = descriptor ? errorDisplay.describe(descriptor) : null
        const checkoutError = localizedCheckoutError(error?.error)
        // The ledger refused a KNET payment because the KNET mode of payment
        // carries no bank account: the cashier fixes it in the settings.
        const knetBankAccount = isKnetBankAccountRefusal(result.json)
        const refusalAnswer = saleRefusalAnswer(result.status, result.json)
        const refusalSentence = refusalAnswer.kind === 'key' && hasSaleRefusalMessage(refusalAnswer.key)
          ? t(refusalAnswer.key) : null
        toast.error(knetBankAccount ? t('errors.knetBankAccountMissing') :
          refusalSentence ||
          (error?.code === 'INSUFFICIENT_STOCK' && checkoutError !== error?.error ? checkoutError : null) ||
          mapped || checkoutError || t('posPage.earlierAttemptRejected'))
        if (reloadsBookingDepositDraft(error?.code)) await reloadBookingDepositDraft()
        // T12: the sentence asks the cashier to add the line again, so the grid is read again
        // to offer the item at its current price. The cart is left as it is.
        if (stalePriceRefused) void fetchItems(debouncedItemSearch || undefined, posWarehouse?.id, selectedCategory)
      }
    } finally {
      setProcessing(false)
    }
  }

  /**
   * The steps that follow a successful sale. They run for a replayed answer too, so a sale that
   * was confirmed by a resend completes its restaurant order and prints its receipt
   * (station 1.10, F3).
   */
  function runPostSaleSteps(attempt: CheckoutAttempt | {kind:'split-complete'}, saleId?: string, version?:string) {
    if(attempt.kind==='split-complete'){
      void fetchTables()
      return
    }
    if (!saleId) return
    const body = (attempt.body ?? {}) as { restaurantOrderId?: string; tipAmount?: number }
    if (body.restaurantOrderId) {
      if (!version) toast.error(t('posPage.restaurantOrderPending'))
      else {
        const id=body.restaurantOrderId
        void recoverPaid(fetch,{id,saleId,updatedAt:version}).then(()=>fetchTables()).catch(()=>{
          setRecovery(id)
          toast.error(t('posPage.restaurantOrderPending'))
        })
      }
    }
    // A return has no receipt, exactly like the normal return path.
    if (attempt.kind === 'sale' && !body.restaurantOrderId && company.businessType !== 'restaurant' && posProfile?.printReceiptOnComplete) {
      printReceiptForSale(saleId)
    }
  }

  /**
   * The steps of a finished sale.
   *
   * A normal payment and the resend of an earlier attempt go through this one function
   * (station 1.10, F10): the gift cards of the sale, the completion of the restaurant
   * order, the receipt, the last sale and the reset of the screen. A replayed answer
   * carries the same fields, so the numbers of the gift cards and the balances are
   * shown again.
   */
  function handleSaleSuccess(
    attempt: CheckoutAttempt,
    sale: SaleResponse,
    options: { resetCart: boolean; fallbackTotal?: number },
  ) {
    const saleId = sale.id ?? null
    const parsedTotal = Math.abs(parseFloat(sale.total || ''))
    const saleTotal = Number.isFinite(parsedTotal) ? parsedTotal : (options.fallbackTotal ?? 0)
    // The hold the sale consumed: the cart is cleared below, so it is read first.
    const consumedHoldId = recalledHeldSaleId

    // The gift cards of the sale are shown, also when the answer is a replay: their
    // numbers and their balances are in the replayed body.
    if (sale.generatedGiftCards?.length) {
      for (const card of sale.generatedGiftCards) {
        toast.success(t('posPage.giftCardCreated', {
          cardNumber: card.cardNumber,
          currency: getCurrencySymbol(currencyCode, moneyLocale),
          amount: displayMoney(card.balance, currencyCode),
        }))
      }
    }

    // The restaurant order is completed and the receipt is printed, also for a
    // replayed answer (station 1.10, F3).
    runPostSaleSteps(attempt, saleId ?? undefined, sale.restaurantOrderUpdatedAt)

    if (selectedCustomer?.id && loyaltyProgram) {
      fetchCustomers()
    }

    setLastSale({ invoiceNo: sale.invoiceNo || '', total: saleTotal, isReturn: attempt.kind === 'return',
      refundAmount: sale.refundAmount, depositReturned: sale.depositReturned })
    setLastSaleId(saleId)

    if (options.resetCart) clearCart()

    fetchItems(debouncedItemSearch || undefined, posWarehouse?.id, selectedCategory)
    if (options.resetCart && consumedHoldId) fetchHeldSales()
  }

  /** Drops the stored attempt: the cashier decides that it must not be sent again. */
  function discardPendingAttempt() {
    if (!pendingAttempt || !userId) return
    // A split part and a restaurant payment that was sent are never dropped: their
    // evidence is the only one there is. An ordinary terminal attempt is released:
    // the server holds its state, so the cashier may drop the client evidence when
    // the terminal refused the charge or when the attempt is not there at all.
    if (!releasableAttempt(pendingAttempt)) return
    clearIntent({ tenantId, userId, kind: pendingAttempt.kind,billId:pendingAttempt.billId })
    setPendingAttempt(null)
    setRecoveryOpen(false)
    setDiscardConfirmOpen(false)
    setCheckoutIntent(null)
    toast.info(t('posPage.pendingAttemptDiscarded'))
  }

  /** The discard needs a confirmation of its own: closing the window never drops the attempt. */
  function requestDiscardPendingAttempt() {
    setDiscardConfirmOpen(true)
  }

  /** The cashier confirms that an earlier attempt with other content must be dropped. */
  function discardConflictingAttempt() {
    if (!userId) return
    clearIntent({ tenantId, userId, kind: conflictNotice.kind,billId:conflictNotice.kind==='sale'?restaurantOrderId??undefined:undefined })
    setConflictNotice({ open: false, kind: 'sale' })
    setCheckoutIntent(null)
    toast.info(t('posPage.earlierAttemptDiscarded'))
  }

  /**
   * Drops the hold that was recalled into the cart.
   *
   * A hold that is not in the cart anymore must not be consumed by the next sale: the
   * cart was emptied, it was replaced by another cart, or the hold was deleted
   * (station 1.10, D1).
   */
  function clearRecalledHold() {
    setRecalledHeldSaleId(null)
    setRecalledHoldQuantities({})
    setRecalledHoldRevision(null)
    setRecalledHoldWarehouseId(null)
  }

  /**
   * True when a hold still reserves its quantity: it is not expired.
   *
   * An expired hold is not reserved any more, so its quantity was never subtracted from
   * the stock of the item list (station 1.10, R4).
   */
  function isHoldActive(expiresAt: string | null | undefined): boolean {
    if (!expiresAt) return false
    const expiresAtMs = new Date(expiresAt).getTime()
    return Number.isFinite(expiresAtMs) && expiresAtMs > Date.now()
  }

  /**
   * The quantity of a recalled hold that is free again for an item.
   *
   * Only the quantity the item list really took away is free again: a hold of another
   * warehouse was never subtracted there, and the net of the list is clamped at zero
   * (station 1.10, R4).
   */
  function holdAddBackFor(
    item: Item,
    holdQuantity: number,
    holdWarehouseId: string | null | undefined,
    holdExpiresAt: string | null | undefined,
  ): number {
    return recalledHoldAddBack(
      {
        availableStock: parseFloat(item.availableStock),
        currentStock: parseFloat(item.currentStock),
        reservedStock: parseFloat(item.reservedStock),
      },
      {
        holdQuantity,
        holdInSameWarehouse: !!holdWarehouseId && holdWarehouseId === posWarehouse?.id,
        holdActive: isHoldActive(holdExpiresAt),
      },
    )
  }

  /**
   * The stock of an item that is free for the cart.
   *
   * The recalled hold still reserves its quantity until the sale consumes it, so that
   * quantity is free again for the cart that recalled it (station 1.10, F8, R4).
   */
  function availableStockFor(item: Item): number {
    const stock = parseFloat(item.availableStock)
    if (!item.trackStock || !recalledHeldSaleId) return stock
    return stock + holdAddBackFor(
      item,
      recalledHoldQuantities[item.id] ?? 0,
      recalledHoldWarehouseId,
      recalledHoldRevision,
    )
  }

  const bookingSale = {
    cart, selectedCustomer, selectedVehicle, pendingVehicle, showMismatchDialog, mismatchInfo,
    saleDiscount, showDiscountModal, loyaltyPointsToRedeem, showLoyaltyRedeem, restaurantOrderId,
    selectedTableId, tipAmount, showPayment, paymentMethod, amountPaid, tenders, creditAmount,
    customerCredit, giftCardLookupLoading, giftCardNumber, giftCardInfo, checkoutIntent, isReturnMode,
    refundMethod, returnAgainstSale, refundableTenders, refundBasis, depositApplied,
    depositReturnBasis, depositPriorReturnedTotal,
    returnSale, refundSplit,
    refundSplitEdited, returnRemainingByLine, returnRemainingByItem,
  }
  const bookingImportBlocked = processing || !canImportBookingDraft(bookingSale, posProfile, pendingAttempt)

  function importBookingDraft(draft: BookingPosDraft) {
    if (loading || searchingItems) return 'unavailable'
    if (bookingImportBlocked) return 'dirty'
    const result = prepareBookingImport({ draft, customers, catalogue: items, currencyCode,
      enableKitchenSend: config.enableKitchenSend, itemLabel: item => formatItemLabel(item, company.businessType) })
    if (result.kind !== 'ready') return result.kind
    setCart(result.rows.map((row) => {
      const catalogItem = items.find((item) => item.id === row.itemId)
      return { ...row, isGiftCard: catalogItem ? catalogItem.isGiftCard === true : row.isGiftCard === true }
    }))
    setSelectedCustomer(result.customer)
    setBookingCheckout(draft)
    setExcessChoice(undefined)
    return 'imported'
  }

  /**
   * Reads the draft of the booking again after a refusal of the deposit that
   * means the draft changed (station 4.11). The cart stays as the cashier left
   * it; the deposit and the excess options of the screen follow the new draft.
   */
  async function reloadBookingDepositDraft() {
    const appointment = bookingCheckout?.appointment
    if (!appointment || !bookingCheckout?.deposit || !activeBranchId) return
    try {
      const query = new URLSearchParams({
        branchId: activeBranchId,
        expectedVersion: String(appointment.version),
      })
      const draft = await bookingRequest<BookingPosDraft>(
        `${bookingApi}/${encodeURIComponent(appointment.id)}/pos-draft?${query}`,
      )
      setBookingCheckout(draft)
      setExcessChoice(undefined)
    } catch {
      // The refusal already tells the cashier the deposit changed; a failed
      // reload keeps the draft on screen so the cashier can still review the cart.
    }
  }

  function addToCart(item: Item) {
    if (cancelOutcomeUnknownNow()) return
    if (requestedBill?.selection) return
    // The register of a restaurant writes the order of the restaurant: a
    // product the role of the person may not order is never added.
    //
    // A return is not an order of the restaurant: the lines of a return are
    // the lines of the invoice that is returned, and the role that processes
    // the returns may add them without taking the orders. Outside the return
    // the gate of the taking of the orders stays the one it was.
    const mayAddToCart = isReturnMode ? canProcessReturns : canTakeRestaurantOrders
    if (config.enableKitchenSend && !mayAddToCart) return
    // Serial-tracked items need serial picker first
    if (item.trackSerialNumbers && !isReturnMode) {
      setSerialPickerItem(item)
      return
    }

    // A serial-tracked item cannot be returned without its invoice: the
    // serials of the units that come back live on the invoice-backed return.
    if (item.trackSerialNumbers && isReturnMode && !returnAgainstSale) {
      toast.warning(t('posPage.serialReturnRequiresInvoice'))
      return
    }

    // Supermarket: weighable items need weight input first
    if (config.enableWeighableItems && item.isWeighable && !isReturnMode) {
      setWeightInputItem(item)
      return
    }

    // Restaurant: check for modifiers before adding
    if (config.enableModifiers && !isReturnMode) {
      setModifierPickerItem(item)
      setShowModifierPicker(true)
      return
    }

    addToCartDirect(item)
  }

  function addToCartWithWeight(item: Item, weight: number) {
    if (cancelOutcomeUnknownNow()) return
    const weightedPriceText = computeWeightedLinePrice(item.sellingPrice, weight, currencyCode)
    const total = Number(weightedPriceText)
    setCart([...cart, {
      cartLineId: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      itemId: item.id,
      name: formatItemLabel(item, company.businessType),
      quantity: 1,
      unitPrice: total,
      total,
      weight,
      isWeighable: true,
      taxTemplateId: item.taxTemplateId || null,
      isGiftCard: item.isGiftCard === true,
      // Station 4.3: the people who serve this line.
      performers: performersForNewLine(item.kind).length > 0 ? performersForNewLine(item.kind) : undefined,
      itemKind: item.kind,
    }])
    setWeightInputItem(null)
  }

  function addToCartWithModifiers(modifiers: SelectedModifier[]) {
    if (cancelOutcomeUnknownNow()) return
    if (!modifierPickerItem) return
    const item = modifierPickerItem
    const unitPrice = normalizeCartPrice(
      sumMoney([toAmountText(item.sellingPrice), ...modifiers.map(m => toAmountText(m.price))], currencyCode),
      currencyCode,
    )
    const total = moneyNumber(mulMoney(toAmountText(unitPrice), '1', currencyCode), currencyCode)

    // With modifiers, always add as new line (different modifier combos = different lines)
    const draft: CartItem = {
      cartLineId: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      itemId: item.id,
      name: formatItemLabel(item, company.businessType),
      quantity: 1,
      unitPrice,
      total,
      modifiers: modifiers.length > 0 ? modifiers : undefined,
      taxTemplateId: item.taxTemplateId || null,
      isGiftCard: item.isGiftCard === true,
      // Station 4.3: the people who serve this line.
      performers: performersForNewLine(item.kind).length > 0 ? performersForNewLine(item.kind) : undefined,
      itemKind: item.kind,
    }
    if (config.enableKitchenSend) {
      void saveRestaurantLine(draft)
    } else {
      setCart(previous => [...previous, draft])
    }

    setModifierPickerItem(null)
    setShowModifierPicker(false)
  }

  function addToCartWithSerials(serialIds: string[]) {
    if (cancelOutcomeUnknownNow()) return
    if (!serialPickerItem) return
    const item = serialPickerItem
    const price = normalizeCartPrice(item.sellingPrice, currencyCode)
    const quantity = serialIds.length
    const total = moneyNumber(mulMoney(toAmountText(price), String(quantity), currencyCode), currencyCode)

    // Serial-tracked items always add as a new line (never combine)
    setCart(prev => [...prev, {
      cartLineId: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      itemId: item.id,
      name: formatItemLabel(item, company.businessType),
      quantity,
      unitPrice: price,
      total,
      taxTemplateId: item.taxTemplateId || null,
      serialNumberIds: serialIds,
      isGiftCard: item.isGiftCard === true,
      // Station 4.3: the people who serve this line.
      performers: performersForNewLine(item.kind).length > 0 ? performersForNewLine(item.kind) : undefined,
      itemKind: item.kind,
    }])
    setSerialPickerItem(null)
  }

  function addToCartDirect(item: Item) {
    const price = normalizeCartPrice(item.sellingPrice, currencyCode)
    // F8: the quantity of the recalled hold is free again while the hold is in the cart.
    const stock = availableStockFor(item)
    // Station 4.3: the people who serve the new line. Two lines of the same
    // item and the same price are only merged when they are served by the
    // same people with the same shares.
    const newPerformers = performersForNewLine(item.kind)
    const applyCart = (next: CartItem[]) => {
      cartRef.current = next
      setCart(next)
    }

    if (isReturnMode) {
      // The toast is fired before setCart: a side effect inside a state
      // updater runs during render, warns React, and fires twice in StrictMode.
      const prev = cartRef.current
      // Manual entry (owner decision): the return is not tied to an invoice,
      // so the line comes from the grid itself. It carries the catalogue
      // price of the item (the cashier may edit it on the line) and the
      // quantity of a return line is negative. A line without an invoice has
      // no original line of a sale and no people of its own.
      if (!returnAgainstSale) {
        const existing = prev.find(c =>
          c.itemId === item.id &&
          cartPricesEqual(c.unitPrice, price, currencyCode) &&
          !c.originalSaleItemId &&
          !c.serialNumberIds?.length &&
          !c.performers?.length,
        )
        if (existing) {
          const mergedQuantity = addCartQuantity(existing.quantity, -1)
          if (mergedQuantity === null) {
            toast.error(t('posPage.quantityNotStorable', { name: existing.name }))
            return
          }
          applyCart(prev.map(c =>
            c.cartLineId === existing.cartLineId
              ? {
                  ...c,
                  quantity: mergedQuantity,
                  total: moneyNumber(mulMoney(toAmountText(c.unitPrice), String(mergedQuantity), currencyCode), currencyCode),
                }
              : c
          ))
          return
        }
        toast.success(t('posPage.itemAddedForReturn', { name: item.name }))
        applyCart([...prev, {
          cartLineId: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          itemId: item.id,
          name: formatItemLabel(item, company.businessType),
          quantity: -1,
          unitPrice: price,
          total: moneyNumber(mulMoney(toAmountText(price), '-1', currencyCode), currencyCode),
          taxTemplateId: item.taxTemplateId || null,
          isGiftCard: item.isGiftCard === true,
          performers: undefined,
          itemKind: item.kind,
        }])
        return
      }

      // Station QA (fix round 3, P2-4): the line the cashier adds from the
      // grid is mapped to the line of the LOADED INVOICE, and not to a line
      // of the cart: a line that was removed from the cart is still a line
      // of the invoice, and what is left of it is still known. The line that
      // is added carries the id of the line of the invoice and the price it
      // was sold for, and the quantity of the cart can never be more than
      // what is left of that line of the invoice.
      const invoiceLines = invoiceLinesOf(item.id, price)
      if (invoiceLines.length === 0) {
        // The item was never sold on this invoice: there is nothing of it
        // to return.
        toast.warning(t('posPage.returnQuantityLimited', {
          name: item.name,
          countText: '0',
        }))
        return
      }

      // The line of the invoice that still has room for one more unit. The
      // line of the same price comes first, and a line that was returned
      // in full is left out.
      const withRoom = invoiceLines.find((line) => {
        const remainingOfLine = returnRemainingByLine[line.id]
          ?? returnRemainingByItem[line.itemKey]
        if (remainingOfLine === undefined) return false
        const already = sumCartQuantities(
          prev.filter(c => c.originalSaleItemId === line.id).map(c => c.quantity),
        ) ?? 0
        const wanted = addCartQuantity(already, -1) ?? already
        const capped = capReturnQuantity({
          wanted,
          alreadyInCart: 0,
          remaining: remainingOfLine,
        })
        return Math.min(0, capped - already) < 0
      })
      const invoiceLine = withRoom ?? invoiceLines[0]
      const invoiceLineId = invoiceLine.id
      const linePrice = invoiceLine.unitPrice
      const remaining = returnRemainingByLine[invoiceLineId]
        ?? returnRemainingByItem[invoiceLine.itemKey]
      if (remaining === undefined) {
        // What is left of the line is unknown, so the line is not offered:
        // the original quantity is never used instead.
        toast.warning(t('posPage.returnQuantityLimited', {
          name: item.name,
          countText: '0',
        }))
        return
      }

      // What the cart already carries for that line of the invoice. The
      // other lines of the same line of the invoice are counted too (a
      // serial line is one line per serial), so the cap is the cap of the
      // invoice and not the cap of one line.
      const alreadyForLine = sumCartQuantities(
        prev
          .filter(c => c.originalSaleItemId === invoiceLineId)
          .map(c => c.quantity),
      ) ?? 0
      const wantedForLine = addCartQuantity(alreadyForLine, -1) ?? alreadyForLine
      const cappedTotal = capReturnQuantity({
        wanted: wantedForLine,
        alreadyInCart: 0,
        remaining,
      })
      // The extra quantity the line of the invoice still has room for. It
      // is never positive: a line of a return never carries more than it
      // did.
      const extra = Math.min(0, cappedTotal - alreadyForLine)
      if (extra === 0) {
        // Nothing is left of that line of the invoice: it was returned in
        // full, or the cart already carries all of it.
        toast.warning(t('posPage.returnQuantityLimited', {
          name: item.name,
          countText: String(Math.abs(cappedTotal)),
        }))
        return
      }

      // Station 4.3: a return line is only merged with a line of the same
      // original sale. A line of a serial is never touched: the serial of
      // a line is chosen on the line itself.
      const existing = prev.find(c =>
        c.originalSaleItemId === invoiceLineId &&
        !c.serialNumberIds?.length,
      )

      const mergedQuantity = existing ? addCartQuantity(existing.quantity, extra) : null
      if (existing && mergedQuantity === null) {
        toast.error(t('posPage.quantityNotStorable', { name: existing.name }))
        return
      }
      if (existing) {
        applyCart(prev.map(c =>
          c.cartLineId === existing.cartLineId
            ? {
                ...c,
                quantity: mergedQuantity as number,
                total: moneyNumber(mulMoney(toAmountText(c.unitPrice), String(mergedQuantity), currencyCode), currencyCode),
              }
            : c
        ))
      } else {
        toast.success(t('posPage.itemAddedForReturn', { name: item.name }))
        applyCart([...prev, {
          cartLineId: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          itemId: item.id,
          name: formatItemLabel(item, company.businessType),
          quantity: extra,
          unitPrice: linePrice,
          total: moneyNumber(mulMoney(toAmountText(linePrice), String(extra), currencyCode), currencyCode),
          // Station QA (fix round 3, P2-4): the line of the invoice this
          // line comes from. The server matches the return of the invoice
          // on this id, and the screen caps the quantity of the line with
          // what is left of it.
          originalSaleItemId: invoiceLineId,
          isGiftCard: item.isGiftCard === true,
          // Station 4.3: a line the cashier adds from the grid does not
          // belong to a line of the original sale, so it has no people of
          // its own. The server copies the people of the original line
          // only when the match is unambiguous.
          performers: undefined,
        }])
      }
      return
    }

    if (item.trackStock && stock <= 0) {
      toast.error(t('posPage.outOfStock'))
      return
    }

    setCart(prev => {
      const existing = prev.find(c =>
        c.itemId === item.id &&
        cartPricesEqual(c.unitPrice, price, currencyCode) &&
        performersSignature(c.performers) === performersSignature(newPerformers),
      )
      const totalInCart = sumCartQuantities(prev.filter(c => c.itemId === item.id).map(c => c.quantity)) ?? 0

      if (item.trackStock && totalInCart >= stock) {
        toast.warning(t('posPage.notEnoughStock'))
        return prev
      }

      const mergedQuantity = existing ? addCartQuantity(existing.quantity, 1) : null
      if (existing && mergedQuantity === null) {
        toast.error(t('posPage.quantityNotStorable', { name: existing.name }))
        return prev
      }

      if (existing) {
        return prev.map(c =>
          c.cartLineId === existing.cartLineId
            ? {
                ...c,
                quantity: mergedQuantity as number,
                total: moneyNumber(mulMoney(toAmountText(c.unitPrice), String(mergedQuantity), currencyCode), currencyCode),
              }
            : c
        )
      } else {
        return [...prev, {
          cartLineId: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          itemId: item.id,
          name: formatItemLabel(item, company.businessType),
          quantity: 1,
          unitPrice: price,
          total: price,
          taxTemplateId: item.taxTemplateId || null,
          isGiftCard: item.isGiftCard === true,
          // Station 4.3: the people who serve this line, and the kind of the
          // item (the picker shows on the lines of a service).
          performers: newPerformers.length > 0 ? newPerformers : undefined,
          itemKind: item.kind,
        }]
      }
    })
  }

  function updateQuantity(cartLineId: string, delta: number) {
    if (cancelOutcomeUnknownNow()) return
    const cartItem = cart.find(c => c.cartLineId === cartLineId)
    if (!cartItem) return

    // Serial-tracked items cannot change quantity (must remove and re-add)
    if (cartItem.serialNumberIds?.length) {
      toast.warning(t('posPage.serialChangeHint'))
      return
    }

    const item = items.find(i => i.id === cartItem.itemId)
    if (!item && !isReturnMode) return

    // Station 4.5 (section 1.6): the quantity is adjusted in integer thousandths,
    // the scale of the column. A float sum carries a digit beyond the third
    // decimal (-1.100 + 1 is -0.10000000000000009), which the checkout refuses
    // as not storable, so the return of the cashier is blocked.
    let newQty = addCartQuantity(cartItem.quantity, delta)
    if (newQty === null) {
      toast.error(t('posPage.quantityNotStorable', { name: cartItem.name }))
      return
    }

    if (isReturnMode) {
      // A return line is always negative: stepping a fractional line (-0.5)
      // up to zero or above removes it instead of turning it positive.
      if (newQty >= 0) { removeFromCart(cartLineId); return }
      // Station QA (fix round 1, item 3): the quantity of a line of the cart
      // of a return can never be more than what is left of the line of the
      // original sale it comes from.
      const capped = capReturnLine(cartLineId, newQty, cartItem)
      if (capped !== newQty) {
        if (capped === 0) { removeFromCart(cartLineId); return }
        toast.warning(t('posPage.returnQuantityLimited', {
          name: cartItem.name,
          countText: String(Math.abs(capped)),
        }))
        newQty = capped
      }
    } else {
      if (newQty <= 0) return
    }

    if (!isReturnMode && item && item.trackStock) {
      const totalInCart = sumCartQuantities(
        cart.filter(c => c.itemId === cartItem.itemId).map(c => c.quantity),
      )
      if (totalInCart === null) {
        toast.error(t('posPage.quantityNotStorable', { name: cartItem.name }))
        return
      }
      // F8: the quantity of the recalled hold is free again while the hold is in the cart.
      const availableStock = availableStockFor(item)
      const totalAfterStep = addCartQuantity(totalInCart, delta)
      if (totalAfterStep === null) {
        toast.error(t('posPage.quantityNotStorable', { name: cartItem.name }))
        return
      }
      if (totalAfterStep > availableStock) {
        toast.warning(t('posPage.notEnoughStock'))
        return
      }
    }

    if (cartItem.restaurantOrderItemId) return void correctLine(cartItem,{quantity:newQty})
    setCart(cart.map(c =>
      c.cartLineId === cartLineId
        ? {
            ...c,
            quantity: newQty,
            total: moneyNumber(mulMoney(toAmountText(c.unitPrice), String(newQty), currencyCode), currencyCode),
          }
        : c
    ))
  }

  // Station 4.3: the people who serve a line of the cart. The line keeps
  // its place in the cart: only its performers change.
  function updatePerformers(cartLineId: string, performers: PerformerShare[]) {
    if (cancelOutcomeUnknownNow()) return
    const line = cart.find(row => row.cartLineId === cartLineId)
    if (line?.restaurantOrderItemId) return void correctLine(line,{performers})
    setCart(cart.map(c =>
      c.cartLineId === cartLineId ? { ...c, performers } : c
    ))
  }

  function removeFromCart(cartLineId: string) {
    if (cancelOutcomeUnknownNow()) return
    const line = cart.find(row => row.cartLineId === cartLineId)
    if (line?.restaurantOrderItemId) return void correctLine(line,{quantity:0})
    const next = cart.filter(c => c.cartLineId !== cartLineId)
    setCart(next)
    // D1: the cart is empty, so the hold is not in it anymore.
    if (next.length === 0) clearRecalledHold()
  }

  function updatePrice(cartLineId: string, newPrice: number) {
    if (cancelOutcomeUnknownNow()) return
    if (isNaN(newPrice) || newPrice <= 0) {
      toast.error(t('posPage.priceMustBePositive'))
      return
    }
    const normalizedPrice = normalizeCartPrice(newPrice, currencyCode)
    const line = cart.find(row => row.cartLineId === cartLineId)
    if (line?.restaurantOrderItemId) return void correctLine(line,{unitPrice:toAmountText(normalizedPrice)})
    setCart(cart.map(c =>
      c.cartLineId === cartLineId
        ? {
            ...c,
            unitPrice: normalizedPrice,
            total: moneyNumber(mulMoney(toAmountText(normalizedPrice), String(c.quantity), currencyCode), currencyCode),
          }
        : c
    ))
  }

  // Station QA (fix round 3, P2-4): the lines of the LOADED INVOICE that
  // carry an item. The lines are looked for in the invoice that was loaded
  // for the return, and not in the cart: a line that was removed from the
  // cart is still a line of the invoice, and what is left of it is still
  // known.
  //
  // The line of the same price comes first, and the line of the same item
  // comes next, when the price of the item has changed since the sale.
  function invoiceLinesOf(itemId: string, unitPrice: number): { id: string; unitPrice: number; itemKey: string }[] {
    const lines = returnAgainstSale?.items ?? []
    const samePrice = lines.filter(l =>
      l.itemId === itemId && cartPricesEqual(l.unitPrice, unitPrice, currencyCode),
    )
    const otherPrice = lines.filter(l =>
      l.itemId === itemId && !cartPricesEqual(l.unitPrice, unitPrice, currencyCode),
    )
    return [...samePrice, ...otherPrice].map(line => ({
      id: line.id,
      unitPrice: parseFloat(line.unitPrice),
      itemKey: invoiceItemKey(line.itemId, line.itemName),
    }))
  }

  // Station QA (fix round 1, item 3): the quantity a line of the cart of a
  // return may carry. The invoice holds the line once, and the returns that
  // were already posted took part of it away, so the quantity of the line
  // can never be more than what is left of it. The other lines of the same
  // line of the invoice are counted (a serial line is one line per serial),
  // so the cap is the cap of the invoice and not the cap of one line.
  function capReturnLine(cartLineId: string, wanted: number, cartItem: CartItem): number {
    const originalLineId = cartItem.originalSaleItemId
    if (!originalLineId) return wanted
    const remaining = returnRemainingByLine[originalLineId]
      // Station QA (fix round 3, P2-5): a line of the invoice that carries no
      // id is looked up by its item. What is left of it is still known, and
      // the quantity that was sold is never used instead.
      ?? returnRemainingByItem[invoiceItemKey(cartItem.itemId || null, cartItem.name)]
    if (remaining === undefined) return wanted

    const others = sumCartQuantities(
      cart
        .filter(c => c.cartLineId !== cartLineId && c.originalSaleItemId === originalLineId)
        .map(c => c.quantity),
    )
    if (others === null) return wanted

    return capReturnQuantity({ wanted, alreadyInCart: others, remaining })
  }

  function setQuantityDirectly(cartLineId: string, newQty: number) {
    if (cancelOutcomeUnknownNow()) return
    const cartItem = cart.find(c => c.cartLineId === cartLineId)
    if (!cartItem) return

    // Station 4.5 (section 1.6): the quantity the cashier typed is read as the
    // decimal the column stores. A quantity that carries more than three
    // decimals is refused here, not at the checkout.
    let quantity = normalizeCartQuantity(newQty)
    if (quantity === null) {
      toast.error(t('posPage.quantityNotStorable', { name: cartItem.name }))
      return
    }
    if (quantity === 0) { removeFromCart(cartLineId); return }
    // Return Manual Entry: a line of a return carries the goods that go back,
    // so its quantity is stored negative. The cashier types the count as a
    // positive number, and the screen reads it as a return.
    if (isReturnMode && quantity > 0) quantity = -quantity

    // Station QA (fix round 1, item 3): the typed quantity is capped by what
    // is left of the line of the original sale.
    if (isReturnMode) {
      const capped = capReturnLine(cartLineId, quantity, cartItem)
      if (capped !== quantity) {
        if (capped === 0) { removeFromCart(cartLineId); return }
        toast.warning(t('posPage.returnQuantityLimited', {
          name: cartItem.name,
          countText: String(Math.abs(capped)),
        }))
        quantity = capped
      }
    }
    if (cartItem.restaurantOrderItemId) return void correctLine(cartItem, { quantity })
    setCart(cart.map(c =>
      c.cartLineId === cartLineId
        ? {
            ...c,
            quantity,
            total: moneyNumber(mulMoney(toAmountText(c.unitPrice), String(quantity), currencyCode), currencyCode),
          }
        : c
    ))
  }

  useEffect(() => {
    function onSplitVersion(event: Event) {
      if (cancelOutcomeUnknownNow()) return
      const change = (event as CustomEvent<SplitVersionChange>).detail
      const previous = restaurantQueue.current()
      if (!restaurantQueue.acceptSplitVersion(change)) return
      const bill = restaurantQueue.current()!
      setRestaurantVersion(review => adoptSplitReview(review, previous, bill))
      void refreshRestaurantVersion().catch(() => {})
    }
    window.addEventListener('pos:split-version', onSplitVersion)
    return () => window.removeEventListener('pos:split-version', onSplitVersion)
  }, [restaurantQueue, refreshRestaurantVersion, cancelOutcomeUnknownNow])

  useEffect(() => {
    function onSplitCompleted(event: Event) {
      const { orderId, saleId } = (event as CustomEvent<{orderId:string;saleId:string}>).detail
      runPostSaleSteps({kind:'split-complete'},saleId)
      if (orderId !== restaurantOrderId || cancelOutcomeUnknownNow()) return
      // The last invoice already released the table in the sale transaction.
      setLastSaleId(saleId)
      setShowPayment(false)
      clearCart()
    }
    window.addEventListener('pos:split-completed', onSplitCompleted)
    return () => window.removeEventListener('pos:split-completed', onSplitCompleted)
  })

  function clearCart() {
    if (cancelOutcomeUnknownNow()) return
    setBookingCheckout(undefined)
    setExcessChoice(undefined)
    saleGeneration.current += 1
    const initial = createInitialSaleState(posProfile)
    cartRef.current = initial.cart
    setCart(initial.cart)
    setSelectedCustomer(initial.selectedCustomer)
    setSelectedVehicle(initial.selectedVehicle)
    setPendingVehicle(initial.pendingVehicle)
    setShowMismatchDialog(initial.showMismatchDialog)
    setMismatchInfo(initial.mismatchInfo)
    setSaleDiscount(initial.saleDiscount)
    setShowDiscountModal(initial.showDiscountModal)
    setLoyaltyPointsToRedeem(initial.loyaltyPointsToRedeem)
    setShowLoyaltyRedeem(initial.showLoyaltyRedeem)
    setRestaurantOrderId(initial.restaurantOrderId)
    setSelectedTableId(initial.selectedTableId)
    setTipAmount(initial.tipAmount)
    setShowPayment(initial.showPayment)
    setPaymentMethodValue(initial.paymentMethod)
    setAmountPaidValue(initial.amountPaid)
    setTenders(initial.tenders)
    setCreditAmount(initial.creditAmount)
    setCustomerCredit(initial.customerCredit)
    setGiftCardLookupLoading(initial.giftCardLookupLoading)
    setGiftCardNumber(initial.giftCardNumber)
    setGiftCardInfo(initial.giftCardInfo)
    setCheckoutIntent(initial.checkoutIntent)
    setIsReturnMode(initial.isReturnMode)
    setRefundMethod(initial.refundMethod)
    setReturnAgainstSale(initial.returnAgainstSale)
    setRefundableTenders(initial.refundableTenders)
    setRefundBasis(initial.refundBasis)
    setDepositApplied(initial.depositApplied)
    setDepositReturnBasis(initial.depositReturnBasis)
    setDepositPriorReturnedTotal(initial.depositPriorReturnedTotal)
    setReturnSale(initial.returnSale)
    setRefundSplit(initial.refundSplit)
    setRefundSplitEdited(initial.refundSplitEdited)
    setReturnRemainingByLine(initial.returnRemainingByLine)
    setReturnRemainingByItem(initial.returnRemainingByItem)
    setRestaurantQueue(createRestaurantQueue(restaurantFetch,()=>actorRef.current))
    setRestaurantError('')
    clearRecalledHold()
    if (userId) {
      // An attempt that was never settled is not dropped by a cart action: the cashier must
      // resend it or discard it, otherwise a second sale could be created (station 1.10, F1).
      const pending =
        getPendingAttempt({ tenantId, userId, kind: 'sale',billId:restaurantOrderId??undefined }) ??
        getPendingAttempt({ tenantId, userId, kind: 'return' })
      if (pending) {
        setPendingAttempt(pending)
        setRecoveryOpen(true)
        toast.warning(t('posPage.earlierCheckoutUnconfirmed'))
      } else {
        clearIntent({ tenantId, userId, kind: 'sale',billId:restaurantOrderId??undefined })
        clearIntent({ tenantId, userId, kind: 'return' })
      }
    }
  }

  // ─── Restaurant Functions ───────────────────────────────────

  async function updateRestaurantHeader(fields: object, apply: () => void) {
    if (cancelOutcomeUnknownNow()) return false
    if (!restaurantOrderId) {
      apply()
      return false
    }
    if (restaurantQueue.pending()) return false
    setRestaurantPending(true)
    setRestaurantError('')
    try {
      await restaurantQueue.header(fields)
      apply()
      return true
    } catch {
      setRestaurantError(kitchenText('saveFailed'))
      return false
    } finally {
      setRestaurantPending(restaurantQueue.pending())
    }
  }
  async function confirmRestaurantDelivery(body: DeliveryConfirmBody) {
    if (!restaurantOrderId) return null
    if (restaurantQueue.pending()) return null
    setRestaurantPending(true)
    setRestaurantError('')
    try {
      return await restaurantQueue.confirmDelivery(body)
    } catch (error) {
      if (error && typeof error === 'object' && 'refusal' in error) {
        throw error
      }
      setRestaurantError(kitchenText('saveFailed'))
      return null
    } finally {
      setRestaurantPending(restaurantQueue.pending())
    }
  }

  function selectCustomer(customer: Customer | null) {
    if (cancelOutcomeUnknownNow()) return
    if (customer?.id !== selectedCustomer?.id) paymentGeneration.current += 1
    void updateRestaurantHeader({ customerId: customer?.id ?? null }, () => setSelectedCustomer(customer))
  }

  const currentBill = restaurantQueue.current()
  const allowTableReassignment = currentBill?.status === 'closed' && currentBill.orderType === 'dine_in' &&
    !currentBill.tableId && !currentBill.paid && !currentBill.saleId

  async function changeService(type: typeof orderType, tableId: string | null) {
    if (cancelOutcomeUnknownNow()) return
    if (restaurantQueue.pending()) return
    setRestaurantError('')
    if (restaurantOrderId) {
      setRestaurantPending(true)
      try {
        if (allowTableReassignment && type === 'dine_in' && tableId) {
          await restaurantQueue.header({tableId})
        } else {
          await restaurantQueue.changeService({ orderType: type, tableId })
        }
      } catch {
        setRestaurantError(kitchenText(tableUnavailable.current ? 'tableUnavailable' : 'assignmentFailed'))
        return
      } finally {
        setRestaurantPending(restaurantQueue.pending())
      }
    }
    setOrderType(type)
    setSelectedTableId(tableId)
  }

  function handleTableSelect(tableId: string) {
    void changeService('dine_in', selectedTableId === tableId ? null : tableId)
  }

  async function correctLine(line: CartItem, fields: {
    quantity?: number; affectedSentQuantity?: number; performers?: PerformerShare[]; unitPrice?: string
  }, cancellationReason?: string) {
    if (cancelOutcomeUnknownNow()) return
    if (!line.restaurantOrderItemId || restaurantQueue.pending()) return
    if (!cancellationReason && ((fields.quantity ?? line.quantity) < (line.sentQuantity ?? 0) || fields.affectedSentQuantity)) {
      setWithdrawal({line, fields})
      return
    }
    setRestaurantPending(true)
    setRestaurantError('')
    try {
      const result = await restaurantQueue.correct(line.restaurantOrderItemId,{...fields,cancellationReason})
      if (!result.items.length) clearCart()
      else setCart(result.items.map(item => {
        const original = cart.find(row => row.restaurantOrderItemId === item.id)
        const draft = original ?? { ...line, cartLineId: crypto.randomUUID() }
        const unitPrice = moneyNumber(item.unitPrice ?? toAmountText(draft.unitPrice), currencyCode)
        return withConfirmedQuantity({ ...draft, unitPrice,
          total: moneyNumber(mulMoney(toAmountText(unitPrice),String(item.quantity),currencyCode),currencyCode),
          notes: item.notes ?? undefined,
          modifiers: item.modifiers?.map(mod => ({...mod,groupId:'',groupName:'',price:moneyNumber(mod.price,currencyCode)})),
          performers: item.id === line.restaurantOrderItemId ? fields.performers ?? draft.performers : draft.performers,
        },item)
      }))
      setWithdrawal(null)
      setEditingInstructions(null)
      if (cancellationReason) toast.success(kitchenText('withdrawalConfirmed'))
    } catch {
      setRestaurantError(kitchenText('saveFailed'))
    } finally {
      setRestaurantPending(restaurantQueue.pending())
    }
  }

  function withConfirmedQuantity(draft: CartItem, line: ConfirmedLine): CartItem {
    return { ...draft, restaurantOrderItemId: line.id, quantity: line.quantity,
      sentQuantity: line.sentQuantity, unsentQuantity: line.unsentQuantity, voidedQuantity: line.voidedQuantity }
  }

  async function saveRestaurantLine(draft: CartItem) {
    if (cancelOutcomeUnknownNow()) return
    if (requestedBill?.selection) return
    // The order of the restaurant is written by the people who may take
    // orders: the route of the order refuses the others.
    if (!canTakeRestaurantOrders) return
    setRestaurantPending(true)
    setRestaurantError('')
    try {
      const bill = await restaurantQueue.add({
        orderType, customerId: selectedCustomer?.id, posOpeningEntryId: activeShift?.id,
        tipAmount: toAmountText(tipAmount),
        ...(saleDiscount.value > 0 && {discountType:saleDiscount.type, discountValue:toAmountText(saleDiscount.value),
          discountReason:saleDiscount.reason}),
        tableId: orderType === 'dine_in' ? selectedTableId ?? undefined : undefined,
      }, {
        itemId: draft.itemId, quantity: draft.quantity, unitPrice: moneyText(toAmountText(draft.unitPrice), currencyCode),
        modifiers: draft.modifiers?.map(({ id }) => ({ id })), performers: draft.performers,
      })
      setRestaurantOrderId(bill.id)
      setCart(previous => {
        const known = new Set(previous.map(row => row.restaurantOrderItemId))
        const added = bill.items.find(row => !known.has(row.id))
        return added ? [...previous, withConfirmedQuantity(draft, added)] : previous
      })
    } catch {
      setRestaurantError(kitchenText(tableUnavailable.current ? 'tableUnavailable' : 'saveFailed'))
    } finally {
      setRestaurantPending(restaurantQueue.pending())
    }
  }

  async function handleSendToKitchen() {
    if (cancelOutcomeUnknownNow()) return
    if (!restaurantOrderId || !cart.length || restaurantQueue.pending()) return
    setRestaurantPending(true)
    setRestaurantError('')
    try {
      const { order, sentQuantity, batch, stationSummaries, fallbackWarnings } = await restaurantQueue.send()
      if (sentQuantity && batch?.id) window.dispatchEvent(new CustomEvent(creationEvent,{detail:batch.id}))
      setCart(previous => previous.map(draft => {
        const confirmed = order.items.find(line => line.id === draft.restaurantOrderItemId)
        return confirmed ? withConfirmedQuantity(draft, confirmed) : draft
      }))
      // The feedback reads only what the server accepted for this send: the
      // stations that took quantities, and a warning when items the routing
      // could not place landed in General. An explicit General assignment is
      // no fallback, and an empty send keeps its own message.
      const screenLocale = locale === 'ar' ? 'ar' : 'en'
      if (sentQuantity) {
        const stations = formatAcceptedStations(stationSummaries ?? [], screenLocale)
        toast.success(stations ? kitchenText('sentToStations', { stations }) : t('posPage.itemsSentToKitchen'))
        const fallback = formatFallbackStations(fallbackWarnings ?? [], stationSummaries ?? [], screenLocale)
        if (fallback) toast.warning(kitchenText('fallbackToGeneral', { stations: fallback }))
      } else {
        toast.success(kitchenText('nothingToSend'))
      }
    } catch {
      setRestaurantError(kitchenText('sendFailed'))
    } finally {
      setRestaurantPending(restaurantQueue.pending())
    }
  }

  async function holdSale() {
    if (bookingCheckout?.appointment) return
    if (config.enableKitchenSend) return
    if (cart.length === 0) return
    setHoldingInProgress(true)
    try {
      // F9: a cart that came from a recalled hold is held again in that hold, not in a
      // new one: two active holds would reserve the same stock twice and the checkout
      // would fail on the second reservation.
      const reHoldId = recalledHeldSaleId
      const res = await fetch(reHoldId ? `/api/held-sales/${reHoldId}` : '/api/held-sales', {
        method: reHoldId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: selectedCustomer?.id,
          vehicleId: selectedVehicle?.id,
          warehouseId: posWarehouse?.id,
          // Station 1.8: the shift the cart is held in. The server takes the
          // branch and the stock location of the hold from it.
          posOpeningEntryId: activeShift?.id,
          cartItems: cart,
          subtotal,
          // R2: the revision of the hold that is updated. Another cashier that re-held
          // the cart in the meantime renewed it: the server refuses this update then.
          ...(reHoldId ? { heldSaleRevision: recalledHoldRevision ?? undefined } : {}),
        }),
      })
      if (res.ok) {
        const held = (await res.json()) as { holdNumber?: string; expiresAt?: string }
        // R2: the re-hold renews the expiry of the hold, so the copy of the cashier gets
        // the new revision.
        if (reHoldId && held.expiresAt) setRecalledHoldRevision(held.expiresAt)
        toast.success(
          reHoldId
            ? t('posPage.holdUpdated', { holdNumber: held.holdNumber ?? '' })
            : t('posPage.saleHeldAs', { holdNumber: held.holdNumber ?? '' })
        )
        clearCart()
        fetchHeldSales()
      } else {
        const error = (await res.json().catch(() => ({}))) as { error?: string; reason?: string }
        // R2: the hold was changed by another cashier: the cart stays, the cashier has to
        // recall the hold again before it is held or paid.
        // Station 1.8: a rule conflict of the server carries a stable reason and
        // its own message (a shift that does not fit this hold, a branch that does
        // not fit this cart): that message is the one the cashier has to read.
        // Station 4.3: a refused line of performers has a message of its own, in
        // the language of the cashier and in percent.
        const performersError = performersErrorMessage(error)
        toast.error(
          performersError
            ? performersError
            : res.status === 409 && !error.reason
              ? t('posPage.holdChangedByAnotherCashier')
              : error.error || t('posPage.failedToHoldSale')
        )
      }
    } catch (error) {
      console.error('Error holding sale:', error)
      toast.error(t('posPage.failedToHoldSale'))
    } finally {
      setHoldingInProgress(false)
    }
  }

  function recallHeldSale(heldSale: HeldSale) {
    if (config.enableKitchenSend) return
    if (cart.length > 0) {
      setRecallConfirm({ open: true, heldSale })
      return
    }
    performRecallHeldSale(heldSale)
  }

  async function performRecallHeldSale(heldSale: HeldSale) {
    if ('restaurantBillPartId' in heldSale || 'allocationDigest' in heldSale ||
        heldSale.cartItems.some(item=>'restaurantBillPartLineId' in item || 'quantityShare' in item)){
      toast.error(t('posPage.restaurantOrderPending'))
      return
    }
    const validCartItems: CartItem[] = []
    const invalidItems: string[] = []
    const outOfStockItems: string[] = []
    // Station 4.3: the lines of the hold whose performers are not valid any
    // more. They are shown to the cashier and they lose their performers, so
    // the sale can still go through and the people can be picked again.
    const invalidPerformerLines: string[] = []
    // Station 4.3: the lines of the hold whose people could not be checked
    // against the staff of the branch, because the list of the branch could
    // not be fetched. The people stay on the line and the cashier is warned:
    // the server checks them again when the sale is paid.
    const unverifiedPerformerLines: string[] = []
    // Station 4.3: the check of the people of the hold waits for the list of
    // the staff of the branch when it is still on its way. A person is never
    // dropped because the list was not there yet.
    if (staffStatusRef.current === 'loading') {
      await staffFetchRef.current
    }
    const staffMembers = staffListRef.current
    // The list of the branch is known only when its fetch succeeded. An empty
    // list that was fetched is an answer of its own: nobody of that branch
    // may serve a line.
    const staffKnown = staffStatusRef.current === 'ready'
    const allowedStaffIds = new Set(staffMembers.map((member) => member.id))

    // The quantities the hold reserves. The item list subtracted them from the stock, so
    // the part it really subtracted is free again for the cart that recalls the hold
    // (station 1.10, F8, R4).
    const holdQuantities: Record<string, number> = {}
    for (const heldItem of heldSale.cartItems) {
      if (!heldItem.itemId) continue
      holdQuantities[heldItem.itemId] = (holdQuantities[heldItem.itemId] ?? 0) + Math.abs(heldItem.quantity)
    }

    for (const cartItem of heldSale.cartItems) {
      const item = items.find(i => i.id === cartItem.itemId)
      if (!item) {
        invalidItems.push(cartItem.name)
      } else {
        // Only the quantity the item list really took away is free again: a hold of
        // another warehouse was never subtracted there (station 1.10, R4).
        const availableStock = parseFloat(item.availableStock) + (item.trackStock
          ? holdAddBackFor(item, holdQuantities[item.id] ?? 0, heldSale.warehouseId, heldSale.expiresAt)
          : 0)
        if (item.trackStock && availableStock <= 0) {
          outOfStockItems.push(cartItem.name)
        } else {
          const unitPrice = normalizeCartPrice(cartItem.unitPrice as unknown as MoneyInput, currencyCode)
          const adjustedQty = item.trackStock ? Math.min(cartItem.quantity, availableStock) : cartItem.quantity

          // Station 4.3: the people of the hold are checked again when the
          // hold is recalled. The shares have to add up to 100%, and every
          // person has to be one of the staff of the branch right now.
          const holdPerformers = cartItem.performers ?? []
          let recalledPerformers: PerformerShare[] | undefined =
            holdPerformers.length > 0 ? holdPerformers : undefined
          if (holdPerformers.length > 0) {
            const sharesValid = validatePerformerShares(holdPerformers).ok
            // Station 4.3: the people of the hold are checked against the
            // staff of the branch. Only a person who is known not to be
            // allowed is dropped: when the list of the branch is not known,
            // nobody can be checked, so the people of the line stay and the
            // server checks them again when the sale is paid.
            const notAllowed = staffKnown
              ? holdPerformers.filter((performer) => !allowedStaffIds.has(performer.userId))
              : []
            if (!sharesValid || notAllowed.length > 0) {
              invalidPerformerLines.push(cartItem.name)
              recalledPerformers = undefined
            } else if (!staffKnown) {
              unverifiedPerformerLines.push(cartItem.name)
            }
          }

          validCartItems.push({
            cartLineId: cartItem.cartLineId || `${cartItem.itemId}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            itemId: cartItem.itemId,
            name: cartItem.name,
            quantity: adjustedQty,
            unitPrice,
            total: moneyNumber(mulMoney(toAmountText(unitPrice), String(adjustedQty), currencyCode), currencyCode),
            taxTemplateId: cartItem.taxTemplateId ?? item.taxTemplateId ?? null,
            // The catalogue of the register is authoritative on recall: a hold
            // saved before the classification carries the current one.
            isGiftCard: item.isGiftCard === true,
            // Station 4.3: the hold keeps the performers of its lines, and the
            // sale that consumes the hold checks them again. The people are
            // checked here too: one of them may have left the branch since
            // the hold was taken.
            performers: recalledPerformers,
            itemKind: item.kind,
          })
          if (item.trackStock && adjustedQty < cartItem.quantity) {
            toast.warning(t('posPage.quantityAdjusted', {
            name: cartItem.name,
            countText: String(adjustedQty),
          }))
          }
        }
      }
    }

    if (invalidItems.length > 0) {
      toast.warning(t('posPage.removedUnavailableItems', { items: invalidItems.join(', ') }))
    }
    if (outOfStockItems.length > 0) {
      toast.warning(t('posPage.removedOutOfStockItems', { items: outOfStockItems.join(', ') }))
    }
    if (invalidPerformerLines.length > 0) {
      // Station 4.3: the people of these lines are not valid any more, so
      // the cashier is told which lines have to be picked again.
      toast.warning(t('posPage.recallPerformersInvalid', { lines: invalidPerformerLines.join(', ') }))
    }
    if (unverifiedPerformerLines.length > 0) {
      // Station 4.3: the people of these lines could not be checked against
      // the staff of the branch. They stay on the lines, and the server
      // checks them again when the sale is paid.
      toast.warning(t('posPage.recallPerformersNotVerified', { lines: unverifiedPerformerLines.join(', ') }))
    }

    if (validCartItems.length === 0) {
      toast.error(t('posPage.noValidItemsToRecall'))
      setShowHeldSalesModal(false)
      return
    }

    setCart(validCartItems)
    // Station 4.11: the recalled hold replaces the basket, so the appointment
    // the earlier basket came from is dropped with it, like clearCart does. The
    // deposit of that appointment and the excess choice of its screen must never
    // be applied to the sale of the held items.
    setBookingCheckout(undefined)
    setExcessChoice(undefined)

    if (heldSale.customerId) {
      const cust = customers.find(c => c.id === heldSale.customerId)
      setSelectedCustomer(cust || null)
      if (!cust) toast.info(t('posPage.customerNoLongerExists'))
    } else {
      setSelectedCustomer(null)
    }

    if (heldSale.vehicleId) {
      const veh = vehicles.find(v => v.id === heldSale.vehicleId)
      setSelectedVehicle(veh || null)
      if (!veh) toast.info(t('posPage.vehicleNoLongerExists'))
    } else {
      setSelectedVehicle(null)
    }

    // The quantities of the hold are free again while the hold is in the cart: the hold
    // still reserves them until the sale consumes it (station 1.10, F8).
    setRecalledHoldQuantities(holdQuantities)

    // R2: the revision of the hold the cashier recalled: the moment it expires. The sale
    // and the re-hold send it, so the server can refuse a stale copy of the hold.
    setRecalledHoldRevision(heldSale.expiresAt ?? null)

    // R4: the warehouse of the hold: the stock of another warehouse was never reserved
    // by it, so its quantity is not free again in this warehouse.
    setRecalledHoldWarehouseId(heldSale.warehouseId ?? null)

    // The hold is not deleted here (station 1.10, K4): the sale body carries the hold id and the
    // sale transaction locks the hold, uses it and deletes it.
    setRecalledHeldSaleId(heldSale.id)

    setShowHeldSalesModal(false)
    toast.success(t('posPage.recalled', { holdNumber: heldSale.holdNumber }))
  }

  function deleteHeldSale(id: string) {
    setDeleteHeldConfirm({ open: true, id })
  }

  async function performDeleteHeldSale() {
    if (!deleteHeldConfirm.id) return
    try {
      const res = await fetch(`/api/held-sales/${deleteHeldConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        // D1: the hold that was in the cart is gone, so the cart does not point at it.
        if (deleteHeldConfirm.id === recalledHeldSaleId) clearRecalledHold()
        toast.success(t('posPage.heldSaleDeleted'))
        fetchHeldSales()
      }
    } catch (error) {
      console.error('Error deleting held sale:', error)
      toast.error(t('posPage.failedToDeleteHeldSale'))
    } finally {
      setDeleteHeldConfirm({ open: false, id: null })
    }
  }

  // ─── Return Functions ─────────────────────────────────────────

  async function loadSaleForReturn(sale: SaleForReturn) {
    if (cancelOutcomeUnknownNow()) return
    // Station QA (fix round 3, P2-5): the cart of the return replaces the
    // cart of the cashier only when the whole return could be built. Nothing
    // of the screen is touched before that: a failed lookup leaves the cart
    // and the customer of the cashier exactly as they were.
    // Station 3.4 (decision D3): the tenders of the original sale that can
    // still be refunded. The payment screen prefills the split with them.
    // Station 3.4 (decision D4): the basis of the plan of the return comes
    // with them, so the screen runs the same function the server runs.
    // Station QA (P3): the original sale and the returns that were already
    // posted against it. The screen reads them to know what is left of every
    // line of the invoice.
    let detail: ReturnSaleData | null = null
    let tenders: RefundableTender[] = []
    let basis: ReturnType<typeof readRefundBasis> = null
    // Station 4.11: the money of the deposit of the appointment that the sale
    // still holds. The screen plans the return with it, the way the server
    // plans it.
    let depositAppliedText: string | null = null
    // Station 4.11 (Carbon round 4, finding 1): the basis of the share of the
    // return that goes back to the deposit.
    let depositReturnBasisText: SaleState['depositReturnBasis'] = null
    let depositPriorReturnedTotalText: string | null = null
    try {
      const res = await fetch(`/api/sales/${sale.id}`)
      if (res.ok) {
        const data = await res.json()
        tenders = Array.isArray(data.refundableTenders)
          ? data.refundableTenders
          : []
        basis = readRefundBasis(data.refundBasis)
        depositAppliedText = typeof data.depositApplied === 'string' ? data.depositApplied : null
        depositReturnBasisText = readDepositReturnBasis(data.depositReturnBasis)
        depositPriorReturnedTotalText = typeof data.depositPriorReturnedTotal === 'string'
          ? data.depositPriorReturnedTotal : null
        // Station 3.4 (decision D4): the original sale and the returns that
        // were already posted against it, so the screen computes the amount
        // of the return the way the server computes it.
        detail = readReturnSaleData(data)
      }
    } catch {
      // The screen falls back to the method the cashier picks.
    }

    // Filter out gift card items — they are non-returnable. The classification
    // comes from the authoritative catalogue row of the sale line.
    const returnableItems = sale.items.filter(item => !saleLineIsGiftCard(item, catalogGiftCardIds))
    const skippedCount = sale.items.length - returnableItems.length

    if (returnableItems.length === 0) {
      // Station QA (fix round 3, P2-5): the cart and the customer of the
      // cashier are left exactly as they were.
      toast.error(t('posPage.giftCardItemsNotReturnable'))
      return
    }

    if (skippedCount > 0) {
      toast.warning(t('posPage.giftCardItemsExcluded', {
        count: skippedCount,
        countText: String(skippedCount),
      }))
    }

    // Station 4.5 (section 1.6): the quantity of a line of the sale is read from
    // the decimal text of the column and never through a float, because the
    // return has to know exactly how much of the line is left. A quantity the
    // column cannot hold is a broken row: the sale is not loaded for return.
    const unreadableQuantity = returnableItems.find(
      (item) => !isRepresentableQuantity(item.quantity),
    )
    if (unreadableQuantity) {
      toast.error(t('posPage.quantityNotStorable', { name: unreadableQuantity.itemName }))
      return
    }

    // Station QA (fix round 1, item 3): the screen does not offer an invoice
    // it could not read. Without the original sale and the returns that were
    // already posted against it, the screen does not know what is left of
    // every line of the invoice, and prefilling the quantities of the
    // original sale would let the cashier return more than the invoice
    // holds. The invoice is refused here, and the error of the screen says
    // that the invoice could not be read.
    if (!detail) {
      // Station QA (fix round 3, P2-5): the invoice could not be read, so the
      // cart and the customer of the cashier are left exactly as they were.
      toast.error(t('posPage.failedToLoadInvoiceForReturn'))
      return
    }

    // Station QA (P3): the quantity that is left of every line of the
    // invoice: what was sold, minus what the returns that were already posted
    // took. A line that was returned before is never offered again in full,
    // and an invoice that was returned in full is not returnable at all.
    // Station QA (fix round 1, item 2): the serial numbers of every line that
    // are still sold, and so can still be returned.
    const remainingByLine = new Map<string, string>()
    const remainingByItem = new Map<string, string>()
    const returnableSerialsByLine = new Map<string, string[]>()
    const remainingRecord: Record<string, string> = {}
    const remainingRecordByItem: Record<string, string> = {}
    try {
      // Station QA (fix round 3, P2-5): the lines of the invoice that the API
      // answered and the lines of the sale the cashier picked are the same
      // rows. The id of the line is the match between them. A line that
      // carries no id is matched on the item and the price, and on the order
      // of the rows of the same item.
      const saleLineIdsByKey = new Map<string, string[]>()
      for (const saleLine of sale.items) {
        const key = invoiceLineKey(saleLine.itemId, saleLine.itemName, saleLine.unitPrice)
        const ids = saleLineIdsByKey.get(key) ?? []
        ids.push(saleLine.id)
        saleLineIdsByKey.set(key, ids)
      }
      // How many lines of the invoice carry the same item: an item that was
      // sold on several lines cannot be looked up by its item, because the
      // lines are then ambiguous.
      const itemKeyCount = new Map<string, number>()
      for (const invoiceLine of detail.items) {
        const key = invoiceItemKey(invoiceLine.itemId, invoiceLine.itemName)
        itemKeyCount.set(key, (itemKeyCount.get(key) ?? 0) + 1)
      }

      const takenSaleLineIds = new Set<string>()
      const remainingLines=detail.splitRefundBasis ? detail.items.map((item,index)=>({
        index,id:item.id,remaining:item.quantity,
      })) : computeRemainingReturnQuantities({
        originalLines: detail.items,
        existingReturnLines: detail.returns.flatMap((returned) => returned.items),
        currency: currencyCode,
      })
      for (const line of remainingLines) {
        const invoiceLine = detail.items[line.index]
        // The line of the sale the cashier picked that this line of the
        // invoice is. The cart of the return carries the id of that line.
        let saleLineId: string | undefined
        if (line.id) {
          saleLineId = sale.items.find(saleLine => saleLine.id === line.id)?.id
        }
        if (!saleLineId && invoiceLine) {
          const key = invoiceLineKey(invoiceLine.itemId, invoiceLine.itemName, invoiceLine.unitPrice)
          saleLineId = (saleLineIdsByKey.get(key) ?? [])
            .find(id => !takenSaleLineIds.has(id))
        }
        if (saleLineId) takenSaleLineIds.add(saleLineId)

        if (line.id) {
          remainingByLine.set(line.id, line.remaining)
          remainingRecord[line.id] = line.remaining
        }
        if (saleLineId && saleLineId !== line.id) {
          remainingByLine.set(saleLineId, line.remaining)
          remainingRecord[saleLineId] = line.remaining
        }
        // Station QA (fix round 3, P2-5): a line of the invoice that carries
        // no id cannot be looked up by it. What is left of it is kept by its
        // item, when the item was sold on one line only: the lines of an
        // item that was sold several times are ambiguous, and an ambiguous
        // line is never offered. The quantity that was sold is never used
        // instead: the invoice may have been returned already.
        if (invoiceLine) {
          const itemKey = invoiceItemKey(invoiceLine.itemId, invoiceLine.itemName)
          if (itemKeyCount.get(itemKey) === 1) {
            remainingByItem.set(itemKey, line.remaining)
            remainingRecordByItem[itemKey] = line.remaining
          }
        }
      }
      for (const line of detail.items) {
        if (line.id && line.returnableSerialNumberIds) {
          returnableSerialsByLine.set(line.id, line.returnableSerialNumberIds)
        }
      }
    } catch {
      // Station QA (fix round 3, P2-5): the quantities of the invoice could
      // not be computed, so the screen does not offer an invoice it cannot
      // read: the cart and the customer of the cashier are left exactly as
      // they were, and the original quantities are never used instead.
      toast.error(t('posPage.failedToLoadInvoiceForReturn'))
      return
    }

    const returnItems: CartItem[] = []
    for (const item of returnableItems) {
      // What is left of the line. A line that was returned in full is left
      // out of the cart of the return.
      const remainingText = remainingByLine.get(item.id)
        // Station QA (fix round 3, P2-5): a line of the invoice that carries
        // no id is looked up by its item. What is left of it is still known,
        // and the quantity that was sold is never used instead.
        ?? remainingByItem.get(invoiceItemKey(item.itemId, item.itemName))
      // Station QA (fix round 3, P2-5): a line whose remaining quantity is
      // unknown is not offered at all. The original quantity is never used
      // as a fallback: the invoice may have been returned already.
      if (remainingText === undefined) continue
      const exact=detail?.splitRefundBasis?remainingShare(detail.splitRefundBasis,item.id):undefined
      const remainingMills = parseQuantityMills(remainingText)
      if (detail?.splitRefundBasis?!exact:remainingMills<=0) continue
      const remainingNumber = exact ? quantityMillsToNumber(Math.max(1,Number(BigInt(exact.numerator)*BigInt(1000)/BigInt(exact.denominator))))
        : quantityMillsToNumber(remainingMills)
      // Station QA (fix round 1, item 2): only the serials that are still
      // sold are offered. A serial that an earlier return of this invoice
      // took back cannot be returned again, and the server refuses the
      // return that would.
      const serialIds = returnableSerialsByLine.get(item.id)
        ?? (item.serialNumberIds as string[] | undefined)
      // Station 4.3: the people who served the line of the original sale.
      // The return line carries them, read-only: the server copies them from
      // the exact line anyway.
      const performers = (item.performers ?? []).map((performer) => ({
        userId: performer.userId,
        shareBps: performer.shareBps,
        fullName: performer.user?.fullName,
      }))
      const itemKind = item.item?.kind ?? undefined
      if (serialIds?.length && !exact) {
        // Serial-tracked: create one cart line per serial for individual removal
        const unitPrice = parseFloat(item.unitPrice)
        // Only the serials that were not returned before are offered.
        const serialsToReturn = Math.min(serialIds.length, Math.floor(remainingNumber))
        for (let i = 0; i < serialsToReturn; i++) {
          returnItems.push({
            cartLineId: `return-${item.id}-${Date.now()}-${i}`,
            itemId: item.itemId ?? '',
            name: item.itemName,
            quantity: -1,
            unitPrice,
            total: -unitPrice,
            serialNumberIds: [serialIds[i]],
            isGiftCard: saleLineIsGiftCard(item, catalogGiftCardIds),
            // Station 4.3: the line of the original sale this return line
            // comes from. The server copies the performers of that exact line.
            originalSaleItemId: item.id,
            performers: performers.length > 0 ? performers : undefined,
            itemKind,
          })
        }
      } else {
        // Non-serial: the line carries what is left of it.
        const unitPrice = parseFloat(item.unitPrice)
        returnItems.push({
          cartLineId: `return-${item.id}-${Date.now()}-0`,
          itemId: item.itemId ?? '',
          name: item.itemName,
          quantity: -remainingNumber,
          ...(exact&&{quantityShare:exact,splitDisplayQuantity:remainingNumber,serialNumberIds:serialIds}),
          unitPrice,
          total: moneyNumber(mulMoney(item.unitPrice,String(-remainingNumber),currencyCode),currencyCode),
          isGiftCard: saleLineIsGiftCard(item, catalogGiftCardIds),
          // Station 4.3: the line of the original sale this return line comes
          // from. The server copies the performers of that exact line, so a
          // line that was sold twice for two people is returned with the right
          // people.
          originalSaleItemId: item.id,
          performers: performers.length > 0 ? performers : undefined,
          itemKind,
        })
      }
    }

    // The invoice was returned in full: there is nothing left to return. The
    // cart and the customer of the cashier are left exactly as they were.
    if (returnItems.length === 0) {
      toast.error(t('posPage.nothingLeftToReturn'))
      return
    }

    // Station QA (fix round 3, P2-5): the whole return is built, so the
    // screen changes now, and not before. The cart of the return replaces
    // the cart of the cashier, the customer of the invoice becomes the
    // customer of the return, and the screen becomes a return.
    // D1: the return cart replaces the cart of the hold, so the hold is dropped.
    if (cancelOutcomeUnknownNow()) return
    clearRecalledHold()
    setCart(returnItems)
    setIsReturnMode(true)
    setReturnAgainstSale(sale)
    if (sale.customer) setSelectedCustomer(sale.customer)
    setRefundableTenders(tenders)
    setRefundMethod(tenders.find(tender => compareMoney(tender.refundable, '0', currencyCode) > 0)?.method ?? 'cash')
    setRefundBasis(basis)
    setDepositApplied(depositAppliedText)
    setDepositReturnBasis(depositReturnBasisText)
    setDepositPriorReturnedTotal(depositPriorReturnedTotalText)
    setReturnSale(detail)
    setRefundSplit([])
    setRefundSplitEdited(false)
    // What is left of every line of the invoice: the cart of the return can
    // never carry more than this.
    setReturnRemainingByLine(remainingRecord)
    setReturnRemainingByItem(remainingRecordByItem)
    setShowReturnLookupModal(false)
    setReturnSearchQuery('')
    setReturnSearchResults([])
    toast.info(t('posPage.loadedInvoiceForReturn', { invoiceNo: sale.invoiceNo }))
  }

  function cancelReturnMode() {
    if (cancelOutcomeUnknownNow()) return
    setIsReturnMode(false)
    setRefundMethod('cash')
    setReturnAgainstSale(null)
    // Station 3.4 (decision D3): the tenders of the last return are dropped
    // with the return itself.
    setRefundableTenders([])
    // Station 3.4 (decision D4): the basis of the plan of the last return is
    // dropped with it.
    setRefundBasis(null)
    // Station 4.11: the money of the deposit of the last return is dropped
    // with it.
    setDepositApplied(null)
    // Station 4.11 (Carbon round 5, finding 7): the basis of the share of
    // the deposit and the total of the returns that were already posted are
    // dropped with it: they belong to the invoice of the last return, and
    // they would plan the next return with the money of the last one.
    setDepositReturnBasis(null)
    setDepositPriorReturnedTotal(null)
    setReturnSale(null)
    setRefundSplit([])
    setRefundSplitEdited(false)
    // What is left of the lines of the invoice belongs to this return.
    setReturnRemainingByLine({})
    setReturnRemainingByItem({})
    setCart([])
    // D1: the cart is empty, so the hold is not in it anymore.
    clearRecalledHold()
    setSelectedCustomer(null)
    setSelectedVehicle(null)
    setCheckoutIntent(null)
    if (userId) {
      // F2: leaving the return mode does not drop a return whose outcome is not known.
      // The attempt stays pending and is offered for a resend, exactly like a cart
      // action does. It is only dropped when the outcome is settled or when the
      // cashier discards it (station 1.10, F2).
      const scope = { tenantId, userId, kind: 'return' as const }
      const stored = getPendingAttempt(scope)
      if (stored) {
        const pending = markAttemptUnknown(scope) ?? stored
        setPendingAttempt(pending)
        setRecoveryOpen(true)
        toast.warning(t('posPage.earlierReturnUnconfirmed'))
      } else {
        clearIntent(scope)
      }
    }
  }

  // ─── Vehicle Mismatch Handlers ────────────────────────────────

  function handleVehicleSelect(vehicleId: string) {
    if (cancelOutcomeUnknownNow()) return
    const vehicle = vehicles.find(v => v.id === vehicleId)
    if (!vehicle) {
      setSelectedVehicle(null)
      return
    }
    if (selectedCustomer?.id && vehicle.customerId && vehicle.customerId !== selectedCustomer.id) {
      const owner = customers.find(c => c.id === vehicle.customerId)
      setPendingVehicle(vehicle)
      setMismatchInfo({ vehicleOwnerName: owner?.name || 'another customer', vehicleOwnerId: vehicle.customerId })
      setShowMismatchDialog(true)
    } else {
      setSelectedVehicle(vehicle)
      if (vehicle.customerId && !selectedCustomer) {
        setSelectedCustomer(customers.find(c => c.id === vehicle.customerId) || null)
      }
    }
  }

  // ─── Computed Values ──────────────────────────────────────────

  const subtotal = moneyNumber(sumMoney(cart.map(item => toAmountText(item.total)), currencyCode), currencyCode)
  const itemCount = Math.abs(sumCartQuantities(cart.map(item => Math.abs(item.quantity))) ?? 0)

  // Station 2.7d / SAL-P06-GIFT: the discount of the cart is earned on the
  // ordinary lines only. Gift-card issuance lines come from the authoritative
  // classification of their cart line and are excluded from the base and from
  // the allocation. A percentage is computed on the ordinary net base, a fixed
  // discount is capped at that base, and a gift-only cart carries no discount.
  const cartLineTotals = cart.map((item) => toAmountText(item.total))
  const cartGiftFlags = cart.map((item) => item.isGiftCard === true)
  const canPriceCartDiscount = !isReturnMode && cart.length > 0
  const discountableBaseRaw = canPriceCartDiscount
    ? discountableSubtotal(cartLineTotals, cartGiftFlags, currencyCode)
    : roundMoney('0', currencyCode)
  const discountableBaseText = compareMoney(discountableBaseRaw, '0', currencyCode) > 0
    ? discountableBaseRaw
    : roundMoney('0', currencyCode)
  const discountableBase = moneyNumber(discountableBaseText, currencyCode)
  const hasDiscountableBase = compareMoney(discountableBaseText, '0', currencyCode) > 0

  const legacyDiscountBase = toAmountText(Math.abs(subtotal))
  const requestedDiscountText = saleDiscount.value > 0
    ? saleDiscount.type === 'percentage'
      ? percentOf(
          isReturnMode ? legacyDiscountBase : discountableBaseText,
          String(saleDiscount.value),
          currencyCode,
        )
      : toAmountText(saleDiscount.value)
    : roundMoney('0', currencyCode)
  const discountAmount = moneyNumber(
    !isReturnMode && compareMoney(requestedDiscountText, discountableBaseText, currencyCode) > 0
      ? discountableBaseText
      : requestedDiscountText,
    currencyCode,
  )

  // A discount that no longer fits the ordinary base left in the cart is
  // reconciled with the state: the last eligible line removed clears it, and a
  // fixed discount larger than the remaining base is capped at that base. It
  // never spills over a gift-card line and the screen, the modal and the
  // checkout body stay on the same amount.
  useEffect(() => {
    if (isReturnMode || saleDiscount.value <= 0) return
    if (!hasDiscountableBase) {
      setSaleDiscount({ type: 'percentage', value: 0, reason: '' })
      return
    }
    if (saleDiscount.type === 'fixed' && saleDiscount.value > discountableBase) {
      setSaleDiscount((current) =>
        current.type === 'fixed' && current.value > discountableBase
          ? { ...current, value: discountableBase }
          : current,
      )
    }
  }, [isReturnMode, hasDiscountableBase, discountableBase, saleDiscount.type, saleDiscount.value])

  const afterDiscount = moneyNumber(
    subMoney(
      toAmountText(subtotal),
      subtotal >= 0 ? toAmountText(discountAmount) : toAmountText(-discountAmount),
      currencyCode,
    ),
    currencyCode,
  )

  const loyaltyRedeemPoints = parseInt(loyaltyPointsToRedeem) || 0
  const customerTier = loyaltyProgram?.tiers?.find(t => t.tier === (selectedCustomer?.loyaltyTier || 'bronze') && t.isActive)
  const tierRedeemRate = customerTier ? parseFloat(customerTier.redeemRate) : 1
  /**
   * The refusal of the loyalty redemption of the cart, as the server prices it
   * (`priceRedemption`): the points must reach the minimum of the program, and their
   * value must not be more than the amount that is payable BEFORE the tip.
   */
  function loyaltyRedemptionRefusal(): RedemptionRefusal | null {
    if (isReturnMode || !loyaltyProgram || !selectedCustomer) return null
    return redemptionRefusal({
      points: loyaltyRedeemPoints,
      minPoints: loyaltyProgram.minRedemptionPoints,
      rate: customerTier?.redeemRate ?? '1',
      factor: loyaltyProgram.conversionFactor,
      currency: currencyCode,
      preTipPayable: toAmountText(total),
    })
  }

  /** The sentence of a refused redemption, in the language of the cashier. */
  function redemptionRefusalMessage(issue: RedemptionRefusal): string {
    if (issue === 'LOYALTY_BELOW_MINIMUM') {
      return t('payment.loyaltyBelowMinimum', { min: loyaltyProgram?.minRedemptionPoints ?? 0 })
    }
    if (issue === 'LOYALTY_OVER_PRE_TIP_CAP') return t('payment.loyaltyOverCap')
    return t('payment.loyaltyError')
  }

  const loyaltyRedeemValue = loyaltyProgram && loyaltyRedeemPoints > 0
    ? moneyNumber(
        redemptionValue(loyaltyRedeemPoints, customerTier?.redeemRate ?? '1', loyaltyProgram.conversionFactor, currencyCode),
        currencyCode,
      )
    : 0

  const isTaxExempt = selectedCustomer?.taxExempt === true

  // Per-item tax calculation using tax templates
  const { tax, saleTaxBreakdown, cartWithTax } = useMemo(() => {
    if (isTaxExempt || isReturnMode || cart.length === 0) {
      return { tax: 0, saleTaxBreakdown: [] as TaxBreakdownItem[], cartWithTax: cart }
    }

    const taxAmounts: string[] = []
    const allBreakdowns: TaxBreakdownItem[][] = []
    // The share of the discount that falls on every ordinary line is exact
    // money (review round 2, P2-5): the ordinary lines share the discount in
    // proportion to their net amount with the rounding rule of the shared
    // helper, and a gift-card line keeps its full face value. The allocation
    // never spills a fil or a remainder onto a gift line.
    const lineTotals = cart.map((item) => toAmountText(item.total))
    const giftFlags = cart.map((item) => item.isGiftCard === true)
    // The discount is already clamped to [0, discountableBaseText] above, so the
    // shared helper allocates it over the ordinary lines and keeps gift lines at
    // face value.
    const discountedLineTotals = discountedLineTotalsForCart(
      lineTotals,
      giftFlags,
      toAmountText(discountAmount),
      currencyCode,
    )
    const updatedCart = cart.map((item, index) => {
      // Resolve template: item-level → default → null (zero tax)
      const templateId = item.taxTemplateId
      const template = templateId ? taxTemplatesMap.get(templateId) || defaultTaxTemplate : defaultTaxTemplate
      const discountedLineTotal = discountedLineTotals[index]
      const result = calculateItemTaxForCurrency(discountedLineTotal, currencyCode, template, false)
      // The tax of the cart is the exact sum of the taxes of its lines.
      taxAmounts.push(toAmountText(result.totalTax))
      if (result.breakdown.length > 0) {
        allBreakdowns.push(result.breakdown)
      }
      return {
        ...item,
        taxRate: result.effectiveRate,
        taxAmount: result.totalTax,
        taxBreakdown: result.breakdown.length > 0 ? result.breakdown : undefined,
        taxTemplateId: template?.id || null,
      }
    })

    return {
      tax: moneyNumber(sumMoney(taxAmounts, currencyCode), currencyCode),
      saleTaxBreakdown: aggregateTaxBreakdownForCurrency(allBreakdowns, currencyCode),
      cartWithTax: updatedCart,
    }
  }, [cart, discountAmount, isTaxExempt, isReturnMode, taxTemplatesMap, defaultTaxTemplate, currencyCode])

  const [picker,setPicker]=useState<{tableId?:string}|null>(null)
  const [recovery,setRecovery]=useState<string|null>(null)
  const [requestedBill,setRequestedBill]=useState<{
    id: string
    selection?: { branchId: string; updatedAt: string; key: string }
  } | null>(null)
  const requestedOrder = useRef(false)
  const confirmedBill = restaurantOrderId ? restaurantQueue.current() : null
  const liveMatch = confirmedBill && liveStationProgress &&
    liveStationProgress.orderId === confirmedBill.id &&
    liveStationProgress.billUpdatedAt === confirmedBill.updatedAt
    ? liveStationProgress
    : null
  const hasKnownKitchenProgress = !!confirmedBill && (
    !!confirmedBill.hasSent ||
    hasVisibleStationProgress(confirmedBill.stationProgress) ||
    (confirmedBill.kitchenOrders?.length ?? 0) > 0 ||
    !!liveMatch?.progress
  )
  const activeStationProgressStatus = liveMatch?.unavailable && hasKnownKitchenProgress
    ? 'unavailable'
    : undefined
  const activeStationProgress = confirmedBill
    ? (liveMatch?.unavailable
      ? null
      : (liveMatch?.progress ?? confirmedBill.stationProgress ?? (confirmedBill.kitchenOrders?.length || confirmedBill.hasSent ? deriveOrderStationProgress(confirmedBill) : null)))
    : null
  // 021 AC-068: the accepted number the cashier reads out. It comes only from
  // the bill the server answered with; a draft number, a private id or any
  // value the strict public rule refuses is withheld, never substituted.
  const acceptedOrderNo =
    confirmedBill?.orderNo && publicOrderNumber.safeParse(confirmedBill.orderNo).success
      ? confirmedBill.orderNo
      : null
  const pendingCancel = cancelAttempt && cancelAttempt.orderId === restaurantOrderId &&
    cancelAttempt.expectedUpdatedAt === confirmedBill?.updatedAt ? cancelAttempt : null
  const registerBusy = processing || showPayment || !!pendingAttempt || restaurantPending || cancelOutcomeUnknown ||
    restaurantQueue.pending() || restaurantQueue.hasUnresolvedCommand() || !!requestedBill || !!serviceChargeRemoval

  // The payment waits for a restaurant command that is still on its way. The
  // queue clears its pending flag before the awaited save resolves, while the
  // state mirror can still be one render behind: a handler that resumes right
  // after the save reads the state as pending and would keep the payment
  // closed on the tap that saved the tip. The live flags of the queue answer
  // at the moment of the call, so the guard is evaluated again in the handlers.
  const paymentBlockedForBill = () => {
    if (cancelOutcomeUnknown) return true
    if (permissionsPending || !(isReturnMode ? canProcessReturns : canCollectPayment)) return true
    const reviewNeeded = !!restaurantVersion && restaurantVersion.bill === restaurantQueue.current() &&
      restaurantVersion.latest !== restaurantVersion.bill.updatedAt
    const restaurantBusy = restaurantQueue.pending() || (restaurantPending && !!requestedBill) ||
      reviewNeeded || !!restaurantQueue.disputed() || !!restaurantQueue.reviewDraft()
    return (!isReturnMode && config.enableKitchenSend &&
      !canPayRestaurant(restaurantQueue.current(), restaurantBusy)) ||
      currentPaymentData === null || (!isReturnMode && taxContextFailed)
  }
  const paymentBlocked = paymentBlockedForBill()
  const paymentGuardRef = useRef(paymentBlockedForBill)
  useLayoutEffect(() => { paymentGuardRef.current = paymentBlockedForBill })
  const paymentBlockedNow = () => cancelOutcomeUnknownNow() || paymentGuardRef.current()
  const canParkOpenOrder = !!confirmedBill && canParkRegisterOrder(confirmedBill, needsRestaurantReview)
  const orderHasSent = !!confirmedBill && (
    confirmedBill.hasSent === true ||
    (confirmedBill.items ?? []).some(line => (line.sentQuantity ?? 0) > 0)
  )
  // The cancel action fails closed: it is offered only when the resolved
  // permissions (never the system defaults) and the confirmed server bill
  // agree that the server will accept the cancel. Pending or stale
  // permissions, a missing bill, a role without takeRestaurantOrders, an
  // order type outside the role list and a sent order without
  // manageRestaurantOrders all hide the button.
  const canCancelOrder =
    !permissionsPending &&
    !!confirmedBill &&
    !confirmedBill.splitMode &&
    canTakeRestaurantOrders &&
    (!confirmedBill.orderType || (orderTypesOfRole as readonly string[]).includes(confirmedBill.orderType)) &&
    (!orderHasSent || canManageRestaurantOrders)
  const serviceChargeRemovalEligible = (bill: ConfirmedBill | null) => {
    if (!bill || bill !== confirmedBill || bill !== restaurantQueue.current()) return false
    if (!bill.updatedAt || !bill.updatedAt.trim()) return false
    if (typeof navigator === 'undefined' || !navigator.onLine) return false
    if (permissionsPending || !canTakeRestaurantOrders || !canRemoveServiceCharge) return false
    if (processing || showPayment || !!pendingAttempt || restaurantPending || cancelOutcomeUnknown || !!requestedBill) return false
    if (restaurantQueue.pending() || restaurantQueue.hasUnresolvedCommand()) return false
    if (needsRestaurantReview || restaurantQueue.disputed() || restaurantQueue.reviewDraft() || reviewOpen) return false
    if (isReturnMode) return false
    if (!bill.id || bill.id !== restaurantOrderId || bill.paid || bill.status !== 'open') return false
    if (bill.splitMode || bill.saleId || bill.total == null) return false
    if (bill.pendingOfflineActionId || hasPendingOrderAttempt(bill.id)) return false
    if (bill.orderType && !(orderTypesOfRole as readonly string[]).includes(bill.orderType)) return false
    const view = serviceChargeView(bill, currencyCode)
    return view.available && view.eligible && !view.removed &&
      compareMoney(view.amount, '0', view.currency) > 0
  }
  const canRemoveServiceChargeAction = serviceChargeRemovalEligible(confirmedBill)
  const currentServiceChargeRemoval = !!serviceChargeRemoval &&
    serviceChargeRemoval === confirmedBill && serviceChargeRemoval === restaurantQueue.current() &&
    serviceChargeRemoval.id === restaurantOrderId && !cancelOutcomeUnknown && !restaurantPending
  const serviceChargeRemovalView = currentServiceChargeRemoval && serviceChargeRemoval
    ? serviceChargeView(serviceChargeRemoval, currencyCode) : null
  useEffect(() => {
    if (serviceChargeRemoval && !currentServiceChargeRemoval) setServiceChargeRemoval(null)
  }, [serviceChargeRemoval, currentServiceChargeRemoval])
  const openServiceChargeRemoval = () => {
    const current = restaurantQueue.current()
    if (cancelOutcomeUnknownNow() || currentServiceChargeRemoval || !serviceChargeRemovalEligible(current)) return
    setServiceChargeRemoval(current)
  }
  const refreshServiceChargeRemoval = () => {
    void refreshRestaurantVersion().catch(() => {
      toast.error(kitchenText('saveFailed'))
    })
  }
  const applyServiceChargeRemoval = (result: ServiceChargeRemovalResult) => {
    const target = serviceChargeRemoval
    const current = restaurantQueue.current()
    if (!target || !current || current !== target || target !== confirmedBill ||
        target.id !== restaurantOrderId) {
      setServiceChargeRemoval(null)
      return
    }
    if (!result || result.id !== target.id ||
        typeof result.updatedAt !== 'string' || !result.updatedAt.trim() ||
        typeof result.total !== 'string' || !result.total.trim() ||
        result.serviceCharge?.removed !== true || !result.serviceCharge.removalId ||
        typeof result.serviceCharge.base !== 'string' ||
        typeof result.serviceCharge.amount !== 'string' ||
        !serviceChargeRemovalEligible(target) ||
        restaurantQueue.pending() || restaurantQueue.hasUnresolvedCommand()) {
      setServiceChargeRemoval(null)
      refreshServiceChargeRemoval()
      return
    }
    const updated: ConfirmedBill = {
      ...target,
      updatedAt: result.updatedAt,
      total: result.total,
      serviceBase: result.serviceCharge.base,
      serviceAmount: result.serviceCharge.amount,
      serviceRemovedAt: result.updatedAt,
      serviceRemovedAmount: target.serviceAmount,
      serviceRemovalId: result.serviceCharge.removalId,
    }
    try {
      restaurantQueue.hydrate(updated)
      refreshVersionGuardRef.current.invalidate()
      setLiveStationProgress(null)
    } catch {
      setServiceChargeRemoval(null)
      refreshServiceChargeRemoval()
      return
    }
    setServiceChargeRemoval(null)
  }
  const serviceChargeAction = (
    <>
      {canRemoveServiceChargeAction && !currentServiceChargeRemoval && (
        <BillButton
          type="button"
          className="mt-2 min-h-[44px] w-full sm:w-auto"
          onClick={openServiceChargeRemoval}
        >
          {restaurantText('serviceCharge.removal.title')}
        </BillButton>
      )}
      {currentServiceChargeRemoval && serviceChargeRemoval && serviceChargeRemovalView && (
        <RemoveServiceChargeDialog
          key={`${serviceChargeRemoval.id}:${serviceChargeRemoval.updatedAt}`}
          open
          onOpenChange={(open) => { if (!open) setServiceChargeRemoval(null) }}
          orderId={serviceChargeRemoval.id}
          expectedUpdatedAt={serviceChargeRemoval.updatedAt}
          view={serviceChargeRemovalView}
          currency={serviceChargeRemovalView.currency}
          total={serviceChargeRemoval.total ?? ''}
          canRemove={canRemoveServiceChargeAction && !permissionsPending}
          permissionsPending={permissionsPending}
          onRemoved={applyServiceChargeRemoval}
          onRefresh={refreshServiceChargeRemoval}
        />
      )}
    </>
  )

  function hasPendingOrderAttempt(orderId: string) {
    if (!userId) return false
    return hasPendingRegisterOrderAttempt(orderId, billId =>
      !!getPendingAttempt({ tenantId, userId, kind: 'sale', billId }))
  }

  function selectOpenOrder(order: OpenRegisterOrder) {
    if (!activeBranchId || registerBusy || cancelOutcomeUnknownNow() || cart.length || restaurantOrderId || isReturnMode || !userId) return
    if (hasPendingOrderAttempt(order.id)) {
      toast.error(t('openOrders.pendingCommand'))
      return
    }
    setRequestedBill({
      id: order.id,
      selection: { branchId: activeBranchId, updatedAt: order.updatedAt, key: crypto.randomUUID() },
    })
  }

  function parkOpenOrder(): boolean {
    if (!canParkOpenOrder || !restaurantOrderId || cancelOutcomeUnknownNow()) return false
    if (registerBusy || restaurantQueue.pending() || restaurantQueue.hasUnresolvedCommand() ||
        hasPendingOrderAttempt(restaurantOrderId)) {
      toast.error(t('openOrders.pendingCommand'))
      return false
    }
    if (!restaurantQueue.park()) return false
    clearCart()
    setOrderType('dine_in')
    return true
  }

  // Clearing a cart that is bound to a server restaurant order either keeps
  // that order open (park) or cancels it on the server. Returns false when
  // the order may not be parked or cleared now, so the dialog stays open.
  function parkServerOrder(): boolean {
    if (cancelOutcomeUnknownNow()) return false
    if (canParkOpenOrder) return parkOpenOrder()
    if (restaurantOrderId && (
      restaurantQueue.pending() || restaurantQueue.hasUnresolvedCommand() ||
      hasPendingOrderAttempt(restaurantOrderId)
    )) {
      toast.error(t('openOrders.pendingCommand'))
      return false
    }
    // A table order is not one of the parked register orders: the local
    // register lets it go and the server keeps the order and its table open.
    clearCart()
    setOrderType('dine_in')
    return true
  }

  async function cancelRestaurantOrder(reason: string): Promise<{ ok: boolean; error?: string }> {
    if (!canCancelOrder || !restaurantOrderId || !reason.trim() || restaurantQueue.current()?.splitMode) {
      return { ok: false, error: kitchenText('cancelOrderFailed') }
    }
    if (cancelOrderInFlightRef.current || processing || showPayment || requestedBill || restaurantPending) {
      return { ok: false, error: t('openOrders.pendingCommand') }
    }
    if (restaurantQueue.pending() || restaurantQueue.hasUnresolvedCommand() ||
        hasPendingOrderAttempt(restaurantOrderId)) {
      return { ok: false, error: t('openOrders.pendingCommand') }
    }
    const expectedUpdatedAt = restaurantQueue.current()?.updatedAt ?? confirmedBill?.updatedAt
    if (!expectedUpdatedAt) return { ok: false, error: kitchenText('cancelOrderFailed') }
    // One key and one body per (order, version): a retry after a lost response
    // replays the same cancel command with the body of the first attempt, so
    // the server never receives the same key with a different reason.
    const reusable = cancelAttemptRef.current
    if (reusable && (reusable.orderId !== restaurantOrderId || reusable.expectedUpdatedAt !== expectedUpdatedAt)) {
      return { ok: false, error: kitchenText('cancelOrderConflict') }
    }
    const idempotencyKey = reusable?.key ?? crypto.randomUUID()
    cancelOrderInFlightRef.current = true
    paymentGeneration.current += 1
    setPicker(null)
    setReturnModeConfirm(false)
    setShowReturnLookupModal(false)
    setRestaurantPending(true)
    try {
      const requestBody = reusable?.body ?? JSON.stringify({
        status: 'cancelled', cancellationReason: reason, expectedUpdatedAt,
      })
      setCancelAttempt({
        reason: reusable?.reason ?? reason,
        orderId: restaurantOrderId,
        expectedUpdatedAt,
        key: idempotencyKey,
        body: requestBody,
      })
      const res = await fetch(`/api/restaurant-orders/${encodeURIComponent(restaurantOrderId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: requestBody,
      })
      if (!res.ok) {
        // A rate limit, timeout or authentication challenge can precede replay.
        if (res.status === 409) void refreshRestaurantVersion()
        const body = (await res.json().catch(() => null)) as { error?: unknown; code?: unknown } | null
        if ([400, 403, 404, 409, 422].includes(res.status)) setCancelAttempt(null)
        const code = typeof body?.code === 'string' ? body.code : null
        let error: string | null = null
        if (code === 'INSUFFICIENT_PERMISSIONS') error = kitchenText('cancelOrderPermissionDenied')
        else if (code === 'ORDER_TYPE_NOT_ALLOWED') error = kitchenText('cancelOrderTypeNotAllowed')
        else if (code === 'SPLIT_ALLOCATION_ACTIVE' || body?.error === 'SPLIT_ALLOCATION_ACTIVE') error = kitchenText('cancelOrderFailed')
        else if (code === 'CONFLICT' || res.status === 409) error = kitchenText('cancelOrderConflict')
        else {
          const descriptor = resolveErrorDescriptor(body)
          error = descriptor ? errorDisplay.describe(descriptor) : null
        }
        return { ok: false, error: error ?? kitchenText('cancelOrderFailed') }
      }
      const confirmed = (await res.json().catch(() => null)) as { id?: string; status?: string } | null
      if (confirmed?.id !== restaurantOrderId || !restaurantCommandSucceeded('cancel', confirmed)) {
        return { ok: false, error: kitchenText('cancelOrderFailed') }
      }
      setCancelAttempt(null)
      toast.success(kitchenText('orderCancelled'))
      void fetchTables()
      return { ok: true }
    } catch {
      // Unknown outcome: keep the key and the body so the retry replays the same request.
      return { ok: false, error: kitchenText('cancelOrderFailed') }
    } finally {
      cancelOrderInFlightRef.current = false
      setRestaurantPending(false)
    }
  }
  useEffect(()=>{
    if(!config.enableKitchenSend||!userId||restaurantOrderId||cart.length||requestedBill||
      new URLSearchParams(window.location.search).has('restaurantOrderId'))return
    if(!getPendingAttempt({tenantId,userId,kind:'sale',billId:'command-new'}))return
    let active=true
    setRestaurantPending(true)
    void restaurantQueue.resume().then(order=>{
      const recovered = order ?? restaurantQueue.current()
      if (active && recovered) setRequestedBill({ id: recovered.id })
    }).catch(()=>{if(active)setRestaurantError(kitchenText('saveFailed'))})
      .finally(()=>{if(active)setRestaurantPending(false)})
    return ()=>{active=false}
  },[config.enableKitchenSend,userId,tenantId,cart.length,restaurantOrderId,requestedBill,restaurantQueue,kitchenText])
  useEffect(()=>{
    if(!config.enableKitchenSend || (!requestedBill && (requestedOrder.current || cart.length || restaurantOrderId)) || restaurantQueue.pending()) return
    const id=requestedBill?.id ?? new URLSearchParams(window.location.search).get('restaurantOrderId')
    if(!userId || !id)return
    if (cancelOutcomeUnknownNow() && (id !== restaurantOrderId || requestedBill?.selection || cancelOrderInFlightRef.current)) return
    const controller=new AbortController()
    setRestaurantPending(true)
    const selection = requestedBill?.selection
    const path = '/api/restaurant-orders/' + encodeURIComponent(id)
    let version: string | undefined
    const load = async () => {
      if (selection) {
        if (selection.branchId !== activeBranchId) throw new Error('Register branch changed')
        const response = await fetch(path + '/resume', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': selection.key },
          body: JSON.stringify({ branchId: selection.branchId, expectedUpdatedAt: selection.updatedAt }),
          signal: controller.signal,
        })
        const result = await response.json()
        if (response.status === 409 && result.code === 'CONFLICT') throw new Error('CONFLICT')
        if (!response.ok || result.id !== id || !result.updatedAt) throw new Error('Order unavailable')
        version = result.updatedAt
      } else if (!cancelOutcomeUnknownNow()) {
        await restaurantQueue.resume(id)
      }
      return fetch(path, { signal: controller.signal })
    }
    load().then(async response=>{
      const order=await response.json()
      if(controller.signal.aborted) return
      if(!response.ok || order.id!==id || !order.canOpenPos || order.paid || !['open','closed'].includes(order.status))
        throw new Error('Order unavailable')
      if (selection && (order.updatedAt !== version || order.branchId !== selection.branchId || !isOpenRegisterOrder(order)))
        throw new Error('CONFLICT')
      const rows:CartItem[]=order.items.map((line:ConfirmedLine & {itemId:string;itemName:string;item?:{taxTemplateId?:string|null;isGiftCard?:boolean}|null;performers?:CartItem['performers']})=>{
        if(!line.unitPrice || !line.itemId) throw new Error('Invalid order item')
        return withConfirmedQuantity({cartLineId:line.id,itemId:line.itemId,name:line.itemName,quantity:line.quantity,
          taxTemplateId:line.item?.taxTemplateId ?? null,
          isGiftCard: typeof line.item?.isGiftCard === 'boolean'
            ? line.item.isGiftCard
            : catalogGiftCardIds.has(line.itemId),
          unitPrice:moneyNumber(line.unitPrice,currencyCode),notes:line.notes??undefined,performers:line.performers??undefined,
          modifiers:line.modifiers?.map(m=>({...m,groupId:'',groupName:'',price:moneyNumber(m.price,currencyCode)})),
          total:moneyNumber(mulMoney(line.unitPrice,String(line.quantity),currencyCode),currencyCode)},line)
      })
      // Review may only reconcile this same bill with a newer server version.
      const attempt = cancelAttemptRef.current
      if (attempt && (cancelOrderInFlightRef.current || id !== attempt.orderId ||
          !(Date.parse(order.updatedAt) > Date.parse(attempt.expectedUpdatedAt)))) return
      restaurantQueue.hydrate(order)
      refreshVersionGuardRef.current.invalidate()
      setLiveStationProgress(null)
      if (attempt) setCancelAttempt(null)
      setReviewOpen(false)
      setTenders([])
      setSaleDiscount({type:order.discountType??"percentage",value:Number(order.discountValue??0),reason:order.discountReason??""})
      setRestaurantError("")
      requestedOrder.current=true
      setRequestedBill(null)
      setRestaurantPending(false)
      setRestaurantOrderId(id)
      setOrderType(order.orderType)
      setSelectedTableId(order.tableId)
      setSelectedCustomer(order.customer??null)
      setTipAmount(moneyNumber(order.tipAmount??'0',currencyCode))
      setCart(rows)
    }).catch(error=>{
      if (!controller.signal.aborted) toast.error(t(error.message === 'CONFLICT' ? 'openOrders.conflict' : 'orderUnavailable'))
    })
      .finally(()=>{if(!controller.signal.aborted){setRequestedBill(null);setRestaurantPending(false)}})
    return ()=>controller.abort()
  },[requestedBill,userId,cart.length,restaurantOrderId,restaurantQueue,config.enableKitchenSend,currencyCode,t,activeBranchId,cancelOutcomeUnknownNow,setCancelAttempt,catalogGiftCardIds])

  const confirmedDeliveryFee = confirmedBill?.orderType === 'delivery' ? confirmedBill.deliveryFee ?? undefined : undefined
  const confirmedPayable = confirmedBill?.total == null ? undefined :
    addMoney(confirmedBill.total, confirmedDeliveryFee ?? '0', currencyCode)
  const total = useMemo(() => {
    if (confirmedPayable !== undefined) return moneyNumber(subMoney(confirmedPayable,confirmedBill?.tipAmount ?? '0',currencyCode),currencyCode)
    return moneyNumber(computePosTotal(afterDiscount, saleTaxBreakdown, currencyCode), currencyCode)
  }, [afterDiscount, saleTaxBreakdown, currencyCode, confirmedPayable, confirmedBill?.tipAmount])

  // Station 3.4 (decision D4): the plan of the return. The money that is paid
  // back is the smaller of the amount of the return and the money that is
  // still refundable over the tenders of the original sale; the rest of the
  // return reduces what the customer still owes, or goes to the store credit
  // of the customer. The server runs the same function over the same basis,
  // so the screen and the server never disagree.
  // Station 3.4 (decision D4): the amount of the return is the amount the
  // server computes: the discount of the invoice and the tax of the lines
  // are prorated over the quantity that is returned, and the last return
  // settles the balance that is left of the original sale. The screen runs
  // the same function over the same rows the server reads, so the amount
  // here and the amount the server accepts are the same number.
  // Station 5.2: the plan of a return is a discriminated union. A refund of
  // a part of a split bill settles the service inside its own total and
  // carries no service reversal; a return of a whole invoice carries the
  // cumulative reversal it is entitled to and whether the invoice had one.
  type SplitReturnComputation = ReturnAmount & {
    allOriginalLinesReturned: boolean
    isSplitRefund: true
    loyaltyBasis: null
  }
  type DirectReturnComputation = ReturnAmount & {
    allOriginalLinesReturned: boolean
    serviceReversal: string
    hasPositiveService: boolean
    isSplitRefund: false
    loyaltyBasis: LoyaltyReturnBasis | null
  }
  const computedReturn = useMemo<SplitReturnComputation | DirectReturnComputation | null>(() => {
    if (!isReturnMode || !returnSale) return null
    const split=returnSale.splitRefundBasis
    if(split){
      const computed=computeSplitReturn(split.invoice,split.items,split.history,returnSale.returns,
        cart.map(item=>({...item,quantityShare:Math.abs(item.quantity)===item.splitDisplayQuantity?item.quantityShare:undefined})),
        split.allocations,new Map(),currencyCode,new Map())
      // Station 3.4 (loyalty returns): the money of a part of a split bill
      // is settled by the split return itself, and the proportion of the
      // points is not run on it.
      return computed.ok
        ? { ...computed.amount, allOriginalLinesReturned: computed.allOriginalLinesReturned, isSplitRefund: true, loyaltyBasis: null }
        : null
    }
    // Station 5.2: the stored service evidence of the original invoice, the
    // way the server builds it from the stored service line and the header.
    const originalLinesForService = [
      ...returnSale.items,
      ...(returnSale.serviceAmount && compareMoney(returnSale.serviceAmount, '0', currencyCode) > 0
        ? [{
            id: null,
            itemId: null,
            itemName: 'Service charge',
            unitPrice: returnSale.serviceAmount,
            quantity: '1.000',
            total: returnSale.serviceAmount,
            lineKind: 'service_charge' as const,
          }]
        : []),
    ]
    const serviceEvidence = originalServiceChargeEvidence({
      originalSale: {
        servicePolicyRevision: returnSale.servicePolicyRevision ?? null,
        serviceRateBps: returnSale.serviceRateBps ?? null,
        serviceBase: returnSale.serviceBase ?? null,
        serviceAmount: returnSale.serviceAmount ?? null,
        serviceRemovalId: returnSale.serviceRemovalId ?? null,
      },
      originalLines: originalLinesForService,
      currency: currencyCode,
    })
    // Station 3.4 (loyalty returns): the basis of the proportion of a return
    // of a sale that was paid partly with points. A sale that redeemed none
    // keeps every rule of the return it had before.
    const loyaltyBasis = loyaltyReturnBasis({
      redeemedPoints: returnSale.redeemedPoints ?? 0,
      originalSubtotal: returnSale.subtotal,
      originalDiscount: returnSale.discountAmount,
      originalTaxBreakdown: returnSale.taxBreakdown,
      originalTotal: returnSale.total,
      originalTip: returnSale.tipAmount,
      // The delivery fee is read on BOTH sides of the proportion, the way the
      // server reads it: it is part of the base and it comes back only with the
      // return that takes the last line.
      originalDeliveryFee: includedDeliveryFee({ deliveryFeeCharged: returnSale.deliveryFeeCharged ?? null }),
      // Station 5.2: the stored service is read on both sides of the proportion.
      originalService: serviceEvidence.hasPositiveService ? serviceEvidence.originalService : null,
      currency: currencyCode,
    })
    // SAL-P06-GIFT: the authoritative gift-card lines of the original sale.
    // The route of the return reads the catalogue of the company for the same
    // ids; the screen reads the catalogue row of every line of the loaded sale.
    const returnGiftCardItemIds = new Set<string>()
    for (const line of returnAgainstSale?.items ?? []) {
      if (line.itemId && saleLineIsGiftCard(line, catalogGiftCardIds)) {
        returnGiftCardItemIds.add(line.itemId)
      }
    }
    const computed = computeReturnAmount({
      // The lines of the sale, and not the money that was left after the
      // redemption, are what the return of such a sale runs on.
      originalTotal: loyaltyBasis.applies ? lineTotalOf(returnSale, currencyCode) : returnSale.total,
      originalSubtotal: returnSale.subtotal,
      originalDiscount: returnSale.discountAmount || '0',
      originalLines: returnSale.items,
      giftCardItemIds: returnGiftCardItemIds,
      // The returns that were already posted are read on the lines they
      // took back, for the same reason.
      existingReturns: loyaltyBasis.applies
        ? returnSale.returns.map((returned) => ({
            total: lineTotalOf(returned, currencyCode),
            discountAmount: returned.discountAmount,
          }))
        : returnSale.returns,
      existingReturnLines: returnSale.returns.flatMap((returned) => returned.items),
      cartLines: cart.map((item) => ({
        itemId: item.itemId,
        name: item.name,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        serialNumberIds: item.serialNumberIds,
        // Station 4.3: the line of the original sale this return line comes
        // from. The screen matches the line on it, the way the server does,
        // so the amount of the return is the same number on both sides.
        originalSaleItemId: item.originalSaleItemId,
      })),
      currency: currencyCode,
    })
    if (!computed.ok) return null
    // Station 5.2: the cumulative service reversal this return is entitled to,
    // settled before any GL evidence and never dependent on it.
    const serviceEntitlement = serviceEvidence.hasPositiveService
      ? serviceChargeEntitlementForReturn({
          evidence: serviceEvidence,
          originalLines: originalLinesForService,
          priorReturnLines: returnSale.returns.flatMap((returned) => returned.items),
          currentReturnLines: computed.amount.lines.map((line) => line.expanded),
          priorReversals: sumPriorServiceReversals(returnSale.returns, currencyCode),
          currency: currencyCode,
        })
      : null
    return {
      ...computed.amount,
      allOriginalLinesReturned: computed.allOriginalLinesReturned,
      serviceReversal: serviceEntitlement?.currentReversal ?? roundMoney('0', currencyCode),
      hasPositiveService: serviceEvidence.hasPositiveService,
      isSplitRefund: false,
      loyaltyBasis,
    }
  }, [isReturnMode, returnSale, returnAgainstSale, catalogGiftCardIds, cart, currencyCode])

  // The amount of the return the screen works with: the server's
  // calculation when it is there, and the cart of the cashier otherwise.
  // Station 3.4 (loyalty returns): a sale that redeemed points is refunded
  // in the proportion of the goods that come back, so the money of the
  // return is what the customer really paid for those goods, and not the
  // whole of the money that was left after the redemption. The server runs
  // the same functions over the same rows, so the amount here and the amount
  // the server accepts are the same number.
  const returnTotalText = useMemo(() => {
    if (!computedReturn) return roundMoney(toAmountText(Math.abs(total)), currencyCode)
    const basis = computedReturn.loyaltyBasis
    // Station 5.2: the service reversal of this return is added to its
    // commercial amount the same way the server adds it. A split return
    // already settles service in its own total.
    const serviceReversal = computedReturn.isSplitRefund
      ? roundMoney('0', currencyCode)
      : computedReturn.serviceReversal
    if (!basis || !basis.applies) {
      if (
        computedReturn.isSplitRefund ||
        !computedReturn.hasPositiveService ||
        computedReturn.allOriginalLinesReturned ||
        compareMoney(serviceReversal, '0', currencyCode) <= 0
      ) {
        return computedReturn.total
      }
      const priorReturnedTotals = sumMoney(
        (returnSale?.returns ?? []).map((returned) => absMoney(returned.total, currencyCode)),
        currencyCode,
      )
      const remainingOriginalTotal = subMoney(
        returnSale?.total ?? computedReturn.total,
        priorReturnedTotals,
        currencyCode,
      )
      const withService = addMoney(computedReturn.total, serviceReversal, currencyCode)
      return compareMoney(withService, remainingOriginalTotal, currencyCode) > 0
        ? remainingOriginalTotal
        : withService
    }
    // The lines of this return: its lines without the discount of the
    // invoice, the tax that is not in the price included, so both sides of
    // the proportion are read in the same space.
    const returnedLineTotal = addMoney(returnedLineTotalOf({
      subtotal: computedReturn.subtotal,
      discount: computedReturn.discount,
      exclusiveLineTaxRefunds: computedReturn.lines.map((line) => line.exclusiveLineTaxRefund),
      currency: currencyCode,
    }), serviceReversal, currencyCode)
    return loyaltyReturnMoney({
      basis,
      priorReturnedLineTotals: (returnSale?.returns ?? []).map((returned) => lineTotalOf(returned, currencyCode)),
      priorReturnedMoney: (returnSale?.returns ?? []).map((returned) => returned.total),
      returnedLineTotal,
      allOriginalLinesReturned: computedReturn.allOriginalLinesReturned,
      currency: currencyCode,
    }).money
  }, [computedReturn, returnSale, currencyCode, total])

  // Station 4.11: the share of the return that goes back to the deposit of
  // the appointment. The screen runs the SAME function the server runs, over
  // the money the deposit still holds, so the money that is paid back and the
  // money that waits in the deposit are the same numbers on both sides.
  const depositShareText = useMemo(() => {
    if (!depositApplied || !refundBasis) return roundMoney('0', currencyCode)
    const netApplied = toMinor(depositApplied, currencyCode)
    if (netApplied <= BigInt(0)) return roundMoney('0', currencyCode)
    const share = depositReturnShareMinor({
      returnTotal: toMinor(returnTotalText, currencyCode),
      saleTotal: toMinor(refundBasis.saleTotal, currencyCode),
      // Station 4.11 (Carbon round 4, finding 1): the share of a return is a
      // share of the goods that came back SO FAR. The screen needs the money
      // the deposit applied BEFORE the returns took it back, the money the
      // earlier returns took back, and the total of the returns that were
      // already posted against the sale.
      grossApplied: toMinor(depositReturnBasis?.grossApplied ?? depositApplied, currencyCode),
      netApplied,
      priorUnapplied: toMinor(depositReturnBasis?.priorUnapplied ?? '0', currencyCode),
      priorReturnedTotal: toMinor(depositPriorReturnedTotal ?? '0', currencyCode),
      allOriginalLinesReturned: computedReturn?.allOriginalLinesReturned === true,
    })
    return fromMinor(share, currencyCode)
  }, [depositApplied, depositReturnBasis, depositPriorReturnedTotal, refundBasis, returnTotalText,
    computedReturn, currencyCode])

  const refundPlan = useMemo(() => {
    if (!refundBasis) return null
    const planned = computeReturnRefundPlan({
      ...refundBasis,
      // The share of the return that the deposit funded is money of the
      // customer that waits in the deposit: it never reaches the drawer.
      returnTotal: subMoney(returnTotalText, depositShareText, currencyCode),
      currency: currencyCode,
    })
    return planned.ok ? planned.plan : null
  }, [refundBasis, returnTotalText, depositShareText, currencyCode])

  // The tenders the screen shows and splits the refund over: the plan of the
  // return, or what the server sent when the plan is not there yet.
  const refundTenders = refundPlan?.tenders ?? refundableTenders

  // Station 3.4 (decision D4): a refund that goes to the store credit of the
  // customer never pays out money. The part of the return that was really
  // paid becomes store credit, and the part the customer never paid reduces
  // what the customer still owes. The server runs the same function over the
  // same plan, so the screen and the server never disagree.
  const storeCreditRefundPlan = useMemo(() => {
    if (!refundPlan || !refundBasis) return null
    return computeStoreCreditRefundPlan({
      plan: refundPlan,
      // Only the part of the return that the deposit did not fund follows the
      // path of station 3.4: the money of the deposit is never counted twice.
      returnTotal: subMoney(returnTotalText, depositShareText, currencyCode),
      saleTotal: refundBasis.saleTotal,
      currency: currencyCode,
    })
  }, [refundPlan, refundBasis, returnTotalText, depositShareText, currencyCode])

  // The three parts of the return the screen shows. A refund to the store
  // credit of the customer never pays out money, so its parts are the ones
  // of the store credit plan.
  const refundParts = refundMethod === 'credit'
    ? {
        money: storeCreditRefundPlan?.moneyTotal ?? roundMoney('0', currencyCode),
        receivable: storeCreditRefundPlan?.receivableTotal ?? roundMoney('0', currencyCode),
        // A manual return has no plan of an invoice: the whole amount of the
        // return goes to the store credit of the customer.
        storeCredit: storeCreditRefundPlan?.storeCreditTotal
          ?? (returnAgainstSale ? roundMoney('0', currencyCode) : returnTotalText),
      }
    : {
        money: refundPlan?.moneyTotal,
        receivable: refundPlan?.receivableTotal,
        storeCredit: refundPlan?.storeCreditTotal,
      }

  // Station 3.4 (decision D3): the prefill of the split of the refund. Every
  // tender of the original sale gets a share in the proportion it paid, and
  // the remainder of the rounding goes to the last one.
  // Station 3.4 (decision D4): the split adds up to the money that is paid
  // back, not to the whole return.
  const refundPrefill = useMemo(() => {
    if (!refundPlan) return []
    if (compareMoney(refundPlan.moneyTotal, '0', currencyCode) <= 0) return []
    return splitRefundByTender(
      refundPlan.moneyTotal,
      refundTenders.map((tender) => ({ method: tender.method, amount: tender.refundable })),
      currencyCode,
    )
  }, [refundPlan, refundTenders, currencyCode])

  // The split the screen shows: the prefill, until the cashier edits it.
  const effectiveRefundSplit = refundSplitEdited ? refundSplit : refundPrefill

  const filteredVehicles = useMemo(() => {
    if (!selectedCustomer?.id) return vehicles
    const customerVehicles = vehicles.filter(v => v.customerId === selectedCustomer.id)
    const otherVehicles = vehicles.filter(v => v.customerId !== selectedCustomer.id)
    return [...customerVehicles, ...otherVehicles]
  }, [vehicles, selectedCustomer?.id])

  function computePayableTotalText(tip: number, bill: ConfirmedBill | null = confirmedBill): string {
    const deliveryFee = bill?.orderType === 'delivery' ? bill.deliveryFee : undefined
    const redemption = toAmountText(loyaltyRedeemValue)
    // The total of the stored bill is the money of the order after the
    // server applied the tip and the header change: every type of restaurant
    // order pays what the bill says, not the cart of the render before it.
    const raw = bill?.total != null
      ? subMoney(addMoney(bill.total, deliveryFee ?? '0', currencyCode), redemption, currencyCode)
      : addMoney(subMoney(toAmountText(total), redemption, currencyCode), toAmountText(tip), currencyCode)
    return compareMoney(raw, '0', currencyCode) < 0 ? roundMoney('0', currencyCode) : raw
  }

  /**
   * The request the current cart would send to POST /api/sales.
   *
   * The payment sends this body and the recovery of an earlier attempt compares the
   * cart with it (station 1.10, F9). The serial numbers, the batch, the price and the
   * modifiers of the lines are in the body, so they count when an attempt is compared
   * with the checkout on screen.
   */
  function depositForTotal(payable: string) {
    const available = bookingCheckout?.deposit?.available ?? '0'
    const amounts = bookingDepositAmounts(payable, available, currencyCode)
    return { ...amounts, needsChoice: compareMoney(amounts.excess, '0', currencyCode) > 0 && excessChoice?.amount !== amounts.excess }
  }

  /**
   * The ways the excess of the deposit may leave the salon (station 4.11,
   * Carbon round 4, finding 6).
   *
   * The screen runs the SAME helper the server runs, over the receipts the
   * draft of the booking carries and over the money the bill REALLY took: a
   * discount or a redemption of points leaves an excess that the price of the
   * catalogue never showed, and the receipt of the payment link that is left
   * may then be paid back to the link.
   */
  function depositExcessMethods(): ExcessMethod[] {
    const draft = bookingCheckout?.deposit
    if (!draft) return []
    return depositExcessChoices({
      sources: draft.sources ?? [],
      applied: depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).applied,
      currency: currencyCode,
      payoutAllowed: (draft.payoutAllowed ?? false) || draft.choices.length > 0,
      allowed: draft.choices,
    })
  }

  function buildSaleRequestBody(): {
    body: Record<string, unknown>
    creditVal: number
    amountVal: number
    payableTotal: number
  } {
    const tip = config.enableTips ? tipAmount : 0
    const payableTotalText = computePayableTotalText(tip)
    const deposit = depositForTotal(payableTotalText)
    const payableTotal = moneyNumber(deposit.due, currencyCode)
    const creditVal = parseFloat(creditAmount) || 0
    // Station 3.4: the request carries the list of the tenders, in the order
    // the cashier built them in. The amount of every tender is exact decimal
    // text, so the request of a retry is the very same request.
    const tenderList = tenders.length > 0
      ? tenders
      : [{ id: 'tender-amount', method: paymentMethod, amount: amountPaid || '0' }]
    // Station 3.4 (decision D3): a tender of zero carries no money, and the
    // server refuses a tender that is not positive. A sale that is paid with
    // the store credit of the customer alone therefore travels with
    // `creditAmount` and without a list of tenders: the button that uses the
    // credit of the customer leaves no cash behind.
    const payingTenders = tenderList.filter(
      (tender) => compareMoney(moneyText(tender.amount, currencyCode), '0', currencyCode) > 0,
    )
    const amountVal = moneyNumber(
      sumMoney(payingTenders.map((tender) => toAmountText(tender.amount)), currencyCode),
      currencyCode,
    )
    const bodyDiscountText = confirmedBill?.discountAmount ?? moneyText(discountAmount, currencyCode)
    const hasBodyDiscount = compareMoney(bodyDiscountText, '0', currencyCode) > 0

    const body = {
      appointment: bookingCheckout?.appointment && { ...bookingCheckout.appointment,
        excess: compareMoney(deposit.excess, '0', currencyCode) > 0 && !deposit.needsChoice ? excessChoice : undefined },
      // The deposit of the appointment that the sale applies. The total of the
      // sale stays the full invoice; the terminal protection protects what is
      // due after this deposit (station 4.11).
      depositApplied: moneyText(deposit.applied, currencyCode),
      customerId: selectedCustomer?.id,
      vehicleId: selectedVehicle?.id,
      warehouseId: posWarehouse?.id,
      costCenterId: posProfile?.costCenterId || null,
      posOpeningEntryId: activeShift?.id,
      customerName: selectedCustomer?.name,
      vehiclePlate: selectedVehicle?.licensePlate,
      vehicleDescription: selectedVehicle ? `${selectedVehicle.year ? `${selectedVehicle.year} ` : ''}${selectedVehicle.make} ${selectedVehicle.model}` : undefined,
      cartItems: cartWithTax.map(ci=>{
        const line=confirmedBill?.items.find(row=>row.id===ci.restaurantOrderItemId)
        const unitPrice=line?.unitPrice ?? moneyText(ci.unitPrice,currencyCode)
        return {...ci,unitPrice,total:line ? mulMoney(unitPrice,String(line.quantity),currencyCode) : moneyText(ci.total,currencyCode),
          ...(line && {restaurantOrderItemId:line.id,notes:line.notes??undefined,taxAmount:undefined,discount:'0'})}
      }),
      // Station 3.4: the list of the tenders. The single method of the older
      // clients is not sent with it: the server works with the list. A sale
      // that is paid with the store credit of the customer alone has no
      // tender at all, and the list is left out.
      payments: payingTenders.length > 0
        ? payingTenders.map((tender) => ({
            method: tender.method,
            amount: moneyText(tender.amount, currencyCode),
            // A leg that is paid with a terminal carries the reference of the terminal
            // evidence (the terminal dialog records it), so a reference typed in the
            // payment modal is never sent with it: the server compares the two and
            // refuses the sale with POS_ATTEMPT_TERMS.
            reference: legReference(tender.method, tender.reference),
            giftCardId: tender.giftCardId || undefined,
          }))
        : undefined,
      subtotal: confirmedBill?.subtotal ?? moneyText(subtotal, currencyCode),
      discount: bodyDiscountText,
      discountType: hasBodyDiscount ? saleDiscount.type : undefined,
      discountReason: hasBodyDiscount ? saleDiscount.reason : undefined,
      tax: confirmedBill?.taxAmount ?? moneyText(tax, currencyCode),
      taxBreakdown: saleTaxBreakdown.length > 0 ? saleTaxBreakdown : undefined,
      total: payableTotalText,
      creditAmount: confirmedBill ? moneyText(creditVal,currencyCode) : creditVal,
      addOverpaymentToCredit: false,
      loyaltyPointsRedeemed: loyaltyRedeemPoints > 0 ? loyaltyRedeemPoints : undefined,
      loyaltyRedeemValue: loyaltyRedeemValue > 0 ? loyaltyRedeemValue : undefined,
      restaurantOrderId: restaurantOrderId || undefined,
      expectedUpdatedAt:confirmedBill?.updatedAt,
      ...(confirmedBill?.servicePolicyRevision != null && confirmedBill.serviceAmount != null &&
          confirmedBill.serviceBase != null && confirmedBill.serviceRateBps != null ? {
        serviceAmount: confirmedBill.serviceAmount,
        serviceBase: confirmedBill.serviceBase,
        serviceRateBps: confirmedBill.serviceRateBps,
        servicePolicyRevision: String(confirmedBill.servicePolicyRevision),
        ...(confirmedBill.serviceRemovalId ? { serviceRemovalId: confirmedBill.serviceRemovalId } : {}),
      } : {}),
      orderType:confirmedBill?.orderType,
      tipAmount: confirmedBill ? confirmedBill.tipAmount ?? '0' : tip > 0 ? tip : undefined,
      giftCardId: paymentMethod === 'gift_card' && giftCardInfo ? giftCardInfo.id : undefined,
      // A recalled hold is consumed by this sale, it is not deleted before it (K4).
      heldSaleId: recalledHeldSaleId || undefined,
      // R2: the revision of the hold this sale pays. Another cashier that re-held the cart
      // in the meantime renewed it: the server refuses this sale then.
      heldSaleRevision: recalledHeldSaleId ? recalledHoldRevision ?? undefined : undefined,
    }

    return { body, creditVal, amountVal, payableTotal }
  }

  /**
   * The request the current cart would send for a return.
   *
   * It is built by one function, like the request of a sale: the payment sends it and
   * the recovery of an earlier attempt compares the cart with it (station 1.10, F9).
   */
  function buildReturnRequestBody(): Record<string, unknown> {
    // Station 3.4 (decision D4): the amount of the refund is the amount the
    // server computes for this return.
    const refundAmount = moneyNumber(returnTotalText, currencyCode)
    const refundTenders = buildRefundTenders()
    // The route uses tender shares for bank transfers and gift cards. Omitting
    // the legacy method also lets it allocate refunds when no shares are sent.
    const legacyRefundMethod = isRefundMethod(refundMethod) &&
      (refundMethod === 'credit' || !returnAgainstSale || refundTenders)
      ? refundMethod
      : undefined
    return {
      customerId: selectedCustomer?.id,
      warehouseId: posWarehouse?.id,
      costCenterId: posProfile?.costCenterId || null,
      posOpeningEntryId: activeShift?.id,
      cartItems: cart.map(item=>item.quantityShare ? Math.abs(item.quantity)===item.splitDisplayQuantity ?
        {...item,quantity:undefined}:{...item,quantityShare:undefined}:item),
      paymentMethod: legacyRefundMethod ?? 'cash',
      subtotal,
      discount: discountAmount,
      tax,
      total,
      amountPaid: 0,
      creditAmount: 0,
      addOverpaymentToCredit: refundMethod === 'credit',
      isReturn: true,
      returnAgainst: returnAgainstSale?.id,
      refundAmount,
      refundMethod: legacyRefundMethod,
      // Station 3.4 (decision D3): the split of the refund, chosen by the
      // cashier. The server checks it against what is left of every tender.
      refundTenders,
    }
  }

  /**
   * The split of the refund the cashier chose, as the server reads it.
   *
   * A share the cashier cleared is a share of zero: it carries no money, so
   * it is left out. When every share is left out, the request carries no
   * split at all: the server then spreads the money that is paid back over
   * the tenders of the original sale.
   */
  function buildRefundTenders(): Array<{ method: string; amount: string }> | undefined {
    if (refundMethod === 'credit' || effectiveRefundSplit.length === 0) return undefined
    const zeroText = roundMoney('0', currencyCode)
    const shares = effectiveRefundSplit
      .map((share) => ({
        method: share.method,
        // A cleared field is a share of zero, never an invalid amount.
        amount: share.amount.trim() === '' ? zeroText : moneyText(share.amount, currencyCode),
      }))
      .filter((share) => compareMoney(share.amount, zeroText, currencyCode) !== 0)
    return shares.length > 0 ? shares : undefined
  }

  // ─── Gift Card Lookup ─────────────────────────────────────────

  async function lookupGiftCard() {
    if (!giftCardNumber.trim() || giftCardLookupLoading) return
    const generation = saleGeneration.current
    setGiftCardLookupLoading(true)
    setGiftCardInfo(null)
    try {
      const res = await fetch(`/api/gift-cards/lookup?cardNumber=${encodeURIComponent(giftCardNumber.trim())}`)
      if (res.ok) {
        const data = await res.json()
        if (generation !== saleGeneration.current) return
        const info: GiftCardInfo = {
          id: data.id,
          cardNumber: data.cardNumber,
          currentBalance: parseFloat(data.currentBalance) || 0,
          status: data.status,
          expiryDate: data.expiryDate,
          customerName: data.customerName,
        }
        setGiftCardInfo(info)
        if (info.status === 'active') {
          // Station 3.4: the card belongs to the tender that is being edited.
          // The amount of the tender is prefilled by the payment screen: the
          // balance of the card, or what is still due for that tender after
          // the other tenders (Codex P2 #2).
          setTenders(list => updateActiveTender(list, { giftCardId: info.id }))
        }
      } else {
        const data = await res.json().catch(() => ({}))
        if (generation === saleGeneration.current) toast.error(data.error || t('posPage.giftCardNotFound'))
      }
    } catch {
      if (generation === saleGeneration.current) toast.error(t('posPage.failedToLookUpGiftCard'))
    } finally {
      if (generation === saleGeneration.current) setGiftCardLookupLoading(false)
    }
  }

  function handlePaymentMethodChange(method: string) {
    setPaymentMethod(method)
    // Clear gift card state when switching away from gift_card
    if (method !== 'gift_card') {
      setGiftCardNumber('')
      setGiftCardInfo(null)
    }
  }

  // ─── Payment / Sale Completion ────────────────────────────────

  // Station 4.3: the shares of a line add up to 100%. A line without a
  // performer is not assigned and is allowed.
  function performersComplete(): boolean {
    // Station 4.3: the same rule the server applies: the shares of a line
    // add up to 100%, no person is twice on the line, and a line carries at
    // most ten people.
    return cart.every((item) => validatePerformerShares(item.performers).ok)
  }

  /**
   * The message of a line of performers the server refused (station 4.3).
   *
   * The server answers a refused line with the code `PERFORMERS_INVALID`,
   * the reason of the refusal and the number of the line in the cart. The
   * cashier reads a message in his own language, in percent, and never the
   * answer of the server in basis points.
   *
   * An answer that is not a refusal of performers has no message here: the
   * caller keeps its own message for it.
   *
   * @param body - The parsed body of the answer of the server
   */
  function performersErrorMessage(body: unknown): string | null {
    const refused = describePerformerError(body)
    if (!refused) return null

    const message = refused.kind === 'notAllowed'
      ? t('performers.notAllowed')
      : refused.kind === 'duplicate'
        ? t('performers.duplicate')
        : t('performers.sharesInvalid')

    // The line of the cart is added to the message when the server gave one.
    if (refused.line === undefined) return message
    return `${message} (${t('performers.line', { line: String(refused.line) })})`
  }

  async function openPaymentModal() {
    // Station 1.9c, part C: the payment waits for the accounting reads, so a
    // sale is never priced with a tax the server does not agree with.
    if (paymentBlockedNow()) return

    // Station 4.3: the sale is only sent when the shares of every line add up
    // to 100%. A line with a wrong share is refused by the server, so the
    // cashier is told before the payment starts.
    if (!performersComplete()) {
      toast.error(t('posPage.performerSharesIncomplete'))
      return
    }

    const generation = saleGeneration.current
    const payment = paymentGeneration.current
    let credit = 0
    if (selectedCustomer?.id) {
      try {
        const res = await fetch(`/api/customers/${selectedCustomer.id}/credit`)
        if (res.ok) {
          const data = await res.json()
          credit = parseFloat(data.balance) || 0
        }
      } catch (error) {
        console.error('Error fetching customer credit:', error)
      }
    }
    if (generation !== saleGeneration.current || payment !== paymentGeneration.current || paymentBlockedNow()) return
    setCustomerCredit(credit)
    // The tip may have been committed by the tap that opened this dialog:
    // the ref carries the value the save just accepted, before the render of
    // the new tip reaches this closure.
    const tip = config.enableTips ? tipAmountRef.current : 0
    const payableText = depositForTotal(computePayableTotalText(tip, restaurantQueue.current() ?? confirmedBill)).due
    setExcessChoice(undefined)
    setAmountPaid(payableText)
    setCreditAmount('')
    // Station 3.4: the sale starts with one tender: the method of the profile
    // and the whole amount that is due. The cashier may add more tenders.
    setTenders([
      {
        id: `tender-${Date.now()}`,
        method: paymentMethod,
        amount: payableText,
      },
    ])
    setShowPayment(true)
  }

  async function completeSale() {
    if (cart.length === 0 || processing) return

    // Station 1.9c, part C: the screen may have been left open while the
    // accounting reads started again. A sale is never sent before they
    // resolved.
    if (paymentBlockedNow()) return

    // Validate cost center
    if (hasCostCenters && !posProfile?.costCenterId) {
      toast.error(t('posPage.costCenterRequired'))
      return
    }

    // Station 4.5 (section 1.6): the quantity of a line is stored in a
    // numeric(12,3) column and is carried as integer thousandths from here to the
    // exhaustion of the line. A quantity the column cannot store is refused on
    // the register, so the screen never sends a request the server has to refuse.
    const unstoredQuantity = cart.find((item) => !isRepresentableQuantity(item.quantity))
    if (unstoredQuantity) {
      toast.error(t('posPage.quantityNotStorable', { name: unstoredQuantity.name }))
      return
    }

    if (isReturnMode) {
      const refundAmount = Math.abs(total)

      setProcessing(true)
      try {
        // The body of the request is built by one function, like the body of
        // a sale. It is built inside the try: a body that cannot be built is
        // an answer for the cashier, not a crash of the register.
        const body = buildReturnRequestBody()
        if (!userId) {
          toast.error(t('posPage.sessionMissingReturn'))
          return
        }
        const resolved = resolveSubmitAttempt({
          tenantId,
          userId,
          kind: 'return',
          endpoint: '/api/sales',
          body,
          intentKey: checkoutIntent?.kind === 'return' ? checkoutIntent.key : null,
          // The id of the checkout is stored with the attempt (station 1.10, R1).
          checkoutId: checkoutIntent?.kind === 'return' ? checkoutIntent.checkoutId : null,
        })
        if (!resolved.stored) {
          toast.error(t('posPage.attemptNotSavedReturn'))
          return
        }

        // A stored attempt is never replaced by a new key: an answer that was lost must not
        // become a second return (station 1.10, F1).
        if (resolved.conflict) {
          setConflictNotice({ open: true, kind: 'return' })
          toast.error(t('posPage.conflictDifferentContent'))
          return
        }
        if (resolved.cartChanged) {
          setPendingAttempt(resolved.attempt)
          setRecoveryOpen(true)
          toast.error(t('posPage.cartChanged'))
          return
        }

        const result = await submitCheckout({ fetchImpl: fetch, attempt: resolved.attempt })
        // F3: a 2xx is only a finished write when the answer of the sale can be read.
        const outcome = result.networkError ? 'retry-same' : classifyResponse(result.status, { body: result.json })
        recordOutcome({ tenantId, userId, kind: 'return' }, outcome)
        if (outcome === 'done') {
          const sale = (result.json ?? {}) as SaleResponse
          // F10: the same handler as a normal payment and as the resend of an attempt.
          handleSaleSuccess(resolved.attempt, sale, { resetCart: true, fallbackTotal: refundAmount })
        } else if (outcome === 'retry-same') {
          // The answer was lost: the attempt stays pending and the cashier decides what to do
          // with it (resend it or discard it).
          setPendingAttempt(resolved.attempt)
          setShowPayment(false)
          setRecoveryOpen(true)
          // F4: an expired session does not settle the outcome. The attempt stays
          // pending and is resumed with the same key after the cashier signs in again.
          toast.error(
            isStaffProfileMissingRefusal(result.status, result.json)
              ? t('posPage.staffProfileMissing')
              : result.status === 401 || result.status === 403
                ? t('posPage.sessionExpiredReturn')
                : t('posPage.serverBusyReturn')
          )
        } else if (outcome === 'conflict') {
          setConflictNotice({ open: true, kind: 'return' })
          toast.error(t('posPage.conflictDifferentContent'))
        } else {
          const error = result.json as {
            error?: string
            code?: string
            requestedCash?: string
            availableCash?: string
          } | null
          if (error?.code === 'REFUND_CASH_EXCEEDS_DRAWER') {
            // Station 3.4 (decision D3): the drawer of the shift does not
            // hold enough cash for this refund.
            toast.error(
              t('payment.refundCashExceedsDrawer', {
                amount: displayMoney(error.requestedCash, currencyCode, { symbol: true, locale: moneyLocale }),
                available: displayMoney(error.availableCash, currencyCode, { symbol: true, locale: moneyLocale }),
              })
            )
          } else {
            // Station 4.3: a refused line of performers has a message of its
            // own, in the language of the cashier and in percent.
            const performersError = performersErrorMessage(result.json)
            // Station QA (P3): a line that was returned before is refused
            // with a code of its own, and the screen shows the sentence of
            // the shared error mapping, not the sentence of the server.
            const descriptor = resolveErrorDescriptor(result.json)
            const mapped = descriptor ? errorDisplay.describe(descriptor) : null
            const knetBankAccount = isKnetBankAccountRefusal(result.json)
            toast.error(knetBankAccount ? t('errors.knetBankAccountMissing')
              : performersError || mapped || error?.error || t('posPage.failedToProcessReturn'))
          }
        }
      } catch (error) {
        console.error('Error processing return:', error)
        toast.error(t('posPage.errorProcessingReturn'))
      } finally {
        setProcessing(false)
      }
      return
    }

    // Credit sales require a customer (need to know who owes the money)
    if (paymentMethod === 'credit' && !selectedCustomer) {
      toast.error(t('posPage.selectCustomerForCredit'))
      return
    }

    // The redemption is priced before the request leaves the register: a redemption the
    // server would refuse must never reach the terminal, or the card is charged for a
    // sale that is refused afterwards.
    const redemptionIssue = loyaltyRedemptionRefusal()
    if (redemptionIssue) {
      toast.error(redemptionRefusalMessage(redemptionIssue))
      return
    }

    // The body of the request is built by one function: the payment sends it and the
    // recovery of an earlier attempt compares the cart with it (station 1.10, F9).
    const { body, creditVal, amountVal, payableTotal } = buildSaleRequestBody()
    if (depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).needsChoice) return
    if (creditVal < 0 || amountVal < 0) {
      toast.error(t('posPage.negativeAmounts'))
      return
    }
    if (creditVal > customerCredit) {
      toast.error(t('posPage.creditExceedsBalance'))
      return
    }
    if (creditVal > payableTotal) {
      toast.error(t('posPage.creditExceedsTotal'))
      return
    }

    setProcessing(true)
    try {
      if (!userId) {
        toast.error(t('posPage.sessionMissingSale'))
        return
      }
      const protectTerminal = needsTerminalProtection(body)
      if (protectTerminal && !body.posOpeningEntryId) {
        toast.error(t('terminalAttempt.shiftRequired'))
        return
      }
      const resolved = resolveSubmitAttempt({
        tenantId,
        userId,
        kind: 'sale', billId:restaurantOrderId??undefined,
        endpoint: '/api/sales',
        body: protectTerminal ? { ...body, terminalProtection: true } : body,
        intentKey: checkoutIntent?.kind === 'sale' ? checkoutIntent.key : null,
        // The id of the checkout is stored with the attempt (station 1.10, R1).
        checkoutId: checkoutIntent?.kind === 'sale' ? checkoutIntent.checkoutId : null,
      })
      if (!resolved.stored) {
        toast.error(t('posPage.attemptNotSavedSale'))
        return
      }

      // A stored attempt is never replaced by a new key: an answer that was lost must not
      // become a second sale (station 1.10, F1).
      if (resolved.conflict) {
        if (restaurantPayment(resolved.attempt) || protectedTerminalCheckout(resolved.attempt)) {
          setPendingAttempt(resolved.attempt)
          setRecoveryOpen(true)
        } else {
          setConflictNotice({ open: true, kind: 'sale' })
        }
        toast.error(t('posPage.conflictDifferentContent'))
        return
      }
      if (resolved.cartChanged) {
        setPendingAttempt(resolved.attempt)
        setRecoveryOpen(true)
        toast.error(t('posPage.cartChanged'))
        return
      }

      if (protectedTerminalCheckout(resolved.attempt)) {
        setPendingAttempt(resolved.attempt)
        setShowPayment(false)
        setRecoveryOpen(true)
        return
      }

      const result = await submitCheckout({ fetchImpl: fetch, attempt: resolved.attempt })
      // F3: a 2xx is only a finished write when the answer of the sale can be read.
      // T12: the certain refusal of a stale price settles the attempt on the answer to its own key.
      const stalePriceRefused = isDefinitivePriceRefusal(resolved.attempt, result)
      const outcome = stalePriceRefused ? 'rejected'
        : result.networkError || (restaurantPayment(resolved.attempt) && result.status>=200 && result.status<300 && checkoutRecovery(resolved.attempt,result.json).state==='review') ? 'retry-same' : classifyResponse(result.status, { body: result.json })
      const keepPending = outcome === 'rejected' && keepCardStockRefusal(resolved.attempt, result.json)
      recordOutcome({ tenantId, userId, kind: 'sale',billId:restaurantOrderId??undefined }, keepPending ? 'retry-same' : outcome)
      if (outcome === 'done') {
        const sale = (result.json ?? {}) as SaleResponse
        // F10: the same handler as the resend of an earlier attempt: the gift cards of
        // the sale, the completion of the restaurant order, the receipt and the reset.
        handleSaleSuccess(resolved.attempt, sale, { resetCart: true, fallbackTotal: payableTotal })
        if (sale.depositRefundDue) toast.info(sale.depositRefundAmount
          ? t('posPage.depositRefundPendingAmount', { amount: sale.depositRefundAmount, currency: currencyCode })
          : t('posPage.depositRefundPending'))
      } else if (outcome === 'retry-same') {
        // The answer was lost: the attempt stays pending and the cashier decides what to do
        // with it (resend it or discard it).
        setPendingAttempt(resolved.attempt)
        setShowPayment(false)
        setRecoveryOpen(true)
        // F4: an expired session does not settle the outcome. The attempt stays
        // pending and is resumed with the same key after the cashier signs in again.
        toast.error(
          isStaffProfileMissingRefusal(result.status, result.json)
            ? t('posPage.staffProfileMissing')
            : result.status === 401 || result.status === 403
              ? t('posPage.sessionExpiredSale')
              : t('posPage.serverBusySale')
        )
      } else if (outcome === 'conflict') {
        if (restaurantPayment(resolved.attempt)) {
          setPendingAttempt(resolved.attempt)
          setRecoveryOpen(true)
        } else {
          setConflictNotice({ open: true, kind: 'sale' })
        }
        toast.error(t('posPage.conflictDifferentContent'))
      } else {
        const error = result.json as { error?: string; code?: string; reason?: string } | null
        const refusalCode = readRefusalCode(error)
        if (keepPending) {
          setPendingAttempt(resolved.attempt)
          setShowPayment(false)
          setRecoveryOpen(true)
        }
        if (isShiftRefusalCode(refusalCode)) {
          // Station QA (shift prefill): the cash of this checkout was refused because
          // the shift it named is not open for this cashier. The cart and the tenders
          // stay, the shift is read again and the register offers to open one.
          await handleShiftRefusal(refusalCode)
        } else {
          // The answer of the screen to a refused sale (station 4.11): a refusal
          // of the deposit has a sentence of its own, so the cashier reads why
          // the deposit refused the sale (the excess of the deposit has to be
          // chosen) instead of a generic failure of the sale.
          const answer = saleRefusalAnswer(result.status, result.json, {
            performersError: performersErrorMessage,
            localizedCheckoutError,
            catalogueMessage: body => {
              const descriptor = resolveErrorDescriptor(body)
              return descriptor ? errorDisplay.describe(descriptor) : null
            },
          })
          toast.error(answer.kind === 'key' ? t(answer.key) : answer.text)
          if (reloadsBookingDepositDraft(refusalCode)) await reloadBookingDepositDraft()
          // T12: the sentence asks the cashier to add the line again, so the grid is read again
          // to offer the item at its current price. The cart is left as it is.
          if (stalePriceRefused) void fetchItems(debouncedItemSearch || undefined, posWarehouse?.id, selectedCategory)
        }
      }
    } catch (error) {
      console.error('Error completing sale:', error)
      toast.error(t('posPage.errorCompletingSale'))
    } finally {
      setProcessing(false)
    }
  }

  function localizedCheckoutError(error: string | undefined) {
    return checkoutStockMessage(
      error,
      ({ name, requested, available }) => t('posPage.insufficientStockLine', {
        name,
        requested: formatting.formatQuantity(requested),
        available: formatting.formatQuantity(available),
      }),
      () => t('posPage.insufficientStock'),
      (lines) => new Intl.ListFormat(formatting.context.locale).format(lines),
    )
  }

  // ─── Receipt Printing ─────────────────────────────────────────

  const printEpoch = useRef(0)
  useEffect(()=>()=>{printEpoch.current++},[tenantId,userId,company.role,activeShift?.id])

  async function printReceiptForSale(saleId:string,copy=false) {
    const epoch=printEpoch.current
    let restaurant=company.businessType==='restaurant'
    const ok=await printSavedReceipt({saleId,copy,t,locale,formatting,fallbackCurrency:currencyCode,
      onRestaurant:()=>{restaurant=true},
      registerBranchId:activeBranchId,profile:posProfile,business:tenantInfo,branchZones:branchZonesRef.current,legacyInclusive:taxInclusive,
      current:()=>epoch===printEpoch.current})
    if(ok && !restaurant && epoch===printEpoch.current){
      setLastSale(null)
      setLastSaleId(null)
    }
    return ok
  }

  // ─── Loading States ───────────────────────────────────────────

  if (config.redirectToDealPipeline) {
    return (
      <div className="flex items-center justify-center h-dvh bg-pp-surface-2">
        <Loader2 className="w-8 h-8 animate-spin text-pp-primary" />
      </div>
    )
  }

  if (shiftLoading) {
    return (
      <div className="flex items-center justify-center h-dvh bg-pp-surface-2">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin text-pp-primary mx-auto" />
          <p className="text-pp-fg-muted mt-4 font-medium">{t('posPage.loadingPos')}</p>
        </div>
      </div>
    )
  }

  if (loading && items.length === 0 && activeShift) {
    return (
      <div className="flex items-center justify-center h-dvh">
        <LoadingSpinner size="xl" text={t('posPage.loadingPos')} />
      </div>
    )
  }

  if (!shiftLoading && !activeShift && !shiftRecovery) {
    return (
      <div className="flex items-center justify-center h-dvh bg-gradient-to-br from-pp-surface-2 to-pp-surface-2">
        <div className="bg-pp-surface rounded-3xl shadow-pp-lg w-full max-w-md p-8 m-4 text-center">
          <div className="w-20 h-20 bg-gradient-to-br from-pp-success to-pp-success rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-pp-lg">
            <Clock size={40} className="text-pp-primary-fg" />
          </div>
          <h2 className="text-2xl font-bold text-pp-fg">{t('posPage.startShiftTitle')}</h2>
          <p className="text-pp-fg-muted mt-2 mb-6">{t('posPage.startShiftHint')}</p>

          <BillButton
            onClick={() => setShowShiftOpenModal(true)}
            // The register of the money is opened by the people who may
            // create a sale: the route of the shift refuses the others.
            disabled={!canCreateSales}
            className="max-lg:min-h-[44px] max-lg:min-w-[44px] w-full py-4 bg-gradient-to-r from-pp-success to-pp-success text-pp-primary-fg rounded-2xl font-bold text-lg shadow-pp-lg hover:from-pp-success hover:to-pp-success transition-all disabled:opacity-50"
          >
            {t('posPage.openShift')}
          </BillButton>

          <ShiftOpenModal
            isOpen={showShiftOpenModal}
            onClose={() => setShowShiftOpenModal(false)}
            onShiftOpened={(shift) => {
              setActiveShift(shift)
              setShowShiftOpenModal(false)
            }}
          />
        </div>
      </div>
    )
  }

  // ─── Main Render ──────────────────────────────────────────────

  return (
    // The product shell's focus mode gives the register the full height below
    // its top bar; the legacy layout keeps its own height and gutter offset.
    <CancelOutcomeContext.Provider value={cancelOutcomeUnknownNow}>
    <div
      className={
        POSPAY_PHASE2_ENABLED
          ? 'flex min-h-0 flex-1 overflow-hidden bg-pp-surface-2'
          : 'flex h-[calc(100dvh-48px)] md:h-[calc(100dvh-48px)] bg-pp-surface-2 -m-5 overflow-hidden'
      }
    >
      <RegisterFrame status={<>
        <Suspense fallback={null}>
          <BookingDraft branchId={activeBranchId} blocked={bookingImportBlocked}
            unavailable={config.enableKitchenSend} loading={loading || searchingItems} accept={importBookingDraft} />
        </Suspense>
        {company.businessType==="restaurant" && activeBranchId && <OfflineReview key={tenantId+userId+activeBranchId} branchId={activeBranchId} locale={locale}
          timeZone={formatting.context.timeZone} catalog={{menu:items,tables,customers,links:cart.flatMap(line=>line.modifiers??[])}}/>}
        {/* The register of the offline orders belongs to the people who take
            the orders: the waiter prepares his register and writes the orders
            of his tables and of his cars without a connection. The money of
            the register stays with the people who may collect it, so the
            controls of the cart ask the permission of the collection. */}
        {!cancelOutcomeUnknown && company.businessType==="restaurant" && userId && canTakeRestaurantOrders && <OfflinePreparation slug={company.tenantSlug} key={tenantId+userId+(activeShift?.id ?? "")}
          tenantId={tenantId} userId={userId} openingId={itemCount===0 ? activeShift?.id : undefined} locale={locale} onPrepared={row => { if (!cancelOutcomeUnknownNow()) onPrepared(row) }}/>}
        {company.businessType==="restaurant" && <div ref={setMobilePrintAlert} className="md:hidden"/>}
        {config.enableKitchenSend && activeBranchId && canTakeRestaurantOrders && <div className="flex shrink-0 flex-wrap gap-2 px-2 py-1">
          <OpenOrdersDialog key={activeBranchId} branchId={activeBranchId}
            resumeDisabled={registerBusy || !!cart.length || !!restaurantOrderId || isReturnMode}
            onResume={selectOpenOrder} />
          {canParkOpenOrder &&
            <BillButton className={openOrderControl} disabled={registerBusy} onClick={parkOpenOrder}>
              {t('openOrders.park')}
            </BillButton>}
        </div>}
      </>}>
      <RegisterLayout
        itemCount={itemCount}
        products={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {company.businessType==='restaurant' && activeBranchId && canReadKitchenOrders && <div className="max-h-[30dvh] shrink-0 overflow-y-auto">
              <CashierAutoPrint mobileAlert={mobilePrintAlert} tenantId={company.tenantId} branchId={activeBranchId} cashierPaper={posProfile?.receiptPrintFormat}/>
            </div>}
            <ProductGrid
              canProcessReturns={canProcessReturns && !cancelOutcomeUnknown}
              items={items}
              categories={categories}
              search={search}
              onSearchChange={setSearch}
              selectedCategory={selectedCategory}
              onCategoryChange={setSelectedCategory}
              onAddToCart={addToCart}
              isReturnMode={isReturnMode}
              searchingItems={searchingItems}
              hasMoreItems={hasMoreItems}
              activeShift={activeShift}
              posWarehouseName={posWarehouse?.name || null}
              onOpenShift={() => setShowShiftOpenModal(true)}
              onCloseShift={() => !cancelOutcomeUnknownNow() && setShowShiftCloseModal(true)}
              onOpenReturnLookup={() => !cancelOutcomeUnknownNow() && setShowReturnLookupModal(true)}
              cartHasItems={cart.length > 0}
              onReturnModeConfirm={() => !cancelOutcomeUnknownNow() && setReturnModeConfirm(true)}
              config={config}
              businessType={company.businessType}
            />
          </div>
        }
        cart={
          <CartPanel
            kitchenDocuments={confirmedBill?.hasSent ? <>
              {acceptedOrderNo && <p className="flex items-center gap-1.5 self-center text-xs text-pp-fg min-w-0">
                <span className="shrink-0">{restaurantPrintText('orderNumber')}</span>{' '}
                <span dir="ltr" className="break-all">{acceptedOrderNo}</span>
              </p>}
              <CashierBatches compact cashierPaper={posProfile?.receiptPrintFormat} key={confirmedBill.id+confirmedBill.updatedAt} id={confirmedBill.id}/>
            </> : null}
            cart={returnSale?.splitRefundBasis&&computedReturn?cart.map((item,index)=>({
              ...item,total:computedReturn.lines.find(line=>line.expanded.cartIndex===index)?.expanded.total??item.total,
            })):cart}
            isReturnMode={isReturnMode}
            returnAgainstSale={returnAgainstSale}
            config={config}
            selectedCustomer={selectedCustomer}
            selectedVehicle={selectedVehicle}
            customers={customers}
            filteredVehicles={filteredVehicles}
            onCustomerChange={selectCustomer}
            onVehicleSelect={handleVehicleSelect}
            onCreateCustomer={(name) => { setPendingCustomerName(name); setShowCustomerModal(true) }}
            onCreateVehicle={() => setShowVehicleModal(true)}
            onUpdateQuantity={updateQuantity}
            onRemoveFromCart={removeFromCart}
            onUpdatePrice={updatePrice}
            onSplitShare={(lineId,divisor)=>{
              if (cancelOutcomeUnknownNow()) return
              const basis=returnSale?.splitRefundBasis
              if(!basis)return
              setCart(previous=>previous.map(item=>{
                if(item.cartLineId!==lineId||!item.originalSaleItemId)return item
                const remaining=remainingShare(basis,item.originalSaleItemId)
                if(!remaining)return item
                const denominator=BigInt(remaining.denominator)*BigInt(divisor)
                if(String(denominator).length>128)return item
                return {...item,quantityShare:fraction(BigInt(remaining.numerator),denominator)}
              }))
            }}
            onSetQuantityDirectly={setQuantityDirectly}
            onClearCart={clearCart}
            onCancelReturnMode={cancelReturnMode}
            subtotal={isReturnMode && computedReturn ? moneyNumber(computedReturn.subtotal, currencyCode) : subtotal}
            itemCount={itemCount}
            discountAmount={isReturnMode && computedReturn ? moneyNumber(computedReturn.discount, currencyCode) : discountAmount}
            saleDiscount={saleDiscount}
            tax={isReturnMode && computedReturn ? moneyNumber(computedReturn.tax, currencyCode) : tax}
            isTaxExempt={isTaxExempt}
            total={isReturnMode ? moneyNumber(returnTotalText, currencyCode) : total}
            loyaltyRedeemValue={loyaltyRedeemValue}
            loyaltyRedeemPoints={loyaltyRedeemPoints}
            heldSales={heldSales}
            onShowHeldSales={() => setShowHeldSalesModal(true)}
            holdingInProgress={holdingInProgress}
            onHoldSale={holdSale}
            onOpenPayment={openPaymentModal}
            paymentDisabled={paymentBlocked}
            paymentNotice={canCollectPayment && !isReturnMode && taxContextFailed && (
              <div role="alert" className="p-3 text-sm text-pp-danger">
                {t('taxLookup.unavailable')}{' '}
                <BillButton type="button" className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 underline" onClick={() => setTaxRetry((attempt) => attempt + 1)}>
                  {t('taxLookup.retry')}
                </BillButton>
              </div>
            )}
            allowDiscount={allowDiscount && hasDiscountableBase && !cancelOutcomeUnknown}
            onShowDiscount={() => setShowDiscountModal(true)}
            loyaltyProgram={loyaltyProgram}
            orderType={orderType}
            onOrderTypeChange={config.showOrderTypeSelector ? type => void changeService(type, type === 'dine_in' ? selectedTableId : null) : undefined}
            allowedOrderTypes={orderTypesOfRole}
            canTakeOrders={canTakeRestaurantOrders}
            canCollectPayment={canCollectPayment}
            canProcessReturns={canProcessReturns}
            tables={tables}
            selectedTableId={selectedTableId}
            onRunningBills={config.enableKitchenSend&&canTakeRestaurantOrders?tableId=>!cancelOutcomeUnknownNow() && setPicker({tableId}):undefined}
            onTableSelect={config.showTableSelector && isCompanyScope && canTakeRestaurantOrders ? handleTableSelect : undefined}
            tipAmount={tipAmount}
            onTipChange={config.enableTips ? tip=>{
              if(!restaurantOrderId){tipAmountRef.current=tip;setTipAmount(tip);return true}
              return updateRestaurantHeader({tipAmount:toAmountText(tip)},()=>{tipAmountRef.current=tip;setTipAmount(tip)})
            } : undefined}
            onSendToKitchen={config.enableKitchenSend && canTakeRestaurantOrders ? handleSendToKitchen : undefined}
            restaurantOrderId={restaurantOrderId}
            canCancelOrder={canCancelOrder}
            onParkOrder={parkServerOrder}
            cancelOutcomeUnknown={cancelOutcomeUnknown}
            pendingCancelReason={pendingCancel?.reason}
            onCancelOrder={cancelRestaurantOrder}
            serviceChargeAction={serviceChargeAction}
            restaurantError={needsRestaurantReview ? t('reviewBill') : restaurantError}
            restaurantReview={restaurantQueue.reviewDraft()
              ? {label:t('reviewDraft'),onReview:()=>setReviewOpen(true)}
              : restaurantOrderId && (restaurantQueue.disputed() || needsRestaurantReview)
                ? {label:t('reviewBill'),onReview:()=>setRequestedBill({ id: restaurantOrderId })}
                : undefined}
            restaurantPending={restaurantPending}
            deliveryBill={confirmedBill}
            stationProgress={activeStationProgress}
            stationProgressStatus={activeStationProgressStatus}
            onDeliveryChange={fields=>updateRestaurantHeader(fields,()=>{})}
            onConfirmDelivery={confirmRestaurantDelivery}
            serviceLocked={currentBill?.hasSent || allowTableReassignment}
            allowTableReassignment={allowTableReassignment}
            // Station 4.3: the people who may serve a line in the branch of the
            // sale, and the performers of the lines of the cart.
            staff={staff}
            onEditInstructions={setEditingInstructions}
            onUpdatePerformers={updatePerformers}
            defaultStaffId={defaultStaffId}
            onDefaultStaffChange={setDefaultStaffId}
          />
        }
      />
      </RegisterFrame>

      {!cancelOutcomeUnknown && picker && <RunningBillsModal currency={currencyCode} tableId={picker.tableId}
        maySplit={(orderType)=>canTakeRestaurantOrders&&canCreateSales&&(orderTypesOfRole as readonly string[]).includes(orderType)} onClose={()=>setPicker(null)}
        onSelect={(id,paid)=>{
          if(cancelOutcomeUnknownNow())return
          if(restaurantPending || restaurantQueue.pending() || restaurantQueue.disputed() || restaurantQueue.reviewDraft())return
          if(paid){setPicker(null);setRecovery(id);return}
          if(cart.length && (!restaurantOrderId || !window.confirm(t('switchBill'))))return
          setPicker(null);setRequestedBill({ id })
        }}/>}
      {!cancelOutcomeUnknown && recovery && <OrderDetailDrawer orderId={recovery} isOpen onClose={()=>setRecovery(null)} onOrderUpdated={fetchTables}/>}
      {restaurantQueue.reviewDraft() && <>
        <PendingAttemptDialog isOpen={reviewOpen} processing={restaurantPending}
          message={t('reapplyWarning')} resendLabel={t('reapply')}
          onClose={()=>setReviewOpen(false)}
          onDiscard={()=>{restaurantQueue.discardDraft();setReviewOpen(false);setRestaurantError('')}}
          onResend={async()=>{
            if(cancelOutcomeUnknownNow()||restaurantPending||restaurantQueue.pending())return
            setRestaurantPending(true)
            try {
              const accepted=await restaurantQueue.reapply()
              setRequestedBill({ id: accepted.id })
            } catch {setRestaurantError(kitchenText('saveFailed'))}
            finally {setReviewOpen(false);setRestaurantPending(false)}
          }}/>
      </>}
      <POSPaymentModal
        appliedDeposit={isReturnMode ? undefined : depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).applied}
        needsExcessChoice={!isReturnMode && depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).needsChoice}
        excessControl={!isReturnMode && bookingCheckout?.deposit &&
          compareMoney(depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).excess, '0', currencyCode) > 0 &&
          <DepositExcess amount={depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).excess}
            currency={currencyCode} methods={depositExcessMethods()} choose={setExcessChoice}
            selected={depositForTotal(computePayableTotalText(config.enableTips ? tipAmount : 0)).needsChoice ? undefined : excessChoice?.method} />}
        splitOrderId={!cancelOutcomeUnknown && confirmedBill && (confirmedBill.orderType === 'dine_in' || confirmedBill.orderType === 'delivery') ? confirmedBill.id : undefined}
        confirmedRestaurantTotal={confirmedPayable}
        confirmedDeliveryFee={confirmedDeliveryFee}
        restaurantBill={confirmedBill}
        restaurantOrderType={confirmedBill?.orderType}
        deliveryPolicyState={confirmedBill?.deliveryPolicyState}
        isOpen={!cancelOutcomeUnknown && showPayment}
        onClose={() => { setExcessChoice(undefined); setShowPayment(false) }}
        onCompleteSale={completeSale}
        isReturnMode={isReturnMode}
        total={isReturnMode ? moneyNumber(returnTotalText, currencyCode) : total}
        loyaltyRedeemValue={loyaltyRedeemValue}
        selectedCustomer={selectedCustomer}
        processing={processing}
        paymentMethod={paymentMethod}
        setPaymentMethod={handlePaymentMethodChange}
        tenders={tenders}
        onTendersChange={setTenders}
        refundableTenders={refundTenders}
        refundSplit={effectiveRefundSplit}
        onRefundSplitChange={(split) => {
          setRefundSplit(split)
          setRefundSplitEdited(true)
        }}
        // Station 3.4 (decision D4): the money that is paid back and the part
        // of the return that is not money.
        refundMoneyTotal={refundParts.money}
        refundReceivableTotal={refundParts.receivable}
        refundStoreCreditTotal={refundParts.storeCredit}
        // Station 4.11: the part of the return that goes back to the deposit
        // of the appointment. The money of a deposit never leaves the drawer.
        depositRefundTotal={depositShareText}
        refundMethod={refundMethod}
        setRefundMethod={setRefundMethod}
        amountPaid={amountPaid}
        setAmountPaid={setAmountPaid}
        creditAmount={creditAmount}
        setCreditAmount={setCreditAmount}
        customerCredit={customerCredit}
        enabledPaymentMethods={enabledPaymentMethods}
        enabledRefundMethods={enabledRefundMethods}
        loyaltyProgram={loyaltyProgram}
        loyaltyPointsToRedeem={loyaltyPointsToRedeem}
        setLoyaltyPointsToRedeem={value => { setExcessChoice(undefined); setLoyaltyPointsToRedeem(value) }}
        showLoyaltyRedeem={showLoyaltyRedeem}
        setShowLoyaltyRedeem={setShowLoyaltyRedeem}
        tierRedeemRate={tierRedeemRate}
        loyaltyRedeemPoints={loyaltyRedeemPoints}
        tipAmount={config.enableTips ? tipAmount : undefined}
        currency={tenantInfo?.currency}
        giftCardNumber={giftCardNumber}
        setGiftCardNumber={setGiftCardNumber}
        giftCardInfo={giftCardInfo}
        giftCardLookupLoading={giftCardLookupLoading}
        onLookupGiftCard={lookupGiftCard}
      />

      <HeldSalesModal
        isOpen={showHeldSalesModal}
        onClose={() => setShowHeldSalesModal(false)}
        heldSales={heldSales}
        onRecall={recallHeldSale}
        onDelete={deleteHeldSale}
      />

      <ReturnLookupModal
        isOpen={!cancelOutcomeUnknown && showReturnLookupModal}
        onClose={() => { setShowReturnLookupModal(false); setReturnSearchQuery(''); setReturnSearchResults([]) }}
        onLoadSaleForReturn={loadSaleForReturn}
        onManualReturnMode={() => { if (cancelOutcomeUnknownNow()) return; clearCart(); setShowReturnLookupModal(false); setIsReturnMode(true); setReturnAgainstSale(null); setRefundableTenders([]); setRefundSplit([]); setRefundSplitEdited(false); setReturnSearchQuery(''); setReturnSearchResults([]); toast.info(t('posPage.manualReturnMode')) }}
        returnSearchQuery={returnSearchQuery}
        setReturnSearchQuery={setReturnSearchQuery}
        returnSearchResults={returnSearchResults}
        searchingReturns={searchingReturns}
      />

      <VehicleMismatchDialog
        isOpen={showMismatchDialog}
        mismatchInfo={mismatchInfo}
        pendingVehicle={pendingVehicle}
        onKeepCustomer={() => {
          if (pendingVehicle) setSelectedVehicle(pendingVehicle)
          setShowMismatchDialog(false)
          setMismatchInfo(null)
          setPendingVehicle(null)
        }}
        onUseVehicleOwner={() => {
          if (cancelOutcomeUnknownNow()) return
          if (mismatchInfo) {
            const owner = customers.find(c => c.id === mismatchInfo.vehicleOwnerId)
            setSelectedCustomer(owner || null)
          }
          if (pendingVehicle) setSelectedVehicle(pendingVehicle)
          setShowMismatchDialog(false)
          setMismatchInfo(null)
          setPendingVehicle(null)
        }}
        onCancel={() => {
          setShowMismatchDialog(false)
          setMismatchInfo(null)
          setPendingVehicle(null)
        }}
      />

      <CustomerFormModal
        isOpen={showCustomerModal}
        onClose={() => { setShowCustomerModal(false); setPendingCustomerName('') }}
        onSaved={(customer) => {
          setCustomers(current => [...current, customer])
          selectCustomer(customer)
        }}
        initialName={pendingCustomerName}
      />

      <VehicleModal
        isOpen={showVehicleModal}
        onClose={() => setShowVehicleModal(false)}
        onCreated={(vehicle) => {
          fetchVehicles()
          if (cancelOutcomeUnknownNow()) return
          setSelectedVehicle(vehicle as Vehicle)
          if (vehicle.customerId) setSelectedCustomer(customers.find(c => c.id === vehicle.customerId) || null)
        }}
        customers={customers}
        makes={makes}
        onMakesUpdated={fetchMakes}
        onCustomersUpdated={fetchCustomers}
        selectedCustomerId={selectedCustomer?.id}
      />

      {/* Sale Success Modal */}
      <SaleSuccessModal
        lastSale={cancelOutcomeUnknown ? null : lastSale}
        lastSaleId={lastSaleId}
        onDismiss={() => { setLastSale(null); setLastSaleId(null) }}
        onPrintReceipt={printReceiptForSale}
        printingReceipt={printingReceipt}
      />

      {/* The recovery window only hides itself: the stored attempt survives a close and is
          dropped by the explicit discard, after its own confirmation (station 1.10, F2). */}
      {!cancelOutcomeUnknown && recoveryOpen && pendingAttempt && protectedTerminalCheckout(pendingAttempt) && (
        <TerminalAttemptDialog key={pendingAttempt.key} attemptKey={pendingAttempt.key}
          checkout={pendingAttempt} currency={currencyCode} processing={processing}
          onClose={() => setRecoveryOpen(false)} onFinish={() => resendPendingAttempt(true)}
          onRelease={discardPendingAttempt} />
      )}
      <PendingAttemptDialog
        isOpen={!cancelOutcomeUnknown && recoveryOpen && pendingAttempt !== null && !protectedTerminalCheckout(pendingAttempt)}
        onClose={() => setRecoveryOpen(false)}
        onResend={() => resendPendingAttempt()}
        onDiscard={pendingAttempt && restaurantPayment(pendingAttempt) ? undefined : requestDiscardPendingAttempt}
        processing={processing}
      />

      <ConfirmModal
        isOpen={discardConfirmOpen}
        onClose={() => setDiscardConfirmOpen(false)}
        onConfirm={discardPendingAttempt}
        title={t('posPage.discardAttemptTitle')}
        message={hasCardPayment(pendingAttempt)
          ? `${t('posPage.discardAttemptMessage')} ${t('posPage.discardCardTerminalWarning')}`
          : t('posPage.discardAttemptMessage')}
        confirmText={t('posPage.discardAttemptConfirm')}
        cancelText={t('posPage.discardAttemptCancel')}
        variant="danger"
      />

      <ConfirmModal
        isOpen={conflictNotice.open}
        onClose={() => setConflictNotice({ open: false, kind: 'sale' })}
        onConfirm={discardConflictingAttempt}
        title={t('posPage.earlierAttemptExistsTitle')}
        message={conflictNotice.open && userId && hasCardPayment(getPendingAttempt({
          tenantId, userId, kind: conflictNotice.kind, billId: conflictNotice.kind === 'sale' ? restaurantOrderId ?? undefined : undefined,
        }))
          ? `${t('posPage.earlierAttemptExistsMessage')} ${t('posPage.discardCardTerminalWarning')}`
          : t('posPage.earlierAttemptExistsMessage')}
        confirmText={t('posPage.earlierAttemptExistsConfirm')}
        cancelText={t('posPage.earlierAttemptExistsCancel')}
        variant="warning"
      />

      <ConfirmModal
        isOpen={recallConfirm.open}
        onClose={() => setRecallConfirm({ open: false, heldSale: null })}
        onConfirm={() => {
          if (recallConfirm.heldSale) performRecallHeldSale(recallConfirm.heldSale)
          setRecallConfirm({ open: false, heldSale: null })
        }}
        title={t('posPage.replaceCartTitle')}
        message={t('posPage.replaceCartMessage')}
        confirmText={t('posPage.replace')}
        variant="warning"
      />

      <ConfirmModal
        isOpen={deleteHeldConfirm.open}
        onClose={() => setDeleteHeldConfirm({ open: false, id: null })}
        onConfirm={performDeleteHeldSale}
        title={t('posPage.deleteHeldSaleTitle')}
        message={t('posPage.deleteHeldSaleMessage')}
        confirmText={t('posPage.delete')}
        variant="danger"
      />

      <ConfirmModal
        isOpen={!cancelOutcomeUnknown && returnModeConfirm}
        onClose={() => setReturnModeConfirm(false)}
        onConfirm={() => {
          if (cancelOutcomeUnknownNow()) return
          clearCart()
          setShowReturnLookupModal(true)
          setReturnModeConfirm(false)
        }}
        title={t('posPage.startReturnTitle')}
        message={t('posPage.startReturnMessage')}
        confirmText={t('posPage.continue')}
        variant="warning"
      />

      {/* The register is never left without a way to open a shift: after a refusal
          for want of an open shift the dialog opens over the cart that was kept. */}
      <ShiftOpenModal
        isOpen={showShiftOpenModal}
        onClose={() => setShowShiftOpenModal(false)}
        onShiftOpened={(shift) => {
          setActiveShift(shift)
          setShowShiftOpenModal(false)
          if (shiftRecovery) {
            setShiftRecovery(false)
            // The saved split and the credit stay as they were: the cashier confirms
            // the payment again instead of it being sent for them.
            toast.success(t('posPage.shiftOpenedReconfirm'))
          }
        }}
      />

      <ShiftCloseModal
        isOpen={!cancelOutcomeUnknown && showShiftCloseModal}
        shift={activeShift}
        onClose={() => setShowShiftCloseModal(false)}
        onShiftClosed={(closedShiftId) => {
          setShowShiftCloseModal(false)
          // Only the shift of this register is dropped: a manager who closed
          // the shift of a colleague keeps their own shift and their cart.
          if (activeShift && closedShiftId === activeShift.id) {
            setActiveShift(null)
            if (cart.length > 0 && !cancelOutcomeUnknownNow()) {
              toast.warning(t('posPage.shiftClosedCartCleared'))
              clearCart()
            }
          }
        }}
      />

      <DiscountModal
        isOpen={showDiscountModal}
        onClose={() => setShowDiscountModal(false)}
        onApply={discount=>void updateRestaurantHeader({discountType:discount.type,discountValue:toAmountText(discount.value),
          discountReason:discount.reason},()=>setSaleDiscount(discount))}
        onRemove={()=>void updateRestaurantHeader({discountType:null},()=>setSaleDiscount({type:'percentage',value:0,reason:''}))}
        currentDiscount={saleDiscount}
        subtotal={discountableBase}
        maxDiscountPercent={maxDiscountPct}
        allowDiscount={allowDiscount && hasDiscountableBase}
      />

      {/* Supermarket: Weight Input Modal */}
      <WeightInputModal
        isOpen={!!weightInputItem}
        item={weightInputItem}
        onClose={() => setWeightInputItem(null)}
        onConfirm={(weight) => {
          if (weightInputItem) addToCartWithWeight(weightInputItem, weight)
        }}
      />

      {/* Serial Number Picker Modal */}
      <SerialPickerModal
        isOpen={!!serialPickerItem}
        item={serialPickerItem}
        warehouseId={posWarehouse?.id || null}
        quantity={1}
        onClose={() => setSerialPickerItem(null)}
        onConfirm={addToCartWithSerials}
      />

      {/* Restaurant: Modifier Picker Modal */}
      {editingInstructions && !withdrawal && <InstructionEditor line={editingInstructions}
        onClose={() => setEditingInstructions(null)}
        onConfirm={fields => void correctLine(editingInstructions, fields)} />}
      <CancellationReasonModal listedOnly restaurantCaptions documentType="sales_order"
        isOpen={!!withdrawal} processing={restaurantPending}
        onClose={() => setWithdrawal(null)}
        onConfirm={reason => { if (withdrawal) void correctLine(withdrawal.line,withdrawal.fields,reason) }} />
      <ModifierPickerModal
        isOpen={showModifierPicker}
        itemId={modifierPickerItem?.id || null}
        itemName={modifierPickerItem?.name || ''}
        onClose={() => { setShowModifierPicker(false); setModifierPickerItem(null) }}
        onConfirm={addToCartWithModifiers}
      />
    </div>
    </CancelOutcomeContext.Provider>
  )
}
