/** @jest-environment node */

/**
 * Station 1.9a — RLS matrix, policy catalog, and user_scopes constraints (PGlite):
 * 1. RESTRICTIVE branch_scope_policy across the five money tables under app_user
 *    (company '*', scoped csv, empty '', unset, and malformed setting).
 * 2. pg_policies & pg_class catalog verification for the five money tables and user_scopes.
 * 3. user_scopes UNIQUE NULLS NOT DISTINCT and single-target CHECK constraint.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-111111111112'

const USER_A = '22222222-2222-4222-8222-222222222221'
const USER_B = '22222222-2222-4222-8222-222222222222'

const ACT_A1 = '33333333-3333-4333-8333-333333333331'
const ACT_A2 = '33333333-3333-4333-8333-333333333332'
const ACT_B1 = '33333333-3333-4333-8333-333333333333'

const BRANCH_A1 = '44444444-4444-4444-8444-444444444441'
const BRANCH_A2 = '44444444-4444-4444-8444-444444444442'
const BRANCH_A3 = '44444444-4444-4444-8444-444444444443'
const BRANCH_B1 = '44444444-4444-4444-8444-444444444444'

const WH_A1 = '55555555-5555-4555-8555-555555555551'
const WH_A2 = '55555555-5555-4555-8555-555555555552'
const WH_B1 = '55555555-5555-4555-8555-555555555553'

const PROF_A1 = '66666666-6666-4666-8666-666666666661'
const PROF_A2 = '66666666-6666-4666-8666-666666666662'
const PROF_B1 = '66666666-6666-4666-8666-666666666663'

const OPEN_A1 = '77777777-7777-4777-8777-777777777771'
const OPEN_A2 = '77777777-7777-4777-8777-777777777772'
const OPEN_B1 = '77777777-7777-4777-8777-777777777773'
// Unreferenced opening entries for DELETE matrix tests
const OPEN_DEL_A1 = '77777777-7777-4777-8777-777777777781'
const OPEN_DEL_A2 = '77777777-7777-4777-8777-777777777782'

const CLOSE_A1 = '88888888-8888-4888-8888-888888888881'
const CLOSE_A2 = '88888888-8888-4888-8888-888888888882'
const CLOSE_B1 = '88888888-8888-4888-8888-888888888883'

const SALE_A1 = '99999999-9999-4999-8999-999999999991'
const SALE_A2 = '99999999-9999-4999-8999-999999999992'
const SALE_B1 = '99999999-9999-4999-8999-999999999993'
// Unreferenced sales for DELETE matrix tests
const SALE_DEL_A1 = '99999999-9999-4999-8999-999999999981'
const SALE_DEL_A2 = '99999999-9999-4999-8999-999999999982'

const PAY_A1 = 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const PAY_A2 = 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const PAY_B1 = 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa3'

const REF_A1 = 'bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const REF_A2 = 'bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const REF_B1 = 'bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbb3'

const MONEY_TABLES = [
  'sales',
  'payments',
  'refunds',
  'pos_opening_entries',
  'pos_closing_entries',
] as const

type MoneyTable = (typeof MONEY_TABLES)[number]

function extractPgError(err: unknown): { code?: string; constraint?: string; message: string } {
  const e = err as {
    code?: string
    constraint?: string
    message?: string
    cause?: { code?: string; constraint?: string; message?: string }
  }
  return {
    code: e.code ?? e.cause?.code,
    constraint: e.constraint ?? e.cause?.constraint,
    message: e.cause?.message ?? e.message ?? '',
  }
}

/**
 * Runs `fn` inside a transaction as `app_user` with `app.tenant_id` set and
 * `app.branch_ids` either set to `branchIds` or left unset (`undefined`).
 */
async function asAppUser<T>(
  tenantId: string,
  branchIds: string | undefined,
  fn: (query: PGliteType['query']) => Promise<T>
): Promise<T> {
  await pglite.query('BEGIN')
  try {
    await pglite.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId])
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

