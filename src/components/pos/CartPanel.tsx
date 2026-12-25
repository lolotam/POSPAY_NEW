'use client'
import {BillSplitPanel} from './BillSplitPanel'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, Minus, Trash2, ShoppingBag, Pause, Clock, ChevronRight, User, Car, Tag, Star, Heart, ChevronDown, Check, X } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { addMoney, compareMoney, moneyInputStep, mulMoney, roundMoney, subMoney } from '@/lib/money'
import { displayMoney, toAmountText } from '@/lib/utils/money-values'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { Input } from '@/components/ui/input'
import { OrderTypeSelector, type OrderType } from './OrderTypeSelector'
import { TableSelector } from './TableSelector'
import { PerformerPicker } from './PerformerPicker'
import { DeliveryOrderFields, parseDeliveryFee } from './DeliveryOrderFields'
import { DeliveryQuote, type DeliveryConfirmBody, type DeliveryQuoteValue } from './DeliveryQuote'
import type { ConfirmedBill } from '@/lib/pos/restaurant-queue'
import { ServiceChargeRow, serviceChargeView } from '@/components/restaurant/ServiceChargeRow'
import { KitchenStationProgress } from '@/components/restaurant/KitchenStationProgress'
import { hasVisibleStationProgress, type OrderStationProgress } from '@/lib/pos/kitchen-station-progress'
import { BUILTIN_REASONS, BUILTIN_REASON_SETS, RESTAURANT_REASONS, restaurantReasonKey } from '@/components/modals/cancellation-reasons'
import { Button as KitchenButton } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { useLocale, useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import type { CartItem, Customer, Vehicle, HeldSale, SaleForReturn, LoyaltyProgram, POSBusinessConfig, RestaurantTable, PerformerShare, StaffOption } from './types'

/** The value of the "not assigned" choice of the staff of the new lines. */
const NOT_ASSIGNED_STAFF = '__not_assigned__'

interface CartPanelProps {
  cart: CartItem[]
  isReturnMode: boolean
  returnAgainstSale: SaleForReturn | null

  config: POSBusinessConfig

  selectedCustomer: Customer | null
  selectedVehicle: Vehicle | null
  customers: Customer[]
  filteredVehicles: Vehicle[]
  onCustomerChange: (customer: Customer | null) => void
  onVehicleSelect: (vehicleId: string) => void
  onCreateCustomer: (name: string) => void
  onCreateVehicle: () => void

  onUpdateQuantity: (cartLineId: string, delta: number) => void
  onRemoveFromCart: (cartLineId: string) => void
  onUpdatePrice: (cartLineId: string, newPrice: number) => void
  onSplitShare?: (cartLineId:string, divisor:1|2)=>void
  onSetQuantityDirectly: (cartLineId: string, qty: number) => void
  onClearCart: () => void
  onCancelReturnMode: () => void

  subtotal: number
  itemCount: number
  discountAmount: number
  saleDiscount: { type: 'percentage' | 'fixed'; value: number; reason: string }
  tax: number
  isTaxExempt: boolean
  total: number
  loyaltyRedeemValue: number
  loyaltyRedeemPoints: number

  heldSales: HeldSale[]
  onShowHeldSales: () => void
  holdingInProgress: boolean
  onHoldSale: () => void

  onOpenPayment: () => void
  /** True while checkout pricing is unavailable. */
  paymentDisabled?: boolean
  paymentNotice?: ReactNode

  allowDiscount: boolean
  onShowDiscount: () => void

  loyaltyProgram: LoyaltyProgram | null

  // Restaurant
  orderType?: OrderType
  onOrderTypeChange?: (type: OrderType) => void
  /** The order types the role of the person may take. */
  allowedOrderTypes?: readonly OrderType[]
  /** False when the role of the person may not take the orders of the restaurant. */
  canTakeOrders?: boolean
  /** False when the role of the person may not collect the payment. */
  canCollectPayment?: boolean
  stationProgress?: OrderStationProgress | null
  stationProgressStatus?: 'loading' | 'unavailable'
  /**
   * False when the role of the person may not process a return.
   *
   * A refund is the work of the people who may process returns: it does not
   * follow the collection of the money, so a role that may process a return
   * without taking the orders of the restaurant keeps the refund. When the
   * screen does not say, the refund follows the collection, as it always did.
   */
  canProcessReturns?: boolean
  tables?: RestaurantTable[]
  selectedTableId?: string | null
  onRunningBills?:(tableId?:string)=>void
  onTableSelect?: (tableId: string) => void
  tipAmount?: number
  onTipChange?: (amount: number) => void | boolean | Promise<unknown>
  kitchenDocuments?: React.ReactNode
  onSendToKitchen?: () => void
  restaurantOrderId?: string | null
  deliveryBill?: ConfirmedBill | null
  onDeliveryChange?: (fields:object)=>Promise<boolean>
  onConfirmDelivery?: (body: DeliveryConfirmBody) => Promise<ConfirmedBill | null>
  serviceLocked?: boolean
  allowTableReassignment?: boolean
  serviceChargeAction?: React.ReactNode
  restaurantPending?: boolean
  restaurantError?: string
  restaurantReview?: {label:string;onReview:()=>void}
  /** False when the role certainly may not cancel the bound order (fail-closed default). */
  canCancelOrder?: boolean
  /** Keeps the bound server order open and clears the cart. Returns false when the order may not be parked now. */
  onParkOrder?: () => boolean | void
  /** Cancels the bound server order through the existing API. */
  onCancelOrder?: (reason: string) => Promise<{ ok: boolean; error?: string }>
  pendingCancelReason?: string
  cancelOutcomeUnknown?: boolean

  // Station 4.3: the people who may serve a line in the branch of the sale,
  // and the performers of the lines of the cart.
  staff?: StaffOption[]
  onEditInstructions?: (line: CartItem) => void
  onUpdatePerformers?: (cartLineId: string, performers: PerformerShare[]) => void
  defaultStaffId?: string | null
  onDefaultStaffChange?: (userId: string | null) => void
}

async function loadCancelReasons(): Promise<string[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch('/api/cancellation-reasons?documentType=sales_order')
      const rows = res.ok ? await res.json() : null
      if (!Array.isArray(rows)) continue
      const reasons = rows.flatMap(row =>
        typeof row?.reason === 'string' && row.reason.trim() ? [String(row.reason)] : [])
      if (reasons.length) return [...new Set(reasons)]
      if (!rows.length) break
    } catch {
      // Retry once before offering the built-in choices.
    }
  }
  return [...Object.values(RESTAURANT_REASONS).map(r => r.value),
    ...BUILTIN_REASON_SETS.service.map(key => BUILTIN_REASONS[key].value)]
}

