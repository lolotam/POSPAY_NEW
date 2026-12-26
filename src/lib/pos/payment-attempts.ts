import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { posPaymentAttempts, restaurantOrders, sales } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency'
import { compareMoneyExact, subMoney } from '@/lib/money'
import { exactDecimalToString, parseConversionFactor, parseExactDecimal } from '@/lib/uom/decimal'
import { uomError } from '@/lib/uom/errors'
import { parseQuantity } from '@/lib/uom/quantity'
import { hasOwnKey, isValidUuid, UOM_METADATA_KEYS } from '@/lib/uom/snapshot'
import { sameUnitCheckoutBinding, unitCheckoutBinding, type UnitCheckoutBinding } from './checkout-intent'
import { physical, protectionFields, terminalState, type Evidence, type Resolution } from './terminal-attempt-core'

export const posSaleProtection = z.object({
  ...protectionFields, operation: z.literal('pos_sale'), posOpeningEntryId: z.string().uuid(),
}).strict()

export type AttemptResults = {
  evidence?: Record<number, Evidence>
  commands?: Record<number, string>
  resolution?: Resolution
  /**
   * True when the snapshot of the terms could no longer be sold when the
   * manager verified the approval. The attempt stays open in `review` and only
   * `review_required` and `verified_compensated` remain: the snapshot is never
   * sold a second time.
   */
  saleRefused?: boolean
}

type AttemptRow = typeof posPaymentAttempts.$inferSelect

/** The leg that puts the sale on the account of the customer: it is not a money tender. */
const ON_ACCOUNT_LEG = 'credit'

export const OPEN_PAYMENT_ATTEMPT_STATES = ['pending', 'review', 'approved']
export const openPaymentAttempt = (state: string) => OPEN_PAYMENT_ATTEMPT_STATES.includes(state)

export async function assertNoDeliveryAttempt(
  db: TenantDb,
  order: Pick<typeof restaurantOrders.$inferSelect, 'tenantId' | 'branchId' | 'id' | 'orderType'>,
  settling?: string,
) {
  if (order.orderType !== 'delivery') return
  const a = posPaymentAttempts
  // The order lock serializes initiation and edits. Checkout locks its
  // attempt before the order, so this read must never lock the attempt.
  const [pending] = await db.select({ id: a.id }).from(a).where(and(
    eq(a.tenantId, order.tenantId), eq(a.branchId, order.branchId),
    inArray(a.state, OPEN_PAYMENT_ATTEMPT_STATES),
    or(
      eq(a.restaurantOrderId, order.id),
      and(isNull(a.restaurantOrderId), sql`lower(${a.terms} #>> '{sale,restaurantOrderId}') = lower(${order.id})`),
    ),
    settling ? sql`${a.attemptKey} <> ${settling}` : undefined,
  )).limit(1)
  if (pending) refuseAttempt('PAYMENT_VERIFICATION_PENDING', 409)
}

export function attemptWhere(tenantId: string, attemptKey: string) {
  return and(eq(posPaymentAttempts.tenantId, tenantId), eq(posPaymentAttempts.attemptKey, attemptKey))
}

