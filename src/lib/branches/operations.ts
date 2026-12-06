// The operational branch resolver of station 1.8
// (docs/pospay/specs/station-1.8-branch-operations.md, section 3 and the
// revisions K2).
//
// One entry point decides the branch of an operation: resolveBranch. The
// caller names the SOURCE of the branch - a shift, a stock location, an
// immutable parent document, the two ends of a transfer, or the tenant
// default - and the resolver answers with the validated branch and the
// effective stock location and shift of that operation.
//
// The rules of the resolver:
//
//   - a client branch id is never accepted. None of the source kinds carries a
//     branch id, so a caller cannot stamp a row with a branch of its choice;
//   - every query filters on an explicit tenant id (WSR-012) and every join
//     compares the tenant on both sides, so a row of another tenant is a
//     missing row and never a silent NULL;
//   - the rows the decision depends on are locked FOR SHARE inside the
//     caller's transaction, so the answer cannot change between the decision
//     and the write;
//   - the resolver never takes the tenant wide hierarchy lock (K2). The
//     operational writers lock their own rows: the sale locks the shift and
//     the assignment of its cashier, the writers of the hierarchy take
//     lockHierarchy themselves.
//
// The resolver answers 409 conflicts (HierarchyConflictError). The two checks
// that are about the person and not about the hierarchy raise a
// BranchAccessError instead: the shift of another cashier and a missing
// register assignment. Section 3 of the spec keeps those on 401/403.

import { and, eq } from 'drizzle-orm'
import {
  activities,
  appointments,
  branches,
  heldSales,
  posOpeningEntries,
  posProfileUsers,
  posProfiles,
  purchaseOrders,
  purchases,
  restaurantOrders,
  sales,
  warehouses,
  workOrders,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { BranchAccessError, HierarchyConflictError } from './errors'

/**
 * The documents whose stored branch stamp a child operation inherits.
 *
 * The caller already holds the lock of the parent row, so the resolver only
 * reads the stamp; it never locks the parent again.
 */
export type BranchParentTable =
  | 'sales'
  | 'work_orders'
  | 'restaurant_orders'
  | 'purchase_orders'
  | 'purchases'
  | 'appointments'
  | 'held_sales'
  | 'pos_opening_entries'

/**
 * The source of the branch of an operation.
 *
 * There is no branch id in any of them: the branch is always derived from a
 * row the server reads and locks.
 */
export type BranchSource =
  | {
      kind: 'shift'
      /** The shift the operation happens in. */
      openingEntryId: string
      /** The cashier of the request; the shift has to be theirs. */
      actorUserId: string
      /** The stock location the request asked for, if it named one. */
      requestedWarehouseId?: string | null
    }
  | { kind: 'warehouse'; warehouseId: string }
  | { kind: 'parent'; table: BranchParentTable; id: string }
  | { kind: 'transfer'; fromWarehouseId: string; toWarehouseId: string }
  | { kind: 'default' }

/**
 * The branch of a shift, with the shift and the register it was read from.
 *
 * The branch is NULL only for a company whose hierarchy was never set up
 * (see ResolveBranchOptions): the stamp of such a company stays NULL until
 * the backfill of the expansion release materializes it.
 */
export interface ResolvedShiftBranch {
  kind: 'shift'
  branchId: string | null
  warehouseId: string
  openingEntryId: string
  posProfileId: string
}

/** The branch of a stock location. */
export interface ResolvedWarehouseBranch {
  kind: 'warehouse'
  branchId: string | null
  warehouseId: string
}

/** The branch an immutable parent document was stamped with. */
export interface ResolvedParentBranch {
  kind: 'parent'
  branchId: string | null
  table: BranchParentTable
  id: string
}

/**
 * The two ends of a transfer.
 *
 * A transfer has no single branch: the goods leave one site and arrive at
 * another, and both ends are stored separately. The caller picks the leg it
 * writes.
 */
export interface ResolvedTransferBranch {
  kind: 'transfer'
  fromBranchId: string | null
  toBranchId: string | null
  fromWarehouseId: string
  toWarehouseId: string
}

/** The branch of the tenant default. */
export interface ResolvedDefaultBranch {
  kind: 'default'
  branchId: string | null
}

export type ResolvedBranch =
  | ResolvedShiftBranch
  | ResolvedWarehouseBranch
  | ResolvedParentBranch
  | ResolvedTransferBranch
  | ResolvedDefaultBranch

// ==================== READS ====================

interface BranchRow {
  id: string
  activityId: string
  isActive: boolean
}

/** The branch, read with an explicit tenant predicate. */
async function readBranch(tx: TenantDb, tenantId: string, branchId: string): Promise<BranchRow | null> {
  const rows = await tx
    .select({ id: branches.id, activityId: branches.activityId, isActive: branches.isActive })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
  return rows[0] ?? null
}

/**
 * The branch has to be usable for a NEW operation: it has to be active and
 * its activity has to be active too.
 *
 * A historical document may keep an inactive branch (section 2): only the
 * selection of a new site is guarded here.
 */
async function assertBranchUsable(tx: TenantDb, tenantId: string, branchId: string): Promise<void> {
  const branch = await readBranch(tx, tenantId, branchId)
  if (!branch) {
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'The branch of this operation does not exist in this company.'
    )
  }
  if (!branch.isActive) {
    throw new HierarchyConflictError(
      'BRANCH_INACTIVE',
      'The branch of this operation is not active.'
    )
  }
  const activityRows = await tx
    .select({ isActive: activities.isActive })
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), eq(activities.id, branch.activityId)))
    .limit(1)
  const activity = activityRows[0]
  if (!activity) {
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'The activity of the branch of this operation does not exist.'
    )
  }
  if (!activity.isActive) {
    throw new HierarchyConflictError(
      'BRANCH_ACTIVITY_INACTIVE',
      'The activity of the branch of this operation is not active.'
    )
  }
}

