/**
 * Station 1.7 (docs/pospay/specs/station-1.7-activities-branches.md, K1): verify
 * the activity/branch hierarchy links of every tenant.
 *
 * Usage:
 *   npx tsx scripts/verify-branch-links.ts             # read-only report (default)
 *   npx tsx scripts/verify-branch-links.ts --repair    # apply the same rules per tenant
 *   npx tsx scripts/verify-branch-links.ts --steady    # the steady state of station 1.8
 *   npx tsx scripts/verify-branch-links.ts --steady --repair  # fill the empty stamps only
 *
 * This is the R14 check: it runs after every hierarchy writer has shipped and it
 * must report zero findings before station 1.8 takes the hierarchy over.
 *
 * The script runs on the privileged connection (the shared pool every other
 * script in this folder uses), so it can look at all tenants at once. It never
 * writes without --repair, and every statement it writes filters on an explicit
 * tenant id and runs inside the transaction of the tenant it repairs (K6).
 *
 * Exit code 1 when anything is wrong: a finding that is still open after the
 * repair pass, or a conflict the repair pass cannot decide on its own.
 *
 * The helpers (runVerification, collectIssues, repairTenant, ...) take the
 * database handle as an argument, so a test can run them on an in-process
 * PGlite database instead of a real server.
 */
import 'dotenv/config'
import { sql } from 'drizzle-orm'
import { db, closeAllPools } from '../src/lib/db'

/** The drizzle handle the script runs on. */
export type DbHandle = typeof db

const REPAIR = process.argv.slice(2).includes('--repair')

/**
 * The steady state of station 1.8: the contract migration has run, so every
 * required stamp is filled and every child agrees with its parent.
 */
const STEADY = process.argv.slice(2).includes('--steady')

type IssueKind =
  | 'missing_default_activity'
  | 'missing_default_branch'
  | 'invalid_default_activity'
  | 'invalid_default_branch'
  | 'seed_activity_name_taken'
  | 'seed_branch_code_taken'
  | 'warehouse_null_branch'
  | 'warehouse_foreign_branch'
  | 'profile_null_branch'
  | 'profile_foreign_branch'
  | 'profile_foreign_warehouse'
  | 'profile_branch_mismatch'
  | 'operation_null_stamp'
  | 'child_parent_branch_mismatch'
  | 'dangling_parent_link'
  | 'return_origin_mismatch'
  | 'open_shift_branch_mismatch'
  | 'open_shift_warehouse_mismatch'

const ISSUE_LABELS: Record<IssueKind, string> = {
  missing_default_activity: 'tenant has no default activity',
  missing_default_branch: 'tenant has no default branch',
  invalid_default_activity: 'the default activity is not usable',
  invalid_default_branch: 'the default branch is not usable',
  seed_activity_name_taken: 'the seed activity name is already used by another activity',
  seed_branch_code_taken: 'the seed branch code MAIN is already used by another branch',
  warehouse_null_branch: 'warehouse without a branch',
  warehouse_foreign_branch: 'warehouse points at a branch of another tenant',
  profile_null_branch: 'POS profile without a branch',
  profile_foreign_branch: 'POS profile points at a branch of another tenant',
  profile_foreign_warehouse: 'POS profile points at a warehouse of another tenant',
  profile_branch_mismatch: 'POS profile and its warehouse disagree on the branch',
  operation_null_stamp: 'an operational row has no branch stamp',
  child_parent_branch_mismatch: 'a child and its parent carry different branches',
  dangling_parent_link: 'a child points at a parent that is missing or belongs to another tenant',
  return_origin_mismatch: 'the origin of a return does not carry the branch of its invoice',
  open_shift_branch_mismatch: 'an open shift disagrees with its register or its stock location',
  open_shift_warehouse_mismatch: 'an open shift works on another stock location than its register',
}

/**
 * The columns the expansion migration of station 1.8 adds.
 *
 * The verifier counts the rows that have no stamp yet. It never fills them:
 * the backfill of the operation stamps is a later dispatch (K3), and these
 * counts are the input of that work. The counts are a report, not a finding:
 * they never make the run fail.
 */
const OPERATION_STAMPS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'pos_opening_entries', column: 'branch_id' },
  { table: 'pos_closing_entries', column: 'branch_id' },
  { table: 'sales', column: 'branch_id' },
  { table: 'sales', column: 'original_branch_id' },
  { table: 'held_sales', column: 'branch_id' },
  { table: 'held_sales', column: 'pos_opening_entry_id' },
  { table: 'payments', column: 'branch_id' },
  { table: 'refunds', column: 'branch_id' },
  { table: 'stock_movements', column: 'branch_id' },
  { table: 'purchase_orders', column: 'branch_id' },
  { table: 'purchases', column: 'branch_id' },
  { table: 'work_orders', column: 'branch_id' },
  { table: 'restaurant_orders', column: 'branch_id' },
  { table: 'appointments', column: 'branch_id' },
  { table: 'day_end_sessions', column: 'branch_id' },
  { table: 'stock_transfers', column: 'from_branch_id' },
  { table: 'stock_transfers', column: 'to_branch_id' },
]

/**
 * The stamps the contract of 0143 makes NOT NULL.
 *
 * The origin branch of a return and the shift of a hold stay optional: the
 * data does not always prove them (a legacy hold has no shift, a return
 * without an invoice has no origin), so they are checked on their own.
 */
const REQUIRED_STAMPS: ReadonlyArray<{ table: string; column: string }> = OPERATION_STAMPS.filter(
  (stamp) =>
    !(stamp.table === 'sales' && stamp.column === 'original_branch_id') &&
    !(stamp.table === 'held_sales' && stamp.column === 'pos_opening_entry_id')
)

