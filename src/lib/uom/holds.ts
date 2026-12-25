import { and, asc, eq, inArray } from 'drizzle-orm'
import type { NextResponse } from 'next/server'
import type { CompanySession } from '@/lib/auth'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { withTenant, type TenantDb } from '@/lib/db'
import { heldSales, items, itemUnits, unitsOfMeasure, warehouseStock } from '@/lib/db/schema'
import { validateHeldSaleItemReferences, type HeldSaleItemReference } from '@/lib/held-sales/references'
import { sameHoldRevision, type HoldExpiry } from '@/lib/held-sales/revision'
import { toDbAmount } from '@/lib/money'
import {
  computePhysicalAvailability,
  type PhysicalAvailabilityResult,
} from '@/lib/pos/hold-stock'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { checkAvailability, readHeldLineBaseMills } from './availability'
import { parseConversionFactor, parseExactDecimal } from './decimal'
import { uomError, type UomError } from './errors'
import { uomErrorResponse } from './http'
import { amountFromMinor, lineTotalFromRate, minorFromAmount, resolveUnitPrice } from './money'
import { lockItems } from './purchase'
import { convertToBaseExact, parseBaseQuantityText, parseQuantity } from './quantity'
import { parseCommercialUomRequestWithClient, resolveItemUnits, type UomQueryable } from './resolve'
import {
  assertBaseQuantityAssertion,
  buildStructuredSnapshot,
  hasOwnKey,
  isValidUuid,
  parseHeldSaleLine,
  parseStructuredLineSelection,
  UOM_METADATA_KEYS,
} from './snapshot'
import type { ConversionFactor, ExactDecimal, StructuredUnitSnapshot } from './types'

const ZERO = BigInt(0)

const HELD_SALE_SERVER_OWNED_FIELDS = [
  'unitCode',
  'baseUnitCode',
  'quantityIncrement',
  'pricingBaseAmount',
] as const

export interface HeldSalePerformerInput {
  userId: string
  shareBps: number
}

export interface HeldSaleCartItemInput {
  itemId: string
  name: string
  quantity: number | string
  unitPrice?: string
  total?: string
  performers?: HeldSalePerformerInput[]
  itemUnitId?: string
  unitVersion?: number
  conversionFactor?: string
  baseQuantity?: string
  measuredQuantity?: string
  measurementUnitCode?: string
}

export interface HeldSaleLegacyCartLine {
  itemId: string
  name: string
  quantity: number
  unitPrice: string
  total: string
  performers?: HeldSalePerformerInput[]
}

export interface HeldSaleCartLineSnapshot extends StructuredUnitSnapshot {
  itemId: string
  name: string
  quantity: string
  unitPrice: string
  total: string
  pricingBaseAmount: string | null
  measuredQuantity?: string
  measurementUnitCode?: string
  performers?: HeldSalePerformerInput[]
}

export type HeldSaleNormalizedCartLine = HeldSaleLegacyCartLine | HeldSaleCartLineSnapshot

export type ParsedHeldSaleLine =
  | {
      mode: 'legacy'
      itemId: string
      baseMills: bigint
      line: Record<string, unknown>
    }
  | {
      mode: 'structured'
      itemId: string
      snapshot: StructuredUnitSnapshot
      baseMills: bigint
      factor: ConversionFactor
      line: Record<string, unknown>
    }

export interface ParsedHeldSale {
  mode: 'legacy' | 'structured'
  lines: ParsedHeldSaleLine[]
  totalBaseMillsByItem: Map<string, bigint>
}

export interface BuildHeldSaleCartInput {
  tenantId: string
  currency: string
  uomContractVersion?: number
  rawRoot?: unknown
  cartItems: HeldSaleCartItemInput[]
  subtotal?: string
}

export interface BuiltHeldSaleCart {
  mode: 'legacy' | 'structured'
  cartItems: HeldSaleNormalizedCartLine[]
  subtotal: string
  totalBaseMillsByItem: Map<string, bigint>
}

export interface HoldResumeValidationInput {
  tenantId: string
  heldSaleId: string
  warehouseId?: string | null
  cartItems: unknown
  expectedRevision?: string | null
  storedExpiresAt?: HoldExpiry
}

export interface ValidatedResumedHold {
  mode: 'legacy' | 'structured'
  lines: ParsedHeldSaleLine[]
  totalBaseMillsByItem: Map<string, bigint>
  itemsById: Map<string, HeldSaleItemReference>
}