/**
 * The default branch of the tenant.
 *
 * The default is the answer of the last resort, so it has to be usable: a
 * missing or inactive default is a reported hierarchy conflict, never a
 * silent fallback.
 */
async function resolveDefaultBranchId(
  tx: TenantDb,
  tenantId: string,
  legacy: boolean
): Promise<string | null> {
  const rows = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isDefault, true)))
    .limit(1)
  const branch = rows[0]
  if (!branch) {
    // A company with branches but without a default one has a broken
    // hierarchy: that is a reported conflict. A company without any branch at
    // all never had a hierarchy (a legacy company); its stamps stay NULL
    // until the backfill of the expansion release runs.
    if (legacy) return null
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'This company has no default branch yet.'
    )
  }
  await assertBranchUsable(tx, tenantId, branch.id)
  return branch.id
}

/**
 * The stock location, locked FOR SHARE.
 *
 * The lock is a share lock, so the row cannot be moved or relinked while the
 * caller decides and writes. The branch of the row may still be NULL (a
 * stock location that was never linked): the callers decide what a missing
 * branch means.
 */
async function lockWarehouseRow(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string
): Promise<{ id: string; branchId: string | null }> {
  const rows = await tx
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
    .limit(1)
    .for('share')
  const warehouse = rows[0]
  if (!warehouse) {
    throw new HierarchyConflictError(
      'WAREHOUSE_NOT_FOUND',
      'This stock location does not belong to this company.'
    )
  }
  return { id: warehouse.id, branchId: warehouse.branchId }
}

// ==================== SOURCES ====================

/**
 * The branch of a shift.
 *
 * The shift row is locked FOR SHARE first, then the register, the stock
 * location and the assignment of the cashier are read and checked. The
 * checks, in order:
 *
 *   - the shift exists and belongs to this tenant;
 *   - the shift belongs to the cashier of the request;
 *   - the shift is open;
 *   - the register exists and is active;
 *   - the stock location of the register is the stock location of the shift;
 *   - the stock location the request asked for is the one of the shift (a
 *     request for another stock location is refused even inside the same
 *     branch);
 *   - the cashier has a current assignment on that register;
 *   - the branches of the shift, the register and the stock location agree
 *     and are active.
 *
 * The double NULL case (owner decision of 2026-12-06): when the register and
 * the stock location are both unlinked, the shift rule answers with the
 * default branch of the tenant and the caller may stamp the shift with it
 * and repair the two unlinked resources in the same transaction (section 6,
 * step 2). One side linked and the other side unlinked is a mismatch and is
 * refused. After the contract step the unlinked case is unreachable.
 */
