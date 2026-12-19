import { uomError } from './errors'
import {
  parseConversionFactor,
  formatConversionFactor,
} from './decimal'
import {
  hasUomMetadata,
  hasOwnKey,
  isValidUuid,
  readRootContractVersion,
  rejectMisplacedVersionFields,
} from './snapshot'
import type { ConversionContext } from './types'

/** A queryable session; callers pass the transaction opened by withTenant/withTenantTransaction. */
export interface UomQueryable {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: R[] }>
}

export interface ResolveItemUnitInput {
  tenantId: string
  itemId?: string | null
  itemUnitId?: string | null
  unitCode?: string | null
  context: ConversionContext
  expectedVersion?: number | null
  assertedFactor?: string | null
  branchId?: string | null
  /** True for historical lines that predate structured conversion metadata. */
  allowLegacyOmission?: boolean
  /** True when the line arrived with the explicit v1 contract marker. */
  structured?: boolean
}

export interface ResolveItemUnitOptions {
  allowedBranchIds?: readonly string[]
  canRead?: boolean
}

export interface ResolvedItemUnit {
  tenantId: string
  itemId: string
  itemUnitId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  isBase: boolean
  allowPurchase: boolean
  allowSale: boolean
  allowConsumption: boolean
  isActive: boolean
}

interface MappingRow {
  id: string
  tenant_id: string
  item_id: string
  unit_id: string
  conversion_factor: string
  quantity_increment: string
  is_base: boolean
  allow_purchase: boolean
  allow_sale: boolean
  allow_consumption: boolean
  is_active: boolean
  version: number
  unit_code: string
  unit_active: boolean
  item_active: boolean
}

const MAPPING_SELECT = `
  SELECT m.id, m.tenant_id, m.item_id, m.unit_id,
         m.conversion_factor::text AS conversion_factor,
         m.quantity_increment::text AS quantity_increment,
         m.is_base, m.allow_purchase, m.allow_sale, m.allow_consumption, m.is_active, m.version,
         u.code AS unit_code, u.is_active AS unit_active, i.is_active AS item_active
  FROM item_units m
  JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
  JOIN items i ON i.tenant_id = m.tenant_id AND i.id = m.item_id
`

function normalizeCode(value: string): string {
  return value.trim().toLowerCase()
}

function contextColumn(context: ConversionContext): 'allow_purchase' | 'allow_sale' | 'allow_consumption' {
  if (context === 'purchase' || context === 'supplier-return') return 'allow_purchase'
  if (context === 'consumption') return 'allow_consumption'
  return 'allow_sale'
}

function toResolved(row: MappingRow, baseUnitCode: string): ResolvedItemUnit {
  const factor = parseConversionFactor(row.conversion_factor)
  const increment = formatQuantityIncrementText(row.quantity_increment)
  return {
    tenantId: row.tenant_id,
    itemId: row.item_id,
    itemUnitId: row.id,
    unitId: row.unit_id,
    unitCode: row.unit_code,
    baseUnitCode,
    conversionFactor: formatConversionFactor(factor),
    quantityIncrement: increment,
    unitVersion: Number(row.version),
    isBase: row.is_base,
    allowPurchase: row.allow_purchase,
    allowSale: row.allow_sale,
    allowConsumption: row.allow_consumption,
    isActive: row.is_active,
  }
}

function formatQuantityIncrementText(value: string): string {
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match) throw uomError('UOM_DEFINITION_INVALID', 'The stored quantity increment is invalid')
  const whole = match[1]
  const fraction = (match[2] ?? '').padEnd(4, '0').slice(0, 4)
  return `${whole}.${fraction}`
}

