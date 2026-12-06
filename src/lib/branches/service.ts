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
  stockMovements,
  warehouses,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { HierarchyConflictError } from './errors'

export type ActivityRow = typeof activities.$inferSelect
export type BranchRow = typeof branches.$inferSelect

/** The advisory lock key of a tenant: 'branch_hierarchy_' + tenant id. */
export const HIERARCHY_LOCK_PREFIX = 'branch_hierarchy_'

/**
 * Whether the database knows hashtext(). PostgreSQL has it, the in-process
 * PGlite of the test suites does not, so the capability is probed once and the
 * lock falls back to a key hashed in JavaScript.
 */
let hashTextSupported: boolean | null = null

/** Test-only: forget the cached capability probe. */
export function __resetHierarchyLockProbe(): void {
  hashTextSupported = null
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

/**
 * A stable 32-bit key for the same lock name, used when the database has no
 * hashtext(). PostgreSQL advisory locks take a signed int4.
 */
function fallbackLockKey(key: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash | 0
}

/**
 * Take the tenant hierarchy lock.
 *
 * The lock is a transaction-scoped advisory lock, so it is released when the
 * caller's transaction ends. Callers must take it before they read anything
 * they are going to write, and re-read it under the lock.
 */
export async function lockHierarchy(tx: TenantDb, tenantId: string): Promise<void> {
  const key = `${HIERARCHY_LOCK_PREFIX}${tenantId}`

  if (hashTextSupported === false) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${fallbackLockKey(key)})`)
    return
  }
  if (hashTextSupported === true) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`)
    return
  }

  // Unknown database: the probe runs inside a savepoint, so a build without
  // hashtext() cannot poison the caller's transaction with a failed statement.
  try {
    await tx.execute(sql`SAVEPOINT pospay_hierarchy_lock_probe`)
  } catch (error) {
    if (errorCode(error) !== '25P01') throw error
    // No transaction block: there is nothing to protect, and the lock is
    // released with the statement anyway.
    hashTextSupported = false
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${fallbackLockKey(key)})`)
    return
  }

  try {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`)
  } catch (error) {
    await tx.execute(sql`ROLLBACK TO SAVEPOINT pospay_hierarchy_lock_probe`)
    await tx.execute(sql`RELEASE SAVEPOINT pospay_hierarchy_lock_probe`)
    if (errorCode(error) !== '42883') throw error
    hashTextSupported = false
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${fallbackLockKey(key)})`)
    return
  }

  await tx.execute(sql`RELEASE SAVEPOINT pospay_hierarchy_lock_probe`)
  hashTextSupported = true
}

/**
 * True when the value is an IANA time zone. A null zone inherits the time zone
 * of the tenant, so it is never validated here.
 */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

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
 * The branch a stock location belongs to: its own branch, or the tenant
 * default when it has none yet.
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
  if (warehouse.branchId) return warehouse.branchId
  const fallback = await getDefaultBranch(tx, tenantId)
  return fallback?.id ?? null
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
  if (profile.branchId) return profile.branchId
  const fallback = await getDefaultBranch(tx, tenantId)
  return fallback?.id ?? null
}

/**
 * The branch of a register that is about to be created: the branch of its
 * stock location, otherwise the tenant default.
 */
export async function resolveBranchForNewProfile(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string | null
): Promise<string | null> {
  if (warehouseId) {
    const rows = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
      .limit(1)
    const warehouse = rows[0]
    if (!warehouse) return null
    if (warehouse.branchId) return warehouse.branchId
  }
  const fallback = await getDefaultBranch(tx, tenantId)
  return fallback?.id ?? null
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
 * active branch. A register and a stock location that are not linked to a
 * branch at all (a tenant that has no hierarchy yet) are left alone.
 */
export async function assertShiftBranchReady(
  tx: TenantDb,
  tenantId: string,
  profileId: string
): Promise<void> {
  const profileRows = await tx
    .select({ branchId: posProfiles.branchId, warehouseId: posProfiles.warehouseId })
    .from(posProfiles)
    .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.id, profileId)))
    .limit(1)
  const profile = profileRows[0]
  if (!profile) return

  let warehouseBranchId: string | null = null
  if (profile.warehouseId) {
    const warehouseRows = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, profile.warehouseId)))
      .limit(1)
    if (warehouseRows.length === 0) {
      throw new HierarchyConflictError(
        'BRANCH_MISMATCH',
        'The stock location of this register does not belong to this tenant.'
      )
    }
    warehouseBranchId = warehouseRows[0].branchId ?? null
  }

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
 * K2: 1.7 has no history column, so a register or a stock location that
 * already carries operations cannot be moved to another branch.
 */
export async function assertResourcesMovable(
  tx: TenantDb,
  tenantId: string,
  options: { warehouseIds?: string[]; posProfileIds?: string[] }
): Promise<void> {
  const warehouseIds = options.warehouseIds ?? []
  const posProfileIds = options.posProfileIds ?? []

  if (posProfileIds.length > 0) {
    const rows = await tx
      .select({ id: posOpeningEntries.id })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.tenantId, tenantId),
          inArray(posOpeningEntries.posProfileId, posProfileIds)
        )
      )
      .limit(1)
    if (rows.length > 0) {
      throw new HierarchyConflictError(
        'RESOURCE_HAS_HISTORY',
        'This register already has shifts and cannot be moved yet.'
      )
    }
  }

  if (warehouseIds.length === 0) return

  const movements = await tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(and(eq(stockMovements.tenantId, tenantId), inArray(stockMovements.warehouseId, warehouseIds)))
    .limit(1)
  if (movements.length > 0) {
    throw new HierarchyConflictError(
      'RESOURCE_HAS_HISTORY',
      'This stock location already has stock movements and cannot be moved yet.'
    )
  }

  const linkedProfiles = await tx
    .select({ id: posProfiles.id })
    .from(posProfiles)
    .where(and(eq(posProfiles.tenantId, tenantId), inArray(posProfiles.warehouseId, warehouseIds)))
  const linkedIds = linkedProfiles.map((row) => row.id)
  if (linkedIds.length === 0) return

  const openings = await tx
    .select({ id: posOpeningEntries.id })
    .from(posOpeningEntries)
    .where(
      and(
        eq(posOpeningEntries.tenantId, tenantId),
        inArray(posOpeningEntries.posProfileId, linkedIds)
      )
    )
    .limit(1)
  if (openings.length > 0) {
    throw new HierarchyConflictError(
      'RESOURCE_HAS_HISTORY',
      'A register of this stock location already has shifts, so it cannot be moved yet.'
    )
  }
}

/**
 * A register and its stock location must not end up on different branches.
 * The check runs over the whole affected set: the moved rows and every
 * register that hangs under a moved stock location.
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
    const finalProfileBranch = movedProfiles.has(profile.id) ? branchId : profile.branchId
    if (!finalProfileBranch || !profile.warehouseId) continue
    const finalWarehouseBranch = movedWarehouses.has(profile.warehouseId)
      ? branchId
      : (warehouseBranch.get(profile.warehouseId) ?? null)
    if (!finalWarehouseBranch) continue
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
 * The stored warehouse of a shift has to stay the current warehouse of its
 * register, otherwise reopening the shift would move the stock it belongs to.
 */
export async function assertOpeningWarehouseMatchesProfile(
  tx: TenantDb,
  tenantId: string,
  openingEntryId: string
): Promise<void> {
  const openingRows = await tx
    .select({ warehouseId: posOpeningEntries.warehouseId, posProfileId: posOpeningEntries.posProfileId })
    .from(posOpeningEntries)
    .where(and(eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.id, openingEntryId)))
    .limit(1)
  const opening = openingRows[0]
  if (!opening) return

  const profileRows = await tx
    .select({ warehouseId: posProfiles.warehouseId })
    .from(posProfiles)
    .where(
      and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.id, opening.posProfileId))
    )
    .limit(1)
  const profile = profileRows[0]
  if (!profile) return

  if (profile.warehouseId !== opening.warehouseId) {
    throw new HierarchyConflictError(
      'WAREHOUSE_MISMATCH',
      'The stock location of this shift is no longer the one of its register.'
    )
  }
}
