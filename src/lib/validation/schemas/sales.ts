import { z } from 'zod'
import { refundMethods } from '@/lib/sales/refund-methods'
import {
  uuidSchema, optionalUuid, paginatedSearchSchema,
  cartItemSchema, recordablePaymentMethodSchema, salePaymentReferenceSchema, discountTypeSchema,
  salesOrderStatusSchema, optimisticLockSchema, positiveCurrencySchema,
  currencyAmountSchema, performersSchema, dateStringSchema, branchIdParamSchema,
  saleQuantitySchema, orderTypeValues,
} from './common'
import {
  DELIVERY_SCHEDULING_MESSAGE,
  DELIVERY_SCHEDULING_REFUSAL_CODE,
  findScheduledServiceInput,
} from '@/lib/pos/delivery/scheduling'
// Station 5.8 (023 T011): the explicit platform collection and platform refund
// of a sale. Their readers are pure, so this schema stays usable where it was.
import {
  isExactPlatformAmountText,
  platformCollectionInputSchema,
  platformRefundInputSchema,
  platformReturnDispositionSchema,
  type DeliveryPlatformRefusalCode,
  type PlatformRefundInput,
  type PlatformReturnDisposition,
} from './delivery-platforms'
// Station 6.1 (018 T087): the pure readers of the unit evidence of a sale.
// They reach no database, no session and no server module, so this schema
// stays usable where the cart itself is.
import { exactDecimalToString, parseConversionFactor, parseExactDecimal } from '@/lib/uom/decimal'
import { parseQuantity } from '@/lib/uom/quantity'
import { UOM_METADATA_KEYS, hasOwnKey, isValidUuid } from '@/lib/uom/snapshot'

// ==================== SALES ====================

// GET /api/sales
export const salesListSchema = paginatedSearchSchema.extend({
  status: z.string().max(50).optional(),
  customerId: z.string().uuid().optional(),
})

// Tax breakdown item schema (per-component tax detail)
const taxBreakdownItemSchema = z.object({
  // The stable id of the component (tax_template_items.id); a legacy screen
  // sends none and is matched by name, rate, inclusion and order.
  taxComponentId: z.string().uuid().nullable().optional(),
  taxName: z.string().max(100),
  rate: z.coerce.number().min(0),
  amount: z.coerce.number(),
  accountId: z.string().uuid().nullable().optional(),
  includedInPrice: z.boolean(),
})

/**
 * The weight of a weighed line of the cart, in kilograms (QA-014).
 *
 * It is only the shape of the request: whether the item may be weighed at
 * all is decided by the catalogue row of the item (`items.is_weighable`),
 * which the server reads from the database. A weight on an item that is not
 * weighed never changes the price the line must carry.
 *
 * The scale of the POS weighs at the gram: three decimals. A weight that
 * carries more decimals is refused instead of being rounded silently, and
 * the noise of a float (0.1 + 0.2) is not a fourth decimal.
 */
const weighedLineWeightSchema = z
  .coerce.number()
  .positive('Weight must be greater than zero')
  .max(9999, 'Weight is too large')
  .refine(
    (value) => Math.abs(value - Number(value.toFixed(3))) < 1e-9,
    'Weight accepts at most three decimals',
  )
  .optional()

// POST /api/sales - cart item with sales-specific fields
const saleCartItemSchema = cartItemSchema.extend({
  itemId: z.string().uuid().optional(), // Optional for returns of deleted items
  name: z.string().max(255),
  sku: z.string().max(100).optional(),
  // Station 4.5: the quantity is read as integer thousandths and has to fit the
  // numeric(12,3) column; a non-zero fourth fractional digit is refused here.
  quantity: saleQuantitySchema,
  unitPrice: z.coerce.number(),
  discount: z.coerce.number().min(0).default(0),
  discountType: discountTypeSchema.optional(),
  taxRate: z.coerce.number().min(0).optional(),
  taxTemplateId: z.string().uuid().optional(),
  taxBreakdown: z.array(taxBreakdownItemSchema).optional(),
  taxAmount: z.coerce.number().min(0).optional(),
  serialNumberIds: z.array(uuidSchema).optional(),
  batchId: optionalUuid,
  notes: z.string().max(500).optional(),
  // Station 4.3: the people who served this line, with their share of it.
  // A line without performers is not assigned.
  performers: performersSchema,
  // Station 4.3: the line of the original sale a return line comes from. The
  // performers of a return line are copied from that exact line, never chosen
  // again and never matched by item and price.
  originalSaleItemId: optionalUuid,
  quantityShare:z.object({numerator:z.string().regex(/^[1-9]\d{0,127}$/),denominator:z.string().regex(/^[1-9]\d{0,127}$/)}).strict().optional(),
  // QA-014: the modifiers of the line. Only their id is read: the price
  // of a modifier is the price of the database, never a price of the
  // client.
  modifiers: z.array(z.object({ id: z.string().uuid() })).optional(),
  // QA-014: the weight of a weighed line, in kilograms. The rules of the
  // register read it together with the catalogue row of the item.
  weight: weighedLineWeightSchema,
})

/**
 * One tender of a sale that is paid with several methods (station 3.4).
 *
 * The amount is money: it is read as an exact decimal text at the decimals of
 * the currency of the company, and the route refuses an amount that does not
 * fit them. A card or a KNET tender carries the reference of the terminal.
 */
const saleTenderSchema = z.object({
  method: recordablePaymentMethodSchema,
  amount: positiveCurrencySchema,
  reference: salePaymentReferenceSchema.max(255).optional(),
  giftCardId: optionalUuid,
})

/**
 * One share of a refund (station 3.4, decision D3).
 *
 * The cashier chooses how the refund of a sale that was paid with several
 * tenders is spread over them. The server checks the split against what is
 * left of every tender.
 *
 * A share may be zero: the cashier zeroes a tender of the original sale to
 * pay the whole refund on another one. The server drops the share that
 * carries no money, so the split it writes is one share per tender.
 */
const refundTenderSchema = z.object({
  method: recordablePaymentMethodSchema,
  amount: currencyAmountSchema,
})

import { appointmentCheckoutSchema } from '@/lib/appointments/deposits/checkout-plan'

const genericSaleSchema = z.object({
  appointment: appointmentCheckoutSchema.optional(),
  customerId: optionalUuid,
  vehicleId: optionalUuid,
  customerName: z.string().max(255).optional(),
  vehiclePlate: z.string().max(50).optional(),
  vehicleDescription: z.string().max(500).optional(),
  cartItems: z.array(saleCartItemSchema).min(1, 'Cart cannot be empty').max(200, 'Maximum 200 items'),
  paymentMethod: recordablePaymentMethodSchema.optional(),
  // Station 3.4: the list of tenders of the sale. When it is there, it is the
  // list the server works with; the single `paymentMethod` above is the way
  // the older clients pay in one method.
  payments: z.array(saleTenderSchema).min(1).max(20).optional(),
  subtotal: z.coerce.number(),
  discount: z.coerce.number().min(0).default(0),
  discountType: discountTypeSchema.optional(),
  discountReason: z.string().max(500).optional(),
  tax: z.coerce.number().min(0).default(0),
  taxRate: z.coerce.number().min(0).optional(),
  taxInclusive: z.boolean().optional(),
  taxBreakdown: z.array(taxBreakdownItemSchema).optional(),
  total: z.coerce.number(),
  amountPaid: z.coerce.number().min(0).optional(),
  creditAmount: z.coerce.number().min(0).default(0),
  addOverpaymentToCredit: z.boolean().optional(),
  isReturn: z.boolean().default(false),
  returnAgainst: optionalUuid,
  refundAmount: z.coerce.number().min(0).optional(),
  // Station 3.4: KNET is a method of return as well.
  refundMethod: z.enum(refundMethods).optional(),
  // Station 3.4 (decision D3): the split of the refund, chosen by the cashier.
  // When it is not there, the server splits the refund over the tenders of the
  // original sale in proportion to what each of them paid.
  refundTenders: z.array(refundTenderSchema).min(1).max(20).optional(),
  warehouseId: optionalUuid,
  posOpeningEntryId: optionalUuid,
  attemptKey: z.string().uuid().optional(),
  costCenterId: optionalUuid,
  loyaltyPointsRedeemed: z.coerce.number().int().min(0).optional(),
  workOrderId: optionalUuid,
  restaurantOrderId: optionalUuid,
  tipAmount: z.coerce.number().min(0).optional(),
  // A generic sale may never establish a service charge; it is parsed only so the route can refuse a forged positive value.
  serviceAmount: z.string().regex(/^\d{1,11}(?:\.\d{1,3})?$/).optional(),
  giftCardId: optionalUuid,
  // K4: the POS sends the id of the hold it recalls. The hold is consumed by this
  // sale, inside the same transaction, so the field is part of the request hash.
  heldSaleId: optionalUuid,
  // R2: the revision of the hold this sale consumes: the moment the hold expires. Every
  // re-hold renews it, so a sale of a hold that another cashier changed in the meantime is
  // refused instead of deleting the newer hold (station 1.10, R2).
  heldSaleRevision: z.iso.datetime().optional(),
}).superRefine((data, ctx) => {
  // A hold is consumed by a sale, never by a return.
  if (data.heldSaleId && (data.isReturn || data.returnAgainst)) {
    ctx.addIssue({
      code: 'custom',
      path: ['heldSaleId'],
      message: 'A return cannot consume a held sale',
    })
  }

  // A sale that consumes a hold must say which revision of the hold it pays: without it a
  // stale copy of the hold would delete the newer one (station 1.10, R2).
  if (data.heldSaleId && !data.heldSaleRevision) {
    ctx.addIssue({
      code: 'custom',
      path: ['heldSaleRevision'],
      message: 'A sale that consumes a held sale must carry the revision of the hold',
    })
  }

  // Returns carry negative totals; keep >= 0 enforced for regular sales.
  if (!data.isReturn) {
    if (data.subtotal < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['subtotal'],
        message: 'Too small: expected number to be >=0',
      })
    }
    if (data.total < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['total'],
        message: 'Too small: expected number to be >=0',
      })
    }
  }
})

