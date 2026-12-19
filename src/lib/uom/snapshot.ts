import { uomError, isUomError } from './errors'
import {
  parseConversionFactor,
  parseQuantityIncrement,
  parseExactDecimal,
  formatConversionFactor,
  formatQuantityIncrement,
  exactDecimalsEqual,
  pow10,
} from './decimal'
import {
  assertQuantityIncrement,
  convertToBaseExact,
  formatBaseQuantity,
  parseQuantity,
  requireInventoryQuantity,
  exactRatioOfDecimal,
} from './quantity'
import type {
  BaseQuantity,
  ConversionFactor,
  ExactDecimal,
  StructuredUnitSnapshot,
} from './types'

export const UOM_METADATA_KEYS = [
  'itemUnitId',
  'unitCode',
  'baseUnitCode',
  'unitVersion',
  'conversionFactor',
  'quantityIncrement',
  'baseQuantity',
  'pricingBaseAmount',
  'measuredQuantity',
  'measurementUnitCode',
] as const

const HELD_SNAPSHOT_KEYS = [
  'itemUnitId',
  'unitCode',
  'baseUnitCode',
  'unitVersion',
  'conversionFactor',
  'quantityIncrement',
  'baseQuantity',
] as const

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ZERO = BigInt(0)
const ONE = BigInt(1)

export type RootContractVersion = 'legacy' | 'v1'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function hasOwnKey(value: unknown, key: string): boolean {
  return isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, key)
}

export function hasUomMetadata(line: unknown): boolean {
  return isPlainObject(line) && UOM_METADATA_KEYS.some((key) => hasOwnKey(line, key))
}

/**
 * Reads the root uomContractVersion before any null/blank preprocessing.
 * Only an absent marker and integer 1 are accepted.
 */
export function readRootContractVersion(raw: unknown): RootContractVersion {
  if (!isPlainObject(raw)) throw uomError('UOM_SNAPSHOT_INVALID', 'The request body must be an object')
  if (!hasOwnKey(raw, 'uomContractVersion')) return 'legacy'
  const value = raw.uomContractVersion
  if (typeof value !== 'number' || !Number.isInteger(value) || value !== 1) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1')
  }
  return 'v1'
}

export function rejectMisplacedVersionFields(line: unknown): void {
  if (hasOwnKey(line, 'uomContractVersion')) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'uomContractVersion must be sent at the request root only')
  }
}

export interface StructuredLineSelection {
  itemUnitId: string
  unitVersion: number
  conversionFactor?: ConversionFactor
  baseQuantity?: ExactDecimal
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

export function parseItemUnitId(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0 || !UUID_PATTERN.test(value.trim())) {
    throw uomError('UOM_REFERENCE_INVALID', 'The selected unit mapping is not a valid identifier')
  }
  return value.trim()
}

export function parseUnitVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'unitVersion must be a positive integer')
  }
  return value
}

function parseFactorAssertionValue(value: unknown): ConversionFactor {
  if (typeof value !== 'string') throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor must be decimal text')
  try {
    return parseConversionFactor(value)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor is malformed')
  }
}

function parseBaseQuantityAssertionValue(value: unknown): ExactDecimal {
  if (typeof value !== 'string') throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity must be decimal text')
  try {
    return parseExactDecimal(value, { allowNegative: true, allowZero: true, maxIntegerDigits: 12, maxScale: 6 })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity is malformed')
  }
}

