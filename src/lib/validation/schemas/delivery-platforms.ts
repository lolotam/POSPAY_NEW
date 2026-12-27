import { z } from 'zod'
import { dateStringSchema, uuidSchema } from './common'
import {
  MoneyRangeError,
  MoneyScaleError,
  currencyDecimals,
  isSupportedCurrency,
  normalizeMoneyScale,
  toDbAmount,
} from '@/lib/money'

// ==================== DELIVERY PLATFORMS (STATION 5.8, 023) ====================
//
// The request vocabulary of the restaurant delivery platforms: the refusal
// codes of the station, the pure readers of its text, rate and money fields,
// and the schemas of its writes. Nothing here reaches a database, a session or
// a server module, so a schema can be read where the cart itself is.

/** The way a platform order reaches the restaurant. Phase 1 has one way. */
export const DELIVERY_PLATFORM_ORIGINS = ['manual'] as const
export type DeliveryPlatformOrigin = (typeof DELIVERY_PLATFORM_ORIGINS)[number]

/** Where the returned units of a platform invoice go. */
export const DELIVERY_PLATFORM_DISPOSITIONS = ['waste', 'restock'] as const
export type DeliveryPlatformDispositionKind = (typeof DELIVERY_PLATFORM_DISPOSITIONS)[number]

/** The longest name of a platform, in characters. */
export const PLATFORM_NAME_MAX_LENGTH = 120
/** The longest external reference of a platform order, in characters. */
export const PLATFORM_REFERENCE_MAX_LENGTH = 160
/** The longest reason of a platform refund or void, in characters. It is the limit the statement table keeps on the trimmed reason. */
export const PLATFORM_REASON_MAX_LENGTH = 1000
/** The smallest commission of a branch, in basis points (zero percent). */
export const PLATFORM_COMMISSION_MIN_BPS = 0
/** The largest commission of a branch, in basis points (one hundred percent). */
export const PLATFORM_COMMISSION_MAX_BPS = 10000

// ==================== REFUSALS ====================

/**
 * Every refusal code of the station.
 *
 * The list follows the refusal table of the specification: the codes of a
 * malformed request (400), of a missing authority (403), of a row that is not
 * there (404) and of a state the write cannot run in (409).
 */
export const DELIVERY_PLATFORM_REFUSAL_CODES = [
  'PLATFORM_INELIGIBLE',
  'PLATFORM_RATE_INVALID',
  'PLATFORM_REFERENCE_REQUIRED',
  'PLATFORM_REFERENCE_INVALID',
  'PLATFORM_ORIGIN_INVALID',
  'PLATFORM_ITEM_REQUIRED',
  'PLATFORM_AMOUNT_INVALID',
  'PLATFORM_CHARGE_NOT_ALLOWED',
  'PLATFORM_TENDER_NOT_ALLOWED',
  'PLATFORM_PAYMENT_INELIGIBLE',
  'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED',
  'PLATFORM_REFUND_METHOD_NOT_ALLOWED',
  'PLATFORM_REFUND_CONFIRMATION_REQUIRED',
  'PLATFORM_REASON_REQUIRED',
  'PLATFORM_DISPOSITION_REQUIRED',
  'PLATFORM_SETTINGS_FORBIDDEN',
  'PLATFORM_ORDER_FORBIDDEN',
  'PLATFORM_PRICE_OVERRIDE_FORBIDDEN',
  'PLATFORM_DISCOUNT_FORBIDDEN',
  'PLATFORM_SETTLEMENT_FORBIDDEN',
  'PLATFORM_KITCHEN_FORBIDDEN',
  'PLATFORM_CANCELLATION_FORBIDDEN',
  'PLATFORM_REFUND_FORBIDDEN',
  'PLATFORM_VOID_FORBIDDEN',
  'PLATFORM_REPORT_FORBIDDEN',
  'PLATFORM_NOT_FOUND',
  'PLATFORM_ALREADY_EXISTS',
  'PLATFORM_INACTIVE',
  'PLATFORM_ORDER_DUPLICATE',
  'PLATFORM_IDENTITY_LOCKED',
  'PLATFORM_TOTAL_MISMATCH',
  'PLATFORM_SPLIT_NOT_ALLOWED',
  'PLATFORM_DISPATCH_NOT_APPLICABLE',
  'PLATFORM_ALREADY_SETTLED',
  'PLATFORM_REFUND_EXCEEDED',
  'PLATFORM_ONLINE_REQUIRED',
] as const

export type DeliveryPlatformRefusalCode = (typeof DELIVERY_PLATFORM_REFUSAL_CODES)[number]