async function seedMoneyRows() {
  await pglite.query(`DELETE FROM refunds`)
  await pglite.query(`DELETE FROM payments`)
  await pglite.query(`DELETE FROM sales`)
  await pglite.query(`DELETE FROM pos_closing_entries`)
  await pglite.query(`DELETE FROM pos_opening_entries`)

  await pglite.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status, notes)
     VALUES
       ($1, $6, 'POS-20261209-001', $7,  $10, $12, $15, 'open', 'seed-a1'),
       ($2, $6, 'POS-20261209-002', $8,  $10, $13, $16, 'open', 'seed-a2'),
       ($3, $17,'POS-20261209-001', $9,  $11, $14, $18, 'open', 'seed-b1'),
       ($4, $6, 'POS-20261209-003', $7,  $10, $12, $15, 'open', 'del-a1'),
       ($5, $6, 'POS-20261209-004', $8,  $10, $13, $16, 'open', 'del-a2')`,
    [
      OPEN_A1,
      OPEN_A2,
      OPEN_B1,
      OPEN_DEL_A1,
      OPEN_DEL_A2,
      TENANT_A,
      PROF_A1,
      PROF_A2,
      PROF_B1,
      USER_A,
      USER_B,
      WH_A1,
      WH_A2,
      WH_B1,
      BRANCH_A1,
      BRANCH_A2,
      TENANT_B,
      BRANCH_B1,
    ]
  )

  await pglite.query(
    `INSERT INTO pos_closing_entries (id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, branch_id, opening_time, status, notes)
     VALUES
       ($1, $4, 'CLOSE-20261209-001', $5, $8,  $11, $13, NOW(), 'draft', 'seed-a1'),
       ($2, $4, 'CLOSE-20261209-002', $6, $9,  $11, $14, NOW(), 'draft', 'seed-a2'),
       ($3, $15,'CLOSE-20261209-001', $7, $10, $12, $16, NOW(), 'draft', 'seed-b1')`,
    [
      CLOSE_A1,
      CLOSE_A2,
      CLOSE_B1,
      TENANT_A,
      OPEN_A1,
      OPEN_A2,
      OPEN_B1,
      PROF_A1,
      PROF_A2,
      PROF_B1,
      USER_A,
      USER_B,
      BRANCH_A1,
      BRANCH_A2,
      TENANT_B,
      BRANCH_B1,
    ]
  )

  await pglite.query(
    `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, subtotal, total, notes)
     VALUES
       ($1, $6, 'INV-A1', $7,  '10.000', '10.000', 'seed-a1'),
       ($2, $6, 'INV-A2', $8,  '10.000', '10.000', 'seed-a2'),
       ($3, $9, 'INV-B1', $10, '10.000', '10.000', 'seed-b1'),
       ($4, $6, 'INV-DEL-A1', $7, '5.000', '5.000', 'del-a1'),
       ($5, $6, 'INV-DEL-A2', $8, '5.000', '5.000', 'del-a2')`,
    [SALE_A1, SALE_A2, SALE_B1, SALE_DEL_A1, SALE_DEL_A2, TENANT_A, BRANCH_A1, BRANCH_A2, TENANT_B, BRANCH_B1]
  )

  await pglite.query(
    `INSERT INTO payments (id, tenant_id, sale_id, branch_id, amount, method, reference)
     VALUES
       ($1, $4, $5, $8,  '10.000', 'cash', 'seed-a1'),
       ($2, $4, $6, $9,  '10.000', 'cash', 'seed-a2'),
       ($3, $10,$7, $11, '10.000', 'cash', 'seed-b1')`,
    [PAY_A1, PAY_A2, PAY_B1, TENANT_A, SALE_A1, SALE_A2, SALE_B1, BRANCH_A1, BRANCH_A2, TENANT_B, BRANCH_B1]
  )

  await pglite.query(
    `INSERT INTO refunds (id, tenant_id, sale_id, original_sale_id, branch_id, amount, method, reason)
     VALUES
       ($1, $4, $5, $5, $8,  '2.000', 'cash', 'seed-a1'),
       ($2, $4, $6, $6, $9,  '2.000', 'cash', 'seed-a2'),
       ($3, $10,$7, $7, $11, '2.000', 'cash', 'seed-b1')`,
    [REF_A1, REF_A2, REF_B1, TENANT_A, SALE_A1, SALE_A2, SALE_B1, BRANCH_A1, BRANCH_A2, TENANT_B, BRANCH_B1]
  )
}

function tableIds(table: MoneyTable): {
  a1: string
  a2: string
  b1: string
  delA1: string
  delA2: string
  noteCol: string
} {
  switch (table) {
    case 'sales':
      return { a1: SALE_A1, a2: SALE_A2, b1: SALE_B1, delA1: SALE_DEL_A1, delA2: SALE_DEL_A2, noteCol: 'notes' }
    case 'payments':
      return { a1: PAY_A1, a2: PAY_A2, b1: PAY_B1, delA1: PAY_A1, delA2: PAY_A2, noteCol: 'reference' }
    case 'refunds':
      return { a1: REF_A1, a2: REF_A2, b1: REF_B1, delA1: REF_A1, delA2: REF_A2, noteCol: 'reason' }
    case 'pos_opening_entries':
      return { a1: OPEN_A1, a2: OPEN_A2, b1: OPEN_B1, delA1: OPEN_DEL_A1, delA2: OPEN_DEL_A2, noteCol: 'notes' }
    case 'pos_closing_entries':
      return { a1: CLOSE_A1, a2: CLOSE_A2, b1: CLOSE_B1, delA1: CLOSE_A1, delA2: CLOSE_A2, noteCol: 'notes' }
  }
}

async function insertForBranch(
  query: PGliteType['query'],
  table: MoneyTable,
  tenantId: string,
  branchId: string,
  _suffix: string
) {
  const newId = crypto.randomUUID()
  const shortTag = newId.slice(0, 8)
  if (table === 'sales') {
    await query(
      `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, subtotal, total, notes)
       VALUES ($1, $2, $3, $4, '1.000', '1.000', 'inserted')`,
      [newId, tenantId, `INV-${shortTag}`, branchId]
    )
    return newId
  }
  if (table === 'payments') {
    const saleId = branchId === BRANCH_A1 ? SALE_A1 : SALE_A2
    await query(
      `INSERT INTO payments (id, tenant_id, sale_id, branch_id, amount, method, reference)
       VALUES ($1, $2, $3, $4, '1.000', 'cash', $5)`,
      [newId, tenantId, saleId, branchId, `pay-${shortTag}`]
    )
    return newId
  }
  if (table === 'refunds') {
    const saleId = branchId === BRANCH_A1 ? SALE_A1 : SALE_A2
    await query(
      `INSERT INTO refunds (id, tenant_id, sale_id, original_sale_id, branch_id, amount, method, reason)
       VALUES ($1, $2, $3, $3, $4, '1.000', 'cash', $5)`,
      [newId, tenantId, saleId, branchId, `ref-${shortTag}`]
    )
    return newId
  }
  if (table === 'pos_opening_entries') {
    const profId = branchId === BRANCH_A1 ? PROF_A1 : PROF_A2
    const whId = branchId === BRANCH_A1 ? WH_A1 : WH_A2
    await query(
      `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
      [newId, tenantId, `POS-${shortTag}`, profId, USER_A, whId, branchId]
    )
    return newId
  }
  const openId = branchId === BRANCH_A1 ? OPEN_A1 : OPEN_A2
  const profId = branchId === BRANCH_A1 ? PROF_A1 : PROF_A2
  await query(
    `INSERT INTO pos_closing_entries (id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, branch_id, opening_time, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'draft')`,
    [newId, tenantId, `CLS-${shortTag}`, openId, profId, USER_A, branchId]
  )
  return newId
}

