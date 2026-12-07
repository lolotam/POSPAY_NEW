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
const MIGRATION_TAG = '0143_branch_operations'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-22222222222b'

const ACT_A = 'a0000000-0000-4000-8000-000000000001'
const ACT_B = 'b0000000-0000-4000-8000-000000000001'
const BR_A = 'a1000000-0000-4000-8000-000000000001'
const BR_B = 'b1000000-0000-4000-8000-000000000001'

const USER_A = 'a2000000-0000-4000-8000-000000000001'
const WH_A1 = 'a3000000-0000-4000-8000-000000000001'
const WH_A2 = 'a3000000-0000-4000-8000-000000000002'
const PROF_A = 'a4000000-0000-4000-8000-000000000001'
const ITEM_A = 'a5000000-0000-4000-8000-000000000001'
const SUP_A = 'a6000000-0000-4000-8000-000000000001'

const OPEN_A = 'a7000000-0000-4000-8000-000000000001'
const CLOSE_A = 'a7100000-0000-4000-8000-000000000001'
const SALE_ORIG_A = 'a8000000-0000-4000-8000-000000000001'
const SALE_RET_A = 'a8000000-0000-4000-8000-000000000002'
const HELD_A = 'a8100000-0000-4000-8000-000000000001'
const PAY_A = 'a8200000-0000-4000-8000-000000000001'
const REFUND_A = 'a8300000-0000-4000-8000-000000000001'
const MOV_A = 'a9000000-0000-4000-8000-000000000001'
const PO_A = 'aa000000-0000-4000-8000-000000000001'
const PURCH_A = 'ab000000-0000-4000-8000-000000000001'
const WO_A = 'ac000000-0000-4000-8000-000000000001'
const REST_A = 'ad000000-0000-4000-8000-000000000001'
const APPT_A = 'ae000000-0000-4000-8000-000000000001'
const DAYEND_A = 'af000000-0000-4000-8000-000000000001'
const XFER_A = 'af100000-0000-4000-8000-000000000001'

const EXPECTED_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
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

const EXPECTED_UNIQUE_KEYS: ReadonlyArray<{
  table: string
  name: string
  columns: string[]
}> = [
  { table: 'sales', name: 'sales_tenant_id_id_key', columns: ['tenant_id', 'id'] },
  { table: 'sales', name: 'sales_tenant_id_branch_id_id_key', columns: ['tenant_id', 'branch_id', 'id'] },
  {
    table: 'pos_opening_entries',
    name: 'pos_opening_entries_tenant_id_branch_id_id_key',
    columns: ['tenant_id', 'branch_id', 'id'],
  },
]

const EXPECTED_INDEXES: ReadonlyArray<{
  table: string
  name: string
  columns: string[]
}> = [
  { table: 'sales', name: 'idx_sales_tenant_branch_created', columns: ['tenant_id', 'branch_id', 'created_at'] },
  {
    table: 'stock_movements',
    name: 'idx_stock_movements_tenant_branch_created',
    columns: ['tenant_id', 'branch_id', 'created_at'],
  },
  {
    table: 'payments',
    name: 'idx_payments_tenant_branch_created',
    columns: ['tenant_id', 'branch_id', 'created_at'],
  },
  {
    table: 'stock_transfers',
    name: 'idx_stock_transfers_tenant_from_branch_created',
    columns: ['tenant_id', 'from_branch_id', 'created_at'],
  },
  {
    table: 'stock_transfers',
    name: 'idx_stock_transfers_tenant_to_branch_created',
    columns: ['tenant_id', 'to_branch_id', 'created_at'],
  },
]

