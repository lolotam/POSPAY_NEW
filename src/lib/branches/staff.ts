// The staff of a branch (station 4.3).
//
// A person may serve a line of a sale only when they may work in the branch of
// that sale. The rule is the rule of the branch scope of station 1.9 (the
// loader lives in src/lib/branches/scope.ts):
//
//   - the person is active;
//   - and they are the owner of the company, or their access mode is
//     'company', or they have a grant for the branch itself or for the
//     activity the branch belongs to.
//
// The scope is fail closed: a scoped person without any grant row is allowed
// nowhere, and an unknown or inactive person is allowed nowhere.
//
// This module owns that rule for the performers of a sale line. Station 4.10
// (the appointments per staff) reuses the same helper, so the rule stays in
// one place.

import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'
import { branches, userScopes, users } from '@/lib/db/schema'
import { COMPANY_SCOPE, emptyScope, type BranchScope } from './scope'
import type { TenantDb } from '@/lib/db/tenant-context'

/** One person of a branch. */
export interface BranchStaffMember {
  id: string
  fullName: string
  role: string
  /**
   * The optional tenant-local contact number (037). Profile data of the tenant
   * user only: never the global account phone and never a credential.
   */
  phone: string | null
}

/** The answer of the check of a list of people. */
export interface BranchStaffCheck {
  /** True when every person of the list is allowed in the branch. */
  ok: boolean
  /** The people of the list that are allowed in the branch. */
  allowed: string[]
  /** The people of the list that are not allowed in the branch. */
  refused: string[]
}

/**
 * The people who may work in a branch.
 *
 * The grants of a person are joined to the branch: a grant for the branch
 * itself and a grant for the activity of the branch both open it. The owner of
 * the company and a company user open every branch.
 *
 * @param db - The handle of the caller (the transaction of the sale)
 * @param tenantId - The tenant the branch belongs to
 * @param branchId - The branch the people must be allowed in
 * @param userIds - The people to look for, or null for every person of the branch
 */
async function queryBranchStaff(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  userIds: string[] | null,
): Promise<BranchStaffMember[]> {
  // The branch has to exist in the tenant of the caller. A branch that does
  // not exist (or that belongs to another company) opens no branch at all:
  // without this check the owner of the company and the company users would
  // be allowed in a branch that is not there, and the check would leak the
  // staff of a branch outside the scope of the caller.
  const branchRows = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
  if (branchRows.length === 0) return []

  const rows = await db
    .select({
      id: users.id,
      fullName: users.fullName,
      role: users.role,
      phone: users.contactPhone,
    })
    .from(users)
    .leftJoin(
      userScopes,
      and(
        eq(userScopes.tenantId, users.tenantId),
        eq(userScopes.userId, users.id),
      ),
    )
    .leftJoin(
      branches,
      and(
        eq(branches.tenantId, users.tenantId),
        eq(branches.id, branchId),
        or(
          eq(branches.id, userScopes.branchId),
          eq(branches.activityId, userScopes.activityId),
        ),
      ),
    )
    .where(and(
      eq(users.tenantId, tenantId),
      eq(users.isActive, true),
      userIds && userIds.length > 0 ? inArray(users.id, userIds) : undefined,
      or(
        eq(users.role, 'owner'),
        eq(users.accessMode, 'company'),
        isNotNull(branches.id),
      ),
    ))
    .orderBy(users.fullName)

  // A person with several grant rows for the branch comes back once per row.
  const seen = new Map<string, BranchStaffMember>()
  for (const row of rows) {
    if (!seen.has(row.id)) {
      seen.set(row.id, { id: row.id, fullName: row.fullName, role: row.role, phone: row.phone ?? null })
    }
  }

  return Array.from(seen.values())
}

/**
 * The people who may serve a line in a branch.
 *
 * The list is the list of the picker of the POS: it is the same set the check
 * of a line uses, so the POS never offers a person the server refuses.
 *
 * @param db - The handle of the caller (the transaction of the sale)
 * @param tenantId - The tenant the branch belongs to
 * @param branchId - The branch the people must be allowed in
 */
