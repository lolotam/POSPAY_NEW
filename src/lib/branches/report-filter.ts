// The branch filter of the report routes (station 1.8, K1).
//
// A report is filtered by the branch the operation was stamped with, never by
// the branch of a stock location or a register as it is today: a sale that
// happened in another branch keeps its own branch, even after the register
// moved. The filter therefore lives on the stamp of the operation itself
// (sales.branch_id, payments.branch_id, stock_movements.branch_id,
// pos_closing_entries.branch_id), and the current stock of a report is
// filtered by the branch of its stock location (warehouses.branch_id),
// because the stock of a branch is where it is today.
//
// The rules of the parameter:
//   - an absent parameter, an empty value and "all" mean every branch, so
//     every existing caller keeps the behaviour it has today;
//   - a value is the id of a branch of the tenant of the session, active or
//     not: the lookup filters on the tenant, so the branch of another
//     company is a missing branch;
//   - a malformed id is refused with 400, an unknown or foreign id with 404
//     "Branch not found".
//
// There is no limit per user here: the scope of a user over the branches is
// station 1.9.

import { and, eq } from 'drizzle-orm'
import { branches } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { uuidSchema } from '@/lib/validation/schemas/common'

/** The value of the branch parameter that means every branch. */
export const ALL_BRANCHES = 'all'

export interface ParsedBranchParam {
  ok: boolean
  /** The branch to filter on, or null for every branch. */
  branchId: string | null
  /** The reason the value was refused, when it was refused. */
  error?: string
}

export interface ResolvedBranchFilter {
  ok: boolean
  /** The branch to filter on, or null for every branch. */
  branchId: string | null
  /** The HTTP status of the refusal, when the value was refused. */
  status?: number
  /** The reason the value was refused, when the value was refused. */
  error?: string
}

/**
 * Read the branch parameter of a request.
 *
 * The value is not checked against the branches of the tenant here: the
 * format only. The existence of the branch is checked by
 * `resolveBranchFilter`, which needs the database.
 */
export function parseBranchParam(raw: string | null | undefined): ParsedBranchParam {
  if (raw === undefined || raw === null) return { ok: true, branchId: null }

  const value = raw.trim()
  if (value === '' || value === ALL_BRANCHES) return { ok: true, branchId: null }

  const parsed = uuidSchema.safeParse(value)
  if (!parsed.success) return { ok: false, branchId: null, error: 'Invalid branchId format' }

  return { ok: true, branchId: parsed.data }
}

/**
 * Read the branch parameter and check it against the branches of the tenant.
 *
 * The lookup filters on the tenant (WSR-012), so the branch of another
 * company is a missing branch and never a filter. An inactive branch of the
 * tenant is a valid filter: the history of a branch stays readable after the
 * branch is closed.
 */
export async function resolveBranchFilter(
  db: TenantDb,
  tenantId: string,
  raw: string | null | undefined
): Promise<ResolvedBranchFilter> {
  const parsed = parseBranchParam(raw)
  if (!parsed.ok) {
    return { ok: false, branchId: null, status: 400, error: parsed.error }
  }
  if (!parsed.branchId) return { ok: true, branchId: null }

  const rows = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, parsed.branchId)))
    .limit(1)

  if (rows.length === 0) {
    return { ok: false, branchId: null, status: 404, error: 'Branch not found' }
  }

  return { ok: true, branchId: parsed.branchId }
}