const EXPECTED_FKS: ReadonlyArray<{
  table: string
  column: string
  constraintName: string
}> = [
  {
    table: 'pos_opening_entries',
    column: 'branch_id',
    constraintName: 'pos_opening_entries_branch_id_branches_tenant_id_id_fk',
  },
  {
    table: 'pos_closing_entries',
    column: 'branch_id',
    constraintName: 'pos_closing_entries_branch_id_branches_tenant_id_id_fk',
  },
  { table: 'sales', column: 'branch_id', constraintName: 'sales_branch_id_branches_tenant_id_id_fk' },
  {
    table: 'sales',
    column: 'original_branch_id',
    constraintName: 'sales_original_branch_id_branches_tenant_id_id_fk',
  },
  { table: 'held_sales', column: 'branch_id', constraintName: 'held_sales_branch_id_branches_tenant_id_id_fk' },
  { table: 'payments', column: 'branch_id', constraintName: 'payments_branch_id_branches_tenant_id_id_fk' },
  { table: 'refunds', column: 'branch_id', constraintName: 'refunds_branch_id_branches_tenant_id_id_fk' },
  {
    table: 'stock_movements',
    column: 'branch_id',
    constraintName: 'stock_movements_branch_id_branches_tenant_id_id_fk',
  },
  {
    table: 'purchase_orders',
    column: 'branch_id',
    constraintName: 'purchase_orders_branch_id_branches_tenant_id_id_fk',
  },
  { table: 'purchases', column: 'branch_id', constraintName: 'purchases_branch_id_branches_tenant_id_id_fk' },
  { table: 'work_orders', column: 'branch_id', constraintName: 'work_orders_branch_id_branches_tenant_id_id_fk' },
  {
    table: 'restaurant_orders',
    column: 'branch_id',
    constraintName: 'restaurant_orders_branch_id_branches_tenant_id_id_fk',
  },
  { table: 'appointments', column: 'branch_id', constraintName: 'appointments_branch_id_branches_tenant_id_id_fk' },
  {
    table: 'day_end_sessions',
    column: 'branch_id',
    constraintName: 'day_end_sessions_branch_id_branches_tenant_id_id_fk',
  },
  {
    table: 'stock_transfers',
    column: 'from_branch_id',
    constraintName: 'stock_transfers_from_branch_id_branches_tenant_id_id_fk',
  },
  {
    table: 'stock_transfers',
    column: 'to_branch_id',
    constraintName: 'stock_transfers_to_branch_id_branches_tenant_id_id_fk',
  },
]

const EXPECTED_CONTRACT_FKS: ReadonlyArray<{
  table: string
  name: string
  columns: string[]
}> = [
  {
    table: 'payments',
    name: 'payments_tenant_id_branch_id_sale_id_fkey',
    columns: ['tenant_id', 'branch_id', 'sale_id'],
  },
  {
    table: 'refunds',
    name: 'refunds_tenant_id_branch_id_sale_id_fkey',
    columns: ['tenant_id', 'branch_id', 'sale_id'],
  },
  {
    table: 'pos_closing_entries',
    name: 'pos_closing_entries_tenant_id_branch_id_opening_entry_id_fkey',
    columns: ['tenant_id', 'branch_id', 'opening_entry_id'],
  },
  {
    table: 'sales',
    name: 'sales_tenant_id_branch_id_pos_opening_entry_id_fkey',
    columns: ['tenant_id', 'branch_id', 'pos_opening_entry_id'],
  },
  {
    table: 'held_sales',
    name: 'held_sales_tenant_id_branch_id_pos_opening_entry_id_fkey',
    columns: ['tenant_id', 'branch_id', 'pos_opening_entry_id'],
  },
  {
    table: 'sales',
    name: 'sales_tenant_id_original_branch_id_return_against_fkey',
    columns: ['tenant_id', 'original_branch_id', 'return_against'],
  },
  {
    table: 'refunds',
    name: 'refunds_tenant_id_original_sale_id_fkey',
    columns: ['tenant_id', 'original_sale_id'],
  },
  {
    table: 'sales',
    name: 'sales_tenant_id_return_against_fkey',
    columns: ['tenant_id', 'return_against'],
  },
]

const EXPECTED_CHECKS: ReadonlyArray<{ table: string; name: string }> = [
  { table: 'sales', name: 'sales_origin_branch_and_return_together_check' },
]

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