export type HoldResumeError = UomError

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidMoneyFieldValue(value: unknown): boolean {
  if (value === null || (typeof value !== 'string' && typeof value !== 'number')) return false
  try {
    parseExactDecimal(value, {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 11,
      maxScale: 3,
      maxLength: 40,
    })
    return true
  } catch {
    return false
  }
}

/**
 * Raw body options for held-sale POST and PUT requests. Preserves UOM keys across
 * null/blank stripping and validates v1/legacy UOM contract invariants before Zod
 * schema errors can mask stable UOM_* refusal codes.
 */
export const heldSaleBodyOptions = {
  preserveIdentifierFields: [...UOM_METADATA_KEYS, 'uomContractVersion'],
  checkRaw(raw: unknown): NextResponse | null {
    if (!isPlainObject(raw)) return null

    if (hasOwnKey(raw, 'uomContractVersion')) {
      const version = raw.uomContractVersion
      if (typeof version !== 'number' || !Number.isInteger(version) || version !== 1) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1'))
      }
    }

    if (hasOwnKey(raw, 'itemUnitId')) {
      return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
    }
    if (UOM_METADATA_KEYS.some((key) => hasOwnKey(raw, key))) {
      return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
    }

    const rawLines = raw.cartItems
    if (!Array.isArray(rawLines)) return null

    const versioned = hasOwnKey(raw, 'uomContractVersion')
    const lineObjects: Record<string, unknown>[] = []
    for (const entry of rawLines) {
      if (!isPlainObject(entry)) continue
      lineObjects.push(entry)
      if (hasOwnKey(entry, 'uomContractVersion')) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'uomContractVersion must be sent at the request root only'))
      }
      if (hasOwnKey(entry, 'itemUnitId') && !isValidUuid(entry.itemUnitId)) {
        return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
      }
    }

    if (!versioned) {
      // Unversioned payloads with a valid UUID itemUnitId are handled by
      // handleDeferredUnversionedHoldRequest so US8.AC-8 checks tenant ownership
      // before reporting the missing root marker.
      if (lineObjects.some((line) => hasOwnKey(line, 'itemUnitId'))) {
        return null
      }
      if (lineObjects.some((line) => UOM_METADATA_KEYS.some((key) => hasOwnKey(line, key)))) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'Unit metadata requires the v1 contract marker'))
      }
      return null
    }

    for (const line of lineObjects) {
      if (HELD_SALE_SERVER_OWNED_FIELDS.some((key) => hasOwnKey(line, key))) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
      }
      if (!hasOwnKey(line, 'itemUnitId') || line.itemUnitId === undefined) {
        return uomErrorResponse(uomError('UOM_UNIT_REQUIRED'))
      }
      const unitVersion = line.unitVersion
      if (typeof unitVersion !== 'number' || !Number.isInteger(unitVersion) || unitVersion <= 0) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'unitVersion must be a positive integer'))
      }
      if (hasOwnKey(line, 'conversionFactor') && (typeof line.conversionFactor !== 'string' || line.conversionFactor.trim() === '')) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor must be decimal text'))
      }
      if (hasOwnKey(line, 'baseQuantity') && (typeof line.baseQuantity !== 'string' || line.baseQuantity.trim() === '')) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity must be decimal text'))
      }
      const hasMeasured = hasOwnKey(line, 'measuredQuantity')
      const hasMeasCode = hasOwnKey(line, 'measurementUnitCode')
      if (hasMeasured !== hasMeasCode) {
        return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
      }
      if (hasMeasured && (typeof line.measuredQuantity !== 'string' || line.measuredQuantity.trim() === '')) {
        return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
      }
      if (
        hasMeasCode
        && (
          typeof line.measurementUnitCode !== 'string'
          || line.measurementUnitCode.trim() === ''
          || line.measurementUnitCode.trim().length > 50
        )
      ) {
        return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
      }
      if (!hasOwnKey(line, 'quantity') || line.quantity === null || line.quantity === undefined) {
        return uomErrorResponse(uomError('UOM_QTY_INVALID'))
      }
      try {
        parseQuantity(line.quantity)
      } catch (error) {
        return uomErrorResponse(error)
      }
      if (hasOwnKey(line, 'unitPrice') && !isValidMoneyFieldValue(line.unitPrice)) {
        return uomErrorResponse(uomError('UOM_PRICE_INVALID'))
      }
      if (hasOwnKey(line, 'total') && !isValidMoneyFieldValue(line.total)) {
        return uomErrorResponse(uomError('UOM_PRICE_INVALID'))
      }
    }

    if (hasOwnKey(raw, 'subtotal') && !isValidMoneyFieldValue(raw.subtotal)) {
      return uomErrorResponse(uomError('UOM_PRICE_INVALID'))
    }

    return null
  },
}

