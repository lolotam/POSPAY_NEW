/**
 * The stock of a recalled hold that the item list really took away (station 1.10, R4).
 *
 * A hold reserves its quantity until a sale consumes it, so the item list subtracts it
 * from the available stock. The cart that recalled the hold gets that quantity back, but
 * only the part the list really subtracted:
 *
 * - a hold of another warehouse was never subtracted from the stock of this warehouse, so
 *   adding it back would offer stock that does not exist;
 * - the list clamps the net at zero, so when the reservations are bigger than the stock,
 *   the hold only took away the part that was there.
 *
 * The list answers with the raw stock (`currentStock`) and with every reservation
 * (`reservedStock`), so the quantity of the hold can be taken out of the reservations and
 * the stock can be asked for again without it.
 */

import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'

/** What the item list says about one item. */
export interface RecalledHoldStock {
  /** The available stock the list returned (the net of every reservation). */
  availableStock: number
  /** The raw stock of the item in the warehouse of the list. */
  currentStock: number
  /** Every reservation of the item: work orders, holds, estimates, transfers. */
  reservedStock: number
}

/** The hold the cart recalled. */
export interface RecalledHoldReservation {
  /** The quantity the hold reserves for the item. */
  holdQuantity: number
  /** True when the hold belongs to the warehouse the list was asked for. */
  holdInSameWarehouse: boolean
  /** True when the hold is still active: an expired hold is not reserved any more. */
  holdActive: boolean
}

/**
 * The quantity of the recalled hold that is free again for the cart.
 *
 * It is the difference between the stock without the reservation of this hold and the
 * stock the list answered with, so it can never be bigger than the quantity of the hold
 * and never bigger than the stock that is there.
 */
export function recalledHoldAddBack(
  stock: RecalledHoldStock,
  hold: RecalledHoldReservation,
): number {
  if (!hold.holdInSameWarehouse) return 0
  if (!hold.holdActive) return 0

  const { availableStock, currentStock, reservedStock } = stock
  if (!Number.isFinite(hold.holdQuantity) || hold.holdQuantity <= 0) return 0
  if (!Number.isFinite(currentStock) || !Number.isFinite(reservedStock)) return 0
  if (!Number.isFinite(availableStock)) return 0

  // The stock without the reservation of this hold.
  const withoutHold = Math.max(0, currentStock - (reservedStock - hold.holdQuantity))
  // The stock the list answered with: the net of every reservation, clamped at zero.
  const withHold = Math.max(0, availableStock)

  return Math.max(0, withoutHold - withHold)
}

/** Exact base-mill inputs for computing physical availability without float drift. */
export interface PhysicalAvailabilityInput {
  physicalStockMills: bigint
  persistentReservedMills: bigint
  dynamicHeldMills: bigint
  ownHoldMills?: bigint
}

/** Exact base-mill result of physical availability after reservations and holds. */
export interface PhysicalAvailabilityResult {
  physicalStockMills: bigint
  persistentReservedMills: bigint
  dynamicHeldMills: bigint
  effectiveReservedMills: bigint
  availableMills: bigint
}

/**
 * Computes net available stock in exact base mills, excluding the caller's own
 * hold once from dynamic held reservations and clamping net availability at zero.
 */
export function computePhysicalAvailability(
  input: PhysicalAvailabilityInput,
): PhysicalAvailabilityResult {
  const zero = BigInt(0)
  const own = input.ownHoldMills && input.ownHoldMills > zero ? input.ownHoldMills : zero
  const dynamicAfterOwn = input.dynamicHeldMills > own ? input.dynamicHeldMills - own : zero
  const effectiveReservedMills = input.persistentReservedMills + dynamicAfterOwn
  const net = input.physicalStockMills - effectiveReservedMills
  const availableMills = net > zero ? net : zero

  return {
    physicalStockMills: input.physicalStockMills,
    persistentReservedMills: input.persistentReservedMills,
    dynamicHeldMills: input.dynamicHeldMills,
    effectiveReservedMills,
    availableMills,
  }
}

/**
 * Exact base-mill equivalent of recalledHoldAddBack: returns only the stock
 * that this warehouse's active hold actually subtracted from net availability.
 */
export function recalledHoldAddBackMills(
  stock: PhysicalAvailabilityInput,
  hold: { holdMills: bigint; holdInSameWarehouse: boolean; holdActive: boolean },
): bigint {
  const zero = BigInt(0)
  if (!hold.holdInSameWarehouse || !hold.holdActive || hold.holdMills <= zero) return zero

  const withHold = computePhysicalAvailability({ ...stock, ownHoldMills: zero }).availableMills
  const withoutHold = computePhysicalAvailability({ ...stock, ownHoldMills: hold.holdMills }).availableMills
  return withoutHold > withHold ? withoutHold - withHold : zero
}

/**
 * Extracts exact non-negative base-unit mill quantities summed per lowercased item id
 * from a held-sale cartItems JSONB payload.
 */
export function extractHoldBaseQuantities(cartItems: unknown): Map<string, bigint> {
  if (!Array.isArray(cartItems)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
  }
  const totals = new Map<string, bigint>()
  for (const line of cartItems) {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
    }
    const rawItemId = (line as { itemId?: unknown }).itemId
    if (typeof rawItemId !== 'string' || rawItemId.trim().length === 0) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Held line itemId is required')
    }
    const mills = readHeldLineBaseMills(line)
    const itemId = rawItemId.trim().toLowerCase()
    totals.set(itemId, (totals.get(itemId) ?? BigInt(0)) + mills)
  }
  return totals
}