async function createDbAt0142(): Promise<PGliteType> {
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

async function seedPre0143Data(pglite: PGliteType): Promise<void> {
  await pglite.query(
    `INSERT INTO tenants (id, name, slug, email, business_type)
     VALUES ($1, 'Alpha Corp', 'mig-0143-a', 'a@example.com', 'retail'),
            ($2, 'Beta Corp', 'mig-0143-b', 'b@example.com', 'retail')`,
    [TENANT_A, TENANT_B]
  )
  await pglite.query(
    `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
     VALUES ($1, $3, 'retail', 'retail', true, true),
            ($2, $4, 'retail', 'retail', true, true)`,
    [ACT_A, ACT_B, TENANT_A, TENANT_B]
  )
  await pglite.query(
    `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
     VALUES ($1, $3, $5, 'Alpha Main', 'MAIN', true, true),
            ($2, $4, $6, 'Beta Main', 'MAIN', true, true)`,
    [BR_A, BR_B, TENANT_A, TENANT_B, ACT_A, ACT_B]
  )
  await pglite.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name)
     VALUES ($1, $2, 'cashier@example.com', 'hash', 'Cashier A')`,
    [USER_A, TENANT_A]
  )
  await pglite.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, branch_id)
     VALUES ($1, $3, 'WH1', 'WH1', $4),
            ($2, $3, 'WH2', 'WH2', $4)`,
    [WH_A1, WH_A2, TENANT_A, BR_A]
  )
  await pglite.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id)
     VALUES ($1, $2, 'Reg 1', 'POS1', $3, $4)`,
    [PROF_A, TENANT_A, WH_A1, BR_A]
  )
  await pglite.query(
    `INSERT INTO items (id, tenant_id, name) VALUES ($1, $2, 'Widget')`,
    [ITEM_A, TENANT_A]
  )
  await pglite.query(
    `INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $2, 'Acme Supply')`,
    [SUP_A, TENANT_A]
  )

  // Operational rows seeded BEFORE 0143
  await pglite.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, status)
     VALUES ($1, $2, 'OPEN-1', $3, $4, $5, 'closed')`,
    [OPEN_A, TENANT_A, PROF_A, USER_A, WH_A1]
  )
  await pglite.query(
    `INSERT INTO pos_closing_entries (id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time)
     VALUES ($1, $2, 'CLOSE-1', $3, $4, $5, now())`,
    [CLOSE_A, TENANT_A, OPEN_A, PROF_A, USER_A]
  )
  await pglite.query(
    `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, subtotal, total, status)
     VALUES ($1, $3, 'INV-1', $4, $5, '100.000', '100.000', 'completed'),
            ($2, $3, 'RET-1', $4, $5, '-50.000', '-50.000', 'completed')`,
    [SALE_ORIG_A, SALE_RET_A, TENANT_A, WH_A1, OPEN_A]
  )
  await pglite.query(
    `UPDATE sales SET is_return = true, return_against = $1 WHERE id = $2`,
    [SALE_ORIG_A, SALE_RET_A]
  )
  await pglite.query(
    `INSERT INTO held_sales (id, tenant_id, hold_number, warehouse_id, cart_items, subtotal)
     VALUES ($1, $2, 'HOLD-1', $3, '[]'::jsonb, '25.000')`,
    [HELD_A, TENANT_A, WH_A1]
  )
  await pglite.query(
    `INSERT INTO payments (id, tenant_id, sale_id, amount, method)
     VALUES ($1, $2, $3, '100.000', 'cash')`,
    [PAY_A, TENANT_A, SALE_ORIG_A]
  )
  await pglite.query(
    `INSERT INTO refunds (id, tenant_id, sale_id, original_sale_id, amount, method)
     VALUES ($1, $2, $3, $4, '50.000', 'cash')`,
    [REFUND_A, TENANT_A, SALE_RET_A, SALE_ORIG_A]
  )
  await pglite.query(
    `INSERT INTO stock_movements (id, tenant_id, warehouse_id, item_id, type, quantity)
     VALUES ($1, $2, $3, $4, 'in', '10.000')`,
    [MOV_A, TENANT_A, WH_A1, ITEM_A]
  )
  await pglite.query(
    `INSERT INTO purchase_orders (id, tenant_id, order_no, supplier_id, warehouse_id, total)
     VALUES ($1, $2, 'PO-1', $3, $4, '200.000')`,
    [PO_A, TENANT_A, SUP_A, WH_A1]
  )
  await pglite.query(
    `INSERT INTO purchases (id, tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, total)
     VALUES ($1, $2, 'PUR-1', $3, $4, $5, '200.000')`,
    [PURCH_A, TENANT_A, PO_A, SUP_A, WH_A1]
  )
  await pglite.query(
    `INSERT INTO work_orders (id, tenant_id, order_no, warehouse_id, total)
     VALUES ($1, $2, 'WO-1', $3, '150.000')`,
    [WO_A, TENANT_A, WH_A1]
  )
  await pglite.query(
    `INSERT INTO restaurant_orders (id, tenant_id, order_no, sale_id, total)
     VALUES ($1, $2, 'RO-1', $3, '45.000')`,
    [REST_A, TENANT_A, SALE_ORIG_A]
  )
  await pglite.query(
    `INSERT INTO appointments (id, tenant_id, scheduled_date, scheduled_time, work_order_id)
     VALUES ($1, $2, '2026-12-01', '10:00:00', $3)`,
    [APPT_A, TENANT_A, WO_A]
  )
  await pglite.query(
    `INSERT INTO day_end_sessions (id, tenant_id, session_date, opening_cash)
     VALUES ($1, $2, '2026-12-01', '500.000')`,
    [DAYEND_A, TENANT_A]
  )
  await pglite.query(
    `INSERT INTO stock_transfers (id, tenant_id, transfer_no, from_warehouse_id, to_warehouse_id)
     VALUES ($1, $2, 'XFER-1', $3, $4)`,
    [XFER_A, TENANT_A, WH_A1, WH_A2]
  )
}