/** The status each refusal code of the station answers with. */
export const DELIVERY_PLATFORM_REFUSAL_STATUS: Record<DeliveryPlatformRefusalCode, number> = {
  PLATFORM_INELIGIBLE: 400,
  PLATFORM_RATE_INVALID: 400,
  PLATFORM_REFERENCE_REQUIRED: 400,
  PLATFORM_REFERENCE_INVALID: 400,
  PLATFORM_ORIGIN_INVALID: 400,
  PLATFORM_ITEM_REQUIRED: 400,
  PLATFORM_AMOUNT_INVALID: 400,
  PLATFORM_CHARGE_NOT_ALLOWED: 400,
  PLATFORM_TENDER_NOT_ALLOWED: 400,
  PLATFORM_PAYMENT_INELIGIBLE: 400,
  PLATFORM_COLLECTION_CONFIRMATION_REQUIRED: 400,
  PLATFORM_REFUND_METHOD_NOT_ALLOWED: 400,
  PLATFORM_REFUND_CONFIRMATION_REQUIRED: 400,
  PLATFORM_REASON_REQUIRED: 400,
  PLATFORM_DISPOSITION_REQUIRED: 400,
  PLATFORM_SETTINGS_FORBIDDEN: 403,
  PLATFORM_ORDER_FORBIDDEN: 403,
  PLATFORM_PRICE_OVERRIDE_FORBIDDEN: 403,
  PLATFORM_DISCOUNT_FORBIDDEN: 403,
  PLATFORM_SETTLEMENT_FORBIDDEN: 403,
  PLATFORM_KITCHEN_FORBIDDEN: 403,
  PLATFORM_CANCELLATION_FORBIDDEN: 403,
  PLATFORM_REFUND_FORBIDDEN: 403,
  PLATFORM_VOID_FORBIDDEN: 403,
  PLATFORM_REPORT_FORBIDDEN: 403,
  PLATFORM_NOT_FOUND: 404,
  PLATFORM_ALREADY_EXISTS: 409,
  PLATFORM_INACTIVE: 409,
  PLATFORM_ORDER_DUPLICATE: 409,
  PLATFORM_IDENTITY_LOCKED: 409,
  PLATFORM_TOTAL_MISMATCH: 409,
  PLATFORM_SPLIT_NOT_ALLOWED: 409,
  PLATFORM_DISPATCH_NOT_APPLICABLE: 409,
  PLATFORM_ALREADY_SETTLED: 409,
  PLATFORM_REFUND_EXCEEDED: 409,
  PLATFORM_ONLINE_REQUIRED: 409,
}

/** True when the text is one refusal code of the station. */
export function isDeliveryPlatformRefusalCode(code: string | null): code is DeliveryPlatformRefusalCode {
  return code !== null && (DELIVERY_PLATFORM_REFUSAL_CODES as readonly string[]).includes(code)
}

// ==================== PURE READERS ====================

/**
 * The answer of a reader of a platform field that refused its input.
 *
 * `code` is the refusal code of the station. It is absent when the field is
 * only malformed: an ordinary validation error answers that, the way it
 * answers any other malformed field of the request.
 */
export interface PlatformInputRefusal {
  ok: false
  status: number
  code?: DeliveryPlatformRefusalCode
  error: string
}

export type PlatformInputResult<T> = { ok: true; value: T } | PlatformInputRefusal

function refusePlatformInput(code: DeliveryPlatformRefusalCode): PlatformInputRefusal {
  return { ok: false, status: DELIVERY_PLATFORM_REFUSAL_STATUS[code], code, error: code }
}

function refuseMalformedInput(error: string): PlatformInputRefusal {
  return { ok: false, status: 400, error }
}

// The control characters of Unicode (Cc): a text field never carries one.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/
const COMMISSION_PERCENT_TEXT = /^(0|[1-9]\d{0,2})(?:\.(\d{1,2}))?$/
const EXACT_AMOUNT_TEXT = /^(0|[1-9]\d{0,10})(?:\.(\d{1,3}))?$/
/** The whole digits of the money columns of the station (numeric(14,3)). */
const MONEY_INTEGER_DIGITS = 11

/** The length of a text in characters, the way the database counts it. */
function characterLength(text: string): number {
  return Array.from(text).length
}

/**
 * Reads the name of a platform: the text without the spaces around it and with
 * one space between its words, and the key two names are compared by. The key
 * is the name with the width of its characters unified and no case.
 *
 * A missing name is malformed. So are a blank or too long name, and a name that
 * carries a control character: the character is read before the spaces are
 * collapsed, so a line break or a tab is never taken for the space between two
 * words. A malformed name has no code of the station.
 */
export function normalizePlatformName(
  input: unknown,
): { ok: true; name: string; nameKey: string } | PlatformInputRefusal {
  if (typeof input !== 'string') return refuseMalformedInput('A platform name is required')
  if (CONTROL_CHARACTER.test(input)) return refuseMalformedInput('Invalid platform name')
  const name = input.trim().replace(/\s+/g, ' ')
  if (name === '' || characterLength(name) > PLATFORM_NAME_MAX_LENGTH) {
    return refuseMalformedInput('Invalid platform name')
  }
  const nameKey = name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  return { ok: true, name, nameKey }
}