/**
 * Extracts the underlying pg/PGlite queryable client from a Drizzle tenant
 * transaction or database handle.
 */
export function extractUomClient(tx: TenantDb): UomQueryable {
  const raw = (tx as unknown as { _?: { session?: { client?: UomQueryable } } })._?.session?.client
  if (!raw || typeof raw.query !== 'function') {
    throw new Error('Missing UOM transaction client')
  }
  return raw
}

/**
 * Enforces US8.AC-8 precedence for unversioned held-sale requests carrying an
 * explicit itemUnitId on any cart line before Zod validation runs.
 */
export async function handleDeferredUnversionedHoldRequest(
  request: Request,
  session: CompanySession,
): Promise<NextResponse | null> {
  const contentType = request.headers.get('content-type')
  if (!contentType || contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return null
  }
  let raw: unknown
  try {
    raw = await request.clone().json()
  } catch {
    return null
  }
  if (!isPlainObject(raw) || hasOwnKey(raw, 'uomContractVersion')) {
    return null
  }
  if (hasOwnKey(raw, 'itemUnitId')) {
    return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
  }
  if (!Array.isArray(raw.cartItems)) {
    return null
  }
  const hasAnyItemUnitId = raw.cartItems.some((line) => isPlainObject(line) && hasOwnKey(line, 'itemUnitId'))
  if (!hasAnyItemUnitId) {
    return null
  }
  try {
    await withTenant(session, async (db) => {
      const client = extractUomClient(db)
      await parseCommercialUomRequestWithClient(client, session.user.tenantId, {
        ...raw,
        items: raw.cartItems,
      })
    })
  } catch (error) {
    const response = uomErrorResponse(error)
    if (response) return response
    throw error
  }
  return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'Unit metadata requires the v1 contract marker'))
}

/**
 * Parses one persisted held-sale cart line (either legacy or complete v1 snapshot)
 * without consulting current catalogue conversion factors.
 */
export function parseHeldSaleCartLine(
  raw: unknown,
  options: { strictLegacyQuantity?: boolean } = {},
): ParsedHeldSaleLine {
  const strictLegacyQuantity = options.strictLegacyQuantity ?? true
  let parsed: ReturnType<typeof parseHeldSaleLine>
  try {
    parsed = parseHeldSaleLine(raw)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored hold conversion snapshot is invalid')
  }
  const line = raw as Record<string, unknown>
  if (typeof line.itemId !== 'string' || !isValidUuid(line.itemId)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A held line requires a valid itemId')
  }
  const itemId = line.itemId.toLowerCase()

  if (parsed.mode === 'structured') {
    if (parsed.baseMills <= ZERO) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A structured held quantity must be greater than zero')
    }
    if (!hasOwnKey(line, 'pricingBaseAmount')) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A structured held line must include pricingBaseAmount')
    }
    if (line.pricingBaseAmount !== null) {
      if (typeof line.pricingBaseAmount !== 'string') {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Stored pricingBaseAmount is invalid')
      }
      try {
        parseExactDecimal(line.pricingBaseAmount, {
          allowNegative: false,
          allowZero: true,
          maxIntegerDigits: 11,
          maxScale: 3,
        })
      } catch {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Stored pricingBaseAmount is invalid')
      }
    }
    const hasMeasuredQty = hasOwnKey(line, 'measuredQuantity') && line.measuredQuantity !== undefined
    const hasMeasCode = hasOwnKey(line, 'measurementUnitCode') && line.measurementUnitCode !== undefined
    if (hasMeasuredQty !== hasMeasCode) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Stored measurement fields must be paired')
    }
    if (hasMeasuredQty) {
      if (line.measuredQuantity === null || line.measurementUnitCode === null) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Stored measurement fields must not be null')
      }
      if (typeof line.measuredQuantity !== 'string') {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Stored measuredQuantity is invalid')
      }
      try {
        parseQuantity(line.measuredQuantity.trim())
      } catch {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Stored measuredQuantity is invalid')
      }
      if (
        typeof line.measurementUnitCode !== 'string'
        || line.measurementUnitCode.trim().length === 0
        || line.measurementUnitCode.trim().length > 50
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Stored measurementUnitCode is invalid')
      }
    }
    return {
      mode: 'structured',
      itemId,
      snapshot: parsed.snapshot,
      baseMills: parsed.baseMills,
      factor: parsed.factor,
      line,
    }
  }

  if (!strictLegacyQuantity) {
    const q = line.quantity
    let qtyText: string
    if (typeof q === 'number') {
      if (!Number.isFinite(q) || q <= 0) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A held quantity must be a positive decimal')
      }
      qtyText = String(q)
    } else if (typeof q === 'string') {
      const trimmed = q.trim()
      const n = Number(trimmed)
      if (trimmed.length === 0 || !Number.isFinite(n) || n <= 0) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A held quantity must be a positive decimal')
      }
      qtyText = trimmed
    } else {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A held quantity must be a positive decimal')
    }
    let baseMills = ZERO
    try {
      baseMills = parseBaseQuantityText(qtyText, { allowNegative: false }).mills
    } catch {
      baseMills = ZERO
    }
    return {
      mode: 'legacy',
      itemId,
      baseMills,
      line,
    }
  }

  const baseMills = readHeldLineBaseMills(line)
  return {
    mode: 'legacy',
    itemId,
    baseMills,
    line,
  }
}

