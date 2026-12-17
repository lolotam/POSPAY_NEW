// Shared activity/branch service (station 1.7).
//
// Every writer of the hierarchy (activity/branch routes, warehouse and POS
// profile writers, shift open/reopen, setup completion) goes through this
// module, so the rules of the station live in one place:
//
//   - one advisory lock per tenant serializes every hierarchy write, and it is
//     always taken FIRST, before any mutable eligibility is read;
//   - every query filters on an explicit tenant id (WSR-012), and joins compare
//     the tenant on both sides;
//   - the rule guards answer with a stable reason code so the UI can translate
//     the conflict instead of parsing an English sentence.

import { and, eq, inArray, sql } from 'drizzle-orm'
import {
  activities,
  branches,
  posOpeningEntries,
  posProfiles,
  serviceAppointments,
  tenants,
  warehouses,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { HierarchyConflictError, isLockNotAvailable } from './errors'

export type ActivityRow = typeof activities.$inferSelect
export type BranchRow = typeof branches.$inferSelect

/** The advisory lock key of a tenant: 'branch_hierarchy_' + tenant id. */
export const HIERARCHY_LOCK_PREFIX = 'branch_hierarchy_'

/**
 * Take the tenant hierarchy lock.
 *
 * The lock is a transaction-scoped advisory lock, so it is released when the
 * caller's transaction ends. Callers must take it before they read anything
 * they are going to write, and re-read it under the lock.
 */
export async function lockHierarchy(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${HIERARCHY_LOCK_PREFIX}::text || ${tenantId}))`
  )
}

export type CompanyHierarchyDb = Pick<TenantDb, 'insert'>

export interface CreateCompanyHierarchyInput {
  tenantId: string
  tenantName: string
  businessType: typeof tenants.$inferSelect.businessType
}

export interface CreateCompanyHierarchyResult {
  activity: ActivityRow
  branch: BranchRow
}

/**
 * Create the default activity and default main branch for a newly created
 * company on the caller's transaction handle (station 1.7, K5/K6).
 * Propagates any failure so the enclosing transaction rolls back the tenant.
 */
export async function createCompanyHierarchy(
  tx: CompanyHierarchyDb,
  input: CreateCompanyHierarchyInput
): Promise<CreateCompanyHierarchyResult> {
  const branchName = input.tenantName.trim()
  if (!branchName) {
    throw new Error('Tenant name is required to create the default branch.')
  }

  const [activity] = await tx
    .insert(activities)
    .values({
      tenantId: input.tenantId,
      name: input.businessType,
      businessType: input.businessType,
      isDefault: true,
      isActive: true,
    })
    .returning()

  if (!activity) {
    throw new Error('Failed to create default activity for company.')
  }

  const [branch] = await tx
    .insert(branches)
    .values({
      tenantId: input.tenantId,
      activityId: activity.id,
      name: branchName,
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    .returning()

  if (!branch) {
    throw new Error('Failed to create default branch for company.')
  }

  return { activity, branch }
}

/**
 * True when the value is a time zone name the runtime knows.
 *
 * A null zone inherits the time zone of the tenant, so it is never validated
 * here. The rule itself lives in `./timezone`, so the server and the client
 * apply exactly the same one.
 */
export { isValidTimeZone } from './timezone'

// ==================== LOOKUPS ====================

export async function getActivity(
  tx: TenantDb,
  tenantId: string,
  activityId: string
): Promise<ActivityRow | null> {
  const rows = await tx
    .select()
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), eq(activities.id, activityId)))
    .limit(1)
  return rows[0] ?? null
}

export async function getBranch(
  tx: TenantDb,
  tenantId: string,
  branchId: string
): Promise<BranchRow | null> {
  const rows = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
  return rows[0] ?? null
}

export async function getDefaultActivity(
  tx: TenantDb,
  tenantId: string
): Promise<ActivityRow | null> {
  const rows = await tx
    .select()
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), eq(activities.isDefault, true)))
    .limit(1)
  return rows[0] ?? null
}

export async function getDefaultBranch(
  tx: TenantDb,
  tenantId: string
): Promise<BranchRow | null> {
  const rows = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isDefault, true)))
    .limit(1)
  return rows[0] ?? null
}

/**
 * The branch a stock location belongs to. The branch of a stock location
 * exists after the contract step, so there is no fallback any more.
 */
export async function resolveBranchForWarehouse(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string
): Promise<string | null> {
  const rows = await tx
    .select({ branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
    .limit(1)
  const warehouse = rows[0]
  if (!warehouse) return null
  return warehouse.branchId
}

/**
 * The branch a register belongs to: the branch of its stock location, its own
 * branch, or the tenant default when it has neither.
 */
export async function resolveBranchForProfile(
  tx: TenantDb,
  tenantId: string,
  profileId: string
): Promise<string | null> {
  const rows = await tx
    .select({ branchId: posProfiles.branchId, warehouseId: posProfiles.warehouseId })
    .from(posProfiles)
    .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.id, profileId)))
    .limit(1)
  const profile = rows[0]
  if (!profile) return null
  if (profile.warehouseId) {
    const warehouseRows = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, profile.warehouseId)))
      .limit(1)
    if (warehouseRows[0]?.branchId) return warehouseRows[0].branchId
  }
  return profile.branchId
}

/**
 * The branch of a register that is about to be created: the branch of its
 * stock location, otherwise the tenant default.
 *
 * A register follows its stock location. A stock location without a branch, or
 * with an inactive branch, is refused: the register is never put on another
 * branch than the one of its stock location, and it never falls back to the
 * tenant default (that would split it from its stock location).
 */
export async function resolveBranchForNewProfile(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string | null
): Promise<string> {
  if (warehouseId) {
    const rows = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
      .limit(1)
    const warehouse = rows[0]
    if (!warehouse) {
      throw new HierarchyConflictError(
        'WAREHOUSE_NOT_FOUND',
        'The stock location of this register does not exist.'
      )
    }
    if (!warehouse.branchId) {
      throw new HierarchyConflictError(
        'HIERARCHY_NOT_READY',
        'The stock location of this register is not linked to a branch yet.'
      )
    }
    const branch = await getBranch(tx, tenantId, warehouse.branchId)
    if (!branch) {
      throw new HierarchyConflictError(
        'HIERARCHY_NOT_READY',
        'The branch of the stock location of this register does not exist.'
      )
    }
    if (!branch.isActive) {
      throw new HierarchyConflictError(
        'BRANCH_INACTIVE',
        'The branch of the stock location of this register is not active.'
      )
    }
    return warehouse.branchId
  }

  const fallback = await getDefaultBranch(tx, tenantId)
  if (!fallback) {
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'This company has no default branch yet.'
    )
  }
  if (!fallback.isActive) {
    throw new HierarchyConflictError(
      'BRANCH_INACTIVE',
      'The default branch of this company is not active.'
    )
  }
  return fallback.id
}

/**
 * The branch a register sits on today. The branch of a register exists after
 * the contract step, so it is the branch of the register itself.
 */
export async function resolveEffectiveProfileBranch(
  tx: TenantDb,
  tenantId: string,
  profile: { branchId: string; warehouseId: string | null }
): Promise<string> {
  return profile.branchId
}

/**
 * Hook for the branch count of the plan policy. Station 1.7 leaves the count
 * uncapped, so the check passes; a later station enforces the limit here.
 */
export async function checkBranchAllowance(tx: TenantDb, tenantId: string): Promise<void> {
  if (!tx || !tenantId) {
    throw new Error('checkBranchAllowance needs a tenant context')
  }
}

// ==================== COUNTS ====================

export async function countActiveActivities(tx: TenantDb, tenantId: string): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), eq(activities.isActive, true)))
  return Number(rows[0]?.count ?? 0)
}

export async function countActiveBranches(tx: TenantDb, tenantId: string): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true)))
  return Number(rows[0]?.count ?? 0)
}

export async function countActiveBranchesOfActivity(
  tx: TenantDb,
  tenantId: string,
  activityId: string
): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(branches)
    .where(
      and(
        eq(branches.tenantId, tenantId),
        eq(branches.activityId, activityId),
        eq(branches.isActive, true)
      )
    )
  return Number(rows[0]?.count ?? 0)
}

// ==================== RULE GUARDS ====================

/** The default activity cannot be deactivated, and the last active one neither. */
export async function assertCanDeactivateActivity(
  tx: TenantDb,
  tenantId: string,
  activity: ActivityRow
): Promise<void> {
  if (activity.isDefault) {
    throw new HierarchyConflictError(
      'ACTIVITY_IS_DEFAULT',
      'The default activity cannot be deactivated. Make another activity the default first.'
    )
  }
  if ((await countActiveActivities(tx, tenantId)) <= 1) {
    throw new HierarchyConflictError(
      'LAST_ACTIVE_ACTIVITY',
      'The last active activity cannot be deactivated.'
    )
  }
  if ((await countActiveBranchesOfActivity(tx, tenantId, activity.id)) > 0) {
    throw new HierarchyConflictError(
      'ACTIVITY_HAS_ACTIVE_BRANCHES',
      'This activity still has active branches. Deactivate or move them first.'
    )
  }
}

/** The default branch cannot be deactivated, the last active one neither. */
export async function assertCanDeactivateBranch(
  tx: TenantDb,
  tenantId: string,
  branch: BranchRow
): Promise<void> {
  if (branch.isDefault) {
    throw new HierarchyConflictError(
      'BRANCH_IS_DEFAULT',
      'The default branch cannot be deactivated. Make another branch the default first.'
    )
  }
  if ((await countActiveBranches(tx, tenantId)) <= 1) {
    throw new HierarchyConflictError(
      'LAST_ACTIVE_BRANCH',
      'The last active branch cannot be deactivated.'
    )
  }
  if (await branchHasOpenShift(tx, tenantId, branch.id)) {
    throw new HierarchyConflictError(
      'BRANCH_HAS_OPEN_SHIFT',
      'This branch has an open shift. Close it before deactivating the branch.'
    )
  }
  const [booking] = await tx.select({ id: serviceAppointments.id }).from(serviceAppointments).where(and(
    eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.branchId, branch.id),
    sql`${serviceAppointments.status} not in ('cancelled', 'no_show') and ${serviceAppointments.blockedUntil} > clock_timestamp()`,
  )).limit(1)
  if (booking) throw new HierarchyConflictError('BRANCH_HAS_LIVE_BOOKINGS', 'This branch still has live service bookings.')
}

/** A branch that is written to has to be active. */
export function assertBranchActive(branch: BranchRow): void {
  if (!branch.isActive) {
    throw new HierarchyConflictError(
      'BRANCH_INACTIVE',
      'This branch is not active.'
    )
  }
}

/** The activity a branch hangs under has to be active. */
export async function assertActivityActive(
  tx: TenantDb,
  tenantId: string,
  activityId: string
): Promise<ActivityRow> {
  const activity = await getActivity(tx, tenantId, activityId)
  if (!activity) {
    throw new HierarchyConflictError('ACTIVITY_NOT_FOUND', 'This activity does not exist.')
  }
  if (!activity.isActive) {
    throw new HierarchyConflictError(
      'ACTIVITY_INACTIVE',
      'This activity is not active.'
    )
  }
  return activity
}

/**
 * A shift may only open on a register whose stock location sits on the same
 * active branch.
 *
 * The rows are the ones the caller already read with an explicit tenant
 * predicate (never through a relation load), so a row of another tenant is a
 * missing row, not a silent NULL, and the check does not read them twice. A
 * register and a stock location that are not linked to a branch at all
 * (pre-backfill data) stay allowed: that gap is recorded as an accepted risk.
 */
export async function assertShiftBranchReady(
  tx: TenantDb,
  tenantId: string,
  profile: { branchId: string | null; warehouseId: string | null },
  warehouse: { branchId: string | null } | null
): Promise<void> {
  if (profile.warehouseId && !warehouse) {
    throw new HierarchyConflictError(
      'WAREHOUSE_NOT_FOUND',
      'The stock location of this register does not belong to this tenant.'
    )
  }

  const warehouseBranchId = warehouse?.branchId ?? null
  const profileBranchId = profile.branchId
  if ((profileBranchId || warehouseBranchId) && profileBranchId !== warehouseBranchId) {
    throw new HierarchyConflictError(
      'BRANCH_MISMATCH',
      'The register and its stock location belong to different branches.'
    )
  }

  const branchId = profileBranchId ?? warehouseBranchId
  if (!branchId) return
  const branch = await getBranch(tx, tenantId, branchId)
  if (!branch || !branch.isActive) {
    throw new HierarchyConflictError(
      'BRANCH_INACTIVE',
      'The branch of this register is not active.'
    )
  }
}

/** A register with an open shift cannot be moved or re-pointed. */
export async function assertNoOpenShift(
  tx: TenantDb,
  tenantId: string,
  profileIds: string[]
): Promise<void> {
  if (profileIds.length === 0) return
  const rows = await tx
    .select({ id: posOpeningEntries.id })
    .from(posOpeningEntries)
    .where(
      and(
        eq(posOpeningEntries.tenantId, tenantId),
        eq(posOpeningEntries.status, 'open'),
        inArray(posOpeningEntries.posProfileId, profileIds)
      )
    )
    .limit(1)
  if (rows.length > 0) {
    throw new HierarchyConflictError(
      'PROFILE_HAS_OPEN_SHIFT',
      'A register with an open shift cannot be moved.'
    )
  }
}

/**
 * A branch cannot be deactivated while one of its registers has an open
 * shift. Registers without a stock location count as well.
 */
export async function branchHasOpenShift(
  tx: TenantDb,
  tenantId: string,
  branchId: string
): Promise<boolean> {
  const rows = await tx
    .select({ id: posOpeningEntries.id })
    .from(posOpeningEntries)
    .innerJoin(
      posProfiles,
      and(
        eq(posOpeningEntries.posProfileId, posProfiles.id),
        eq(posOpeningEntries.tenantId, posProfiles.tenantId)
      )
    )
    .where(
      and(
        eq(posProfiles.tenantId, tenantId),
        eq(posProfiles.branchId, branchId),
        eq(posOpeningEntries.status, 'open')
      )
    )
    .limit(1)
  return rows.length > 0
}

/**
 * Station 1.8 (K8): the rule of 1.7 that a register or a stock location that
 * already carries operations cannot be moved is lifted in this release. The
 * history keeps the stamps it was written with, so a move never rewrites it.
 *
 * What stays:
 *
 *   - the rows that are about to be moved are locked FOR UPDATE NOWAIT, so a
 *     busy row is a retryable conflict (RESOURCE_BUSY) and never a deadlock;
 *   - a resource with an OPEN shift stays where it is: the shift of a
 *     cashier cannot change its site under them;
 *   - the caller checks that the branch of the destination is active and that
 *     a register and its stock location agree after the whole assignment.
 */
export async function assertResourcesMovable(
  tx: TenantDb,
  tenantId: string,
  options: { warehouseIds?: string[]; posProfileIds?: string[] }
): Promise<void> {
  const warehouseIds = options.warehouseIds ?? []
  const posProfileIds = options.posProfileIds ?? []

  // The stock locations are locked first, then the registers: one order
  // everywhere, so two movers cannot wait for each other.
  //
  // The lock is taken NOWAIT. A writer that holds a key-share lock on one of
  // these rows (a stock transfer that inserts a movement, for example) would
  // wait for us while we wait for it, and that is a deadlock. A row that is
  // busy is a retryable conflict (RESOURCE_BUSY), not a hang.
  try {
    if (warehouseIds.length > 0) {
      await tx
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.tenantId, tenantId), inArray(warehouses.id, warehouseIds)))
        .for('update', { noWait: true })
    }
    if (posProfileIds.length > 0) {
      await tx
        .select({ id: posProfiles.id })
        .from(posProfiles)
        .where(and(eq(posProfiles.tenantId, tenantId), inArray(posProfiles.id, posProfileIds)))
        .for('update', { noWait: true })
    }
  } catch (error) {
    if (isLockNotAvailable(error)) {
      throw new HierarchyConflictError(
        'RESOURCE_BUSY',
        'This stock location or register is being used by another operation right now. Try again in a moment.'
      )
    }
    throw error
  }

  // A register with an open shift stays where it is: the shift of a cashier
  // cannot change its site under them.
  if (posProfileIds.length > 0) {
    const rows = await tx
      .select({ id: posOpeningEntries.id })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.tenantId, tenantId),
          eq(posOpeningEntries.status, 'open'),
          inArray(posOpeningEntries.posProfileId, posProfileIds)
        )
      )
      .limit(1)
    if (rows.length > 0) {
      throw new HierarchyConflictError(
        'PROFILE_HAS_OPEN_SHIFT',
        'This register has an open shift and cannot be moved yet.'
      )
    }
  }

  // The same holds for a stock location with an open shift, even when the
  // register of that shift has since been moved elsewhere.
  if (warehouseIds.length > 0) {
    const rows = await tx
      .select({ id: posOpeningEntries.id })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.tenantId, tenantId),
          eq(posOpeningEntries.status, 'open'),
          inArray(posOpeningEntries.warehouseId, warehouseIds)
        )
      )
      .limit(1)
    if (rows.length > 0) {
      throw new HierarchyConflictError(
        'WAREHOUSE_HAS_OPEN_SHIFT',
        'This stock location has an open shift and cannot be moved yet.'
      )
    }
  }
}

/**
 * A register and its stock location must not end up on different branches.
 * The check runs over the whole affected set: the moved rows and every
 * register that hangs under a moved stock location.
 *
 * An unlinked side counts as a difference: a register on a branch whose stock
 * location is on no branch (or the other way round) is exactly the state that
 * blocks the opening of a shift.
 */
export async function assertAssignmentAgreement(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
  options: { warehouseIds?: string[]; posProfileIds?: string[] }
): Promise<void> {
  const movedWarehouses = new Set(options.warehouseIds ?? [])
  const movedProfiles = new Set(options.posProfileIds ?? [])

  const affectedProfileIds = new Set(movedProfiles)
  if (movedWarehouses.size > 0) {
    const linked = await tx
      .select({ id: posProfiles.id })
      .from(posProfiles)
      .where(
        and(
          eq(posProfiles.tenantId, tenantId),
          inArray(posProfiles.warehouseId, [...movedWarehouses])
        )
      )
    for (const row of linked) affectedProfileIds.add(row.id)
  }
  if (affectedProfileIds.size === 0) return

  const profileRows = await tx
    .select({
      id: posProfiles.id,
      branchId: posProfiles.branchId,
      warehouseId: posProfiles.warehouseId,
    })
    .from(posProfiles)
    .where(
      and(
        eq(posProfiles.tenantId, tenantId),
        inArray(posProfiles.id, [...affectedProfileIds])
      )
    )

  const warehouseIds = new Set(
    profileRows.map((row) => row.warehouseId).filter((id): id is string => Boolean(id))
  )
  const warehouseRows =
    warehouseIds.size > 0
      ? await tx
          .select({ id: warehouses.id, branchId: warehouses.branchId })
          .from(warehouses)
          .where(
            and(eq(warehouses.tenantId, tenantId), inArray(warehouses.id, [...warehouseIds]))
          )
      : []
  const warehouseBranch = new Map(warehouseRows.map((row) => [row.id, row.branchId]))

  for (const profile of profileRows) {
    // A register without a stock location has no pair to compare.
    if (!profile.warehouseId) continue
    const finalProfileBranch = movedProfiles.has(profile.id) ? branchId : profile.branchId
    const finalWarehouseBranch = movedWarehouses.has(profile.warehouseId)
      ? branchId
      : (warehouseBranch.get(profile.warehouseId) ?? null)
    // An unlinked side counts as a difference: a register on a branch whose
    // stock location is on no branch (or the other way round) is exactly the
    // state that blocks the opening of a shift.
    if (finalProfileBranch !== finalWarehouseBranch) {
      throw new HierarchyConflictError(
        'BRANCH_MISMATCH',
        'A register and its stock location must belong to the same branch. Move them together.'
      )
    }
  }
}

/**
 * A stock location and the registers that hang under it must not sit on
 * different branches.
 */
export async function assertWarehouseBranchAgreement(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string
): Promise<void> {
  const warehouseRows = await tx
    .select({ branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
    .limit(1)
  const warehouseBranch = warehouseRows[0]?.branchId ?? null
  if (!warehouseBranch) return

  const profiles = await tx
    .select({ id: posProfiles.id, branchId: posProfiles.branchId })
    .from(posProfiles)
    .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.warehouseId, warehouseId)))

  for (const profile of profiles) {
    if (profile.branchId && profile.branchId !== warehouseBranch) {
      throw new HierarchyConflictError(
        'BRANCH_MISMATCH',
        'A register of this stock location belongs to another branch. Move them together.'
      )
    }
  }
}

/**
 * The shift of a register, read with an explicit tenant predicate.
 */
async function loadOpeningEntry(
  tx: TenantDb,
  tenantId: string,
  openingEntryId: string
): Promise<{ warehouseId: string | null; posProfileId: string; branchId: string }> {
  const openingRows = await tx
    .select({
      warehouseId: posOpeningEntries.warehouseId,
      posProfileId: posOpeningEntries.posProfileId,
      branchId: posOpeningEntries.branchId,
    })
    .from(posOpeningEntries)
    .where(and(eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.id, openingEntryId)))
    .limit(1)
  const opening = openingRows[0]
  if (!opening) {
    throw new HierarchyConflictError(
      'OPENING_ENTRY_NOT_FOUND',
      'This shift does not exist.'
    )
  }
  return opening
}

/**
 * A cancelled closing entry reopens its shift, so the shift, its register and
 * the stock location have to line up again before the cancellation, the GL
 * reversal and the reconciliation delete happen.
 *
 * The closing entry and the opening entry have to name the same register, the
 * stored stock location of the shift has to be the current stock location of
 * that register, and the register and its stock location have to sit on the
 * same active branch.
 */
export async function assertReopenReady(
  tx: TenantDb,
  tenantId: string,
  options: { closingProfileId: string; openingEntryId: string }
): Promise<void> {
  const opening = await loadOpeningEntry(tx, tenantId, options.openingEntryId)

  if (opening.posProfileId !== options.closingProfileId) {
    throw new HierarchyConflictError(
      'PROFILE_MISMATCH',
      'This shift was opened on another register.'
    )
  }

  const profileRows = await tx
    .select({ branchId: posProfiles.branchId, warehouseId: posProfiles.warehouseId })
    .from(posProfiles)
    .where(
      and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.id, options.closingProfileId))
    )
    .limit(1)
  const profile = profileRows[0]
  if (!profile) {
    throw new HierarchyConflictError(
      'PROFILE_NOT_FOUND',
      'The register of this shift does not exist.'
    )
  }

  if (profile.warehouseId !== opening.warehouseId) {
    throw new HierarchyConflictError(
      'WAREHOUSE_MISMATCH',
      'The stock location of this shift is no longer the one of its register.'
    )
  }

  // The stock location of the register is read with an explicit tenant
  // predicate, so a row of another tenant is a missing row.
  let warehouse: { branchId: string | null } | null = null
  if (profile.warehouseId) {
    const warehouseRows = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, profile.warehouseId)))
      .limit(1)
    if (warehouseRows.length === 0) {
      throw new HierarchyConflictError(
        'WAREHOUSE_NOT_FOUND',
        'The stock location of this shift does not belong to this tenant.'
      )
    }
    warehouse = warehouseRows[0]
  }

  await assertShiftBranchReady(tx, tenantId, profile, warehouse)

  // Station 1.8: the shift reopens at the branch it was opened at, and at the
  // stock location it was opened at. A register or a stock location that was
  // moved to another branch cannot reopen it, even when the id of the stock
  // location did not change (section 5). Both sides are checked: a register
  // that stayed behind while its stock location moved cannot reopen the shift
  // either.
  if (opening.branchId !== profile.branchId) {
    throw new HierarchyConflictError(
      'BRANCH_MISMATCH',
      'This shift cannot be reopened: its register was moved to another branch.'
    )
  }
  if (warehouse && warehouse.branchId !== opening.branchId) {
    throw new HierarchyConflictError(
      'BRANCH_MISMATCH',
      'This shift cannot be reopened: its stock location was moved to another branch.'
    )
  }
}