/** Validates a v1 line selection and its optional assertions without legacy fallback. */
export function parseStructuredLineSelection(line: unknown): StructuredLineSelection {
  rejectMisplacedVersionFields(line)
  if (!isPlainObject(line)) throw uomError('UOM_SNAPSHOT_INVALID')
  if (!hasOwnKey(line, 'itemUnitId')) {
    throw uomError('UOM_UNIT_REQUIRED', 'Every eligible line requires itemUnitId in a v1 request')
  }
  const itemUnitId = parseItemUnitId(line.itemUnitId)
  if (!hasOwnKey(line, 'unitVersion')) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'unitVersion is required in a v1 request')
  }
  const unitVersion = parseUnitVersion(line.unitVersion)

  const selection: StructuredLineSelection = { itemUnitId, unitVersion }
  if (hasOwnKey(line, 'conversionFactor')) {
    selection.conversionFactor = parseFactorAssertionValue(line.conversionFactor)
  }
  if (hasOwnKey(line, 'baseQuantity')) {
    selection.baseQuantity = parseBaseQuantityAssertionValue(line.baseQuantity)
  }
  return selection
}

export function assertUnitVersionMatches(
  provided: number,
  expected: number,
  options: { historical?: boolean } = {},
): void {
  if (options.historical) return
  if (!Number.isInteger(provided) || provided <= 0) throw uomError('UOM_SNAPSHOT_INVALID')
  if (provided !== expected) throw uomError('UOM_CONFIG_STALE')
}

export function assertFactorAssertion(
  provided: ConversionFactor | undefined,
  authoritative: ConversionFactor,
): ConversionFactor | undefined {
  if (provided === undefined) return undefined
  if (provided.scaled9 !== authoritative.scaled9) throw uomError('UOM_FACTOR_MISMATCH')
  return provided
}

export function assertBaseQuantityAssertion(
  provided: ExactDecimal | undefined,
  expected: BaseQuantity | bigint,
): ExactDecimal | undefined {
  if (provided === undefined) return undefined
  const expectedMills = typeof expected === 'bigint' ? expected : expected.mills
  const left = provided.coefficient * BigInt(1000)
  const right = expectedMills * pow10(provided.scale)
  if (left !== right) throw uomError('UOM_BASE_QTY_MISMATCH')
  return provided
}

/**
 * Validates an unversioned request. Only a completely metadata-free request is
 * legacy. When metadata exists, explicit mapping references are checked first
 * through the supplied callback so an invalid reference is REFERENCE_INVALID
 * before the missing root marker is reported as SNAPSHOT_INVALID.
 */
export function validateLegacyRequestLines(
  lines: readonly unknown[],
  options: { explicitMappingCheck?: (line: Record<string, unknown>) => void } = {},
): 'legacy' {
  // Explicit mapping references are checked across the whole request before any
  // metadata refusal: an earlier metadata error must not hide a later bad reference.
  const explicitLines: Array<Record<string, unknown>> = []
  for (const line of lines) {
    if (!isPlainObject(line) || !hasOwnKey(line, 'itemUnitId')) continue
    const identifier = line.itemUnitId
    if (typeof identifier !== 'string' || identifier.trim() === '' || !isValidUuid(identifier)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The selected unit mapping is not a valid identifier')
    }
    explicitLines.push(line)
  }
  for (const line of explicitLines) {
    if (!options.explicitMappingCheck) {
      throw uomError('UOM_REFERENCE_INVALID', 'The selected unit mapping could not be verified')
    }
    options.explicitMappingCheck(line)
  }
  for (const line of lines) rejectMisplacedVersionFields(line)
  if (!lines.some(hasUomMetadata)) return 'legacy'
  throw uomError('UOM_SNAPSHOT_INVALID', 'UOM metadata requires uomContractVersion: 1 at the request root')
}

export interface BuildStructuredSnapshotInput {
  itemId?: string
  itemUnitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string | ConversionFactor
  quantityIncrement: string
  unitVersion: number
  quantity: string
  whole?: boolean
  allowNegative?: boolean
}