export function refuseAttempt(code: string, status = 400, message?: string): never {
  throw new AbortWrite(NextResponse.json({ error: message ?? code, code }, { status }))
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Refuse terminal initiation for an unconfirmed delivery (spec FR-023,
 * FR-025; plan §9.2; T049). The attempt names the restaurant order in its
 * `restaurantOrderId` column and, for legacy attempts that carried no column
 * value, in the `sale` snapshot of its terms; both are honored here. A
 * delivery draft has no accepted charge, so no provider charge may start
 * against it. The sale route rechecks the same rule inside its own
 * transaction before any invoice is written.
 */
export async function assertProtectedDeliveryPaymentAllowed(
  db: TenantDb,
  tenantId: string,
  terms: {
    restaurantOrderId?: string | undefined
    restaurantOrderVersion?: string | undefined
    sale?: Record<string, unknown> | undefined
  },
  branchId: string,
): Promise<void> {
  const sale = terms.sale && typeof terms.sale === 'object' && !Array.isArray(terms.sale)
    ? terms.sale
    : undefined
  const orderId = terms.restaurantOrderId ?? sale?.restaurantOrderId
  if (orderId == null && sale?.orderType !== 'delivery') return
  if (typeof orderId !== 'string' || !UUID_PATTERN.test(orderId)) refuseAttempt('POS_ATTEMPT_TERMS')
  const [order] = await db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.branchId, branchId),
    eq(restaurantOrders.id, orderId),
  )).for('update')
  if (!order) refuseAttempt('POS_ATTEMPT_TERMS', 404)
  if (order.orderType !== 'delivery') {
    if (sale?.orderType === 'delivery') refuseAttempt('POS_ATTEMPT_TERMS', 409)
    return
  }
  if (order.pendingOfflineActionId) refuseAttempt('PAYMENT_VERIFICATION_PENDING', 409)
  if (sale?.expectedUpdatedAt != null && typeof sale.expectedUpdatedAt !== 'string') {
    refuseAttempt('POS_ATTEMPT_TERMS', 409)
  }
  const expectedVersion = terms.restaurantOrderVersion ??
    (typeof sale?.expectedUpdatedAt === 'string' ? sale.expectedUpdatedAt : undefined)
  if (order.splitMode || order.saleId || !['open', 'closed'].includes(order.status) ||
      (expectedVersion != null && Date.parse(expectedVersion) !== order.updatedAt.getTime())) {
    refuseAttempt('POS_ATTEMPT_TERMS', 409)
  }
  const [invoice] = await db.select({ id: sales.id }).from(sales).where(and(
    eq(sales.tenantId, tenantId), eq(sales.branchId, branchId),
    eq(sales.restaurantOrderId, orderId), sql`${sales.status} <> 'void'`,
  )).limit(1)
  if (invoice) refuseAttempt('POS_ATTEMPT_TERMS', 409)
  await assertNoDeliveryAttempt(db, order)
  if (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified') {
    refuseAttempt('DELIVERY_NOT_CONFIRMED', 409, 'Delivery not confirmed')
  }
}

export function paymentAttemptView(row: AttemptRow, canResolve: boolean) {
  return {
    attemptKey: row.attemptKey,
    attemptRevision: row.version,
    state: row.state,
    terms: row.terms as z.infer<typeof posSaleProtection>,
    results: (row.results as AttemptResults).evidence ?? {},
    saleId: row.saleId,
    ...(row.restaurantOrderId ? { restaurantOrderId: row.restaurantOrderId } : {}),
    canResolve,
  }
}

/**
 * Checks that the sale the client sends is the sale the attempt protected.
 *
 * The reference of the terminal is the evidence of the attempt: the
 * reference the cashier typed in the payment modal is never compared with
 * it, and the payment row of the sale carries the reference of the terminal
 * (the receipt of the terminal is the proof of the payment, not the text of
 * the cashier).
 *
 * The legs of the sale are the legs of the terms, in the same order, and each
 * terminal leg keeps its own terminal and its own business date: a sale may
 * be paid on two terminals.
 *
 * Station 6.1 (018 T091): a unit-aware attempt is settled only by the sale of the units it
 * protected. The caller names the units of the sale it is about to write (`unitBinding`, or
 * the request of the sale in `saleSnapshot`) and they are compared with the units of the
 * snapshot the attempt protected. A caller that names neither is checked as before: the
 * money of the sale against the money of the terms.
 */