// ==================== SALES ORDERS ====================

// GET /api/reports/sales-by-staff
// The dates are checked here: a date that is not a date is a bad request and
// never a failed query.
// Preserve the normalized legacy request for replay. New restaurant evidence
// is read from the original JSON before numeric retail coercion.
const exactAmount = z.string().regex(/^\d{1,11}(?:\.\d{1,3})?$/)
const restaurantEvidence = z.object({
  confirmZero:z.boolean().optional(),
  attemptKey:z.string().uuid().optional(),intentDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  additionalTipAmount:exactAmount.optional(),
  restaurantBillPartId:z.string().uuid().optional(), allocationDigest:z.string().regex(/^[0-9a-f]{64}$/).optional(),
  expectedUpdatedAt: z.string().datetime(),
  orderType: z.enum(orderTypeValues),
  restaurantOrderId: z.string().uuid(),
  subtotal:exactAmount,discount:exactAmount.optional(),tax:exactAmount.optional(),total:exactAmount,
  tipAmount:exactAmount.optional(),amountPaid:exactAmount.optional(),creditAmount:exactAmount.optional(),
  serviceAmount:exactAmount.optional(),serviceBase:exactAmount.optional(),serviceRateBps:z.number().int().min(0).max(10000).optional(),
  servicePolicyRevision:z.string().regex(/^(0|[1-9]\d{0,18})$/).optional(),serviceRemovalId:z.string().uuid().optional(),
  serviceRemovalActionId:z.string().uuid().optional(),
  cartItems:z.array(z.object({
    restaurantOrderItemId:z.string().uuid(),unitPrice:exactAmount,total:exactAmount,
    restaurantBillPartLineId:z.string().uuid().optional(),
    quantityShare:z.object({numerator:z.string().regex(/^[1-9]\d{0,127}$/),denominator:z.string().regex(/^[1-9]\d{0,127}$/)}).strict().optional(),
    discount:exactAmount.optional(),taxAmount:exactAmount.optional(),
  })),
})

// ==================== SALES: unit-aware checkout evidence (station 6.1, 018 T087) ====================

/** A commercial amount or quantity: plain decimal text with at most twelve decimals. */
const COMMERCIAL_DECIMAL_TEXT = /^-?\d+(?:\.\d{1,12})?$/
/** A zero that carries a minus sign: it is the same money as one without it. */
const NEGATIVE_ZERO_TEXT = /^-0+(?:\.0+)?$/
/** A commercial quantity of a unit-aware sale keeps a fourth decimal ('0.0025'). */
const COMMERCIAL_QUANTITY_MAX_DECIMALS = 4

/**
 * A commercial amount or quantity as exact decimal text.
 *
 * Exponent notation ('1e-4'), a blank, 'NaN' and 'Infinity' are refused. A
 * number is read through the text the runtime gives it, so a number the
 * runtime writes as an exponent, and the noise of a float beyond the twelfth
 * decimal, are refused too. A zero never keeps its minus sign.
 */
export const commercialDecimalTextSchema = z
  .union([z.string(), z.number()])
  .transform((value) => {
    const text = typeof value === 'number' ? String(value) : value.trim()
    return NEGATIVE_ZERO_TEXT.test(text) ? text.slice(1) : text
  })
  .refine(
    (text) => COMMERCIAL_DECIMAL_TEXT.test(text),
    'Value must be a plain decimal with at most twelve decimals',
  )

/** One line of a unit-aware sale, as the exact decimals the client sent. */
export const uomSaleLineEvidenceSchema = z.object({
  index: z.number().int().min(0),
  itemId: z.string().uuid().optional(),
  itemUnitId: z.string().uuid().optional(),
  unitVersion: z.number().int().positive().optional(),
  conversionFactor: z.string().optional(),
  baseQuantity: z.string().optional(),
  measuredQuantity: z.string().optional(),
  measurementUnitCode: z.string().min(1).max(50).optional(),
  quantity: z.string(),
  unitPrice: z.string(),
  discount: z.string(),
  taxAmount: z.string().optional(),
  total: z.string().optional(),
})

export type UomSaleLineEvidence = z.infer<typeof uomSaleLineEvidenceSchema>

/**
 * The totals of a unit-aware sale as the client computed them: exact decimal
 * text, never a number a float rounded. The server recomputes every line and
 * compares; it never trusts these amounts, it only reads them exactly.
 */
export const uomSaleEvidenceSchema = z.object({
  uomContractVersion: z.literal(1),
  subtotal: z.string(),
  discount: z.string(),
  tax: z.string(),
  total: z.string(),
  amountPaid: z.string().optional(),
  creditAmount: z.string().optional(),
  refundAmount: z.string().optional(),
  lines: z.array(uomSaleLineEvidenceSchema).min(1),
})

export type UomSaleEvidence = z.infer<typeof uomSaleEvidenceSchema>

/** The refusal codes of the unit evidence of a sale: the stable contract of station 6.1. */
type UomSaleRefusalCode =
  | 'UOM_SNAPSHOT_INVALID'
  | 'UOM_REFERENCE_INVALID'
  | 'UOM_UNIT_REQUIRED'
  | 'UOM_MEASUREMENT_INVALID'
  | 'UOM_QTY_INVALID'
  | 'UOM_PRICE_INVALID'
  | 'UOM_TOTAL_MISMATCH'

/** The keys of a cart line the server owns: a client reads them and never sends them. */
const SALE_SERVER_OWNED_LINE_KEYS = ['unitCode', 'baseUnitCode', 'quantityIncrement', 'pricingBaseAmount'] as const

type UomSaleIssueContext = z.RefinementCtx<unknown>

function saleRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** True when the object carries the key with a defined value: an explicit null is carried, an omitted key is not. */
function hasDefinedKey(record: Record<string, unknown>, key: string): boolean {
  return hasOwnKey(record, key) && record[key] !== undefined
}

/** Refuses the request the way this schema always does: one custom issue that carries the stable code. */
function refuseUomSale(
  ctx: UomSaleIssueContext,
  path: (string | number)[],
  code: UomSaleRefusalCode,
  message: string,
): void {
  ctx.issues.push({ code: 'custom', path, message, params: { code }, input: undefined })
}

// ==================== SALES: platform collection and refund (station 5.8, 023 T011) ====================

/**
 * A sale request that is a platform collection or a platform refund. The two
 * are explicit: a request that sends neither is an ordinary sale and keeps the
 * path it always had.
 *
 * `refundAmount` of a refund is required, and is the exact text the client
 * sent. The retail schema reads the same key as a number, and the money of a
 * platform is never a number a float rounded.
 */