/**
 * Reads the external reference of a platform order: the text without the
 * spaces around it, with its case, leading zeros and punctuation kept.
 *
 * An absent or blank reference is required, and a reference that is not a
 * text, that carries a control character or that is too long is invalid.
 */
export function normalizePlatformReference(input: unknown): PlatformInputResult<string> {
  if (input === undefined || input === null) return refusePlatformInput('PLATFORM_REFERENCE_REQUIRED')
  if (typeof input !== 'string') return refusePlatformInput('PLATFORM_REFERENCE_INVALID')
  const reference = input.trim()
  if (reference === '') return refusePlatformInput('PLATFORM_REFERENCE_REQUIRED')
  if (CONTROL_CHARACTER.test(input) || characterLength(reference) > PLATFORM_REFERENCE_MAX_LENGTH) {
    return refusePlatformInput('PLATFORM_REFERENCE_INVALID')
  }
  return { ok: true, value: reference }
}

/**
 * Reads the commission of a branch from the percent the owner writes, and
 * answers it in basis points (22.50 percent is 2250) and as the text of the
 * percent with two decimals (2250 is `22.50`).
 *
 * The rate is exact decimal text with at most two decimals, from zero to one
 * hundred percent. Anything else is refused: a rate that is not a text or that
 * carries a control character, a negative rate, a rate above one hundred
 * percent, a third decimal, a number and exponent notation.
 */
export function parsePlatformCommissionPercent(
  input: unknown,
): { ok: true; commissionBps: number; commissionPercent: string } | PlatformInputRefusal {
  if (typeof input !== 'string' || CONTROL_CHARACTER.test(input)) {
    return refusePlatformInput('PLATFORM_RATE_INVALID')
  }
  const match = COMMISSION_PERCENT_TEXT.exec(input.trim())
  if (!match) return refusePlatformInput('PLATFORM_RATE_INVALID')
  const commissionBps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  if (commissionBps < PLATFORM_COMMISSION_MIN_BPS || commissionBps > PLATFORM_COMMISSION_MAX_BPS) {
    return refusePlatformInput('PLATFORM_RATE_INVALID')
  }
  const commissionPercent = `${Math.floor(commissionBps / 100)}.${String(commissionBps % 100).padStart(2, '0')}`
  return { ok: true, commissionBps, commissionPercent }
}

/**
 * True when the value is exact decimal text: no sign, no exponent, no leading
 * zero before the decimal point, and at most the three decimals the money
 * columns keep.
 */
export function isExactPlatformAmountText(input: unknown): input is string {
  return typeof input === 'string' && EXACT_AMOUNT_TEXT.test(input)
}

/** The exact decimal text of a non-negative amount as the numeric(12,3) columns keep it: three decimals. */
function quantityStorageText(text: string): string {
  const [whole = '', fraction = ''] = text.split('.')
  return `${whole}.${fraction.padEnd(3, '0')}`
}

/**
 * The quantity a refund puts back to stock, as exact decimal text: at most
 * nine whole digits and three decimals, the way the numeric(12,3) column keeps it.
 */
const EXACT_RESTOCK_QUANTITY_TEXT = /^(0|[1-9]\d{0,8})(?:\.(\d{1,3}))?$/
/**
 * The quantity a refund or a void sends to waste, as exact decimal text. It is
 * written to the numeric(12,3) column of a statement line and to the
 * numeric(12,4) column of the waste log, so it keeps at most eight whole digits
 * and three decimals.
 */
const EXACT_WASTE_QUANTITY_TEXT = /^(0|[1-9]\d{0,7})(?:\.(\d{1,3}))?$/

/** The quantity as the column keeps it, or null when it is not exact decimal text the column keeps. */
function readQuantity(input: unknown, exactText: RegExp): string | null {
  return typeof input === 'string' && exactText.test(input) ? quantityStorageText(input) : null
}

/**
 * Reads a money amount of the station from the exact decimal text the client
 * sent, and answers the text at the decimals of the currency: a KWD amount
 * keeps three and a SAR amount keeps two.
 *
 * The amount is not negative, has at most eleven whole digits, and carries at
 * most the decimals of the currency. A number, exponent notation, a sign and a
 * decimal beyond the currency are refused. The amount is never rounded: what
 * does not fit the column or the currency is invalid.
 */