export function verifyPaymentAttempt(row: AttemptRow, sale: {
  /** The full invoice total of the sale, before the deposit is applied. */
  total: string
  /** The deposit of the appointment that the sale applies. */
  depositApplied: string
  credit: string
  currency: string
  points: number
  /** Station 5.2: the accepted restaurant bill the sale settles. */
  orderId?: string
  serviceAmount?: string
  serviceBase?: string
  serviceRateBps?: number
  servicePolicyRevision?: string
  serviceRemovalId?: string
  legs: readonly { method: string; amount: string | number; giftCardId?: string | null; reference?: string | null }[]
  /** The units of the sale as the caller read them (`unitCheckoutBinding` of its request). */
  unitBinding?: UnitCheckoutBinding | null
  /** The request of the sale; its units are read here when `unitBinding` is not given. */
  saleSnapshot?: unknown
}) {
  // The identity of the units is compared before the money: a sale that swapped the unit of
  // a line, bumped its version or changed the reading of its scale at the same total is not
  // the sale the terminal was charged for.
  if (sale.unitBinding !== undefined || sale.saleSnapshot !== undefined) {
    const settled = sale.unitBinding !== undefined ? sale.unitBinding : unitCheckoutBinding(sale.saleSnapshot)
    if (!sameUnitCheckoutBinding(unitBindingOfAttempt(row), settled)) refuseAttempt('POS_ATTEMPT_TERMS', 409)
  }
  const { terms, results } = paymentAttemptView(row, false)
  const expectedOrderId = (row.restaurantOrderId ?? terms.restaurantOrderId)?.toLowerCase()
  // The attempt protects the money that is due after the deposit, and the
  // deposit of the sale is part of its terms: the invoice total of the sale
  // (validated apart by the route) is not the amount the terminal charged.
  const termsDeposit = terms.depositApplied ?? '0'
  const due = subMoney(sale.total, sale.depositApplied, sale.currency)
  if (sale.currency !== row.currency || compareMoneyExact(sale.depositApplied, termsDeposit) !== 0 ||
    compareMoneyExact(due, row.amount) !== 0 ||
    compareMoneyExact(sale.credit, terms.creditAmount) !== 0 || sale.points !== terms.loyaltyPointsRedeemed ||
    (expectedOrderId !== undefined && sale.orderId?.toLowerCase() !== expectedOrderId) ||
    (terms.serviceAmount !== undefined && (sale.serviceAmount === undefined ||
      compareMoneyExact(sale.serviceAmount, terms.serviceAmount) !== 0)) ||
    (terms.serviceBase !== undefined && (sale.serviceBase === undefined ||
      compareMoneyExact(sale.serviceBase, terms.serviceBase) !== 0)) ||
    (terms.serviceRateBps !== undefined && sale.serviceRateBps !== terms.serviceRateBps) ||
    (terms.servicePolicyRevision !== undefined && sale.servicePolicyRevision !== terms.servicePolicyRevision) ||
    (terms.serviceRemovalId !== undefined && sale.serviceRemovalId !== terms.serviceRemovalId) ||
    sale.legs.length !== terms.payments.length || terminalState(terms.payments, results, row.currency) !== 'approved' ||
    sale.legs.some((leg, index) => {
      const expected = terms.payments[index]
      return leg.method !== expected.method || compareMoneyExact(String(leg.amount), expected.amount) !== 0 ||
        (leg.giftCardId ?? null) !== (expected.giftCardId ?? null)
    })) refuseAttempt('POS_ATTEMPT_TERMS', 409)
  // The answer is read by the index of the MONEY tender of the sale: the
  // rows of the sale are written from the money tenders of its plan, and a
  // leg that puts the sale on the account of the customer is not one of them.
  // The evidence stays on the index of the leg inside the terms, so a credit
  // leg before a terminal leg never shifts the terminal of the row that is
  // written (the payment row of the terminal would otherwise carry no
  // terminal and no reference, and a cash row would inherit the terminal of
  // the leg that follows the credit one).
  return terms.payments
    .map((leg, index) => ({ leg, index }))
    .filter(({ leg }) => leg.method !== ON_ACCOUNT_LEG)
    .map(({ leg, index }) => physical(leg) ? {
      reference: results[index]?.reference ?? null,
      terminalId: leg.terminalId,
      terminalBusinessDate: leg.businessDate,
    } : null)
}

// ==================== Unit-aware protected sales (station 6.1, 018 T091) ====================

/**
 * The keys of the snapshot of a protected sale that name its units.
 *
 * The general preprocessing of `validateBody` removes null values and empty strings. On
 * these keys that would make an explicit invalid unit (`itemUnitId: ''`) indistinguishable
 * from an omitted one, so they are kept as the client sent them and read by
 * {@link validateProtectedSaleUomSnapshot}.
 */
export const PROTECTED_SALE_PRESERVE_FIELDS: readonly string[] = [...UOM_METADATA_KEYS, 'uomContractVersion']

/** The keys of a cart line the server owns: a client reads them and never sends them. */
const PROTECTED_SALE_SERVER_OWNED_LINE_KEYS = [
  'unitCode', 'baseUnitCode', 'quantityIncrement', 'pricingBaseAmount',
] as const