async function resolveShiftBranch(
  tx: TenantDb,
  tenantId: string,
  source: Extract<BranchSource, { kind: 'shift' }>,
  legacy: boolean
): Promise<ResolvedShiftBranch> {
  const openingRows = await tx
    .select({
      id: posOpeningEntries.id,
      userId: posOpeningEntries.userId,
      posProfileId: posOpeningEntries.posProfileId,
      warehouseId: posOpeningEntries.warehouseId,
      branchId: posOpeningEntries.branchId,
      status: posOpeningEntries.status,
    })
    .from(posOpeningEntries)
    .where(
      and(
        eq(posOpeningEntries.tenantId, tenantId),
        eq(posOpeningEntries.id, source.openingEntryId)
      )
    )
    .limit(1)
    .for('share')
  const opening = openingRows[0]
  if (!opening) {
    throw new HierarchyConflictError(
      'OPENING_ENTRY_NOT_FOUND',
      'This shift does not exist.'
    )
  }

  // The shift of another cashier is not a hierarchy conflict: it is refused
  // with 403, like a missing assignment.
  if (opening.userId !== source.actorUserId) {
    throw new BranchAccessError(
      'CASHIER_NOT_OWNER',
      'This shift was opened by another cashier.'
    )
  }

  if (opening.status !== 'open') {
    throw new HierarchyConflictError(
      'SHIFT_NOT_OPEN',
      'This shift is not open.'
    )
  }

  const profileRows = await tx
    .select({
      id: posProfiles.id,
      branchId: posProfiles.branchId,
      warehouseId: posProfiles.warehouseId,
      status: posProfiles.status,
    })
    .from(posProfiles)
    .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.id, opening.posProfileId)))
    .limit(1)
  const profile = profileRows[0]
  if (!profile) {
    throw new HierarchyConflictError(
      'PROFILE_NOT_FOUND',
      'The register of this shift does not exist.'
    )
  }
  if (profile.status !== 'active') {
    throw new HierarchyConflictError(
      'PROFILE_MISMATCH',
      'The register of this shift is not active.'
    )
  }
  if (profile.warehouseId !== opening.warehouseId) {
    throw new HierarchyConflictError(
      'WAREHOUSE_MISMATCH',
      'The stock location of this shift is no longer the one of its register.'
    )
  }
  if (
    source.requestedWarehouseId &&
    source.requestedWarehouseId !== opening.warehouseId
  ) {
    throw new HierarchyConflictError(
      'WAREHOUSE_MISMATCH',
      'The stock location of the request is not the one of this shift.'
    )
  }

  // The assignment of the cashier on the register of the shift. The row is
  // locked FOR SHARE, so a removal of the assignment waits for the decision.
  const assignmentRows = await tx
    .select({ id: posProfileUsers.id })
    .from(posProfileUsers)
    .where(
      and(
        eq(posProfileUsers.tenantId, tenantId),
        eq(posProfileUsers.posProfileId, profile.id),
        eq(posProfileUsers.userId, source.actorUserId)
      )
    )
    .limit(1)
    .for('share')
  if (assignmentRows.length === 0) {
    throw new BranchAccessError(
      'PROFILE_USER_MISSING',
      'This cashier is not assigned to the register of this shift.'
    )
  }

  // The stock location of the shift, locked FOR SHARE.
  const warehouse = await lockWarehouseRow(tx, tenantId, opening.warehouseId)

  // The branches of the shift, the register and the stock location.
  const profileBranchId = profile.branchId
  const warehouseBranchId = warehouse.branchId

  if (profileBranchId && warehouseBranchId && profileBranchId !== warehouseBranchId) {
    throw new HierarchyConflictError(
      'BRANCH_MISMATCH',
      'The register and the stock location of this shift belong to different branches.'
    )
  }
  if ((profileBranchId === null) !== (warehouseBranchId === null)) {
    // One side is linked and the other side is not: the two do not agree on
    // a site, so the shift is refused instead of guessing one.
    throw new HierarchyConflictError(
      'BRANCH_MISMATCH',
      'The register and the stock location of this shift do not agree on the branch.'
    )
  }

  let branchId: string | null
  if (profileBranchId && warehouseBranchId) {
    branchId = profileBranchId
  } else {
    // Both are unlinked: the default branch of the tenant is the common
    // site (owner decision of 2026-12-06). The caller may stamp the shift
    // with it and repair the two resources in the same transaction.
    branchId = await resolveDefaultBranchId(tx, tenantId, legacy)
  }

  if (branchId && opening.branchId && opening.branchId !== branchId) {
    throw new HierarchyConflictError(
      'BRANCH_MISMATCH',
      'This shift belongs to another branch than its register and its stock location.'
    )
  }

  if (branchId) {
    await assertBranchUsable(tx, tenantId, branchId)
  }

  return {
    kind: 'shift',
    branchId,
    warehouseId: opening.warehouseId,
    openingEntryId: opening.id,
    posProfileId: profile.id,
  }
}

/**
 * The branch of a stock location.
 *
 * The stock location is locked FOR SHARE and has to sit on an active branch.
 * A stock location without a branch is a reported hierarchy conflict, never
 * a silent fallback to the default: the caller named the stock location, so
 * the answer has to be the branch of that stock location.
 */