type PlatformSaleRequest =
  | { kind: 'collection' }
  | { kind: 'refund'; refund: PlatformRefundInput; dispositions: PlatformReturnDisposition[]; refundAmount: string }

/** The keys a client sends to choose the platform, its rate or its clearing account itself. The server saves them. */
const PLATFORM_SERVER_OWNED_SALE_KEYS = [
  'platformId', 'deliveryPlatformId', 'platformReference', 'externalReference', 'platformName', 'platformNameSnapshot',
  'platformOrigin', 'origin', 'platformCommissionBps', 'platformCommissionPercent', 'commissionBps',
  'commissionPercent', 'estimatedCommission', 'platformPolicyRevision', 'platformCurrency',
  'platformClearingAccountId', 'clearingAccountId',
] as const

/** The keys that name a part of a split bill. */
const PLATFORM_SPLIT_SALE_KEYS = ['restaurantBillPartId', 'allocationDigest', 'intentDigest'] as const

/**
 * The keys that pay a sale the ordinary way. A platform invoice is paid by the
 * platform: it is never tendered, and nothing of it is put on the account of a
 * customer, so the amount paid and the overpayment are refused as well.
 */
const PLATFORM_TENDER_SALE_KEYS = [
  'paymentMethod', 'payments', 'cashTendered', 'change', 'attemptKey', 'customerId',
  'giftCardId', 'heldSaleId', 'workOrderId', 'amountPaid', 'addOverpaymentToCredit',
] as const

/** The charges of a restaurant order that the restaurant bills itself. A platform order carries none of them. */
const PLATFORM_CHARGE_SALE_KEYS = ['tipAmount', 'additionalTipAmount', 'deliveryFee', 'serviceAmount'] as const

/** The keys that refund a sale the ordinary way. A platform invoice is refunded by the platform. */
const PLATFORM_REFUND_METHOD_SALE_KEYS = ['refundMethod', 'refundTenders', 'paymentMethod', 'payments', 'giftCardId'] as const

/** The keys that only a refund sends. A platform collection is not a refund and never sends them. */
const PLATFORM_REFUND_ONLY_SALE_KEYS = ['refundMethod', 'refundTenders', 'refundAmount'] as const

/**
 * The keys that pay or settle an ordinary sale the way a platform never does.
 * A platform refund names no customer, pays and puts nothing on an account,
 * hands over no cash, and is no command of a tender, a held sale or a work order.
 */
const PLATFORM_REFUND_TENDER_SALE_KEYS = [
  'customerId', 'amountPaid', 'addOverpaymentToCredit', 'cashTendered', 'change', 'attemptKey', 'heldSaleId', 'workOrderId',
] as const

/** The totals of a collection. The client sends them as exact decimal text. */
const PLATFORM_COLLECTION_AMOUNT_KEYS = ['subtotal', 'discount', 'tax', 'total'] as const

/** The revision of the order a platform collection settles, the way the restaurant evidence of a sale reads it. */
const platformExpectedUpdatedAtInput = z.string().datetime()

/** True when the record sends the key with a value: an omitted key and an explicit null are not sent. */
function isSentKey(record: Record<string, unknown>, key: string): boolean {
  return record[key] !== undefined && record[key] !== null
}

/** An explicit zero amount: the number zero, or the exact decimal text of a zero. */
const ZERO_AMOUNT_TEXT = /^0(?:\.0{1,3})?$/

/** True when the key sends no amount: it is absent or null, or it is an explicit zero. */
function isAllowedZeroAmount(value: unknown): boolean {
  return value === undefined || value === null || value === 0
    || (typeof value === 'string' && ZERO_AMOUNT_TEXT.test(value.trim()))
}

/**
 * True when the record sends the key with anything other than an explicit zero
 * amount (station 5.8, review round 5). Only a zero says that nothing is put
 * on the account of a customer and that no charge is added. Every other value
 * is refused here, whatever its type: the retail schema coerces the key to a
 * number, and would read a boolean as 1 and a list as the number it holds.
 */
function sendsPositiveAmount(record: Record<string, unknown>, key: string): boolean {
  return !isAllowedZeroAmount(record[key])
}

/** Refuses a platform collection or a platform refund the way the unit evidence refuses a sale. */
function refusePlatformSale(
  ctx: UomSaleIssueContext,
  path: (string | number)[],
  code: DeliveryPlatformRefusalCode,
  message: string,
): void {
  ctx.issues.push({ code: 'custom', path, message, params: { code }, input: undefined })
}

/** Keeps the issues a schema of the station wrote, under the path of the field it read. */
function forwardPlatformIssues<T>(
  ctx: UomSaleIssueContext,
  path: (string | number)[],
  parsed: z.ZodSafeParseResult<T>,
): void {
  if (parsed.success) return
  for (const issue of parsed.error.issues) {
    ctx.issues.push({ ...issue, path: [...path, ...issue.path], input: undefined })
  }
}

/**
 * The key of a request that makes it a split: a key of a part of a split bill
 * at its root, or `cartItems` when one of its lines names its part or its
 * share. The answer is undefined when the request sends none of them.
 */
function splitKeyOf(request: Record<string, unknown>): string | undefined {
  const rootKey = PLATFORM_SPLIT_SALE_KEYS.find((key) => isSentKey(request, key))
  if (rootKey) return rootKey
  const splitLine = Array.isArray(request.cartItems) && request.cartItems.some((line) => {
    const record = saleRecord(line)
    return record !== null && (isSentKey(record, 'restaurantBillPartLineId') || isSentKey(record, 'quantityShare'))
  })
  return splitLine ? 'cartItems' : undefined
}

/**
 * Reads the platform collection or the platform refund of a sale request.
 *
 * The answer is null for a request that sends neither, and `refused` when the
 * request was refused: the issue is already written. Each rule writes one
 * issue, the first one it meets, and the reader stops there.
 */
function readPlatformSaleRequest(
  request: Record<string, unknown>,
  ctx: UomSaleIssueContext,
): PlatformSaleRequest | 'refused' | null {
  // A command is the key itself, whatever its value (review round 4): an
  // explicit null and an empty string are commands too. They are refused by
  // the reader of the command, never read as an absent command that would make
  // the request an ordinary sale.
  const collection = hasOwnKey(request, 'platformCollection') && request.platformCollection !== undefined
  const refund = hasOwnKey(request, 'platformRefund') && request.platformRefund !== undefined
  if (!collection && !refund) return null
  if (collection && refund) {
    refusePlatformSale(ctx, ['platformRefund'], 'PLATFORM_PAYMENT_INELIGIBLE',
      'A sale is a platform collection or a platform refund, never both')
    return 'refused'
  }
  return collection ? readPlatformCollection(request, ctx) : readPlatformRefund(request, ctx)
}

/**
 * Reads the platform collection of a restaurant order: the confirmation of the
 * cashier, the order it settles at the revision the cashier read, and nothing a
 * platform invoice never carries. The amounts are read again as exact decimal
 * text: the retail schema reads a number, and the evidence of a platform is
 * never a number a float rounded.
 */
