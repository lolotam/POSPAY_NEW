// The staff of a company (station 4.4).
//
// The rules of the commission are company rules: a plan, a version and an
// override carry no branch, so the staff they name is the staff of the whole
// company and not the staff of a branch. The helper of the branch
// (src/lib/branches/staff.ts) answers the people who may work in a branch,
// which is a narrower question, so it does not fit here.
//
// A staff member is a user of the tenant that is active: a person who is
// deactivated keeps the rules of the past, but no new rule is written for
// them.

import { and, eq } from 'drizzle-orm'
import { users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** One staff member of a company. */
export interface TenantStaffMember {
  id: string
  fullName: string
  role: string
}

/**
 * The active staff of a company.
 *
 * @param db The tenant transaction of the caller
 * @param tenantId The company the people belong to
 */
export async function loadActiveTenantStaff(
  db: TenantDb,
  tenantId: string,
): Promise<TenantStaffMember[]> {
  return db
    .select({
      id: users.id,
      fullName: users.fullName,
      role: users.role,
    })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)))
    .orderBy(users.fullName)
}

/**
 * Is this person an active staff member of the company?
 *
 * @param db The tenant transaction of the caller
 * @param tenantId The company the person belongs to
 * @param userId The person to look for
 */
export async function isActiveTenantStaff(
  db: TenantDb,
  tenantId: string,
  userId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.id, userId),
        eq(users.isActive, true),
      ),
    )
    .limit(1)
  return rows.length > 0
}