async function resolveWarehouseBranch(
  tx: TenantDb,
  tenantId: string,
  source: Extract<BranchSource, { kind: 'warehouse' }>,
  legacy: boolean
): Promise<ResolvedWarehouseBranch> {
  const warehouse = await lockWarehouseRow(tx, tenantId, source.warehouseId)
  if (!warehouse.branchId) {
    // A company with branches and a stock location without one has an
    // unfinished hierarchy: that is a reported conflict. A company without
    // any branch at all keeps the NULL stamp of the expansion release.
    if (!legacy) {
      throw new HierarchyConflictError(
        'HIERARCHY_NOT_READY',
        'This stock location is not linked to a branch yet.'
      )
    }
    return {
      kind: 'warehouse',
      branchId: null,
      warehouseId: warehouse.id,
    }
  }
  await assertBranchUsable(tx, tenantId, warehouse.branchId)
  return {
    kind: 'warehouse',
    branchId: warehouse.branchId,
    warehouseId: warehouse.id,
  }
}

/**
 * The branch a parent document was stamped with.
 *
 * The caller already holds the lock of the parent row, so the stamp is only
 * read here. A parent without a stamp is a legacy row: the backfill of
 * scripts/verify-branch-links.ts fills it, and until then the child cannot
 * be posted. The branch of a historical document may be inactive: only the
 * selection of a new site is guarded.
 */
async function resolveParentBranch(
  tx: TenantDb,
  tenantId: string,
  source: Extract<BranchSource, { kind: 'parent' }>,
  legacy: boolean
): Promise<ResolvedParentBranch> {
  const stamp = await readParentStamp(tx, tenantId, source.table, source.id)
  if (!stamp) {
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'This document does not exist in this company.'
    )
  }
  if (!stamp.branchId) {
    // A document without a stamp is a legacy row: the backfill of the
    // expansion release fills it, and until then the child cannot be posted.
    // A company without any branch at all has nothing to post on, so the
    // NULL stamp is kept.
    if (!legacy) {
      throw new HierarchyConflictError(
        'HIERARCHY_NOT_READY',
        'This document has no branch yet: the branch history of the company is not complete.'
      )
    }
    return { kind: 'parent', branchId: null, table: source.table, id: source.id }
  }
  const branch = await readBranch(tx, tenantId, stamp.branchId)
  if (!branch) {
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'The branch of this document does not exist in this company.'
    )
  }

  // A hold that is bound to a shift has to sit on the branch of that shift.
  if (stamp.openingEntryId) {
    const openingRows = await tx
      .select({ branchId: posOpeningEntries.branchId })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.tenantId, tenantId),
          eq(posOpeningEntries.id, stamp.openingEntryId)
        )
      )
      .limit(1)
    const openingBranchId = openingRows[0]?.branchId ?? null
    if (openingBranchId && openingBranchId !== stamp.branchId) {
      throw new HierarchyConflictError(
        'HELD_SHIFT_MISMATCH',
        'This hold belongs to another branch than the shift it was taken in.'
      )
    }
  }

  return { kind: 'parent', branchId: stamp.branchId, table: source.table, id: source.id }
}

/**
 * The two ends of a transfer.
 *
 * Both ends are resolved with the rule of the stock location, so both are
 * locked FOR SHARE. The two ends may sit on the same branch: a transfer
 * between two stock locations of one site is valid.
 */
async function resolveTransferBranch(
  tx: TenantDb,
  tenantId: string,
  source: Extract<BranchSource, { kind: 'transfer' }>,
  legacy: boolean
): Promise<ResolvedTransferBranch> {
  const from = await resolveWarehouseBranch(
    tx,
    tenantId,
    { kind: 'warehouse', warehouseId: source.fromWarehouseId },
    legacy
  )
  const to = await resolveWarehouseBranch(
    tx,
    tenantId,
    { kind: 'warehouse', warehouseId: source.toWarehouseId },
    legacy
  )
  return {
    kind: 'transfer',
    fromBranchId: from.branchId,
    toBranchId: to.branchId,
    fromWarehouseId: from.warehouseId,
    toWarehouseId: to.warehouseId,
  }
}

/**
 * The branch of the parent document and the shift it is bound to.
 *
 * The stamp of the parent is read with an explicit tenant predicate. The
 * shift is only read for a hold, because a hold that is bound to a shift may
 * not sit on another branch.
 */