/** The rows of one tenant that have no stamp in one column. */
export interface OperationStampCount {
  tenantId: string
  tenantName: string
  table: string
  column: string
  /** The rows of the tenant without a stamp. */
  nullCount: number
  /** The rows of the tenant in total. */
  totalCount: number
  /** True when the column does not exist yet: the expansion migration has not run. */
  missing: boolean
}

/**
 * The rows of one tenant without a stamp, per column of the expansion.
 *
 * The table and the column names come from the constant list above, never
 * from the outside, and they are quoted as identifiers. The tenant id is a
 * parameter of the query, so the count of one tenant never leaks into the
 * count of another (K6).
 */
export async function collectOperationStampCounts(
  handle: DbHandle,
  tenant: TenantRow
): Promise<OperationStampCount[]> {
  const counts: OperationStampCount[] = []

  for (const stamp of OPERATION_STAMPS) {
    const column = await handle.execute(sql`
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ${stamp.table}
        AND column_name = ${stamp.column}
    `)
    if (asRows<{ one: number }>(column).length === 0) {
      counts.push({
        tenantId: tenant.id,
        tenantName: tenant.name,
        table: stamp.table,
        column: stamp.column,
        nullCount: 0,
        totalCount: 0,
        missing: true,
      })
      continue
    }

    const result = await handle.execute(sql`
      SELECT
        count(*)::int AS "total",
        count(*) FILTER (WHERE ${sql.identifier(stamp.column)} IS NULL)::int AS "nulls"
      FROM ${sql.identifier(stamp.table)}
      WHERE "tenant_id" = ${tenant.id}
    `)
    const row = asRows<{ total: number; nulls: number }>(result)[0]
    counts.push({
      tenantId: tenant.id,
      tenantName: tenant.name,
      table: stamp.table,
      column: stamp.column,
      nullCount: Number(row?.nulls ?? 0),
      totalCount: Number(row?.total ?? 0),
      missing: false,
    })
  }

  return counts
}


interface TenantRow {
  id: string
  name: string
  business_type: string
}

interface ActivityRow {
  id: string
  name: string
  business_type: string
  is_default: boolean
  is_active: boolean
}

interface BranchRow {
  id: string
  name: string
  code: string
  activity_id: string
  is_default: boolean
  is_active: boolean
}

interface WarehouseRow {
  id: string
  name: string
  branch_id: string | null
}

interface ProfileRow {
  id: string
  name: string
  branch_id: string | null
  warehouse_id: string | null
}

interface Issue {
  kind: IssueKind
  tenantId: string
  tenantName: string
  detail: string
}

interface TenantState {
  tenant: TenantRow
  activities: ActivityRow[]
  branches: BranchRow[]
  warehouses: WarehouseRow[]
  profiles: ProfileRow[]
}

interface RepairResult {
  activitiesCreated: number
  branchesCreated: number
  activitiesUpdated: number
  branchesUpdated: number
  warehousesUpdated: number
  profilesUpdated: number
  conflicts: string[]
}

function asRows<T>(result: { rows: unknown }): T[] {
  return result.rows as T[]
}

export async function loadTenantState(handle: DbHandle, tenant: TenantRow): Promise<TenantState> {
  // Every lookup below carries the tenant id explicitly (K6). The queries run
  // one after the other, so the state can also be read inside a transaction.
  const activities = await handle.execute(sql`
    SELECT "id", "name", "business_type"::text AS "business_type", "is_default", "is_active"
    FROM "activities"
    WHERE "tenant_id" = ${tenant.id}
    ORDER BY "id"
  `)
  const branches = await handle.execute(sql`
    SELECT "id", "name", "code", "activity_id", "is_default", "is_active"
    FROM "branches"
    WHERE "tenant_id" = ${tenant.id}
    ORDER BY "id"
  `)
  const warehouses = await handle.execute(sql`
    SELECT "id", "name", "branch_id"
    FROM "warehouses"
    WHERE "tenant_id" = ${tenant.id}
    ORDER BY "id"
  `)
  const profiles = await handle.execute(sql`
    SELECT "id", "name", "branch_id", "warehouse_id"
    FROM "pos_profiles"
    WHERE "tenant_id" = ${tenant.id}
    ORDER BY "id"
  `)

  return {
    tenant,
    activities: asRows<ActivityRow>(activities),
    branches: asRows<BranchRow>(branches),
    warehouses: asRows<WarehouseRow>(warehouses),
    profiles: asRows<ProfileRow>(profiles),
  }
}

/**
 * The warehouse a profile points at, read with the tenant on both sides.
 *
 * A warehouse of another tenant (or a warehouse that does not exist) is not
 * returned: for the tenant that asks, it is a missing warehouse, and that is
 * a conflict only a human can decide (K4).
 */
export async function loadWarehouse(
  handle: DbHandle,
  tenantId: string,
  warehouseId: string
): Promise<{ id: string; tenant_id: string; branch_id: string | null } | null> {
  const res = await handle.execute(sql`
    SELECT "id", "tenant_id", "branch_id"
    FROM "warehouses"
    WHERE "id" = ${warehouseId} AND "tenant_id" = ${tenantId}
  `)
  const rows = asRows<{ id: string; tenant_id: string; branch_id: string | null }>(res)
  return rows[0] ?? null
}