export async function loadBranchStaff(
  db: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<BranchStaffMember[]> {
  return queryBranchStaff(db, tenantId, branchId, null)
}

/**
 * The check of a list of people against a branch.
 *
 * The check runs one query for the whole list, so a cart with many lines
 * costs one statement and not one per line.
 *
 * @param db - The handle of the caller (the transaction of the sale)
 * @param tenantId - The tenant the branch belongs to
 * @param branchId - The branch the people must be allowed in
 * @param userIds - The people to check
 */
export async function checkStaffAllowedInBranch(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  userIds: readonly string[],
): Promise<BranchStaffCheck> {
  const unique = Array.from(new Set(userIds))
  if (unique.length === 0) return { ok: true, allowed: [], refused: [] }

  const rows = await queryBranchStaff(db, tenantId, branchId, unique)
  const allowed = rows.map((row) => row.id)
  const allowedSet = new Set(allowed)
  const refused = unique.filter((id) => !allowedSet.has(id))

  return { ok: refused.length === 0, allowed, refused }
}

/**
 * The scopes of many people at once (037).
 *
 * The contact number of the staff is shown and writable only for a person the
 * authority may manage, and the rule reads the live scope of every person. The
 * single loader (`loadBranchScope` in ./scope) answers one person per
 * statement; the staff page of the mobile roles read carries up to 500 people,
 * so this helper folds the same question into one statement. The decision is
 * the same ladder as the single loader: an unknown person has no scope at all,
 * an inactive person no branch, the owner the whole company, a company user
 * the whole company, and a scoped person the branches of the grants (an
 * activity grant covers every branch of the activity).
 *
 * @param tx - The handle of the caller (the transaction of the request)
 * @param tenantId - The tenant the people belong to
 * @param userIds - The people to load, at most the staff page of one branch
 */
export async function loadStaffBranchScopes(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
  userIds: string[],
): Promise<Map<string, BranchScope>> {
  const scopes = new Map<string, BranchScope>()
  if (userIds.length === 0) return scopes

  const ids = sql.join(userIds.map((id) => sql`${id}`), sql`, `)
  const result = await tx.execute(sql`
    WITH g AS (
      SELECT s."user_id" AS "user_id", b."id" AS "branch_id"
      FROM "user_scopes" s
      JOIN "branches" b
        ON b."tenant_id" = s."tenant_id"
       AND (b."id" = s."branch_id" OR b."activity_id" = s."activity_id")
      WHERE s."tenant_id" = ${tenantId} AND s."user_id" IN (${ids})
    )
    SELECT u."id" AS "user_id", u."role" AS "role", u."access_mode" AS "access_mode",
           u."is_active" AS "is_active", g."branch_id" AS "branch_id"
    FROM "users" u
    LEFT JOIN g ON g."user_id" = u."id"
    WHERE u."tenant_id" = ${tenantId} AND u."id" IN (${ids})
    ORDER BY u."id", g."branch_id" NULLS FIRST
  `)
  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []

  // The rows come back ordered by person, the branches of each grant behind
  // it, so one pass folds each person's ladder decision and then its branches.
  let currentId: string | null = null
  let inactive = false
  for (const row of rows) {
    const userId = typeof row.user_id === 'string' ? row.user_id : null
    if (!userId) continue
    if (userId !== currentId) {
      currentId = userId
      inactive = row.is_active !== true
      if (!inactive && (row.role === 'owner' || row.access_mode === 'company')) {
        scopes.set(userId, COMPANY_SCOPE)
        continue
      }
      if (!inactive) scopes.set(userId, emptyScope())
    }
    if (inactive) continue
    const scope = scopes.get(userId)
    const branchId = row.branch_id
    if (scope && scope.mode === 'scoped' && typeof branchId === 'string' &&
        !scope.branchIds.includes(branchId)) {
      scope.branchIds.push(branchId)
    }
  }
  return scopes
}