function validateRow(
  row: MappingRow,
  input: ResolveItemUnitInput,
  baseUnitCode: string,
  options: ResolveItemUnitOptions,
): ResolvedItemUnit {
  if (options.canRead === false) throw uomError('UOM_PERMISSION_DENIED')
  if (input.itemUnitId != null && !isValidUuid(input.itemUnitId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (input.itemId != null && input.itemId.toLowerCase() !== row.item_id.toLowerCase()) {
    throw uomError('UOM_ITEM_MISMATCH')
  }
  if (!row.item_active) throw uomError('UOM_REFERENCE_INVALID')
  if (!row.is_active || !row.unit_active) throw uomError('UOM_UNIT_INACTIVE')
  const column = contextColumn(input.context)
  if (!row[column]) throw uomError('UOM_CONTEXT_NOT_ALLOWED')
  if (input.expectedVersion != null && Number(row.version) !== input.expectedVersion) {
    throw uomError('UOM_CONFIG_STALE')
  }
  if (input.assertedFactor != null) {
    let asserted
    let stored
    try {
      asserted = parseConversionFactor(input.assertedFactor)
      stored = parseConversionFactor(row.conversion_factor)
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The conversion factor assertion is malformed')
    }
    if (asserted.scaled9 !== stored.scaled9) throw uomError('UOM_FACTOR_MISMATCH')
  }
  return toResolved(row, baseUnitCode)
}

interface ItemIdentityRow {
  id: string
  is_active: boolean
  base_unit_code: string | null
}

interface ItemIdentity {
  active: boolean
  baseUnitCode: string | null
}

async function loadItemIdentities(
  client: UomQueryable,
  tenantId: string,
  itemIds: readonly string[],
): Promise<Map<string, ItemIdentity>> {
  const result = new Map<string, ItemIdentity>()
  if (itemIds.length === 0) return result
  const { rows } = await client.query<ItemIdentityRow>(
    `SELECT i.id, i.is_active,
            (SELECT u.code
             FROM item_units m
             JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
             WHERE m.tenant_id = i.tenant_id AND m.item_id = i.id
               AND m.is_base AND m.is_active AND u.is_active
             ORDER BY m.id
             LIMIT 1) AS base_unit_code
     FROM items i
     WHERE i.tenant_id = $1 AND i.id = ANY($2::uuid[])`,
    [tenantId, itemIds],
  )
  for (const row of rows) {
    result.set(row.id.toLowerCase(), {
      active: row.is_active,
      baseUnitCode: row.base_unit_code,
    })
  }
  return result
}

/**
 * Batch-loads scoped unit mappings for a commercial request and validates ownership,
 * branch/business scope, context, activity, version and factor assertions.
 * Every query filters tenant_id explicitly; callers run inside the tenant transaction.
 */
export async function resolveItemUnits(
  client: UomQueryable,
  requests: readonly ResolveItemUnitInput[],
  options: ResolveItemUnitOptions = {},
): Promise<ResolvedItemUnit[]> {
  if (requests.length === 0) return []
  const tenantIds = new Set(requests.map((request) => request.tenantId))
  if (tenantIds.size !== 1) throw uomError('UOM_REFERENCE_INVALID', 'One resolution batch belongs to one company')
  const [tenantId] = Array.from(tenantIds)
  if (options.canRead === false) throw uomError('UOM_PERMISSION_DENIED')

  for (const request of requests) {
    if (request.branchId && options.allowedBranchIds && !options.allowedBranchIds.includes(request.branchId)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The branch is outside the authorised scope')
    }
  }

  const ids = new Set<string>()
  const itemIds = new Set<string>()
  for (const request of requests) {
    if (request.itemUnitId != null) {
      if (!isValidUuid(request.itemUnitId)) throw uomError('UOM_REFERENCE_INVALID')
      ids.add(request.itemUnitId.toLowerCase())
    }
    if (request.itemId != null) {
      if (!isValidUuid(request.itemId)) throw uomError('UOM_REFERENCE_INVALID')
      itemIds.add(request.itemId.toLowerCase())
    }
  }

  const byId = new Map<string, MappingRow>()
  const byItem = new Map<string, MappingRow[]>()
  const idList = Array.from(ids)
  const itemList = Array.from(itemIds)
  const queries: Promise<{ rows: MappingRow[] }>[] = []
  if (idList.length > 0) {
    queries.push(client.query<MappingRow>(
      `${MAPPING_SELECT} WHERE m.tenant_id = $1 AND m.id = ANY($2::uuid[])`,
      [tenantId, idList],
    ))
  }
  if (itemList.length > 0) {
    queries.push(client.query<MappingRow>(
      `${MAPPING_SELECT} WHERE m.tenant_id = $1 AND m.item_id = ANY($2::uuid[])`,
      [tenantId, itemList],
    ))
  }
  const loaded = await Promise.all(queries)
  for (const result of loaded) {
    for (const row of result.rows) {
      const mappingId = row.id.toLowerCase()
      const itemId = row.item_id.toLowerCase()
      byId.set(mappingId, row)
      const list = byItem.get(itemId) ?? []
      if (!list.some((candidate) => candidate.id.toLowerCase() === mappingId)) list.push(row)
      byItem.set(itemId, list)
    }
  }
  const identityIds = new Set<string>(itemIds)
  for (const row of byId.values()) identityIds.add(row.item_id.toLowerCase())
  const identities = await loadItemIdentities(client, tenantId, Array.from(identityIds))
  // Every supplied item must exist and be active in this tenant before any mapping
  // mismatch, incompatible-unit or missing-selection refusal.
  for (const itemId of itemIds) {
    const identity = identities.get(itemId)
    if (!identity || !identity.active) throw uomError('UOM_REFERENCE_INVALID')
  }
  const baseUnitByItem = new Map<string, string>()
  for (const [itemId, identity] of identities) {
    if (identity.baseUnitCode) baseUnitByItem.set(itemId, identity.baseUnitCode)
  }

  return requests.map((request) => {
    const requestedItemId = request.itemId != null ? request.itemId.toLowerCase() : null
    let row: MappingRow | undefined
    if (request.itemUnitId != null) {
      row = byId.get(request.itemUnitId.toLowerCase())
      if (!row) throw uomError('UOM_REFERENCE_INVALID')
    } else if (request.unitCode != null && request.unitCode.trim() !== '') {
      if (requestedItemId == null) throw uomError('UOM_ITEM_MISMATCH')
      const candidates = byItem.get(requestedItemId) ?? []
      const wanted = normalizeCode(request.unitCode)
      row = candidates.find((candidate) => normalizeCode(candidate.unit_code) === wanted)
      if (!row) throw uomError('UOM_INCOMPATIBLE_UNIT')
    } else if (request.allowLegacyOmission) {
      if (requestedItemId == null) throw uomError('UOM_UNIT_REQUIRED')
      const candidates = byItem.get(requestedItemId) ?? []
      row = candidates.find((candidate) => candidate.is_base && candidate.is_active)
      if (!row) throw uomError('UOM_UNIT_REQUIRED')
    } else {
      throw uomError('UOM_UNIT_REQUIRED')
    }
    const baseCode = baseUnitByItem.get(row.item_id.toLowerCase()) ?? row.unit_code
    return validateRow(row, request, baseCode, options)
  })
}

export interface ConsumptionRelationshipInput {
  tenantId: string
  itemId: string
  itemUnitId?: string | null
  unitLabel?: string | null
  quantity?: string | null
  historical?: boolean
}

export interface ResolvedConsumption {
  itemUnitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  baseQuantity: string | null
}

/**
 * Resolves a recipe or waste consumption relationship. Structured mappings are validated
 * against the catalogue; an unconfirmed historical label is only accepted when it proves
 * the item's current base identity at factor one. Everything else refuses new consumption.
 */
export async function resolveConsumptionRelationship(
  client: UomQueryable,
  input: ConsumptionRelationshipInput,
  options: ResolveItemUnitOptions = {},
): Promise<ResolvedConsumption> {
  if (!isValidUuid(input.itemId)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The item is not a valid identifier')
  }
  if (input.itemUnitId != null) {
    const [resolved] = await resolveItemUnits(client, [{
      tenantId: input.tenantId,
      itemId: input.itemId,
      itemUnitId: input.itemUnitId,
      context: 'consumption',
    }], options)
    return {
      itemUnitId: resolved.itemUnitId,
      unitCode: resolved.unitCode,
      baseUnitCode: resolved.baseUnitCode,
      conversionFactor: resolved.conversionFactor,
      quantityIncrement: resolved.quantityIncrement,
      unitVersion: resolved.unitVersion,
      baseQuantity: null,
    }
  }
  const label = input.unitLabel?.trim() ?? ''
  if (label === '') throw uomError('UOM_INCOMPATIBLE_UNIT')
  const { rows } = await client.query<MappingRow>(
    `${MAPPING_SELECT}
     WHERE m.tenant_id = $1 AND m.item_id = $2
       AND m.is_base AND m.is_active AND u.is_active
       AND lower(btrim($3)) IN (
         lower(btrim(u.code)), lower(btrim(u.name_en)), lower(btrim(u.name_ar)), lower(btrim(i.unit))
       )`,
    [input.tenantId, input.itemId, label],
  )
  if (rows.length !== 1) throw uomError('UOM_INCOMPATIBLE_UNIT')
  const row = rows[0]
  const resolved = validateRow(row, {
    tenantId: input.tenantId,
    itemId: input.itemId,
    context: 'consumption',
  }, row.unit_code, options)
  let baseQuantity: string | null = null
  if (input.quantity != null) {
    if (!input.historical) {
      // The stored historical record keeps its entered quantity; a new posting computes it.
      baseQuantity = null
    } else {
      baseQuantity = input.quantity
    }
  }
  return {
    itemUnitId: resolved.itemUnitId,
    unitCode: resolved.unitCode,
    baseUnitCode: resolved.baseUnitCode,
    conversionFactor: resolved.conversionFactor,
    quantityIncrement: resolved.quantityIncrement,
    unitVersion: resolved.unitVersion,
    baseQuantity,
  }
}

export interface CommercialUomLineSelection {
  itemId: string | null
  itemUnitId: string | null
  unitVersion: number | null
  conversionFactor: string | null
  baseQuantity: string | null
  legacy: boolean
}

function inspectIdentifier(value: unknown): 'omitted' | 'null' | 'blank' | 'malformed' | 'valid' {
  if (value === undefined) return 'omitted'
  if (value === null) return 'null'
  if (typeof value !== 'string') return 'malformed'
  if (value.trim() === '') return 'blank'
  return isValidUuid(value) ? 'valid' : 'malformed'
}

function inspectAssertion(value: unknown): string | null {
  if (value === undefined) return null
  if (typeof value !== 'string' || value.trim() === '') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Conversion assertions must be decimal strings')
  }
  return value.trim()
}

export interface CommercialUomRequestOptions {
  /**
   * Resolves an explicit legacy mapping reference before the missing root marker
   * refusal, so a nonexistent or inaccessible UUID yields UOM_REFERENCE_INVALID.
   */
  explicitMappingCheck?: (line: Record<string, unknown>) => void
}

/**
 * Validates the whole commercial request before null or blank preprocessing:
 * the root v1 marker, mandatory structured selections and assertion shapes.
 */
export function parseCommercialUomRequest(
  raw: unknown,
  options: CommercialUomRequestOptions = {},
): {
  version: 'legacy' | 'v1'
  lines: CommercialUomLineSelection[]
} {
  const version = readRootContractVersion(raw)
  const body = raw as Record<string, unknown>
  const rawLines = body.items
  if (!Array.isArray(rawLines)) {
    return { version, lines: [] }
  }
  const asLine = (rawLine: unknown): Record<string, unknown> =>
    (typeof rawLine === 'object' && rawLine !== null ? rawLine : {}) as Record<string, unknown>
  if (version === 'legacy') {
    const entries = rawLines.map((rawLine) => {
      const line = asLine(rawLine)
      return { line, identifier: inspectIdentifier(line.itemUnitId) }
    })
    // Validate every line's explicit reference before any metadata refusal, so an
    // earlier metadata line cannot conceal a later invalid mapping.
    for (const { identifier } of entries) {
      if (identifier === 'null' || identifier === 'blank' || identifier === 'malformed') {
        throw uomError('UOM_REFERENCE_INVALID')
      }
    }
    for (const { line, identifier } of entries) {
      if (identifier !== 'valid') continue
      if (!options.explicitMappingCheck) {
        throw uomError('UOM_REFERENCE_INVALID', 'The selected unit mapping could not be verified')
      }
      options.explicitMappingCheck(line)
    }
    for (const { line } of entries) rejectMisplacedVersionFields(line)
    if (entries.some(({ line, identifier }) => hasUomMetadata(line) || identifier === 'valid')) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Unit metadata requires the v1 contract marker')
    }
    return {
      version,
      lines: entries.map(({ line }) => ({
        itemId: typeof line.itemId === 'string' && line.itemId.trim() !== '' ? line.itemId : null,
        itemUnitId: null,
        unitVersion: null,
        conversionFactor: null,
        baseQuantity: null,
        legacy: true,
      })),
    }
  }
  const lines = rawLines.map((rawLine) => {
    const line = asLine(rawLine)
    rejectMisplacedVersionFields(line)
    const identifier = inspectIdentifier(line.itemUnitId)
    if (identifier === 'omitted') throw uomError('UOM_UNIT_REQUIRED')
    if (identifier !== 'valid') throw uomError('UOM_REFERENCE_INVALID')
    const unitVersion = line.unitVersion
    if (typeof unitVersion !== 'number' || !Number.isInteger(unitVersion) || unitVersion <= 0) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A positive integer unitVersion is required')
    }
    const hasFactor = hasOwnKey(line, 'conversionFactor')
    const factor = hasFactor ? inspectAssertion(line.conversionFactor) : null
    if (hasFactor && factor === null) throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor may not be null')
    const hasBase = hasOwnKey(line, 'baseQuantity')
    const base = hasBase ? inspectAssertion(line.baseQuantity) : null
    if (hasBase && base === null) throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity may not be null')
    return {
      itemId: typeof line.itemId === 'string' && line.itemId.trim() !== '' ? line.itemId : null,
      itemUnitId: line.itemUnitId as string,
      unitVersion,
      conversionFactor: factor,
      baseQuantity: base,
      legacy: false,
    }
  })
  return { version, lines }
}

