/** @jest-environment node */

/**
 * Station 1.9b.iii (section 6.6):
 * Per-table RLS behavior as `app_user` across the eight operational tables:
 * - Single-branch tables (`held_sales`, `restaurant_orders`, `work_orders`,
 *   `appointments`, `purchases`, `purchase_orders`, `day_end_sessions`):
 *   - Scoped to A selects A rows only; cannot INSERT or UPDATE a B row.
 *   - Empty scope (`''` or unset) selects 0 rows and cannot insert/update.
 *   - Company (`'*'`) selects all and can insert/update both.
 * - Two-ended `stock_transfers`:
 *   - Transfer A->B is visible to A-scoped and B-scoped, hidden from C-scoped.
 *   - Transfer B->C is hidden from A-scoped, cannot be inserted or updated by A-scoped.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const BRANCH_B = '33333333-3333-4333-8333-333333333332'
const BRANCH_C = '33333333-3333-4333-8333-333333333333'
const WH_A = '44444444-4444-4444-8444-444444444441'
const WH_B = '44444444-4444-4444-8444-444444444442'
const WH_C = '44444444-4444-4444-8444-444444444443'
const SUPPLIER_ID = '55555555-5555-4555-8555-555555555551'

const ID_A = 'aaaa1111-1111-4111-8111-111111111111'
const ID_B = 'bbbb2222-2222-4222-8222-222222222222'
const ST_AB = 'cccc1111-1111-4111-8111-111111111111'
const ST_BC = 'cccc2222-2222-4222-8222-222222222222'

let pglite: PGliteType

async function asAppUser<T>(
  branchIds: string | undefined,
  fn: (query: PGliteType['query']) => Promise<T>
): Promise<T> {
  await pglite.query('BEGIN')
  try {
    await pglite.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_ID])
    if (branchIds !== undefined) {
      await pglite.query(`SELECT set_config('app.branch_ids', $1, true)`, [branchIds])
    } else {
      await pglite.query(`RESET app.branch_ids`)
    }
    await pglite.query(`SET LOCAL ROLE app_user`)
    const res = await fn(pglite.query.bind(pglite))
    await pglite.query('COMMIT')
    return res
  } catch (err) {
    await pglite.query('ROLLBACK')
    throw err
  }
}

interface SingleBranchTableSpec {
  table: string
  insertSql: (id: string, branchId: string) => { text: string; values: unknown[] }
  updateSql: (id: string) => { text: string; values: unknown[] }
}

const SINGLE_BRANCH_TABLES: SingleBranchTableSpec[] = [
  {
    table: 'held_sales',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO held_sales (id, tenant_id, hold_number, branch_id, cart_items) VALUES ($1, $2, $3, $4, '[]'::jsonb)`,
      values: [id, TENANT_ID, `HOLD-${id.slice(0, 4)}`, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE held_sales SET notes = 'updated' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
  {
    table: 'restaurant_orders',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO restaurant_orders (id, tenant_id, order_no, branch_id) VALUES ($1, $2, $3, $4)`,
      values: [id, TENANT_ID, `RO-${id.slice(0, 6)}`, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE restaurant_orders SET status = 'closed' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
  {
    table: 'work_orders',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO work_orders (id, tenant_id, order_no, branch_id) VALUES ($1, $2, $3, $4)`,
      values: [id, TENANT_ID, `WO-${id.slice(0, 6)}`, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE work_orders SET diagnosis = 'updated' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
  {
    table: 'appointments',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO appointments (id, tenant_id, scheduled_date, scheduled_time, branch_id) VALUES ($1, $2, '2026-12-10', '10:00:00', $3)`,
      values: [id, TENANT_ID, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE appointments SET notes = 'updated' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
  {
    table: 'purchases',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO purchases (id, tenant_id, purchase_no, branch_id) VALUES ($1, $2, $3, $4)`,
      values: [id, TENANT_ID, `PI-${id.slice(0, 6)}`, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE purchases SET notes = 'updated' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
  {
    table: 'purchase_orders',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO purchase_orders (id, tenant_id, order_no, supplier_id, warehouse_id, branch_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      values: [id, TENANT_ID, `PO-${id.slice(0, 6)}`, SUPPLIER_ID, branchId === BRANCH_A ? WH_A : WH_B, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE purchase_orders SET notes = 'updated' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
  {
    table: 'day_end_sessions',
    insertSql: (id, branchId) => ({
      text: `INSERT INTO day_end_sessions (id, tenant_id, session_date, branch_id) VALUES ($1, $2, '2026-12-10', $3)`,
      values: [id, TENANT_ID, branchId],
    }),
    updateSql: (id) => ({
      text: `UPDATE day_end_sessions SET notes = 'updated' WHERE id = $1 RETURNING id`,
      values: [id],
    }),
  },
]

describe('Station 1.9b.iii: operational branch RLS enforcement under app_user (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ($1, 'RLS Op Co', 'rls-op-co', 'op@test.com')`,
      [TENANT_ID]
    )
    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES ($1, $2, 'Main', 'retail', true, true)`,
      [ACT_ID, TENANT_ID]
    )
    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
         ($1, $4, $5, 'Branch A', 'BR-A', true, true),
         ($2, $4, $5, 'Branch B', 'BR-B', false, true),
         ($3, $4, $5, 'Branch C', 'BR-C', false, true)`,
      [BRANCH_A, BRANCH_B, BRANCH_C, TENANT_ID, ACT_ID]
    )
    await pglite.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES
         ($1, $4, $5, 'WH A', 'WH-A', true, true),
         ($2, $4, $6, 'WH B', 'WH-B', false, true),
         ($3, $4, $7, 'WH C', 'WH-C', false, true)`,
      [WH_A, WH_B, WH_C, TENANT_ID, BRANCH_A, BRANCH_B, BRANCH_C]
    )
    await pglite.query(
      `INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $2, 'Supplier Op')`,
      [SUPPLIER_ID, TENANT_ID]
    )

    for (const spec of SINGLE_BRANCH_TABLES) {
      const insA = spec.insertSql(ID_A, BRANCH_A)
      const insB = spec.insertSql(ID_B, BRANCH_B)
      await pglite.query(insA.text, insA.values)
      await pglite.query(insB.text, insB.values)
    }

    await pglite.query(
      `INSERT INTO stock_transfers (id, tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id) VALUES
         ($1, $3, 'ST202600001', $4, $5, $7, $8),
         ($2, $3, 'ST202600002', $5, $6, $8, $9)`,
      [ST_AB, ST_BC, TENANT_ID, WH_A, WH_B, WH_C, BRANCH_A, BRANCH_B, BRANCH_C]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  test.each(['restaurant_bill_parts', 'restaurant_bill_part_lines'])('%s forces restrictive branch checks', async table => {
    const result = await pglite.query(`select c.relrowsecurity, c.relforcerowsecurity, p.polpermissive,
      pg_get_expr(p.polqual,p.polrelid) as predicate, pg_get_expr(p.polwithcheck,p.polrelid) as guard
      from pg_class c join pg_policy p on c.oid=p.polrelid
      where c.relname=$1 and p.polname='branch_scope_policy'`, [table])
    expect(result.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true, polpermissive: false,
      predicate: expect.stringContaining('pospay_branch_scope_ids'), guard: expect.stringContaining('pospay_branch_scope_ids') }])
  })

  test.each(SINGLE_BRANCH_TABLES)(
    '$table: A-scoped selects A only, cannot insert/update B; empty sees nothing; company sees all',
    async (spec) => {
      // A-scoped SELECT sees only ID_A
      const rowsA = await asAppUser(BRANCH_A, (q) =>
        q<{ id: string }>(`SELECT id FROM ${spec.table} ORDER BY id`)
      )
      expect(rowsA.rows.map((r) => r.id)).toEqual([ID_A])

      // A-scoped UPDATE on B row affects 0 rows (hidden by USING)
      const updB = await asAppUser(BRANCH_A, (q) => {
        const u = spec.updateSql(ID_B)
        return q<{ id: string }>(u.text, u.values)
      })
      expect(updB.rows).toEqual([])

      // A-scoped INSERT into Branch B is rejected by WITH CHECK (42501)
      const insBId = 'dddd1111-1111-4111-8111-111111111111'
      await expect(
        asAppUser(BRANCH_A, (q) => {
          const ins = spec.insertSql(insBId, BRANCH_B)
          return q(ins.text, ins.values)
        })
      ).rejects.toMatchObject({ code: '42501' })

      // A-scoped INSERT into Branch A succeeds (then roll back/clean up)
      const insAId = 'eeee1111-1111-4111-8111-111111111111'
      await asAppUser(BRANCH_A, (q) => {
        const ins = spec.insertSql(insAId, BRANCH_A)
        return q(ins.text, ins.values)
      })
      await pglite.query(`DELETE FROM ${spec.table} WHERE id = $1`, [insAId])

      // Empty scope ('') and unset (undefined) see 0 rows
      const rowsEmpty = await asAppUser('', (q) => q<{ id: string }>(`SELECT id FROM ${spec.table}`))
      expect(rowsEmpty.rows).toEqual([])
      const rowsUnset = await asAppUser(undefined, (q) => q<{ id: string }>(`SELECT id FROM ${spec.table}`))
      expect(rowsUnset.rows).toEqual([])

      // Company ('*') sees both A and B
      const rowsCompany = await asAppUser('*', (q) =>
        q<{ id: string }>(`SELECT id FROM ${spec.table} ORDER BY id`)
      )
      expect(rowsCompany.rows.map((r) => r.id)).toEqual([ID_A, ID_B])
    }
  )

  it('stock_transfers: A->B is visible to A and B, hidden from C; A cannot insert or update B->C', async () => {
    const seenByA = await asAppUser(BRANCH_A, (q) =>
      q<{ id: string }>(`SELECT id FROM stock_transfers ORDER BY id`)
    )
    expect(seenByA.rows.map((r) => r.id)).toEqual([ST_AB])

    const seenByB = await asAppUser(BRANCH_B, (q) =>
      q<{ id: string }>(`SELECT id FROM stock_transfers ORDER BY id`)
    )
    expect(seenByB.rows.map((r) => r.id)).toEqual([ST_AB, ST_BC])

    const seenByC = await asAppUser(BRANCH_C, (q) =>
      q<{ id: string }>(`SELECT id FROM stock_transfers ORDER BY id`)
    )
    expect(seenByC.rows.map((r) => r.id)).toEqual([ST_BC])

    const seenByEmpty = await asAppUser('', (q) =>
      q<{ id: string }>(`SELECT id FROM stock_transfers`)
    )
    expect(seenByEmpty.rows).toEqual([])

    const seenByCompany = await asAppUser('*', (q) =>
      q<{ id: string }>(`SELECT id FROM stock_transfers ORDER BY id`)
    )
    expect(seenByCompany.rows.map((r) => r.id)).toEqual([ST_AB, ST_BC])

    // A-scoped cannot update B->C transfer
    const updBC = await asAppUser(BRANCH_A, (q) =>
      q<{ id: string }>(`UPDATE stock_transfers SET notes = 'tamper' WHERE id = $1 RETURNING id`, [ST_BC])
    )
    expect(updBC.rows).toEqual([])

    // A-scoped cannot insert B->C transfer
    await expect(
      asAppUser(BRANCH_A, (q) =>
        q(
          `INSERT INTO stock_transfers (tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id)
           VALUES ($1, 'ST202600099', $2, $3, $4, $5)`,
          [TENANT_ID, WH_B, WH_C, BRANCH_B, BRANCH_C]
        )
      )
    ).rejects.toMatchObject({ code: '42501' })
  })
})
