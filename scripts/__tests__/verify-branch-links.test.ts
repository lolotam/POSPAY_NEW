/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import * as schema from '../../src/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '../../src/lib/db/test-support/replay-migrations'
import type { DbHandle } from '../verify-branch-links'

let cliHandle: DbHandle | undefined
const closeAllPoolsMock = jest.fn(async () => {})

// Mock the database connection boundary (../src/lib/db) so importing the CLI
// script does not pull in src/lib/db/with-auth-tenant -> next-auth ESM, and so
// CLI entrypoint tests execute against the active PGlite instance.
jest.mock('../../src/lib/db', () => ({
  db: new Proxy(
    {},
    {
      get(_, prop) {
        if (!cliHandle) {
          throw new Error('cliHandle is not initialized')
        }
        return (cliHandle as unknown as Record<PropertyKey, unknown>)[prop]
      },
    }
  ),
  closeAllPools: closeAllPoolsMock,
}))

import {
  collectIssues,
  collectProfileLinkIssues,
  collectSteadyStateIssues,
  loadTenantState,
  repairTenant,
  runVerification,
} from '../verify-branch-links'

function pgliteAsDrizzle(pglite: PGliteType): DbHandle {
  const basePool = pgliteAsPool(pglite)
  const poolWithQuery = {
    ...basePool,
    async query(
      queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
      values?: unknown[]
    ) {
      const client = await basePool.connect()
      return client.query(queryOrText, values)
    },
  }
  return drizzle(poolWithQuery as unknown as Pool, { schema })
}

async function runCliEntrypointWithOutput(
  handle: DbHandle,
  args: string[] = []
): Promise<{ exitCode: number; output: string }> {
  const prevArgv = process.argv
  const lines: string[] = []
  const logSpy = jest.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    lines.push(parts.map(String).join(' '))
  })
  const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

  let exitResolve!: (code: number) => void
  const exitPromise = new Promise<number>((resolve) => {
    exitResolve = resolve
  })
  const exitSpy = jest
    .spyOn(process, 'exit')
    .mockImplementation(((code?: string | number | null) => {
      exitResolve(typeof code === 'number' ? code : 0)
      return undefined as never
    }) as never)

  try {
    cliHandle = handle
    process.argv = ['node', 'scripts/verify-branch-links.ts', ...args]
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../verify-branch-links')
    })
    const exitCode = await exitPromise
    return { exitCode, output: lines.join('\n') }
  } finally {
    cliHandle = undefined
    process.argv = prevArgv
    exitSpy.mockRestore()
    logSpy.mockRestore()
    errSpy.mockRestore()
  }
}

async function runCliEntrypoint(
  handle: DbHandle,
  args: string[] = []
): Promise<number> {
  const { exitCode } = await runCliEntrypointWithOutput(handle, args)
  return exitCode
}

const TENANT_CLEAN = '11111111-1111-4111-8111-111111111111'
const TENANT_MISSING = '22222222-2222-4222-8222-222222222222'
const TENANT_DISAGREE = '44444444-4444-4444-8444-444444444444'
const TENANT_FOREIGN = '55555555-5555-4555-8555-555555555555'

/**
 * The hierarchy of one tenant with a default activity, a default branch and a
 * second branch. Every stock location and every register is stamped: the
 * contract of 0143 makes the branch of both mandatory.
 */
