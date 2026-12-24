import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { uomError, type UomErrorCode } from './errors'
import {
  exactDecimalsEqual,
  formatConversionFactor,
  formatQuantityIncrement,
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
} from './decimal'
import { amountFromMinor, minorFromAmount, resolveUnitPrice } from './money'
import { isValidUuid } from './snapshot'
import type { UomQueryable } from './resolve'
import type { ConversionFactor, ConversionContext, QuantityIncrement } from './types'
import {
  acquireUomNamespaceLocks,
  type UomNamespaceKind,
} from './locks'
import {
  assertIdentifierClaimsFree,
  identifierNamespaceEntries,
  normalizeIdentifier,
  type IdentifierClaim,
} from './barcode'
import {
  deriveUnitDefinition,
  normalizeUnitCodeText,
  unitCodeNamespaceEntries,
} from './unit-label'

const ZERO = BigInt(0)
const ONE_FACTOR_SCALED9 = BigInt(1000000000)
const THOUSANDTH_SCALED4 = BigInt(10)
const WHOLE_SCALED4 = BigInt(10000)
const DEFAULT_CURRENCY = 'KWD'

export interface UomActor {
  tenantId: string
  userId: string | null
}

export interface UnitDto {
  id: string
  code: string
  nameEn: string
  nameAr: string
  isActive: boolean
}

interface UnitRow {
  id: string
  code: string
  name_en: string
  name_ar: string
  is_active: boolean
}

interface ItemRow {
  id: string
  name: string
  sku: string | null
  unit: string
  selling_price: string
  cost_price: string
  track_serial_numbers: boolean
  requires_whole_quantity: boolean
  is_active: boolean
  barcode: string | null
  plu_code: string | null
}

interface MappingRow {
  id: string
  item_id: string
  unit_id: string
  conversion_factor: string
  quantity_increment: string
  is_base: boolean
  allow_purchase: boolean
  allow_sale: boolean
  allow_consumption: boolean
  is_default_purchase: boolean
  is_default_sale: boolean
  selling_price: string | null
  barcode: string | null
  is_active: boolean
  version: number
  unit_code: string
  unit_name_en: string
  unit_name_ar: string
  unit_is_active: boolean
}

const MAPPING_SELECT = `
  SELECT m.id, m.item_id, m.unit_id,
         m.conversion_factor::text AS conversion_factor,
         m.quantity_increment::text AS quantity_increment,
         m.is_base, m.allow_purchase, m.allow_sale, m.allow_consumption,
         m.is_default_purchase, m.is_default_sale,
         m.selling_price::text AS selling_price,
         m.barcode, m.is_active, m.version,
         u.code AS unit_code, u.name_en AS unit_name_en, u.name_ar AS unit_name_ar,
         u.is_active AS unit_is_active
  FROM item_units m
  JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
`

const ITEM_SELECT = `
  SELECT id, name, sku, unit,
         selling_price::text AS selling_price,
         cost_price::text AS cost_price,
         track_serial_numbers, requires_whole_quantity, is_active, barcode, plu_code
  FROM items
`

const DOC_LINE_TABLES: ReadonlyArray<{ table: string; itemColumn: string }> = [
  { table: 'sale_items', itemColumn: 'item_id' },
  { table: 'restaurant_order_items', itemColumn: 'item_id' },
  { table: 'recipe_ingredients', itemColumn: 'ingredient_item_id' },
  { table: 'waste_log', itemColumn: 'item_id' },
  { table: 'layaway_items', itemColumn: 'item_id' },
  { table: 'purchase_items', itemColumn: 'item_id' },
  { table: 'purchase_order_items', itemColumn: 'item_id' },
  { table: 'purchase_receipt_items', itemColumn: 'item_id' },
  { table: 'supplier_quotation_items', itemColumn: 'item_id' },
  { table: 'sales_order_items', itemColumn: 'item_id' },
]

const CONVERSION_CONTEXTS: readonly ConversionContext[] = [
  'purchase',
  'sale',
  'consumption',
  'customer-return',
  'supplier-return',
]

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw uomError('UOM_DEFINITION_INVALID')
  }
  return value as Record<string, unknown>
}

function ownKey(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function unitDto(row: UnitRow): UnitDto {
  return {
    id: row.id,
    code: row.code,
    nameEn: row.name_en,
    nameAr: row.name_ar,
    isActive: row.is_active,
  }
}

function unitSnapshot(row: UnitRow): Record<string, unknown> {
  return {
    id: row.id,
    code: row.code,
    nameEn: row.name_en,
    nameAr: row.name_ar,
    isActive: row.is_active,
  }
}

function trimmedString(value: unknown, maxChars: number, required: boolean): string | undefined {
  if (value === undefined || value === null) {
    if (required) throw uomError('UOM_DEFINITION_INVALID')
    return undefined
  }
  if (typeof value !== 'string') throw uomError('UOM_DEFINITION_INVALID')
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    if (required) throw uomError('UOM_DEFINITION_INVALID')
    throw uomError('UOM_DEFINITION_INVALID')
  }
  if (Array.from(trimmed).length > maxChars) throw uomError('UOM_DEFINITION_INVALID')
  return trimmed
}

function optionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'boolean') return value
  throw uomError('UOM_DEFINITION_INVALID')
}

function formatIncrementText(value: string): string {
  return formatQuantityIncrement(parseQuantityIncrement(value))
}

function formatFactorText(value: string): string {
  return formatConversionFactor(parseConversionFactor(value))
}

function isZeroDecimal(value: string | null | undefined): boolean {
  if (value === null || value === undefined || value.trim() === '') return true
  const parsed = parseExactDecimal(value, {
    allowNegative: true,
    allowZero: true,
    maxIntegerDigits: 30,
    maxScale: 13,
  })
  return parsed.coefficient === ZERO
}

function samePrice(left: string | null, right: string | null): boolean {
  if (left === null && right === null) return true
  if (left === null || right === null) return false
  try {
    return exactDecimalsEqual(
      parseExactDecimal(left, { allowNegative: false, allowZero: true, maxIntegerDigits: 14, maxScale: 3 }),
      parseExactDecimal(right, { allowNegative: false, allowZero: true, maxIntegerDigits: 14, maxScale: 3 }),
    )
  } catch {
    return false
  }
}