export interface CommercialUomParseWithClientOptions {
  canRead?: boolean
}

/**
 * Two-step, DB-aware commercial request parser. Explicit legacy mapping references
 * are resolved against the tenant before the missing-root-marker refusal, so a
 * nonexistent, foreign or inaccessible UUID always yields UOM_REFERENCE_INVALID.
 */
export async function parseCommercialUomRequestWithClient(
  client: UomQueryable,
  tenantId: string,
  raw: unknown,
  options: CommercialUomParseWithClientOptions = {},
): Promise<{ version: 'legacy' | 'v1'; lines: CommercialUomLineSelection[] }> {
  const version = readRootContractVersion(raw)
  const body = raw as Record<string, unknown>
  const rawLines = body.items
  if (version !== 'legacy' || !Array.isArray(rawLines)) {
    return parseCommercialUomRequest(raw)
  }
  const entries = rawLines.map((rawLine) => {
    const line = (typeof rawLine === 'object' && rawLine !== null ? rawLine : {}) as Record<string, unknown>
    return { line, identifier: inspectIdentifier(line.itemUnitId) }
  })
  const ids = new Set<string>()
  for (const { line, identifier } of entries) {
    if (identifier === 'null' || identifier === 'blank' || identifier === 'malformed') {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    if (identifier === 'valid') ids.add((line.itemUnitId as string).toLowerCase())
  }
  const known = new Set<string>()
  if (ids.size > 0) {
    if (options.canRead === false) throw uomError('UOM_PERMISSION_DENIED')
    if (!isValidUuid(tenantId)) throw uomError('UOM_REFERENCE_INVALID')
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
      [tenantId, Array.from(ids)],
    )
    for (const row of rows) known.add(row.id.toLowerCase())
  }
  return parseCommercialUomRequest(raw, {
    explicitMappingCheck: (line) => {
      const id = typeof line.itemUnitId === 'string' ? line.itemUnitId.toLowerCase() : ''
      if (!known.has(id)) throw uomError('UOM_REFERENCE_INVALID')
    },
  })
}
