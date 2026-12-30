export interface Item {
  id: string
  name: string
  sku: string | null
  barcode: string | null
  sellingPrice: string
  currentStock: string
  reservedStock: string
  availableStock: string
  trackStock: boolean
  trackSerialNumbers?: boolean
  oemPartNumber: string | null
  supplierPartNumber: string | null
  alternatePartNumbers: string[] | null
  categoryId: string | null
  categoryName?: string | null
  isWeighable?: boolean
  pluCode?: string | null
  coreCharge?: string | null
  taxTemplateId?: string | null
  // Gift-card issuance: the item is classified from the tenant catalogue. Its
  // line is never a discount base and is not returnable.
  isGiftCard?: boolean
  // Station 4.2: a service is an item of kind 'service'. The POS shows the
  // picker of the performers on the lines of a service.
  kind?: 'product' | 'service'
}

export interface Category {
  id: string
  name: string
}

export interface SelectedModifier {
  id: string
  name: string
  price: number
  groupId: string
  groupName: string
}

export interface TaxBreakdownItem {
  taxName: string
  rate: number
  amount: number
  accountId: string | null
  includedInPrice: boolean
}

/**
 * One performer of a line of the cart (station 4.3).
 *
 * The share of the line is in basis points: the shares of a line add up to
 * 10000 (100%).
 */
export interface PerformerShare {
  userId: string
  shareBps: number
  // The name of the person, for the screen only. A person who is not in the
  // staff of the branch any more (a return line, a hold of another branch)
  // is shown with the name the server knows.
  fullName?: string
}

/** A person of the branch, for the picker of the performers. */
export interface StaffOption {
  id: string
  fullName: string
}

export interface CartItem {
  cartLineId: string
  itemId: string
  name: string
  quantity: number
  unitPrice: number
  total: number
  modifiers?: SelectedModifier[]
  notes?: string
  weight?: number
  isWeighable?: boolean
  coreCharge?: number
  restaurantOrderItemId?: string
  sentQuantity?: number
  unsentQuantity?: number
  voidedQuantity?: number
  taxTemplateId?: string | null
  taxRate?: number
  taxAmount?: number
  taxBreakdown?: TaxBreakdownItem[]
  serialNumberIds?: string[]
  // Station 4.3: the people who served this line, and the kind of the item
  // (the picker shows on the lines of a service, and on every line of a
  // salon). A return line carries the line of the original sale it comes
  // from, because the server copies the performers of that exact line.
  performers?: PerformerShare[]
  itemKind?: 'product' | 'service'
  // The authoritative gift-card classification of the catalogue item of the
  // line. A gift-card issuance line is excluded from invoice discounts.
  isGiftCard?: boolean
  originalSaleItemId?: string
  quantityShare?:{numerator:string;denominator:string}
  splitDisplayQuantity?:number
}

export interface Customer {
  id: string
  name: string
  phone: string | null
  taxExempt?: boolean
  loyaltyPoints?: number
  loyaltyTier?: string
}

export interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
  customerId: string | null
}

export interface VehicleMake {
  id: string
  name: string
}

export interface HeldSale {
  id: string
  holdNumber: string
  customerId: string | null
  vehicleId: string | null
  /** The warehouse of the hold: the stock of another warehouse was never reserved by it. */
  warehouseId: string | null
  cartItems: CartItem[]
  subtotal: string
  notes: string | null
  createdAt: string
  /** The moment the hold expires: the revision of the hold (station 1.10, R2). */
  expiresAt: string
  customer: Customer | null
  vehicle: Vehicle | null
}

export interface SaleForReturn {
  restaurantPartNo?:number|null
  restaurantPartCount?:number|null
  id: string
  invoiceNo: string
  customerId: string | null
  customer: Customer | null
  total: string
  paymentMethod: string | null
  createdAt: string
  items: Array<{
    id: string
    itemId: string | null
    itemName: string
    quantity: string
    unitPrice: string
    total: string
    serialNumberIds?: string[] | null
    // The kind of the item and whether it is a gift card: the picker of the
    // performers shows on the lines of a service.
    item?: { isGiftCard?: boolean; kind?: 'product' | 'service' | null } | null
    // Station 4.3: the people who served the line of the original sale.
    // The answer of the API carries the person and the share only.
    performers?: Array<{ userId: string; shareBps: number; user?: { id: string; fullName: string } | null }> | null
  }>
}

/**
 * One tender of a sale that is paid with several methods (station 3.4).
 *
 * A tender is a method and an amount: the order of the tenders is the order
 * the cashier built them in, and it travels with the request.
 */
export interface PosTender {
  /** The identity of the tender on the screen. */
  id: string
  /** The method of the tender: cash, card, knet, bank_transfer, gift_card. */
  method: string
  /** The amount of the tender, as decimal text. */
  amount: string
  /** The reference of the terminal, for a card or a KNET tender. */
  reference?: string
  /** The gift card the tender is paid with. */
  giftCardId?: string
}

/**
 * One line of the original sale of a return, or of a return that was already
 * posted against it (station 3.4, decision D4).
 */
export interface ReturnLineData {
  itemId: string | null
  itemName: string
  unitPrice: string
  quantity: string
  total: string
  discount: string | null
  taxAmount: string | null
  taxBreakdown?: unknown
  /** Station 5.2: the classification of the line and its eligible base. */
  lineKind?: string | null
  serviceEligibleBase?: string | null
  /**
   * Station 4.3: the id of the line. The screen matches a return line on the
   * line of the original sale it comes from, and not on the item and the price.
   */
  id?: string
  /**
   * Station 4.3: the line of the original sale this line comes from. It is
   * empty for a line that was sold, and for a line that was returned before
   * the column existed.
   */
  originalSaleItemId?: string | null
  /**
   * Station QA (fix round 1, item 2): the serial numbers of the line that
   * are still sold, and so can still be returned. A serial that an earlier
   * return of the invoice took back is not on the list.
   */
  returnableSerialNumberIds?: string[]
}