export function collectIssues(state: TenantState): Issue[] {
  const issues: Issue[] = []
  const { tenant } = state

  const add = (kind: IssueKind, detail: string) => {
    issues.push({ kind, tenantId: tenant.id, tenantName: tenant.name, detail })
  }

  const defaultActivity = state.activities.find((a) => a.is_default) ?? null
  const defaultBranch = state.branches.find((b) => b.is_default) ?? null

  if (!defaultActivity) {
    add('missing_default_activity', `no activity with is_default = true (expected name "${tenant.business_type}")`)
  } else {
    if (!defaultActivity.is_active) {
      add('invalid_default_activity', `activity ${defaultActivity.id} is inactive`)
    }
    if (!defaultActivity.name.trim()) {
      add('invalid_default_activity', `activity ${defaultActivity.id} has an empty name`)
    }
  }

  if (!defaultBranch) {
    add('missing_default_branch', 'no branch with is_default = true (expected code "MAIN")')
  } else {
    if (!defaultBranch.is_active) {
      add('invalid_default_branch', `branch ${defaultBranch.id} is inactive`)
    }
    if (!defaultBranch.name.trim() || !defaultBranch.code.trim()) {
      add('invalid_default_branch', `branch ${defaultBranch.id} has an empty name or code`)
    }
    const activity = state.activities.find((a) => a.id === defaultBranch.activity_id)
    if (!activity) {
      add('invalid_default_branch', `branch ${defaultBranch.id} points at the unknown activity ${defaultBranch.activity_id}`)
    } else if (!activity.is_active) {
      add('invalid_default_branch', `branch ${defaultBranch.id} hangs under the inactive activity ${activity.id}`)
    }
  }

  // The seed name and the seed code only block the tenant when the seed has
  // to be created.
  if (!defaultActivity) {
    const taken = state.activities.find(
      (a) => !a.is_default && a.name === tenant.business_type
    )
    if (taken) {
      add(
        'seed_activity_name_taken',
        `the activity ${taken.id} already uses the seed name "${tenant.business_type}"`
      )
    }
  }
  if (!defaultBranch) {
    const taken = state.branches.find((b) => !b.is_default && b.code === 'MAIN')
    if (taken) {
      add('seed_branch_code_taken', `the branch ${taken.id} already uses the seed code "MAIN"`)
    }
  }

  const branchIds = new Set(state.branches.map((b) => b.id))

  for (const warehouse of state.warehouses) {
    if (!warehouse.branch_id) {
      add('warehouse_null_branch', `warehouse ${warehouse.id} ("${warehouse.name}") has no branch`)
    } else if (!branchIds.has(warehouse.branch_id)) {
      add('warehouse_foreign_branch', `warehouse ${warehouse.id} ("${warehouse.name}") points at the branch ${warehouse.branch_id} of another tenant`)
    }
  }

  for (const profile of state.profiles) {
    if (!profile.branch_id) {
      add('profile_null_branch', `profile ${profile.id} ("${profile.name}") has no branch`)
    } else if (!branchIds.has(profile.branch_id)) {
      add('profile_foreign_branch', `profile ${profile.id} ("${profile.name}") points at the branch ${profile.branch_id} of another tenant`)
    }
  }

  return issues
}

/** The cross-tenant and disagreement checks need the warehouse of each profile. */
export async function collectProfileLinkIssues(handle: DbHandle, state: TenantState): Promise<Issue[]> {
  const issues: Issue[] = []
  const { tenant } = state

  for (const profile of state.profiles) {
    if (!profile.warehouse_id) continue

    const warehouse = await loadWarehouse(handle, tenant.id, profile.warehouse_id)
    if (!warehouse) {
      issues.push({
        kind: 'profile_foreign_warehouse',
        tenantId: tenant.id,
        tenantName: tenant.name,
        detail: `profile ${profile.id} ("${profile.name}") points at the warehouse ${profile.warehouse_id}, which does not belong to this tenant`,
      })
      continue
    }

    if (
      profile.branch_id &&
      (warehouse.branch_id === null || warehouse.branch_id !== profile.branch_id)
    ) {
      issues.push({
        kind: 'profile_branch_mismatch',
        tenantId: tenant.id,
        tenantName: tenant.name,
        detail: `profile ${profile.id} ("${profile.name}") is on branch ${profile.branch_id} but its warehouse ${warehouse.id} is on branch ${warehouse.branch_id ?? 'NULL'}`,
      })
    }
  }

  return issues
}

/** The advisory lock key of a tenant: 'branch_hierarchy_' + tenant id (K3). */
const HIERARCHY_LOCK_PREFIX = 'branch_hierarchy_'

/**
 * A tenant has conflicts that only a human can decide. The repair stops and
 * rolls back, so the tenant keeps exactly what it had.
 */
class RepairConflictError extends Error {
  readonly conflicts: string[]

  constructor(conflicts: string[]) {
    super(conflicts.join('; '))
    this.name = 'RepairConflictError'
    this.conflicts = conflicts
  }
}

/** The tenant and its hierarchy rows, read with the tenant id on both sides. */
async function loadTenantStateFor(handle: DbHandle, tenantId: string): Promise<TenantState | null> {
  const tenantsResult = await handle.execute(sql`
    SELECT "id", "name", "business_type"::text AS "business_type"
    FROM "tenants"
    WHERE "id" = ${tenantId}
  `)
  const tenant = asRows<TenantRow>(tenantsResult)[0]
  if (!tenant) return null
  return loadTenantState(handle, tenant)
}

/**
 * Every conflict of a tenant, read under the hierarchy lock.
 *
 * The conflicts are the ones the migration aborts on (K1) plus the ones the
 * backfill rules refuse to decide (K4): an unusable default, a seed name or
 * seed code that is already taken, a stock location of another tenant and a
 * register that disagrees with its stock location.
 */