export function CartPanel({
  cart,
  isReturnMode,
  returnAgainstSale,
  config,
  selectedCustomer,
  selectedVehicle,
  customers,
  filteredVehicles,
  onCustomerChange,
  onVehicleSelect,
  onCreateCustomer,
  onCreateVehicle,
  onUpdateQuantity,
  onRemoveFromCart,
  onUpdatePrice,
  onSetQuantityDirectly,
  onSplitShare,
  onClearCart,
  onCancelReturnMode,
  subtotal,
  itemCount,
  discountAmount,
  saleDiscount,
  tax,
  isTaxExempt,
  total,
  loyaltyRedeemValue,
  loyaltyRedeemPoints,
  heldSales,
  onShowHeldSales,
  holdingInProgress,
  onHoldSale,
  onOpenPayment,
  paymentDisabled = false,
  paymentNotice,
  allowDiscount,
  onShowDiscount,
  loyaltyProgram,
  orderType,
  onOrderTypeChange,
  allowedOrderTypes,
  canTakeOrders = true,
  canCollectPayment = true,
  stationProgress,
  stationProgressStatus,
  canProcessReturns,
  tables,
  selectedTableId,
  onRunningBills, onTableSelect,
  tipAmount,
  onTipChange,
  kitchenDocuments,
  onSendToKitchen,
  restaurantOrderId,
  deliveryBill, onDeliveryChange, onConfirmDelivery,
  serviceLocked = false,
  allowTableReassignment = false,
  restaurantPending = false,
  restaurantError,
  restaurantReview,
  canCancelOrder = false,
  onParkOrder,
  onCancelOrder,
  pendingCancelReason,
  cancelOutcomeUnknown = pendingCancelReason !== undefined,
  serviceChargeAction,
  staff = [],
  onEditInstructions,
  onUpdatePerformers,
  defaultStaffId,
  onDefaultStaffChange,
}: CartPanelProps) {
  const t = useTranslations('pos')
  const ui = useTranslations('ui')
  const locale = useLocale()
  const { currency: currencyCode } = useCurrency()
  const [deliveryDraft, setDeliveryDraft] = useState<{version:string; value:DeliveryQuoteValue}>()
  const [clearOrderDialog, setClearOrderDialog] = useState(false)
  const [clearOrderBusy, setClearOrderBusy] = useState(false)
  const [clearOrderError, setClearOrderError] = useState('')
  const sales = useTranslations('sales')
  const [reasons, setReasons] = useState<string[]>([])
  const [chosenReason, setChosenReason] = useState('')
  const cancelReason = pendingCancelReason ?? (reasons.includes(chosenReason) ? chosenReason : '')
  useEffect(() => {
    if (!clearOrderDialog || !restaurantOrderId || !canCancelOrder || pendingCancelReason) return
    let active = true
    void loadCancelReasons().then(values => { if (active) setReasons(values) })
    return () => { active = false }
  }, [clearOrderDialog, restaurantOrderId, canCancelOrder, pendingCancelReason])
  // A synchronous lock for the cancel action: two taps in the same frame must
  // not start two PUT commands with two different idempotency keys.
  const clearOrderCancelRef = useRef(false)
  // Header saves also bump updatedAt. Only the bill identity, policy, area and
  // other server delivery fields matter here; the quote and the confirmation
  // keep reading the current server version from the bill.
  const deliveryVersion = deliveryBill ? JSON.stringify([
    deliveryBill.id,
    deliveryBill.deliveryPolicyState ?? null,
    deliveryBill.deliveryAcceptedAt ?? null,
    deliveryBill.deliveryDecisionRevision ?? null,
    deliveryBill.deliveryAreaId ?? null,
    deliveryBill.deliveryAreaName ?? null,
    deliveryBill.deliveryAddress ?? null,
    deliveryBill.deliveryPhone ?? null,
    deliveryBill.deliveryNotes ?? null,
    deliveryBill.deliveryFee ?? null,
    deliveryBill.deliveryTerms ?? null,
  ]) : ''
  // A cart that loses its server order, changes its order type or receives new
  // delivery terms discards the draft, so it is never revived when the old
  // values return. An accepted delivery moves to the confirmed terms of the bill.
  useEffect(() => {
    setDeliveryDraft(undefined)
    if (!restaurantOrderId) {
      setClearOrderDialog(false)
      setClearOrderError('')
    }
  }, [restaurantOrderId, orderType, deliveryVersion])
  const activeDeliveryDraft = orderType === 'delivery' && deliveryBill &&
    deliveryDraft?.version === deliveryVersion
      ? deliveryDraft.value : undefined
  const deliveryFee = activeDeliveryDraft ? parseDeliveryFee(activeDeliveryDraft.deliveryFee, currencyCode) : null
  const moneyLocale = useMoneyLocale()
  const restaurantServiceCharge = serviceChargeView(deliveryBill, currencyCode)
  // Station 2.7d: the weights and the money of the cart are written through
  // the shared formatting layer, so the grouping and the digits of the text
  // are the ones of the language of the screen.
  const formatting = useFormatting()
  const company = useCompanyOptional()
  const businessType = company?.businessType
  const showHold = !isReturnMode && businessType !== 'restaurant' && !onSendToKitchen
  // The business-type terms keep the English contract of `src/lib/terminology.ts`.
  const currentSaleTerm =
    businessType === 'restaurant' ? t('business.restaurant.currentSale')
      : businessType === 'auto_service' ? t('business.auto_service.currentSale')
        : businessType === 'dealership' ? t('business.dealership.currentSale')
          : t('business.retail.currentSale')
  const walkInCustomerTerm =
    businessType === 'restaurant' ? t('business.restaurant.walkInCustomer')
      : businessType === 'dealership' ? t('business.dealership.walkInCustomer')
        : t('business.retail.walkInCustomer')
  const payNowTerm =
    businessType === 'restaurant' ? t('business.restaurant.payNow')
      : t('business.retail.payNow')
  const kgUnit = t('common.kg')

  // The tip is typed in an uncontrolled field and saved on blur. The Pay
  // action sits beside the field: a tap on it blurs the field first, and the
  // save it starts used to disable the button before the click arrived. The
  // tip action keeps the field focused for that tap, commits the tip inside
  // the click, and opens the payment once the save resolved.
  const tipInputRef = useRef<HTMLInputElement | null>(null)
  const committedTipRef = useRef(tipAmount ?? 0)
  const payActionPressedRef = useRef(false)
  const tipPayInFlightRef = useRef(false)
  // The save of the tip that is still on its way: the Pay action waits for it
  // so a save started by a blur is never left behind by the payment.
  const inFlightTipSaveRef = useRef<Promise<unknown> | null>(null)
  const [tipSaving, setTipSaving] = useState(false)
  /** Removes the listeners of the current press of the Pay action, if any. */
  const payPressCleanupRef = useRef<(() => void) | null>(null)
  // The newest callback of the page, read after an await: the closure of the
  // render that started the save may carry an old total or an old block.
  const onOpenPaymentRef = useRef(onOpenPayment)
  onOpenPaymentRef.current = onOpenPayment
  useEffect(() => {
    committedTipRef.current = tipAmount ?? 0
  }, [tipAmount, restaurantOrderId])
  useEffect(() => {
    if (!inFlightTipSaveRef.current) return
    inFlightTipSaveRef.current = null
    setTipSaving(false)
  }, [restaurantOrderId])

  // The flag ignores the blur caused by the press of the Pay action. It is
  // cleared when the press ends, and when the action runs, so a later edit of
  // the tip is saved on blur again even when the button became disabled or the
  // pointer never left it.
  function releasePayActionOnPressEnd() {
    if (typeof window === 'undefined') return
    // A press fires pointerdown and mousedown: the second one replaces the
    // listeners of the first instead of stacking another set on the window.
    payPressCleanupRef.current?.()
    const release = () => {
      payActionPressedRef.current = false
      cleanup()
    }
    const cleanup = () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('mouseup', release)
      window.removeEventListener('pointercancel', release)
      if (payPressCleanupRef.current === cleanup) payPressCleanupRef.current = null
    }
    payPressCleanupRef.current = cleanup
    window.addEventListener('pointerup', release, { once: true })
    window.addEventListener('mouseup', release, { once: true })
    window.addEventListener('pointercancel', release, { once: true })
  }

  // A cart that is gone does not keep its listeners on the window.
  useEffect(() => () => {
    payPressCleanupRef.current?.()
  }, [])

  function normalizeTipInput(raw: string): number {
    const trimmed = raw.trim()
    let normalized = 0
    if (trimmed) {
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
        const rounded = roundMoney(trimmed, currencyCode)
        normalized = compareMoney(rounded, '0', currencyCode) > 0 ? Number(rounded) : 0
      } else {
        const num = parseFloat(trimmed)
        if (Number.isFinite(num) && num > 0) {
          const rounded = roundMoney(num, currencyCode)
          normalized = compareMoney(rounded, '0', currencyCode) > 0 ? Number(rounded) : 0
        }
      }
    }
    return normalized
  }

  function hasUncommittedTip(): boolean {
    const input = tipInputRef.current
    if (!input || !onTipChange) return false
    return normalizeTipInput(input.value) !== committedTipRef.current
  }

  function commitTip(input: HTMLInputElement | null): void | boolean | Promise<unknown> {
    if (!input || !onTipChange) return undefined
    if (inFlightTipSaveRef.current) return inFlightTipSaveRef.current
    const normalized = normalizeTipInput(input.value)
    input.value = String(normalized)
    if (normalized === committedTipRef.current) return undefined
    const previous = committedTipRef.current
    committedTipRef.current = normalized
    const result = onTipChange(normalized)
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      const pending: Promise<unknown> = Promise.resolve(result).then(
        (ok) => {
          if (inFlightTipSaveRef.current !== pending) return false
          if (ok === false && tipInputRef.current === input) committedTipRef.current = previous
          return ok
        },
        () => {
          if (tipInputRef.current === input) committedTipRef.current = previous
          return false
        },
      )
      inFlightTipSaveRef.current = pending
      setTipSaving(true)
      void pending.then(() => {
        if (inFlightTipSaveRef.current !== pending) return
        inFlightTipSaveRef.current = null
        setTipSaving(false)
      })
      return pending
    }
    if (result === false) committedTipRef.current = previous
    return result
  }

  async function openPaymentAfterTip() {
    payActionPressedRef.current = false
    if (tipPayInFlightRef.current) return
    tipPayInFlightRef.current = true
    try {
      const result = commitTip(tipInputRef.current)
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        const ok = await result
        if (ok === false) return
      } else if (result === false) {
        return
      }
      // A save that started before this tap (a blur or Enter) may still be on
      // its way: the payment waits for it and stays closed when it fails.
      const pending = inFlightTipSaveRef.current
      if (pending) {
        const ok = await pending
        if (ok === false) return
      }
      await Promise.resolve(onOpenPaymentRef.current())
    } finally {
      tipPayInFlightRef.current = false
    }
  }

  function requestClearCart() {
    if (!restaurantOrderId) {
      onClearCart()
      return
    }
    setChosenReason('')
    setReasons([])
    setClearOrderError('')
    setClearOrderDialog(true)
  }

  function parkBoundOrder() {
    if (clearOrderCancelRef.current) return
    if (onParkOrder) {
      // The page answers false when the order may not be parked now: the
      // dialog stays open instead of closing silently without clearing.
      const parked = onParkOrder()
      if (parked === false) return
    } else {
      onClearCart()
    }
    setClearOrderDialog(false)
    setClearOrderError('')
  }

  async function cancelBoundOrder() {
    if (!canCancelOrder || !cancelReason || !onCancelOrder || clearOrderCancelRef.current) return
    clearOrderCancelRef.current = true
    setClearOrderBusy(true)
    setClearOrderError('')
    try {
      const result = await onCancelOrder(cancelReason)
      if (result.ok) {
        setClearOrderDialog(false)
        onClearCart()
      } else {
        setClearOrderError(result.error || t('cart.cancelOrderFailed'))
      }
    } catch {
      setClearOrderError(t('cart.cancelOrderFailed'))
    } finally {
      clearOrderCancelRef.current = false
      setClearOrderBusy(false)
    }
  }

  return (
    <div
      data-cart-region="root"
      className="w-full min-w-0 md:w-[420px] flex-shrink-0 flex flex-col bg-pp-surface md:border-s shadow-pp-lg overflow-y-auto md:h-full md:min-h-0"
    >
      {/* The panel is one scroll column on every size. The header, the lines
          and the footer keep their natural height, so a short screen scrolls
          the panel instead of cutting a part of it away. */}
      <div
        data-cart-region="header"
        inert={cancelOutcomeUnknown}
        className={`px-5 py-4 border-b md:shrink-0 ${isReturnMode ? 'bg-pp-danger-soft' : 'bg-pp-surface'}`}
      >
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className={`text-xl font-bold ${isReturnMode ? 'text-pp-danger' : 'text-pp-fg'}`}>
              {isReturnMode ? t('cart.returnTitle') : currentSaleTerm}
            </h2>
            {isReturnMode && returnAgainstSale && (
              <p className="text-sm text-pp-danger">{t('cart.invoiceLabel')} <bdi dir="ltr">{returnAgainstSale.invoiceNo}</bdi>
              {returnAgainstSale.restaurantPartNo && <> · {t('billSplit.part',{n:returnAgainstSale.restaurantPartNo})}</>}</p>
            )}
          </div>
          {isReturnMode && (
            <KitchenButton
              onClick={onCancelReturnMode}
              className="px-3 py-1.5 min-h-[44px] xl:min-h-0 bg-pp-surface-3 text-pp-fg-soft rounded text-sm font-medium hover:bg-pp-surface-3"
            >
              {t('common.cancel')}
            </KitchenButton>
          )}
        </div>

        {/* Customer & Vehicle Selection */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-pp-info-soft rounded flex items-center justify-center">
              <User size={16} className="text-pp-primary" />
            </div>
            <div className="flex-1">
              <CreatableSelect
                options={customers.map(c => ({ value: c.id, label: c.name }))}
                value={selectedCustomer?.id || ''}
                onChange={(value) => onCustomerChange(customers.find(c => c.id === value) || null)}
                onCreateNew={(name) => onCreateCustomer(name)}
                placeholder={walkInCustomerTerm}
                createLabel={t('cart.addCustomer')}
              />
            </div>
          </div>

          {config.showVehicleSelector && (
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-pp-accent-soft rounded flex items-center justify-center">
                <Car size={16} className="text-pp-accent" />
              </div>
              <div className="flex-1">
                <CreatableSelect
                  options={filteredVehicles.map(v => ({
                    value: v.id,
                    label: `${v.year ? `${v.year} ` : ''}${v.make} ${v.model}${v.licensePlate ? ` (${v.licensePlate})` : ''}`
                  }))}
                  value={selectedVehicle?.id || ''}
                  onChange={(value) => onVehicleSelect(value)}
                  onCreateNew={() => onCreateVehicle()}
                  placeholder={t('cart.selectVehicle')}
                  createLabel={t('cart.addVehicle')}
                />
              </div>
            </div>
          )}
        </div>

        {/* Station 4.3: the staff of the new lines of the cart */}
        {onDefaultStaffChange && staff.length > 0 && !isReturnMode && (
          <div className="mt-2">
            <label className="block text-xs font-medium text-pp-fg-soft mb-1">
              {t('cart.staffForNewLines')}
            </label>
            <Select
              value={defaultStaffId ?? null}
              onValueChange={(value) =>
                onDefaultStaffChange(
                  typeof value === 'string' && value && value !== NOT_ASSIGNED_STAFF ? value : null,
                )
              }
              placeholder={t('cart.staffForNewLinesPlaceholder')}
            >
              <SelectTrigger
                aria-label={t('cart.staffForNewLines')}
                className="min-h-[44px] xl:min-h-0 w-full rounded border border-pp-border bg-pp-surface px-2 py-1 text-sm text-pp-fg"
              >
                <SelectValue placeholder={t('cart.staffForNewLinesPlaceholder')} />
                <ChevronDown size={14} aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className="z-50 bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg">
                {/* The choice that takes the default away: the lines of the cart
                    are then not assigned to anybody. */}
                <SelectItem
                  key="not-assigned"
                  value={NOT_ASSIGNED_STAFF}
                  label={t('cart.staffForNewLinesNone')}
                  className="px-3 py-2 min-h-[44px] xl:min-h-0 cursor-pointer text-sm flex items-center gap-2 outline-none data-highlighted:bg-pp-surface-2"
                >
                  <span className="flex-1 truncate">{t('cart.staffForNewLinesNone')}</span>
                  <SelectItemIndicator className="text-pp-accent">
                    <Check size={14} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
                {staff.map((member) => (
                  <SelectItem
                    key={member.id}
                    value={member.id}
                    label={member.fullName}
                    className="px-3 py-2 min-h-[44px] xl:min-h-0 cursor-pointer text-sm flex items-center gap-2 outline-none data-highlighted:bg-pp-surface-2"
                  >
                    <span className="flex-1 truncate">{member.fullName}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={14} aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Restaurant: Order Type + Table Selector */}
        {config.showOrderTypeSelector && onOrderTypeChange && !isReturnMode && (
          <div className="mt-2">
            <OrderTypeSelector
              value={orderType || 'dine_in'}
              disabled={serviceLocked || restaurantPending}
              onChange={onOrderTypeChange}
              allowedTypes={allowedOrderTypes}
              blockedReason={t('orderType.notAllowed')}
            />
          </div>
        )}
        {!isReturnMode && orderType === 'delivery' && deliveryBill &&
          deliveryBill.deliveryPolicyState === 'draft' && (
          <div className="space-y-2">
            <DeliveryQuote
              orderId={deliveryBill.id}
              order={deliveryBill}
              currency={currencyCode}
              value={activeDeliveryDraft ?? {
                deliveryAddress: deliveryBill.deliveryAddress ?? '',
                deliveryPhone: deliveryBill.deliveryPhone ?? '',
                deliveryNotes: deliveryBill.deliveryNotes ?? '',
                deliveryFee: deliveryBill.deliveryFee ? roundMoney(deliveryBill.deliveryFee, currencyCode) : '',
                deliveryAreaId: deliveryBill.deliveryAreaId ?? null,
                deliveryAreaName: deliveryBill.deliveryAreaName ?? '',
              }}
              onChange={value => setDeliveryDraft({ version: deliveryVersion, value })}
              onConfirmDelivery={onConfirmDelivery}
              customer={selectedCustomer}
              disabled={restaurantPending}
              restaurantPending={restaurantPending}
            />
          </div>
        )}
        {!isReturnMode && orderType === 'delivery' && deliveryBill && onDeliveryChange &&
          deliveryBill.deliveryPolicyState !== 'draft' && (
          <div className="space-y-2">
            <DeliveryOrderFields value={activeDeliveryDraft ?? {
              deliveryAddress: deliveryBill.deliveryAddress ?? '',
              deliveryPhone: deliveryBill.deliveryPhone ?? '',
              deliveryNotes: deliveryBill.deliveryNotes ?? '',
              deliveryFee: deliveryBill.deliveryFee ? roundMoney(deliveryBill.deliveryFee, currencyCode) : '',
            }} invalidFee={!!activeDeliveryDraft && deliveryFee === null} disabled={restaurantPending}
              onChange={value => setDeliveryDraft({ version: deliveryVersion, value })} />
            {activeDeliveryDraft && <>
              <KitchenButton className="min-h-[44px] min-w-[44px] px-3" disabled={restaurantPending || deliveryFee === null}
                onClick={async () => {
                  const saved = await onDeliveryChange({
                    deliveryAddress: activeDeliveryDraft.deliveryAddress.trim() || null,
                    deliveryPhone: activeDeliveryDraft.deliveryPhone.trim() || null,
                    deliveryNotes: activeDeliveryDraft.deliveryNotes?.trim() || null,
                    deliveryFee,
                  })
                  if (saved) setDeliveryDraft(current => current?.value === activeDeliveryDraft ? undefined : current)
                }}>{t('cart.saveDelivery')}</KitchenButton>
              <KitchenButton className="min-h-[44px] min-w-[44px] px-3" disabled={restaurantPending}
                onClick={() => setDeliveryDraft(undefined)}>{t('cart.discardDelivery')}</KitchenButton>
            </>}
          </div>
        )}
        {config.showTableSelector && tables && onTableSelect && orderType === 'dine_in' && !isReturnMode && (
          <div className="mt-2">
            <TableSelector
              tables={tables}
              selectedTableId={selectedTableId || null}
              disabled={(serviceLocked && !allowTableReassignment) || restaurantPending || cancelOutcomeUnknown}
              onOccupied={onRunningBills} onSelect={onTableSelect}
            />
          </div>
        )}

        {/* Loyalty Points Badge */}
        {selectedCustomer && loyaltyProgram && (selectedCustomer.loyaltyPoints || 0) > 0 && !isReturnMode && (
          <div className="flex items-center gap-2 mt-2 px-2 py-1.5 bg-pp-accent-soft border border-pp-accent rounded">
            <Star size={14} className="text-pp-accent" />
            <span className="text-sm font-medium text-pp-accent">
              {t('cart.points', { countText: String(selectedCustomer.loyaltyPoints) })}
            </span>
            {selectedCustomer.loyaltyTier && (
              <span className="text-xs px-2 py-0.5 bg-pp-accent-soft text-pp-accent rounded-full capitalize">
                {selectedCustomer.loyaltyTier}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Cart Items. On md+ the lines take the height of their content and
          never shrink below a usable height, so the root scrolls them with
          the rest of the panel instead of clipping the last line. */}
      <div
        data-cart-region="lines"
        inert={cancelOutcomeUnknown}
        className="flex-none overflow-visible md:grow md:shrink-0 md:basis-auto md:min-h-[180px]"
      >
        {cart.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-20 h-20 bg-pp-surface-2 rounded-2xl flex items-center justify-center mb-4">
              <ShoppingBag className="w-10 h-10 text-pp-fg-muted" />
            </div>
            <p className="text-pp-fg-muted font-medium">{t('cart.empty')}</p>
            <p className="text-pp-fg-muted text-sm mt-1">{t('cart.emptyHint')}</p>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            {cart.map((item) => (
              <div
                key={item.cartLineId}
                className={`rounded-md border-2 p-4 ${
                  isReturnMode ? 'bg-pp-danger-soft border-pp-danger' : 'bg-pp-surface-2 border-pp-border'
                }`}
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-pp-fg truncate">{item.name}</h4>
                    {isReturnMode && (
                      <span className="inline-block px-2 py-0.5 bg-pp-danger-soft text-pp-danger text-xs font-medium rounded mt-1">
                        {t('cart.returnItem')}
                      </span>
                    )}
                    {item.weight && item.isWeighable && (
                      <p className="text-xs text-pp-warning mt-0.5">
                        {t('cart.weightLine', { weight: formatting.formatQuantity(item.weight, { minimumFractionDigits: 3, maximumFractionDigits: 3 }), unit: kgUnit, currency: getCurrencySymbol(currencyCode, moneyLocale), price: displayMoney(item.unitPrice, currencyCode) })}
                      </p>
                    )}
                    {item.quantityShare && Math.abs(item.quantity)===item.splitDisplayQuantity &&
                    <bdi>{item.quantityShare.numerator}/{item.quantityShare.denominator}</bdi>}
                  {item.restaurantOrderItemId && onEditInstructions && (
                      <KitchenButton type="button" disabled={restaurantPending} className="min-h-[44px] min-w-[44px] text-sm text-pp-primary"
                        onClick={() => onEditInstructions(item)}>{t('cart.editInstructions')}</KitchenButton>
                    )}
                    {item.unsentQuantity !== undefined && (
                      <p className="text-xs text-pp-fg-muted" data-order-line={item.restaurantOrderItemId}>
                        {t('cart.quantities', { sent: item.sentQuantity ?? 0, unsent: item.unsentQuantity, voided: item.voidedQuantity ?? 0 })}
                      </p>
                    )}
                    {item.modifiers && item.modifiers.length > 0 && (
                      <p className="text-xs text-pp-fg-muted mt-0.5">
                        {item.modifiers.map(m => m.price > 0 ? `${m.name} (+${displayMoney(m.price, currencyCode)})` : m.name).join(', ')}
                      </p>
                    )}
                    {item.coreCharge && item.coreCharge > 0 && (
                      <p className="text-xs text-pp-accent mt-0.5">
                        {t('cart.coreCharge', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(mulMoney(toAmountText(item.coreCharge), String(Math.abs(item.quantity)), currencyCode), currencyCode) })}
                      </p>
                    )}
                    {/* Station 4.3: the people who served this line. The picker
                        shows on the lines of a service in every business type,
                        and on every line of a salon. A return line is read-only:
                        its performers are copied from the original line. */}
                    {(businessType === 'salon' || item.itemKind === 'service') && onUpdatePerformers && (
                      <PerformerPicker
                        staff={staff}
                        performers={item.performers ?? []}
                        onChange={(performers) => onUpdatePerformers(item.cartLineId, performers)}
                        readOnly={isReturnMode}
                      />
                    )}
                  </div>
                  <KitchenButton
                    onClick={() => onRemoveFromCart(item.cartLineId)}
                    aria-label={t('cart.removeItem')}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                  >
                    <Trash2 size={18} />
                  </KitchenButton>
                </div>

                <div className="flex items-center justify-between">
                  {/* Quantity Controls */}
                  {item.quantityShare ? <div className="flex min-w-0 flex-wrap gap-1">
                    {([1,2] as const).map(divisor=><KitchenButton key={divisor} type="button"
                      className="min-h-[44px] min-w-[44px] rounded border px-2 text-sm"
                      data-testid={divisor===2?'return-half':'return-full'} disabled={divisor===2&&Boolean(item.serialNumberIds?.length)}
                      onClick={()=>onSplitShare?.(item.cartLineId,divisor)}>
                      {t(divisor===1?'billSplit.fullShare':'billSplit.halfShare')}
                    </KitchenButton>)}
                  </div> : (
                  <div className="flex items-center gap-1 bg-pp-surface rounded border p-1">
                    <KitchenButton
                      onClick={() => onUpdateQuantity(item.cartLineId, -1)}
                      aria-label={t('cart.decreaseQuantity')}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 w-8 h-8 flex items-center justify-center rounded-md hover:bg-pp-surface-2 transition-colors"
                    >
                      <Minus size={16} />
                    </KitchenButton>
                    <Input
                      type="number"
                      size="sm"
                      step="0.001"
                      key={`qty-${item.cartLineId}-${item.quantity}`}
                      defaultValue={item.quantity}
                      aria-label={t('cart.quantityLabel', { name: item.name })}
                      onBlur={(e) => {
                        // Station 4.5 (section 1.6): the quantity of a line has
                        // three decimals. parseInt would turn -1.100 into -1 and
                        // the return would lose 0.100 of what was sold. The
                        // screen reads the field as it is and refuses a value
                        // the column cannot store.
                        const text = e.currentTarget.value.trim()
                        const newQty = text === '' ? 0 : Number(text)
                        if (!Number.isFinite(newQty)) return
                        if (newQty !== item.quantity) onSetQuantityDirectly(item.cartLineId, newQty)
                        // Redraw the typed text from the stored signed quantity:
                        // typing "1" for a stored -1 must read "-1". The field
                        // is remounted only by its own quantity key when the
                        // stored value changes, never by another line's blur.
                        e.currentTarget.value = String(item.quantity)
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                      className="w-14 text-center font-bold !border-0 !ring-0 !shadow-none xl:!h-7"
                    />
                    <KitchenButton
                      onClick={() => onUpdateQuantity(item.cartLineId, 1)}
                      aria-label={t('cart.increaseQuantity')}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 w-8 h-8 flex items-center justify-center rounded-md hover:bg-pp-surface-2 transition-colors"
                    >
                      <Plus size={16} />
                    </KitchenButton>
                  </div>

                  )}
                  {/* Price */}
                  <div className="text-end">
                    <div className={`text-lg font-bold ${item.total < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                      {displayMoney(Math.abs(item.total), currencyCode, { symbol: true, locale: moneyLocale })}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-pp-fg-muted justify-end">
                      <span>@</span>
                      <Input
                        type="number"
                        size="sm"
                        step={moneyInputStep(currencyCode)}
                        min={0.01}
                        key={`price-${item.cartLineId}-${item.unitPrice}`}
                        defaultValue={item.unitPrice}
                        aria-label={t('cart.unitPriceLabel', { name: item.name })}
                        onBlur={(e) => {
                          const newPrice = parseFloat(e.currentTarget.value) || 0
                          if (newPrice !== item.unitPrice) onUpdatePrice(item.cartLineId, newPrice)
                        }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        className="w-20 text-end !px-1 !py-0.5 xl:!h-6 text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Cart Footer. The summary of the sale stays in the normal flow of
          the root, so it scrolls with the lines instead of covering them. */}
      <div
        data-cart-region="footer"
        className={`border-t md:shrink-0 ${isReturnMode ? 'bg-pp-danger-soft' : 'bg-pp-surface'}`}
      >
        <div data-cart-region="footer-secondary">
        {/* Held Sales Indicator */}
        {!isReturnMode && canTakeOrders && onRunningBills && !cancelOutcomeUnknown && <a href="/pos/register" data-testid="prepared-kitchen-register" className="inline-flex items-center min-h-[44px] px-5">{t('openQueue')}</a>}
        {!isReturnMode && canTakeOrders && onRunningBills && <KitchenButton className="min-h-[44px] w-full" disabled={restaurantPending || cancelOutcomeUnknown} onClick={()=>onRunningBills()}>{t("running.title")}</KitchenButton>}
        {!isReturnMode && businessType !== 'restaurant' && !onSendToKitchen && heldSales.length > 0 && (
          <KitchenButton
            onClick={onShowHeldSales}
            className="w-full px-5 py-3 min-h-[44px] xl:min-h-0 bg-pp-warning-soft border-b border-pp-warning flex items-center justify-between hover:bg-pp-warning-soft transition-colors"
          >
            <div className="flex items-center gap-2 text-pp-warning">
              <Clock size={18} />
              <span className="font-medium">{t('cart.heldSales', { count: heldSales.length, countText: String(heldSales.length) })}</span>
            </div>
            <ChevronRight size={18} className="text-pp-warning rtl:-scale-x-100" aria-hidden="true" />
          </KitchenButton>
        )}

        {!isReturnMode && canTakeOrders && (stationProgressStatus !== undefined || hasVisibleStationProgress(stationProgress)) && (
          <div className="px-5 pt-3">
            <KitchenStationProgress
              progress={stationProgressStatus === 'unavailable' ? null : stationProgress}
              statusState={stationProgressStatus}
              compact
            />
          </div>
        )}
        {/* Totals */}
        <div className="px-5 py-4 space-y-2">
          <div className="flex justify-between text-pp-fg-soft">
            <span>{t('cart.itemsCount', { countText: String(itemCount) })}</span>
            <span>{displayMoney(Math.abs(subtotal), currencyCode, { symbol: true, locale: moneyLocale })}</span>
          </div>
          {/* Discount Row */}
          {!isReturnMode && (
            <KitchenButton
              onClick={() => allowDiscount && onShowDiscount()}
              className={`flex justify-between w-full min-h-[44px] xl:min-h-0 text-start ${
                discountAmount > 0 ? 'text-pp-success' : 'text-pp-fg-muted hover:text-pp-fg-soft'
              } ${!allowDiscount ? 'cursor-default' : 'cursor-pointer'}`}
              disabled={!allowDiscount}
            >
              <span className="flex items-center gap-1">
                <Tag size={14} />
                {t('cart.discount')}
                {saleDiscount.value > 0 && (
                  <span className="text-xs">
                    ({saleDiscount.type === 'percentage' ? `${saleDiscount.value}%` : t('cart.fixed')})
                  </span>
                )}
              </span>
              <span>
                {/* The zero of the discount is money of the currency of the company: it carries its decimals (QA-017). */}
                {discountAmount > 0 ? `-${displayMoney(discountAmount, currencyCode, { symbol: true, locale: moneyLocale })}` : `${displayMoney(0, currencyCode, { symbol: true, locale: moneyLocale })}`}
              </span>
            </KitchenButton>
          )}
          {/* Tax Row */}
          {(tax > 0 || !isTaxExempt) && (
            <div className="flex justify-between text-pp-fg-soft">
              <span>
                {t('cart.tax')}
                {isTaxExempt && <span className="text-xs text-pp-warning ms-1">{t('cart.exempt')}</span>}
              </span>
              <span>{displayMoney(tax, currencyCode, { symbol: true, locale: moneyLocale })}</span>
            </div>
          )}
          {/* Station 5.2: the accepted service charge of the bill. */}
          <ServiceChargeRow view={restaurantServiceCharge} className="text-pp-fg-soft" />
          {serviceChargeAction}
          {/* Tip Row (Restaurant) */}
          {config.enableTips && !isReturnMode && onTipChange && (
            <div className="flex justify-between items-center text-pp-fg-soft">
              <span className="flex items-center gap-1">
                <Heart size={14} />
                {t('cart.tip')}
              </span>
              <Input
                type="number"
                size="sm"
                step={moneyInputStep(currencyCode)}
                min={0}
                key={`tip-${restaurantOrderId ?? 'local'}-${tipAmount}`}
                disabled={tipSaving || cancelOutcomeUnknown}
                ref={tipInputRef}
                defaultValue={tipAmount || 0}
                aria-label={t('cart.tip')}
                onBlur={(e) => {
                  // The tap on the Pay action commits the tip itself, so the
                  // blur that the tap causes does not start a second save
                  // that would disable the action before its click.
                  if (payActionPressedRef.current) return
                  void commitTip(e.currentTarget)
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                className="w-24 text-end !px-2 !py-1 xl:!h-7 text-sm"
              />
            </div>
          )}
          {!isReturnMode && orderType === 'delivery' && deliveryBill &&
            typeof deliveryBill.deliveryFee === 'string' && deliveryBill.deliveryPolicyState !== 'draft' &&
            compareMoney(deliveryBill.deliveryFee, '0', currencyCode) > 0 && (
              <div className="flex justify-between">
                <span>{t('cart.deliveryFee')}</span>
                <bdi>{displayMoney(deliveryBill.deliveryFee, currencyCode, { symbol: true, locale: moneyLocale })}</bdi>
              </div>
            )}
          {/* Loyalty Redemption Row */}
          {loyaltyRedeemValue > 0 && !isReturnMode && (
            <div className="flex justify-between text-pp-accent">
              <span className="flex items-center gap-1">
                <Star size={14} />
                {t('cart.redeemPoints', { countText: String(loyaltyRedeemPoints) })}
              </span>
              <span>-{displayMoney(loyaltyRedeemValue, currencyCode, { symbol: true, locale: moneyLocale })}</span>
            </div>
          )}
        </div>

        </div>

        {/* The split of a bill is the money of the bill: it is the panel of
            the people who may collect it. A waiter whose company took
            createSales from the role of the waiter never opens it (owner
            decision D1), because every action of the panel is refused by the
            server for him. */}
        {!isReturnMode && !restaurantPending && !cancelOutcomeUnknown && restaurantOrderId && canCollectPayment &&
            (orderType === 'delivery' || (orderType === 'dine_in' && selectedTableId)) &&
            <BillSplitPanel key={restaurantOrderId} orderId={restaurantOrderId} currency={currencyCode}/>}
          {/* Send to Kitchen (Restaurant) */}
        {!isReturnMode && (!config.enableKitchenSend || !onSendToKitchen) && kitchenDocuments}
        {config.enableKitchenSend && !isReturnMode && canTakeOrders && onSendToKitchen && (
          <div data-cart-region="footer-kitchen" className="px-5 pb-2">
            {restaurantReview && (
              <KitchenButton type="button" className="min-h-[44px] min-w-[44px] w-full text-pp-primary" disabled={restaurantPending}
                onClick={restaurantReview.onReview}>{restaurantReview.label}</KitchenButton>
            )}
            {restaurantError && <p role="alert" className="text-sm text-pp-danger">{restaurantError}</p>}
            <div className="flex flex-wrap items-stretch gap-2">
              <KitchenButton type="button" aria-busy={restaurantPending}
                onClick={onSendToKitchen}
                disabled={cancelOutcomeUnknown || !!restaurantReview || restaurantPending || !cart.length || !restaurantOrderId || (orderType === 'dine_in' && !selectedTableId)}
                className="min-w-0 flex-1 min-h-[44px] xl:min-h-0 py-2.5 bg-pp-warning-soft text-pp-warning rounded-md font-medium hover:bg-pp-warning-soft transition-colors flex items-center justify-center gap-2 border border-pp-warning disabled:opacity-50"
              >
                {t('cart.sendToKitchen')}
              </KitchenButton>
              {kitchenDocuments}
            </div>
            {restaurantPending && <p role="status">{t('cart.saving')}</p>}
          </div>
        )}

        {paymentNotice}
      </div>

      {/* The grand total and the payment actions are the only part of the panel
          that stays pinned: the seller's last step remains visible while the
          rest of the content scrolls under the bar. */}
      <div
        data-cart-region="footer-actions"
        className={`md:sticky md:bottom-0 z-10 shrink-0 border-t px-5 pt-3 pb-5 ${isReturnMode ? 'bg-pp-danger-soft' : 'bg-pp-surface'}`}
      >
        <div className={`flex justify-between text-2xl font-bold ${isReturnMode ? 'text-pp-danger' : 'text-pp-fg'}`}>
          <span>{isReturnMode ? t('cart.refund') : t('cart.total')}</span>
          <span>{displayMoney(isReturnMode ? Math.abs(total) : (() => {
            const tip = config.enableTips ? (tipAmount || 0) : 0
            const rawPayable = addMoney(
              subMoney(toAmountText(total), toAmountText(loyaltyRedeemValue), currencyCode),
              toAmountText(tip),
              currencyCode,
            )
            return compareMoney(rawPayable, '0', currencyCode) < 0 ? roundMoney('0', currencyCode) : rawPayable
          })(), currencyCode, { symbol: true, locale: moneyLocale })}</span>
        </div>

        <div className="grid grid-cols-3 gap-3 mt-3 [&>button]:min-h-[44px]">
          <KitchenButton
            onClick={requestClearCart}
            disabled={restaurantPending || cart.length === 0}
            className="py-3.5 bg-pp-surface-2 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 transition-colors disabled:opacity-50"
          >
            {t('cart.clear')}
          </KitchenButton>
          {showHold && (
            <KitchenButton
              onClick={onHoldSale}
              disabled={restaurantPending || cart.length === 0 || holdingInProgress}
              className="py-3.5 bg-pp-warning-soft text-pp-warning rounded-md font-medium hover:bg-pp-warning-soft transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Pause size={18} />
              {t('cart.hold')}
            </KitchenButton>
          )}
          {/* The refund follows the permission of the returns, and the sale
              follows the collection of the money: the two are separate. */}
          {(!isReturnMode ? canCollectPayment : (canProcessReturns ?? canCollectPayment)) && (
          <KitchenButton
            data-testid="pos-payment" onClick={() => { void openPaymentAfterTip() }}
            onPointerDown={() => {
              payActionPressedRef.current = true
              releasePayActionOnPressEnd()
            }}
            onPointerCancel={() => { payActionPressedRef.current = false }}
            onPointerLeave={() => { payActionPressedRef.current = false }}
            onMouseDown={(e) => {
              payActionPressedRef.current = true
              releasePayActionOnPressEnd()
              // Keep the field focused during the tap: the click itself saves
              // the tip and opens the payment after the save resolves.
              if (hasUncommittedTip()) e.preventDefault()
            }}
            disabled={cancelOutcomeUnknown || restaurantPending || !!activeDeliveryDraft || (!isReturnMode && orderType === 'delivery' && deliveryBill?.deliveryPolicyState === 'draft') || cart.length === 0 || paymentDisabled}
            className={`py-3.5 text-pp-primary-fg rounded-md font-bold shadow-pp-lg hover:shadow-pp-lg transition-all disabled:opacity-50 ${
              isReturnMode
                ? 'bg-gradient-to-r from-pp-danger to-pp-danger'
                : 'bg-gradient-to-r from-pp-primary to-pp-primary'
            } ${showHold ? '' : 'col-span-2'}`}
          >
            {isReturnMode ? t('cart.processRefund') : payNowTerm}
          </KitchenButton>
          )}
        </div>
      </div>

      <Dialog
        open={clearOrderDialog && !!restaurantOrderId}
        modal
        onOpenChange={(nextOpen) => {
          if (clearOrderBusy) return
          if (!nextOpen) setClearOrderError('')
          setClearOrderDialog(nextOpen)
        }}
      >
        <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)] transition-opacity" />
        <DialogContent
          dir={locale === 'ar' ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-50 m-auto h-fit max-h-[90dvh] w-[calc(100%-2rem)] max-w-md gap-0 overflow-y-auto rounded border-0 bg-pp-surface p-0 text-pp-fg shadow-pp-lg"
        >
          <div className="flex items-center justify-between border-b border-pp-border px-4 py-3">
            <DialogTitle className="m-0 text-base font-semibold text-pp-fg">{t('cart.clearOrderTitle')}</DialogTitle>
            <DialogClose
              aria-label={ui('dialog.closeDialog')}
              disabled={clearOrderBusy}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded border-0 bg-transparent p-1 text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X size={18} aria-hidden="true" />
            </DialogClose>
          </div>
          <div className="space-y-3 px-4 py-3">
            <DialogDescription className="m-0 text-sm text-pp-fg-soft">{t('cart.clearOrderDescription')}</DialogDescription>
            {canCancelOrder && onCancelOrder && (
              <fieldset disabled={clearOrderBusy || !!pendingCancelReason}>
                <legend>{sales('cancellation.reasonLabel')}</legend>
                <div className="grid grid-cols-2 gap-2">
                  {(pendingCancelReason ? [pendingCancelReason] : reasons).map(reason => {
                    const key = restaurantReasonKey(reason)
                    return (
                      <KitchenButton key={reason} type="button" aria-pressed={cancelReason === reason}
                        onClick={() => setChosenReason(reason)}
                        className="min-h-[44px] rounded border border-pp-border px-2 aria-pressed:bg-pp-primary aria-pressed:text-pp-primary-fg">
                        {key ? sales(key) : reason}
                      </KitchenButton>
                    )
                  })}
                </div>
              </fieldset>
            )}
            {clearOrderError && <p role="alert" className="m-0 text-sm text-pp-danger">{clearOrderError}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 rounded-b border-t border-pp-border bg-pp-surface-2 px-4 py-3">
            <KitchenButton
              type="button"
              disabled={clearOrderBusy || restaurantPending || cancelOutcomeUnknown}
              onClick={parkBoundOrder}
              className="min-h-[44px] min-w-[44px] rounded border border-pp-border bg-pp-surface px-3 py-1.5 text-sm text-pp-fg hover:bg-pp-surface-3 transition-colors disabled:opacity-50"
            >
              {t('cart.clearOrderPark')}
            </KitchenButton>
            {canCancelOrder && onCancelOrder && (
              <KitchenButton
                type="button"
                disabled={clearOrderBusy || restaurantPending || !cancelReason}
                onClick={() => { void cancelBoundOrder() }}
                className="min-h-[44px] min-w-[44px] rounded border border-pp-danger bg-pp-danger-soft px-3 py-1.5 text-sm text-pp-danger hover:bg-pp-danger-soft transition-colors disabled:opacity-50"
              >
                {t('cart.clearOrderCancel')}
              </KitchenButton>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