/**
 * The original sale of a return, as the screen needs it to compute the amount
 * of the return the way the server computes it (station 3.4, decision D4).
 */
export interface ReturnSaleData {
  splitRefundBasis?:import('@/lib/sales/split-return').SplitRefundBasis
  /** The total of the original sale. */
  total: string
  /** Station 5.2: the stored service of the original sale and its accepted evidence. */
  serviceAmount?: string | null
  serviceBase?: string | null
  serviceRateBps?: number | null
  servicePolicyRevision?: number | null
  serviceRemovalId?: string | null
  /** The subtotal of the original sale. */
  subtotal: string
  /** The discount of the invoice of the original sale. */
  discountAmount: string | null
  /**
   * The tax of the original sale, split over the components of the template.
   * Only the components that are not in the price are read by the proportion
   * of a return of a sale that redeemed points.
   */
  taxBreakdown?: unknown
  /**
   * The tip the original sale charged. A return of goods never gives a tip
   * back, so the tip is left out of the money a return pays (station 3.4,
   * loyalty returns).
   */
  tipAmount?: string | null
  /**
   * The points the original sale redeemed. A sale that redeemed none keeps
   * every rule of the return it had before; a sale that redeemed some is
   * refunded in the proportion of the goods that come back (station 3.4,
   * loyalty returns).
   */
  redeemedPoints?: number | null
  /**
   * The delivery fee the original sale charged (`sales.delivery_fee_charged`).
   * The fee is part of the base of the proportion of a return of a sale that
   * redeemed points, on both sides: it comes back only with the return that
   * takes the last line, the way the ordinary return gives it back.
   */
  deliveryFeeCharged?: string | null
  /** The lines of the original sale. */
  items: ReturnLineData[]
  /** The returns that were already posted against the original sale. */
  returns: {
    total: string
    /**
     * The tax of the return, split over the components of the template. Only
     * the components that are not in the price are read by the proportion of
     * a return of a sale that redeemed points.
     */
    taxBreakdown?: unknown
    /**
     * The subtotal of the return: its lines without the discount of the
     * invoice. It is the value of the goods that came back.
     */
    subtotal?: string | null
    discountAmount: string | null
    /** Station 5.2: the service reversed by this earlier return. */
    serviceAmount?: string | null
    items: ReturnLineData[]
  }[]
}

/**
 * One tender of the original sale that can still be refunded (station 3.4,
 * decision D3).
 *
 * The amount is the net amount of the tender: the cash without its change.
 * The refunded amount is what was already paid back on this method, and the
 * refundable amount is what is left of it.
 */
export interface RefundableTender {
  /** The method of the tender: cash, card, knet, bank_transfer, gift_card. */
  method: string
  /** The net amount of the original tender, as decimal text. */
  amount: string
  /** The amount that was refunded on this method already. */
  refunded: string
  /** What is left to refund on this method, as decimal text. */
  refundable: string
}

export interface PaymentMethodConfig {
  id?: string
  paymentMethod: string
  isDefault: boolean
  allowInReturns: boolean
  sortOrder: number
}

export interface ActiveShift {
  id: string
  entryNumber: string
  /** The branch the shift happens at (station 1.8): the staff of that branch. */
  branchId?: string | null
  openingTime: string
  status: string
  posProfile?: {
    id: string
    name: string
    costCenterId: string | null
    applyDiscountOn: string
    allowDiscountChange: boolean
    maxDiscountPercent: string
    allowRateChange: boolean
    printReceiptOnComplete: boolean
    skipPrintPreview: boolean
    receiptPrintFormat: string
    receiptHeader: string | null
    receiptFooter: string | null
    showLogoOnReceipt: boolean
    paymentMethods?: PaymentMethodConfig[]
  }
  warehouse?: {
    id: string
    name: string
  }
  balances?: {
    paymentMethod: string
    openingAmount: string
  }[]
  calculatedTotals?: {
    totalSales: number
    totalReturns: number
    netSales: number
    totalTransactions: number
  }
}

export interface TenantInfo {
  name: string
  phone: string | null
  address: string | null
  email: string | null
  currency: string
  taxRate: number
  taxInclusive: boolean
}

export interface LoyaltyProgram {
  id: string
  name: string
  collectionFactor: string
  conversionFactor: string
  minRedemptionPoints: number
  status: string
  tiers: LoyaltyTier[]
}

export interface LoyaltyTier {
  id: string
  name: string
  tier: string
  minPoints: number
  earnRate: string
  redeemRate: string
  isActive: boolean
}

export interface RestaurantTable {
  id: string
  name: string
  area: string | null
  capacity: number
  status: string
}

export interface ModifierGroupForPOS {
  id: string
  name: string
  minSelections: number
  maxSelections: number | null
  isRequired: boolean
  modifiers: ModifierForPOS[]
}

export interface ModifierForPOS {
  id: string
  name: string
  price: string
  isDefault: boolean
}

export interface POSBusinessConfig {
  showVehicleSelector: boolean
  showTableSelector: boolean
  showOrderTypeSelector: boolean
  enableBarcodeAutoAdd: boolean
  enableWeighableItems: boolean
  enableModifiers: boolean
  enableTips: boolean
  enableKitchenSend: boolean
  enableCoreChargeDisplay: boolean
  redirectToDealPipeline: boolean
}

export interface GiftCardInfo {
  id: string
  cardNumber: string
  currentBalance: number
  status: string
  expiryDate: string | null
  customerName: string | null
}

export const POS_ITEMS_LIMIT = 200
