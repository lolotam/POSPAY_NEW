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
const TENANT_NULLS = '33333333-3333-4333-8333-333333333333'
const TENANT_DISAGREE = '44444444-4444-4444-8444-444444444444'
const TENANT_FOREIGN = '55555555-5555-4555-8555-555555555555'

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

  it('reports missing pair, null links, foreign warehouse, and branch disagreement with exit status 1, repairs repairable issues, and makes 0 changes on second repair', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Missing Pair Co', 'missing-pair', 'm@example.com', 'retail'),
              ($2, 'Null Links Co', 'null-links', 'n@example.com', 'restaurant'),
              ($3, 'Disagree Co', 'disagree', 'd@example.com', 'supermarket'),
              ($4, 'Foreign WH Co', 'foreign-wh', 'f@example.com', 'auto_service')`,
      [TENANT_MISSING, TENANT_NULLS, TENANT_DISAGREE, TENANT_FOREIGN]
    )

    // 1. TENANT_MISSING: no default activity/branch, null warehouse & profile
    await pglite.query(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Orphan WH', 'WHM', NULL)`,
      [TENANT_MISSING]
    )
    await pglite.query(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Orphan POS', 'POSM', NULL, NULL)`,
      [TENANT_MISSING]
    )

    // 2. TENANT_NULLS: valid pair, null warehouse and null profiles
    const actNulls = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'restaurant', 'restaurant', true, true) RETURNING id`,
      [TENANT_NULLS]
    )
    await pglite.query(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Null Links Co', 'MAIN', true, true)`,
      [TENANT_NULLS, actNulls.rows[0].id]
    )
    const whNulls = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Null WH', 'WHN', NULL) RETURNING id`,
      [TENANT_NULLS]
    )
    await pglite.query(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Null POS With WH', 'POSN1', $2, NULL),
              ($1, 'Null POS No WH', 'POSN2', NULL, NULL)`,
      [TENANT_NULLS, whNulls.rows[0].id]
    )

    // 3. TENANT_DISAGREE: profile branch != warehouse branch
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

    // 4. TENANT_FOREIGN: profile points at TENANT_DISAGREE's warehouse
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
    expect(dryRun.tenantsChecked).toBe(4)
    expect(dryRun.findings.get('missing_default_activity')).toHaveLength(1)
    expect(dryRun.findings.get('missing_default_branch')).toHaveLength(1)
    expect(dryRun.findings.get('warehouse_null_branch')).toHaveLength(2)
    expect(dryRun.findings.get('profile_null_branch')).toHaveLength(3)
    expect(dryRun.findings.get('profile_branch_mismatch')).toHaveLength(1)
    expect(dryRun.findings.get('profile_foreign_warehouse')).toHaveLength(1)

    const dryRunActs = await pglite.query<{ id: string }>(
      `SELECT id FROM activities WHERE tenant_id = $1`,
      [TENANT_MISSING]
    )
    expect(dryRunActs.rows).toHaveLength(0)

    const exitCodeBeforeRepair = await runCliEntrypoint(handle)
    expect(exitCodeBeforeRepair).toBe(1)

    // Snapshot TENANT_DISAGREE before repair — a branch mismatch is a conflict, so nothing in that tenant may change
    const disStateBefore = await loadTenantState(handle, {
      id: TENANT_DISAGREE,
      name: 'Disagree Co',
      business_type: 'supermarket',
    })

    // First --repair fixes only the two clean tenants and leaves both conflicting tenants untouched
    const firstRepair = await runVerification(handle, true)
    expect(firstRepair.repairedTenants).toBe(2)
    expect(firstRepair.repairedActivities).toBe(1)
    expect(firstRepair.repairedBranches).toBe(1)
    expect(firstRepair.repairedWarehouses).toBe(2)
    expect(firstRepair.repairedProfiles).toBe(3)
    expect(firstRepair.findings.has('missing_default_activity')).toBe(false)
    expect(firstRepair.findings.has('missing_default_branch')).toBe(false)
    expect(firstRepair.findings.has('warehouse_null_branch')).toBe(false)
    expect(firstRepair.findings.has('profile_null_branch')).toBe(false)
    expect(firstRepair.findings.get('profile_branch_mismatch')).toHaveLength(1)
    expect(firstRepair.findings.get('profile_foreign_warehouse')).toHaveLength(1)
    expect(firstRepair.conflicts).toHaveLength(2)
    expect(firstRepair.conflicts.join('\n')).toContain(TENANT_DISAGREE)
    expect(firstRepair.conflicts.join('\n')).toContain(TENANT_FOREIGN)
    expect(firstRepair.clean).toBe(false)

    // Verify TENANT_DISAGREE wrote nothing: profile kept brDisMain and no activity/branch/warehouse changed
    const disStateAfter = await loadTenantState(handle, {
      id: TENANT_DISAGREE,
      name: 'Disagree Co',
      business_type: 'supermarket',
    })
    expect(disStateAfter).toEqual(disStateBefore)
    expect(disStateAfter.profiles.find((p) => p.id === profDis.rows[0].id)?.branch_id).toBe(
      brDisMain.rows[0].id
    )

    // Second --repair makes 0 changes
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
    await pglite.query(`UPDATE pos_profiles SET warehouse_id = NULL WHERE id = $1`, [profFor.rows[0].id])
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
    await pglite.query(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Orphan WH', 'WHO', NULL)`,
      [TENANT_MISSING]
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

    // No partial commit: default activity must not be inserted when MAIN is taken
    const activitiesAfter = await pglite.query<{ id: string; is_default: boolean }>(
      `SELECT id, is_default FROM activities WHERE tenant_id = $1`,
      [TENANT_MISSING]
    )
    expect(activitiesAfter.rows).toEqual([{ id: nonDefaultAct.rows[0].id, is_default: false }])
    const whAfter = await pglite.query<{ branch_id: string | null }>(
      `SELECT branch_id FROM warehouses WHERE tenant_id = $1`,
      [TENANT_MISSING]
    )
    expect(whAfter.rows[0].branch_id).toBeNull()
  })

  it('preserves existing defaults and non-null links during repair, writes nothing in verify mode, and changes zero rows on second pass', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Preserve Co', 'preserve-co', 'p@example.com', 'retail')`,
      [TENANT_CLEAN]
    )
    const customDefaultAct = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'Custom Default Act', 'retail', true, true) RETURNING id`,
      [TENANT_CLEAN]
    )
    const hqDefaultBranch = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'HQ Branch', 'HQ', true, true) RETURNING id`,
      [TENANT_CLEAN, customDefaultAct.rows[0].id]
    )
    const secBranch = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Secondary', 'SEC', false, true) RETURNING id`,
      [TENANT_CLEAN, customDefaultAct.rows[0].id]
    )
    const whLinked = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Linked WH', 'WHL', $2) RETURNING id`,
      [TENANT_CLEAN, secBranch.rows[0].id]
    )
    const whNull = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Null WH', 'WHN', NULL) RETURNING id`,
      [TENANT_CLEAN]
    )
    const profLinked = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Linked POS', 'POSL', $2, $3) RETURNING id`,
      [TENANT_CLEAN, whLinked.rows[0].id, secBranch.rows[0].id]
    )
    const profNull = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Null POS', 'POSN', NULL, NULL) RETURNING id`,
      [TENANT_CLEAN]
    )

    // Verify mode writes nothing
    const verifyOnly = await runVerification(handle, false)
    expect(verifyOnly.clean).toBe(false)
    expect(verifyOnly.repairedTenants).toBe(0)
    const whNullVerify = await pglite.query<{ branch_id: string | null }>(
      `SELECT branch_id FROM warehouses WHERE id = $1`,
      [whNull.rows[0].id]
    )
    expect(whNullVerify.rows[0].branch_id).toBeNull()

    // First repair fills only NULL links and preserves existing defaults & non-null links
    const firstRepair = await runVerification(handle, true)
    expect(firstRepair.clean).toBe(true)
    expect(firstRepair.repairedTenants).toBe(1)
    expect(firstRepair.repairedActivities).toBe(0)
    expect(firstRepair.repairedBranches).toBe(0)
    expect(firstRepair.repairedWarehouses).toBe(1)
    expect(firstRepair.repairedProfiles).toBe(1)

    const stateAfter = await loadTenantState(handle, {
      id: TENANT_CLEAN,
      name: 'Preserve Co',
      business_type: 'retail',
    })
    expect(stateAfter.activities).toHaveLength(1)
    expect(stateAfter.activities[0]).toMatchObject({
      id: customDefaultAct.rows[0].id,
      name: 'Custom Default Act',
      is_default: true,
    })
    expect(stateAfter.branches.find((b) => b.is_default)?.id).toBe(hqDefaultBranch.rows[0].id)
    expect(stateAfter.warehouses.find((w) => w.id === whLinked.rows[0].id)?.branch_id).toBe(
      secBranch.rows[0].id
    )
    expect(stateAfter.warehouses.find((w) => w.id === whNull.rows[0].id)?.branch_id).toBe(
      hqDefaultBranch.rows[0].id
    )
    expect(stateAfter.profiles.find((p) => p.id === profLinked.rows[0].id)?.branch_id).toBe(
      secBranch.rows[0].id
    )
    expect(stateAfter.profiles.find((p) => p.id === profNull.rows[0].id)?.branch_id).toBe(
      hqDefaultBranch.rows[0].id
    )

    // Second repair pass changes zero rows
    const secondRepair = await runVerification(handle, true)
    expect(secondRepair.clean).toBe(true)
    expect(secondRepair.repairedTenants).toBe(0)
    expect(secondRepair.repairedActivities).toBe(0)
    expect(secondRepair.repairedBranches).toBe(0)
    expect(secondRepair.repairedWarehouses).toBe(0)
    expect(secondRepair.repairedProfiles).toBe(0)
  })

  // BUG: repairTenant's `profilesWithoutWarehouse` UPDATE matches profiles whose
  // `warehouse_id` points to a warehouse of *another* tenant (via `OR NOT EXISTS
  // (... w.tenant_id = tenantId)`), assigning `defaultBranch.id` to a conflicting
  // profile even though the comment at lines 448-449 states "only a human can
  // decide which branch it belongs to" and spec K4 restricts default fallback
  // to profiles with no warehouse (`warehouse_id IS NULL`).
  it('leaves branch_id NULL on a profile pointing to another tenant warehouse during --repair', async () => {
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
    await pglite.query(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'B Main', 'MAIN', true, true)`,
      [TENANT_FOREIGN, actB.rows[0].id]
    )
    const profB = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'Cross-Tenant WH Profile', 'POSX', $2, NULL) RETURNING id`,
      [TENANT_FOREIGN, whA.rows[0].id]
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
    expect(profAfter.rows[0].branch_id).toBeNull()
  })

  // BUG: repairTenant (line 396) treats `defaultBranch.activity_id !== defaultActivity.id`
  // as invalid (`reparented`) and overwrites `defaultBranch.activity_id` to
  // `defaultActivity.id`, violating spec §5.1 ("Default branch and default activity
  // can change independently") and contradicting `collectIssues` (lines 206-211).
  it('preserves an intentional active non-default activity on the default branch when repairing other issues', async () => {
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
    await pglite.query(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'Unlinked WH', 'WHU', NULL)`,
      [TENANT_CLEAN]
    )

    const stateBefore = await loadTenantState(handle, {
      id: TENANT_CLEAN,
      name: 'Multi Activity Co',
      business_type: 'retail',
    })
    expect(collectIssues(stateBefore).map((i) => i.kind)).toEqual(['warehouse_null_branch'])

    await runVerification(handle, true)

    const branchAfter = await pglite.query<{ activity_id: string }>(
      `SELECT activity_id FROM branches WHERE id = $1`,
      [brDefault.rows[0].id]
    )
    expect(branchAfter.rows[0].activity_id).toBe(act2.rows[0].id)
    expect(act1.rows[0].id).not.toBe(act2.rows[0].id)
  })

  it('reports per-tenant NULL operational stamp counts across all 17 columns without failing clean status or exit code', async () => {
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Ops Nulls Co', 'ops-nulls', 'ops@example.com', 'retail'),
              ($2, 'Ops Clean Co', 'ops-clean', 'clean-ops@example.com', 'retail')`,
      [TENANT_CLEAN, TENANT_NULLS]
    )

    const act1 = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
      [TENANT_CLEAN]
    )
    const br1 = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Ops Nulls Main', 'MAIN', true, true) RETURNING id`,
      [TENANT_CLEAN, act1.rows[0].id]
    )
    const wh1 = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'WH1', 'WH1', $2) RETURNING id`,
      [TENANT_CLEAN, br1.rows[0].id]
    )
    const wh2 = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'WH2', 'WH2', $2) RETURNING id`,
      [TENANT_CLEAN, br1.rows[0].id]
    )
    const prof1 = await pglite.query<{ id: string }>(
      `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, 'POS1', 'POS1', $2, $3) RETURNING id`,
      [TENANT_CLEAN, wh1.rows[0].id, br1.rows[0].id]
    )
    const user1 = await pglite.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, password_hash, full_name)
       VALUES ($1, 'u@example.com', 'h', 'User 1') RETURNING id`,
      [TENANT_CLEAN]
    )
    const item1 = await pglite.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name) VALUES ($1, 'Item 1') RETURNING id`,
      [TENANT_CLEAN]
    )
    const sup1 = await pglite.query<{ id: string }>(
      `INSERT INTO suppliers (tenant_id, name) VALUES ($1, 'Sup 1') RETURNING id`,
      [TENANT_CLEAN]
    )

    // Second tenant with clean hierarchy and zero operational rows (must not absorb TENANT_CLEAN's counts).
    const act2 = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'retail', 'retail', true, true) RETURNING id`,
      [TENANT_NULLS]
    )
    const br2 = await pglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Ops Clean Main', 'MAIN', true, true) RETURNING id`,
      [TENANT_NULLS, act2.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO warehouses (tenant_id, name, code, branch_id)
       VALUES ($1, 'WH B', 'WHB', $2)`,
      [TENANT_NULLS, br2.rows[0].id]
    )

    // Seed operational rows in TENANT_CLEAN: 2 sales (1 stamped, 1 NULL branch_id; both NULL original_branch_id),
    // 1 held_sales (NULL branch_id & pos_opening_entry_id), 1 stock_transfers (from stamped, to NULL),
    // and 1 NULL-stamped row in each remaining operational table.
    const open1 = await pglite.query<{ id: string }>(
      `INSERT INTO pos_opening_entries (tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id)
       VALUES ($1, 'OP-1', $2, $3, $4, NULL) RETURNING id`,
      [TENANT_CLEAN, prof1.rows[0].id, user1.rows[0].id, wh1.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, branch_id)
       VALUES ($1, 'CL-1', $2, $3, $4, now(), NULL)`,
      [TENANT_CLEAN, open1.rows[0].id, prof1.rows[0].id, user1.rows[0].id]
    )
    const saleStamped = await pglite.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, original_branch_id)
       VALUES ($1, 'INV-STAMPED', $2, NULL) RETURNING id`,
      [TENANT_CLEAN, br1.rows[0].id]
    )
    const saleNull = await pglite.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, original_branch_id)
       VALUES ($1, 'INV-NULL', NULL, NULL) RETURNING id`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO held_sales (tenant_id, hold_number, cart_items, branch_id, pos_opening_entry_id)
       VALUES ($1, 'HOLD-1', '[]'::jsonb, NULL, NULL)`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO payments (tenant_id, sale_id, amount, method, branch_id)
       VALUES ($1, $2, '10.000', 'cash', NULL)`,
      [TENANT_CLEAN, saleStamped.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, amount, method, branch_id)
       VALUES ($1, $2, $3, '5.000', 'cash', NULL)`,
      [TENANT_CLEAN, saleNull.rows[0].id, saleStamped.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, type, quantity, branch_id)
       VALUES ($1, $2, $3, 'in', '2.000', NULL)`,
      [TENANT_CLEAN, wh1.rows[0].id, item1.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
       VALUES ($1, 'PO-1', $2, $3, NULL)`,
      [TENANT_CLEAN, sup1.rows[0].id, wh1.rows[0].id]
    )
    await pglite.query(
      `INSERT INTO purchases (tenant_id, purchase_no, branch_id)
       VALUES ($1, 'PUR-1', NULL)`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO work_orders (tenant_id, order_no, branch_id)
       VALUES ($1, 'WO-1', NULL)`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id)
       VALUES ($1, 'RO-1', NULL)`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO appointments (tenant_id, scheduled_date, scheduled_time, branch_id)
       VALUES ($1, '2026-12-06', '12:00:00', NULL)`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO day_end_sessions (tenant_id, session_date, branch_id)
       VALUES ($1, '2026-12-06', NULL)`,
      [TENANT_CLEAN]
    )
    await pglite.query(
      `INSERT INTO stock_transfers (tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id)
       VALUES ($1, 'XF-1', $2, $3, $4, NULL)`,
      [TENANT_CLEAN, wh1.rows[0].id, wh2.rows[0].id, br1.rows[0].id]
    )

    const result = await runVerification(handle, false)
    expect(result.clean).toBe(true)
    expect(result.findings.size).toBe(0)

    const cleanTenantStamps = result.operationStamps.filter((s) => s.tenantId === TENANT_CLEAN)
    const emptyTenantStamps = result.operationStamps.filter((s) => s.tenantId === TENANT_NULLS)
    expect(cleanTenantStamps).toHaveLength(17)
    expect(emptyTenantStamps).toHaveLength(17)
    expect(emptyTenantStamps.every((s) => !s.missing && s.nullCount === 0 && s.totalCount === 0)).toBe(true)

    const byKey = new Map(cleanTenantStamps.map((s) => [`${s.table}.${s.column}`, s]))
    expect(byKey.get('sales.branch_id')).toMatchObject({ nullCount: 1, totalCount: 2, missing: false })
    expect(byKey.get('sales.original_branch_id')).toMatchObject({ nullCount: 2, totalCount: 2, missing: false })
    expect(byKey.get('stock_transfers.from_branch_id')).toMatchObject({
      nullCount: 0,
      totalCount: 1,
      missing: false,
    })
    expect(byKey.get('stock_transfers.to_branch_id')).toMatchObject({
      nullCount: 1,
      totalCount: 1,
      missing: false,
    })
    expect(byKey.get('held_sales.pos_opening_entry_id')).toMatchObject({
      nullCount: 1,
      totalCount: 1,
      missing: false,
    })

    const { exitCode, output } = await runCliEntrypointWithOutput(handle)
    expect(exitCode).toBe(0)
    expect(output).toContain('sales.branch_id: 1 of 2')
    expect(output).toContain('stock_transfers.to_branch_id: 1 of 1')
    expect(output).toContain('17 row(s) without a stamp')
  })
})