function normalizeContext(value: string | null | undefined): ConversionContext | null {
  if (value === null || value === undefined || value.trim() === '') return null
  if (!CONVERSION_CONTEXTS.includes(value as ConversionContext)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  return value as ConversionContext
}

function contextAllows(context: ConversionContext, row: MappingRow): boolean {
  if (context === 'purchase' || context === 'supplier-return') return row.allow_purchase
  if (context === 'consumption') return row.allow_consumption
  return row.allow_sale
}

async function loadCurrency(client: UomQueryable, tenantId: string): Promise<string> {
  const { rows } = await client.query<{ currency: string | null }>(
    'SELECT currency FROM tenants WHERE id = $1',
    [tenantId],
  )
  return rows[0]?.currency || DEFAULT_CURRENCY
}

async function loadItem(client: UomQueryable, tenantId: string, itemId: string): Promise<ItemRow | null> {
  const { rows } = await client.query<ItemRow>(
    `${ITEM_SELECT} WHERE tenant_id = $1 AND id = $2`,
    [tenantId, itemId],
  )
  return rows[0] ?? null
}

async function loadMappingRows(
  client: UomQueryable,
  tenantId: string,
  itemId: string,
  lock = false,
): Promise<MappingRow[]> {
  const { rows } = await client.query<MappingRow>(
    `${MAPPING_SELECT} WHERE m.tenant_id = $1 AND m.item_id = $2
     ORDER BY m.is_base DESC, lower(u.code), m.id${lock ? ' FOR UPDATE OF m' : ''}`,
    [tenantId, itemId],
  )
  return rows
}

async function writeAudit(
  client: UomQueryable,
  input: {
    tenantId: string
    userId: string | null
    action: 'create' | 'update' | 'delete'
    entityType: string
    entityId: string
    entityName?: string | null
    description?: string | null
    metadata: Record<string, unknown>
  },
): Promise<void> {
  const userId = input.userId && isValidUuid(input.userId) ? input.userId : null
  await client.query(
    `INSERT INTO activity_logs
       (tenant_id, user_id, action, entity_type, entity_id, entity_name, description, metadata)
     VALUES ($1, $2, $3::activity_action, $4, $5, $6, $7, $8::jsonb)`,
    [
      input.tenantId,
      userId,
      input.action,
      input.entityType,
      input.entityId,
      input.entityName ?? null,
      input.description ?? null,
      JSON.stringify(input.metadata),
    ],
  )
}

function mappingSnapshot(row: MappingRow): Record<string, unknown> {
  return {
    id: row.id,
    unitId: row.unit_id,
    unitCode: row.unit_code,
    conversionFactor: formatFactorText(row.conversion_factor),
    quantityIncrement: formatIncrementText(row.quantity_increment),
    isBase: row.is_base,
    allowPurchase: row.allow_purchase,
    allowSale: row.allow_sale,
    allowConsumption: row.allow_consumption,
    isDefaultPurchase: row.is_default_purchase,
    isDefaultSale: row.is_default_sale,
    sellingPrice: row.selling_price,
    barcode: row.barcode,
    isActive: row.is_active,
    version: Number(row.version),
  }
}

function mappingDto(row: MappingRow, item: ItemRow, currency: string): Record<string, unknown> {
  const factor = parseConversionFactor(row.conversion_factor)
  const price = resolveUnitPrice({
    baseUnitPrice: item.selling_price || '0',
    explicitUnitPrice: row.selling_price,
    currency,
    factor,
  })
  return {
    id: row.id,
    unitId: row.unit_id,
    unitCode: row.unit_code,
    unitNameEn: row.unit_name_en,
    unitNameAr: row.unit_name_ar,
    unitIsActive: row.unit_is_active,
    conversionFactor: formatConversionFactor(factor),
    quantityIncrement: formatIncrementText(row.quantity_increment),
    isBase: row.is_base,
    allowPurchase: row.allow_purchase,
    allowSale: row.allow_sale,
    allowConsumption: row.allow_consumption,
    isDefaultPurchase: row.is_default_purchase,
    isDefaultSale: row.is_default_sale,
    sellingPrice: row.selling_price,
    effectiveSellingPrice: price.unitPrice,
    priceSource: price.source,
    barcode: row.barcode,
    isActive: row.is_active,
    version: Number(row.version),
  }
}

// ==================== VOCABULARY ====================

export async function listUnits(client: UomQueryable, actor: UomActor, active?: boolean): Promise<UnitDto[]> {
  const { rows } = await client.query<UnitRow>(
    `SELECT id, code, name_en, name_ar, is_active FROM units_of_measure
     WHERE tenant_id = $1 AND ($2::boolean IS NULL OR is_active = $2)
     ORDER BY lower(code), code, id`,
    [actor.tenantId, active ?? null],
  )
  return rows.map(unitDto)
}

export async function createUnit(client: UomQueryable, actor: UomActor, input: unknown): Promise<UnitDto> {
  const raw = asRecord(input)
  const code = trimmedString(raw.code, 50, true)!
  const nameEn = trimmedString(raw.nameEn, 100, true)!
  const nameAr = trimmedString(raw.nameAr, 100, true)!
  const isActive = optionalBoolean(raw.isActive) ?? true

  await acquireUomNamespaceLocks(client, actor.tenantId, [{ kind: 'unit-code', value: code }])
  const duplicate = await client.query<{ id: string }>(
    `SELECT id FROM units_of_measure
     WHERE tenant_id = $1 AND lower(btrim(code)) = lower(btrim($2)) LIMIT 1`,
    [actor.tenantId, code],
  )
  if (duplicate.rows.length > 0) throw uomError('UOM_CODE_DUPLICATE')

  const { rows } = await client.query<UnitRow>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar, is_active)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, code, name_en, name_ar, is_active`,
    [actor.tenantId, code, nameEn, nameAr, isActive],
  )
  const created = rows[0]
  await writeAudit(client, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    action: 'create',
    entityType: 'unit_of_measure',
    entityId: created.id,
    entityName: created.code,
    description: 'Created unit of measure',
    metadata: { resourceType: 'unit_of_measure', previous: null, new: unitSnapshot(created) },
  })
  return unitDto(created)
}

export async function updateUnit(
  client: UomQueryable,
  actor: UomActor,
  unitId: string,
  input: unknown,
): Promise<UnitDto> {
  if (!isValidUuid(unitId)) throw uomError('UOM_REFERENCE_INVALID')
  const raw = asRecord(input)
  const nextCodeInput = raw.code === undefined || raw.code === null
    ? undefined
    : trimmedString(raw.code, 50, true)!
  const inputNameEn = raw.nameEn === undefined || raw.nameEn === null
    ? undefined
    : trimmedString(raw.nameEn, 100, true)!
  const inputNameAr = raw.nameAr === undefined || raw.nameAr === null
    ? undefined
    : trimmedString(raw.nameAr, 100, true)!
  const inputIsActive = optionalBoolean(raw.isActive)

  const discovery = await client.query<UnitRow>(
    'SELECT id, code, name_en, name_ar, is_active FROM units_of_measure WHERE tenant_id = $1 AND id = $2',
    [actor.tenantId, unitId],
  )
  if (discovery.rows.length === 0) throw uomError('UOM_REFERENCE_INVALID')
  const initial = discovery.rows[0]
  const lockEntries: Array<{ kind: UomNamespaceKind; value: string }> = [{ kind: 'unit-code', value: initial.code }]
  if (nextCodeInput) lockEntries.push({ kind: 'unit-code', value: nextCodeInput })
  await acquireUomNamespaceLocks(client, actor.tenantId, lockEntries)

  const locked = await client.query<UnitRow>(
    `SELECT id, code, name_en, name_ar, is_active FROM units_of_measure
     WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
    [actor.tenantId, unitId],
  )
  if (locked.rows.length === 0) throw uomError('UOM_REFERENCE_INVALID')
  const existing = locked.rows[0]

  if (nextCodeInput !== undefined && normalizeUnitCodeText(nextCodeInput) !== normalizeUnitCodeText(existing.code)) {
    throw uomError('UOM_DEFINITION_INVALID')
  }
  const nextNameEn = inputNameEn ?? existing.name_en
  const nextNameAr = inputNameAr ?? existing.name_ar
  const nextIsActive = inputIsActive ?? existing.is_active

  if (!nextIsActive && existing.is_active) {
    const activeBase = await client.query<{ id: string }>(
      `SELECT m.id FROM item_units m
       WHERE m.tenant_id = $1 AND m.unit_id = $2 AND m.is_base AND m.is_active LIMIT 1`,
      [actor.tenantId, unitId],
    )
    if (activeBase.rows.length > 0) throw uomError('UOM_BASE_REQUIRED')
    const activeMapping = await client.query<{ id: string }>(
      `SELECT m.id FROM item_units m
       WHERE m.tenant_id = $1 AND m.unit_id = $2 AND m.is_active LIMIT 1`,
      [actor.tenantId, unitId],
    )
    if (activeMapping.rows.length > 0) throw uomError('UOM_UNIT_IN_USE')
  }

  const { rows } = await client.query<UnitRow>(
    `UPDATE units_of_measure
     SET name_en = $3, name_ar = $4, is_active = $5, updated_at = now()
     WHERE tenant_id = $1 AND id = $2
     RETURNING id, code, name_en, name_ar, is_active`,
    [actor.tenantId, unitId, nextNameEn, nextNameAr, nextIsActive],
  )
  const updated = rows[0]
  await writeAudit(client, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    action: 'update',
    entityType: 'unit_of_measure',
    entityId: unitId,
    entityName: updated.code,
    description: 'Updated unit of measure',
    metadata: {
      resourceType: 'unit_of_measure',
      previous: unitSnapshot(existing),
      new: unitSnapshot(updated),
    },
  })
  return unitDto(updated)
}

