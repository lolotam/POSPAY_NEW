/**
 * The references of a held sale: the customer, the vehicle and the warehouse it belongs to.
 *
 * A hold may only point at rows of its own tenant. The foreign keys of the table only
 * check that the row exists, so every reference is checked here with an explicit
 * `tenantId` filter (WSR-012). The check is shared by `POST /api/held-sales` and
 * `PUT /api/held-sales/[id]`, so a new hold and a re-held sale are checked the same way.
 */

import { and, eq, inArray, type SQL } from 'drizzle-orm'
import { customers, items, vehicles, warehouses } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'
import { uomError } from '@/lib/uom/errors'
import { isValidUuid } from '@/lib/uom/snapshot'

/** The expiration of a hold in hours, when the request asks for nothing else. */
export const DEFAULT_EXPIRATION_HOURS = 24

/** The references a held sale may carry. */
export interface HeldSaleReferences {
  customerId?: string | null
  vehicleId?: string | null
  warehouseId?: string | null
}

/** The customer of a hold, as far as the hold needs it. */
export interface HeldSaleCustomer {
  id: string
  name: string
}

/** The vehicle of a hold, as far as the hold needs it. */
export interface HeldSaleVehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
}

/** The outcome of the check: the rows that were found, or the reason of the refusal. */
export type HeldSaleReferenceCheck =
  | { ok: true; customer: HeldSaleCustomer | null; vehicle: HeldSaleVehicle | null }
  | { ok: false; error: string }

/**
 * Checks that the customer, the vehicle and the warehouse of a hold belong to the tenant.
 *
 * Every query filters on `tenantId` explicitly, so a row of another tenant is never
 * accepted, not even when the row is readable (WSR-012).
 *
 * Station 1.9b, B5: the check takes the scope of the person. The customer and
 * the vehicle carry no branch at all, so there is no column to filter them on.
 * The stock location of the hold carries one: a hold may only name a stock
 * location of a branch inside the scope of the person.
 */
export async function resolveHeldSaleReferences(
  scope: BranchScope,
  db: TenantDb,
  tenantId: string,
  references: HeldSaleReferences,
): Promise<HeldSaleReferenceCheck> {
  let customer: HeldSaleCustomer | null = null
  if (references.customerId) {
    const [row] = await db
      .select({ id: customers.id, name: customers.name })
      .from(customers)
      .where(and(
        eq(customers.id, references.customerId),
        eq(customers.tenantId, tenantId),
      ))
      .limit(1)

    if (!row) return { ok: false, error: 'Invalid customer' }
    customer = row
  }

  let vehicle: HeldSaleVehicle | null = null
  if (references.vehicleId) {
    const [row] = await db
      .select({
        id: vehicles.id,
        make: vehicles.make,
        model: vehicles.model,
        year: vehicles.year,
        licensePlate: vehicles.licensePlate,
      })
      .from(vehicles)
      .where(and(
        eq(vehicles.id, references.vehicleId),
        eq(vehicles.tenantId, tenantId),
      ))
      .limit(1)

    if (!row) return { ok: false, error: 'Invalid vehicle' }
    vehicle = row
  }

  if (references.warehouseId) {
    const conditions: SQL[] = [
      eq(warehouses.id, references.warehouseId),
      eq(warehouses.tenantId, tenantId),
    ]
    const scoped = branchFilter(scope, warehouses.branchId)
    if (scoped) conditions.push(scoped)

    const [row] = await db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(...conditions))
      .limit(1)

    if (!row) return { ok: false, error: 'Invalid warehouse' }
  }

  return { ok: true, customer, vehicle }
}

/**
 * The moment a hold expires: the same policy for a new hold and for a re-held sale.
 * A hold that was expired is renewed when it is held again, so it is listed again.
 */
export function computeHoldExpiry(expirationHours?: number | null, now: Date = new Date()): Date {
  const hours = expirationHours ?? DEFAULT_EXPIRATION_HOURS
  return new Date(now.getTime() + hours * 60 * 60 * 1000)
}

/** Item attributes required when validating held-sale lines against the tenant catalogue. */
export interface HeldSaleItemReference {
  id: string
  name: string
  sellingPrice: string
  isActive: boolean
  isWeighable: boolean
  requiresWholeQuantity: boolean
  trackSerialNumbers: boolean
  trackStock: boolean
}

/**
 * Validates that every held-sale item belongs to the tenant (and is active by default),
 * returning a Map keyed by lowercased item id.
 */
export async function validateHeldSaleItemReferences(
  db: TenantDb,
  tenantId: string,
  itemIds: readonly string[],
  options: { requireActive?: boolean } = {},
): Promise<Map<string, HeldSaleItemReference>> {
  const requireActive = options.requireActive ?? true
  const result = new Map<string, HeldSaleItemReference>()
  if (itemIds.length === 0) return result
  if (!isValidUuid(tenantId)) throw uomError('UOM_REFERENCE_INVALID')

  const uniqueIds: string[] = []
  const seen = new Set<string>()
  for (const id of itemIds) {
    if (!isValidUuid(id)) throw uomError('UOM_REFERENCE_INVALID')
    const normalized = id.toLowerCase()
    if (!seen.has(normalized)) {
      seen.add(normalized)
      uniqueIds.push(normalized)
    }
  }

  const rows = await db
    .select({
      id: items.id,
      name: items.name,
      sellingPrice: items.sellingPrice,
      isActive: items.isActive,
      isWeighable: items.isWeighable,
      requiresWholeQuantity: items.requiresWholeQuantity,
      trackSerialNumbers: items.trackSerialNumbers,
      trackStock: items.trackStock,
    })
    .from(items)
    .where(and(
      eq(items.tenantId, tenantId),
      inArray(items.id, uniqueIds),
    ))

  for (const row of rows) {
    result.set(row.id.toLowerCase(), row)
  }

  for (const id of uniqueIds) {
    const row = result.get(id)
    if (!row) throw uomError('UOM_REFERENCE_INVALID')
    if (requireActive && !row.isActive) throw uomError('UOM_REFERENCE_INVALID')
  }

  return result
}