export function parsePlatformMoneyAmount(input: unknown, currency: string): PlatformInputResult<string> {
  if (typeof currency !== 'string' || !isSupportedCurrency(currency)) {
    return refusePlatformInput('PLATFORM_AMOUNT_INVALID')
  }
  if (!isExactPlatformAmountText(input)) return refusePlatformInput('PLATFORM_AMOUNT_INVALID')
  const decimals = (EXACT_AMOUNT_TEXT.exec(input)?.[2] ?? '').length
  if (decimals > currencyDecimals(currency)) return refusePlatformInput('PLATFORM_AMOUNT_INVALID')
  try {
    // The range and scale check of the money column runs first: an amount that
    // does not fit is invalid, never rounded.
    toDbAmount(input, currency, MONEY_INTEGER_DIGITS)
    return { ok: true, value: normalizeMoneyScale(input, currency) }
  } catch (error) {
    if (error instanceof MoneyRangeError || error instanceof MoneyScaleError) {
      return refusePlatformInput('PLATFORM_AMOUNT_INVALID')
    }
    throw error
  }
}

/** Reads the way a platform order reached the restaurant. Phase 1 knows one way. */
export function validatePlatformOrigin(
  input: unknown,
): { ok: true; origin: DeliveryPlatformOrigin } | PlatformInputRefusal {
  if (input === 'manual') return { ok: true, origin: 'manual' }
  return refusePlatformInput('PLATFORM_ORIGIN_INVALID')
}

/**
 * Reads the reason of a platform refund or void: the text without the spaces
 * around it. An absent or blank reason is required; a reason that is not a
 * text or that is too long is malformed and has no code of the station.
 */
export function normalizePlatformReason(input: unknown): PlatformInputResult<string> {
  if (input === undefined || input === null) return refusePlatformInput('PLATFORM_REASON_REQUIRED')
  if (typeof input !== 'string') return refuseMalformedInput('Invalid reason')
  const reason = input.trim()
  if (reason === '') return refusePlatformInput('PLATFORM_REASON_REQUIRED')
  if (characterLength(reason) > PLATFORM_REASON_MAX_LENGTH) return refuseMalformedInput('Invalid reason')
  return { ok: true, value: reason }
}

// ==================== SCHEMAS ====================

/** The longest list of branch rows, and of disposition rows, of one request. */
const PLATFORM_ROW_LIMIT = 500

/** The context a schema refuses in: the payload of a transform or of a refinement. */
type PlatformIssueContext = z.RefinementCtx<unknown>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The first key of the object that the schema does not read. */
function foreignKeyOf(record: Record<string, unknown>, knownKeys: readonly string[]): string | undefined {
  return Object.keys(record).find((key) => !knownKeys.includes(key))
}

/** Refuses the request with a code of the station, in the shape of the unit refusals of a sale. */
function refusePlatformField(
  ctx: PlatformIssueContext,
  path: (string | number)[],
  code: DeliveryPlatformRefusalCode,
  message?: string,
): void {
  ctx.issues.push({ code: 'custom', path, message: message ?? code, params: { code }, input: undefined })
}

/** Refuses a field that is only malformed: an ordinary validation error, without a code. */
function refusePlatformShape(ctx: PlatformIssueContext, path: (string | number)[], message: string): void {
  ctx.issues.push({ code: 'custom', path, message, input: undefined })
}

/** Writes the refusal a pure reader answered, under the path of its field. */
function writePlatformInputRefusal(ctx: PlatformIssueContext, path: (string | number)[], refusal: PlatformInputRefusal): void {
  if (refusal.code) refusePlatformField(ctx, path, refusal.code, refusal.error)
  else refusePlatformShape(ctx, path, refusal.error)
}

/**
 * Reads one field with a schema of the station and keeps the issues it writes
 * under the path of the field. The answer is undefined when the field was
 * refused.
 */
function readPlatformField<S extends z.ZodType>(
  schema: S,
  input: unknown,
  ctx: PlatformIssueContext,
  path: (string | number)[],
): z.output<S> | undefined {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.issues.push({ ...issue, path: [...path, ...issue.path], input: undefined })
    }
    return undefined
  }
  return parsed.data
}

/**
 * Reads the list of branch rows of a platform. A row is refused under its own
 * path, and a branch that appears twice is refused. The answer is undefined
 * when the list or one of its rows was refused.
 */
function readPlatformBranchList<S extends z.ZodType<{ branchId: string }>>(
  input: unknown,
  ctx: PlatformIssueContext,
  rowSchema: S,
): z.output<S>[] | undefined {
  if (!Array.isArray(input) || input.length > PLATFORM_ROW_LIMIT) {
    refusePlatformShape(ctx, ['branches'], `branches must be a list of at most ${PLATFORM_ROW_LIMIT} branches`)
    return undefined
  }
  const rows: z.output<S>[] = []
  const seen = new Set<string>()
  for (const [index, row] of input.entries()) {
    const parsed = readPlatformField(rowSchema, row, ctx, ['branches', index])
    if (parsed === undefined) return undefined
    if (seen.has(parsed.branchId)) {
      refusePlatformShape(ctx, ['branches', index, 'branchId'], 'The branch appears twice')
      return undefined
    }
    seen.add(parsed.branchId)
    rows.push(parsed)
  }
  return rows
}