/** A commercial amount or quantity of a unit-aware sale: plain decimal text with at most twelve decimals. */
const COMMERCIAL_DECIMAL_TEXT = /^-?\d+(?:\.\d{1,12})?$/
/** A zero that carries a minus sign: it is the same amount as one without it. */
const NEGATIVE_ZERO_TEXT = /^-0+(?:\.0+)?$/
/** A commercial quantity of a unit-aware sale keeps a fourth decimal ('0.0025'). */
const COMMERCIAL_QUANTITY_MAX_DECIMALS = 4
/** The longest code of the unit of a scale reading. */
const MAX_MEASUREMENT_UNIT_CODE_LENGTH = 50

/** The stable codes the snapshot of a protected sale is refused with (station 6.1, plan 018 section 4.3). */
type ProtectedSaleRefusalCode =
  | 'UOM_SNAPSHOT_INVALID'
  | 'UOM_REFERENCE_INVALID'
  | 'UOM_UNIT_REQUIRED'
  | 'UOM_MEASUREMENT_INVALID'
  | 'UOM_QTY_INVALID'
  | 'UOM_PRICE_INVALID'
  | 'UOM_TOTAL_MISMATCH'

/** A cart line of the snapshot as it was sent; null when the entry is not an object. */
type ProtectedSaleLine = Record<string, unknown> | null

/** True when the value is an object that is not an array. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True when the object carries the key with a defined value: an explicit null is carried, an omitted key is not. */
function hasDefinedKey(record: Record<string, unknown>, key: string): boolean {
  return hasOwnKey(record, key) && record[key] !== undefined
}

/** True when an amount is sent: an omitted key and a null are not. */
function isSentAmount(value: unknown): boolean {
  return value !== undefined && value !== null
}

/** Refuses the snapshot with a stable code of station 6.1; the sentence of the code is the answer. */
function refuseProtectedSale(code: ProtectedSaleRefusalCode, message?: string): never {
  refuseAttempt(code, 400, uomError(code, message).message)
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

/**
 * A commercial amount or quantity as exact decimal text, or null when it is not one.
 *
 * Exponent notation ('1e-4'), a blank, 'NaN' and 'Infinity' are refused. A number is read
 * through the text the runtime gives it, so a number the runtime writes as an exponent, and
 * the noise of a float beyond the twelfth decimal, are refused too. A zero never keeps its
 * minus sign.
 */
function commercialDecimalText(value: unknown): string | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : null
  if (text === null) return null
  const plain = NEGATIVE_ZERO_TEXT.test(text) ? text.slice(1) : text
  return COMMERCIAL_DECIMAL_TEXT.test(plain) ? plain : null
}

/** An amount or a quantity of the sale: exact decimal text, and not negative when the sale is not a return. */
function readDecimal(value: unknown, nonNegative: boolean): string | null {
  const text = commercialDecimalText(value)
  return text === null || (nonNegative && text.startsWith('-')) ? null : text
}

/** The digits a plain decimal text carries after its point. */
function fractionalDigits(text: string): number {
  const point = text.indexOf('.')
  return point === -1 ? 0 : text.length - point - 1
}

/** The commercial quantity of a line as its shortest exact text, or null when it is zero or carries a sign the sale does not allow. */
function readCommercialQuantity(quantityText: string, isReturn: boolean): string | null {
  try {
    return exactDecimalToString(parseQuantity(quantityText, { allowNegative: isReturn, allowZero: false }))
  } catch {
    return null
  }
}

/** True when the request carries the marker of the contract or the metadata of a unit, at its root or on a cart line. */
function carriesUnitMetadata(sale: Record<string, unknown>): boolean {
  if (hasDefinedKey(sale, 'uomContractVersion') || UOM_METADATA_KEYS.some((key) => hasDefinedKey(sale, key))) {
    return true
  }
  const cartItems: unknown[] = Array.isArray(sale.cartItems) ? sale.cartItems : []
  return cartItems.some((line) => isPlainRecord(line)
    && (hasDefinedKey(line, 'uomContractVersion') || UOM_METADATA_KEYS.some((key) => hasDefinedKey(line, key))))
}