export function buildStructuredSnapshot(input: BuildStructuredSnapshotInput): StructuredUnitSnapshot {
  if (!isPlainObject(input)) throw uomError('UOM_SNAPSHOT_INVALID')
  if (!isValidUuid(input.itemUnitId)) throw uomError('UOM_SNAPSHOT_INVALID', 'itemUnitId is invalid')
  if (input.itemId !== undefined && !isValidUuid(input.itemId)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'itemId is invalid')
  }
  if (typeof input.unitCode !== 'string' || input.unitCode.trim().length === 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'unitCode is required')
  }
  if (typeof input.baseUnitCode !== 'string' || input.baseUnitCode.trim().length === 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'baseUnitCode is required')
  }
  if (typeof input.unitVersion !== 'number' || !Number.isInteger(input.unitVersion) || input.unitVersion <= 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'unitVersion is invalid')
  }
  if (typeof input.quantityIncrement !== 'string') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'quantityIncrement is invalid')
  }

  let factor: ConversionFactor
  try {
    factor = typeof input.conversionFactor === 'string'
      ? parseConversionFactor(input.conversionFactor)
      : parseConversionFactor(formatConversionFactor(input.conversionFactor))
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor is invalid')
  }
  let increment
  try {
    increment = parseQuantityIncrement(input.quantityIncrement)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'quantityIncrement is invalid')
  }
  if (typeof input.quantity !== 'string') throw uomError('UOM_SNAPSHOT_INVALID', 'quantity is invalid')
  const allowNegative = input.allowNegative ?? false
  let quantity: ExactDecimal
  try {
    quantity = parseQuantity(input.quantity, { allowNegative })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'quantity is invalid')
  }
  assertQuantityIncrement(quantity, increment)
  const base = requireInventoryQuantity(convertToBaseExact(quantity, factor), {
    whole: input.whole ?? false,
    allowNegative,
  })

  return {
    ...(input.itemId !== undefined ? { itemId: input.itemId } : {}),
    itemUnitId: input.itemUnitId,
    unitCode: input.unitCode.trim(),
    baseUnitCode: input.baseUnitCode.trim(),
    conversionFactor: formatConversionFactor(factor),
    quantityIncrement: formatQuantityIncrement(increment),
    unitVersion: input.unitVersion,
    baseQuantity: formatBaseQuantity(base.mills),
  }
}

export interface AcceptedSnapshotValidation {
  snapshot: StructuredUnitSnapshot
  factor: ConversionFactor
  baseMills: bigint
}

/**
 * Validates an accepted structured snapshot. Historical configuration is not
 * consulted: the accepted unit identity, factor, version and base quantity
 * remain authoritative. When quantity is supplied, the stored base quantity
 * must equal the exact conversion so a forged or double-converted quantity is
 * refused.
 */