function readPlatformCollection(
  request: Record<string, unknown>,
  ctx: UomSaleIssueContext,
): PlatformSaleRequest | 'refused' {
  const confirmation = platformCollectionInputSchema.safeParse(request.platformCollection)
  if (!confirmation.success) {
    forwardPlatformIssues(ctx, ['platformCollection'], confirmation)
    return 'refused'
  }
  // A collection pays an order the platform brought. It is not a return.
  if (request.isReturn !== undefined && request.isReturn !== null && request.isReturn !== false) {
    refusePlatformSale(ctx, ['isReturn'], 'PLATFORM_PAYMENT_INELIGIBLE', 'A platform collection is not a return')
    return 'refused'
  }
  if (isSentKey(request, 'returnAgainst')) {
    refusePlatformSale(ctx, ['returnAgainst'], 'PLATFORM_PAYMENT_INELIGIBLE', 'A platform collection is not a return')
    return 'refused'
  }
  if (!isValidUuid(request.restaurantOrderId)) {
    refusePlatformSale(ctx, ['restaurantOrderId'], 'PLATFORM_PAYMENT_INELIGIBLE',
      'A platform collection settles a restaurant order of a platform')
    return 'refused'
  }
  // The order a collection settles is a delivery the platform brought, and no
  // other type of order (station 5.8, review round 2).
  if (request.orderType !== 'delivery') {
    refusePlatformSale(ctx, ['orderType'], 'PLATFORM_INELIGIBLE',
      'A platform collection settles a delivery order of a platform')
    return 'refused'
  }
  // The collection settles the order at the revision the cashier read. The
  // revision is required, the way the restaurant evidence of a sale requires it.
  if (!platformExpectedUpdatedAtInput.safeParse(request.expectedUpdatedAt).success) {
    refusePlatformSale(ctx, ['expectedUpdatedAt'], 'PLATFORM_PAYMENT_INELIGIBLE',
      'A platform collection names the revision of the order it settles')
    return 'refused'
  }
  const splitKey = splitKeyOf(request)
  if (splitKey) {
    refusePlatformSale(ctx, [splitKey], 'PLATFORM_SPLIT_NOT_ALLOWED', 'A platform invoice is never split')
    return 'refused'
  }
  const tenderKey = PLATFORM_TENDER_SALE_KEYS.find((key) => isSentKey(request, key))
    ?? (sendsPositiveAmount(request, 'creditAmount') ? 'creditAmount' : undefined)
    ?? (sendsPositiveAmount(request, 'loyaltyPointsRedeemed') ? 'loyaltyPointsRedeemed' : undefined)
  if (tenderKey) {
    refusePlatformSale(ctx, [tenderKey], 'PLATFORM_TENDER_NOT_ALLOWED',
      'A platform invoice is paid by the platform, never with a tender of the restaurant')
    return 'refused'
  }
  // A collection is not a refund: the keys that say how a refund is paid have no place on it.
  const refundKey = PLATFORM_REFUND_ONLY_SALE_KEYS.find((key) => isSentKey(request, key))
  if (refundKey) {
    refusePlatformSale(ctx, [refundKey], 'PLATFORM_PAYMENT_INELIGIBLE', 'A platform collection is not a refund')
    return 'refused'
  }
  const chargeKey = PLATFORM_CHARGE_SALE_KEYS.find((key) => sendsPositiveAmount(request, key))
  if (chargeKey) {
    refusePlatformSale(ctx, [chargeKey], 'PLATFORM_CHARGE_NOT_ALLOWED',
      'A platform order carries no tip, delivery fee or service charge of the restaurant')
    return 'refused'
  }
  const ownedKey = PLATFORM_SERVER_OWNED_SALE_KEYS.find((key) => isSentKey(request, key))
  if (ownedKey) {
    refusePlatformSale(ctx, [ownedKey], 'PLATFORM_INELIGIBLE',
      'The platform, its rate and its clearing account are saved by the server')
    return 'refused'
  }
  const amountKey = PLATFORM_COLLECTION_AMOUNT_KEYS.find((key) =>
    request[key] !== undefined && !isExactPlatformAmountText(request[key]))
  if (amountKey) {
    refusePlatformSale(ctx, [amountKey], 'PLATFORM_AMOUNT_INVALID',
      'The amounts of a platform collection are exact decimal text')
    return 'refused'
  }
  return { kind: 'collection' }
}

/**
 * Reads the platform refund of a platform invoice: the confirmation and the
 * reason, the original invoice, and where the units of every returned line go.
 * The disposition is read once here and travels on its line, and so does the
 * refund amount, as the exact text the client sent.
 */
function readPlatformRefund(
  request: Record<string, unknown>,
  ctx: UomSaleIssueContext,
): PlatformSaleRequest | 'refused' {
  // The confirmation is read first (review round 5), the way a collection
  // reads it: a command that is not a confirmation answers with the code of
  // the confirmation, before a rule that reads another key of the request.
  const confirmation = platformRefundInputSchema.safeParse(request.platformRefund)
  if (!confirmation.success) {
    forwardPlatformIssues(ctx, ['platformRefund'], confirmation)
    return 'refused'
  }
  if (request.isReturn !== true) {
    refusePlatformSale(ctx, ['isReturn'], 'PLATFORM_PAYMENT_INELIGIBLE', 'A platform refund is a return of a platform invoice')
    return 'refused'
  }
  if (!isValidUuid(request.returnAgainst)) {
    refusePlatformSale(ctx, ['returnAgainst'], 'PLATFORM_PAYMENT_INELIGIBLE',
      'A platform refund names the platform invoice it returns')
    return 'refused'
  }
  // A platform invoice is never split, so neither is its refund. The rule is
  // read here, with the code of the station, before the split of the ordinary
  // path is read.
  const splitKey = splitKeyOf(request)
  if (splitKey) {
    refusePlatformSale(ctx, [splitKey], 'PLATFORM_SPLIT_NOT_ALLOWED', 'A platform invoice is never split')
    return 'refused'
  }
  const methodKey = PLATFORM_REFUND_METHOD_SALE_KEYS.find((key) => isSentKey(request, key))
    ?? (sendsPositiveAmount(request, 'creditAmount') ? 'creditAmount' : undefined)
    ?? (sendsPositiveAmount(request, 'loyaltyPointsRedeemed') ? 'loyaltyPointsRedeemed' : undefined)
  if (methodKey) {
    refusePlatformSale(ctx, [methodKey], 'PLATFORM_REFUND_METHOD_NOT_ALLOWED',
      'A platform invoice is refunded by the platform, never with a tender of the restaurant')
    return 'refused'
  }
  // Nothing of the way an ordinary sale is paid or settled travels with a
  // platform refund (station 5.8, review round 2).
  const tenderKey = PLATFORM_REFUND_TENDER_SALE_KEYS.find((key) => isSentKey(request, key))
  if (tenderKey) {
    refusePlatformSale(ctx, [tenderKey], 'PLATFORM_TENDER_NOT_ALLOWED',
      'A platform invoice is refunded by the platform, never with a tender of the restaurant')
    return 'refused'
  }
  // The charges the restaurant bills itself have no place on a platform refund.
  const chargeKey = PLATFORM_CHARGE_SALE_KEYS.find((key) => sendsPositiveAmount(request, key))
  if (chargeKey) {
    refusePlatformSale(ctx, [chargeKey], 'PLATFORM_CHARGE_NOT_ALLOWED',
      'A platform refund carries no tip, delivery fee or service charge of the restaurant')
    return 'refused'
  }
  if (!Array.isArray(request.cartItems)) {
    refusePlatformSale(ctx, ['cartItems'], 'PLATFORM_DISPOSITION_REQUIRED',
      'A platform refund names the returned lines and where their units go')
    return 'refused'
  }
  const dispositions: PlatformReturnDisposition[] = []
  for (const [index, line] of request.cartItems.entries()) {
    const record = saleRecord(line)
    if (!record || !isValidUuid(record.originalSaleItemId)) {
      refusePlatformSale(ctx, ['cartItems', index, 'originalSaleItemId'], 'PLATFORM_DISPOSITION_REQUIRED',
        'Every returned line names the line of the original invoice it returns')
      return 'refused'
    }
    const disposition = platformReturnDispositionSchema.safeParse(record.disposition)
    if (!disposition.success) {
      forwardPlatformIssues(ctx, ['cartItems', index, 'disposition'], disposition)
      return 'refused'
    }
    dispositions.push(disposition.data)
  }
  // The refund amount is required, and is kept as the exact text the client
  // sent (review round 4). The retail schema reads the same key as a number;
  // the money of a platform refund is never a number a float rounded.
  if (!isExactPlatformAmountText(request.refundAmount)) {
    refusePlatformSale(ctx, ['refundAmount'], 'PLATFORM_AMOUNT_INVALID', 'The refund amount is exact decimal text')
    return 'refused'
  }
  const refundAmount: string = request.refundAmount
  const ownedKey = PLATFORM_SERVER_OWNED_SALE_KEYS.find((key) => isSentKey(request, key))
  if (ownedKey) {
    refusePlatformSale(ctx, [ownedKey], 'PLATFORM_INELIGIBLE',
      'The platform, its rate and its clearing account are saved by the server')
    return 'refused'
  }
  return {
    kind: 'refund',
    refund: confirmation.data,
    dispositions,
    refundAmount,
  }
}

/** True when the reader accepts the value it is given. */
function isReadable(read: () => unknown): boolean {
  try {
    read()
    return true
  } catch {
    return false
  }
}