describe('migration 0143: operational branch stamps, keys, indexes, FKs, and the NOT NULL contract (PGlite)', () => {
  it('installs cleanly from an empty database through 0143 with the NOT NULL contract, unique keys, indexes, and <= 63-char constraints', async () => {
    const freshDb = await createMigratedPglite()
    try {
      // 1. All 17 new columns exist and are uuid.
      const colRes = await freshDb.query<{
        table_name: string
        column_name: string
        data_type: string
        is_nullable: string
      }>(
        `SELECT table_name, column_name, data_type, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND (table_name, column_name) IN (${EXPECTED_COLUMNS.map(
             (_, idx) => `($${idx * 2 + 1}, $${idx * 2 + 2})`
           ).join(', ')})
         ORDER BY table_name, column_name`,
        EXPECTED_COLUMNS.flatMap((c) => [c.table, c.column])
      )
      expect(colRes.rows).toHaveLength(EXPECTED_COLUMNS.length)
      // The contract step of 0143 makes every required stamp NOT NULL. Only the
      // optional parents stay nullable (MATCH SIMPLE allows a NULL parent).
      const optionalParents = new Set([
        'sales.original_branch_id',
        'held_sales.pos_opening_entry_id',
      ])
      for (const row of colRes.rows) {
        expect(row.data_type).toBe('uuid')
        const key = `${row.table_name}.${row.column_name}`
        expect(row.is_nullable).toBe(optionalParents.has(key) ? 'YES' : 'NO')
      }

      // 2. Unique keys exist with exact column ordering.
      for (const uk of EXPECTED_UNIQUE_KEYS) {
        const ukRes = await freshDb.query<{
          conname: string
          cols: string[]
        }>(
          `SELECT c.conname,
                  array_agg(a.attname ORDER BY ord.pos)::text[] AS cols
           FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid
           JOIN pg_namespace n ON n.oid = t.relnamespace
           JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS ord(attnum, pos) ON true
           JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum
           WHERE n.nspname = 'public'
             AND t.relname = $1
             AND c.conname = $2
             AND c.contype = 'u'
           GROUP BY c.conname`,
          [uk.table, uk.name]
        )
        expect(ukRes.rows).toEqual([{ conname: uk.name, cols: uk.columns }])
      }

      // 3. Read-path B-tree indexes exist with exact column ordering.
      for (const idx of EXPECTED_INDEXES) {
        const idxRes = await freshDb.query<{
          indexname: string
          amname: string
          cols: string[]
        }>(
          `SELECT ci.relname AS indexname,
                  am.amname AS amname,
                  array_agg(a.attname ORDER BY ord.pos)::text[] AS cols
           FROM pg_index i
           JOIN pg_class ct ON ct.oid = i.indrelid
           JOIN pg_namespace n ON n.oid = ct.relnamespace
           JOIN pg_class ci ON ci.oid = i.indexrelid
           JOIN pg_am am ON am.oid = ci.relam
           JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS ord(attnum, pos) ON true
           JOIN pg_attribute a ON a.attrelid = ct.oid AND a.attnum = ord.attnum
           WHERE n.nspname = 'public'
             AND ct.relname = $1
             AND ci.relname = $2
           GROUP BY ci.relname, am.amname`,
          [idx.table, idx.name]
        )
        expect(idxRes.rows).toEqual([{ indexname: idx.name, amname: 'btree', cols: idx.columns }])
      }

      // 4. Every new constraint matches its exact non-truncated name and is <= 63 chars,
      // and no constraint on any touched table exceeds 63 chars.
      const expectedConstraintNames = [
        ...EXPECTED_UNIQUE_KEYS.map((u) => u.name),
        ...EXPECTED_FKS.map((f) => f.constraintName),
      ]
      const touchedTables = Array.from(new Set(EXPECTED_COLUMNS.map((c) => c.table)))
      const conRes = await freshDb.query<{
        conname: string
        len: number
      }>(
        `SELECT c.conname, char_length(c.conname)::int AS len
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = 'public'
           AND t.relname = ANY($1::text[])`,
        [touchedTables]
      )
      const presentNames = new Set(conRes.rows.map((r) => r.conname))
      for (const name of expectedConstraintNames) {
        expect(name.length).toBeLessThanOrEqual(63)
        expect(presentNames.has(name)).toBe(true)
      }
      for (const row of conRes.rows) {
        expect(row.len).toBeLessThanOrEqual(63)
      }

      // 5. Every parent key of the contract is installed with its exact columns.
      for (const fk of EXPECTED_CONTRACT_FKS) {
        const fkRes = await freshDb.query<{ conname: string; cols: string[] }>(
          `SELECT c.conname,
                  array_agg(a.attname ORDER BY ord.pos)::text[] AS cols
           FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid
           JOIN pg_namespace n ON n.oid = t.relnamespace
           JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS ord(attnum, pos) ON true
           JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum
           WHERE n.nspname = 'public'
             AND t.relname = $1
             AND c.conname = $2
             AND c.contype = 'f'
           GROUP BY c.conname`,
          [fk.table, fk.name]
        )
        expect(fkRes.rows).toEqual([{ conname: fk.name, cols: fk.columns }])
      }

      // 6. The origin of a return and its origin branch come together.
      for (const check of EXPECTED_CHECKS) {
        const checkRes = await freshDb.query<{ conname: string }>(
          `SELECT c.conname
           FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid
           JOIN pg_namespace n ON n.oid = t.relnamespace
           WHERE n.nspname = 'public'
             AND t.relname = $1
             AND c.conname = $2
             AND c.contype = 'c'`,
          [check.table, check.name]
        )
        expect(checkRes.rows).toEqual([{ conname: check.name }])
      }
    } finally {
      await freshDb.close()
    }
  }, 240_000)

  describe('upgrade from 0142 with seeded operational rows and cross-tenant FK enforcement', () => {
    let pglite: PGliteType

    beforeAll(async () => {
      pglite = await createDbAt0142()
      await seedPre0143Data(pglite)
      await applyStatements(pglite, statementsOf(MIGRATION_TAG))
    }, 240_000)

    afterAll(async () => {
      if (pglite) await pglite.close()
    })

    it('backfills every required stamp of the pre-0143 rows, keeps the optional parents as they were, and alters no existing row values', async () => {
      const counts = await pglite.query<{
        openings: number
        closings: number
        sales: number
        held: number
        payments: number
        refunds: number
        movements: number
        pos: number
        purchases: number
        wos: number
        ros: number
        appts: number
        dayends: number
        xfers: number
      }>(`
        SELECT
          (SELECT count(*)::int FROM pos_opening_entries) AS openings,
          (SELECT count(*)::int FROM pos_closing_entries) AS closings,
          (SELECT count(*)::int FROM sales) AS sales,
          (SELECT count(*)::int FROM held_sales) AS held,
          (SELECT count(*)::int FROM payments) AS payments,
          (SELECT count(*)::int FROM refunds) AS refunds,
          (SELECT count(*)::int FROM stock_movements) AS movements,
          (SELECT count(*)::int FROM purchase_orders) AS pos,
          (SELECT count(*)::int FROM purchases) AS purchases,
          (SELECT count(*)::int FROM work_orders) AS wos,
          (SELECT count(*)::int FROM restaurant_orders) AS ros,
          (SELECT count(*)::int FROM appointments) AS appts,
          (SELECT count(*)::int FROM day_end_sessions) AS dayends,
          (SELECT count(*)::int FROM stock_transfers) AS xfers
      `)
      expect(counts.rows[0]).toEqual({
        openings: 1,
        closings: 1,
        sales: 2,
        held: 1,
        payments: 1,
        refunds: 1,
        movements: 1,
        pos: 1,
        purchases: 1,
        wos: 1,
        ros: 1,
        appts: 1,
        dayends: 1,
        xfers: 1,
      })

      // Every required stamp is filled with the branch of the tenant (K3).
      const optionalParents = new Set([
        'sales.original_branch_id',
        'held_sales.pos_opening_entry_id',
      ])
      for (const { table, column } of EXPECTED_COLUMNS) {
        const key = `${table}.${column}`
        const res = await pglite.query<{ total: number; filled: number; wrong: number }>(
          `SELECT count(*)::int AS total,
                  count("${column}")::int AS filled,
                  count(*) FILTER (WHERE "${column}" IS NOT NULL AND "${column}" <> $1)::int AS wrong
             FROM "${table}"`,
          [BR_A]
        )
        expect(res.rows[0].total).toBeGreaterThan(0)
        expect(res.rows[0].wrong).toBe(0)
        if (optionalParents.has(key)) {
          // An optional parent is only filled when the data proves it.
          expect(res.rows[0].filled).toBeLessThanOrEqual(res.rows[0].total)
        } else {
          expect(res.rows[0].filled).toBe(res.rows[0].total)
        }
      }

      // A return takes the branch of the invoice it was made against, and a
      // legacy hold without a shift keeps its optional parent empty.
      const originRes = await pglite.query<{ id: string; original_branch_id: string | null }>(
        `SELECT id, original_branch_id FROM sales ORDER BY id`
      )
      expect(originRes.rows).toEqual([
        { id: SALE_ORIG_A, original_branch_id: null },
        { id: SALE_RET_A, original_branch_id: BR_A },
      ])
      const holdRes = await pglite.query<{ pos_opening_entry_id: string | null }>(
        `SELECT pos_opening_entry_id FROM held_sales`
      )
      expect(holdRes.rows).toEqual([{ pos_opening_entry_id: null }])

      // Spot-check existing operational fields remain untouched across upgraded tables.
      const saleRow = await pglite.query<{
        id: string
        invoice_no: string
        warehouse_id: string
        pos_opening_entry_id: string
        is_return: boolean
        return_against: string | null
        branch_id: string
        original_branch_id: string | null
        total: string
      }>(
        `SELECT id, invoice_no, warehouse_id, pos_opening_entry_id, is_return, return_against,
                branch_id, original_branch_id, total::text
         FROM sales WHERE id = $1`,
        [SALE_RET_A]
      )
      expect(saleRow.rows[0]).toEqual({
        id: SALE_RET_A,
        invoice_no: 'RET-1',
        warehouse_id: WH_A1,
        pos_opening_entry_id: OPEN_A,
        is_return: true,
        return_against: SALE_ORIG_A,
        branch_id: BR_A,
        original_branch_id: BR_A,
        total: '-50.000',
      })

      const xferRow = await pglite.query<{
        id: string
        from_warehouse_id: string
        to_warehouse_id: string
        from_branch_id: string
        to_branch_id: string
      }>(
        `SELECT id, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id
         FROM stock_transfers WHERE id = $1`,
        [XFER_A]
      )
      expect(xferRow.rows[0]).toEqual({
        id: XFER_A,
        from_warehouse_id: WH_A1,
        to_warehouse_id: WH_A2,
        from_branch_id: BR_A,
        to_branch_id: BR_A,
      })
    })

    test.each(EXPECTED_FKS)(
      'FK $constraintName on $table($column) rejects a branch of another tenant and accepts own tenant branch',
      async ({ table, column, constraintName }) => {
        // The key is installed and validated on its table.
        const installed = await pglite.query<{ conname: string; convalidated: boolean }>(
          `SELECT c.conname, c.convalidated
           FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid
           JOIN pg_namespace n ON n.oid = t.relnamespace
           WHERE n.nspname = 'public' AND t.relname = $1 AND c.conname = $2`,
          [table, constraintName]
        )
        expect(installed.rows).toEqual([{ conname: constraintName, convalidated: true }])

        // The origin branch of a return is checked together with the invoice
        // it was made against, so only that row is touched here.
        const where =
          column === 'original_branch_id' ? 'tenant_id = $2 AND id = $3' : 'tenant_id = $2'
        const params =
          column === 'original_branch_id' ? [BR_B, TENANT_A, SALE_RET_A] : [BR_B, TENANT_A]

        // Reject branch of TENANT_B on a TENANT_A row via direct SQL.
        await pglite.exec('BEGIN')
        try {
          const updateForeign = pglite.query(
            `UPDATE "${table}" SET "${column}" = $1 WHERE ${where}`,
            params
          )
          await expect(updateForeign).rejects.toMatchObject({ code: '23503' })
        } finally {
          await pglite.exec('ROLLBACK')
        }

        // Accept branch of TENANT_A inside an atomic rollback block.
        await pglite.exec('BEGIN')
        try {
          const res = await pglite.query(
            `UPDATE "${table}" SET "${column}" = $1 WHERE ${where}`,
            column === 'original_branch_id' ? [BR_A, TENANT_A, SALE_RET_A] : [BR_A, TENANT_A]
          )
          expect(res.affectedRows).toBeGreaterThan(0)
        } finally {
          await pglite.exec('ROLLBACK')
        }
      }
    )
  })
})