/**
 * Parses and validates all lines of a persisted held-sale cart. Refuses non-arrays,
 * empty carts (unless allowEmpty is set for legacy fixture recall), partial/forged
 * snapshots, and mixed legacy+structured lines within one hold.
 */
export function parseHeldSaleCartItems(
  rawCartItems: unknown,
  options: { allowEmpty?: boolean; strictLegacyQuantity?: boolean } = {},
): ParsedHeldSale {
  if (!Array.isArray(rawCartItems)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Held cart items must be an array')
  }
  if (rawCartItems.length === 0) {
    if (options.allowEmpty) {
      return { mode: 'legacy', lines: [], totalBaseMillsByItem: new Map() }
    }
    throw uomError('UOM_SNAPSHOT_INVALID', 'Held cart items must not be empty')
  }

  const lines: ParsedHeldSaleLine[] = []
  const totalBaseMillsByItem = new Map<string, bigint>()
  let detectedMode: 'legacy' | 'structured' | null = null

  for (const rawLine of rawCartItems) {
    const parsedLine = parseHeldSaleCartLine(rawLine, {
      strictLegacyQuantity: options.strictLegacyQuantity,
    })
    if (detectedMode === null) {
      detectedMode = parsedLine.mode
    } else if (detectedMode !== parsedLine.mode) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A held sale cannot mix legacy and structured lines')
    }
    lines.push(parsedLine)
    totalBaseMillsByItem.set(
      parsedLine.itemId,
      (totalBaseMillsByItem.get(parsedLine.itemId) ?? ZERO) + parsedLine.baseMills,
    )
  }

  return {
    mode: detectedMode ?? 'legacy',
    lines,
    totalBaseMillsByItem,
  }
}

/**
 * Builds normalized legacy or structured v1 cart snapshots inside an active
 * tenant transaction. Structured v1 requests lock items/mappings (`11a -> 11b`),
 * verify active items, context, version, factor/base assertions, weighable
 * measurements, unit prices, and line/root totals before returning.
 */