function decimalTextOf(value: unknown): string | null {
  const parsed = commercialDecimalTextSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** The digits a plain decimal text carries after its point. */
function fractionalDigits(text: string): number {
  const point = text.indexOf('.')
  return point === -1 ? 0 : text.length - point - 1
}

/** A required amount or quantity: exact decimal text, and not negative when the sale is not a return. */
function readRequiredDecimal(value: unknown, nonNegative: boolean): string | null {
  const text = decimalTextOf(value)
  if (text === null || (nonNegative && text.startsWith('-'))) return null
  return text
}

function readOptionalDecimal(value: unknown, nonNegative: boolean, fallback: string): string | null
function readOptionalDecimal(value: unknown, nonNegative: boolean, fallback?: undefined): string | undefined | null
/**
 * An optional amount: absent (or null, which the preprocessing of the route
 * removes) is the fallback; anything else is exact decimal text.
 */
function readOptionalDecimal(value: unknown, nonNegative: boolean, fallback?: string): string | undefined | null {
  if (value === undefined || value === null) return fallback
  return readRequiredDecimal(value, nonNegative)
}

/** How a request names the units of its lines. */
type UomSaleRequest = 'legacy' | 'v1' | 'refused'

/**
 * Reads the unit envelope of a sale before any number is coerced, from the
 * original keys of the request.
 *
 * - Only an absent marker and the integer 1 are accepted: a `uomContractVersion`
 *   that is null, a string, another number or a float is `UOM_SNAPSHOT_INVALID`.
 * - A unit is named on a cart line, never on the request: unit metadata at the
 *   root, and a version on a line, are refused.
 * - A request without the marker that carries unit metadata on a line is not a
 *   legacy request: an invalid mapping reference is `UOM_REFERENCE_INVALID`
 *   first, and any other metadata is `UOM_SNAPSHOT_INVALID`.
 *
 * A request that carries none of this is `legacy`, and nothing is written.
 */
function readUomSaleRequest(raw: unknown, ctx: UomSaleIssueContext): UomSaleRequest {
  const root = saleRecord(raw)
  if (!root) return 'legacy'

  if (hasDefinedKey(root, 'uomContractVersion')) {
    const version = root.uomContractVersion
    if (typeof version !== 'number' || !Number.isInteger(version) || version !== 1) {
      refuseUomSale(ctx, ['uomContractVersion'], 'UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1')
      return 'refused'
    }
  }
  if (hasDefinedKey(root, 'itemUnitId')) {
    refuseUomSale(ctx, ['itemUnitId'], 'UOM_REFERENCE_INVALID', 'itemUnitId belongs to a cart line, not to the request')
    return 'refused'
  }
  const rootMetadata = UOM_METADATA_KEYS.find((key) => hasDefinedKey(root, key))
  if (rootMetadata !== undefined) {
    refuseUomSale(ctx, [rootMetadata], 'UOM_SNAPSHOT_INVALID', 'Unit metadata belongs to a cart line, not to the request')
    return 'refused'
  }

  const rawLines = Array.isArray(root.cartItems) ? root.cartItems : []
  const lines: Array<Record<string, unknown> | null> = rawLines.map(saleRecord)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line) continue
    if (hasDefinedKey(line, 'uomContractVersion')) {
      refuseUomSale(ctx, ['cartItems', index, 'uomContractVersion'], 'UOM_SNAPSHOT_INVALID', 'uomContractVersion must be sent at the request root only')
      return 'refused'
    }
    // An explicit reference is checked across the whole request before any
    // other refusal: a reference that cannot be used is never hidden by metadata.
    if (hasDefinedKey(line, 'itemUnitId') && !isValidUuid(line.itemUnitId)) {
      refuseUomSale(ctx, ['cartItems', index, 'itemUnitId'], 'UOM_REFERENCE_INVALID', 'The selected unit mapping is not a valid identifier')
      return 'refused'
    }
  }

  if (root.uomContractVersion === 1) return 'v1'

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line) continue
    const metadata = UOM_METADATA_KEYS.find((key) => hasDefinedKey(line, key))
    if (metadata !== undefined) {
      refuseUomSale(ctx, ['cartItems', index, metadata], 'UOM_SNAPSHOT_INVALID', 'Unit metadata requires uomContractVersion: 1 at the request root')
      return 'refused'
    }
  }
  return 'legacy'
}

interface UomSaleEvidenceReading {
  /** The request as the retail schema reads it. */
  payload: Record<string, unknown>
  /** Its cart lines, every one an object. */
  lines: Record<string, unknown>[]
  /** The commercial quantity of every line as the number it stands for. */
  quantities: number[]
  evidence: UomSaleEvidence
}

/**
 * Reads the unit evidence of a versioned (v1) sale: the unit of every line
 * and every amount as the exact decimal text the client sent.
 *
 * Every line of a catalogue item names its unit (`itemUnitId`, and its
 * `unitVersion` unless it is the line of an original sale that a return gives
 * back). The server-owned fields may not be sent. The assertions
 * (`conversionFactor`, `baseQuantity`) are exact decimal text. A measurement
 * comes with its unit, is a positive decimal, and makes the line one
 * commercial unit. The amounts are exact decimal text, and never negative
 * unless the sale is a return.
 *
 * Returns null when the retail schema is the one to refuse (an empty cart, a
 * line that is not an object) or when a refusal was written; the caller tells
 * the two apart by the issues of the context.
 */