async function seedHierarchy(
  pglite: PGliteType,
  tenantId: string,
  tenantName: string,
  slug: string
): Promise<{
  activityId: string
  defaultBranchId: string
  secondBranchId: string
  warehouseId: string
  profileId: string
}> {
  await pglite.query(
    `INSERT INTO tenants (id, name, slug, email, business_type)
     VALUES ($1, $2, $3, $4, 'retail')`,
    [tenantId, tenantName, slug, `${slug}@example.com`]
  )
  const activity = await pglite.query<{ id: string }>(
    `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
     VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
    [tenantId]
  )
  const defaultBranch = await pglite.query<{ id: string }>(
    `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
     VALUES ($1, $2, $3, 'MAIN', true, true) RETURNING id`,
    [tenantId, activity.rows[0].id, tenantName]
  )
  const secondBranch = await pglite.query<{ id: string }>(
    `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
     VALUES ($1, $2, $3, 'SEC', false, true) RETURNING id`,
    [tenantId, activity.rows[0].id, tenantName]
  )
  const warehouse = await pglite.query<{ id: string }>(
    `INSERT INTO warehouses (tenant_id, name, code, branch_id)
     VALUES ($1, 'Main WH', 'WH1', $2) RETURNING id`,
    [tenantId, defaultBranch.rows[0].id]
  )
  const profile = await pglite.query<{ id: string }>(
    `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
     VALUES ($1, 'Main POS', 'POS1', $2, $3) RETURNING id`,
    [tenantId, warehouse.rows[0].id, defaultBranch.rows[0].id]
  )
  return {
    activityId: activity.rows[0].id,
    defaultBranchId: defaultBranch.rows[0].id,
    secondBranchId: secondBranch.rows[0].id,
    warehouseId: warehouse.rows[0].id,
    profileId: profile.rows[0].id,
  }
}

/**
 * The operational rows of one tenant, every one of them stamped with the
 * branch of its parent. The rows are the input of the steady state.
 */
async function seedOperations(
  pglite: PGliteType,
  tenantId: string,
  branchId: string
): Promise<{ openingId: string; saleId: string; paymentId: string }> {
  const user = await pglite.query<{ id: string }>(
    `INSERT INTO users (tenant_id, email, password_hash, full_name)
     VALUES ($1, 'u@example.com', 'h', 'User 1') RETURNING id`,
    [tenantId]
  )
  const profile = await pglite.query<{ id: string }>(
    `SELECT id FROM pos_profiles WHERE tenant_id = $1 LIMIT 1`,
    [tenantId]
  )
  const warehouse = await pglite.query<{ id: string }>(
    `SELECT id FROM warehouses WHERE tenant_id = $1 LIMIT 1`,
    [tenantId]
  )
  const item = await pglite.query<{ id: string }>(
    `INSERT INTO items (tenant_id, name) VALUES ($1, 'Item 1') RETURNING id`,
    [tenantId]
  )
  const supplier = await pglite.query<{ id: string }>(
    `INSERT INTO suppliers (tenant_id, name) VALUES ($1, 'Sup 1') RETURNING id`,
    [tenantId]
  )
  const opening = await pglite.query<{ id: string }>(
    `INSERT INTO pos_opening_entries (tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id)
     VALUES ($1, 'OP-1', $2, $3, $4, $5) RETURNING id`,
    [tenantId, profile.rows[0].id, user.rows[0].id, warehouse.rows[0].id, branchId]
  )
  await pglite.query(
    `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, branch_id)
     VALUES ($1, 'CL-1', $2, $3, $4, now(), $5)`,
    [tenantId, opening.rows[0].id, profile.rows[0].id, user.rows[0].id, branchId]
  )
  const sale = await pglite.query<{ id: string }>(
    `INSERT INTO sales (tenant_id, invoice_no, pos_opening_entry_id, warehouse_id, subtotal, total, status, branch_id)
     VALUES ($1, 'INV-1', $2, $3, '10.000', '10.000', 'completed', $4) RETURNING id`,
    [tenantId, opening.rows[0].id, warehouse.rows[0].id, branchId]
  )
  const payment = await pglite.query<{ id: string }>(
    `INSERT INTO payments (tenant_id, sale_id, amount, method, branch_id)
     VALUES ($1, $2, '10.000', 'cash', $3) RETURNING id`,
    [tenantId, sale.rows[0].id, branchId]
  )
  await pglite.query(
    `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, amount, method, branch_id)
     VALUES ($1, $2, $3, '1.000', 'cash', $4)`,
    [tenantId, sale.rows[0].id, sale.rows[0].id, branchId]
  )
  await pglite.query(
    `INSERT INTO held_sales (tenant_id, hold_number, cart_items, branch_id)
     VALUES ($1, 'HOLD-1', '[]'::jsonb, $2)`,
    [tenantId, branchId]
  )
  await pglite.query(
    `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, type, quantity, branch_id)
     VALUES ($1, $2, $3, 'in', '2.000', $4)`,
    [tenantId, warehouse.rows[0].id, item.rows[0].id, branchId]
  )
  await pglite.query(
    `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
     VALUES ($1, 'PO-1', $2, $3, $4)`,
    [tenantId, supplier.rows[0].id, warehouse.rows[0].id, branchId]
  )
  await pglite.query(
    `INSERT INTO purchases (tenant_id, purchase_no, branch_id)
     VALUES ($1, 'PUR-1', $2)`,
    [tenantId, branchId]
  )
  await pglite.query(
    `INSERT INTO work_orders (tenant_id, order_no, branch_id)
     VALUES ($1, 'WO-1', $2)`,
    [tenantId, branchId]
  )
  await pglite.query(
    `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id)
     VALUES ($1, 'RO-1', $2)`,
    [tenantId, branchId]
  )
  await pglite.query(
    `INSERT INTO appointments (tenant_id, scheduled_date, scheduled_time, branch_id)
     VALUES ($1, '2026-12-06', '12:00:00', $2)`,
    [tenantId, branchId]
  )
  await pglite.query(
    `INSERT INTO day_end_sessions (tenant_id, session_date, branch_id)
     VALUES ($1, '2026-12-06', $2)`,
    [tenantId, branchId]
  )
  await pglite.query(
    `INSERT INTO stock_transfers (tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id)
     VALUES ($1, 'XF-1', $2, $3, $4, $4)`,
    [tenantId, warehouse.rows[0].id, warehouse.rows[0].id, branchId]
  )
  return {
    openingId: opening.rows[0].id,
    saleId: sale.rows[0].id,
    paymentId: payment.rows[0].id,
  }
}

describe('scripts/verify-branch-links exported helpers and CLI (PGlite)', () => {
  let pglite: PGliteType
  let handle: DbHandle

  beforeEach(async () => {
    pglite = await createMigratedPglite()
    handle = pgliteAsDrizzle(pglite)
  }, 240_000)

  afterEach(async () => {
    if (pglite) await pglite.close()
  })

  it('reports clean = true and zero findings on a properly linked database', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Clean Co', 'clean-co', 'clean@example.com', 'retail')`,
      [TENANT_CLEAN]
    )
    const act = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
      [TENANT_CLEAN]
    )
    const br = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Clean Co', 'MAIN', true, true) RETURNING id`,
      [TENANT_CLEAN, act.rows[0].id]
    )
    const wh = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Main WH', 'WH1', $2) RETURNING id`,
      [TENANT_CLEAN, br.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Linked POS', 'POS1', $2, $3),
              ($1, 'Unlinked WH POS', 'POS2', NULL, $3)`,
      [TENANT_CLEAN, wh.rows[0].id, br.rows[0].id]
    )

    const result = await runVerification(handle, false)
    expect(result.clean).toBe(true)
    expect(result.tenantsChecked).toBe(1)
    expect(result.findings.size).toBe(0)
    expect(result.conflicts).toEqual([])

    const exitCode = await runCliEntrypoint(handle)
    expect(exitCode).toBe(0)
  })

  it('reports the missing defaults, the foreign warehouse and the branch disagreement with exit status 1, repairs what can be repaired, and changes nothing in a conflicting tenant', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Missing Pair Co', 'missing-pair', 'm@example.com', 'retail'),
              ($2, 'Disagree Co', 'disagree', 'd@example.com', 'supermarket'),
              ($3, 'Foreign WH Co', 'foreign-wh', 'f@example.com', 'auto_service')`,
      [TENANT_MISSING, TENANT_DISAGREE, TENANT_FOREIGN]
    )

    // 1. TENANT_MISSING: no default activity and no default branch.
    // 2. TENANT_DISAGREE: the register and its stock location disagree.
    const actDis = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'supermarket', 'supermarket', true, true) RETURNING id`,
      [TENANT_DISAGREE]
    )
    const brDisMain = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Main', 'MAIN', true, true) RETURNING id`,
      [TENANT_DISAGREE, actDis.rows[0].id]
    )
    const brDisSecond = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Second', 'SEC', false, true) RETURNING id`,
      [TENANT_DISAGREE, actDis.rows[0].id]
    )
    const whDis = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Second WH', 'WHD', $2) RETURNING id`,
      [TENANT_DISAGREE, brDisSecond.rows[0].id]
    )
    const profDis = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Disagree POS', 'POSD', $2, $3) RETURNING id`,
      [TENANT_DISAGREE, whDis.rows[0].id, brDisMain.rows[0].id]
    )

    // 3. TENANT_FOREIGN: the register points at the stock location of another
    //    tenant.
    const actFor = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'auto_service', 'auto_service', true, true) RETURNING id`,
      [TENANT_FOREIGN]
    )
    const brFor = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Foreign Co Main', 'MAIN', true, true) RETURNING id`,
      [TENANT_FOREIGN, actFor.rows[0].id]
    )
    const profFor = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Foreign WH POS', 'POSF', $2, $3) RETURNING id`,
      [TENANT_FOREIGN, whDis.rows[0].id, brFor.rows[0].id]
    )

    // Read-only verification reports every broken category, writes nothing, and exits with 1
    const dryRun = await runVerification(handle, false)
    expect(dryRun.clean).toBe(false)
    expect(dryRun.tenantsChecked).toBe(3)
    expect(dryRun.findings.get('missing_default_activity')).toHaveLength(1)
    expect(dryRun.findings.get('missing_default_branch')).toHaveLength(1)
    expect(dryRun.findings.get('profile_branch_mismatch')).toHaveLength(1)
    expect(dryRun.findings.get('profile_foreign_warehouse')).toHaveLength(1)
    // The branch of a stock location and of a register is mandatory now, so an
    // empty one is not a scenario any more.
    expect(dryRun.findings.has('warehouse_null_branch')).toBe(false)
    expect(dryRun.findings.has('profile_null_branch')).toBe(false)

    const dryRunActs = await pglite.query<{ id: string }>(
      `SELECT id FROM activities WHERE tenant_id = $1`,
      [TENANT_MISSING]
    )
    expect(dryRunActs.rows).toHaveLength(0)

    const exitCodeBeforeRepair = await runCliEntrypoint(handle)
    expect(exitCodeBeforeRepair).toBe(1)

    // Snapshot TENANT_DISAGREE before repair: a branch mismatch is a conflict,
    // so nothing in that tenant may change.
    const disStateBefore = await loadTenantState(handle, {
      id: TENANT_DISAGREE,
      name: 'Disagree Co',
      business_type: 'supermarket',
    })

    // The first --repair creates the missing defaults of the empty tenant and
    // leaves both conflicting tenants untouched.
    const firstRepair = await runVerification(handle, true)
    expect(firstRepair.repairedTenants).toBe(1)
    expect(firstRepair.repairedActivities).toBe(1)
    expect(firstRepair.repairedBranches).toBe(1)
    expect(firstRepair.repairedWarehouses).toBe(0)
    expect(firstRepair.repairedProfiles).toBe(0)
    expect(firstRepair.findings.has('missing_default_activity')).toBe(false)
    expect(firstRepair.findings.has('missing_default_branch')).toBe(false)
    expect(firstRepair.findings.get('profile_branch_mismatch')).toHaveLength(1)
    expect(firstRepair.findings.get('profile_foreign_warehouse')).toHaveLength(1)
    expect(firstRepair.conflicts).toHaveLength(2)
    expect(firstRepair.conflicts.join('\n')).toContain(TENANT_DISAGREE)
    expect(firstRepair.conflicts.join('\n')).toContain(TENANT_FOREIGN)
    expect(firstRepair.clean).toBe(false)

    // Verify TENANT_DISAGREE wrote nothing: the register kept its branch.
    const disStateAfter = await loadTenantState(handle, {
      id: TENANT_DISAGREE,
      name: 'Disagree Co',
      business_type: 'supermarket',
    })
    expect(disStateAfter).toEqual(disStateBefore)
    expect(disStateAfter.profiles.find((p) => p.id === profDis.rows[0].id)?.branch_id).toBe(
      brDisMain.rows[0].id
    )

    // The second --repair makes 0 changes
    const secondRepair = await runVerification(handle, true)
    expect(secondRepair.repairedTenants).toBe(0)
    expect(secondRepair.repairedActivities).toBe(0)
    expect(secondRepair.repairedBranches).toBe(0)
    expect(secondRepair.repairedWarehouses).toBe(0)
    expect(secondRepair.repairedProfiles).toBe(0)
    expect(secondRepair.clean).toBe(false)

    // Resolve both manual conflicts -> verification is clean and exits 0
    await pglite.query(`UPDATE pos_profiles SET branch_id = $1 WHERE id = $2`, [
      brDisSecond.rows[0].id,
      profDis.rows[0].id,
    ])
    await pglite.query(`UPDATE pos_profiles SET warehouse_id = NULL WHERE id = $1`, [
      profFor.rows[0].id,
    ])
    const finalCheck = await runVerification(handle, true)
    expect(finalCheck.clean).toBe(true)
    expect(finalCheck.repairedTenants).toBe(0)
    expect(await runCliEntrypoint(handle)).toBe(0)
  })

  it('rolls back with no activity created when a tenant missing both defaults has a non-default MAIN branch', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Main Taken Co', 'main-taken', 'mt@example.com', 'retail')`,
      [TENANT_MISSING]
    )
    const nonDefaultAct = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'Custom Retail', 'retail', false, true) RETURNING id`,
      [TENANT_MISSING]
    )
    await pglite.query(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Legacy Main', 'MAIN', false, true)`,
      [TENANT_MISSING, nonDefaultAct.rows[0].id]
    )

    const dryRun = await runVerification(handle, false)
    expect(dryRun.clean).toBe(false)
    expect(dryRun.findings.get('missing_default_activity')).toHaveLength(1)
    expect(dryRun.findings.get('missing_default_branch')).toHaveLength(1)
    expect(dryRun.findings.get('seed_branch_code_taken')).toHaveLength(1)

    const repair = await runVerification(handle, true)
    expect(repair.repairedTenants).toBe(0)
    expect(repair.repairedActivities).toBe(0)
    expect(repair.repairedBranches).toBe(0)
    expect(repair.repairedWarehouses).toBe(0)
    expect(repair.repairedProfiles).toBe(0)
    expect(repair.conflicts).toHaveLength(1)
    expect(repair.conflicts[0]).toContain('MAIN')
    expect(repair.clean).toBe(false)

    // No partial commit: the default activity must not be inserted when MAIN is taken.
    const activitiesAfter = await pglite.query<{ id: string; is_default: boolean }>(
      `SELECT id, is_default FROM activities WHERE tenant_id = $1`,
      [TENANT_MISSING]
    )
    expect(activitiesAfter.rows).toEqual([
      { id: nonDefaultAct.rows[0].id, is_default: false },
    ])
  })

  it('preserves the existing defaults and the existing links during repair, writes nothing in verify mode, and changes zero rows on the second pass', async () => {
    const hierarchy = await seedHierarchy(pglite, TENANT_CLEAN, 'Preserve Co', 'preserve-co')

    // A stock location and a register on the second branch, and a register
    // without a stock location on the default branch.
    const whSecond = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Linked WH', 'WHL', $2) RETURNING id`,
      [TENANT_CLEAN, hierarchy.secondBranchId]
    )
    await pglite.query(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Linked POS', 'POSL', $2, $3),
              ($1, 'No WH POS', 'POSN', NULL, $3)`,
      [TENANT_CLEAN, whSecond.rows[0].id, hierarchy.secondBranchId]
    )

    // Verify mode writes nothing
    const verifyOnly = await runVerification(handle, false)
    expect(verifyOnly.clean).toBe(true)
    expect(verifyOnly.repairedTenants).toBe(0)

    // The repair pass has nothing to do: every branch is already there.
    const firstRepair = await runVerification(handle, true)
    expect(firstRepair.clean).toBe(true)
    expect(firstRepair.repairedTenants).toBe(0)
    expect(firstRepair.repairedActivities).toBe(0)
    expect(firstRepair.repairedBranches).toBe(0)
    expect(firstRepair.repairedWarehouses).toBe(0)
    expect(firstRepair.repairedProfiles).toBe(0)

    const stateAfter = await loadTenantState(handle, {
      id: TENANT_CLEAN,
      name: 'Preserve Co',
      business_type: 'retail',
    })
    expect(stateAfter.activities).toHaveLength(1)
    expect(stateAfter.branches.find((b) => b.is_default)?.id).toBe(hierarchy.defaultBranchId)
    expect(stateAfter.warehouses.find((w) => w.id === hierarchy.warehouseId)?.branch_id).toBe(
      hierarchy.defaultBranchId
    )
    expect(stateAfter.warehouses.find((w) => w.id === whSecond.rows[0].id)?.branch_id).toBe(
      hierarchy.secondBranchId
    )
    expect(
      stateAfter.profiles.find((p) => p.warehouse_id === whSecond.rows[0].id)?.branch_id
    ).toBe(hierarchy.secondBranchId)

    // Second repair pass changes zero rows
    const secondRepair = await runVerification(handle, true)
    expect(secondRepair.clean).toBe(true)
    expect(secondRepair.repairedTenants).toBe(0)
  })

  // The contract of 0143 makes the branch of a register mandatory, so a
  // register that points at a stock location of another tenant keeps its own
  // branch: the conflict is reported and nothing is written.
  it('keeps the branch of a register that points at a stock location of another tenant during --repair', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Owner A', 'bug-a', 'a@example.com', 'retail'),
              ($2, 'Owner B', 'bug-b', 'b@example.com', 'retail')`,
      [TENANT_CLEAN, TENANT_FOREIGN]
    )
    const actA = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
      [TENANT_CLEAN]
    )
    const brA = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'A Main', 'MAIN', true, true) RETURNING id`,
      [TENANT_CLEAN, actA.rows[0].id]
    )
    const whA = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'A Warehouse', 'WHA', $2) RETURNING id`,
      [TENANT_CLEAN, brA.rows[0].id]
    )

    const actB = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
      [TENANT_FOREIGN]
    )
    const brB = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'B Main', 'MAIN', true, true) RETURNING id`,
      [TENANT_FOREIGN, actB.rows[0].id]
    )
    const profB = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Cross-Tenant WH Profile', 'POSX', $2, $3) RETURNING id`,
      [TENANT_FOREIGN, whA.rows[0].id, brB.rows[0].id]
    )

    const stateB = await loadTenantState(handle, {
      id: TENANT_FOREIGN,
      name: 'Owner B',
      business_type: 'retail',
    })
    expect((await collectProfileLinkIssues(handle, stateB)).map((i) => i.kind)).toContain(
      'profile_foreign_warehouse'
    )

    const repair = await repairTenant(handle, stateB)
    expect(repair.conflicts).toHaveLength(1)

    const profAfter = await pglite.query<{ branch_id: string | null }>(
      `SELECT branch_id FROM pos_profiles WHERE id = $1`,
      [profB.rows[0].id]
    )
    expect(profAfter.rows[0].branch_id).toBe(brB.rows[0].id)
  })

  // The default branch and the default activity can change independently, so
  // the repair must never reparent the default branch.
  it('preserves an intentional active non-default activity on the default branch when repairing a conflicting tenant', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Multi Activity Co', 'bug-reparent', 'r@example.com', 'retail')`,
      [TENANT_CLEAN]
    )
    const act1 = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
      [TENANT_CLEAN]
    )
    const act2 = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'Cafe', 'restaurant', false, true) RETURNING id`,
      [TENANT_CLEAN]
    )
    const brDefault = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Flagship Cafe', 'MAIN', true, true) RETURNING id`,
      [TENANT_CLEAN, act2.rows[0].id]
    )
    const brSecond = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Main', 'SEC', false, true) RETURNING id`,
      [TENANT_CLEAN, act1.rows[0].id]
    )
    const whSecond = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Second WH', 'WHS', $2) RETURNING id`,
      [TENANT_CLEAN, brSecond.rows[0].id]
    )
    // A register that disagrees with its stock location: the tenant is a
    // conflict, so the repair rolls back.
    await pglite.query(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Disagree POS', 'POSD', $2, $3)`,
      [TENANT_CLEAN, whSecond.rows[0].id, brDefault.rows[0].id]
    )

    const stateBefore = await loadTenantState(handle, {
      id: TENANT_CLEAN,
      name: 'Multi Activity Co',
      business_type: 'retail',
    })
    expect(collectIssues(stateBefore)).toEqual([])
    expect((await collectProfileLinkIssues(handle, stateBefore)).map((i) => i.kind)).toEqual([
      'profile_branch_mismatch',
    ])

    await runVerification(handle, true)

    const branchAfter = await pglite.query<{ activity_id: string }>(
      `SELECT activity_id FROM branches WHERE id = $1`,
      [brDefault.rows[0].id]
    )
    expect(branchAfter.rows[0].activity_id).toBe(act2.rows[0].id)
    expect(act1.rows[0].id).not.toBe(act2.rows[0].id)
  })

  it('reports the steady state as clean on a database that follows the contract of 0143', async () => {
    const hierarchy = await seedHierarchy(pglite, TENANT_CLEAN, 'Steady Co', 'steady-co')
    await seedOperations(pglite, TENANT_CLEAN, hierarchy.defaultBranchId)

    const steady = await runVerification(handle, false, true)
    expect(steady.clean).toBe(true)
    expect(steady.findings.size).toBe(0)
    expect(steady.conflicts).toEqual([])

    // Every required stamp is filled, so the count report is empty. The
    // origin branch of a return and the shift of a hold stay optional.
    const stamps = steady.operationStamps.filter((s) => s.tenantId === TENANT_CLEAN)
    expect(stamps).toHaveLength(17)
    expect(stamps.every((s) => !s.missing)).toBe(true)
    const optional = new Set([
      'sales.original_branch_id',
      'held_sales.pos_opening_entry_id',
    ])
    const required = stamps.filter(
      (s) => !optional.has(`${s.table}.${s.column}`)
    )
    expect(required).toHaveLength(15)
    expect(required.every((s) => s.nullCount === 0)).toBe(true)

    const tenantRow = {
      id: TENANT_CLEAN,
      name: 'Steady Co',
      business_type: 'retail',
    }
    expect(await collectSteadyStateIssues(handle, tenantRow)).toEqual([])

    const exitCode = await runCliEntrypoint(handle, ['--steady'])
    expect(exitCode).toBe(0)
  })

  it('finds a child that carries another branch than its parent in the steady state', async () => {
    const hierarchy = await seedHierarchy(pglite, TENANT_CLEAN, 'Steady Co', 'steady-co')
    const operations = await seedOperations(pglite, TENANT_CLEAN, hierarchy.defaultBranchId)

    // The key of the contract is dropped on purpose: the verifier must find
    // the drift that the key would have refused.
    await pglite.exec(
      'ALTER TABLE "payments" DROP CONSTRAINT "payments_tenant_id_branch_id_sale_id_fkey"'
    )
    await pglite.query(
      `UPDATE "payments" SET "branch_id" = $1 WHERE id = $2`,
      [hierarchy.secondBranchId, operations.paymentId]
    )

    const tenantRow = {
      id: TENANT_CLEAN,
      name: 'Steady Co',
      business_type: 'retail',
    }
    const issues = await collectSteadyStateIssues(handle, tenantRow)
    expect(issues.map((i) => i.kind)).toContain('child_parent_branch_mismatch')
    expect(issues.find((i) => i.kind === 'child_parent_branch_mismatch')?.detail).toContain(
      operations.paymentId
    )

    const steady = await runVerification(handle, false, true)
    expect(steady.clean).toBe(false)
    expect(steady.findings.get('child_parent_branch_mismatch')).toHaveLength(1)
    expect(await runCliEntrypoint(handle, ['--steady'])).toBe(1)
  })

  it('finds an empty stamp in the steady state', async () => {
    const hierarchy = await seedHierarchy(pglite, TENANT_CLEAN, 'Steady Co', 'steady-co')
    await seedOperations(pglite, TENANT_CLEAN, hierarchy.defaultBranchId)

    // The NOT NULL of the contract is dropped on purpose: the verifier must
    // find a row that slipped through the backfill.
    await pglite.exec('ALTER TABLE "sales" ALTER COLUMN "branch_id" DROP NOT NULL')
    await pglite.query(
      `INSERT INTO sales (tenant_id, invoice_no, subtotal, total, status, branch_id)
       VALUES ($1, 'INV-NO-BRANCH', '1.000', '1.000', 'completed', NULL)`,
      [TENANT_CLEAN]
    )

    const tenantRow = {
      id: TENANT_CLEAN,
      name: 'Steady Co',
      business_type: 'retail',
    }
    const issues = await collectSteadyStateIssues(handle, tenantRow)
    expect(issues.map((i) => i.kind)).toContain('operation_null_stamp')

    const steady = await runVerification(handle, false, true)
    expect(steady.clean).toBe(false)
    expect(steady.findings.get('operation_null_stamp')).toHaveLength(1)
  })

  it('fills only the empty origin branch of a return in the steady state repair', async () => {
    const hierarchy = await seedHierarchy(pglite, TENANT_CLEAN, 'Steady Co', 'steady-co')
    const operations = await seedOperations(pglite, TENANT_CLEAN, hierarchy.defaultBranchId)

    // A return against the invoice of the tenant: the origin branch is empty.
    // The check of the contract is dropped on purpose, because it refuses
    // this row: the repair pass must still fill the empty stamp.
    await pglite.exec(
      'ALTER TABLE "sales" DROP CONSTRAINT "sales_origin_branch_and_return_together_check"'
    )
    await pglite.query(
      `INSERT INTO sales (tenant_id, invoice_no, subtotal, total, status, branch_id, is_return, return_against, original_branch_id)
       VALUES ($1, 'RTN-1', '-1.000', '-1.000', 'completed', $2, true, $3, NULL)`,
      [TENANT_CLEAN, hierarchy.defaultBranchId, operations.saleId]
    )

    const repaired = await runVerification(handle, true, true)
    expect(repaired.repairedSteadyRows).toBe(1)
    expect(repaired.clean).toBe(true)

    const returnRow = await pglite.query<{ original_branch_id: string | null }>(
      `SELECT original_branch_id FROM sales WHERE invoice_no = 'RTN-1'`
    )
    expect(returnRow.rows[0].original_branch_id).toBe(hierarchy.defaultBranchId)

    // The second pass changes nothing: a stamp that is there is never rewritten.
    const second = await runVerification(handle, true, true)
    expect(second.repairedSteadyRows).toBe(0)
  })

  it('never judges the history because a stock location moved to another branch', async () => {
    const hierarchy = await seedHierarchy(pglite, TENANT_CLEAN, 'Steady Co', 'steady-co')
    const operations = await seedOperations(pglite, TENANT_CLEAN, hierarchy.defaultBranchId)

    // The stock location moves to the second branch after the invoice was
    // written. The invoice keeps the branch it had.
    await pglite.query(
      `UPDATE "warehouses" SET "branch_id" = $1 WHERE id = $2`,
      [hierarchy.secondBranchId, hierarchy.warehouseId]
    )

    const tenantRow = {
      id: TENANT_CLEAN,
      name: 'Steady Co',
      business_type: 'retail',
    }
    const issues = await collectSteadyStateIssues(handle, tenantRow)
    expect(issues.filter((i) => i.kind === 'child_parent_branch_mismatch')).toEqual([])
    expect(issues.filter((i) => i.kind === 'operation_null_stamp')).toEqual([])

    // The register and its stock location must agree today, so the moved
    // stock location is a finding of the hierarchy and not of the history.
    const state = await loadTenantState(handle, tenantRow)
    const linkIssues = await collectProfileLinkIssues(handle, state)
    expect(linkIssues.map((i) => i.kind)).toContain('profile_branch_mismatch')
    expect(operations.saleId).toBeTruthy()
  })
})