/** An id of the request, read back in lower case: the way the database keeps it. */
const lowercaseUuidInput = uuidSchema.toLowerCase()
const platformRevisionInput = z.union([
  z.number().int().positive(),
  z.string().regex(/^[1-9]\d{0,9}$/).transform(Number),
])

/** Where the returned units of one line of a platform invoice go. */
export type PlatformReturnDisposition =
  | { kind: 'waste' }
  | { kind: 'restock' }
  | { kind: 'split'; restockQuantity: string; wasteQuantity: string }

/**
 * The disposition of the returned units of a line: all to waste, all back to
 * stock, or a split between both. A split names its quantities as exact
 * decimal text, the way the numeric(12,3) columns keep them, and at least one
 * of them is not zero.
 *
 * Each quantity is read against the column it is written to, so a quantity
 * that does not fit is refused here, with the code of the station, and never
 * reaches the database where it would overflow: at most nine whole digits go
 * back to stock, and at most eight go to waste.
 */
export const platformReturnDispositionSchema = z.unknown().transform((raw, ctx): PlatformReturnDisposition => {
  if (raw === 'waste') return { kind: 'waste' }
  if (raw === 'restock') return { kind: 'restock' }
  if (!isRecord(raw)) {
    refusePlatformField(ctx, [], 'PLATFORM_DISPOSITION_REQUIRED', 'The disposition of the returned units is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, ['restockQuantity', 'wasteQuantity'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the disposition`)
    return z.NEVER
  }
  // A quantity that is not sent is zero: a split names the quantity it moves.
  // Each one is read against its own column.
  const restock = readQuantity(raw.restockQuantity ?? '0', EXACT_RESTOCK_QUANTITY_TEXT)
  const waste = readQuantity(raw.wasteQuantity ?? '0', EXACT_WASTE_QUANTITY_TEXT)
  if (restock === null || waste === null) {
    const key = restock === null ? 'restockQuantity' : 'wasteQuantity'
    refusePlatformField(ctx, [key], 'PLATFORM_AMOUNT_INVALID', `${key} must be exact decimal text and not negative`)
    return z.NEVER
  }
  if (restock === '0.000' && waste === '0.000') {
    refusePlatformField(ctx, [], 'PLATFORM_DISPOSITION_REQUIRED', 'The disposition of the returned units is required')
    return z.NEVER
  }
  return { kind: 'split', restockQuantity: restock, wasteQuantity: waste }
})

/** The identity of a platform order as the cashier submits it with a new order. */
export interface PlatformOrderIdentityInput {
  platformId: string
  platformReference: string
  origin: DeliveryPlatformOrigin
}

const PLATFORM_IDENTITY_KEYS = ['platformId', 'platformReference', 'externalReference', 'origin'] as const

/**
 * The identity of a platform order: the platform it comes from and the
 * reference the platform gave the order.
 *
 * The reference is read from `platformReference`. `externalReference` is the
 * other name the contract of the station uses for it: a request sends one of
 * the two, never both. The origin is the manual entry, the only one of phase
 * 1: it is read when it is sent, and another way is refused. Nothing else is
 * read: the name, the commission and the revision of the platform are saved
 * by the server when the order is accepted.
 */
export const platformOrderIdentityInputSchema = z.unknown().transform((raw, ctx): PlatformOrderIdentityInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'The platform identity of the order is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, PLATFORM_IDENTITY_KEYS)
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the platform identity`)
    return z.NEVER
  }
  const platformId = readPlatformField(lowercaseUuidInput, raw.platformId, ctx, ['platformId'])
  if (platformId === undefined) return z.NEVER
  if (raw.platformReference !== undefined && raw.externalReference !== undefined) {
    refusePlatformShape(ctx, ['externalReference'], 'Send platformReference or externalReference, never both')
    return z.NEVER
  }
  // A refusal names the key the request used for the reference.
  const referenceKey = raw.platformReference === undefined && raw.externalReference !== undefined ? 'externalReference' : 'platformReference'
  const reference = normalizePlatformReference(raw[referenceKey])
  if (!reference.ok) {
    writePlatformInputRefusal(ctx, [referenceKey], reference)
    return z.NEVER
  }
  const origin = raw.origin === undefined ? validatePlatformOrigin('manual') : validatePlatformOrigin(raw.origin)
  if (!origin.ok) {
    writePlatformInputRefusal(ctx, ['origin'], origin)
    return z.NEVER
  }
  return { platformId, platformReference: reference.value, origin: origin.origin }
})

/**
 * The confirmation of a platform collection: the cashier says the platform
 * confirmed the order. Nothing else is read, and `confirmed` is the literal
 * true: an omitted, false or otherwise shaped confirmation is refused.
 */
export const platformCollectionInputSchema = z.unknown().transform((raw, ctx) => {
  if (!isRecord(raw)) {
    refusePlatformField(ctx, [], 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, ['confirmed'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the platform collection`)
    return z.NEVER
  }
  if (raw.confirmed !== true) {
    refusePlatformField(ctx, ['confirmed'], 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED')
    return z.NEVER
  }
  return { confirmed: true as const }
})

