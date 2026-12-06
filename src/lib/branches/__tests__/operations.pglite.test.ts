/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  BranchAccessError,
  HierarchyConflictError,
  resolveBranch,
  type BranchParentTable,
  type BranchSource,
} from '..'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'

const ACT_A_ACTIVE = 'a0000000-0000-4000-8000-000000000001'
const ACT_A_INACTIVE = 'a0000000-0000-4000-8000-000000000002'
const ACT_B_ACTIVE = 'b0000000-0000-4000-8000-000000000001'

const BR_A_DEFAULT = 'a1000000-0000-4000-8000-000000000001'
const BR_A_SECOND = 'a1000000-0000-4000-8000-000000000002'
const BR_A_INACTIVE = 'a1000000-0000-4000-8000-000000000003'
const BR_A_DEAD_ACT = 'a1000000-0000-4000-8000-000000000004'
const BR_B_DEFAULT = 'b1000000-0000-4000-8000-000000000001'

const USER_A1 = 'a2000000-0000-4000-8000-000000000001'
const USER_A2 = 'a2000000-0000-4000-8000-000000000002'
const USER_B1 = 'b2000000-0000-4000-8000-000000000001'

const WH_A_DEF_1 = 'a3000000-0000-4000-8000-000000000001'
const WH_A_DEF_2 = 'a3000000-0000-4000-8000-000000000002'
const WH_A_SECOND = 'a3000000-0000-4000-8000-000000000003'
const WH_A_NULL = 'a3000000-0000-4000-8000-000000000004'
const WH_A_INACTIVE_BR = 'a3000000-0000-4000-8000-000000000005'
const WH_A_INACTIVE_ACT = 'a3000000-0000-4000-8000-000000000006'
const WH_B_DEF = 'b3000000-0000-4000-8000-000000000001'

const PROF_A_DEF = 'a4000000-0000-4000-8000-000000000001'
const PROF_A_NULL = 'a4000000-0000-4000-8000-000000000002'
const PROF_B_DEF = 'b4000000-0000-4000-8000-000000000001'

const OPEN_A_OPEN = 'a5000000-0000-4000-8000-000000000001'
const OPEN_A_CLOSED = 'a5000000-0000-4000-8000-000000000002'
const OPEN_A_DOUBLE_NULL = 'a5000000-0000-4000-8000-000000000003'
const OPEN_A_SECOND = 'a5000000-0000-4000-8000-000000000004'
const OPEN_B_OPEN = 'b5000000-0000-4000-8000-000000000001'

const SUP_A = 'a6000000-0000-4000-8000-000000000001'
const SUP_B = 'b6000000-0000-4000-8000-000000000001'

const PARENT_A_IDS: Record<BranchParentTable, string> = {
  sales: 'a7000000-0000-4000-8000-000000000001',
  work_orders: 'a7000000-0000-4000-8000-000000000002',
  restaurant_orders: 'a7000000-0000-4000-8000-000000000003',
  purchase_orders: 'a7000000-0000-4000-8000-000000000004',
  purchases: 'a7000000-0000-4000-8000-000000000005',
  appointments: 'a7000000-0000-4000-8000-000000000006',
  held_sales: 'a7000000-0000-4000-8000-000000000007',
  pos_opening_entries: OPEN_A_OPEN,
}

const PARENT_B_IDS: Record<BranchParentTable, string> = {
  sales: 'b7000000-0000-4000-8000-000000000001',
  work_orders: 'b7000000-0000-4000-8000-000000000002',
  restaurant_orders: 'b7000000-0000-4000-8000-000000000003',
  purchase_orders: 'b7000000-0000-4000-8000-000000000004',
  purchases: 'b7000000-0000-4000-8000-000000000005',
  appointments: 'b7000000-0000-4000-8000-000000000006',
  held_sales: 'b7000000-0000-4000-8000-000000000007',
  pos_opening_entries: OPEN_B_OPEN,
}