function detectConflicts(state: TenantState): string[] {
  const conflicts: string[] = []
  const { tenant } = state

  const defaultActivity = state.activities.find((a) => a.is_default) ?? null
  const defaultBranch = state.branches.find((b) => b.is_default) ?? null

  if (defaultActivity) {
    if (!defaultActivity.is_active) {
      conflicts.push(`the default activity ${defaultActivity.id} is inactive`)
    }
    if (!defaultActivity.name.trim()) {
      conflicts.push(`the default activity ${defaultActivity.id} has an empty name`)
    }
  } else {
    const taken = state.activities.find(
      (a) => !a.is_default && a.name === tenant.business_type
    )
    if (taken) {
      conflicts.push(
        `the seed activity name "${tenant.business_type}" is already used by the activity ${taken.id}`
      )
    }
  }

  if (defaultBranch) {
    if (!defaultBranch.is_active) {
      conflicts.push(`the default branch ${defaultBranch.id} is inactive`)
    }
    if (!defaultBranch.name.trim() || !defaultBranch.code.trim()) {
      conflicts.push(`the default branch ${defaultBranch.id} has an empty name or code`)
    }
    const activity = state.activities.find((a) => a.id === defaultBranch.activity_id)
    if (!activity) {
      conflicts.push(
        `the default branch ${defaultBranch.id} hangs under the unknown activity ${defaultBranch.activity_id}`
      )
    } else if (!activity.is_active) {
      conflicts.push(
        `the default branch ${defaultBranch.id} hangs under the inactive activity ${activity.id}`
      )
    }
  } else {
    const taken = state.branches.find((b) => !b.is_default && b.code === 'MAIN')
    if (taken) {
      conflicts.push(`the seed branch code "MAIN" is already used by the branch ${taken.id}`)
    }
  }

  const branchIds = new Set(state.branches.map((b) => b.id))
  for (const warehouse of state.warehouses) {
    if (warehouse.branch_id && !branchIds.has(warehouse.branch_id)) {
      conflicts.push(
        `the warehouse ${warehouse.id} points at the branch ${warehouse.branch_id} of another tenant`
      )
    }
  }

  const warehousesById = new Map(state.warehouses.map((w) => [w.id, w]))
  for (const profile of state.profiles) {
    if (!profile.warehouse_id) continue
    const warehouse = warehousesById.get(profile.warehouse_id)
    if (!warehouse) {
      conflicts.push(
        `the profile ${profile.id} points at the warehouse ${profile.warehouse_id}, which does not belong to this tenant`
      )
      continue
    }
    if (!profile.branch_id) continue
    // The stock location is resolved first (K4): an unlinked one joins the
    // default branch, so a register on another branch disagrees with it.
    const resolvedBranch = warehouse.branch_id ?? defaultBranch?.id ?? null
    if (!resolvedBranch || resolvedBranch !== profile.branch_id) {
      conflicts.push(
        `the profile ${profile.id} is on branch ${profile.branch_id} but its warehouse ${warehouse.id} is on branch ${warehouse.branch_id ?? 'the new default branch'}`
      )
    }
  }

  return conflicts
}
/**
 * Apply the same rules as the migration backfill (K1/K4) for one tenant, in one
 * transaction. Every statement filters on the tenant id.
 *
 * The hierarchy lock is taken first, then the state of the tenant is read
 * inside the transaction. Every conflict is detected before the first write:
 * a tenant with a conflict is rolled back and reported, a tenant without one
 * only gets its missing defaults and its NULL links filled. An existing
 * default and an existing link are never changed.
 */
