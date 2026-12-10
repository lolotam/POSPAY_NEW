/** @jest-environment node */

/**
 * Station 1.9b.iii (B26, section 6.6):
 * Under branch RLS as `app_user`, alternating Branch A-scoped and Branch B-scoped
 * sessions creating work orders (WO), purchase orders (PO), purchase invoices (PI),
 * purchase returns (PR), held sales (HOLD), restaurant orders (RO), and stock
 * transfers (ST) receive strictly increasing, unique numbers with no duplicates
 * and preserving exact formats.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import {
  nextCounterNumber,
  nextDailyCounterNumber,
  nextYearlyCounterNumber,
} from '@/lib/db/document-number'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const BRANCH_B = '33333333-3333-4333-8333-333333333332'
const WH_A = '44444444-4444-4444-8444-444444444441'
const WH_B = '44444444-4444-4444-8444-444444444442'
const SUPPLIER_ID = '55555555-5555-4555-8555-555555555551'

let pglite: PGliteType

async function runAsBranchAppUser<T>(
  branchIds: string,
  fn: (db: ReturnType<typeof drizzle<typeof schema>>) => Promise<T>
): Promise<T> {
  const pool = pgliteAsPool(pglite)
  const client = await pool.connect()
  await client.query('BEGIN')
  try {
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_ID])
    await client.query(`SELECT set_config('app.branch_ids', $1, true)`, [branchIds])
    await client.query(`SET LOCAL ROLE app_user`)
    const db = drizzle(client as never, { schema })
    const res = await fn(db)
    await client.query('COMMIT')
    return res
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  }
}

describe('Station 1.9b.iii (B26): document numbering across scoped sessions under RLS (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ($1, 'DocNum RLS Co', 'docnum-rls', 'dn@test.com')`,
      [TENANT_ID]
    )
    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES ($1, $2, 'Main', 'retail', true, true)`,
      [ACT_ID, TENANT_ID]
    )
    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
         ($1, $3, $4, 'Branch A', 'BR-A', true, true),
         ($2, $3, $4, 'Branch B', 'BR-B', false, true)`,
      [BRANCH_A, BRANCH_B, TENANT_ID, ACT_ID]
    )
    await pglite.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES
         ($1, $3, $4, 'WH A', 'WH-A', true, true),
         ($2, $3, $5, 'WH B', 'WH-B', false, true)`,
      [WH_A, WH_B, TENANT_ID, BRANCH_A, BRANCH_B]
    )
    await pglite.query(
      `INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $2, 'Supplier DN')`,
      [SUPPLIER_ID, TENANT_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('produces strictly increasing unique WO, HOLD, and RO numbers across A-scoped and B-scoped sessions', async () => {
    // A creates WO #1, B creates WO #2, A creates WO #3 (cannot see B's #2 under RLS)
    const wo1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'WO')
      await db.insert(schema.workOrders).values({ tenantId: TENANT_ID, orderNo: no, branchId: BRANCH_A })
      return no
    })
    const wo2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'WO')
      await db.insert(schema.workOrders).values({ tenantId: TENANT_ID, orderNo: no, branchId: BRANCH_B })
      return no
    })
    const wo3 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'WO')
      await db.insert(schema.workOrders).values({ tenantId: TENANT_ID, orderNo: no, branchId: BRANCH_A })
      return no
    })
    expect([wo1, wo2, wo3]).toEqual(['WO-000001', 'WO-000002', 'WO-000003'])

    // HOLD-NNNN across A and B
    const hold1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'HOLD')
      await db.insert(schema.heldSales).values({ tenantId: TENANT_ID, holdNumber: no, branchId: BRANCH_A, cartItems: [] })
      return no
    })
    const hold2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'HOLD')
      await db.insert(schema.heldSales).values({ tenantId: TENANT_ID, holdNumber: no, branchId: BRANCH_B, cartItems: [] })
      return no
    })
    const hold3 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'HOLD')
      await db.insert(schema.heldSales).values({ tenantId: TENANT_ID, holdNumber: no, branchId: BRANCH_A, cartItems: [] })
      return no
    })
    expect([hold1, hold2, hold3]).toEqual(['HOLD-0001', 'HOLD-0002', 'HOLD-0003'])

    // RO-NNNNNN across A and B
    const ro1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'RO')
      await db.insert(schema.restaurantOrders).values({ tenantId: TENANT_ID, orderNo: no, branchId: BRANCH_A })
      return no
    })
    const ro2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'RO')
      await db.insert(schema.restaurantOrders).values({ tenantId: TENANT_ID, orderNo: no, branchId: BRANCH_B })
      return no
    })
    const ro3 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextCounterNumber(db, TENANT_ID, 'RO')
      await db.insert(schema.restaurantOrders).values({ tenantId: TENANT_ID, orderNo: no, branchId: BRANCH_A })
      return no
    })
    expect([ro1, ro2, ro3]).toEqual(['RO-000001', 'RO-000002', 'RO-000003'])
  })

  it('produces strictly increasing unique PO, PI, PR (daily) and ST (yearly) numbers across A and B', async () => {
    const fixedDate = new Date('2026-12-10T10:00:00Z')

    const po1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextDailyCounterNumber(db, TENANT_ID, 'PO', fixedDate)
      await db.insert(schema.purchaseOrders).values({
        tenantId: TENANT_ID,
        orderNo: no,
        supplierId: SUPPLIER_ID,
        warehouseId: WH_A,
        branchId: BRANCH_A,
      })
      return no
    })
    const po2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextDailyCounterNumber(db, TENANT_ID, 'PO', fixedDate)
      await db.insert(schema.purchaseOrders).values({
        tenantId: TENANT_ID,
        orderNo: no,
        supplierId: SUPPLIER_ID,
        warehouseId: WH_B,
        branchId: BRANCH_B,
      })
      return no
    })
    expect([po1, po2]).toEqual(['PO-20261210-001', 'PO-20261210-002'])

    const pi1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextDailyCounterNumber(db, TENANT_ID, 'PI', fixedDate)
      await db.insert(schema.purchases).values({ tenantId: TENANT_ID, purchaseNo: no, branchId: BRANCH_A })
      return no
    })
    const pi2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextDailyCounterNumber(db, TENANT_ID, 'PI', fixedDate)
      await db.insert(schema.purchases).values({ tenantId: TENANT_ID, purchaseNo: no, branchId: BRANCH_B })
      return no
    })
    expect([pi1, pi2]).toEqual(['PI-20261210-001', 'PI-20261210-002'])

    const pr1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextDailyCounterNumber(db, TENANT_ID, 'PR', fixedDate)
      await db.insert(schema.purchases).values({ tenantId: TENANT_ID, purchaseNo: no, branchId: BRANCH_A, isReturn: true })
      return no
    })
    const pr2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextDailyCounterNumber(db, TENANT_ID, 'PR', fixedDate)
      await db.insert(schema.purchases).values({ tenantId: TENANT_ID, purchaseNo: no, branchId: BRANCH_B, isReturn: true })
      return no
    })
    expect([pr1, pr2]).toEqual(['PR-20261210-001', 'PR-20261210-002'])

    const st1 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextYearlyCounterNumber(db, TENANT_ID, 'ST', fixedDate)
      await db.insert(schema.stockTransfers).values({
        tenantId: TENANT_ID,
        transferNo: no,
        fromWarehouseId: WH_A,
        toWarehouseId: WH_B,
        fromBranchId: BRANCH_A,
        toBranchId: BRANCH_B,
      })
      return no
    })
    // B->A is hidden from A? No, B->A is visible to A; so test B->C or B->B? Use A->A and B->B to prove RLS isolation!
    const st2 = await runAsBranchAppUser(BRANCH_B, async (db) => {
      const no = await nextYearlyCounterNumber(db, TENANT_ID, 'ST', fixedDate)
      await db.insert(schema.stockTransfers).values({
        tenantId: TENANT_ID,
        transferNo: no,
        fromWarehouseId: WH_B,
        toWarehouseId: WH_B,
        fromBranchId: BRANCH_B,
        toBranchId: BRANCH_B,
      })
      return no
    })
    const st3 = await runAsBranchAppUser(BRANCH_A, async (db) => {
      const no = await nextYearlyCounterNumber(db, TENANT_ID, 'ST', fixedDate)
      await db.insert(schema.stockTransfers).values({
        tenantId: TENANT_ID,
        transferNo: no,
        fromWarehouseId: WH_A,
        toWarehouseId: WH_A,
        fromBranchId: BRANCH_A,
        toBranchId: BRANCH_A,
      })
      return no
    })
    expect([st1, st2, st3]).toEqual(['ST202600001', 'ST202600002', 'ST202600003'])
  })
})