export async function deleteUnit(client: UomQueryable, actor: UomActor, unitId: string): Promise<void> {
  if (!isValidUuid(unitId)) throw uomError('UOM_REFERENCE_INVALID')
  const discovery = await client.query<UnitRow>(
    'SELECT id, code, name_en, name_ar, is_active FROM units_of_measure WHERE tenant_id = $1 AND id = $2',
    [actor.tenantId, unitId],
  )
  if (discovery.rows.length === 0) throw uomError('UOM_REFERENCE_INVALID')
  await acquireUomNamespaceLocks(client, actor.tenantId, [{ kind: 'unit-code', value: discovery.rows[0].code }])

  const locked = await client.query<UnitRow>(
    `SELECT id, code, name_en, name_ar, is_active FROM units_of_measure
     WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
    [actor.tenantId, unitId],
  )
  if (locked.rows.length === 0) throw uomError('UOM_REFERENCE_INVALID')
  const existing = locked.rows[0]

  const referenced = await client.query<{ id: string }>(
    'SELECT id FROM item_units WHERE tenant_id = $1 AND unit_id = $2 LIMIT 1',
    [actor.tenantId, unitId],
  )
  if (referenced.rows.length > 0) throw uomError('UOM_UNIT_IN_USE')

  await client.query('DELETE FROM units_of_measure WHERE tenant_id = $1 AND id = $2', [actor.tenantId, unitId])
  await writeAudit(client, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    action: 'delete',
    entityType: 'unit_of_measure',
    entityId: unitId,
    entityName: existing.code,
    description: 'Deleted unit of measure',
    metadata: { resourceType: 'unit_of_measure', previous: unitSnapshot(existing), new: null },
  })
}

// ==================== ITEM UNIT CONFIGURATION ====================

export async function getItemUnitsView(
  client: UomQueryable,
  actor: UomActor,
  itemId: string,
  contextInput?: string | null,
): Promise<Record<string, unknown>> {
  if (!isValidUuid(itemId)) throw uomError('UOM_REFERENCE_INVALID')
  const context = normalizeContext(contextInput)
  const item = await loadItem(client, actor.tenantId, itemId)
  if (!item) throw uomError('UOM_REFERENCE_INVALID')
  const currency = await loadCurrency(client, actor.tenantId)
  const rows = await loadMappingRows(client, actor.tenantId, itemId)
  const baseRow = rows.find(row => row.is_base && row.is_active && row.unit_is_active)
    ?? rows.find(row => row.is_base && row.is_active)
    ?? null
  const purchaseDefault = rows.find(row =>
    row.is_default_purchase && row.allow_purchase && row.is_active && row.unit_is_active)
    ?? (baseRow?.unit_is_active && baseRow.allow_purchase ? baseRow : null)
  const saleDefault = rows.find(row =>
    row.is_default_sale && row.allow_sale && row.is_active && row.unit_is_active)
    ?? (baseRow?.unit_is_active && baseRow.allow_sale ? baseRow : null)
  const filtered = context
    ? rows.filter(row => row.is_active && row.unit_is_active && contextAllows(context, row))
    : rows
  return {
    itemId: item.id,
    itemName: item.name,
    itemSku: item.sku,
    unit: item.unit,
    trackSerialNumbers: Boolean(item.track_serial_numbers),
    requiresWholeQuantity: Boolean(item.requires_whole_quantity || item.track_serial_numbers),
    currency,
    context,
    baseUnit: baseRow
      ? {
          itemUnitId: baseRow.id,
          unitId: baseRow.unit_id,
          code: baseRow.unit_code,
          nameEn: baseRow.unit_name_en,
          nameAr: baseRow.unit_name_ar,
          quantityIncrement: formatIncrementText(baseRow.quantity_increment),
        }
      : null,
    defaults: {
      purchase: purchaseDefault ? purchaseDefault.id : null,
      sale: saleDefault ? saleDefault.id : null,
    },
    mappings: filtered.map(row => mappingDto(row, item, currency)),
  }
}

interface Candidate {
  raw: Record<string, unknown>
  rawId: string | null
  unitId: string
  factor: ConversionFactor
  factorText: string
  increment: QuantityIncrement
  incrementText: string
  isBase: boolean
  allowPurchase: boolean
  allowSale: boolean
  allowConsumption: boolean
  isDefaultPurchase: boolean
  isDefaultSale: boolean
  sellingPriceText: string | null
  barcode: string | null
  isActive: boolean
  version: number | null
  relativeToUnitId: string | null
  unit?: UnitRow
  existing?: MappingRow
}

function parseCandidate(raw: Record<string, unknown>, currency: string): Candidate {
  const unitIdRaw = raw.unitId
  if (!isValidUuid(unitIdRaw)) throw uomError('UOM_REFERENCE_INVALID')
  let rawId: string | null = null
  if (raw.id !== undefined && raw.id !== null && raw.id !== '') {
    if (!isValidUuid(raw.id)) throw uomError('UOM_REFERENCE_INVALID')
    rawId = raw.id
  }
  const factor = parseConversionFactor(raw.conversionFactor)
  const increment = parseQuantityIncrement(raw.quantityIncrement)
  let sellingPriceText: string | null = null
  if (raw.sellingPrice !== undefined && raw.sellingPrice !== null && raw.sellingPrice !== '') {
    if (typeof raw.sellingPrice !== 'string' && typeof raw.sellingPrice !== 'number') {
      throw uomError('UOM_PRICE_INVALID')
    }
    sellingPriceText = amountFromMinor(minorFromAmount(raw.sellingPrice, currency), currency)
  }
  let barcode: string | null = null
  if (raw.barcode !== undefined && raw.barcode !== null) {
    if (typeof raw.barcode !== 'string') throw uomError('UOM_DEFINITION_INVALID')
    barcode = normalizeIdentifier(raw.barcode)
  }
  let version: number | null = null
  if (raw.version !== undefined && raw.version !== null) {
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
      throw uomError('UOM_DEFINITION_INVALID')
    }
    version = raw.version
  }
  let relativeToUnitId: string | null = null
  if (raw.relativeToUnitId !== undefined && raw.relativeToUnitId !== null && raw.relativeToUnitId !== '') {
    if (!isValidUuid(raw.relativeToUnitId)) throw uomError('UOM_REFERENCE_INVALID')
    relativeToUnitId = raw.relativeToUnitId
  }
  function flag(key: string, fallback = false): boolean {
    const value = raw[key]
    if (value === undefined) return fallback
    if (typeof value !== 'boolean') throw uomError('UOM_DEFINITION_INVALID')
    return value
  }
  return {
    raw,
    rawId,
    unitId: unitIdRaw,
    factor,
    factorText: formatConversionFactor(factor),
    increment,
    incrementText: formatQuantityIncrement(increment),
    isBase: flag('isBase'),
    allowPurchase: flag('allowPurchase'),
    allowSale: flag('allowSale'),
    allowConsumption: flag('allowConsumption'),
    isDefaultPurchase: flag('isDefaultPurchase'),
    isDefaultSale: flag('isDefaultSale'),
    sellingPriceText,
    barcode,
    isActive: flag('isActive', true),
    version,
    relativeToUnitId,
  }
}

async function assertMappingNotReferenced(
  client: UomQueryable,
  tenantId: string,
  itemUnitId: string,
): Promise<void> {
  for (const entry of DOC_LINE_TABLES) {
    const result = await client.query(
      `SELECT 1 FROM ${entry.table} WHERE tenant_id = $1 AND item_unit_id = $2 LIMIT 1`,
      [tenantId, itemUnitId],
    )
    if (result.rows.length > 0) throw uomError('UOM_UNIT_IN_USE')
  }
  const held = await client.query(
    `SELECT 1 FROM held_sales h WHERE h.tenant_id = $1 AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(
         CASE WHEN jsonb_typeof(h.cart_items) = 'array' THEN h.cart_items ELSE '[]'::jsonb END
       ) e WHERE lower(e->>'itemUnitId') = lower($2)
     ) LIMIT 1`,
    [tenantId, itemUnitId],
  )
  if (held.rows.length) throw uomError('UOM_UNIT_IN_USE')
}

async function assertBaseReplacementAllowed(
  client: UomQueryable,
  tenantId: string,
  itemId: string,
): Promise<void> {
  const stockRows = await client.query<{ current_stock: string; reserved_stock: string }>(
    `SELECT current_stock::text AS current_stock, reserved_stock::text AS reserved_stock
     FROM warehouse_stock
     WHERE tenant_id = $1 AND item_id = $2
     ORDER BY warehouse_id
     FOR UPDATE`,
    [tenantId, itemId],
  )
  for (const row of stockRows.rows) {
    if (!isZeroDecimal(row.current_stock) || !isZeroDecimal(row.reserved_stock)) {
      throw uomError('UOM_BASE_LOCKED')
    }
  }
  const serialRows = await client.query<{ id: string }>(
    `SELECT id FROM item_serial_numbers
     WHERE tenant_id = $1 AND item_id = $2
     ORDER BY id
     FOR UPDATE`,
    [tenantId, itemId],
  )
  if (serialRows.rows.length > 0) throw uomError('UOM_BASE_LOCKED')

  const checks: string[] = [
    'SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND item_id = $2 LIMIT 1',
    'SELECT 1 FROM item_cost_history WHERE tenant_id = $1 AND item_id = $2 LIMIT 1',
    'SELECT 1 FROM item_batches WHERE tenant_id = $1 AND item_id = $2 LIMIT 1',
    'SELECT 1 FROM work_order_parts WHERE tenant_id = $1 AND item_id = $2 LIMIT 1',
    `SELECT 1 FROM held_sales h
     WHERE h.tenant_id = $1 AND jsonb_typeof(h.cart_items) = 'array'
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(h.cart_items) e
         WHERE lower(e->>'itemId') = lower($2)
       )
     LIMIT 1`,
    ...DOC_LINE_TABLES.map(entry =>
      `SELECT 1 FROM ${entry.table} WHERE tenant_id = $1 AND ${entry.itemColumn} = $2 LIMIT 1`),
  ]
  for (const text of checks) {
    const result = await client.query(text, [tenantId, itemId])
    if (result.rows.length > 0) throw uomError('UOM_BASE_LOCKED')
  }
}

export async function configureItemUnits(
  client: UomQueryable,
  actor: UomActor,
  itemId: string,
  input: unknown,
): Promise<Record<string, unknown>> {
  if (!isValidUuid(itemId)) throw uomError('UOM_REFERENCE_INVALID')
  const body = asRecord(input)
  const itemDiscovery = await loadItem(client, actor.tenantId, itemId)
  if (!itemDiscovery) throw uomError('UOM_REFERENCE_INVALID')

  let requestedWhole: boolean | undefined
  if (ownKey(body, 'requiresWholeQuantity') && body.requiresWholeQuantity !== undefined) {
    if (typeof body.requiresWholeQuantity !== 'boolean') throw uomError('UOM_DEFINITION_INVALID')
    requestedWhole = body.requiresWholeQuantity
  }
  if (!Array.isArray(body.mappings)) throw uomError('UOM_DEFINITION_INVALID')
  const rawMappings = body.mappings as unknown[]
  const currency = await loadCurrency(client, actor.tenantId)
  const candidates: Candidate[] = rawMappings.map((entry) => parseCandidate(asRecord(entry), currency))

  const existingDiscovery = await loadMappingRows(client, actor.tenantId, itemId)
  const identifierLockValues: Array<string | null> = [
    itemDiscovery.barcode,
    itemDiscovery.plu_code,
    ...existingDiscovery.map(row => row.barcode),
    ...candidates.map(candidate => candidate.barcode),
  ]
  const namespaceEntries: Array<{ kind: UomNamespaceKind; value: string }> = [
    ...identifierNamespaceEntries(identifierLockValues),
  ]
  if (namespaceEntries.length > 0) {
    await acquireUomNamespaceLocks(client, actor.tenantId, namespaceEntries)
  }

  const lockedItemResult = await client.query<ItemRow>(
    `${ITEM_SELECT} WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
    [actor.tenantId, itemId],
  )
  if (lockedItemResult.rows.length === 0) throw uomError('UOM_REFERENCE_INVALID')
  const item = lockedItemResult.rows[0]
  const effectiveWhole = Boolean(item.track_serial_numbers)
    || (requestedWhole ?? Boolean(item.requires_whole_quantity))
  if ((item.barcode ?? null) !== (itemDiscovery.barcode ?? null)
    || (item.plu_code ?? null) !== (itemDiscovery.plu_code ?? null)) {
    throw uomError('UOM_CONFIG_STALE')
  }

  const rawIds = new Map<string, string>()
  for (const candidate of candidates) {
    if (candidate.rawId) rawIds.set(candidate.rawId.toLowerCase(), candidate.rawId)
  }
  if (rawIds.size > 0) {
    const owned = await client.query<{ id: string; item_id: string }>(
      `SELECT id, item_id FROM item_units
       WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [actor.tenantId, Array.from(rawIds.values())],
    )
    const ownedById = new Map(owned.rows.map(row => [row.id.toLowerCase(), row]))
    for (const candidate of candidates) {
      if (!candidate.rawId) continue
      const found = ownedById.get(candidate.rawId.toLowerCase())
      if (!found) throw uomError('UOM_REFERENCE_INVALID')
      if (found.item_id.toLowerCase() !== itemId.toLowerCase()) throw uomError('UOM_ITEM_MISMATCH')
    }
  }

  const unitIdSet = new Map<string, string>()
  for (const candidate of candidates) unitIdSet.set(candidate.unitId.toLowerCase(), candidate.unitId)
  for (const row of existingDiscovery) unitIdSet.set(row.unit_id.toLowerCase(), row.unit_id)
  const unitById = new Map<string, UnitRow>()
  if (unitIdSet.size > 0) {
    const unitsResult = await client.query<UnitRow>(
      `SELECT id, code, name_en, name_ar, is_active FROM units_of_measure
       WHERE tenant_id = $1 AND id = ANY($2::uuid[])
       ORDER BY id
       FOR UPDATE`,
      [actor.tenantId, Array.from(unitIdSet.values())],
    )
    for (const row of unitsResult.rows) unitById.set(row.id.toLowerCase(), row)
  }
  for (const candidate of candidates) {
    const unit = unitById.get(candidate.unitId.toLowerCase())
    if (!unit) throw uomError('UOM_REFERENCE_INVALID')
    candidate.unit = unit
  }

  await client.query(
    `SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 ORDER BY id FOR UPDATE`,
    [actor.tenantId, itemId],
  )
  const existing = await loadMappingRows(client, actor.tenantId, itemId)
  const discovered = new Map(existingDiscovery.map(row => [row.id, row]))
  if (existing.length !== discovered.size || existing.some(row => {
    const before = discovered.get(row.id)
    return !before || before.barcode !== row.barcode || before.version !== row.version
  })) throw uomError('UOM_CONFIG_STALE')

  const seenUnitIds = new Map<string, boolean>()
  for (const candidate of candidates) {
    const key = candidate.unitId.toLowerCase()
    if (seenUnitIds.has(key)) throw uomError('UOM_MAPPING_DUPLICATE')
    seenUnitIds.set(key, true)
  }

  const existingById = new Map(existing.map(row => [row.id.toLowerCase(), row]))
  const matchedExistingIds = new Set<string>()
  for (const candidate of candidates) {
    if (candidate.rawId) {
      const matched = existingById.get(candidate.rawId.toLowerCase())
      if (!matched) throw uomError('UOM_REFERENCE_INVALID')
      if (matched.unit_id.toLowerCase() !== candidate.unitId.toLowerCase()) {
        throw uomError('UOM_DEFINITION_INVALID')
      }
      candidate.existing = matched
      matchedExistingIds.add(matched.id.toLowerCase())
    } else {
      const sameUnit = existing.find(row => row.unit_id.toLowerCase() === candidate.unitId.toLowerCase())
      if (sameUnit) throw uomError('UOM_MAPPING_DUPLICATE')
    }
  }

  const baseCandidates = candidates.filter(candidate => candidate.isBase)
  if (baseCandidates.length === 0) throw uomError('UOM_BASE_REQUIRED')
  if (baseCandidates.length > 1) throw uomError('UOM_BASE_DUPLICATE')
  const finalBase = baseCandidates[0]
  if (finalBase.factor.scaled9 !== ONE_FACTOR_SCALED9) throw uomError('UOM_BASE_FACTOR_INVALID')
  if (!finalBase.isActive) throw uomError('UOM_BASE_REQUIRED')
  if (finalBase.sellingPriceText !== null) throw uomError('UOM_DEFINITION_INVALID')

  for (const candidate of candidates) {
    if (candidate.isDefaultPurchase && (!candidate.isActive || !candidate.allowPurchase)) {
      throw uomError('UOM_DEFAULT_INVALID')
    }
    if (candidate.isDefaultSale && (!candidate.isActive || !candidate.allowSale)) {
      throw uomError('UOM_DEFAULT_INVALID')
    }
  }
  if (candidates.filter(candidate => candidate.isDefaultPurchase).length > 1) {
    throw uomError('UOM_DEFAULT_DUPLICATE')
  }
  if (candidates.filter(candidate => candidate.isDefaultSale).length > 1) {
    throw uomError('UOM_DEFAULT_DUPLICATE')
  }

  for (const candidate of candidates) {
    if (!candidate.allowPurchase && !candidate.allowSale) continue
    if (candidate.increment.scaled4 % THOUSANDTH_SCALED4 !== ZERO) {
      throw uomError('UOM_INCREMENT_INVALID')
    }
  }

  for (const candidate of candidates) {
    if (candidate.relativeToUnitId
      && candidate.relativeToUnitId.toLowerCase() !== finalBase.unitId.toLowerCase()) {
      throw uomError('UOM_CONVERSION_CHAIN')
    }
  }

  for (const candidate of candidates) {
    const unit = candidate.unit!
    const isNew = !candidate.existing
    const identityChanged = isNew
      || candidate.existing!.unit_id.toLowerCase() !== candidate.unitId.toLowerCase()
      || Boolean(candidate.existing!.is_base) !== candidate.isBase
    const barcodeChanged = isNew
      || normalizeIdentifier(candidate.existing!.barcode) !== candidate.barcode
    const newClaim = identityChanged || barcodeChanged
    if (candidate.barcode !== null && newClaim && (!candidate.isActive || !unit.is_active)) {
      throw uomError('UOM_UNIT_INACTIVE')
    }
    if (candidate.isActive && !unit.is_active
      && (isNew || !candidate.existing!.is_active
        || candidate.existing!.unit_id.toLowerCase() !== candidate.unitId.toLowerCase())) {
      throw uomError('UOM_UNIT_INACTIVE')
    }
  }

  const currentBase = existing.find(row => row.is_base && row.is_active)
    ?? existing.find(row => row.is_base)
    ?? null
  const baseReplacement = !currentBase
    || finalBase.unitId.toLowerCase() !== currentBase.unit_id.toLowerCase()
    || !finalBase.existing
    || finalBase.existing.id.toLowerCase() !== currentBase.id.toLowerCase()

  if (baseReplacement) {
    const presentExistingIds = new Set<string>()
    for (const candidate of candidates) {
      if (candidate.existing) presentExistingIds.add(candidate.existing.id.toLowerCase())
    }
    for (const row of existing) {
      const isOldBase = row.is_base && row.is_active
      if (!isOldBase && !presentExistingIds.has(row.id.toLowerCase())) {
        throw uomError('UOM_DEFINITION_INVALID')
      }
    }
    for (const candidate of candidates) {
      if (!candidate.existing) continue
      for (const key of ['id', 'version', 'sellingPrice', 'barcode']) {
        if (!ownKey(candidate.raw, key)) throw uomError('UOM_DEFINITION_INVALID')
      }
    }
    await assertBaseReplacementAllowed(client, actor.tenantId, itemId)
  }

  const claims: IdentifierClaim[] = []
  const seenBarcodes = new Map<string, boolean>()
  for (const candidate of candidates) {
    if (candidate.barcode === null) continue
    if (seenBarcodes.has(candidate.barcode)) throw uomError('UOM_BARCODE_DUPLICATE')
    seenBarcodes.set(candidate.barcode, true)
    claims.push({
      source: 'mapping-barcode',
      value: candidate.barcode,
      itemId,
      itemUnitId: candidate.existing ? candidate.existing.id : null,
      isBase: candidate.isBase,
    })
  }
  if (claims.length > 0) {
    await assertIdentifierClaimsFree(client, actor.tenantId, claims, {
      ignoreItemUnitIds: existing.map(row => row.id),
    })
  }

  const updates: Array<{ candidate: Candidate; existing: MappingRow; targetVersion: number }> = []
  const inserts: Candidate[] = []
  for (const candidate of candidates) {
    const matched = candidate.existing
    if (!matched) {
      inserts.push(candidate)
      continue
    }
    const changed = parseConversionFactor(matched.conversion_factor).scaled9 !== candidate.factor.scaled9
      || parseQuantityIncrement(matched.quantity_increment).scaled4 !== candidate.increment.scaled4
      || matched.is_base !== candidate.isBase
      || matched.allow_purchase !== candidate.allowPurchase
      || matched.allow_sale !== candidate.allowSale
      || matched.allow_consumption !== candidate.allowConsumption
      || matched.is_default_purchase !== candidate.isDefaultPurchase
      || matched.is_default_sale !== candidate.isDefaultSale
      || !samePrice(matched.selling_price, candidate.sellingPriceText)
      || normalizeIdentifier(matched.barcode) !== candidate.barcode
      || matched.is_active !== candidate.isActive
    if (changed || baseReplacement) {
      if (candidate.version === null || candidate.version !== Number(matched.version)) {
        throw uomError('UOM_CONFIG_STALE')
      }
      updates.push({ candidate, existing: matched, targetVersion: Number(matched.version) + 1 })
    }
  }

  const omitted = existing.filter(row => !matchedExistingIds.has(row.id.toLowerCase()))
  for (const row of omitted) {
    await assertMappingNotReferenced(client, actor.tenantId, row.id)
  }

  for (const row of omitted) {
    await client.query('DELETE FROM item_units WHERE tenant_id = $1 AND id = $2 AND item_id = $3', [
      actor.tenantId,
      row.id,
      itemId,
    ])
  }

  // Release outgoing claims before assigning any incoming ones, including cycles.
  // The base integrity check is deferred. Each physical update advances version.
  const incoming = updates.map(entry => entry.candidate)
  for (const entry of updates) {
    const { existing: old, candidate: next } = entry
    const base = old.is_base && !next.isBase && incoming.some(c => c.isBase)
    const purchase = old.is_default_purchase && !next.isDefaultPurchase && incoming.some(c => c.isDefaultPurchase)
    const sale = old.is_default_sale && !next.isDefaultSale && incoming.some(c => c.isDefaultSale)
    const barcode = normalizeIdentifier(old.barcode)
    const release = barcode !== null && barcode !== next.barcode && (base || seenBarcodes.has(barcode))
    if (!base && !purchase && !sale && !release) continue
    await client.query(
      `UPDATE item_units SET is_base = is_base AND NOT $4,
         is_default_purchase = is_default_purchase AND NOT $5,
         is_default_sale = is_default_sale AND NOT $6,
         barcode = CASE WHEN $7 THEN NULL ELSE barcode END
       WHERE tenant_id = $1 AND item_id = $2 AND id = $3`,
      [actor.tenantId, itemId, old.id, base, purchase, sale, release],
    )
    entry.targetVersion++
  }

  for (const entry of updates) {
    const candidate = entry.candidate
    await client.query(
      `UPDATE item_units
       SET conversion_factor = $3::numeric,
           quantity_increment = $4::numeric,
           is_base = $5,
           allow_purchase = $6,
           allow_sale = $7,
           allow_consumption = $8,
           is_default_purchase = $9,
           is_default_sale = $10,
           selling_price = $11::numeric,
           barcode = $12::varchar,
           is_active = $13,
           version = $14,
           updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND item_id = $15`,
      [
        actor.tenantId,
        entry.existing.id,
        candidate.factorText,
        candidate.incrementText,
        candidate.isBase,
        candidate.allowPurchase,
        candidate.allowSale,
        candidate.allowConsumption,
        candidate.isDefaultPurchase,
        candidate.isDefaultSale,
        candidate.sellingPriceText,
        candidate.barcode,
        candidate.isActive,
        entry.targetVersion,
        itemId,
      ],
    )
  }

  for (const candidate of inserts) {
    await client.query(
      `INSERT INTO item_units
         (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption,
          is_default_purchase, is_default_sale, selling_price, barcode, is_active, version)
       VALUES ($1, $2, $3, $4::numeric, $5::numeric,
               $6, $7, $8, $9, $10, $11, $12::numeric, $13::varchar, $14, 1)`,
      [
        actor.tenantId,
        itemId,
        candidate.unitId,
        candidate.factorText,
        candidate.incrementText,
        candidate.isBase,
        candidate.allowPurchase,
        candidate.allowSale,
        candidate.allowConsumption,
        candidate.isDefaultPurchase,
        candidate.isDefaultSale,
        candidate.sellingPriceText,
        candidate.barcode,
        candidate.isActive,
      ],
    )
  }

  const nextUnit = baseReplacement && finalBase.unit ? finalBase.unit.code : item.unit
  const itemRequiresChanged = Boolean(item.requires_whole_quantity) !== effectiveWhole
  const itemUnitChanged = nextUnit !== item.unit
  if (itemRequiresChanged || itemUnitChanged) {
    await client.query(
      `UPDATE items
       SET unit = $3, requires_whole_quantity = $4, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [actor.tenantId, itemId, nextUnit, effectiveWhole],
    )
  }

  const finalRows = await loadMappingRows(client, actor.tenantId, itemId)
  await writeAudit(client, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    action: 'update',
    entityType: 'item',
    entityId: itemId,
    entityName: item.name,
    description: 'Updated item units',
    metadata: {
      resourceType: 'item_units',
      itemId,
      previous: {
        requiresWholeQuantity: Boolean(item.requires_whole_quantity),
        unit: item.unit,
        mappings: existing.map(mappingSnapshot),
      },
      new: {
        requiresWholeQuantity: effectiveWhole,
        unit: nextUnit,
        mappings: finalRows.map(mappingSnapshot),
      },
    },
  })

  return getItemUnitsView(client, actor, itemId, null)
}

