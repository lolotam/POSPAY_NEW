// The versions of the commission plans, read and locked (station 4.4).
//
// Two writers can touch the versions of a staff member at the same time: the
// assignment of one version and the bulk action of a plan. The rules of the
// concurrency are here, so every route locks the same rows in the same order:
// the plan row first, then the row of the staff member, always by id. Two
// paths that lock the same rows in the same order never wait for each other
// in a circle.

import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { commissionPlanVersions, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The newest version of a staff member.
 *
 * A staff member belongs to the plan of its newest version, and the newest is
 * the one with the greatest creation time, and, when two versions carry the
 * same creation time, the one with the greatest number. The effective date
 * never chooses the winner: the engine does not read it that way either
 * (selectCommissionPlanVersion), and a reader of the plans and the bulk
 * action have to see the same owner the engine sees.
 */
export interface LatestVersionOwner {
  userId: string
  planId: string
  version: number
  effectiveFrom: string
}

/**
 * The newest version of every staff member of the company.
 *
 * The read names the company of the rows, and not only the RLS: a reader of
 * another company must never see the plan of a staff member.
 *
 * @param db The tenant transaction of the caller
 * @param tenantId The company the rows belong to
 * @returns The newest version of every staff member, by staff member
 */
export async function loadLatestVersionOwners(
  db: TenantDb,
  tenantId: string,
): Promise<Map<string, LatestVersionOwner>> {
  const rows = await db
    .selectDistinctOn([commissionPlanVersions.userId], {
      userId: commissionPlanVersions.userId,
      planId: commissionPlanVersions.planId,
      version: commissionPlanVersions.version,
      // The date is read as text: the driver turns a date into a local
      // midnight, and the day of the rule must not move with the time zone
      // of the server.
      effectiveFrom: sql<string>`${commissionPlanVersions.effectiveFrom}::text`,
    })
    .from(commissionPlanVersions)
    .where(eq(commissionPlanVersions.tenantId, tenantId))
    .orderBy(
      commissionPlanVersions.userId,
      desc(commissionPlanVersions.createdAt),
      desc(commissionPlanVersions.version),
    )

  const owners = new Map<string, LatestVersionOwner>()
  for (const row of rows) {
    owners.set(row.userId, row)
  }
  return owners
}

/**
 * The staff members whose newest version is the given plan.
 *
 * @param owners The newest version of every staff member
 * @param planId The plan the staff members belong to
 * @returns The ids of the staff members, sorted
 */
export function staffOfPlan(
  owners: Map<string, LatestVersionOwner>,
  planId: string,
): string[] {
  const staff: string[] = []
  for (const [userId, owner] of owners) {
    if (owner.planId === planId) staff.push(userId)
  }
  return staff.sort()
}

/**
 * Locks the rows of the staff members, in the order of their ids.
 *
 * The lock is what serializes the writers: the assignment of a version and
 * the bulk action of a plan both take the row of the staff member before they
 * read the number of the next version, so two writers never take the same
 * number and never both pass the check of the date. The ids are sorted, so
 * two bulk actions that touch the same staff members lock them in the same
 * order and never wait for each other in a circle.
 *
 * The lock is FOR NO KEY UPDATE, and not FOR UPDATE: a writer of a rule holds
 * the foreign key of the person who wrote it, and the check of that key takes
 * a KEY SHARE on the row of the staff member. A KEY SHARE waits for a FOR
 * UPDATE, so the row of the staff member would wait for the writer of the
 * rule, and the writer of the rule would wait for the row: a deadlock. A KEY
 * SHARE does not wait for a FOR NO KEY UPDATE, and two FOR NO KEY UPDATE
 * locks of the same row still wait for each other, so the writers are still
 * serialized.
 *
 * @param db The tenant transaction of the caller
 * @param tenantId The company the staff members belong to
 * @param userIds The staff members to lock
 */
export async function lockStaffRows(
  db: TenantDb,
  tenantId: string,
  userIds: string[],
): Promise<void> {
  const ids = Array.from(new Set(userIds)).sort()
  if (ids.length === 0) return

  await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)))
    .orderBy(users.id)
    .for('no key update')
}