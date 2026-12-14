/**
 * The reasons the modal of a cancellation offers.
 *
 * The value is the reason that reaches the document: it is stored in the
 * database and it is what the audit reads. The key is the caption of the
 * reason, and every language translates it. A screen that shows a stored
 * reason shows the caption of the reason when it is one of these, so a
 * reason is never read in English inside an Arabic screen (QA-047).
 */
export const BUILTIN_REASONS = {
  customerRequest: {
    value: 'Customer request',
    key: 'cancellation.builtin.customerRequest',
  },
  customerNoShow: {
    value: 'Customer no-show',
    key: 'cancellation.builtin.customerNoShow',
  },
  schedulingConflict: {
    value: 'Scheduling conflict',
    key: 'cancellation.builtin.schedulingConflict',
  },
  partsNotAvailable: {
    value: 'Parts not available',
    key: 'cancellation.builtin.partsNotAvailable',
  },
  serviceNoLongerNeeded: {
    value: 'Service no longer needed',
    key: 'cancellation.builtin.serviceNoLongerNeeded',
  },
  duplicateEntry: {
    value: 'Duplicate entry',
    key: 'cancellation.builtin.duplicateEntry',
  },
  errorInCreation: {
    value: 'Error in creation',
    key: 'cancellation.builtin.errorInCreation',
  },
  countEnteredInError: {
    value: 'Count entered in error',
    key: 'cancellation.builtin.countEnteredInError',
  },
  recountNeeded: {
    value: 'Recount needed',
    key: 'cancellation.builtin.recountNeeded',
  },
  stockMovedDuringCount: {
    value: 'Stock moved during the count',
    key: 'cancellation.builtin.stockMovedDuringCount',
  },
  insufficientStockAtSource: {
    value: 'Not enough stock at the source',
    key: 'cancellation.builtin.insufficientStockAtSource',
  },
  wrongWarehouse: {
    value: 'Wrong warehouse',
    key: 'cancellation.builtin.wrongWarehouse',
  },
  transferNotNeeded: {
    value: 'Transfer no longer needed',
    key: 'cancellation.builtin.transferNotNeeded',
  },
} as const

/**
 * The built-in reasons each kind of document offers when the tenant has set
 * none of its own. The service list (appointments, work orders, orders) is
 * the default; a stock count and a stock transfer have their own lists, so
 * they never offer "Customer no-show" (QA, stocktake cancel).
 */
export type BuiltinReasonSet = 'service' | 'stock_take' | 'stock_transfer'

export const BUILTIN_REASON_SETS: Record<BuiltinReasonSet, ReadonlyArray<keyof typeof BUILTIN_REASONS>> = {
  service: ['customerRequest', 'customerNoShow', 'schedulingConflict', 'partsNotAvailable', 'serviceNoLongerNeeded', 'duplicateEntry', 'errorInCreation'],
  stock_take: ['countEnteredInError', 'recountNeeded', 'stockMovedDuringCount', 'duplicateEntry', 'errorInCreation'],
  stock_transfer: ['insufficientStockAtSource', 'wrongWarehouse', 'transferNotNeeded', 'duplicateEntry', 'errorInCreation'],
}

/** The caption key of a built-in reason. */
export type BuiltinReasonKey =
  (typeof BUILTIN_REASONS)[keyof typeof BUILTIN_REASONS]['key']

/**
 * The caption key of a stored reason, when the reason is one of the built-in
 * ones. A reason the tenant typed keeps its own text: it is not a caption
 * this product knows.
 *
 * With a set, only the reasons that kind of document offers are known, so a
 * stock transfer never translates a reason of another kind (QA #226).
 */
export function builtinReasonKey(
  value: string | null | undefined,
  set?: BuiltinReasonSet,
): BuiltinReasonKey | null {
  if (!value) return null
  const names = set ? BUILTIN_REASON_SETS[set] : (Object.keys(BUILTIN_REASONS) as Array<keyof typeof BUILTIN_REASONS>)
  for (const name of names) {
    if (BUILTIN_REASONS[name].value === value) return BUILTIN_REASONS[name].key
  }
  return null
}

const SALES_INVOICE_REASON_KEYS = {
  'Customer return': 'cancellation.builtin.customerReturn',
  'Wrong items': 'cancellation.builtin.wrongItems',
  'Pricing error': 'cancellation.builtin.pricingError',
  'Payment failed': 'cancellation.builtin.paymentFailed',
} as const

export function salesInvoiceReasonKey(value: string) {
  if (Object.hasOwn(SALES_INVOICE_REASON_KEYS, value)) {
    return SALES_INVOICE_REASON_KEYS[value as keyof typeof SALES_INVOICE_REASON_KEYS]
  }
  return builtinReasonKey(value)
}

/**
 * The reasons a restaurant order carries (the seed of the restaurant tenant).
 *
 * The value is the reason that reaches the document. The caption is the
 * translated name of the reason, so a stored reason is never read in English
 * inside an Arabic screen.
 */
export const RESTAURANT_REASONS = {
  customerLeft: {
    value: 'Customer left',
    key: 'cancellation.builtin.customerLeft',
  },
  kitchenIssue: {
    value: 'Kitchen issue',
    key: 'cancellation.builtin.kitchenIssue',
  },
  ingredientUnavailable: {
    value: 'Ingredient unavailable',
    key: 'cancellation.builtin.ingredientUnavailable',
  },
  longWaitTime: {
    value: 'Long wait time',
    key: 'cancellation.builtin.longWaitTime',
  },
  wrongOrder: {
    value: 'Wrong order',
    key: 'cancellation.builtin.wrongOrder',
  },
} as const

/** The caption key of a restaurant reason, or `null` for an unknown one. */
export type RestaurantReasonKey =
  (typeof RESTAURANT_REASONS)[keyof typeof RESTAURANT_REASONS]['key']

/**
 * The caption key of a stored restaurant reason, when the reason is one this
 * product knows.
 *
 * The three reasons the restaurant shares with every other tenant are
 * translated through their own keys; the five reasons of the restaurant have
 * their own. A reason the tenant typed keeps its own text: it is not a
 * caption this product knows.
 */
export function restaurantReasonKey(
  value: string | null | undefined,
): RestaurantReasonKey | BuiltinReasonKey | null {
  if (!value) return null
  for (const reason of Object.values(RESTAURANT_REASONS)) {
    if (reason.value === value) return reason.key
  }
  return builtinReasonKey(value)
}