async function readParentStamp(
  tx: TenantDb,
  tenantId: string,
  table: BranchParentTable,
  id: string
): Promise<{ branchId: string | null; openingEntryId: string | null } | null> {
  switch (table) {
    case 'sales': {
      const rows = await tx
        .select({ branchId: sales.branchId })
        .from(sales)
        .where(and(eq(sales.tenantId, tenantId), eq(sales.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
    case 'held_sales': {
      const rows = await tx
        .select({ branchId: heldSales.branchId, openingEntryId: heldSales.posOpeningEntryId })
        .from(heldSales)
        .where(and(eq(heldSales.tenantId, tenantId), eq(heldSales.id, id)))
        .limit(1)
      return rows[0]
        ? { branchId: rows[0].branchId, openingEntryId: rows[0].openingEntryId }
        : null
    }
    case 'pos_opening_entries': {
      const rows = await tx
        .select({ branchId: posOpeningEntries.branchId })
        .from(posOpeningEntries)
        .where(and(eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
    case 'work_orders': {
      const rows = await tx
        .select({ branchId: workOrders.branchId })
        .from(workOrders)
        .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
    case 'restaurant_orders': {
      const rows = await tx
        .select({ branchId: restaurantOrders.branchId })
        .from(restaurantOrders)
        .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
    case 'purchase_orders': {
      const rows = await tx
        .select({ branchId: purchaseOrders.branchId })
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
    case 'purchases': {
      const rows = await tx
        .select({ branchId: purchases.branchId })
        .from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
    case 'appointments': {
      const rows = await tx
        .select({ branchId: appointments.branchId })
        .from(appointments)
        .where(and(eq(appointments.tenantId, tenantId), eq(appointments.id, id)))
        .limit(1)
      return rows[0] ? { branchId: rows[0].branchId, openingEntryId: null } : null
    }
  }
}

/**
 * The branch of a resolved operation.
 *
 * A transfer has two ends and no single branch, so it has none here.
 */
export function branchIdOf(resolved: ResolvedBranch): string | null {
  return resolved.kind === 'transfer' ? null : resolved.branchId
}

/**
 * True when the company has no branch at all.
 *
 * Such a company never had a hierarchy: it is a legacy company whose rows
 * carry no branch stamp. During the expansion release the writers keep
 * working and leave the stamps NULL; the backfill of the next dispatch
 * materializes them. A company that HAS branches but no default one has a
 * broken hierarchy and is a reported conflict.
 */
export async function isLegacyCompany(tx: TenantDb, tenantId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(eq(branches.tenantId, tenantId))
    .limit(1)
  return rows.length === 0
}

/**
 * The open shift of a cashier, locked FOR SHARE.
 *
 * The POS path needs the explicit id of the shift it works in (K2): a request
 * that names no shift while the cashier has one open is refused, instead of
 * the branch being taken from a shift that was found by a search.
 */
export async function findOpenShiftOfCashier(
  tx: TenantDb,
  tenantId: string,
  actorUserId: string
): Promise<{ id: string; branchId: string | null } | null> {
  const rows = await tx
    .select({ id: posOpeningEntries.id, branchId: posOpeningEntries.branchId })
    .from(posOpeningEntries)
    .where(
      and(
        eq(posOpeningEntries.tenantId, tenantId),
        eq(posOpeningEntries.userId, actorUserId),
        eq(posOpeningEntries.status, 'open')
      )
    )
    .limit(1)
    .for('share')
  return rows[0] ?? null
}

/** The options of the resolver. */
export interface ResolveBranchOptions {
  /**
   * A company without any branch row keeps its stamps NULL instead of being
   * refused. The callers of the expansion release pass true; the contract
   * release turns it off, because after the NOT NULL step every stamp is
   * there.
   */
  allowLegacyCompany?: boolean
}

/**
 * The branch of an operation.
 *
 * The caller names the source of the branch; the resolver reads the rows,
 * locks the ones the decision depends on and answers with a validated branch.
 * A client branch id is never a source: the callers have to strip it before
 * they call (section 3).
 *
 * The resolver never takes the hierarchy lock (K2) and never reads outside
 * the transaction of the caller.
 */
export async function resolveBranch(
  tx: TenantDb,
  tenantId: string,
  source: BranchSource,
  options?: ResolveBranchOptions
): Promise<ResolvedBranch> {
  const legacy = options?.allowLegacyCompany
    ? await isLegacyCompany(tx, tenantId)
    : false

  switch (source.kind) {
    case 'shift':
      return resolveShiftBranch(tx, tenantId, source, legacy)
    case 'warehouse':
      return resolveWarehouseBranch(tx, tenantId, source, legacy)
    case 'parent':
      return resolveParentBranch(tx, tenantId, source, legacy)
    case 'transfer':
      return resolveTransferBranch(tx, tenantId, source, legacy)
    case 'default':
      return {
        kind: 'default',
        branchId: await resolveDefaultBranchId(tx, tenantId, legacy),
      }
  }
}
