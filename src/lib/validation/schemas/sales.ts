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

export const createSaleSchema = z.unknown().transform((raw,ctx)=>{
  const scheduled=findScheduledServiceInput(raw)
  if(scheduled){
    ctx.issues.push({code:'custom',path:scheduled.path,message:DELIVERY_SCHEDULING_MESSAGE,
      params:{code:DELIVERY_SCHEDULING_REFUSAL_CODE},input:undefined})
    return z.NEVER
  }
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
  if (raw && typeof raw==='object' && 'expectedUpdatedAt' in raw && sale.data.restaurantOrderId && !sale.data.isReturn) {
    const parsed=restaurantEvidence.safeParse(raw)
    if(!parsed.success) {
      for (const issue of parsed.error.issues) ctx.issues.push({...issue,input:undefined})
      return z.NEVER
    }
    restaurant=parsed.data
  }
  const { attemptKey, ...legacySale } = sale.data
  return {...legacySale, ...(!restaurant?.restaurantBillPartId && attemptKey && {attemptKey}), ...(restaurant && {restaurant}), ...(uom && { uom })}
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