export async function repairTenant(handle: DbHandle, state: TenantState): Promise<RepairResult> {
  const result: RepairResult = {
    activitiesCreated: 0,
    branchesCreated: 0,
    activitiesUpdated: 0,
    branchesUpdated: 0,
    warehousesUpdated: 0,
    profilesUpdated: 0,
    conflicts: [],
  }

  const tenantId = state.tenant.id

  // The counters live in the transaction: they are only reported when it
  // commits, so a rolled back repair never claims a change.
  const counters = {
    activitiesCreated: 0,
    branchesCreated: 0,
    warehousesUpdated: 0,
    profilesUpdated: 0,
  }

  try {
    await handle.transaction(async (tx) => {
      // The hierarchy lock comes first (K3): the defaults and the links of
      // this tenant are read under it, so a branch edit cannot slip in
      // between the read and the write.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${HIERARCHY_LOCK_PREFIX}::text || ${tenantId}))`
      )

      // The tenant state is read inside the transaction.
      const fresh = await loadTenantStateFor(tx as unknown as DbHandle, tenantId)
      if (!fresh) {
        throw new RepairConflictError([`the tenant ${tenantId} does not exist`])
      }

      // Every conflict is detected before the first write: a tenant with a
      // conflict keeps exactly what it had.
      const conflicts = detectConflicts(fresh)
      if (conflicts.length > 0) {
        throw new RepairConflictError(conflicts)
      }

      // 1. the default activity
      let defaultActivity = fresh.activities.find((a) => a.is_default) ?? null

      if (!defaultActivity) {
        const seedName = fresh.tenant.business_type
        const inserted = await tx.execute(sql`
          INSERT INTO "activities" ("tenant_id", "name", "business_type", "is_default", "is_active")
          VALUES (${tenantId}, ${seedName}, ${fresh.tenant.business_type}::business_type, true, true)
          RETURNING "id"
        `)
        const insertedId = asRows<{ id: string }>(inserted)[0]?.id
        if (!insertedId) {
          throw new Error(`Failed to create the default activity of tenant ${tenantId}.`)
        }
        defaultActivity = {
          id: insertedId,
          name: seedName,
          business_type: fresh.tenant.business_type,
          is_default: true,
          is_active: true,
        }
        counters.activitiesCreated++
      }
      // 2. the default branch, under the tenant's default activity
      let defaultBranch = fresh.branches.find((b) => b.is_default) ?? null

      if (!defaultBranch) {
        const inserted = await tx.execute(sql`
          INSERT INTO "branches" ("tenant_id", "activity_id", "name", "code", "is_default", "is_active")
          VALUES (${tenantId}, ${defaultActivity.id}, ${fresh.tenant.name}, 'MAIN', true, true)
          RETURNING "id"
        `)
        const insertedId = asRows<{ id: string }>(inserted)[0]?.id
        if (!insertedId) {
          throw new Error(`Failed to create the default branch of tenant ${tenantId}.`)
        }
        defaultBranch = {
          id: insertedId,
          name: fresh.tenant.name,
          code: 'MAIN',
          activity_id: defaultActivity.id,
          is_default: true,
          is_active: true,
        }
        counters.branchesCreated++
      }

      // 3. the warehouses follow the tenant's default branch (K4: the
      // warehouses first, so a register follows its own stock location)
      const warehouses = await tx.execute(sql`
        UPDATE "warehouses"
        SET "branch_id" = ${defaultBranch.id}, "updated_at" = now()
        WHERE "tenant_id" = ${tenantId}
          AND "branch_id" IS NULL
      `)
      counters.warehousesUpdated += warehouses.rowCount ?? 0

      // 4. the profiles follow their own warehouse, then the tenant's default
      const profiles = await tx.execute(sql`
        UPDATE "pos_profiles" p
        SET "branch_id" = w."branch_id", "updated_at" = now()
        FROM "warehouses" w
        WHERE p."tenant_id" = ${tenantId}
          AND w."id" = p."warehouse_id"
          AND w."tenant_id" = ${tenantId}
          AND w."branch_id" IS NOT NULL
          AND p."branch_id" IS NULL
      `)
      counters.profilesUpdated += profiles.rowCount ?? 0

      // A register without a stock location joins the default branch (K4). A
      // register that points at a stock location of another tenant is a
      // conflict, and it was reported before the first write, so it never
      // reaches this statement.
      const profilesWithoutWarehouse = await tx.execute(sql`
        UPDATE "pos_profiles"
        SET "branch_id" = ${defaultBranch.id}, "updated_at" = now()
        WHERE "tenant_id" = ${tenantId}
          AND "branch_id" IS NULL
          AND "warehouse_id" IS NULL
      `)
      counters.profilesUpdated += profilesWithoutWarehouse.rowCount ?? 0
    })
  } catch (error) {
    if (error instanceof RepairConflictError) {
      // The transaction rolled back: the tenant keeps exactly what it had.
      result.conflicts.push(...error.conflicts)
      return result
    }
    throw error
  }

  result.activitiesCreated = counters.activitiesCreated
  result.branchesCreated = counters.branchesCreated
  result.warehousesUpdated = counters.warehousesUpdated
  result.profilesUpdated = counters.profilesUpdated

  return result
}

/**
 * The pairs of a child and its parent that the steady state checks.
 *
 * The tenant is on both sides of every pair, and the parent is read with a
 * LEFT JOIN, so a link that points at nothing (or at a row of another
 * tenant) is reported and not skipped silently (K3).
 *
 * The last pairs are the pairs of K5: the links that no composite foreign
 * key protects, so the verifier is the only thing that keeps them honest.
 */
const STEADY_LINK_PAIRS: ReadonlyArray<{
  childTable: string
  childColumn: string
  parentTable: string
  /** The name of the child in the report. */
  child: string
  /** The name of the parent in the report. */
  parent: string
}> = [
  {
    childTable: 'payments',
    childColumn: 'sale_id',
    parentTable: 'sales',
    child: 'payment',
    parent: 'sale',
  },
  {
    childTable: 'refunds',
    childColumn: 'sale_id',
    parentTable: 'sales',
    child: 'refund',
    parent: 'sale',
  },
  {
    childTable: 'pos_closing_entries',
    childColumn: 'opening_entry_id',
    parentTable: 'pos_opening_entries',
    child: 'closing',
    parent: 'shift',
  },
  {
    childTable: 'sales',
    childColumn: 'pos_opening_entry_id',
    parentTable: 'pos_opening_entries',
    child: 'sale',
    parent: 'shift',
  },
  {
    childTable: 'held_sales',
    childColumn: 'pos_opening_entry_id',
    parentTable: 'pos_opening_entries',
    child: 'hold',
    parent: 'shift',
  },
  // The pairs of K5.
  {
    childTable: 'purchases',
    childColumn: 'purchase_order_id',
    parentTable: 'purchase_orders',
    child: 'purchase',
    parent: 'purchase order',
  },
  {
    childTable: 'purchases',
    childColumn: 'return_against',
    parentTable: 'purchases',
    child: 'purchase return',
    parent: 'original purchase',
  },
  {
    childTable: 'appointments',
    childColumn: 'work_order_id',
    parentTable: 'work_orders',
    child: 'appointment',
    parent: 'work order',
  },
  {
    childTable: 'appointments',
    childColumn: 'parent_appointment_id',
    parentTable: 'appointments',
    child: 'recurring appointment',
    parent: 'parent appointment',
  },
  {
    childTable: 'work_orders',
    childColumn: 'sale_id',
    parentTable: 'sales',
    child: 'work order',
    parent: 'sale',
  },
  {
    childTable: 'sales',
    childColumn: 'work_order_id',
    parentTable: 'work_orders',
    child: 'sale',
    parent: 'work order',
  },
  {
    childTable: 'restaurant_orders',
    childColumn: 'sale_id',
    parentTable: 'sales',
    child: 'restaurant order',
    parent: 'sale',
  },
  {
    childTable: 'sales',
    childColumn: 'restaurant_order_id',
    parentTable: 'restaurant_orders',
    child: 'sale',
    parent: 'restaurant order',
  },
]