export async function deleteItemUnit(
  client: UomQueryable,
  actor: UomActor,
  itemId: string,
  itemUnitRef: string,
): Promise<{ deleted: true; itemUnitId: string; unitId: string }> {
  if (!isValidUuid(itemId) || !isValidUuid(itemUnitRef)) throw uomError('UOM_REFERENCE_INVALID')
  const item = await loadItem(client, actor.tenantId, itemId)
  if (!item) throw uomError('UOM_REFERENCE_INVALID')

  const discovery = await client.query<{ id: string; item_id: string; barcode: string | null }>(
    'SELECT id, item_id, barcode FROM item_units WHERE tenant_id = $1 AND id = $2',
    [actor.tenantId, itemUnitRef],
  )
  const mappingDiscovery = discovery.rows[0]
  if (!mappingDiscovery) throw uomError('UOM_REFERENCE_INVALID')
  if (mappingDiscovery.item_id.toLowerCase() !== itemId.toLowerCase()) throw uomError('UOM_ITEM_MISMATCH')

  if (mappingDiscovery.barcode) {
    await acquireUomNamespaceLocks(client, actor.tenantId, identifierNamespaceEntries([mappingDiscovery.barcode]))
  }
  await client.query('SELECT id FROM items WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [actor.tenantId, itemId])
  await client.query(
    'SELECT id FROM item_units WHERE tenant_id = $1 AND id = $2 ORDER BY id FOR UPDATE',
    [actor.tenantId, itemUnitRef],
  )
  const rows = await loadMappingRows(client, actor.tenantId, itemId)
  const mapping = rows.find(row => row.id.toLowerCase() === itemUnitRef.toLowerCase())
  if (!mapping) throw uomError('UOM_REFERENCE_INVALID')
  if (mapping.is_base) throw uomError('UOM_BASE_REQUIRED')

  await assertMappingNotReferenced(client, actor.tenantId, mapping.id)
  const previous = rows.map(mappingSnapshot)
  await client.query('DELETE FROM item_units WHERE tenant_id = $1 AND id = $2 AND item_id = $3', [
    actor.tenantId,
    mapping.id,
    itemId,
  ])
  const remaining = await loadMappingRows(client, actor.tenantId, itemId)
  await writeAudit(client, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    action: 'update',
    entityType: 'item',
    entityId: itemId,
    entityName: item.name,
    description: 'Removed item unit mapping',
    metadata: {
      resourceType: 'item_units',
      itemId,
      previous: {
        requiresWholeQuantity: Boolean(item.requires_whole_quantity),
        unit: item.unit,
        mappings: previous,
      },
      new: {
        requiresWholeQuantity: Boolean(item.requires_whole_quantity),
        unit: item.unit,
        mappings: remaining.map(mappingSnapshot),
      },
    },
  })
  return { deleted: true, itemUnitId: mapping.id, unitId: mapping.unit_id }
}