/** The confirmation of a platform refund, and the reason it is recorded for. */
export interface PlatformRefundInput {
  confirmed: true
  reason: string
}

/**
 * The confirmation of a platform refund: the manager says the platform took
 * its money back, and says why. The confirmation is the literal true and the
 * reason is required text; nothing else is read.
 */
export const platformRefundInputSchema = z.unknown().transform((raw, ctx): PlatformRefundInput => {
  if (!isRecord(raw)) {
    refusePlatformField(ctx, [], 'PLATFORM_REFUND_CONFIRMATION_REQUIRED')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, ['confirmed', 'reason'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the platform refund`)
    return z.NEVER
  }
  if (raw.confirmed !== true) {
    refusePlatformField(ctx, ['confirmed'], 'PLATFORM_REFUND_CONFIRMATION_REQUIRED')
    return z.NEVER
  }
  const reason = normalizePlatformReason(raw.reason)
  if (!reason.ok) {
    writePlatformInputRefusal(ctx, ['reason'], reason)
    return z.NEVER
  }
  return { confirmed: true, reason: reason.value }
})

/** The disposition of the returned units of one line of the original invoice. */
export interface PlatformLineDispositionInput {
  originalSaleItemId: string
  disposition: PlatformReturnDisposition
}

const platformLineDispositionInputSchema = z.unknown().transform((raw, ctx): PlatformLineDispositionInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'A line disposition names the original sale item and its disposition')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, ['originalSaleItemId', 'disposition'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the line disposition`)
    return z.NEVER
  }
  const originalSaleItemId = lowercaseUuidInput.safeParse(raw.originalSaleItemId)
  if (!originalSaleItemId.success) {
    refusePlatformField(ctx, ['originalSaleItemId'], 'PLATFORM_DISPOSITION_REQUIRED',
      'A line disposition names the original sale item it returns')
    return z.NEVER
  }
  const disposition = readPlatformField(platformReturnDispositionSchema, raw.disposition, ctx, ['disposition'])
  if (disposition === undefined) return z.NEVER
  return { originalSaleItemId: originalSaleItemId.data, disposition }
})

/**
 * A void of a platform invoice: the confirmation that the invoice was
 * erroneous, the reason it is recorded for, and a destination for the returned
 * units of each physical line.
 */
export interface PlatformVoidInput {
  confirmed: true
  reason: string
  dispositions: PlatformLineDispositionInput[]
}

const PLATFORM_VOID_KEYS = ['confirmed', 'reason', 'dispositions'] as const

/**
 * The confirmation of the void of a platform invoice: the manager says the
 * invoice was erroneous, says why, and says where the returned units of each
 * physical line go. The confirmation is the literal true. The dispositions are
 * read when they are sent: whether the invoice has physical lines is known
 * only where the invoice is read.
 */
export const platformVoidInputSchema = z.unknown().transform((raw, ctx): PlatformVoidInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'The confirmation of the void is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, PLATFORM_VOID_KEYS)
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the void`)
    return z.NEVER
  }
  if (raw.confirmed !== true) {
    refusePlatformShape(ctx, ['confirmed'], 'Confirm that the platform invoice was erroneous')
    return z.NEVER
  }
  const reason = normalizePlatformReason(raw.reason)
  if (!reason.ok) {
    writePlatformInputRefusal(ctx, ['reason'], reason)
    return z.NEVER
  }
  const dispositions: PlatformLineDispositionInput[] = []
  if (raw.dispositions !== undefined) {
    if (!Array.isArray(raw.dispositions) || raw.dispositions.length > PLATFORM_ROW_LIMIT) {
      refusePlatformShape(ctx, ['dispositions'], `dispositions must be a list of at most ${PLATFORM_ROW_LIMIT} lines`)
      return z.NEVER
    }
    // A line of the original invoice is given one destination. The same line
    // under two is refused here, before the database is read.
    const seen = new Set<string>()
    for (const [index, row] of raw.dispositions.entries()) {
      const line = readPlatformField(platformLineDispositionInputSchema, row, ctx, ['dispositions', index])
      if (line === undefined) return z.NEVER
      if (seen.has(line.originalSaleItemId)) {
        refusePlatformShape(ctx, ['dispositions', index, 'originalSaleItemId'], 'The original sale item appears twice')
        return z.NEVER
      }
      seen.add(line.originalSaleItemId)
      dispositions.push(line)
    }
  }
  return { confirmed: true, reason: reason.value, dispositions }
})

/** The terms of a platform in one branch, as the owner submits them. */
export interface PlatformBranchConfigInput {
  branchId: string
  enabled: boolean
  commissionBps: number
}

const PLATFORM_BRANCH_KEYS = ['branchId', 'enabled', 'commissionPercent'] as const

/**
 * The terms of a platform in one branch of the company: the branch, whether it
 * takes platform orders, and the commission in percent. A branch row without
 * `enabled` is not enabled, the way the row of the table is written.
 */
export const platformBranchConfigInputSchema = z.unknown().transform((raw, ctx): PlatformBranchConfigInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'A branch configuration object is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, PLATFORM_BRANCH_KEYS)
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the branch configuration`)
    return z.NEVER
  }
  const branchId = readPlatformField(lowercaseUuidInput, raw.branchId, ctx, ['branchId'])
  if (branchId === undefined) return z.NEVER
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    refusePlatformShape(ctx, ['enabled'], 'enabled must be a boolean')
    return z.NEVER
  }
  const rate = parsePlatformCommissionPercent(raw.commissionPercent)
  if (!rate.ok) {
    writePlatformInputRefusal(ctx, ['commissionPercent'], rate)
    return z.NEVER
  }
  return { branchId, enabled: raw.enabled ?? false, commissionBps: rate.commissionBps }
})

