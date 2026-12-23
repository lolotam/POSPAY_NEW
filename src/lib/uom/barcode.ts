import { uomError } from './errors'
import type { UomQueryable } from './resolve'
import { sortedNamespaceKeys } from './locks'

/** Normalizes an identifier without changing its leading zeros or case. */
export function normalizeIdentifier(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function identifierNamespaceEntries(values: ReadonlyArray<string | null | undefined>): Array<{ kind: 'barcode'; value: string }> {
  const entries: Array<{ kind: 'barcode'; value: string }> = []
  for (const raw of values) {
    const value = normalizeIdentifier(raw)
    if (value) entries.push({ kind: 'barcode', value })
  }
  return entries
}

export type IdentifierClaimSource = 'item-barcode' | 'item-plu' | 'mapping-barcode'

export interface IdentifierClaim {
  source: IdentifierClaimSource
  value: string
  /** The item claiming the identifier; null for a new item not inserted yet. */
  itemId?: string | null
  /** The mapping row claiming the identifier, when known. */
  itemUnitId?: string | null
  /** True for a base mapping, which may share the barcode of its own item. */
  isBase?: boolean
}

export interface IdentifierClaimOptions {
  /** Existing mapping ids of the same item ignored while final state is checked separately. */
  ignoreItemUnitIds?: readonly string[]
}

function claimKey(claim: IdentifierClaim): string {
  return [claim.source, claim.value, claim.itemId ?? '', claim.itemUnitId ?? '', claim.isBase ? '1' : '0'].join('|')
}

/**
 * Refuses an identifier already claimed by another item, PLU or unit mapping.
 * The caller holds the sorted tenant identifier namespace locks for every value.
 */
export async function assertIdentifierClaimsFree(
  client: UomQueryable,
  tenantId: string,
  claims: ReadonlyArray<IdentifierClaim>,
  options: IdentifierClaimOptions = {},
): Promise<void> {
  const active = claims
    .map(claim => ({ ...claim, value: normalizeIdentifier(claim.value) }))
    .filter((claim): claim is IdentifierClaim & { value: string } => claim.value !== null)
  if (active.length === 0) return

  const seen = new Map<string, string>()
  for (const claim of active) {
    const key = claimKey(claim)
    const previous = seen.get(claim.value)
    if (previous !== undefined && previous !== key) {
      throw uomError('UOM_BARCODE_DUPLICATE')
    }
    seen.set(claim.value, key)
  }

  for (const claim of active) {
    const excludeItemId = claim.source === 'mapping-barcode'
      ? (claim.isBase ? (claim.itemId ?? null) : null)
      : (claim.itemId ?? null)
    const itemParams: unknown[] = [tenantId, claim.value]
    let itemSql = 'SELECT 1 FROM items WHERE tenant_id = $1 AND (barcode = $2 OR plu_code = $2)'
    if (excludeItemId) {
      itemParams.push(excludeItemId)
      itemSql += ' AND id <> $3'
    }
    itemSql += ' LIMIT 1'
    const itemConflict = await client.query(itemSql, itemParams)
    if (itemConflict.rows.length > 0) throw uomError('UOM_BARCODE_DUPLICATE')

    const mappingParams: unknown[] = [tenantId, claim.value]
    let mappingSql = 'SELECT 1 FROM item_units WHERE tenant_id = $1 AND barcode = $2'
    if (claim.source === 'item-barcode' || claim.source === 'item-plu') {
      if (claim.itemId) {
        mappingParams.push(claim.itemId)
        mappingSql += ' AND NOT (item_id = $3 AND is_base)'
      }
    } else if (options.ignoreItemUnitIds && options.ignoreItemUnitIds.length > 0) {
      mappingParams.push(options.ignoreItemUnitIds)
      mappingSql += ' AND NOT (id = ANY($3::uuid[]))'
    }
    mappingSql += ' LIMIT 1'
    const mappingConflict = await client.query(mappingSql, mappingParams)
    if (mappingConflict.rows.length > 0) throw uomError('UOM_BARCODE_DUPLICATE')
  }
}

export function identifierLockKeys(tenantId: string, values: ReadonlyArray<string | null | undefined>): string[] {
  return sortedNamespaceKeys(tenantId, identifierNamespaceEntries(values))
}
