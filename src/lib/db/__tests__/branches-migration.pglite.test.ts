/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const DRIZZLE_DIR = path.join(process.cwd(), 'drizzle')
const JOURNAL_PATH = path.join(DRIZZLE_DIR, 'meta', '_journal.json')
const MIGRATION_TAG = '0142_activities_branches'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const TENANT_C = '33333333-3333-4333-8333-333333333333'

const WH_A1 = 'aaaa1111-1111-4111-8111-111111111111'
const WH_A2_INACTIVE = 'aaaa2222-2222-4222-8222-222222222222'
const WH_A3_CUSTOM_BRANCH = 'aaaa3333-3333-4333-8333-333333333333'
const WH_C1 = 'cccc1111-1111-4111-8111-111111111111'

const PROF_A1 = 'bbbb1111-1111-4111-8111-111111111111'
const PROF_A2_INACTIVE = 'bbbb2222-2222-4222-8222-222222222222'
const PROF_A3_NO_WH = 'bbbb3333-3333-4333-8333-333333333333'
const PROF_A4_CUSTOM_WH = 'bbbb4444-4444-4444-8444-444444444444'
const PROF_B1_NO_WH = 'dddd1111-1111-4111-8111-111111111111'

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function applyStatements(pglite: PGliteType, statements: string[]): Promise<void> {
  await pglite.exec('BEGIN')
  try {
    for (const piece of statements) {
      await pglite.exec(piece)
    }
    await pglite.exec('COMMIT')
  } catch (err) {
    await pglite.exec('ROLLBACK')
    throw err
  }
}

async function createDbAt0141(): Promise<PGliteType> {
  const pglite = new PGlite()
  const journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8')) as {
    entries: Array<{ tag: string }>
  }
  const tags = journal.entries.map((e) => e.tag)
  const index = tags.indexOf(MIGRATION_TAG)
  if (index <= 0) {
    throw new Error(`Migration ${MIGRATION_TAG} not found in _journal.json`)
  }
  for (const tag of tags.slice(0, index)) {
    await applyStatements(pglite, statementsOf(tag))
  }
  return pglite
}

function split0142Sections() {
  const all = statementsOf(MIGRATION_TAG)
  const doIndex = all.findIndex((s) => /(?:^|\n)DO \$\$/.test(s))
  if (doIndex < 0) {
    throw new Error('Could not locate DO $$ conflict check block in 0142')
  }
  return {
    ddlAndGrants: all.slice(0, doIndex),
    conflictCheckBlock: all[doIndex],
    backfillStatements: all.slice(doIndex + 1),
  }
}