function readUomSaleEvidence(request: unknown, ctx: UomSaleIssueContext): UomSaleEvidenceReading | null {
  const payload = saleRecord(request)
  const rawLines = payload ? payload.cartItems : undefined
  if (!payload || !Array.isArray(rawLines) || rawLines.length === 0) return null
  const lines: Record<string, unknown>[] = []
  for (const rawLine of rawLines) {
    const line = saleRecord(rawLine)
    // A line that is not an object is refused by the retail schema, in its own words.
    if (!line) return null
    lines.push(line)
  }

  const isReturn = Boolean(payload.isReturn)
  /** A measured line is one commercial unit: 1, or -1 for a return. */
  const commercialUnitQuantity = isReturn ? '-1' : '1'
  const evidenceLines: UomSaleLineEvidence[] = []
  const quantities: number[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const refuse = (field: string, code: UomSaleRefusalCode, message: string): null => {
      refuseUomSale(ctx, ['cartItems', index, field], code, message)
      return null
    }

    for (const field of SALE_SERVER_OWNED_LINE_KEYS) {
      if (hasDefinedKey(line, field)) {
        return refuse(field, 'UOM_SNAPSHOT_INVALID', `${field} is decided by the server and may not be sent`)
      }
    }

    // Every line of a catalogue item names the unit it is sold in, the base unit included.
    const itemId = isValidUuid(line.itemId) ? line.itemId : undefined
    const hasUnit = hasDefinedKey(line, 'itemUnitId')
    if (itemId !== undefined && !hasUnit) {
      return refuse('itemUnitId', 'UOM_UNIT_REQUIRED', 'Every line of a unit-aware sale requires the unit it is sold in')
    }
    const itemUnitId = hasUnit && isValidUuid(line.itemUnitId) ? line.itemUnitId : undefined
    if (hasUnit && itemUnitId === undefined) {
      return refuse('itemUnitId', 'UOM_REFERENCE_INVALID', 'The selected unit mapping is not a valid identifier')
    }

    // The version is that of a current selection. The line of an original sale
    // that a RETURN gives back carries the snapshot of that sale instead, and
    // only when it names that line: on a sale the id of an original line
    // exempts nothing.
    let unitVersion: number | undefined
    if (hasDefinedKey(line, 'unitVersion')) {
      const asserted = line.unitVersion
      if (typeof asserted !== 'number' || !Number.isInteger(asserted) || asserted <= 0) {
        return refuse('unitVersion', 'UOM_SNAPSHOT_INVALID', 'unitVersion must be a positive integer')
      }
      unitVersion = asserted
    } else if (hasUnit && !(isReturn && isValidUuid(line.originalSaleItemId))) {
      return refuse('unitVersion', 'UOM_SNAPSHOT_INVALID', 'A selected unit requires its unitVersion')
    }

    let conversionFactor: string | undefined
    if (hasDefinedKey(line, 'conversionFactor')) {
      const asserted = line.conversionFactor
      if (typeof asserted !== 'string' || asserted.trim() === '' || !isReadable(() => parseConversionFactor(asserted))) {
        return refuse('conversionFactor', 'UOM_SNAPSHOT_INVALID', 'conversionFactor must be a positive exact decimal text')
      }
      conversionFactor = asserted.trim()
    }

    let baseQuantity: string | undefined
    if (hasDefinedKey(line, 'baseQuantity')) {
      const asserted = line.baseQuantity
      // The asserted base quantity is exact decimal text of the direction of the
      // sale; whether it is the quantity of the line is verified under the lock.
      if (typeof asserted !== 'string' || asserted.trim() === ''
        || !isReadable(() => parseExactDecimal(asserted, { allowNegative: isReturn, allowZero: false, maxIntegerDigits: 12, maxScale: 6 }))) {
        return refuse('baseQuantity', 'UOM_SNAPSHOT_INVALID', 'baseQuantity must be an exact decimal text')
      }
      baseQuantity = asserted.trim()
    }

    // A measurement comes with the unit of the scale.
    const hasMeasurement = hasDefinedKey(line, 'measuredQuantity')
    const hasMeasurementUnit = hasDefinedKey(line, 'measurementUnitCode')
    if (hasMeasurement !== hasMeasurementUnit) {
      return refuse(
        hasMeasurement ? 'measurementUnitCode' : 'measuredQuantity',
        'UOM_MEASUREMENT_INVALID',
        'A measured line carries the reading of the scale and its unit together',
      )
    }
    const measurement: Pick<UomSaleLineEvidence, 'measuredQuantity' | 'measurementUnitCode'> = {}
    if (hasMeasurement && hasMeasurementUnit) {
      const reading = line.measuredQuantity
      const unitCode = typeof line.measurementUnitCode === 'string' ? line.measurementUnitCode.trim() : ''
      const readable = typeof reading === 'string' && reading.trim() !== ''
        && isReadable(() => parseQuantity(reading, { allowNegative: false, allowZero: false }))
        && unitCode.length >= 1 && unitCode.length <= 50
      if (!readable) {
        return refuse('measuredQuantity', 'UOM_MEASUREMENT_INVALID', 'The scale measurement is missing or invalid')
      }
      measurement.measuredQuantity = reading.trim()
      measurement.measurementUnitCode = unitCode
    }

    // The commercial quantity: exact decimal text with at most four decimals, not
    // zero, and not negative unless the sale is a return.
    const quantityText = readRequiredDecimal(line.quantity, false)
    if (quantityText === null || fractionalDigits(quantityText) > COMMERCIAL_QUANTITY_MAX_DECIMALS) {
      return refuse('quantity', 'UOM_QTY_INVALID', 'The quantity must be an exact decimal with at most four decimals')
    }
    let quantity: string
    try {
      quantity = exactDecimalToString(parseQuantity(quantityText, { allowNegative: isReturn, allowZero: false }))
    } catch {
      return refuse('quantity', 'UOM_QTY_INVALID', 'The quantity is zero or carries a sign the sale does not allow')
    }
    // A measured line keeps the convention of the legacy register: it is one
    // commercial unit, charged by its reading.
    if (hasMeasurement && quantity !== commercialUnitQuantity) {
      return refuse('quantity', 'UOM_MEASUREMENT_INVALID', 'A measured line is one commercial unit')
    }

    // The price and the total of a line are money in the direction of the
    // sale: not negative unless the sale is a return, like its subtotal and
    // its total.
    const unitPrice = readRequiredDecimal(line.unitPrice, !isReturn)
    if (unitPrice === null) {
      return refuse(
        'unitPrice',
        'UOM_PRICE_INVALID',
        'The unit price must be an exact decimal text' + (isReturn ? '' : ' and not negative'),
      )
    }
    const discount = readOptionalDecimal(line.discount, true, '0')
    if (discount === null) {
      return refuse('discount', 'UOM_PRICE_INVALID', 'The discount of the line must be an exact decimal text and not negative')
    }
    const taxAmount = readOptionalDecimal(line.taxAmount, true)
    if (taxAmount === null) {
      return refuse('taxAmount', 'UOM_TOTAL_MISMATCH', 'The tax of the line must be an exact decimal text and not negative')
    }
    const total = readOptionalDecimal(line.total, !isReturn)
    if (total === null) {
      return refuse(
        'total',
        'UOM_TOTAL_MISMATCH',
        'The total of the line must be an exact decimal text' + (isReturn ? '' : ' and not negative'),
      )
    }

    evidenceLines.push({
      index,
      ...(itemId !== undefined ? { itemId } : {}),
      ...(itemUnitId !== undefined ? { itemUnitId } : {}),
      ...(unitVersion !== undefined ? { unitVersion } : {}),
      ...(conversionFactor !== undefined ? { conversionFactor } : {}),
      ...(baseQuantity !== undefined ? { baseQuantity } : {}),
      ...measurement,
      quantity,
      unitPrice,
      discount,
      ...(taxAmount !== undefined ? { taxAmount } : {}),
      ...(total !== undefined ? { total } : {}),
    })
    quantities.push(Number(quantity))
  }

  const subtotal = readRequiredDecimal(payload.subtotal, !isReturn)
  if (subtotal === null) {
    refuseUomSale(ctx, ['subtotal'], 'UOM_TOTAL_MISMATCH', 'The subtotal must be an exact decimal text' + (isReturn ? '' : ' and not negative'))
    return null
  }
  const total = readRequiredDecimal(payload.total, !isReturn)
  if (total === null) {
    refuseUomSale(ctx, ['total'], 'UOM_TOTAL_MISMATCH', 'The total must be an exact decimal text' + (isReturn ? '' : ' and not negative'))
    return null
  }
  const discount = readOptionalDecimal(payload.discount, true, '0')
  if (discount === null) {
    refuseUomSale(ctx, ['discount'], 'UOM_TOTAL_MISMATCH', 'The discount must be an exact decimal text and not negative')
    return null
  }
  const tax = readOptionalDecimal(payload.tax, true, '0')
  if (tax === null) {
    refuseUomSale(ctx, ['tax'], 'UOM_TOTAL_MISMATCH', 'The tax must be an exact decimal text and not negative')
    return null
  }
  const amountPaid = readOptionalDecimal(payload.amountPaid, true)
  if (amountPaid === null) {
    refuseUomSale(ctx, ['amountPaid'], 'UOM_TOTAL_MISMATCH', 'The amount paid must be an exact decimal text and not negative')
    return null
  }
  const creditAmount = readOptionalDecimal(payload.creditAmount, true)
  if (creditAmount === null) {
    refuseUomSale(ctx, ['creditAmount'], 'UOM_TOTAL_MISMATCH', 'The credit amount must be an exact decimal text and not negative')
    return null
  }
  const refundAmount = readOptionalDecimal(payload.refundAmount, true)
  if (refundAmount === null) {
    refuseUomSale(ctx, ['refundAmount'], 'UOM_TOTAL_MISMATCH', 'The refund amount must be an exact decimal text and not negative')
    return null
  }

  return {
    payload,
    lines,
    quantities,
    evidence: {
      uomContractVersion: 1,
      subtotal,
      discount,
      tax,
      total,
      ...(amountPaid !== undefined ? { amountPaid } : {}),
      ...(creditAmount !== undefined ? { creditAmount } : {}),
      ...(refundAmount !== undefined ? { refundAmount } : {}),
      lines: evidenceLines,
    },
  }
}

/**
 * The retail (and restaurant) fields of a versioned sale. It is the legacy
 * schema with one difference: the commercial quantity of a line was already
 * read as exact decimal text, up to four decimals, by the unit evidence, and
 * arrives here as the number it stands for. The three-decimal rule of the
 * legacy quantity is not applied to it, and nothing else changes: the types
 * are those of the legacy schema, and its rules on the root (a return cannot
 * consume a held sale, a sale has no negative subtotal or total) still run.
 */
const v1GenericSaleSchema = genericSaleSchema.safeExtend({
  cartItems: z.array(saleCartItemSchema.extend({ quantity: z.coerce.number() })).min(1, 'Cart cannot be empty').max(200, 'Maximum 200 items'),
})

/**
 * Reads the request of POST /api/sales: its unit evidence, the retail schema,
 * the restaurant evidence, and the platform collection or the platform refund
 * it sends. It is the body of `createPlatformAwareSaleSchema`, and the body the
 * live `createSaleSchema` delegates to, so a request that sends no platform
 * command is read by one code only.
 *
 * Every refusal writes its issues into `ctx`: the schema that delegates to
 * this reader loses none of them.
 */