/**
 * The steady state of station 1.8: the contract of 0143 has run, so every
 * required stamp is filled and every child agrees with its parent.
 *
 * The history is never judged here: a document keeps the branch it had when
 * it was written, so a stock location that moved later does not make an old
 * invoice wrong. Only the links that are read today are checked: a register
 * and its stock location, and every shift that is still open.
 */
export async function collectSteadyStateIssues(
  handle: DbHandle,
  tenant: TenantRow
): Promise<Issue[]> {
  const issues: Issue[] = []
  const add = (kind: IssueKind, detail: string) => {
    issues.push({ kind, tenantId: tenant.id, tenantName: tenant.name, detail })
  }

  // The counts of the stamps come first: they say whether the contract
  // migration has run at all. Without it there is no steady state to check.
  const counts = await collectOperationStampCounts(handle, tenant)
  if (counts.some((count) => count.missing)) {
    return []
  }

  // 1. A required stamp that is still empty.
  for (const stamp of counts) {
    if (stamp.nullCount === 0) continue
    if (!REQUIRED_STAMPS.some((s) => s.table === stamp.table && s.column === stamp.column)) {
      continue
    }
    add(
      'operation_null_stamp',
      `${stamp.table}.${stamp.column} has ${stamp.nullCount} row(s) without a stamp`
    )
  }

  // 2. A child carries the branch of its parent.
  //
  //    The parent is read with a LEFT JOIN, so a link that points at nothing
  //    (or at a row of another tenant) is reported and not skipped silently
  //    (K3). The link itself is optional: a row that has no link is not a
  //    finding.
  for (const pair of STEADY_LINK_PAIRS) {
    const linkRows = await handle.execute(sql`
      SELECT c."id"::text AS "id", c."branch_id"::text AS "branch",
             c.${sql.identifier(pair.childColumn)}::text AS "link",
             p."id"::text AS "parent_id", p."branch_id"::text AS "parent",
             x."tenant_id"::text AS "parent_tenant"
      FROM ${sql.identifier(pair.childTable)} c
      LEFT JOIN ${sql.identifier(pair.parentTable)} p
        ON p."tenant_id" = c."tenant_id" AND p."id" = c.${sql.identifier(pair.childColumn)}
      LEFT JOIN ${sql.identifier(pair.parentTable)} x
        ON x."id" = c.${sql.identifier(pair.childColumn)}
      WHERE c."tenant_id" = ${tenant.id}
        AND c.${sql.identifier(pair.childColumn)} IS NOT NULL
        AND (p."id" IS NULL OR c."branch_id" IS DISTINCT FROM p."branch_id")
      ORDER BY c."id"
    `)
    for (const row of asRows<{
      id: string
      branch: string | null
      link: string | null
      parent_id: string | null
      parent: string | null
      parent_tenant: string | null
    }>(linkRows)) {
      if (!row.parent_id) {
        // The parent is not there: the link points at nothing, or at a row of
        // another tenant.
        const where =
          row.parent_tenant && row.parent_tenant !== tenant.id
            ? 'belongs to another tenant'
            : 'does not exist'
        add(
          'dangling_parent_link',
          `the ${pair.child} ${row.id} points at the ${pair.parent} ${row.link ?? 'NULL'}, which ${where}`
        )
        continue
      }
      add(
        'child_parent_branch_mismatch',
        `${pair.child} ${row.id} is on branch ${row.branch ?? 'NULL'} but its ${pair.parent} is on branch ${row.parent ?? 'NULL'}`
      )
    }
  }

  // 3. The origin of a return carries the branch of the invoice it was made
  //    against.
  const originRows = await handle.execute(sql`
    SELECT s."id"::text AS "id", s."original_branch_id"::text AS "origin", o."branch_id"::text AS "parent"
    FROM "sales" s
    JOIN "sales" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."return_against"
    WHERE s."tenant_id" = ${tenant.id}
      AND (s."original_branch_id" IS NULL OR s."original_branch_id" IS DISTINCT FROM o."branch_id")
    ORDER BY s."id"
  `)
  for (const row of asRows<{ id: string; origin: string | null; parent: string | null }>(originRows)) {
    add(
      'return_origin_mismatch',
      `return ${row.id} has the origin branch ${row.origin ?? 'NULL'} but its invoice is on branch ${row.parent ?? 'NULL'}`
    )
  }

  // 4. An open shift agrees with its register and with its stock location.
  const shiftRows = await handle.execute(sql`
    SELECT o."id"::text AS "id", o."branch_id"::text AS "branch",
           p."branch_id"::text AS "profile", w."branch_id"::text AS "warehouse"
    FROM "pos_opening_entries" o
    LEFT JOIN "pos_profiles" p ON p."tenant_id" = o."tenant_id" AND p."id" = o."pos_profile_id"
    LEFT JOIN "warehouses" w ON w."tenant_id" = o."tenant_id" AND w."id" = o."warehouse_id"
    WHERE o."tenant_id" = ${tenant.id}
      AND o."status" = 'open'
      AND (
        p."id" IS NULL
        OR w."id" IS NULL
        OR o."branch_id" IS DISTINCT FROM p."branch_id"
        OR o."branch_id" IS DISTINCT FROM w."branch_id"
      )
    ORDER BY o."id"
  `)
  for (const row of asRows<{ id: string; branch: string | null; profile: string | null; warehouse: string | null }>(
    shiftRows
  )) {
    add(
      'open_shift_branch_mismatch',
      `the open shift ${row.id} is on branch ${row.branch ?? 'NULL'} but its register is on ${row.profile ?? 'NULL'} and its stock location on ${row.warehouse ?? 'NULL'}`
    )
  }

  // The stock location of an open shift is the stock location of its
  // register: a shift that works on another stock location than its register
  // is a finding of today, not a history.
  const shiftWarehouseRows = await handle.execute(sql`
    SELECT o."id"::text AS "id", o."warehouse_id"::text AS "shift_warehouse",
           p."warehouse_id"::text AS "profile_warehouse"
    FROM "pos_opening_entries" o
    LEFT JOIN "pos_profiles" p ON p."tenant_id" = o."tenant_id" AND p."id" = o."pos_profile_id"
    WHERE o."tenant_id" = ${tenant.id}
      AND o."status" = 'open'
      AND o."warehouse_id" IS DISTINCT FROM p."warehouse_id"
    ORDER BY o."id"
  `)
  for (const row of asRows<{
    id: string
    shift_warehouse: string | null
    profile_warehouse: string | null
  }>(shiftWarehouseRows)) {
    add(
      'open_shift_warehouse_mismatch',
      `the open shift ${row.id} works on the stock location ${row.shift_warehouse ?? 'NULL'} but its register works on ${row.profile_warehouse ?? 'NULL'}`
    )
  }

  return issues
}