/** A platform and the branches it takes orders in, as the owner creates it. */
export interface DeliveryPlatformInput {
  name: string
  nameKey: string
  active: boolean
  branches: PlatformBranchConfigInput[]
}

/**
 * A new platform: its name, whether it takes orders, and the terms of each
 * branch it is created with. The name is read once, so the row is written with
 * the key the unique constraint compares. A branch appears once; an omitted
 * branch list is an empty one.
 */
export const createDeliveryPlatformSchema = z.unknown().transform((raw, ctx): DeliveryPlatformInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'A platform object is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, ['name', 'active', 'branches'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}"`)
    return z.NEVER
  }
  const name = normalizePlatformName(raw.name)
  if (!name.ok) {
    writePlatformInputRefusal(ctx, ['name'], name)
    return z.NEVER
  }
  if (raw.active !== undefined && typeof raw.active !== 'boolean') {
    refusePlatformShape(ctx, ['active'], 'active must be a boolean')
    return z.NEVER
  }
  const branches = readPlatformBranchList(raw.branches ?? [], ctx, platformBranchConfigInputSchema)
  if (branches === undefined) return z.NEVER
  return { name: name.name, nameKey: name.nameKey, active: raw.active ?? true, branches }
})

/** The terms of one branch of a platform, as the owner changes them. */
export interface PlatformBranchUpdateInput {
  branchId: string
  /**
   * The revision the owner read. Absent, `null` or `0` marks an add: a branch
   * row the platform did not have yet. The service turns an add intent on a
   * branch that already has a row into a conflict.
   */
  expectedRevision: number | null
  enabled?: boolean
  commissionBps?: number
}

const platformBranchUpdateInputSchema = z.unknown().transform((raw, ctx): PlatformBranchUpdateInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'A branch configuration object is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, [...PLATFORM_BRANCH_KEYS, 'expectedRevision'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}" in the branch configuration`)
    return z.NEVER
  }
  const branchId = readPlatformField(lowercaseUuidInput, raw.branchId, ctx, ['branchId'])
  if (branchId === undefined) return z.NEVER
  // An absent or null revision, or a literal 0, marks an add intent: the
  // service inserts the row when the branch has none and conflicts when the
  // branch already carries one (023 T014).
  const expectedRevision = raw.expectedRevision === undefined || raw.expectedRevision === null
    ? null
    : readPlatformField(
      z.union([platformRevisionInput, z.literal(0), z.literal('0').transform(() => 0)]),
      raw.expectedRevision,
      ctx,
      ['expectedRevision'],
    )
  if (expectedRevision === undefined) return z.NEVER
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    refusePlatformShape(ctx, ['enabled'], 'enabled must be a boolean')
    return z.NEVER
  }
  let commissionBps: number | undefined
  if (raw.commissionPercent !== undefined) {
    const rate = parsePlatformCommissionPercent(raw.commissionPercent)
    if (!rate.ok) {
      writePlatformInputRefusal(ctx, ['commissionPercent'], rate)
      return z.NEVER
    }
    commissionBps = rate.commissionBps
  }
  return {
    branchId,
    expectedRevision,
    ...(raw.enabled !== undefined && { enabled: raw.enabled }),
    ...(commissionBps !== undefined && { commissionBps }),
  }
})

