import type {
  CartItem, Customer, GiftCardInfo, PaymentMethodConfig, PosTender, RefundableTender,
  ReturnSaleData, SaleForReturn, Vehicle,
} from '@/components/pos/types'
import type { ReturnRefundBasis } from '@/lib/sales/tenders'
import type { CheckoutIntentKind } from '@/lib/pos/checkout-intent'

export function defaultSalePaymentMethod(profile?: { paymentMethods?: readonly PaymentMethodConfig[] }) {
  const methods = [...(profile?.paymentMethods ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)
  return (methods.find(method => method.isDefault) ?? methods[0])?.paymentMethod ?? 'cash'
}

export type SaleState = {
  cart: CartItem[]
  selectedCustomer: Customer | null
  selectedVehicle: Vehicle | null
  pendingVehicle: Vehicle | null
  showMismatchDialog: boolean
  mismatchInfo: { vehicleOwnerName: string; vehicleOwnerId: string } | null
  saleDiscount: { type: 'percentage' | 'fixed'; value: number; reason: string }
  showDiscountModal: boolean
  loyaltyPointsToRedeem: string
  showLoyaltyRedeem: boolean
  restaurantOrderId: string | null
  selectedTableId: string | null
  tipAmount: number
  showPayment: boolean
  paymentMethod: string
  amountPaid: string
  // The payment screen edits the last tender; the order travels with the request.
  tenders: PosTender[]
  creditAmount: string
  customerCredit: number
  giftCardLookupLoading: boolean
  giftCardNumber: string
  giftCardInfo: GiftCardInfo | null
  checkoutIntent: { kind: CheckoutIntentKind; billId?:string; key: string; checkoutId: string } | null
  isReturnMode: boolean
  refundMethod: string
  returnAgainstSale: SaleForReturn | null
  // Station 3.4 (decision D3): the tenders of the original sale that can still
  // be refunded, and the split of the refund the cashier chose.
  refundableTenders: RefundableTender[]
  // Station 3.4 (decision D4): the basis of the plan of the return. The
  // server sends it with the sale, so the screen and the server run the same
  // function over the same numbers.
  refundBasis: ReturnRefundBasis | null
  // Station 4.11: the money of the deposit of the appointment that the sale
  // still holds. The server sends it with the sale, and the screen plans the
  // return with it the way the server plans it.
  depositApplied: string | null
  // Station 4.11 (Carbon round 4, finding 1): the money the deposit applied on
  // the sale BEFORE the returns took it back, and the money the returns that
  // were already posted took back. The share of a return is a share of the
  // goods that came back SO FAR, so the screen needs both.
  depositReturnBasis: { grossApplied: string; netApplied: string; priorUnapplied: string } | null
  // Station 4.11 (Carbon round 4, finding 1): the total of the returns that
  // were already posted against the sale.
  depositPriorReturnedTotal: string | null
  // Station 3.4 (decision D4): the original sale of the return and the
  // returns that were already posted against it. The screen computes the
  // amount of the return with them, the way the server computes it.
  returnSale: ReturnSaleData | null
  refundSplit: { method: string; amount: string }[]
  refundSplitEdited: boolean
  // Station QA (fix round 1, item 3): what is left of every line of the
  // invoice of the return, by the id of the line. A line of the cart can
  // never carry more than what is left of the line it comes from.
  returnRemainingByLine: Record<string, string>
  // Station QA (fix round 3, P2-5): what is left of a line of the invoice that
  // carries no id of its own. Such a line cannot be looked up by its id, so
  // what is left of it is kept by its item: the line of the cart that comes
  // from it carries what is left of it, and never the quantity that was sold.
  returnRemainingByItem: Record<string, string>
}

export function createInitialSaleState(profile?: Parameters<typeof defaultSalePaymentMethod>[0]): SaleState {
  return {
    cart: [],
    selectedCustomer: null,
    selectedVehicle: null,
    pendingVehicle: null,
    showMismatchDialog: false,
    mismatchInfo: null,
    saleDiscount: { type: 'percentage', value: 0, reason: '' },
    showDiscountModal: false,
    loyaltyPointsToRedeem: '',
    showLoyaltyRedeem: false,
    restaurantOrderId: null,
    selectedTableId: null,
    tipAmount: 0,
    showPayment: false,
    paymentMethod: defaultSalePaymentMethod(profile),
    amountPaid: '',
    tenders: [],
    creditAmount: '',
    customerCredit: 0,
    giftCardLookupLoading: false,
    giftCardNumber: '',
    giftCardInfo: null,
    checkoutIntent: null,
    isReturnMode: false,
    refundMethod: 'cash',
    returnAgainstSale: null,
    refundableTenders: [],
    refundBasis: null,
    depositApplied: null,
    depositReturnBasis: null,
    depositPriorReturnedTotal: null,
    returnSale: null,
    refundSplit: [],
    refundSplitEdited: false,
    returnRemainingByLine: {},
    returnRemainingByItem: {},
  }
}