export interface SteadyRepairResult {
  /** The origin branch of a return that was filled. */
  salesOriginsFilled: number
  /** The conflicts the repair pass cannot decide on its own. */
  conflicts: string[]
}

/**
 * Fill the empty stamps of the steady state, and only those.
 *
 * A stamp that is already there is never changed: the branch of a document
 * is the branch it had when it was written, so a repair that "corrects" it
 * would rewrite the history.
 */
export async function repairSteadyState(
  handle: DbHandle,
  tenant: TenantRow
): Promise<SteadyRepairResult> {
  const result: SteadyRepairResult = { salesOriginsFilled: 0, conflicts: [] }

  try {
    await handle.transaction(async (tx) => {
      // The hierarchy lock comes first (K3), like every other write of this
      // script.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${HIERARCHY_LOCK_PREFIX}::text || ${tenant.id}))`
      )

      // The origin branch of a return is the branch of the invoice it was
      // made against. The tenant is on both sides of the lookup, and only a
      // NULL stamp is touched.
      const filled = await tx.execute(sql`
        UPDATE "sales" s
           SET "original_branch_id" = o."branch_id"
          FROM "sales" o
         WHERE s."tenant_id" = ${tenant.id}
           AND s."original_branch_id" IS NULL
           AND s."return_against" IS NOT NULL
           AND o."tenant_id" = s."tenant_id"
           AND o."id" = s."return_against"
      `)
      result.salesOriginsFilled = filled.rowCount ?? 0
    })
  } catch (error) {
    result.conflicts.push(
      `the empty origin branch of a return could not be filled: ${error instanceof Error ? error.message : String(error)}`
    )
  }

  return result
}
export interface VerificationResult {
  tenantsChecked: number
  findings: Map<IssueKind, Issue[]>
  conflicts: string[]
  /** The rows without a branch stamp, per tenant and per column (report only). */
  operationStamps: OperationStampCount[]
  repairedTenants: number
  repairedActivities: number
  repairedBranches: number
  repairedWarehouses: number
  repairedProfiles: number
  /** The empty stamps of the steady state that were filled. */
  repairedSteadyRows: number
  /** The tenants that only the repair of the steady state changed. */
  repairedSteadyTenants: number
  /** True when nothing is open: no finding and no conflict left. */
  clean: boolean
}

/**
 * Walk every tenant, report what is wrong and (with repair) fix what can be
 * fixed. The findings are what is still open when the pass ends.
 */
export async function runVerification(
  handle: DbHandle,
  repair: boolean,
  steady = false
): Promise<VerificationResult> {
  const tenantsResult = await handle.execute(sql`
    SELECT "id", "name", "business_type"::text AS "business_type"
    FROM "tenants"
    ORDER BY "id"
  `)
  const tenants = asRows<TenantRow>(tenantsResult)

  const findings = new Map<IssueKind, Issue[]>()
  const conflicts: string[] = []
  const operationStamps: OperationStampCount[] = []
  let repairedTenants = 0
  let repairedActivities = 0
  let repairedBranches = 0
  let repairedWarehouses = 0
  let repairedProfiles = 0
  let repairedSteadyRows = 0
  let repairedSteadyTenants = 0

  for (const tenant of tenants) {
    const state = await loadTenantState(handle, tenant)
    let issues = [...collectIssues(state), ...(await collectProfileLinkIssues(handle, state))]

    // The branch stamps of the operations are counted for every tenant, also
    // when the hierarchy itself is clean: the counts are the input of the
    // backfill of station 1.8, not a finding of the hierarchy, so they never
    // make the run fail.
    operationStamps.push(...(await collectOperationStampCounts(handle, tenant)))

    // The steady state is a mode of its own: it checks the contract of 1.8
    // on top of the hierarchy.
    if (steady) {
      issues = [...issues, ...(await collectSteadyStateIssues(handle, tenant))]
    }

    if (issues.length === 0) continue

    if (repair) {
      // A tenant is counted once, whether the repair of the hierarchy or the
      // repair of the steady state is the one that wrote something.
      let tenantRepaired = false
      const repairResult = await repairTenant(handle, state)
      conflicts.push(...repairResult.conflicts.map((c) => `tenant ${tenant.id} (${tenant.name}): ${c}`))
      repairedActivities += repairResult.activitiesCreated + repairResult.activitiesUpdated
      repairedBranches += repairResult.branchesCreated + repairResult.branchesUpdated
      repairedWarehouses += repairResult.warehousesUpdated
      repairedProfiles += repairResult.profilesUpdated
      if (
        repairResult.activitiesCreated + repairResult.branchesCreated + repairResult.activitiesUpdated +
          repairResult.branchesUpdated + repairResult.warehousesUpdated + repairResult.profilesUpdated >
        0
      ) {
        tenantRepaired = true
      }

      // The repair of the steady state fills the empty stamps only.
      if (steady) {
        const steadyRepair = await repairSteadyState(handle, tenant)
        repairedSteadyRows += steadyRepair.salesOriginsFilled
        if (steadyRepair.salesOriginsFilled > 0) {
          tenantRepaired = true
          repairedSteadyTenants++
        }
        conflicts.push(
          ...steadyRepair.conflicts.map(
            (conflict) => `tenant ${tenant.id} (${tenant.name}): ${conflict}`
          )
        )
      }

      if (tenantRepaired) {
        repairedTenants++
      }

      // The findings below are what is still open after the repair, so a clean
      // repair pass ends with exit code 0.
      const repairedState = await loadTenantState(handle, tenant)
      issues = [
        ...collectIssues(repairedState),
        ...(await collectProfileLinkIssues(handle, repairedState)),
      ]
      if (steady) {
        issues = [...issues, ...(await collectSteadyStateIssues(handle, tenant))]
      }
      if (issues.length === 0) continue
    }

    for (const issue of issues) {
      const list = findings.get(issue.kind) ?? []
      list.push(issue)
      findings.set(issue.kind, list)
    }
  }

  let total = 0
  for (const list of findings.values()) total += list.length

  return {
    tenantsChecked: tenants.length,
    findings,
    conflicts,
    operationStamps,
    repairedTenants,
    repairedActivities,
    repairedBranches,
    repairedWarehouses,
    repairedProfiles,
    repairedSteadyRows,
    repairedSteadyTenants,
    clean: total === 0 && conflicts.length === 0,
  }
}