// ==================== ITEM ROUTE HELPERS ====================

export async function prelockItemNamespaces(
  client: UomQueryable,
  tenantId: string,
  identifiers: ReadonlyArray<string | null | undefined>,
  unitLabels: ReadonlyArray<string | null | undefined> = [],
): Promise<void> {
  const entries: Array<{ kind: UomNamespaceKind; value: string }> = [
    ...identifierNamespaceEntries(identifiers),
    ...unitLabels.flatMap(label => unitCodeNamespaceEntries(label)),
  ]
  if (entries.length === 0) return
  await acquireUomNamespaceLocks(client, tenantId, entries)
}

export async function assertItemIdentifierClaims(
  client: UomQueryable,
  tenantId: string,
  itemId: string | null,
  barcode: string | null,
  pluCode: string | null,
): Promise<void> {
  const claims: IdentifierClaim[] = []
  if (barcode) claims.push({ source: 'item-barcode', value: barcode, itemId })
  if (pluCode) claims.push({ source: 'item-plu', value: pluCode, itemId })
  if (claims.length === 0) return
  await assertIdentifierClaimsFree(client, tenantId, claims)
}

export async function writeItemIdentifierAudit(
  client: UomQueryable,
  input: {
    tenantId: string
    userId: string | null
    action: 'create' | 'update'
    itemId: string
    itemName: string
    previous: { barcode: string | null; pluCode: string | null }
    next: { barcode: string | null; pluCode: string | null }
  },
): Promise<void> {
  await writeAudit(client, {
    tenantId: input.tenantId,
    userId: input.userId,
    action: input.action,
    entityType: 'item',
    entityId: input.itemId,
    entityName: input.itemName,
    description: input.action === 'create' ? 'Created item identifiers' : 'Updated item identifiers',
    metadata: {
      resourceType: 'item_identifiers',
      previous: input.previous,
      new: input.next,
    },
  })
}