export async function buildHeldSaleCartSnapshots(
  db: TenantDb,
  client: UomQueryable,
  input: BuildHeldSaleCartInput,
): Promise<BuiltHeldSaleCart> {
  if (!isValidUuid(input.tenantId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (!Array.isArray(input.cartItems) || input.cartItems.length === 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Held cart items must not be empty')
  }

  const effectiveRoot = input.rawRoot ?? (input.uomContractVersion === 1 ? { uomContractVersion: 1 } : {})
  const rootObj = isPlainObject(effectiveRoot) ? effectiveRoot : {}
  const isStructured = input.uomContractVersion === 1 || rootObj.uomContractVersion === 1

  if (!isStructured) {
    await parseCommercialUomRequestWithClient(client, input.tenantId, {
      ...rootObj,
      items: input.cartItems,
    })
    const normalizedCartItems: HeldSaleLegacyCartLine[] = input.cartItems.map((item) => {
      const numericQuantity = typeof item.quantity === 'number' ? item.quantity : Number(item.quantity)
      return {
        itemId: item.itemId,
        name: item.name,
        quantity: numericQuantity,
        unitPrice: moneyText(toAmountText(item.unitPrice ?? '0'), input.currency),
        total: moneyText(toAmountText(item.total ?? '0'), input.currency),
        ...(item.performers !== undefined ? { performers: item.performers } : {}),
      }
    })
    const subtotal = toDbAmount(toAmountText(input.subtotal ?? '0'), input.currency, { integerDigits: 11 })
    const { totalBaseMillsByItem } = parseHeldSaleCartItems(normalizedCartItems, {
      strictLegacyQuantity: false,
    })
    return {
      mode: 'legacy',
      cartItems: normalizedCartItems,
      subtotal,
      totalBaseMillsByItem,
    }
  }

  for (const line of input.cartItems) {
    if (!isValidUuid(line.itemId)) throw uomError('UOM_REFERENCE_INVALID')
    if (HELD_SALE_SERVER_OWNED_FIELDS.some((field) => hasOwnKey(line, field))) {
      throw uomError('UOM_SNAPSHOT_INVALID')
    }
  }

  const rootForUom = {
    ...rootObj,
    uomContractVersion: 1,
    items: input.cartItems,
  }
  const parsedRequest = await parseCommercialUomRequestWithClient(client, input.tenantId, rootForUom)

  const itemIds = input.cartItems.map((line) => line.itemId)
  const catalogue = await lockItems(db, client, input.tenantId, itemIds)
  for (const line of input.cartItems) {
    const item = catalogue.get(line.itemId.toLowerCase())
    if (!item || !item.isActive) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
  }

  const resolvedUnits = await resolveItemUnits(
    client,
    parsedRequest.lines.map((parsedLine, index) => ({
      tenantId: input.tenantId,
      itemId: input.cartItems[index].itemId,
      itemUnitId: parsedLine.itemUnitId,
      context: 'sale' as const,
      expectedVersion: parsedLine.unitVersion,
      assertedFactor: parsedLine.conversionFactor,
    })),
  )

  const uniqueItemIds = Array.from(new Set(itemIds.map((id) => id.toLowerCase())))
  const mappingRows = await db
    .select({
      id: itemUnits.id,
      itemId: itemUnits.itemId,
      sellingPrice: itemUnits.sellingPrice,
      conversionFactor: itemUnits.conversionFactor,
      unitCode: unitsOfMeasure.code,
    })
    .from(itemUnits)
    .innerJoin(
      unitsOfMeasure,
      and(eq(unitsOfMeasure.tenantId, itemUnits.tenantId), eq(unitsOfMeasure.id, itemUnits.unitId)),
    )
    .where(and(
      eq(itemUnits.tenantId, input.tenantId),
      eq(unitsOfMeasure.tenantId, input.tenantId),
      inArray(itemUnits.itemId, uniqueItemIds),
      eq(itemUnits.isActive, true),
      eq(unitsOfMeasure.isActive, true),
    ))

  const mappingById = new Map<string, (typeof mappingRows)[number]>()
  const activeUnitsByItem = new Map<string, Map<string, { code: string; factor: ConversionFactor }>>()
  for (const row of mappingRows) {
    mappingById.set(row.id.toLowerCase(), row)
    const itemKey = row.itemId.toLowerCase()
    const itemUnitsMap = activeUnitsByItem.get(itemKey) ?? new Map<string, { code: string; factor: ConversionFactor }>()
    itemUnitsMap.set(row.unitCode.trim().toLowerCase(), {
      code: row.unitCode.trim(),
      factor: parseConversionFactor(row.conversionFactor),
    })
    activeUnitsByItem.set(itemKey, itemUnitsMap)
  }

  const normalizedLines: HeldSaleCartLineSnapshot[] = []
  const totalBaseMillsByItem = new Map<string, bigint>()
  let subtotalMinor = ZERO

  for (let index = 0; index < input.cartItems.length; index += 1) {
    const line = input.cartItems[index]
    const item = catalogue.get(line.itemId.toLowerCase())
    if (!item || !item.isActive) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    const resolvedUnit = resolvedUnits[index]
    const mappingRow = mappingById.get(resolvedUnit.itemUnitId.toLowerCase())
    if (!mappingRow) {
      throw uomError('UOM_REFERENCE_INVALID')
    }

    const quantityText = typeof line.quantity === 'string' ? line.quantity.trim() : String(line.quantity)
    const enteredQty: ExactDecimal = parseQuantity(quantityText)
    const lineFactor = parseConversionFactor(resolvedUnit.conversionFactor)

    const hasMeasured = line.measuredQuantity !== undefined
    const hasMeasCode = line.measurementUnitCode !== undefined
    let matchedMeasCode: string | undefined
    let trimmedMeasuredQty: string | undefined
    if (hasMeasured || hasMeasCode) {
      if (!item.isWeighable) {
        throw uomError('UOM_NOT_WEIGHABLE')
      }
      if (!hasMeasured || !hasMeasCode) {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      let measuredQty: ExactDecimal
      try {
        measuredQty = parseQuantity(line.measuredQuantity)
      } catch {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      const normalizedCode = line.measurementUnitCode!.trim().toLowerCase()
      const measUnit = activeUnitsByItem.get(item.id.toLowerCase())?.get(normalizedCode)
      if (!measUnit) {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      const measBase = convertToBaseExact(measuredQty, measUnit.factor)
      const lineBase = convertToBaseExact(enteredQty, lineFactor)
      if (measBase.numerator * lineBase.denominator !== lineBase.numerator * measBase.denominator) {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      matchedMeasCode = measUnit.code
      trimmedMeasuredQty = line.measuredQuantity!.trim()
    }

    const snapshot = buildStructuredSnapshot({
      itemId: item.id,
      itemUnitId: resolvedUnit.itemUnitId,
      unitCode: resolvedUnit.unitCode,
      baseUnitCode: resolvedUnit.baseUnitCode,
      conversionFactor: resolvedUnit.conversionFactor,
      quantityIncrement: resolvedUnit.quantityIncrement,
      unitVersion: resolvedUnit.unitVersion,
      quantity: quantityText,
      whole: item.requiresWholeQuantity || item.trackSerialNumbers,
    })

    const selection = parseStructuredLineSelection(line)
    const snapshotBase = parseBaseQuantityText(snapshot.baseQuantity, { allowNegative: false })
    assertBaseQuantityAssertion(selection.baseQuantity, snapshotBase)

    const cataloguePrice = resolveUnitPrice({
      baseUnitPrice: item.sellingPrice,
      explicitUnitPrice: mappingRow.sellingPrice,
      currency: input.currency,
      factor: lineFactor,
    })
    let appliedPrice = cataloguePrice
    if (line.unitPrice !== undefined) {
      const submittedUnitPriceMinor = minorFromAmount(line.unitPrice, input.currency)
      const isEchoedProportional =
        cataloguePrice.source === 'proportional'
        && submittedUnitPriceMinor === minorFromAmount(cataloguePrice.unitPrice, input.currency)
        && (
          line.total === undefined
          || minorFromAmount(line.total, input.currency)
            === lineTotalFromRate(cataloguePrice.rate, enteredQty, input.currency).minor
        )
      if (!isEchoedProportional) {
        appliedPrice = resolveUnitPrice({
          baseUnitPrice: item.sellingPrice,
          explicitUnitPrice: line.unitPrice,
          currency: input.currency,
          factor: lineFactor,
        })
      }
    }

    const computedTotal = lineTotalFromRate(appliedPrice.rate, enteredQty, input.currency)
    if (line.total !== undefined) {
      const submittedTotalMinor = minorFromAmount(line.total, input.currency)
      if (submittedTotalMinor !== computedTotal.minor) {
        throw uomError('UOM_TOTAL_MISMATCH')
      }
    }

    subtotalMinor += computedTotal.minor
    const itemKey = item.id.toLowerCase()
    totalBaseMillsByItem.set(itemKey, (totalBaseMillsByItem.get(itemKey) ?? ZERO) + snapshotBase.mills)

    const pricingBaseAmount = appliedPrice.source === 'proportional'
      ? amountFromMinor(minorFromAmount(item.sellingPrice, input.currency), input.currency)
      : null

    normalizedLines.push({
      ...snapshot,
      itemId: item.id,
      name: line.name,
      quantity: quantityText,
      unitPrice: appliedPrice.unitPrice,
      total: computedTotal.amount,
      pricingBaseAmount,
      ...(trimmedMeasuredQty !== undefined && matchedMeasCode !== undefined
        ? {
            measuredQuantity: trimmedMeasuredQty,
            measurementUnitCode: matchedMeasCode,
          }
        : {}),
      ...(line.performers !== undefined ? { performers: line.performers } : {}),
    })
  }

  if (input.subtotal !== undefined) {
    const submittedSubtotalMinor = minorFromAmount(input.subtotal, input.currency)
    if (submittedSubtotalMinor !== subtotalMinor) {
      throw uomError('UOM_TOTAL_MISMATCH')
    }
  }

  const subtotal = toDbAmount(amountFromMinor(subtotalMinor, input.currency), input.currency, { integerDigits: 11 })
  return {
    mode: 'structured',
    cartItems: normalizedLines,
    subtotal,
    totalBaseMillsByItem,
  }
}

/**
 * Loads locked physical availability per item for one warehouse in canonical
 * lock order (`items` sorted ascending -> `warehouse_stock` sorted ascending),
 * separating persistent reservations from dynamic held-sale quantities in exact
 * base mills and excluding the caller's own hold exactly once.
 */
export async function loadLockedPhysicalAvailability(
  tx: TenantDb,
  input: {
    tenantId: string
    warehouseId: string
    itemIds: readonly string[]
    excludeHeldSaleId?: string | null
    ownHoldMillsByItem?: Map<string, bigint>
  },
): Promise<Map<string, PhysicalAvailabilityResult>> {
  if (!isValidUuid(input.tenantId) || !isValidUuid(input.warehouseId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (input.excludeHeldSaleId && !isValidUuid(input.excludeHeldSaleId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  const uniqueIdsSet = new Set<string>()
  for (const rawId of input.itemIds) {
    if (!isValidUuid(rawId)) throw uomError('UOM_REFERENCE_INVALID')
    uniqueIdsSet.add(rawId.toLowerCase())
  }
  const uniqueItemIds = Array.from(uniqueIdsSet).sort()
  const result = new Map<string, PhysicalAvailabilityResult>()
  if (uniqueItemIds.length === 0) return result

  const lockedItems = await tx
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.tenantId, input.tenantId), inArray(items.id, uniqueItemIds)))
    .orderBy(asc(items.id))
    .for('update')
  if (lockedItems.length !== uniqueItemIds.length) {
    throw uomError('UOM_REFERENCE_INVALID')
  }

  const stockRows = await tx
    .select({
      itemId: warehouseStock.itemId,
      currentStock: warehouseStock.currentStock,
      reservedStock: warehouseStock.reservedStock,
    })
    .from(warehouseStock)
    .where(and(
      eq(warehouseStock.tenantId, input.tenantId),
      eq(warehouseStock.warehouseId, input.warehouseId),
      inArray(warehouseStock.itemId, uniqueItemIds),
    ))
    .orderBy(asc(warehouseStock.itemId))
    .for('update')

  const physicalStockByItem = new Map<string, bigint>()
  const warehouseReservedByItem = new Map<string, bigint>()
  for (const row of stockRows) {
    const itemId = row.itemId.toLowerCase()
    physicalStockByItem.set(
      itemId,
      parseBaseQuantityText(row.currentStock, { allowNegative: true }).mills,
    )
    const parsedReserved = parseBaseQuantityText(row.reservedStock, { allowNegative: true }).mills
    warehouseReservedByItem.set(itemId, parsedReserved > ZERO ? parsedReserved : ZERO)
  }

  const reservations = await loadSaleStockReservations(tx, {
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    excludeHeldSaleId: input.excludeHeldSaleId ?? null,
  })

  for (const itemId of uniqueItemIds) {
    const physicalStockMills = physicalStockByItem.get(itemId) ?? ZERO
    const dynamicHeldMills = reservations.heldSnapshotMills.get(itemId) ?? ZERO
    const totalSnapshotMills = reservations.snapshotMills.get(itemId) ?? ZERO
    const nonHoldSnapshotMills =
      totalSnapshotMills > dynamicHeldMills ? totalSnapshotMills - dynamicHeldMills : ZERO
    const warehouseReservedMills = warehouseReservedByItem.get(itemId) ?? ZERO
    const persistentReservedMills = warehouseReservedMills + nonHoldSnapshotMills
    const ownHoldMills = input.excludeHeldSaleId
      ? ZERO
      : (input.ownHoldMillsByItem?.get(itemId) ?? ZERO)

    result.set(
      itemId,
      computePhysicalAvailability({
        physicalStockMills,
        persistentReservedMills,
        dynamicHeldMills,
        ownHoldMills,
      }),
    )
  }

  return result
}

/**
 * Validates a locked held sale before resuming it to checkout: checks revision
 * currency when expected, parses accepted historical snapshots without consulting
 * current item_units, and verifies tenant item ownership with deactivated items
 * still allowed for historical holds.
 */
export async function validateLockedHeldSaleForResume(
  db: TenantDb,
  input: HoldResumeValidationInput,
): Promise<ValidatedResumedHold> {
  if (!isValidUuid(input.tenantId) || !isValidUuid(input.heldSaleId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (input.expectedRevision !== undefined) {
    if (!sameHoldRevision(input.storedExpiresAt, input.expectedRevision)) {
      throw uomError('UOM_CONFIG_STALE', 'Held sale was changed by another cashier')
    }
  }
  const parsed = parseHeldSaleCartItems(input.cartItems)
  const itemIds = Array.from(new Set(parsed.lines.map((line) => line.itemId)))
  const itemsById = await validateHeldSaleItemReferences(db, input.tenantId, itemIds, {
    requireActive: false,
  })
  return {
    mode: parsed.mode,
    lines: parsed.lines,
    totalBaseMillsByItem: parsed.totalBaseMillsByItem,
    itemsById,
  }
}

/**
 * Checks locked physical availability for resuming a held sale while excluding
 * the held sale's own reservation exactly once.
 */
export async function validateHoldResumeAvailability(
  db: TenantDb,
  input: {
    tenantId: string
    warehouseId: string
    heldSaleId: string
    demandByItem: Map<string, bigint>
  },
): Promise<Map<string, PhysicalAvailabilityResult>> {
  const normalizedDemand = new Map<string, bigint>()
  for (const [rawItemId, demandMills] of input.demandByItem) {
    if (!isValidUuid(rawItemId)) throw uomError('UOM_REFERENCE_INVALID')
    const itemId = rawItemId.toLowerCase()
    normalizedDemand.set(itemId, (normalizedDemand.get(itemId) ?? ZERO) + demandMills)
  }
  const itemIds = Array.from(normalizedDemand.keys())
  if (itemIds.length === 0) return new Map()

  const availability = await loadLockedPhysicalAvailability(db, {
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    itemIds,
    excludeHeldSaleId: input.heldSaleId,
  })

  for (const [itemId, demandMills] of normalizedDemand) {
    const itemAvailability = availability.get(itemId)
    if (!itemAvailability) throw uomError('UOM_REFERENCE_INVALID')
    checkAvailability(itemAvailability.availableMills, demandMills)
  }

  return availability
}

/**
 * Atomically locks, verifies (existence, branch scope, optional warehouse, and
 * revision), and deletes a held sale inside the caller's transaction.
 */
export async function consumeLockedHeldSale(
  tx: TenantDb,
  input: {
    tenantId: string
    heldSaleId: string
    expectedRevision?: string | null
    warehouseId?: string | null
    scope: BranchScope
  },
): Promise<typeof heldSales.$inferSelect> {
  if (!isValidUuid(input.tenantId) || !isValidUuid(input.heldSaleId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }

  const [existing] = await tx
    .select()
    .from(heldSales)
    .where(and(eq(heldSales.id, input.heldSaleId), eq(heldSales.tenantId, input.tenantId)))
    .for('update')

  if (!existing) {
    throw uomError('UOM_REFERENCE_INVALID', 'Held sale is no longer available')
  }

  requireBranchAccess(input.scope, existing.branchId)

  if (input.warehouseId !== undefined) {
    const expectedWarehouse = input.warehouseId === null ? null : input.warehouseId.toLowerCase()
    const actualWarehouse = existing.warehouseId ? existing.warehouseId.toLowerCase() : null
    if (actualWarehouse !== expectedWarehouse) {
      throw uomError('UOM_REFERENCE_INVALID', 'Held sale does not belong to this warehouse')
    }
  }

  if (input.expectedRevision !== undefined) {
    if (!sameHoldRevision(existing.expiresAt, input.expectedRevision)) {
      throw uomError('UOM_CONFIG_STALE', 'Held sale was changed by another cashier')
    }
  }

  const [deleted] = await tx
    .delete(heldSales)
    .where(and(eq(heldSales.id, input.heldSaleId), eq(heldSales.tenantId, input.tenantId)))
    .returning()

  if (!deleted) {
    throw uomError('UOM_REFERENCE_INVALID', 'Held sale is no longer available')
  }

  return deleted
}
