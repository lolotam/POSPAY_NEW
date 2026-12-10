/**
 * The branch of the parent document of a comment or of an activity row
 * (station 1.9b, disposition P; review round 1, Carbon finding 1).
 *
 * `document_comments` and `activity_logs` carry no branch: they name their
 * document by type and id. A scoped person may read or write such a row only
 * when the document it belongs to is inside their scope, so the route loads the
 * document first and asks this module. A document type this module does not
 * know has no branch link, so a scoped person never reaches it (fail closed).
 *
 * Review round 2 (Carbon finding 5): the switch has to know every
 * `documentType` the screens pass to `<DocumentCommentsAndActivity>`. A type
 * it does not know answers `null` for a scoped person, which the routes turn
 * into a 404, so a missing case breaks the comments and the activity of the
 * documents of the person's own branch.
 */

import { eq } from 'drizzle-orm'
import {
  appointments,
  dealers,
  heldSales,
  insuranceEstimates,
  purchaseOrders,
  purchases,
  recipes,
  restaurantOrders,
  sales,
  salesOrders,
  stockTakes,
  stockTransfers,
  vehicleInventory,
  warehouses,
  workOrders,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { EntityType } from '@/lib/websocket/events'
import { BranchRowNotFoundError, BranchScopeError } from './errors'
import type { BranchScope } from './scope'

/** The handle of the tenant transaction of the caller. */
type DocumentDb = Pick<TenantDb, 'select'>

/**
 * The branches a document belongs to; empty when it belongs to none.
 *
 * `tenantWide` marks a document type with no branch dimension at all, whose
 * rows every branch of the tenant shares (master data). The row was read in
 * the tenant transaction of the caller, so a scoped person reaches it exactly
 * like a company-wide person.
 */
export interface DocumentBranches {
  branchIds: string[]
  tenantWide?: boolean
}

/**
 * The branches of the document that `entityType` / `entityId` name.
 *
 * `null` means the document does not exist, or that its type is not one this
 * module knows. A stock transfer belongs to both of its ends, and a document
 * that reaches its branch through a warehouse drops out when that warehouse is
 * `NULL` (B1a): a row without a warehouse belongs to no branch.
 *
 * @param db - The tenant transaction of the caller
 * @param entityType - The type the comment or the activity row names
 * @param entityId - The id of the document
 */
export async function documentBranches(
  db: DocumentDb,
  entityType: string,
  entityId: string
): Promise<DocumentBranches | null> {
  switch (entityType) {
    case 'work_order': {
      const [row] = await db
        .select({ branchId: workOrders.branchId })
        .from(workOrders)
        .where(eq(workOrders.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'purchase_order': {
      const [row] = await db
        .select({ branchId: purchaseOrders.branchId })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'purchase':
    case 'purchase_invoice': {
      const [row] = await db
        .select({ branchId: purchases.branchId })
        .from(purchases)
        .where(eq(purchases.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'sale':
    case 'sales_invoice': {
      // The invoice screen of a sale names its document `sales_invoice`; the
      // row is the same sale (review round 2, Carbon finding 5).
      const [row] = await db
        .select({ branchId: sales.branchId })
        .from(sales)
        .where(eq(sales.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'appointment': {
      const [row] = await db
        .select({ branchId: appointments.branchId })
        .from(appointments)
        .where(eq(appointments.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'restaurant_order': {
      const [row] = await db
        .select({ branchId: restaurantOrders.branchId })
        .from(restaurantOrders)
        .where(eq(restaurantOrders.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'held_sale': {
      const [row] = await db
        .select({ branchId: heldSales.branchId })
        .from(heldSales)
        .where(eq(heldSales.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'stock_transfer': {
      // B3: a transfer is visible from either end.
      const [row] = await db
        .select({
          fromBranchId: stockTransfers.fromBranchId,
          toBranchId: stockTransfers.toBranchId,
        })
        .from(stockTransfers)
        .where(eq(stockTransfers.id, entityId))
      return row ? { branchIds: [row.fromBranchId, row.toBranchId] } : null
    }
    case 'estimate':
    case 'insurance_estimate': {
      // B1a: the estimate reaches its branch through its warehouse; an estimate
      // without a warehouse belongs to no branch and is never visible here.
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(insuranceEstimates)
        .innerJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
        .where(eq(insuranceEstimates.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'sales_order': {
      // B1a: the order reaches its branch through the warehouse it is delivered
      // from; the column is NOT NULL, so the join never drops a row.
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(salesOrders)
        .innerJoin(warehouses, eq(salesOrders.warehouseId, warehouses.id))
        .where(eq(salesOrders.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'stock_take': {
      // B1a: the count reaches its branch through the warehouse it counts.
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(stockTakes)
        .innerJoin(warehouses, eq(stockTakes.warehouseId, warehouses.id))
        .where(eq(stockTakes.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'dealer': {
      // B1a: a dealer reaches its branch through its warehouse; a dealer
      // without a warehouse belongs to no branch and drops out.
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(dealers)
        .innerJoin(warehouses, eq(dealers.warehouseId, warehouses.id))
        .where(eq(dealers.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'vehicle_inventory': {
      // B1a: a vehicle reaches its branch through its warehouse; a vehicle
      // without a warehouse belongs to no branch and drops out.
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(vehicleInventory)
        .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(eq(vehicleInventory.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'recipe': {
      // A recipe carries no branch and no warehouse: it is master data every
      // branch of the tenant shares (disposition T). The row is read in the
      // tenant transaction of the caller, so a scoped person reaches it.
      const [row] = await db
        .select({ id: recipes.id })
        .from(recipes)
        .where(eq(recipes.id, entityId))
      return row ? { branchIds: [], tenantWide: true } : null
    }
    default:
      return null
  }
}

/**
 * The entity type a document type publishes under.
 *
 * The comment and the activity routes publish an event for the document they
 * touched. Deriving the entity type from the document type by replacing the
 * underscores with dashes is wrong for the types whose document name and
 * broadcast name differ: `sales_invoice` would publish `sales-invoice` instead
 * of `sale`, and `insurance_estimate` would publish `insurance-estimate`
 * instead of `estimate`. A wrong entity type never reaches the listeners of the
 * document, so the mapping is written here once (review round 2, finding 5).
 *
 * @param documentType - The type the comment or the activity row names
 */
export function documentEntityType(documentType: string): EntityType {
  switch (documentType) {
    case 'sale':
    case 'sales_invoice':
      return 'sale'
    case 'purchase':
    case 'purchase_invoice':
      return 'purchase'
    case 'estimate':
    case 'insurance_estimate':
      return 'estimate'
    default:
      return documentType.replace(/_/g, '-') as EntityType
  }
}

/**
 * True when the person may reach the document.
 *
 * A company-wide person reaches every document, exactly as before station
 * 1.9b. A scoped person reaches a document only when one of its branches is
 * inside their scope, or when the type carries no branch at all and every
 * branch shares it; a document that does not exist, or whose type carries no
 * branch, is never reachable.
 *
 * @param scope - The scope of the person
 * @param document - The branches of the document, or null when it is missing
 */
export function documentInScope(
  scope: BranchScope,
  document: DocumentBranches | null
): boolean {
  if (scope.mode === 'company') return true
  if (!document) return false
  if (document.tenantWide) return true
  return document.branchIds.some((branchId) => scope.branchIds.includes(branchId))
}

/**
 * Refuses a write on a comment or an activity row of a document the person may
 * not reach.
 *
 * A document that does not exist answers like a row that does not exist (404),
 * so the answer never tells the writer that the document is somewhere else. A
 * document of another branch is a 403 (K4).
 *
 * @throws BranchRowNotFoundError when the document is missing
 * @throws BranchScopeError with the reason BRANCH_OUT_OF_SCOPE
 */
export function assertDocumentInScope(
  scope: BranchScope,
  document: DocumentBranches | null
): void {
  if (scope.mode === 'company') return
  if (!document) {
    throw new BranchRowNotFoundError('This document does not exist or is outside your scope.')
  }
  if (!documentInScope(scope, document)) {
    throw new BranchScopeError(
      'BRANCH_OUT_OF_SCOPE',
      'This document belongs to a branch outside your scope.'
    )
  }
}