function readSaleRequest(raw:unknown,ctx:UomSaleIssueContext){
  const scheduled=findScheduledServiceInput(raw)
  if(scheduled){
    ctx.issues.push({code:'custom',path:scheduled.path,message:DELIVERY_SCHEDULING_MESSAGE,
      params:{code:DELIVERY_SCHEDULING_REFUSAL_CODE},input:undefined})
    return z.NEVER
  }
  // Station 5.8 (023 T011): a platform collection or a platform refund is read
  // from the original keys before anything else. It is refused here, with the
  // code of the station, or it is carried into the result at the end. A
  // request that sends neither keeps the path it always had.
  const platformRecord=saleRecord(raw)
  const platformRequest=platformRecord ? readPlatformSaleRequest(platformRecord,ctx) : null
  if(platformRequest==='refused') return z.NEVER
  if(raw && typeof raw==='object' && ('restaurantBillPartId' in raw || 'allocationDigest' in raw ||
    ('cartItems' in raw && Array.isArray(raw.cartItems) && raw.cartItems.some(line=>line && typeof line==='object' && 'restaurantBillPartLineId' in line)))){
    const part=restaurantEvidence.required({restaurantBillPartId:true,allocationDigest:true}).safeParse(raw)
    if(!part.success || ('payments' in raw && raw.payments!==undefined && (!Array.isArray(raw.payments)||
        raw.payments.some(p=>!p||!exactAmount.safeParse(p.amount).success)))||
      ('loyaltyPointsRedeemed' in raw && raw.loyaltyPointsRedeemed!==undefined&&!Number.isSafeInteger(raw.loyaltyPointsRedeemed))||
      ('isReturn' in raw && raw.isReturn) || ('workOrderId' in raw && raw.workOrderId) ||
      ('cartItems' in raw && Array.isArray(raw.cartItems) && raw.cartItems.some(l=>l?.quantityShare && l.quantity!==undefined))){
      ctx.issues.push({code:'custom',message:'INVALID_SPLIT_IDENTITY',input:undefined})
      return z.NEVER
    }
  }
  // Station 6.1 (018 T087): the units of the request are read from its original
  // keys before any number is coerced. A request that names no unit is a legacy
  // request: it keeps the path it always had, and its result carries no `uom`.
  const uomRequest=readUomSaleRequest(raw,ctx)
  if(uomRequest==='refused') return z.NEVER
  // The retail parser expects a nonzero physical quantity. A financial fraction
  // is verified under the parent lock and replaced with its stored posting ticks.
  const normalized=raw && typeof raw==='object' && 'restaurantBillPartId' in raw &&
    'cartItems' in raw && Array.isArray(raw.cartItems) ? {...raw,cartItems:raw.cartItems.map(line=>({
      ...line,name:line.name??'',quantity:line.quantityShare && line.quantity===undefined ? 1 : line.quantity,
    }))}:raw
  if(normalized&&typeof normalized==='object'&&'cartItems' in normalized&&Array.isArray(normalized.cartItems)&&
     normalized.cartItems.some(line=>line?.quantityShare&&line.quantity!==undefined)&&!('restaurantBillPartId' in normalized)){
    ctx.issues.push({code:'custom',message:'INVALID_SPLIT_QUANTITY',input:undefined})
    return z.NEVER
  }
  const returns=normalized&&typeof normalized==='object'&&'isReturn' in normalized&&normalized.isReturn&&
    'cartItems' in normalized&&Array.isArray(normalized.cartItems)?{...normalized,cartItems:normalized.cartItems.map(line=>
      line?.quantityShare&&line.quantity===undefined?{...line,quantity:-1}:line)}:normalized
  // A versioned (v1) request carries its unit evidence: the exact decimals it
  // sent, read above. Its commercial quantities arrive at the retail schema as
  // the numbers they stand for; the legacy request is parsed exactly as before.
  const uomEvidence=uomRequest==='v1'?readUomSaleEvidence(returns,ctx):null
  // The reader refused nothing and read nothing (an empty cart, a line that is
  // not an object): the retail schema refuses the request below, in its own
  // words, and no `uom` is attached. A refusal was written: nothing is parsed.
  // A `z.NEVER` without an issue would make the request pass with no result.
  if(uomRequest==='v1'&&!uomEvidence&&ctx.issues.length>0) return z.NEVER
  const uom=uomEvidence?.evidence
  const uomShape=uom?uomSaleEvidenceSchema.safeParse(uom):null
  if(uomShape&&!uomShape.success) {
    for (const issue of uomShape.error.issues) ctx.issues.push({...issue,input:undefined})
    return z.NEVER
  }
  const sale=uomEvidence
    ? v1GenericSaleSchema.safeParse({...uomEvidence.payload,cartItems:uomEvidence.lines.map((line,index)=>({
        ...line,quantity:uomEvidence.quantities[index]}))})
    : genericSaleSchema.safeParse(returns)
  if(!sale.success) {
    for (const issue of sale.error.issues) ctx.issues.push({...issue,input:undefined})
    return z.NEVER
  }
  let restaurant: z.infer<typeof restaurantEvidence> | undefined
  // The evidence is read when the request carries the revision of its order,
  // and always for a platform collection: its revision is required, so its
  // evidence is read in full.
  if (raw && typeof raw==='object' && ('expectedUpdatedAt' in raw || platformRequest?.kind==='collection')
    && sale.data.restaurantOrderId && !sale.data.isReturn) {
    const parsed=restaurantEvidence.safeParse(raw)
    if(!parsed.success) {
      for (const issue of parsed.error.issues) ctx.issues.push({...issue,input:undefined})
      return z.NEVER
    }
    restaurant=parsed.data
  }
  const { attemptKey, ...legacySale } = sale.data
  const saleRequest={...legacySale, ...(!restaurant?.restaurantBillPartId && attemptKey && {attemptKey}), ...(restaurant && {restaurant}), ...(uom && { uom })}
  // Station 5.8 (023 T011): the platform request travels with the sale. The
  // confirmation is the explicit one, and the disposition of a returned line,
  // read once above, travels on its line. The refund amount travels as the
  // exact text the client sent, at the root and on the refund: the number the
  // retail schema coerced the same key to is left out (review round 4).
  if(platformRequest?.kind==='collection') return {...saleRequest, platformCollection:{confirmed:true as const}}
  if(platformRequest?.kind==='refund') {
    const { refundAmount: _coercedRefundAmount, ...restSaleRequest } = saleRequest
    return {
      ...restSaleRequest,
      refundAmount: platformRequest.refundAmount,
      platformRefund: { ...platformRequest.refund, refundAmount: platformRequest.refundAmount },
      cartItems: sale.data.cartItems.map((line, index) => ({ ...line, disposition: platformRequest.dispositions[index] })),
    }
  }
  return saleRequest
}

/**
 * The key `validateBody` reads on a schema: a function that refuses the raw
 * body of a request, or answers null.
 *
 * The body is read before anything is stripped, so an explicit null and an
 * empty string are refused with the code of the station and are never removed
 * as empty values on the way to the schema, where the request would be read as
 * an ordinary sale.
 *
 * The symbol is well known on purpose: this module reaches the client bundle,
 * and the guard of `validateBody` lives in a server module, so the two name the
 * key the same way instead of sharing an import.
 */
const RAW_BODY_GUARD: unique symbol = Symbol.for('pospay.validation.checkRaw')

/** The refusal a live schema of the station writes for a raw body. */
type RawBodyRefusal = { status: number; code: DeliveryPlatformRefusalCode; error: string }
type RawBodyGuard = (body: unknown) => RawBodyRefusal | null

/**
 * Gives a guarded schema its raw-body guard. The schema itself is returned,
 * with the type it had.
 */
function withRawBodyGuard<S extends z.ZodTypeAny>(schema: S, guard: RawBodyGuard): S {
  Object.assign(schema, { [RAW_BODY_GUARD]: guard })
  return schema
}

/**
 * The schema of POST /api/sales with the platform collection and the platform
 * refund of station 5.8. The route reads it when it settles and refunds
 * platform invoices itself (the slices after the first). A request that sends
 * no platform command is read exactly as the live schema reads it.
 *
 * Its raw-body guard (review round 4) reads the body before anything is
 * stripped, as the guard of the live schema below does. A platform command that
 * is not an object is refused there with the code of its confirmation: an
 * explicit null, an empty string, a boolean or a number is a command too, and
 * is never removed on the way to the schema, where the request would be read as
 * an ordinary sale. Two commands in one request are refused as such. A command
 * that is an object passes to the reader above, which confirms it or refuses
 * it. A direct `safeParse` is refused by that reader with the same codes.
 */