/**
 * Validates the unit contract of the snapshot of a protected sale (station 6.1, plan 018
 * section 4.3) BEFORE the terminal is charged for it.
 *
 * The sale of an attempt the manager verifies as approved is created from this snapshot. The
 * rules below are those the sale route reads for the same fields before its locks, with the
 * same stable code, so the terminal is never charged for a sale the server refuses for one of
 * them. A snapshot that breaks several rules is refused for the first one in the order below.
 *
 * - A snapshot that is absent, that is not an object, or that carries neither the marker of
 *   the contract nor the metadata of a unit is a legacy request: nothing is read and nothing
 *   is refused.
 * - Only an absent marker and the integer 1 are accepted. A `uomContractVersion` that is
 *   null, a string, another number or a float is `UOM_SNAPSHOT_INVALID`, and so is a marker
 *   on a cart line.
 * - A unit is named on a cart line, never on the request: `itemUnitId` at the root is
 *   `UOM_REFERENCE_INVALID`, other metadata at the root is `UOM_SNAPSHOT_INVALID`.
 * - Without the marker, an explicit mapping that cannot be used is `UOM_REFERENCE_INVALID`
 *   first, across the whole cart (US8.AC-8); every other piece of metadata on a line is
 *   `UOM_SNAPSHOT_INVALID`.
 * - With the marker, the cart is not empty, the server-owned fields are not sent, every
 *   line that names a catalogue item names its unit (`UOM_UNIT_REQUIRED`,
 *   `UOM_REFERENCE_INVALID`) and its version, a measurement comes with its unit and makes
 *   the line one commercial unit (`UOM_MEASUREMENT_INVALID`). The amounts are exact
 *   decimal text in the direction of the sale: the unit price of every line and the
 *   subtotal and the total of the sale are required, so they must be present; the discount
 *   and the tax of the sale, the discount, the tax (`taxAmount`) and the total of a line,
 *   the amount paid, the credit amount and the refund amount are optional and are
 *   validated when they are sent (`UOM_QTY_INVALID` for the quantity, `UOM_PRICE_INVALID`
 *   for the unit price and the discount of a line, `UOM_TOTAL_MISMATCH` for every other
 *   amount).
 *
 * Which records exist, which mappings are authorised and whether the assertions agree with
 * the configuration are verified by the sale route under its locks: nothing is read from the
 * database here.
 *
 * @throws The `AbortWrite` of `refuseAttempt` (400) with the stable code of the refusal
 */
export function validateProtectedSaleUomSnapshot(rawSale: unknown): void {
  const sale = isPlainRecord(rawSale) ? rawSale : null
  if (!sale || !carriesUnitMetadata(sale)) return

  if (hasDefinedKey(sale, 'uomContractVersion') && sale.uomContractVersion !== 1) {
    refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1')
  }
  const cartItems: unknown[] = Array.isArray(sale.cartItems) ? sale.cartItems : []
  const lines: ProtectedSaleLine[] = cartItems.map((line) => (isPlainRecord(line) ? line : null))
  for (const line of lines) {
    if (line && hasDefinedKey(line, 'uomContractVersion')) {
      refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'uomContractVersion must be sent at the request root only')
    }
  }
  if (hasDefinedKey(sale, 'itemUnitId')) {
    refuseProtectedSale('UOM_REFERENCE_INVALID', 'itemUnitId belongs to a cart line, not to the request')
  }
  if (UOM_METADATA_KEYS.some((key) => hasDefinedKey(sale, key))) {
    refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'Unit metadata belongs to a cart line, not to the request')
  }
  if (sale.uomContractVersion !== 1) {
    validateUnversionedSnapshot(lines)
    return
  }
  validateVersionedSnapshot(sale, lines)
}

/**
 * The lines of a request that carries unit metadata without the marker of the contract: it
 * is not a legacy request. A reference that cannot be used is checked across the whole
 * request before every other refusal: it is never hidden by metadata (US8.AC-8).
 */
function validateUnversionedSnapshot(lines: ProtectedSaleLine[]): void {
  for (const line of lines) {
    if (line && hasDefinedKey(line, 'itemUnitId') && !isValidUuid(line.itemUnitId)) {
      refuseProtectedSale('UOM_REFERENCE_INVALID', 'The selected unit mapping is not a valid identifier')
    }
  }
  for (const line of lines) {
    if (line && UOM_METADATA_KEYS.some((key) => hasDefinedKey(line, key))) {
      refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'Unit metadata requires uomContractVersion: 1 at the request root')
    }
  }
}