export async function ensureItemBaseForEffectiveWhole(
  client: UomQueryable,
  tenantId: string,
  itemId: string,
  effectiveWhole: boolean,
): Promise<void> {
  if (!effectiveWhole) return
  const { rows } = await client.query<{ id: string; unit_id: string; quantity_increment: string }>(
    `SELECT id, unit_id, quantity_increment::text AS quantity_increment
     FROM item_units
     WHERE tenant_id = $1 AND item_id = $2 AND is_base AND is_active
     LIMIT 1`,
    [tenantId, itemId],
  )
  if (rows.length === 0) return
  const base = rows[0]
  const increment = parseQuantityIncrement(base.quantity_increment)
  if (increment.scaled4 % WHOLE_SCALED4 === ZERO) return
  await client.query('DELETE FROM item_units WHERE tenant_id = $1 AND id = $2 AND item_id = $3', [
    tenantId,
    base.id,
    itemId,
  ])
  await client.query(
    `INSERT INTO item_units
       (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption,
        is_default_purchase, is_default_sale, is_active, version)
     VALUES ($1, $2, $3, 1, '1.0000', true, true, true, true, false, false, true, 1)`,
    [tenantId, itemId, base.unit_id],
  )
}

// 11b, after all item locks. Include every code probed by uom_prepare_item_unit_locks.
export async function lockItemUnits(
  db: TenantDb, tenantId: string, ids: string[], labels: string[] = [],
) {
  if (!ids.length && !labels.length) return
  const items = sql`SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)`
  await db.execute(sql`
    WITH labels AS (
      SELECT btrim(value) AS label FROM jsonb_array_elements_text(${JSON.stringify(labels)}::jsonb)
    ), codes AS (
      SELECT unnest(ARRAY[d.code, left(label, 50),
        left(label, 41) || '-' || substr(md5(lower(label)), 1, 8)]) AS code
      FROM labels CROSS JOIN LATERAL public.uom_unit_definition(label) d
    )
    SELECT u.id FROM units_of_measure u
    WHERE u.tenant_id = ${tenantId} AND (
      lower(btrim(u.code)) IN (SELECT lower(btrim(code)) FROM codes)
      OR u.id IN (SELECT m.unit_id FROM item_units m
                  WHERE m.tenant_id = ${tenantId} AND m.item_id IN (${items}))
    ) ORDER BY u.id FOR UPDATE
  `)
  if (ids.length) await db.execute(sql`
    SELECT id FROM item_units WHERE tenant_id = ${tenantId} AND item_id IN (${items})
    ORDER BY id FOR UPDATE
  `)
}