export const createPlatformAwareSaleSchema = withRawBodyGuard(z.unknown().transform(readSaleRequest), (raw) => {
  const record = saleRecord(raw)
  if (!record) return null
  const hasCol = hasOwnKey(record, 'platformCollection') && record.platformCollection !== undefined
  const hasRef = hasOwnKey(record, 'platformRefund') && record.platformRefund !== undefined
  if (hasCol && hasRef) {
    return { status: 400, code: 'PLATFORM_PAYMENT_INELIGIBLE',
      error: 'A sale is a platform collection or a platform refund, never both' }
  }
  if (hasCol && !saleRecord(record.platformCollection)) {
    return { status: 400, code: 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED',
      error: 'Confirm that the delivery platform collected payment for this order' }
  }
  if (hasRef && !saleRecord(record.platformRefund)) {
    return { status: 400, code: 'PLATFORM_REFUND_CONFIRMATION_REQUIRED',
      error: 'Confirm that the delivery platform refunded this invoice' }
  }
  return null
})

/**
 * The schema POST /api/sales reads. It fails closed on the platform commands of
 * station 5.8 until the route settles and refunds platform invoices itself: a
 * request that sends a platform collection or a platform refund is refused
 * with the code of the station before anything is read, so the route can never
 * settle or refund one the way it answers an ordinary sale paid with cash. A
 * request that sends neither is delegated to the reader of
 * `createPlatformAwareSaleSchema`, so it keeps the path it always had.
 *
 * A command is refused whatever its value: an explicit null and an empty
 * string are commands too, where the preprocessing of a route would remove
 * them. A direct `safeParse`, the one the offline replay makes, reads the
 * refusal here.
 */
const createSaleClosedSchema = z.unknown().transform((raw,ctx)=>{
  const record=saleRecord(raw)
  const platformKey=record?(hasOwnKey(record,'platformCollection')?'platformCollection'
    :hasOwnKey(record,'platformRefund')?'platformRefund':undefined):undefined
  if(platformKey){
    refusePlatformSale(ctx,[platformKey],'PLATFORM_PAYMENT_INELIGIBLE',
      'Delivery platform settlement is not enabled on this endpoint yet')
    return z.NEVER
  }
  return readSaleRequest(raw,ctx)
})

/**
 * The schema POST /api/sales reads: the closed schema above, with its raw-body
 * guard (station 5.8, review round 2). `validateBody` reads the guard before
 * the preprocessing of the route touches the body, so a request that carries
 * `platformCollection` or `platformRefund`, even as an explicit null or an
 * empty string, never reaches the schema as an ordinary sale.
 */
export const createSaleSchema = withRawBodyGuard(createSaleClosedSchema, (raw) => {
  if (saleRecord(raw) && (hasOwnKey(raw, 'platformCollection') || hasOwnKey(raw, 'platformRefund'))) {
    return { status: 400, code: 'PLATFORM_PAYMENT_INELIGIBLE',
      error: 'Delivery platform settlement and refunds are not enabled on this endpoint yet' }
  }
  return null
})

export const salesByStaffQuerySchema = z.object({
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
  branchId: branchIdParamSchema,
}).refine(
  (data) => data.fromDate <= data.toDate,
  { message: 'fromDate must be before toDate', path: ['toDate'] },
)

// GET /api/sales-orders
export const salesOrdersListSchema = paginatedSearchSchema.extend({
  status: salesOrderStatusSchema.optional(),
  customerId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  sortBy: z.enum(['createdAt', 'orderNo', 'status', 'total']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
})

// Station 6.1: the UOM request fields of a sales order. They are carried
// through untouched, so the route can read the raw keys (an absent marker
// versus null, blank or malformed values) before any numeric coercion; the
// route owns the refusal contract for them.
const salesOrderUomSelection = {
  itemUnitId: z.unknown().optional(),
  unitCode: z.unknown().optional(),
  baseUnitCode: z.unknown().optional(),
  unitVersion: z.unknown().optional(),
  conversionFactor: z.unknown().optional(),
  quantityIncrement: z.unknown().optional(),
  baseQuantity: z.unknown().optional(),
  pricingBaseAmount: z.unknown().optional(),
  measuredQuantity: z.unknown().optional(),
  measurementUnitCode: z.unknown().optional(),
}

const salesOrderItemSchema = z.object({
  ...salesOrderUomSelection,
  itemId: optionalUuid,
  itemName: z.string().max(255),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unitPrice: z.coerce.number().min(0),
  discount: z.coerce.number().min(0).default(0),
  discountType: discountTypeSchema.optional(),
  tax: z.coerce.number().min(0).optional(),
  taxAmount: z.coerce.number().min(0).optional(),
  taxRate: z.coerce.number().min(0).optional(),
})

// POST /api/sales-orders
export const createSalesOrderSchema = z.object({
  uomContractVersion: z.unknown().optional(),
  customerId: optionalUuid,
  customerName: z.string().max(255).optional(),
  vehicleId: optionalUuid,
  vehiclePlate: z.string().max(50).optional(),
  vehicleDescription: z.string().max(500).optional(),
  warehouseId: uuidSchema,
  expectedDeliveryDate: z.string().optional(),
  deliveryAddress: z.string().max(500).optional(),
  notes: z.string().max(2000).optional(),
  items: z.array(salesOrderItemSchema).optional(),
})

// ==================== DETAIL / ACTION SCHEMAS ====================

// PUT /api/sales/[id] - void a sale
export const voidSaleSchema = z.object({
  voidReason: z.string().max(1000).optional(),
})

// POST /api/sales/[id]/payments
export const addSalePaymentSchema = z.object({
  expectedOutstanding:exactAmount.optional(),
  attemptKey:z.string().uuid().optional(),intentDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  amount: z.coerce.number().min(0, 'Amount cannot be negative').default(0),
  method: recordablePaymentMethodSchema.default('cash'),
  reference: salePaymentReferenceSchema.max(255).optional(),
  creditAmount: z.coerce.number().min(0).default(0),
  addOverpaymentToCredit: z.boolean().optional().default(false),
})

// PUT /api/sales-orders/[id]
export const updateSalesOrderSchema = z.object({
  uomContractVersion: z.unknown().optional(),
  customerId: optionalUuid,
  customerName: z.string().max(255).nullish(),
  vehicleId: optionalUuid,
  vehiclePlate: z.string().max(50).nullish(),
  vehicleDescription: z.string().max(500).nullish(),
  warehouseId: z.string().uuid().optional(),
  expectedDeliveryDate: z.string().nullish(),
  deliveryAddress: z.string().max(500).nullish(),
  notes: z.string().max(2000).nullish(),
  status: salesOrderStatusSchema.optional(),
  cancellationReason: z.string().max(1000).optional(),
  items: z.array(salesOrderItemSchema.extend({
    id: z.string().uuid().optional(),
  })).optional(),
  changesSummary: z.string().max(2000).optional(),
}).merge(optimisticLockSchema)

// POST /api/sales-orders/[id]/create-invoice
export const createSalesInvoiceSchema = z.object({
  customerId: optionalUuid,
  total: z.union([z.number(),z.string()]).optional(),
  fulfilledQuantities: z.record(z.string().uuid(), z.coerce.number().min(0)).optional(),
  notes: z.string().max(2000).optional(),
  costCenterId: optionalUuid,
})

// POST /api/sales/[id]/payment-link
//
// The customer pays on the page of the provider. The provider is one of the
// three the product knows, and the amount is the money of the sale: it is
// read as text so that no decimal is lost on the way.
//
// The email of the customer may travel with the request: a provider that
// requires it (Tap) refuses a checkout without one, so the member of the
// company types it for this link. It is written on the customer only when the
// request says so, and the shape of the address is checked by the route, which
// answers with a stable code the screen has words for.
export const createPaymentLinkSchema = z.object({
  provider: z.enum(['myfatoorah', 'tap', 'upayments']),
  amount: z.union([z.string(), z.number()]).optional(),
  customerEmail: z.string().max(254).optional(),
  saveCustomerEmail: z.boolean().optional(),
})