/** A platform as the owner changes it: every field it does not send is kept. */
export interface DeliveryPlatformUpdateInput {
  expectedRevision: number
  name?: string
  nameKey?: string
  active?: boolean
  branches?: PlatformBranchUpdateInput[]
}

/**
 * A change to a platform: its name, whether it takes orders, and the terms of
 * the branches it sends. The change carries the revision the owner read, and
 * every branch row carries the revision of that branch. A branch row that is
 * not sent is kept: an omitted row is never a removal.
 */
export const updateDeliveryPlatformSchema = z.unknown().transform((raw, ctx): DeliveryPlatformUpdateInput => {
  if (!isRecord(raw)) {
    refusePlatformShape(ctx, [], 'A platform object is required')
    return z.NEVER
  }
  const foreignKey = foreignKeyOf(raw, ['name', 'active', 'expectedRevision', 'branches'])
  if (foreignKey) {
    refusePlatformShape(ctx, [foreignKey], `Unrecognized key "${foreignKey}"`)
    return z.NEVER
  }
  const expectedRevision = readPlatformField(platformRevisionInput, raw.expectedRevision, ctx, ['expectedRevision'])
  if (expectedRevision === undefined) return z.NEVER
  let name: { name: string; nameKey: string } | undefined
  if (raw.name !== undefined) {
    const read = normalizePlatformName(raw.name)
    if (!read.ok) {
      writePlatformInputRefusal(ctx, ['name'], read)
      return z.NEVER
    }
    name = { name: read.name, nameKey: read.nameKey }
  }
  if (raw.active !== undefined && typeof raw.active !== 'boolean') {
    refusePlatformShape(ctx, ['active'], 'active must be a boolean')
    return z.NEVER
  }
  let branches: PlatformBranchUpdateInput[] | undefined
  if (raw.branches !== undefined) {
    const read = readPlatformBranchList(raw.branches, ctx, platformBranchUpdateInputSchema)
    if (read === undefined) return z.NEVER
    branches = read
  }
  return {
    expectedRevision,
    ...(name && { name: name.name, nameKey: name.nameKey }),
    ...(raw.active !== undefined && { active: raw.active }),
    ...(branches !== undefined && { branches }),
  }
})

/**
 * The catalogue a cashier may choose from for a branch: the branch is resolved
 * from the trading context of the caller, and a sent `branchId` only names it.
 */
export const availableDeliveryPlatformsQuerySchema = z.object({
  branchId: uuidSchema.toLowerCase().optional(),
}).strict()

/**
 * The filters of the commercial report of the platforms. The dates are the
 * business days of the tenant, inclusive, and each is read when it is sent.
 * The branches and the currency are the authorized ones of the caller and are
 * never read from the query.
 */
export const deliveryPlatformReportQuerySchema = z.object({
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  branchId: uuidSchema.toLowerCase().optional(),
  platformId: uuidSchema.toLowerCase().optional(),
  state: z.string().trim().min(1).max(40).optional(),
  detail: z.enum(['summary', 'documents']).optional(),
  cursor: z.string().trim().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  format: z.enum(['json', 'csv', 'xlsx']).optional(),
}).strict().refine((query) => !query.from || !query.to || query.from <= query.to, {
  message: 'from must be on or before to',
  path: ['to'],
})

// ==================== READING A REFUSAL ====================

/** A refusal of the station as a validation wrote it. */
export interface PlatformValidationRefusal {
  code: DeliveryPlatformRefusalCode
  status: number
  /** The sentence of the refusal. */
  error: string
  message: string
  path: (string | number)[]
}

/** The issues of a failed validation, wherever they are: the error of `safeParse`, a failed result, a list, or one issue. */
function issueListOf(error: unknown): unknown[] {
  if (Array.isArray(error)) return error
  if (isRecord(error)) {
    if (Array.isArray(error.issues)) return error.issues
    if (isRecord(error.error) && Array.isArray(error.error.issues)) return error.error.issues
  }
  return [error]
}

/**
 * The first refusal of the station among the issues of a failed validation.
 *
 * The reader takes the error of `safeParse`, the result it failed with, the
 * list of its issues, or one issue. An ordinary validation issue, one that
 * carries no code of the station, is skipped: the answer is null when the
 * validation refused nothing with a code of the station.
 */
export function extractPlatformValidationRefusal(error: unknown): PlatformValidationRefusal | null {
  const issues = issueListOf(error)
  for (const issue of issues) {
    if (!isRecord(issue)) continue
    const code = isRecord(issue.params) ? issue.params.code : undefined
    if (typeof code !== 'string' || !isDeliveryPlatformRefusalCode(code)) continue
    const message = typeof issue.message === 'string' ? issue.message : code
    const path = Array.isArray(issue.path) ? issue.path as (string | number)[] : []
    return { code, status: DELIVERY_PLATFORM_REFUSAL_STATUS[code], error: message, message, path }
  }
  return null
}