function printReport(result: VerificationResult, repair: boolean, steady: boolean): void {
  const modes = [repair ? ' (repair mode)' : ' (read-only)', steady ? ' + steady state' : ''].join('')
  console.log(
    `Verifying the branch links of ${result.tenantsChecked} tenant(s)${modes}...\n`
  )

  if (repair) {
    console.log('Repair pass:')
    console.log(`  tenants repaired      : ${result.repairedTenants}`)
    console.log(`  activities written    : ${result.repairedActivities}`)
    console.log(`  branches written      : ${result.repairedBranches}`)
    console.log(`  warehouses linked     : ${result.repairedWarehouses}`)
    console.log(`  profiles linked       : ${result.repairedProfiles}`)
    console.log(`  empty stamps filled   : ${result.repairedSteadyRows}`)
    console.log(`  steady tenants fixed  : ${result.repairedSteadyTenants}`)
    console.log('')
  }

  console.log('Findings:')
  let total = 0
  for (const kind of Object.keys(ISSUE_LABELS) as IssueKind[]) {
    const list = result.findings.get(kind) ?? []
    total += list.length
    console.log(`  ${ISSUE_LABELS[kind].padEnd(52)} : ${list.length}`)
    for (const issue of list.slice(0, 10)) {
      console.log(`      tenant ${issue.tenantId} (${issue.tenantName}): ${issue.detail}`)
    }
    if (list.length > 10) {
      console.log(`      ... and ${list.length - 10} more`)
    }
  }
  console.log(`  ${'total'.padEnd(52)} : ${total}`)

  if (result.conflicts.length > 0) {
    console.log('\nConflicts the repair pass cannot decide:')
    for (const conflict of result.conflicts) {
      console.log(`  ${conflict}`)
    }
  }

  console.log('')
  console.log('Branch stamps of the operations (station 1.8, report only, no repair yet):')
  if (result.operationStamps.length === 0) {
    console.log('  no tenant')
  } else {
    const byTenant = new Map<string, OperationStampCount[]>()
    for (const stamp of result.operationStamps) {
      const list = byTenant.get(stamp.tenantId) ?? []
      list.push(stamp)
      byTenant.set(stamp.tenantId, list)
    }
    for (const stamps of byTenant.values()) {
      const open = stamps.filter((stamp) => !stamp.missing && stamp.nullCount > 0)
      const missing = stamps.filter((stamp) => stamp.missing)
      const totalOpen = open.reduce((sum, stamp) => sum + stamp.nullCount, 0)
      console.log(
        `  tenant ${stamps[0].tenantId} (${stamps[0].tenantName}): ${totalOpen} row(s) without a stamp`
      )
      for (const stamp of open) {
        console.log(`      ${stamp.table}.${stamp.column}: ${stamp.nullCount} of ${stamp.totalCount}`)
      }
      if (missing.length > 0) {
        console.log(
          `      ${missing.length} column(s) of the expansion are not there yet: the migration has not run`
        )
      }
    }
  }

  console.log('')
  console.log(
    result.clean
      ? 'Branch links are clean.'
      : 'Branch links are not clean: the rows above must be resolved before station 1.8.'
  )
}

async function main(): Promise<void> {
  const result = await runVerification(db, REPAIR, STEADY)
  printReport(result, REPAIR, STEADY)
  await closeAllPools()
  process.exit(result.clean ? 0 : 1)
}

// Only run when the script is the entry point, so the helpers above can be
// exercised on their own.
const invokedDirectly = (process.argv[1] ?? '').replace(/\\/g, '/').endsWith('verify-branch-links.ts')

if (invokedDirectly) {
  main().catch(async (error) => {
    console.error('Branch link verification failed:', error)
    await closeAllPools().catch(() => undefined)
    process.exit(1)
  })
}