export async function bumpDerivedPrices(
  db: TenantDb, tenantId: string, itemId: string, before: string, after: string,
) {
  if (samePrice(before, after)) return
  await db.execute(sql`
    UPDATE item_units SET version = version + 1, updated_at = now()
    WHERE tenant_id = ${tenantId} AND item_id = ${itemId} AND selling_price IS NULL
  `)
}

export async function assertWholeQuantityMappings(
  client: UomQueryable,
  tenantId: string,
  itemId: string,
  effectiveWhole: boolean,
): Promise<void> {
  if (!effectiveWhole) return
  const { rows } = await client.query<{
    id: string
    quantity_increment: string
    allow_purchase: boolean
    allow_sale: boolean
  }>(
    `SELECT id, quantity_increment::text AS quantity_increment, allow_purchase, allow_sale
     FROM item_units
     WHERE tenant_id = $1 AND item_id = $2
     ORDER BY id`,
    [tenantId, itemId],
  )
  for (const row of rows) {
    if (!row.allow_purchase && !row.allow_sale) continue
    const increment = parseQuantityIncrement(row.quantity_increment)
    if (increment.scaled4 % THOUSANDTH_SCALED4 !== ZERO) throw uomError('UOM_INCREMENT_INVALID')
  }
}

async function findUnitByCode(
  client: UomQueryable,
  tenantId: string,
  code: string,
  lock: boolean,
): Promise<UnitRow | null> {
  const { rows } = await client.query<UnitRow>(
    `SELECT id, code, name_en, name_ar, is_active FROM units_of_measure
     WHERE tenant_id = $1 AND lower(btrim(code)) = lower(btrim($2))
     ORDER BY created_at, id
     LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [tenantId, code],
  )
  return rows[0] ?? null
}

export async function applyItemBaseLabelChange(
  client: UomQueryable,
  actor: UomActor,
  input: {
    itemId: string
    itemName: string
    desiredLabel: string
    effectiveWhole: boolean
    previousUnitLabel: string
    previousRequiresWholeQuantity: boolean
  },
): Promise<{ switched: boolean }> {
  const definition = deriveUnitDefinition(input.desiredLabel)
  const discovery = await loadMappingRows(client, actor.tenantId, input.itemId)
  const discoveryBase = discovery.find(row => row.is_base && row.is_active)
    ?? discovery.find(row => row.is_base)
    ?? null
  if (discoveryBase && normalizeUnitCodeText(discoveryBase.unit_code) === normalizeUnitCodeText(definition.code)) {
    return { switched: false }
  }

  let target = await findUnitByCode(client, actor.tenantId, definition.code, true)
  await client.query(
    'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 ORDER BY id FOR UPDATE',
    [actor.tenantId, input.itemId],
  )
  const existing = await loadMappingRows(client, actor.tenantId, input.itemId)
  const currentBase = existing.find(row => row.is_base && row.is_active)
    ?? existing.find(row => row.is_base)
    ?? null
  if (currentBase && normalizeUnitCodeText(currentBase.unit_code) === normalizeUnitCodeText(definition.code)) {
    return { switched: false }
  }
  await assertBaseReplacementAllowed(client, actor.tenantId, input.itemId)
  if (existing.length > 1) throw uomError('UOM_DEFINITION_INVALID')

  if (!target) {
    const inserted = await client.query<UnitRow>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar, is_active)
       VALUES ($1, $2, $3, $4, true)
       RETURNING id, code, name_en, name_ar, is_active`,
      [actor.tenantId, definition.code, definition.nameEn, definition.nameAr],
    )
    target = inserted.rows[0]
  } else if (!target.is_active) {
    await client.query(
      'UPDATE units_of_measure SET is_active = true, updated_at = now() WHERE tenant_id = $1 AND id = $2',
      [actor.tenantId, target.id],
    )
    target = { ...target, is_active: true }
  }

  if (currentBase) {
    await client.query('DELETE FROM item_units WHERE tenant_id = $1 AND id = $2 AND item_id = $3', [
      actor.tenantId,
      currentBase.id,
      input.itemId,
    ])
  }
  await client.query(
    `INSERT INTO item_units
       (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption,
        is_default_purchase, is_default_sale, is_active, version)
     VALUES ($1, $2, $3, 1, $4::numeric, true, true, true, true, false, false, true, 1)`,
    [actor.tenantId, input.itemId, target.id, input.effectiveWhole ? '1.0000' : '0.0010'],
  )

  const after = await loadMappingRows(client, actor.tenantId, input.itemId)
  await writeAudit(client, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    action: 'update',
    entityType: 'item',
    entityId: input.itemId,
    entityName: input.itemName,
    description: 'Replaced item base unit',
    metadata: {
      resourceType: 'item_units',
      itemId: input.itemId,
      previous: {
        requiresWholeQuantity: input.previousRequiresWholeQuantity,
        unit: input.previousUnitLabel,
        mappings: existing.map(mappingSnapshot),
      },
      new: {
        requiresWholeQuantity: input.effectiveWhole,
        unit: target.code,
        mappings: after.map(mappingSnapshot),
      },
    },
  })
  return { switched: true }
}

export type { UomErrorCode }