/** The lines and the totals of a request that carries the marker of the contract (the integer 1). */
function validateVersionedSnapshot(sale: Record<string, unknown>, lines: ProtectedSaleLine[]): void {
  if (lines.length === 0) {
    refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'A unit-aware sale requires at least one cart line')
  }
  const cartLines: Record<string, unknown>[] = []
  // The server-owned fields are refused across the whole cart before a line is read.
  for (const line of lines) {
    if (!line) {
      refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'Every cart line of a unit-aware sale must be an object')
    }
    for (const field of PROTECTED_SALE_SERVER_OWNED_LINE_KEYS) {
      if (hasDefinedKey(line, field)) {
        refuseProtectedSale('UOM_SNAPSHOT_INVALID', `${field} is decided by the server and may not be sent`)
      }
    }
    cartLines.push(line)
  }
  const isReturn = sale.isReturn === true
  for (const line of cartLines) validateVersionedLine(line, isReturn)

  // The totals of the sale are money in the direction of the sale too.
  if (readDecimal(sale.subtotal, !isReturn) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The subtotal must be an exact decimal text' + (isReturn ? '' : ' and not negative'))
  }
  if (readDecimal(sale.total, !isReturn) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The total must be an exact decimal text' + (isReturn ? '' : ' and not negative'))
  }
  if (isSentAmount(sale.discount) && readDecimal(sale.discount, true) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The discount must be an exact decimal text and not negative')
  }
  if (isSentAmount(sale.tax) && readDecimal(sale.tax, true) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The tax must be an exact decimal text and not negative')
  }
  if (isSentAmount(sale.amountPaid) && readDecimal(sale.amountPaid, true) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The amount paid must be an exact decimal text and not negative')
  }
  if (isSentAmount(sale.creditAmount) && readDecimal(sale.creditAmount, true) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The credit amount must be an exact decimal text and not negative')
  }
  if (isSentAmount(sale.refundAmount) && readDecimal(sale.refundAmount, true) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The refund amount must be an exact decimal text and not negative')
  }
}

/**
 * One cart line of a versioned snapshot. `isReturn` is the direction of the sale: the
 * amounts of a return may be negative and its lines name the line of the original sale
 * instead of the version of a current selection.
 */