export function validateAcceptedSnapshot(
  snapshot: unknown,
  options: { quantity?: unknown } = {},
): AcceptedSnapshotValidation {
  if (!isPlainObject(snapshot)) throw uomError('UOM_SNAPSHOT_INVALID', 'The snapshot is missing')
  const raw = snapshot as Record<string, unknown>
  for (const key of HELD_SNAPSHOT_KEYS) {
    if (!hasOwnKey(raw, key) || raw[key] === null || raw[key] === undefined) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The conversion snapshot is incomplete')
    }
  }
  if (!isValidUuid(raw.itemUnitId)) throw uomError('UOM_SNAPSHOT_INVALID', 'itemUnitId is invalid')
  if (raw.itemId !== undefined && !isValidUuid(raw.itemId)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'itemId is invalid')
  }
  if (typeof raw.unitCode !== 'string' || raw.unitCode.trim().length === 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'unitCode is invalid')
  }
  if (typeof raw.baseUnitCode !== 'string' || raw.baseUnitCode.trim().length === 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'baseUnitCode is invalid')
  }
  if (typeof raw.unitVersion !== 'number' || !Number.isInteger(raw.unitVersion) || raw.unitVersion <= 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'unitVersion is invalid')
  }
  if (typeof raw.conversionFactor !== 'string' || typeof raw.quantityIncrement !== 'string'
    || typeof raw.baseQuantity !== 'string') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The conversion snapshot must use decimal strings')
  }

  let factor: ConversionFactor
  try {
    factor = parseConversionFactor(raw.conversionFactor)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor is invalid')
  }
  let increment: ReturnType<typeof parseQuantityIncrement>
  try {
    increment = parseQuantityIncrement(raw.quantityIncrement)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'quantityIncrement is invalid')
  }

  let baseDecimal: ExactDecimal
  try {
    baseDecimal = parseExactDecimal(raw.baseQuantity, {
      allowNegative: true,
      allowZero: true,
      maxIntegerDigits: 12,
      maxScale: 6,
    })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity is invalid')
  }
  let baseMills: bigint
  try {
    baseMills = requireInventoryQuantity(exactRatioOfDecimal(baseDecimal), {
      allowNegative: true,
    }).mills
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity is not representable at three decimals')
  }

  if (options.quantity !== undefined) {
    let quantity: ExactDecimal
    try {
      quantity = parseExactDecimal(options.quantity, {
        allowNegative: true,
        allowZero: true,
        maxIntegerDigits: 15,
        maxScale: 12,
      })
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'quantity is invalid')
    }
    // The accepted snapshot carries its own saved increment; restoration must not
    // admit a quantity that the original selection would have refused.
    assertQuantityIncrement(quantity, increment)
    let expectedMills: bigint
    try {
      expectedMills = requireInventoryQuantity(convertToBaseExact(quantity, factor), {
        allowNegative: true,
      }).mills
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The converted quantity is not representable')
    }
    if (expectedMills !== baseMills) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stored base quantity does not match the accepted conversion')
    }
  }

  const normalized: StructuredUnitSnapshot = {
    ...(raw.itemId !== undefined ? { itemId: raw.itemId as string } : {}),
    itemUnitId: raw.itemUnitId as string,
    unitCode: (raw.unitCode as string).trim(),
    baseUnitCode: (raw.baseUnitCode as string).trim(),
    conversionFactor: raw.conversionFactor,
    quantityIncrement: raw.quantityIncrement,
    unitVersion: raw.unitVersion as number,
    baseQuantity: raw.baseQuantity,
  }
  return { snapshot: normalized, factor, baseMills }
}

export function resolveAcceptedBaseQuantity(
  snapshot: unknown,
  enteredQuantity?: unknown,
): AcceptedSnapshotValidation {
  return validateAcceptedSnapshot(snapshot, enteredQuantity === undefined ? {} : { quantity: enteredQuantity })
}

export type HeldSaleLineParse =
  | { mode: 'legacy' }
  | { mode: 'structured'; snapshot: StructuredUnitSnapshot; baseMills: bigint; factor: ConversionFactor }

export function parseHeldSaleLine(raw: unknown): HeldSaleLineParse {
  if (!isPlainObject(raw)) throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
  const hasAny = UOM_METADATA_KEYS.some((key) => hasOwnKey(raw, key))
  if (!hasAny) return { mode: 'legacy' }
  for (const key of HELD_SNAPSHOT_KEYS) {
    if (!hasOwnKey(raw, key)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A partially structured held line is invalid')
    }
  }
  if (!hasOwnKey(raw, 'quantity') || typeof raw.quantity !== 'string') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A structured held line requires a decimal quantity')
  }
  const validated = validateAcceptedSnapshot(raw, { quantity: raw.quantity })
  return { mode: 'structured', snapshot: validated.snapshot, baseMills: validated.baseMills, factor: validated.factor }
}

export function assertExactDecimalEquals(left: ExactDecimal, right: ExactDecimal): boolean {
  return exactDecimalsEqual(left, right)
}

export function hasSnapshotMetadata(value: unknown): boolean {
  return hasOwnKey(value, 'itemUnitId')
}

export function isSnapshotError(error: unknown): boolean {
  return isUomError(error) && error.code.startsWith('UOM_SNAPSHOT')
}

export function nonZeroFactor(factor: ConversionFactor): boolean {
  return factor.scaled9 > ZERO && factor.scaled9 >= ONE
}
