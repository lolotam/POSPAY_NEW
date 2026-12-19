import { uomError } from './errors'
import type { UomQueryable } from './resolve'

/**
 * Station 6.1 lock subpositions of docs/pospay/LOCK_ORDER.md.
 * Whole requests acquire locks in this order: namespace keys (10a), items (11a),
 * vocabulary and mappings (11b), warehouse stock (11c), serial rows (11d).
 */
export const UOM_LOCK_POSITIONS = {
  namespace: '10a',
  items: '11a',
  unitsAndMappings: '11b',
  warehouseStock: '11c',
  serials: '11d',
  storage: '12',
} as const

export type UomNamespaceKind = 'barcode' | 'plu' | 'item-match' | 'lookup' | 'unit-code' | 'serial'

/** Barcode and PLU claims share one tenant-local identifier namespace (plan §4.6). */
const NAMESPACE_SEGMENTS: Record<UomNamespaceKind, string> = {
  barcode: 'identifier',
  plu: 'identifier',
  'item-match': 'item-match',
  lookup: 'lookup',
  'unit-code': 'unit-code',
  serial: 'serial',
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function compareIdentifier(left: string, right: string): number {
  return compareText(left.toLowerCase(), right.toLowerCase())
}

/** Deterministic key for a tenant-local namespace advisory lock, including absent keys. */
export function tenantNamespaceLockKey(tenantId: string, kind: UomNamespaceKind, value: string): string {
  const segment = NAMESPACE_SEGMENTS[kind]
  const normalized = segment === 'identifier' || segment === 'unit-code'
    ? value.trim().toLowerCase()
    : value
  return ['uom', tenantId.trim().toLowerCase(), segment, normalized].join(':')
}

export function sortedNamespaceKeys(
  tenantId: string,
  keys: ReadonlyArray<{ kind: UomNamespaceKind; value: string }>,
): string[] {
  const unique = new Set(keys.map(({ kind, value }) => tenantNamespaceLockKey(tenantId, kind, value)))
  return Array.from(unique).sort(compareText)
}

export interface InventoryPrelockPlan {
  tenantId: string
  itemIds: readonly string[]
  unitIds?: readonly string[]
  itemUnitIds?: readonly string[]
  stockPairs?: ReadonlyArray<{ itemId: string; warehouseId: string }>
  serialIds?: readonly string[]
}

export interface InventoryPrelockResult {
  itemIds: string[]
  unitIds: string[]
  itemUnitIds: string[]
  stockPairs: Array<{ itemId: string; warehouseId: string }>
  serialIds: string[]
}

async function lockIds(
  client: UomQueryable,
  table: 'items' | 'units_of_measure' | 'item_units' | 'item_serial_numbers',
  tenantId: string,
  ids: readonly string[],
): Promise<string[]> {
  const unique = new Map<string, string>()
  for (const id of ids) {
    const normalized = id.toLowerCase()
    if (!unique.has(normalized)) unique.set(normalized, normalized)
  }
  const sorted = Array.from(unique.values()).sort(compareIdentifier)
  if (sorted.length === 0) return []
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM ${table}
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])
     ORDER BY id
     FOR UPDATE`,
    [tenantId, sorted],
  )
  return rows.map((row) => row.id)
}

async function lockStock(
  client: UomQueryable,
  tenantId: string,
  pairs: ReadonlyArray<{ itemId: string; warehouseId: string }>,
): Promise<Array<{ itemId: string; warehouseId: string }>> {
  const unique = new Map<string, { itemId: string; warehouseId: string }>()
  for (const pair of pairs) {
    const normalized = {
      itemId: pair.itemId.toLowerCase(),
      warehouseId: pair.warehouseId.toLowerCase(),
    }
    unique.set(normalized.itemId + ':' + normalized.warehouseId, normalized)
  }
  const sorted = Array.from(unique.values()).sort((left, right) => {
    const byItem = compareIdentifier(left.itemId, right.itemId)
    return byItem !== 0 ? byItem : compareIdentifier(left.warehouseId, right.warehouseId)
  })
  const locked: Array<{ itemId: string; warehouseId: string }> = []
  for (const pair of sorted) {
    const { rows } = await client.query<{ item_id: string; warehouse_id: string }>(
      `SELECT item_id, warehouse_id FROM warehouse_stock
       WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3
       FOR UPDATE`,
      [tenantId, pair.itemId, pair.warehouseId],
    )
    if (rows.length > 0) locked.push(pair)
  }
  return locked
}

/**
 * The whole-request prelock pass for competing stock writers: discover every line
 * (including both transfer locations) before the first write, then lock items,
 * vocabulary and mappings, stock and serials in the documented order. A missing
 * stock row is guarded by its held item row. No stronger item mode may be taken
 * after stock.
 */
export async function prelockInventory(
  client: UomQueryable,
  plan: InventoryPrelockPlan,
): Promise<InventoryPrelockResult> {
  if (!plan.tenantId) throw uomError('UOM_REFERENCE_INVALID')
  const items = await lockIds(client, 'items', plan.tenantId, plan.itemIds)
  const units = await lockIds(client, 'units_of_measure', plan.tenantId, plan.unitIds ?? [])
  const mappings = await lockIds(client, 'item_units', plan.tenantId, plan.itemUnitIds ?? [])
  const stock = await lockStock(client, plan.tenantId, plan.stockPairs ?? [])
  const serials = await lockIds(client, 'item_serial_numbers', plan.tenantId, plan.serialIds ?? [])
  return {
    itemIds: items,
    unitIds: units,
    itemUnitIds: mappings,
    stockPairs: stock,
    serialIds: serials,
  }
}

export async function acquireUomNamespaceLocks(
  client: UomQueryable,
  tenantId: string,
  keys: ReadonlyArray<{ kind: UomNamespaceKind; value: string }>,
): Promise<string[]> {
  const sorted = sortedNamespaceKeys(tenantId, keys)
  for (const key of sorted) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
  }
  return sorted
}

/** Refuses to continue when a discovered prelock set changed under the lock. */
export function assertLockSetUnchanged(
  discovered: readonly string[],
  locked: readonly string[],
): void {
  const left = Array.from(new Set(discovered)).sort(compareText)
  const right = Array.from(new Set(locked)).sort(compareText)
  if (left.length !== right.length || left.some((value, index) => value !== right[index])) {
    throw uomError('UOM_CONFIG_STALE', 'The locked inventory set changed; restart the transaction')
  }
}
