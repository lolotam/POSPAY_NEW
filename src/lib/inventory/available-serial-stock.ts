/**
 * The stock a serial-numbered item can still sell from.
 *
 * Two readings live here:
 *
 * - `availableSerialStock`: the float reading of the item list, the sale route,
 *   the shared finalisation of a sale and the split issuance. The application
 *   reservations (work orders, estimates, holds) are read separately from the
 *   reservations of the stock location and are subtracted from what the stock
 *   location has left.
 * - The physical reading of station 018 (T070, T089): the same reservations in
 *   exact base mills, next to the number of eligible serial numbers, so a sale
 *   of a serialised item is refused when there is not one eligible serial for
 *   every whole physical unit.
 *
 * The module opens no connection and reads no session: every reader works on
 * the transaction of its caller.
 */

import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import {
  computePhysicalAvailability,
  type PhysicalAvailabilityResult,
} from '@/lib/pos/hold-stock'
import { WORK_ORDER_RESERVING_STATUSES } from '@/lib/sales/stock-reservations'
import { checkAvailability, readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'
import {
  formatBaseQuantity,
  parseAggregateBaseQuantityMills,
  parseBaseQuantityText,
} from '@/lib/uom/quantity'
import { expectedWholeSerialCount } from '@/lib/uom/serials'
import { isValidUuid } from '@/lib/uom/snapshot'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { UomQueryable } from '@/lib/uom/resolve'

const ZERO = BigInt(0)
const THOUSAND = BigInt(1000)

/**
 * Application reservations are read separately from warehouse reservations.
 *
 * Warehouse quantities are stored in thousandths. The subtraction runs on
 * exact thousandths, so a reservation that carries float error
 * (`0.1 + 0.1 + 0.1`) never turns a free whole unit into `0.999...`. A
 * quantity that is not a finite number (`NaN`, `-Infinity` or `Infinity`) in
 * one of the three inputs makes the answer `NaN`.
 */
export function availableSerialStock(
  currentStock: number,
  warehouseReserved: number,
  applicationReserved: number,
): number {
  if (
    !Number.isFinite(currentStock)
    || !Number.isFinite(warehouseReserved)
    || !Number.isFinite(applicationReserved)
  ) {
    return NaN
  }
  const currentMills = BigInt(Math.round(currentStock * 1000))
  const warehouseReservedMills = BigInt(Math.round(warehouseReserved * 1000))
  const applicationReservedMills = BigInt(Math.round(applicationReserved * 1000))
  const warehouseAvailableMills = currentMills - warehouseReservedMills
  const availableMills = warehouseAvailableMills - applicationReservedMills
  return Number(availableMills) / 1000
}

/**
 * Extracts the underlying queryable client from a Drizzle tenant transaction
 * or database handle, or returns a queryable client as it is.
 */
function extractUomClient(txOrClient: UomQueryable | TenantDb): UomQueryable {
  if (typeof (txOrClient as { query?: unknown }).query === 'function') return txOrClient as UomQueryable
  const raw = (txOrClient as unknown as { _?: { session?: { client?: UomQueryable } } })._?.session?.client
  if (!raw || typeof raw.query !== 'function') throw new Error('Missing UOM transaction client')
  return raw
}

/** Exact base-mill inputs of one serialised item in one stock location. */
export interface SerialPhysicalAvailabilityInput {
  itemId: string
  warehouseId: string
  baseUnitCode: string
  baseUnitId?: string | null
  physicalStockMills: bigint
  persistentReservedMills: bigint
  dynamicHeldMills: bigint
  ownHoldMills?: bigint
  /** The serial numbers of the item that are eligible; `null` reads the stock only. */
  eligibleSerialCount?: number | null
}

/** Exact physical availability of a serialised item, with its eligible serial count. */
export interface SerialPhysicalAvailability extends PhysicalAvailabilityResult {
  itemId: string
  warehouseId: string
  baseUnitCode: string
  baseUnitId: string | null
  physicalStock: string
  effectiveReserved: string
  availableQuantity: string
  availableWholeSerialUnits: number
  availableSerialMills: bigint
  eligibleSerialCount: number | null
}

/** The stock location, the item and the scope of the person, for the scoped reader. */
export interface LoadScopedSerialAvailabilityInput {
  tenantId: string
  branchId: string
  warehouseId: string
  itemId: string
  scope: BranchScope
  excludeHeldSaleId?: string | null
  ownHoldMills?: bigint
  lock?: boolean
}

/**
 * Computes the physical availability of a serialised item and caps it at the
 * number of eligible serial numbers: a whole unit can be sold only when one
 * eligible serial number exists for it, so the result is always whole units.
 */
export function computeSerialPhysicalAvailability(
  input: SerialPhysicalAvailabilityInput,
): SerialPhysicalAvailability {
  const providedEligible = input.eligibleSerialCount
  if (
    providedEligible !== undefined
    && providedEligible !== null
    && (!Number.isInteger(providedEligible) || providedEligible < 0)
  ) {
    throw uomError('UOM_SERIAL_INVALID', 'Eligible serial count must be a non-negative integer')
  }
  const eligible = providedEligible !== undefined && providedEligible !== null ? providedEligible : null

  const avail = computePhysicalAvailability({
    physicalStockMills: input.physicalStockMills,
    persistentReservedMills: input.persistentReservedMills,
    dynamicHeldMills: input.dynamicHeldMills,
    ownHoldMills: input.ownHoldMills,
  })
  const wholeFromStock = Number(avail.availableMills / THOUSAND)
  const availableWholeSerialUnits = eligible !== null ? Math.min(wholeFromStock, eligible) : wholeFromStock
  const availableSerialMills = BigInt(availableWholeSerialUnits) * THOUSAND

  return {
    ...avail,
    itemId: input.itemId,
    warehouseId: input.warehouseId,
    baseUnitCode: input.baseUnitCode,
    baseUnitId: input.baseUnitId ?? null,
    physicalStock: formatBaseQuantity(avail.physicalStockMills),
    effectiveReserved: formatBaseQuantity(avail.effectiveReservedMills),
    availableQuantity: formatBaseQuantity(avail.availableMills),
    availableWholeSerialUnits,
    availableSerialMills,
    eligibleSerialCount: eligible,
  }
}

/**
 * Refuses a demand that the eligible serial numbers cannot cover: the demand
 * has to be whole physical units (`UOM_QTY_INVALID`, `UOM_QTY_NOT_DIVISIBLE`)
 * and the available serial units have to cover it (`INSUFFICIENT_STOCK`).
 * Returns the number of physical units of the demand.
 */
export function assertSerialPhysicalAvailability(
  availability: SerialPhysicalAvailability,
  demandMills: bigint,
): number {
  const count = expectedWholeSerialCount(demandMills)
  checkAvailability(availability.availableSerialMills, demandMills)
  return count
}

/**
 * The physical serial availability of one serialised item in one stock
 * location, read on the transaction of the caller (station 018, T070 / T089).
 *
 * The branch of the stock location is checked against the scope of the person
 * first. Every statement then names the tenant as well, so a row of another
 * company is never read even where a policy is missing. The reservations are
 * the ones every sale reads: the reserved stock of the location, the parts of
 * the active work orders, the items of the estimates that hold their stock,
 * and the holds that are still alive (the hold the sale consumes is left out).
 *
 * `lock` takes the row locks in the canonical order of a sale, for one item:
 * the item (11a), then its stock row (11c), then its eligible serial numbers
 * (11d).
 *
 * One call locks one item. A caller that serves several lines in one
 * transaction must take the locks of all of them first: the items (11a), then
 * the stock rows (`warehouse_stock`, 11c), each group in ascending uuid order
 * as `docs/pospay/LOCK_ORDER.md` gives it. Only then does it call this per
 * line.
 *
 * @param txOrClient - The tenant transaction of the caller, or a queryable client
 * @param input - The company, the branch, the stock location, the item and the scope
 * @throws uomError UOM_REFERENCE_INVALID when a reference is not a uuid or does not belong to the company and the branch
 * @throws BranchScopeError when the branch is outside the scope of the person
 */
export async function loadScopedSerialPhysicalAvailability(
  txOrClient: UomQueryable | TenantDb,
  input: LoadScopedSerialAvailabilityInput,
): Promise<SerialPhysicalAvailability> {
  if (
    !isValidUuid(input.tenantId)
    || !isValidUuid(input.branchId)
    || !isValidUuid(input.warehouseId)
    || !isValidUuid(input.itemId)
  ) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (input.excludeHeldSaleId != null && !isValidUuid(input.excludeHeldSaleId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  requireBranchAccess(input.scope, input.branchId)
  const client = extractUomClient(txOrClient)
  const lockClause = input.lock === true ? ' FOR UPDATE' : ''

  // The stock location belongs to the company and to the branch of the line.
  const warehouseRows = await client.query<{ id: string }>(
    'SELECT id FROM warehouses WHERE tenant_id = $1 AND id = $2 AND branch_id = $3',
    [input.tenantId, input.warehouseId, input.branchId],
  )
  if (warehouseRows.rows.length === 0) throw uomError('UOM_REFERENCE_INVALID')

  // 11a: the item.
  const itemRows = await client.query<{ id: string; unit: string | null }>(
    `SELECT id, unit FROM items WHERE tenant_id = $1 AND id = $2${lockClause}`,
    [input.tenantId, input.itemId],
  )
  const itemRow = itemRows.rows[0]
  if (!itemRow) throw uomError('UOM_REFERENCE_INVALID')

  // The active base unit of the item gives the base identity (a read, no lock).
  const unitRows = await client.query<{ unit_id: string; unit_code: string }>(
    `SELECT m.unit_id, u.code AS unit_code
     FROM item_units m
     INNER JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
     WHERE m.tenant_id = $1 AND m.item_id = $2 AND m.is_base = true AND m.is_active = true AND u.is_active = true
     LIMIT 1`,
    [input.tenantId, input.itemId],
  )
  const unitRow = unitRows.rows[0]
  const baseUnitId = unitRow ? unitRow.unit_id : null
  const baseUnitCode = unitRow ? unitRow.unit_code : (itemRow.unit?.trim() || 'pcs')

  // 11c: the stock row of the item in the location.
  const stockRows = await client.query<{ current_stock: string; reserved_stock: string }>(
    `SELECT current_stock::text AS current_stock, reserved_stock::text AS reserved_stock
     FROM warehouse_stock
     WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3${lockClause}`,
    [input.tenantId, input.warehouseId, input.itemId],
  )
  const stockRow = stockRows.rows[0]
  const physicalStockMills = stockRow
    ? parseBaseQuantityText(stockRow.current_stock, { allowNegative: true }).mills
    : ZERO
  const parsedReservedMills = stockRow
    ? parseBaseQuantityText(stockRow.reserved_stock, { allowNegative: true }).mills
    : ZERO
  const warehouseReservedMills = parsedReservedMills > ZERO ? parsedReservedMills : ZERO

  // 1. The parts of the active work orders of the location. The status is an
  // enumeration: compared as text, so the parameter stays a text array.
  const workOrderRows = await client.query<{ reserved_qty: string }>(
    `SELECT COALESCE(SUM(CAST(wop.quantity AS DECIMAL)), 0)::text AS reserved_qty
     FROM work_order_parts wop
     INNER JOIN work_orders wo ON wop.work_order_id = wo.id AND wo.tenant_id = $1
     WHERE wop.tenant_id = $1
       AND wo.tenant_id = $1
       AND wo.status::text = ANY($2::text[])
       AND wo.warehouse_id = $3
       AND wop.item_id = $4`,
    [input.tenantId, [...WORK_ORDER_RESERVING_STATUSES], input.warehouseId, input.itemId],
  )
  const workOrderMills = parseAggregateBaseQuantityMills(
    workOrderRows.rows[0]?.reserved_qty ?? 0,
    { allowNegative: false },
  )

  // 2. The items of the estimates that hold their stock on the location.
  const estimateRows = await client.query<{ reserved_qty: string }>(
    `SELECT COALESCE(SUM(CAST(iei.quantity AS DECIMAL)), 0)::text AS reserved_qty
     FROM insurance_estimate_items iei
     INNER JOIN insurance_estimates ie ON iei.estimate_id = ie.id AND ie.tenant_id = $1
     WHERE iei.tenant_id = $1
       AND ie.tenant_id = $1
       AND ie.hold_stock = true
       AND ie.warehouse_id = $2
       AND ie.status NOT IN ('cancelled', 'work_order_created')
       AND iei.item_id = $3`,
    [input.tenantId, input.warehouseId, input.itemId],
  )
  const estimateMills = parseAggregateBaseQuantityMills(
    estimateRows.rows[0]?.reserved_qty ?? 0,
    { allowNegative: false },
  )

  // 3. The holds that are still alive on the location (JSONB cart items).
  const wantedItemId = input.itemId.toLowerCase()
  let dynamicHeldMills = ZERO
  const heldRows = await client.query<{ cart_items: unknown }>(
    `SELECT cart_items
     FROM held_sales
     WHERE tenant_id = $1
       AND warehouse_id = $2
       AND expires_at > NOW()
       AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [input.tenantId, input.warehouseId, input.excludeHeldSaleId ?? null],
  )
  for (const heldRow of heldRows.rows) {
    const cartItems = heldRow.cart_items
    if (!Array.isArray(cartItems)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
    }
    for (const entry of cartItems) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
      }
      const rawItemId = (entry as { itemId?: unknown }).itemId
      if (typeof rawItemId === 'string' && rawItemId.toLowerCase() === wantedItemId) {
        dynamicHeldMills += readHeldLineBaseMills(entry)
      }
    }
  }

  // 11d: the serial numbers of the item in the location that can still be sold.
  const serialRows = await client.query<{ id: string }>(
    `SELECT id
     FROM item_serial_numbers
     WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3 AND status = 'available'
     ORDER BY id ASC${lockClause}`,
    [input.tenantId, input.itemId, input.warehouseId],
  )

  return computeSerialPhysicalAvailability({
    itemId: input.itemId,
    warehouseId: input.warehouseId,
    baseUnitCode,
    baseUnitId,
    physicalStockMills,
    persistentReservedMills: warehouseReservedMills + workOrderMills + estimateMills,
    dynamicHeldMills,
    // The hold the sale consumes is already left out of the holds that were read.
    ownHoldMills: input.excludeHeldSaleId ? ZERO : (input.ownHoldMills ?? ZERO),
    eligibleSerialCount: serialRows.rows.length,
  })
}