describe('Station 1.9a: branch scope RLS matrix, catalog policies, and user_scopes constraints (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The policy catalog of this suite is the one of the journaled migrations
    // (0148, 0150, 0158, 0166, 0169, 0171 and 0172), which the replay applies like any other migration.
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Tenant A', 'scope-rls-a', 'a@example.com', 'retail'),
              ($2, 'Tenant B', 'scope-rls-b', 'b@example.com', 'retail')`,
      [TENANT_A, TENANT_B]
    )

    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES ($1, $3, 'a@example.com', 'hash', 'User A', 'manager'),
              ($2, $4, 'b@example.com', 'hash', 'User B', 'manager')`,
      [USER_A, USER_B, TENANT_A, TENANT_B]
    )

    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $4, 'Retail A1', 'retail', true, true),
              ($2, $4, 'Auto A2', 'auto_service', false, true),
              ($3, $5, 'Retail B1', 'retail', true, true)`,
      [ACT_A1, ACT_A2, ACT_B1, TENANT_A, TENANT_B]
    )

    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $5, $7, 'Branch A1', 'BR-A1', true, true),
              ($2, $5, $7, 'Branch A2', 'BR-A2', false, true),
              ($3, $5, $8, 'Branch A3', 'BR-A3', false, true),
              ($4, $6, $9, 'Branch B1', 'BR-B1', true, true)`,
      [BRANCH_A1, BRANCH_A2, BRANCH_A3, BRANCH_B1, TENANT_A, TENANT_B, ACT_A1, ACT_A2, ACT_B1]
    )

    await pglite.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
       VALUES ($1, $4, $6, 'WH A1', 'WH-A1', true, true),
              ($2, $4, $7, 'WH A2', 'WH-A2', false, true),
              ($3, $5, $8, 'WH B1', 'WH-B1', true, true)`,
      [WH_A1, WH_A2, WH_B1, TENANT_A, TENANT_B, BRANCH_A1, BRANCH_A2, BRANCH_B1]
    )

    await pglite.query(
      `INSERT INTO pos_profiles (id, tenant_id, branch_id, name, code, warehouse_id, status, is_default)
       VALUES ($1, $4, $6, 'Prof A1', 'P-A1', $9,  'active', true),
              ($2, $4, $7, 'Prof A2', 'P-A2', $10, 'active', false),
              ($3, $5, $8, 'Prof B1', 'P-B1', $11, 'active', true)`,
      [PROF_A1, PROF_A2, PROF_B1, TENANT_A, TENANT_B, BRANCH_A1, BRANCH_A2, BRANCH_B1, WH_A1, WH_A2, WH_B1]
    )
  }, 240_000)

  beforeEach(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    await seedMoneyRows()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 1. RLS MATRIX ====================

  describe('1. RLS matrix as app_user across the five money tables', () => {
    test.each(MONEY_TABLES)(
      "%s: company scope ('*') sees and writes all branches of the tenant",
      async (table) => {
        const ids = tableIds(table)

        await asAppUser(TENANT_A, '*', async (q) => {
          const visible = await q<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)
          const visibleIds = visible.rows.map((r) => r.id)
          expect(visibleIds).toContain(ids.a1)
          expect(visibleIds).toContain(ids.a2)
          expect(visibleIds).not.toContain(ids.b1)

          const insertedA1 = await insertForBranch(q, table, TENANT_A, BRANCH_A1, `star-a1-${table}`)
          const insertedA2 = await insertForBranch(q, table, TENANT_A, BRANCH_A2, `star-a2-${table}`)

          const upd = await q<{ id: string }>(
            `UPDATE ${table} SET ${ids.noteCol} = 'updated-star' WHERE id IN ($1, $2) RETURNING id`,
            [ids.a1, ids.a2]
          )
          expect(upd.rows.map((r) => r.id).sort()).toEqual([ids.a1, ids.a2].sort())

          const del = await q<{ id: string }>(
            `DELETE FROM ${table} WHERE id IN ($1, $2) RETURNING id`,
            [insertedA1, insertedA2]
          )
          expect(del.rows).toHaveLength(2)
        })
      }
    )

    test.each(MONEY_TABLES)(
      '%s: scoped csv sees and writes only its branches; other-branch insert fails and update/delete affect 0 rows',
      async (table) => {
        const ids = tableIds(table)
        const scopedCsv = `${BRANCH_A1},${BRANCH_A3}`

        await asAppUser(TENANT_A, scopedCsv, async (q) => {
          const visible = await q<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)
          const visibleIds = visible.rows.map((r) => r.id)
          expect(visibleIds).toContain(ids.a1)
          expect(visibleIds).not.toContain(ids.a2)
          expect(visibleIds).not.toContain(ids.b1)

          // Writing to an in-scope branch succeeds
          const insertedA1 = await insertForBranch(q, table, TENANT_A, BRANCH_A1, `csv-a1-${table}`)
          expect(insertedA1).toBeTruthy()

          const updInScope = await q<{ id: string }>(
            `UPDATE ${table} SET ${ids.noteCol} = 'updated-in-scope' WHERE id = $1 RETURNING id`,
            [ids.a1]
          )
          expect(updInScope.rows).toEqual([{ id: ids.a1 }])

          // Update of out-of-scope row affects 0 rows
          const updOutOfScope = await q<{ id: string }>(
            `UPDATE ${table} SET ${ids.noteCol} = 'hijacked' WHERE id = $1 RETURNING id`,
            [ids.a2]
          )
          expect(updOutOfScope.rows).toEqual([])

          // Delete of out-of-scope row affects 0 rows
          const delOutOfScope = await q<{ id: string }>(
            `DELETE FROM ${table} WHERE id = $1 RETURNING id`,
            [ids.delA2]
          )
          expect(delOutOfScope.rows).toEqual([])

          // Delete of an unreferenced in-scope row succeeds
          const delInScope = await q<{ id: string }>(
            `DELETE FROM ${table} WHERE id = $1 RETURNING id`,
            [ids.delA1]
          )
          expect(delInScope.rows).toEqual([{ id: ids.delA1 }])
        })

        // Insert into out-of-scope branch fails with RLS WITH CHECK (42501)
        let insertErr: unknown
        try {
          await asAppUser(TENANT_A, scopedCsv, async (q) => {
            await insertForBranch(q, table, TENANT_A, BRANCH_A2, `csv-a2-fail-${table}`)
          })
        } catch (e) {
          insertErr = e
        }
        const pgErr = extractPgError(insertErr)
        expect(pgErr.code).toBe('42501')
        expect(pgErr.message).toMatch(/row-level security/i)

        // Verify out-of-scope row in Branch A2 is completely intact
        const stillThere = await pglite.query<{ id: string; note: string | null }>(
          `SELECT id, ${ids.noteCol} AS note FROM ${table} WHERE id = $1`,
          [ids.delA2]
        )
        expect(stillThere.rows).toHaveLength(1)
        const intactA2 = await pglite.query<{ note: string | null }>(
          `SELECT ${ids.noteCol} AS note FROM ${table} WHERE id = $1`,
          [ids.a2]
        )
        expect(intactA2.rows[0].note).toBe('seed-a2')
      }
    )

    test.each(MONEY_TABLES)(
      "%s: empty app.branch_ids ('') sees nothing, cannot insert, and updates/deletes 0 rows",
      async (table) => {
        const ids = tableIds(table)

        await asAppUser(TENANT_A, '', async (q) => {
          const visible = await q(`SELECT id FROM ${table}`)
          expect(visible.rows).toEqual([])

          const upd = await q(
            `UPDATE ${table} SET ${ids.noteCol} = 'hijacked' WHERE id = $1 RETURNING id`,
            [ids.a1]
          )
          expect(upd.rows).toEqual([])

          const del = await q(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [ids.delA1])
          expect(del.rows).toEqual([])
        })

        let insertErr: unknown
        try {
          await asAppUser(TENANT_A, '', async (q) => {
            await insertForBranch(q, table, TENANT_A, BRANCH_A1, `empty-fail-${table}`)
          })
        } catch (e) {
          insertErr = e
        }
        const pgErr = extractPgError(insertErr)
        expect(pgErr.code).toBe('42501')
      }
    )

    test.each(MONEY_TABLES)(
      '%s: unset app.branch_ids fails closed (sees nothing, cannot insert, updates/deletes 0 rows)',
      async (table) => {
        const ids = tableIds(table)

        await asAppUser(TENANT_A, undefined, async (q) => {
          const visible = await q(`SELECT id FROM ${table}`)
          expect(visible.rows).toEqual([])

          const upd = await q(
            `UPDATE ${table} SET ${ids.noteCol} = 'hijacked' WHERE id = $1 RETURNING id`,
            [ids.a1]
          )
          expect(upd.rows).toEqual([])

          const del = await q(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [ids.delA1])
          expect(del.rows).toEqual([])
        })

        let insertErr: unknown
        try {
          await asAppUser(TENANT_A, undefined, async (q) => {
            await insertForBranch(q, table, TENANT_A, BRANCH_A1, `unset-fail-${table}`)
          })
        } catch (e) {
          insertErr = e
        }
        const pgErr = extractPgError(insertErr)
        expect(pgErr.code).toBe('42501')
      }
    )

    it('malformed app.branch_ids raises a cast error instead of allowing rows', async () => {
      let err: unknown
      try {
        await asAppUser(TENANT_A, 'not-a-uuid', async (q) => {
          await q('SELECT id FROM sales')
        })
      } catch (e) {
        err = e
      }
      const pgErr = extractPgError(err)
      expect(pgErr.code).toBe('22P02')
    })
  })

  // ==================== 2. POLICY CATALOG ====================

  describe('2. Policy catalog (pg_policies & pg_class)', () => {
    it('has branch_scope_policy as RESTRICTIVE FOR ALL TO app_user on exactly the 46 branch-RLS tables (0148 + 0150 + 0158 + 0166 + 0171 + 0172 + 0173 + 0175 + 0180 + 0187 + 0188 + 0190 + 0191 + 0192 + 0194 + 0196; pos_offline_credit_allocations and pos_offline_credit_decisions share one line)', async () => {
      const res = await pglite.query<{
        tablename: string
        policyname: string
        permissive: string
        cmd: string
        roles: string[]
      }>(
        `SELECT tablename, policyname, permissive, cmd, roles::text[] AS roles
         FROM pg_policies
         WHERE schemaname = 'public'
           AND policyname = 'branch_scope_policy'
         ORDER BY tablename`
      )

      expect(res.rows.map((r) => r.tablename)).toEqual([
        'appointments',
        'customer_order_operations',
        'customer_source_reviews',
        'day_end_sessions',
        'held_sales',
        'kitchen_station_assignments',
        'kitchen_station_portions',
        'kitchen_stations',
        'mobile_management_results',
        'mobile_operations',
        'mobile_print_destinations',
        'mobile_print_jobs',
        'payments',
        'pos_closing_entries',
        'pos_offline_action_events',
        'pos_offline_actions',
        'pos_offline_challenges',
        'pos_offline_credentials',
        'pos_offline_credit_allocations', 'pos_offline_credit_decisions',
        'pos_offline_devices',
        'pos_offline_grants',
        'pos_offline_policy_receipts',
        'pos_offline_reviews',
        'pos_opening_entries',
        // Migration 0180 (pos payment attempts): the attempt of a terminal is
        // branch-stamped and carries the restrictive branch policy too.
        'pos_payment_attempts',
        'purchase_orders',
        'purchases',
        'refunds',
        'restaurant_bill_part_lines',
        'restaurant_bill_parts',
        'restaurant_customer_collection_items',
        'restaurant_customer_collections',
        'restaurant_customer_display_policies',
        'restaurant_customer_display_readiness',
        'restaurant_customer_displays',
        'restaurant_delivery_areas',
        'restaurant_delivery_calendar_exceptions',
        'restaurant_delivery_platform_branches',
        'restaurant_delivery_policies',
        'restaurant_order_item_voids',
        'restaurant_orders',
        'restaurant_platform_financial_lines',
        'restaurant_platform_financials',
        'sales',
        'salon_commission_entries',
        'stock_transfers',
        'work_orders',
      ])

      for (const row of res.rows) {
        expect(row.policyname).toBe('branch_scope_policy')
        expect(row.permissive).toBe('RESTRICTIVE')
        expect(row.cmd).toBe('ALL')
        expect(row.roles).toEqual(['app_user'])
      }
    })

    it('enables and forces RLS on user_scopes and declares tenant_isolation_policy for app_user', async () => {
      const classRes = await pglite.query<{
        relname: string
        relrowsecurity: boolean
        relforcerowsecurity: boolean
      }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'user_scopes'`
      )
      expect(classRes.rows).toEqual([
        { relname: 'user_scopes', relrowsecurity: true, relforcerowsecurity: true },
      ])

      const policyRes = await pglite.query<{
        policyname: string
        permissive: string
        cmd: string
        roles: string[]
      }>(
        `SELECT policyname, permissive, cmd, roles::text[] AS roles
         FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'user_scopes'`
      )
      expect(policyRes.rows).toEqual([
        {
          policyname: 'tenant_isolation_policy',
          permissive: 'PERMISSIVE',
          cmd: 'ALL',
          roles: ['app_user'],
        },
      ])

      const privRes = await pglite.query<{ priv: string; granted: boolean }>(
        `SELECT p.priv, has_table_privilege('app_user', 'public.user_scopes', p.priv) AS granted
         FROM (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('TRIGGER')) AS p(priv)`
      )
      expect(Object.fromEntries(privRes.rows.map((r) => [r.priv, r.granted]))).toEqual({
        SELECT: true,
        INSERT: true,
        UPDATE: true,
        DELETE: true,
        TRUNCATE: false,
        TRIGGER: false,
      })
    })
  })

  // ==================== 4. USER_SCOPES CONSTRAINTS ====================

  describe('4. user_scopes UNIQUE NULLS NOT DISTINCT and target check', () => {
    beforeEach(async () => {
      await pglite.query(`DELETE FROM user_scopes`)
    })

    it('rejects duplicate activity grant when branch_id is NULL (UNIQUE NULLS NOT DISTINCT)', async () => {
      await pglite.query(
        `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
         VALUES ($1, $2, $3, NULL)`,
        [TENANT_A, USER_A, ACT_A1]
      )

      let dupErr: unknown
      try {
        await pglite.query(
          `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
           VALUES ($1, $2, $3, NULL)`,
          [TENANT_A, USER_A, ACT_A1]
        )
      } catch (e) {
        dupErr = e
      }

      const pgErr = extractPgError(dupErr)
      expect(pgErr.code).toBe('23505')
      expect(pgErr.constraint).toBe('user_scopes_tenant_id_user_id_activity_id_branch_id_key')
    })

    it('rejects duplicate branch grant when activity_id is NULL', async () => {
      await pglite.query(
        `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
         VALUES ($1, $2, NULL, $3)`,
        [TENANT_A, USER_A, BRANCH_A1]
      )

      let dupErr: unknown
      try {
        await pglite.query(
          `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
           VALUES ($1, $2, NULL, $3)`,
          [TENANT_A, USER_A, BRANCH_A1]
        )
      } catch (e) {
        dupErr = e
      }

      const pgErr = extractPgError(dupErr)
      expect(pgErr.code).toBe('23505')
      expect(pgErr.constraint).toBe('user_scopes_tenant_id_user_id_activity_id_branch_id_key')
    })

    it('allows activity grant and branch grant together for the same user, and rejects both-null or both-set', async () => {
      await pglite.query(
        `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
         VALUES ($1, $2, $3, NULL), ($1, $2, NULL, $4)`,
        [TENANT_A, USER_A, ACT_A1, BRANCH_A3]
      )

      let bothNullErr: unknown
      try {
        await pglite.query(
          `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
           VALUES ($1, $2, NULL, NULL)`,
          [TENANT_A, USER_A]
        )
      } catch (e) {
        bothNullErr = e
      }
      expect(extractPgError(bothNullErr).code).toBe('23514')

      let bothSetErr: unknown
      try {
        await pglite.query(
          `INSERT INTO user_scopes (tenant_id, user_id, activity_id, branch_id)
           VALUES ($1, $2, $3, $4)`,
          [TENANT_A, USER_A, ACT_A2, BRANCH_A2]
        )
      } catch (e) {
        bothSetErr = e
      }
      expect(extractPgError(bothSetErr).code).toBe('23514')
    })
  })
})