function makeDrizzle(pglite: PGliteType): TenantDb {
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

async function seedFixtures(pglite: PGliteType): Promise<void> {
  await pglite.query(
    `INSERT INTO tenants (id, name, slug, email, business_type)
     VALUES ($1, 'Alpha Ops', 'ops-alpha', 'a@example.com', 'retail'),
            ($2, 'Beta Ops', 'ops-beta', 'b@example.com', 'retail')`,
    [TENANT_A, TENANT_B]
  )

  await pglite.query(
    `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
     VALUES ($1, $4, 'retail', 'retail', true, true),
            ($2, $4, 'Suspended Activity', 'restaurant', false, false),
            ($3, $5, 'retail', 'retail', true, true)`,
    [ACT_A_ACTIVE, ACT_A_INACTIVE, ACT_B_ACTIVE, TENANT_A, TENANT_B]
  )

  await pglite.query(
    `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
     VALUES ($1, $6, $8, 'Alpha Main', 'MAIN', true, true),
            ($2, $6, $8, 'Alpha Second', 'SEC', false, true),
            ($3, $6, $8, 'Alpha Closed Branch', 'INACT', false, false),
            ($4, $6, $9, 'Alpha Dead Activity Branch', 'DEADACT', false, true),
            ($5, $7, $10, 'Beta Main', 'MAIN', true, true)`,
    [
      BR_A_DEFAULT,
      BR_A_SECOND,
      BR_A_INACTIVE,
      BR_A_DEAD_ACT,
      BR_B_DEFAULT,
      TENANT_A,
      TENANT_B,
      ACT_A_ACTIVE,
      ACT_A_INACTIVE,
      ACT_B_ACTIVE,
    ]
  )

  await pglite.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name)
     VALUES ($1, $4, 'cashier1@a.com', 'h', 'Cashier One'),
            ($2, $4, 'cashier2@a.com', 'h', 'Cashier Two'),
            ($3, $5, 'cashier1@b.com', 'h', 'Beta Cashier')`,
    [USER_A1, USER_A2, USER_B1, TENANT_A, TENANT_B]
  )

  await pglite.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, branch_id)
     VALUES ($1, $8, 'A Default WH 1', 'WHA1', $10),
            ($2, $8, 'A Default WH 2', 'WHA2', $10),
            ($3, $8, 'A Second WH', 'WHAS', $11),
            ($4, $8, 'A Unlinked WH', 'WHAN', NULL),
            ($5, $8, 'A Inactive Br WH', 'WHAI', $12),
            ($6, $8, 'A Inactive Act WH', 'WHADA', $13),
            ($7, $9, 'B Default WH', 'WHB1', $14)`,
    [
      WH_A_DEF_1,
      WH_A_DEF_2,
      WH_A_SECOND,
      WH_A_NULL,
      WH_A_INACTIVE_BR,
      WH_A_INACTIVE_ACT,
      WH_B_DEF,
      TENANT_A,
      TENANT_B,
      BR_A_DEFAULT,
      BR_A_SECOND,
      BR_A_INACTIVE,
      BR_A_DEAD_ACT,
      BR_B_DEFAULT,
    ]
  )

  await pglite.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id, status)
     VALUES ($1, $4, 'A Main POS', 'POSA1', $6, $9, 'active'),
            ($2, $4, 'A Unlinked POS', 'POSAN', $7, NULL, 'active'),
            ($3, $5, 'B Main POS', 'POSB1', $8, $10, 'active')`,
    [PROF_A_DEF, PROF_A_NULL, PROF_B_DEF, TENANT_A, TENANT_B, WH_A_DEF_1, WH_A_NULL, WH_B_DEF, BR_A_DEFAULT, BR_B_DEFAULT]
  )

  await pglite.query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default)
     VALUES ($1, $3, $5, true),
            ($1, $4, $5, false),
            ($2, $6, $7, true)`,
    [TENANT_A, TENANT_B, PROF_A_DEF, PROF_A_NULL, USER_A1, PROF_B_DEF, USER_B1]
  )

  await pglite.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
     VALUES ($1, $6, 'OP-A1', $8, $10, $12, $15, 'open'),
            ($2, $6, 'OP-A2', $8, $10, $12, $15, 'closed'),
            ($3, $6, 'OP-A3', $9, $10, $13, NULL, 'open'),
            ($4, $6, 'OP-A4', $8, $10, $12, $16, 'open'),
            ($5, $7, 'OP-B1', $11, $17, $14, $18, 'open')`,
    [
      OPEN_A_OPEN,
      OPEN_A_CLOSED,
      OPEN_A_DOUBLE_NULL,
      OPEN_A_SECOND,
      OPEN_B_OPEN,
      TENANT_A,
      TENANT_B,
      PROF_A_DEF,
      PROF_A_NULL,
      USER_A1,
      PROF_B_DEF,
      WH_A_DEF_1,
      WH_A_NULL,
      WH_B_DEF,
      BR_A_DEFAULT,
      BR_A_SECOND,
      USER_B1,
      BR_B_DEFAULT,
    ]
  )

  await pglite.query(
    `INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $3, 'Sup A'), ($2, $4, 'Sup B')`,
    [SUP_A, SUP_B, TENANT_A, TENANT_B]
  )

  // Parent documents for TENANT_A (stamped with BR_A_SECOND) and TENANT_B (stamped with BR_B_DEFAULT)
  await pglite.query(
    `INSERT INTO sales (id, tenant_id, invoice_no, branch_id)
     VALUES ($1, $3, 'S-A1', $5), ($2, $4, 'S-B1', $6)`,
    [PARENT_A_IDS.sales, PARENT_B_IDS.sales, TENANT_A, TENANT_B, BR_A_SECOND, BR_B_DEFAULT]
  )
  await pglite.query(
    `INSERT INTO work_orders (id, tenant_id, order_no, branch_id)
     VALUES ($1, $3, 'WO-A1', $5), ($2, $4, 'WO-B1', $6)`,
    [PARENT_A_IDS.work_orders, PARENT_B_IDS.work_orders, TENANT_A, TENANT_B, BR_A_SECOND, BR_B_DEFAULT]
  )
  await pglite.query(
    `INSERT INTO restaurant_orders (id, tenant_id, order_no, branch_id)
     VALUES ($1, $3, 'RO-A1', $5), ($2, $4, 'RO-B1', $6)`,
    [
      PARENT_A_IDS.restaurant_orders,
      PARENT_B_IDS.restaurant_orders,
      TENANT_A,
      TENANT_B,
      BR_A_SECOND,
      BR_B_DEFAULT,
    ]
  )
  await pglite.query(
    `INSERT INTO purchase_orders (id, tenant_id, order_no, supplier_id, warehouse_id, branch_id)
     VALUES ($1, $3, 'PO-A1', $5, $7, $9), ($2, $4, 'PO-B1', $6, $8, $10)`,
    [
      PARENT_A_IDS.purchase_orders,
      PARENT_B_IDS.purchase_orders,
      TENANT_A,
      TENANT_B,
      SUP_A,
      SUP_B,
      WH_A_SECOND,
      WH_B_DEF,
      BR_A_SECOND,
      BR_B_DEFAULT,
    ]
  )
  await pglite.query(
    `INSERT INTO purchases (id, tenant_id, purchase_no, branch_id)
     VALUES ($1, $3, 'PUR-A1', $5), ($2, $4, 'PUR-B1', $6)`,
    [PARENT_A_IDS.purchases, PARENT_B_IDS.purchases, TENANT_A, TENANT_B, BR_A_SECOND, BR_B_DEFAULT]
  )
  await pglite.query(
    `INSERT INTO appointments (id, tenant_id, scheduled_date, scheduled_time, branch_id)
     VALUES ($1, $3, '2026-12-06', '09:00:00', $5), ($2, $4, '2026-12-06', '09:00:00', $6)`,
    [PARENT_A_IDS.appointments, PARENT_B_IDS.appointments, TENANT_A, TENANT_B, BR_A_SECOND, BR_B_DEFAULT]
  )
  await pglite.query(
    `INSERT INTO held_sales (id, tenant_id, hold_number, cart_items, branch_id)
     VALUES ($1, $3, 'H-A1', '[]'::jsonb, $5), ($2, $4, 'H-B1', '[]'::jsonb, $6)`,
    [PARENT_A_IDS.held_sales, PARENT_B_IDS.held_sales, TENANT_A, TENANT_B, BR_A_SECOND, BR_B_DEFAULT]
  )
}

async function expectHierarchyError(promise: Promise<unknown>, reason: string): Promise<void> {
  try {
    await promise
    throw new Error(`Expected HierarchyConflictError(${reason}), but resolved`)
  } catch (err) {
    expect(err).toBeInstanceOf(HierarchyConflictError)
    expect((err as HierarchyConflictError).reason).toBe(reason)
  }
}

describe('resolveBranch (PGlite)', () => {
  let pglite: PGliteType
  let db: TenantDb

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    db = makeDrizzle(pglite)
    await seedFixtures(pglite)
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  async function inRolledBackTx<T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> {
    await pglite.exec('BEGIN')
    try {
      return await fn(db)
    } finally {
      await pglite.exec('ROLLBACK')
    }
  }

  describe('kind: shift', () => {
    it('resolves an active open shift for the assigned cashier with and without requestedWarehouseId', async () => {
      await inRolledBackTx(async (tx) => {
        const resNoReq = await resolveBranch(tx, TENANT_A, {
          kind: 'shift',
          openingEntryId: OPEN_A_OPEN,
          actorUserId: USER_A1,
        })
        expect(resNoReq).toEqual({
          kind: 'shift',
          branchId: BR_A_DEFAULT,
          warehouseId: WH_A_DEF_1,
          openingEntryId: OPEN_A_OPEN,
          posProfileId: PROF_A_DEF,
        })

        const resWithReq = await resolveBranch(tx, TENANT_A, {
          kind: 'shift',
          openingEntryId: OPEN_A_OPEN,
          actorUserId: USER_A1,
          requestedWarehouseId: WH_A_DEF_1,
        })
        expect(resWithReq).toEqual(resNoReq)
      })
    })

    it('throws BranchAccessError(CASHIER_NOT_OWNER) when another cashier uses the shift', async () => {
      await inRolledBackTx(async (tx) => {
        await expect(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A2,
          })
        ).rejects.toMatchObject({
          name: 'BranchAccessError',
          reason: 'CASHIER_NOT_OWNER',
        })

        try {
          await resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A2,
          })
        } catch (err) {
          expect(err).toBeInstanceOf(BranchAccessError)
          expect(err).not.toBeInstanceOf(HierarchyConflictError)
        }
      })
    })

    it('throws BranchAccessError(PROFILE_USER_MISSING) when the cashier assignment on the register is missing', async () => {
      await inRolledBackTx(async (tx) => {
        await tx
          .delete(schema.posProfileUsers)
          .where(eq(schema.posProfileUsers.posProfileId, PROF_A_DEF))

        await expect(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A1,
          })
        ).rejects.toMatchObject({
          name: 'BranchAccessError',
          reason: 'PROFILE_USER_MISSING',
        })
      })
    })

    it('throws SHIFT_NOT_OPEN for closed and cancelled shifts', async () => {
      await inRolledBackTx(async (tx) => {
        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_CLOSED,
            actorUserId: USER_A1,
          }),
          'SHIFT_NOT_OPEN'
        )

        await tx
          .update(schema.posOpeningEntries)
          .set({ status: 'cancelled' })
          .where(eq(schema.posOpeningEntries.id, OPEN_A_OPEN))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A1,
          }),
          'SHIFT_NOT_OPEN'
        )
      })
    })

    it('throws WAREHOUSE_MISMATCH when requestedWarehouseId differs even within the same branch', async () => {
      await inRolledBackTx(async (tx) => {
        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A1,
            requestedWarehouseId: WH_A_DEF_2,
          }),
          'WAREHOUSE_MISMATCH'
        )
      })
    })

    it('throws WAREHOUSE_MISMATCH when the register warehouse differs from the opening warehouse', async () => {
      await inRolledBackTx(async (tx) => {
        await tx
          .update(schema.posProfiles)
          .set({ warehouseId: WH_A_DEF_2 })
          .where(eq(schema.posProfiles.id, PROF_A_DEF))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A1,
          }),
          'WAREHOUSE_MISMATCH'
        )
      })
    })

    it('throws BRANCH_INACTIVE when the shift branch is inactive', async () => {
      await inRolledBackTx(async (tx) => {
        await tx
          .update(schema.branches)
          .set({ isActive: false })
          .where(eq(schema.branches.id, BR_A_DEFAULT))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A1,
          }),
          'BRANCH_INACTIVE'
        )
      })
    })

    test.each([
      {
        label: 'profile branch differs from warehouse branch',
        mutate: async (tx: TenantDb) => {
          await tx
            .update(schema.posProfiles)
            .set({ branchId: BR_A_SECOND })
            .where(eq(schema.posProfiles.id, PROF_A_DEF))
        },
        openingId: OPEN_A_OPEN,
      },
      {
        label: 'profile has branch while warehouse has NULL branch',
        mutate: async (tx: TenantDb) => {
          await tx
            .update(schema.warehouses)
            .set({ branchId: null })
            .where(eq(schema.warehouses.id, WH_A_DEF_1))
        },
        openingId: OPEN_A_OPEN,
      },
      {
        label: 'profile has NULL branch while warehouse has branch',
        mutate: async (tx: TenantDb) => {
          await tx
            .update(schema.posProfiles)
            .set({ branchId: null })
            .where(eq(schema.posProfiles.id, PROF_A_DEF))
        },
        openingId: OPEN_A_OPEN,
      },
      {
        label: 'opening branch stamp disagrees with profile and warehouse branch',
        mutate: async () => {},
        openingId: OPEN_A_SECOND,
      },
    ])('throws BRANCH_MISMATCH when $label', async ({ mutate, openingId }) => {
      await inRolledBackTx(async (tx) => {
        await mutate(tx)
        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: openingId,
            actorUserId: USER_A1,
          }),
          'BRANCH_MISMATCH'
        )
      })
    })

    it('resolves double-NULL profile and warehouse branches to the active tenant default branch', async () => {
      await inRolledBackTx(async (tx) => {
        const res = await resolveBranch(tx, TENANT_A, {
          kind: 'shift',
          openingEntryId: OPEN_A_DOUBLE_NULL,
          actorUserId: USER_A1,
        })
        expect(res).toEqual({
          kind: 'shift',
          branchId: BR_A_DEFAULT,
          warehouseId: WH_A_NULL,
          openingEntryId: OPEN_A_DOUBLE_NULL,
          posProfileId: PROF_A_NULL,
        })
      })
    })

    it('treats a shift belonging to another tenant as OPENING_ENTRY_NOT_FOUND', async () => {
      await inRolledBackTx(async (tx) => {
        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'shift',
            openingEntryId: OPEN_B_OPEN,
            actorUserId: USER_B1,
          }),
          'OPENING_ENTRY_NOT_FOUND'
        )
      })
    })
  })

  describe('kind: warehouse', () => {
    it('resolves an active linked warehouse', async () => {
      await inRolledBackTx(async (tx) => {
        const res = await resolveBranch(tx, TENANT_A, {
          kind: 'warehouse',
          warehouseId: WH_A_SECOND,
        })
        expect(res).toEqual({
          kind: 'warehouse',
          branchId: BR_A_SECOND,
          warehouseId: WH_A_SECOND,
        })
      })
    })

    test.each([
      { label: 'foreign warehouse id', warehouseId: WH_B_DEF, reason: 'WAREHOUSE_NOT_FOUND' },
      { label: 'NULL branch on warehouse', warehouseId: WH_A_NULL, reason: 'HIERARCHY_NOT_READY' },
      { label: 'inactive branch', warehouseId: WH_A_INACTIVE_BR, reason: 'BRANCH_INACTIVE' },
      { label: 'inactive activity', warehouseId: WH_A_INACTIVE_ACT, reason: 'BRANCH_ACTIVITY_INACTIVE' },
    ])('rejects $label with $reason', async ({ warehouseId, reason }) => {
      await inRolledBackTx(async (tx) => {
        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, { kind: 'warehouse', warehouseId }),
          reason
        )
      })
    })
  })

  describe('kind: parent', () => {
    const parentTables: BranchParentTable[] = [
      'sales',
      'work_orders',
      'restaurant_orders',
      'purchase_orders',
      'purchases',
      'appointments',
      'held_sales',
      'pos_opening_entries',
    ]

    test.each(parentTables)('resolves %s stored stamp and rejects foreign id', async (table) => {
      await inRolledBackTx(async (tx) => {
        const resolved = await resolveBranch(tx, TENANT_A, {
          kind: 'parent',
          table,
          id: PARENT_A_IDS[table],
        })
        const expectedBranch = table === 'pos_opening_entries' ? BR_A_DEFAULT : BR_A_SECOND
        expect(resolved).toEqual({
          kind: 'parent',
          branchId: expectedBranch,
          table,
          id: PARENT_A_IDS[table],
        })

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'parent',
            table,
            id: PARENT_B_IDS[table],
          }),
          'HIERARCHY_NOT_READY'
        )
      })
    })

    it('rejects a parent document with a NULL branch stamp as HIERARCHY_NOT_READY', async () => {
      await inRolledBackTx(async (tx) => {
        await tx
          .update(schema.sales)
          .set({ branchId: null })
          .where(eq(schema.sales.id, PARENT_A_IDS.sales))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'parent',
            table: 'sales',
            id: PARENT_A_IDS.sales,
          }),
          'HIERARCHY_NOT_READY'
        )
      })
    })

    it('allows historical parent documents on an inactive branch and detects HELD_SHIFT_MISMATCH on bound holds', async () => {
      await inRolledBackTx(async (tx) => {
        await tx
          .update(schema.sales)
          .set({ branchId: BR_A_INACTIVE })
          .where(eq(schema.sales.id, PARENT_A_IDS.sales))

        const historical = await resolveBranch(tx, TENANT_A, {
          kind: 'parent',
          table: 'sales',
          id: PARENT_A_IDS.sales,
        })
        expect(historical).toEqual({
          kind: 'parent',
          branchId: BR_A_INACTIVE,
          table: 'sales',
          id: PARENT_A_IDS.sales,
        })

        await tx
          .update(schema.heldSales)
          .set({ posOpeningEntryId: OPEN_A_OPEN })
          .where(eq(schema.heldSales.id, PARENT_A_IDS.held_sales))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'parent',
            table: 'held_sales',
            id: PARENT_A_IDS.held_sales,
          }),
          'HELD_SHIFT_MISMATCH'
        )
      })
    })
  })

  describe('kind: transfer', () => {
    it('resolves cross-branch and same-branch transfers and rejects invalid ends', async () => {
      await inRolledBackTx(async (tx) => {
        const crossBranch = await resolveBranch(tx, TENANT_A, {
          kind: 'transfer',
          fromWarehouseId: WH_A_DEF_1,
          toWarehouseId: WH_A_SECOND,
        })
        expect(crossBranch).toEqual({
          kind: 'transfer',
          fromBranchId: BR_A_DEFAULT,
          toBranchId: BR_A_SECOND,
          fromWarehouseId: WH_A_DEF_1,
          toWarehouseId: WH_A_SECOND,
        })

        const sameBranch = await resolveBranch(tx, TENANT_A, {
          kind: 'transfer',
          fromWarehouseId: WH_A_DEF_1,
          toWarehouseId: WH_A_DEF_2,
        })
        expect(sameBranch).toEqual({
          kind: 'transfer',
          fromBranchId: BR_A_DEFAULT,
          toBranchId: BR_A_DEFAULT,
          fromWarehouseId: WH_A_DEF_1,
          toWarehouseId: WH_A_DEF_2,
        })

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'transfer',
            fromWarehouseId: WH_A_DEF_1,
            toWarehouseId: WH_B_DEF,
          }),
          'WAREHOUSE_NOT_FOUND'
        )
        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, {
            kind: 'transfer',
            fromWarehouseId: WH_A_NULL,
            toWarehouseId: WH_A_SECOND,
          }),
          'HIERARCHY_NOT_READY'
        )
      })
    })
  })

  describe('kind: default', () => {
    it('resolves the active default branch and fails closed when missing or inactive', async () => {
      await inRolledBackTx(async (tx) => {
        const res = await resolveBranch(tx, TENANT_A, { kind: 'default' })
        expect(res).toEqual({ kind: 'default', branchId: BR_A_DEFAULT })

        await tx
          .update(schema.branches)
          .set({ isActive: false })
          .where(eq(schema.branches.id, BR_A_DEFAULT))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, { kind: 'default' }),
          'BRANCH_INACTIVE'
        )

        await tx
          .update(schema.branches)
          .set({ isDefault: false, isActive: true })
          .where(eq(schema.branches.id, BR_A_DEFAULT))

        await expectHierarchyError(
          resolveBranch(tx, TENANT_A, { kind: 'default' }),
          'HIERARCHY_NOT_READY'
        )
      })
    })
  })

  it('never uses a client-supplied branchId injected onto any BranchSource', async () => {
    await inRolledBackTx(async (tx) => {
      const spoofedSources: Array<{ source: BranchSource; expected: unknown }> = [
        {
          source: {
            kind: 'shift',
            openingEntryId: OPEN_A_OPEN,
            actorUserId: USER_A1,
            branchId: BR_B_DEFAULT,
          } as unknown as BranchSource,
          expected: {
            kind: 'shift',
            branchId: BR_A_DEFAULT,
            warehouseId: WH_A_DEF_1,
            openingEntryId: OPEN_A_OPEN,
            posProfileId: PROF_A_DEF,
          },
        },
        {
          source: {
            kind: 'warehouse',
            warehouseId: WH_A_SECOND,
            branchId: BR_A_DEFAULT,
          } as unknown as BranchSource,
          expected: {
            kind: 'warehouse',
            branchId: BR_A_SECOND,
            warehouseId: WH_A_SECOND,
          },
        },
        {
          source: {
            kind: 'parent',
            table: 'sales',
            id: PARENT_A_IDS.sales,
            branchId: BR_A_DEFAULT,
          } as unknown as BranchSource,
          expected: {
            kind: 'parent',
            branchId: BR_A_SECOND,
            table: 'sales',
            id: PARENT_A_IDS.sales,
          },
        },
        {
          source: {
            kind: 'transfer',
            fromWarehouseId: WH_A_DEF_1,
            toWarehouseId: WH_A_SECOND,
            fromBranchId: BR_B_DEFAULT,
            toBranchId: BR_B_DEFAULT,
            branchId: BR_B_DEFAULT,
          } as unknown as BranchSource,
          expected: {
            kind: 'transfer',
            fromBranchId: BR_A_DEFAULT,
            toBranchId: BR_A_SECOND,
            fromWarehouseId: WH_A_DEF_1,
            toWarehouseId: WH_A_SECOND,
          },
        },
        {
          source: {
            kind: 'default',
            branchId: BR_A_SECOND,
          } as unknown as BranchSource,
          expected: {
            kind: 'default',
            branchId: BR_A_DEFAULT,
          },
        },
      ]

      for (const { source, expected } of spoofedSources) {
        await expect(resolveBranch(tx, TENANT_A, source)).resolves.toEqual(expected)
      }
    })
  })
})