function validateVersionedLine(line: Record<string, unknown>, isReturn: boolean): void {
  // Every line of a catalogue item names the unit it is sold in, the base unit included. A
  // reference that cannot be used is refused before a missing one.
  const hasUnit = hasDefinedKey(line, 'itemUnitId')
  if (hasUnit && !isValidUuid(line.itemUnitId)) {
    refuseProtectedSale('UOM_REFERENCE_INVALID', 'The selected unit mapping is not a valid identifier')
  }
  if (isValidUuid(line.itemId) && !hasUnit) {
    refuseProtectedSale('UOM_UNIT_REQUIRED', 'Every line of a unit-aware sale requires the unit it is sold in')
  }

  // The version is that of a current selection. The line of an original sale that a return
  // gives back is the exception, and only when the line names that line.
  if (hasDefinedKey(line, 'unitVersion')) {
    const asserted = line.unitVersion
    if (typeof asserted !== 'number' || !Number.isInteger(asserted) || asserted <= 0) {
      refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'unitVersion must be a positive integer')
    }
  } else if (hasUnit && !(isReturn && isValidUuid(line.originalSaleItemId))) {
    refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'A selected unit requires its unitVersion')
  }

  // The factor and the base quantity are assertions only: whether they are the factor and
  // the quantity of the line is verified by the sale route under its locks.
  if (hasDefinedKey(line, 'conversionFactor')) {
    const asserted = line.conversionFactor
    if (typeof asserted !== 'string' || asserted.trim() === '' || !isReadable(() => parseConversionFactor(asserted))) {
      refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'conversionFactor must be a positive exact decimal text')
    }
  }
  if (hasDefinedKey(line, 'baseQuantity')) {
    const asserted = line.baseQuantity
    if (typeof asserted !== 'string' || asserted.trim() === ''
      || !isReadable(() => parseExactDecimal(asserted, { allowNegative: isReturn, allowZero: false, maxIntegerDigits: 12, maxScale: 6 }))) {
      refuseProtectedSale('UOM_SNAPSHOT_INVALID', 'baseQuantity must be an exact decimal text')
    }
  }

  // A measurement comes with the unit of the scale.
  const hasMeasurement = hasDefinedKey(line, 'measuredQuantity')
  const hasMeasurementUnit = hasDefinedKey(line, 'measurementUnitCode')
  if (hasMeasurement !== hasMeasurementUnit) {
    refuseProtectedSale('UOM_MEASUREMENT_INVALID', 'A measured line carries the reading of the scale and its unit together')
  }
  if (hasMeasurement) {
    const reading = line.measuredQuantity
    const unitCode = typeof line.measurementUnitCode === 'string' ? line.measurementUnitCode.trim() : ''
    const readable = typeof reading === 'string' && reading.trim() !== ''
      && isReadable(() => parseQuantity(reading, { allowNegative: false, allowZero: false }))
      && unitCode.length >= 1 && unitCode.length <= MAX_MEASUREMENT_UNIT_CODE_LENGTH
    if (!readable) {
      refuseProtectedSale('UOM_MEASUREMENT_INVALID', 'The scale measurement is missing or invalid')
    }
  }

  // The commercial quantity: exact decimal text with at most four decimals, not zero, and
  // not negative unless the sale is a return.
  const quantityText = readDecimal(line.quantity, false)
  if (quantityText === null || fractionalDigits(quantityText) > COMMERCIAL_QUANTITY_MAX_DECIMALS) {
    refuseProtectedSale('UOM_QTY_INVALID', 'The quantity must be an exact decimal with at most four decimals')
  }
  const quantity = readCommercialQuantity(quantityText, isReturn)
  if (quantity === null) {
    refuseProtectedSale('UOM_QTY_INVALID', 'The quantity is zero or carries a sign the sale does not allow')
  }
  // A measured line keeps the convention of the legacy register: it is one commercial unit,
  // charged by its reading.
  if (hasMeasurement && quantity !== (isReturn ? '-1' : '1')) {
    refuseProtectedSale('UOM_MEASUREMENT_INVALID', 'A measured line is one commercial unit')
  }

  // The amounts of the line are money in the direction of the sale.
  if (readDecimal(line.unitPrice, !isReturn) === null) {
    refuseProtectedSale('UOM_PRICE_INVALID', 'The unit price must be an exact decimal text' + (isReturn ? '' : ' and not negative'))
  }
  if (isSentAmount(line.discount) && readDecimal(line.discount, true) === null) {
    refuseProtectedSale('UOM_PRICE_INVALID', 'The discount of the line must be an exact decimal text and not negative')
  }
  if (isSentAmount(line.taxAmount) && readDecimal(line.taxAmount, true) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The tax of the line must be an exact decimal text and not negative')
  }
  if (isSentAmount(line.total) && readDecimal(line.total, !isReturn) === null) {
    refuseProtectedSale('UOM_TOTAL_MISMATCH', 'The total of the line must be an exact decimal text' + (isReturn ? '' : ' and not negative'))
  }
}

/**
 * The raw body of a command of an attempt, before anything is stripped or coerced.
 *
 * Only the protection of a sale is read, and only the snapshot of the sale: the unit
 * contract of the snapshot is validated here so that a refusal keeps its stable code. A
 * refusal is the response of the attempt; everything else is left to the schema.
 */
export function checkRawPaymentAttemptBody(rawBody: unknown): NextResponse | null {
  if (!isPlainRecord(rawBody) || rawBody.action !== 'protect_payment' || !isPlainRecord(rawBody.sale)) return null
  try {
    validateProtectedSaleUomSnapshot(rawBody.sale)
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    throw error
  }
  return null
}

/** The options of `validateBody` for the commands of an attempt: the unit keys of the snapshot are kept and read first. */
export const paymentAttemptBodyOptions: {
  preserveIdentifierFields: readonly string[]
  checkRaw: (body: unknown) => NextResponse | null
} = { preserveIdentifierFields: PROTECTED_SALE_PRESERVE_FIELDS, checkRaw: checkRawPaymentAttemptBody }

/**
 * The unit identity of the snapshot of a protected sale, as the attempt stored it: `null`
 * for a legacy snapshot and for an attempt that carries no snapshot.
 */
export function unitBindingOfAttempt(row: Pick<AttemptRow, 'terms'>): UnitCheckoutBinding | null {
  return unitCheckoutBinding((row.terms as { sale?: unknown } | null)?.sale)
}