describe('migration 0142: activities, branches, backfill, and constraints (PGlite)', () => {
  it('applies all journaled migrations from an empty database, creates the 0142 objects, and the 0143 branch contract', async () => {
    const freshDb = await createMigratedPglite()
    try {
      const regRes = await freshDb.query<{
        activities: string | null
        branches: string | null
        activities_one_default: string | null
        branches_one_default: string | null
      }>(`
        SELECT
          to_regclass('public.activities')::text AS activities,
          to_regclass('public.branches')::text AS branches,
          to_regclass('public.activities_one_default')::text AS activities_one_default,
          to_regclass('public.branches_one_default')::text AS branches_one_default
      `)

      expect(regRes.rows[0]).toEqual({
        activities: 'activities',
        branches: 'branches',
        activities_one_default: 'activities_one_default',
        branches_one_default: 'branches_one_default',
      })

      const colRes = await freshDb.query<{ table_name: string; column_name: string; is_nullable: string }>(`
        SELECT table_name, column_name, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND column_name = 'branch_id'
          AND table_name IN ('warehouses', 'pos_profiles')
        ORDER BY table_name
      `)

      // The contract of 0143 makes the branch of a stock location and of a
      // register mandatory.
      expect(colRes.rows).toEqual([
        { table_name: 'pos_profiles', column_name: 'branch_id', is_nullable: 'NO' },
        { table_name: 'warehouses', column_name: 'branch_id', is_nullable: 'NO' },
      ])
    } finally {
      await freshDb.close()
    }
  }, 240_000)

  describe('upgrade path from 0141 to 0142 and schema constraints', () => {
    let pglite: PGliteType
    const { conflictCheckBlock, backfillStatements } = split0142Sections()

    beforeAll(async () => {
      pglite = await createDbAt0141()

      // Seed two tenants with different business types:
      // - Tenant A (retail): active + inactive warehouses, profiles linked to them, plus a warehouse-less profile.
      // - Tenant B (restaurant): zero warehouses and a warehouse-less profile.
      await pglite.query(
        `INSERT INTO tenants (id, name, slug, email, business_type)
         VALUES ($1, 'Alpha Retail', 'mig-0142-a', 'a@example.com', 'retail'),
                ($2, 'Beta Bistro', 'mig-0142-b', 'b@example.com', 'restaurant')`,
        [TENANT_A, TENANT_B]
      )

      await pglite.query(
        `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active)
         VALUES ($1, $3, 'Main Warehouse', 'WH1', true, true),
                ($2, $3, 'Closed Warehouse', 'WH2', false, false)`,
        [WH_A1, WH_A2_INACTIVE, TENANT_A]
      )

      await pglite.query(
        `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, status)
         VALUES ($1, $4, 'Front Register', 'POS1', $2, 'active'),
                ($5, $4, 'Back Register', 'POS2', $3, 'inactive'),
                ($6, $4, 'Mobile Register', 'POS3', NULL, 'active'),
                ($7, $8, 'Hostess Tablet', 'POSB1', NULL, 'active')`,
        [PROF_A1, WH_A1, WH_A2_INACTIVE, TENANT_A, PROF_A2_INACTIVE, PROF_A3_NO_WH, PROF_B1_NO_WH, TENANT_B]
      )

      await applyStatements(pglite, statementsOf(MIGRATION_TAG))
    }, 240_000)

    afterAll(async () => {
      if (pglite) await pglite.close()
    })

    it('creates one default activity and one MAIN default branch per tenant, links all warehouses and profiles, and fabricates no warehouses', async () => {
      const actRes = await pglite.query<{
        id: string
        tenant_id: string
        name: string
        business_type: string
        is_default: boolean
        is_active: boolean
      }>(
        `SELECT id, tenant_id, name, business_type::text, is_default, is_active
         FROM activities
         WHERE tenant_id IN ($1, $2)
         ORDER BY tenant_id`,
        [TENANT_A, TENANT_B]
      )

      expect(actRes.rows).toEqual([
        {
          id: expect.any(String),
          tenant_id: TENANT_A,
          name: 'retail',
          business_type: 'retail',
          is_default: true,
          is_active: true,
        },
        {
          id: expect.any(String),
          tenant_id: TENANT_B,
          name: 'restaurant',
          business_type: 'restaurant',
          is_default: true,
          is_active: true,
        },
      ])

      const actByTenant = new Map(actRes.rows.map((r) => [r.tenant_id, r.id]))

      const brRes = await pglite.query<{
        id: string
        tenant_id: string
        activity_id: string
        name: string
        code: string
        is_default: boolean
        is_active: boolean
      }>(
        `SELECT id, tenant_id, activity_id, name, code, is_default, is_active
         FROM branches
         WHERE tenant_id IN ($1, $2)
         ORDER BY tenant_id`,
        [TENANT_A, TENANT_B]
      )

      expect(brRes.rows).toEqual([
        {
          id: expect.any(String),
          tenant_id: TENANT_A,
          activity_id: actByTenant.get(TENANT_A),
          name: 'Alpha Retail',
          code: 'MAIN',
          is_default: true,
          is_active: true,
        },
        {
          id: expect.any(String),
          tenant_id: TENANT_B,
          activity_id: actByTenant.get(TENANT_B),
          name: 'Beta Bistro',
          code: 'MAIN',
          is_default: true,
          is_active: true,
        },
      ])

      const branchByTenant = new Map(brRes.rows.map((r) => [r.tenant_id, r.id]))

      const whRes = await pglite.query<{ id: string; tenant_id: string; branch_id: string | null }>(
        `SELECT id, tenant_id, branch_id
         FROM warehouses
         WHERE tenant_id IN ($1, $2)
         ORDER BY id`,
        [TENANT_A, TENANT_B]
      )

      expect(whRes.rows).toEqual([
        { id: WH_A1, tenant_id: TENANT_A, branch_id: branchByTenant.get(TENANT_A) },
        { id: WH_A2_INACTIVE, tenant_id: TENANT_A, branch_id: branchByTenant.get(TENANT_A) },
      ])

      const profRes = await pglite.query<{ id: string; tenant_id: string; branch_id: string | null }>(
        `SELECT id, tenant_id, branch_id
         FROM pos_profiles
         WHERE tenant_id IN ($1, $2)
         ORDER BY id`,
        [TENANT_A, TENANT_B]
      )

      expect(profRes.rows).toEqual([
        { id: PROF_A1, tenant_id: TENANT_A, branch_id: branchByTenant.get(TENANT_A) },
        { id: PROF_A2_INACTIVE, tenant_id: TENANT_A, branch_id: branchByTenant.get(TENANT_A) },
        { id: PROF_A3_NO_WH, tenant_id: TENANT_A, branch_id: branchByTenant.get(TENANT_A) },
        { id: PROF_B1_NO_WH, tenant_id: TENANT_B, branch_id: branchByTenant.get(TENANT_B) },
      ])
    })

    it('re-running the backfill statements changes 0 rows and resolves unlinked profiles via their warehouse branch before the default', async () => {
      // 1. Immediate second pass over already-repaired data changes 0 rows.
      for (const stmt of backfillStatements) {
        const res = await pglite.query(stmt)
        expect(res.affectedRows ?? 0).toBe(0)
      }

      // 2. Add a second branch B2, a warehouse on B2, and a profile with NULL branch pointing at that warehouse.
      const actA = await pglite.query<{ id: string }>(
        `SELECT id FROM activities WHERE tenant_id = $1 AND is_default = true`,
        [TENANT_A]
      )
      const branch2Res = await pglite.query<{ id: string }>(
        `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
         VALUES ($1, $2, 'Downtown Branch', 'DTWN', false, true)
         RETURNING id`,
        [TENANT_A, actA.rows[0].id]
      )
      const branch2Id = branch2Res.rows[0].id

      await pglite.query(
        `INSERT INTO warehouses (id, tenant_id, name, code, branch_id)
         VALUES ($1, $2, 'Downtown Stock', 'WH-DT', $3)`,
        [WH_A3_CUSTOM_BRANCH, TENANT_A, branch2Id]
      )
      await pglite.query(
        `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id)
         VALUES ($1, $2, 'Downtown POS', 'POS-DT', $3, NULL)`,
        [PROF_A4_CUSTOM_WH, TENANT_A, WH_A3_CUSTOM_BRANCH]
      )

      for (const stmt of backfillStatements) {
        await pglite.query(stmt)
      }

      const linkedProfile = await pglite.query<{ branch_id: string | null }>(
        `SELECT branch_id FROM pos_profiles WHERE id = $1`,
        [PROF_A4_CUSTOM_WH]
      )
      expect(linkedProfile.rows[0].branch_id).toBe(branch2Id)

      // Third pass changes 0 rows again.
      for (const stmt of backfillStatements) {
        const res = await pglite.query(stmt)
        expect(res.affectedRows ?? 0).toBe(0)
      }
    })

    it('rejects duplicate activity name or branch code within one tenant while allowing reuse in another tenant', async () => {
      const actA = await pglite.query<{ id: string }>(
        `SELECT id FROM activities WHERE tenant_id = $1 AND is_default = true`,
        [TENANT_A]
      )
      const actB = await pglite.query<{ id: string }>(
        `SELECT id FROM activities WHERE tenant_id = $1 AND is_default = true`,
        [TENANT_B]
      )

      // Duplicate activity name in TENANT_A ('retail') fails with 23505
      await expect(
        pglite.query(
          `INSERT INTO activities (tenant_id, name, business_type, is_default)
           VALUES ($1, 'retail', 'retail', false)`,
          [TENANT_A]
        )
      ).rejects.toMatchObject({ code: '23505' })

      // Same activity name in TENANT_B succeeds
      await expect(
        pglite.query(
          `INSERT INTO activities (tenant_id, name, business_type, is_default)
           VALUES ($1, 'retail', 'retail', false)`,
          [TENANT_B]
        )
      ).resolves.toBeDefined()

      // Duplicate branch code in TENANT_A ('MAIN') fails with 23505
      await expect(
        pglite.query(
          `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
           VALUES ($1, $2, 'Another Main', 'MAIN', false)`,
          [TENANT_A, actA.rows[0].id]
        )
      ).rejects.toMatchObject({ code: '23505' })

      // Same non-default branch code ('NORTH') allowed across TENANT_A and TENANT_B
      await pglite.query(
        `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
         VALUES ($1, $2, 'North A', 'NORTH', false)`,
        [TENANT_A, actA.rows[0].id]
      )
      await expect(
        pglite.query(
          `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
           VALUES ($1, $2, 'North B', 'NORTH', false)`,
          [TENANT_B, actB.rows[0].id]
        )
      ).resolves.toBeDefined()
    })

    it('enforces at most one default activity and one default branch per tenant via partial unique indexes', async () => {
      const actA = await pglite.query<{ id: string }>(
        `SELECT id FROM activities WHERE tenant_id = $1 AND is_default = true`,
        [TENANT_A]
      )

      await expect(
        pglite.query(
          `INSERT INTO activities (tenant_id, name, business_type, is_default)
           VALUES ($1, 'Second Default Activity', 'retail', true)`,
          [TENANT_A]
        )
      ).rejects.toMatchObject({ code: '23505' })

      await expect(
        pglite.query(
          `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
           VALUES ($1, $2, 'Second Default Branch', 'MAIN2', true)`,
          [TENANT_A, actA.rows[0].id]
        )
      ).rejects.toMatchObject({ code: '23505' })

      // Multiple non-default rows per tenant remain allowed
      await expect(
        pglite.query(
          `INSERT INTO activities (tenant_id, name, business_type, is_default)
           VALUES ($1, 'Extra Activity 1', 'retail', false),
                  ($1, 'Extra Activity 2', 'retail', false)`,
          [TENANT_A]
        )
      ).resolves.toBeDefined()
    })

    it('rejects cross-tenant references on all three composite foreign keys', async () => {
      const actB = await pglite.query<{ id: string }>(
        `SELECT id FROM activities WHERE tenant_id = $1 AND is_default = true`,
        [TENANT_B]
      )
      const branchB = await pglite.query<{ id: string }>(
        `SELECT id FROM branches WHERE tenant_id = $1 AND is_default = true`,
        [TENANT_B]
      )

      // branches(tenant_id, activity_id) -> activities(tenant_id, id)
      await expect(
        pglite.query(
          `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
           VALUES ($1, $2, 'Foreign Activity Branch', 'FORACT', false)`,
          [TENANT_A, actB.rows[0].id]
        )
      ).rejects.toMatchObject({ code: '23503' })

      // warehouses(tenant_id, branch_id) -> branches(tenant_id, id)
      await expect(
        pglite.query(
          `INSERT INTO warehouses (tenant_id, name, code, branch_id)
           VALUES ($1, 'Foreign Branch WH', 'WH-FOR', $2)`,
          [TENANT_A, branchB.rows[0].id]
        )
      ).rejects.toMatchObject({ code: '23503' })

      // pos_profiles(tenant_id, branch_id) -> branches(tenant_id, id)
      await expect(
        pglite.query(
          `INSERT INTO pos_profiles (tenant_id, name, code, branch_id)
           VALUES ($1, 'Foreign Branch POS', 'POS-FOR', $2)`,
          [TENANT_A, branchB.rows[0].id]
        )
      ).rejects.toMatchObject({ code: '23503' })
    })

    it('aborts migration 0142 completely when a POS profile points to another tenant warehouse (K1 rollback)', async () => {
      const db0141 = await createDbAt0141()
      try {
        await db0141.query(
          `INSERT INTO tenants (id, name, slug, email, business_type)
           VALUES ($1, 'Tenant One', 'abort-a', 'a@example.com', 'retail'),
                  ($2, 'Tenant Two', 'abort-b', 'b@example.com', 'retail')`,
          [TENANT_A, TENANT_B]
        )
        await db0141.query(
          `INSERT INTO warehouses (id, tenant_id, name, code)
           VALUES ($1, $2, 'Tenant B Warehouse', 'WHB')`,
          [WH_C1, TENANT_B]
        )
        await db0141.query(
          `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id)
           VALUES ($1, $2, 'Cross-Tenant Profile', 'POSX', $3)`,
          [PROF_A1, TENANT_A, WH_C1]
        )

        await expect(applyStatements(db0141, statementsOf(MIGRATION_TAG))).rejects.toThrow(
          /Station 1\.7 backfill conflict: a POS profile points at a warehouse of another tenant/
        )

        // Entire migration rolled back: 0142 tables do not exist.
        const reg = await db0141.query<{ activities: string | null; branches: string | null }>(
          `SELECT to_regclass('public.activities')::text AS activities,
                  to_regclass('public.branches')::text AS branches`
        )
        expect(reg.rows[0]).toEqual({ activities: null, branches: null })
      } finally {
        await db0141.close()
      }
    }, 240_000)

    test.each([
      {
        scenario: 'occupied seed activity name',
        expectedMessage:
          /Station 1\.7 backfill conflict: the seed activity name \(business_type::text\) is already used by a non-default activity/,
        seedConflict: async (db: PGliteType) => {
          await db.query(
            `INSERT INTO tenants (id, name, slug, email, business_type)
             VALUES ($1, 'Conflict Co', 'conflict-seed-name', 'c@example.com', 'auto_service')`,
            [TENANT_C]
          )
          await db.query(
            `INSERT INTO activities (tenant_id, name, business_type, is_default)
             VALUES ($1, 'auto_service', 'auto_service', false)`,
            [TENANT_C]
          )
        },
      },
      {
        scenario: 'occupied MAIN branch code',
        expectedMessage:
          /Station 1\.7 backfill conflict: the seed branch code MAIN is already used by a non-default branch/,
        seedConflict: async (db: PGliteType) => {
          await db.query(
            `INSERT INTO tenants (id, name, slug, email, business_type)
             VALUES ($1, 'Conflict Co', 'conflict-main-code', 'c@example.com', 'retail')`,
            [TENANT_C]
          )
          const act = await db.query<{ id: string }>(
            `INSERT INTO activities (tenant_id, name, business_type, is_default)
             VALUES ($1, 'retail', 'retail', true) RETURNING id`,
            [TENANT_C]
          )
          await db.query(
            `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
             VALUES ($1, $2, 'Non-default MAIN', 'MAIN', false)`,
            [TENANT_C, act.rows[0].id]
          )
        },
      },
      {
        scenario: 'profile and warehouse branch disagreement',
        expectedMessage:
          /Station 1\.7 backfill conflict: a POS profile and its warehouse disagree on the branch/,
        seedConflict: async (db: PGliteType) => {
          await db.query(
            `INSERT INTO tenants (id, name, slug, email, business_type)
             VALUES ($1, 'Conflict Co', 'conflict-disagree', 'c@example.com', 'retail')`,
            [TENANT_C]
          )
          const act = await db.query<{ id: string }>(
            `INSERT INTO activities (tenant_id, name, business_type, is_default)
             VALUES ($1, 'retail', 'retail', true) RETURNING id`,
            [TENANT_C]
          )
          const br1 = await db.query<{ id: string }>(
            `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
             VALUES ($1, $2, 'Main', 'MAIN', true) RETURNING id`,
            [TENANT_C, act.rows[0].id]
          )
          const br2 = await db.query<{ id: string }>(
            `INSERT INTO branches (tenant_id, activity_id, name, code, is_default)
             VALUES ($1, $2, 'Side', 'SIDE', false) RETURNING id`,
            [TENANT_C, act.rows[0].id]
          )
          await db.query(
            `INSERT INTO warehouses (id, tenant_id, name, code, branch_id)
             VALUES ($1, $2, 'Main WH', 'WHM', $3)`,
            [WH_C1, TENANT_C, br1.rows[0].id]
          )
          await db.query(
            `INSERT INTO pos_profiles (tenant_id, name, code, warehouse_id, branch_id)
             VALUES ($1, 'Mismatched POS', 'POSM', $2, $3)`,
            [TENANT_C, WH_C1, br2.rows[0].id]
          )
        },
      },
    ])(
      'RAISE aborts 0142 conflict check on $scenario',
      async ({ expectedMessage, seedConflict }) => {
        await pglite.exec('BEGIN')
        try {
          await seedConflict(pglite)
          await expect(pglite.exec(conflictCheckBlock)).rejects.toThrow(expectedMessage)
        } finally {
          await pglite.exec('ROLLBACK')
        }
      }
    )
  })
})
