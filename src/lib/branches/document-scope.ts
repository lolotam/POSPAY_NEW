/**
 * The branch of the parent document of a comment or of an activity row
 * (station 1.9b, disposition P; review round 1, Carbon finding 1).
 *
 * `document_comments` and `activity_logs` carry no branch: they name their
 * document by type and id. A scoped person may read or write such a row only
 * when the document it belongs to is inside their scope, so the route loads the
 * document first and asks this module. A document type this module does not
 * know has no branch link, so a scoped person never reaches it (fail closed).
 */

import { eq } from 'drizzle-orm'
import {
  appointments,
  heldSales,
  insuranceEstimates,
  purchaseOrders,
  purchases,
  restaurantOrders,
  sales,
  stockTransfers,
  warehouses,
  workOrders,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { BranchRowNotFoundError, BranchScopeError } from './errors'
import type { BranchScope } from './scope'

/** The handle of the tenant transaction of the caller. */
type DocumentDb = Pick<TenantDb, 'select'>

/** The branches a document belongs to; empty when it belongs to none. */
export interface DocumentBranches {
  branchIds: string[]
}

/**
 * The branches of the document that `entityType` / `entityId` name.
 *
 * `null` means the document does not exist, or that its type is not one this
 * module knows. A stock transfer belongs to both of its ends, and an estimate
 * reaches its branch through the warehouse it sits in: a document whose
 * warehouse is `NULL` belongs to no branch and drops out (B1a).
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
    case 'purchase': {
      const [row] = await db
        .select({ branchId: purchases.branchId })
        .from(purchases)
        .where(eq(purchases.id, entityId))
      return row ? { branchIds: row.branchId ? [row.branchId] : [] } : null
    }
    case 'sale': {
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
    default:
      return null
  }
}

/**
 * True when the person may reach the document.
 *
 * A company-wide person reaches every document, exactly as before station
 * 1.9b. A scoped person reaches a document only when one of its branches is
 * inside their scope; a document that does not exist, or whose type carries no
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
