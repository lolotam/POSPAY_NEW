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
const BR_A2 = 'a1000000-0000-4000-8000-000000000002'
const BR_B = 'b1000000-0000-4000-8000-000000000001'

const USER_A = 'a2000000-0000-4000-8000-000000000001'
const WH_A1 = 'a3000000-0000-4000-8000-000000000001'
const WH_A2 = 'a3000000-0000-4000-8000-000000000002'
const WH_B1 = 'b3000000-0000-4000-8000-000000000001'
const PROF_A = 'a4000000-0000-4000-8000-000000000001'
const PROF_A2 = 'a4000000-0000-4000-8000-000000000002'
const PROF_NOWH = 'a4000000-0000-4000-8000-000000000003'
const ITEM_A = 'a5000000-0000-4000-8000-000000000001'
const SUP_A = 'a6000000-0000-4000-8000-000000000001'

const OPEN_A = 'a7000000-0000-4000-8000-000000000001'
const OPEN_A2 = 'a7000000-0000-4000-8000-000000000002'
const CLOSE_A = 'a7100000-0000-4000-8000-000000000001'
const CLOSE_A2 = 'a7100000-0000-4000-8000-000000000002'
const SALE_ORIG_A = 'a8000000-0000-4000-8000-000000000001'
const SALE_RET_A = 'a8000000-0000-4000-8000-000000000002'
const SALE_WO_A2 = 'a8000000-0000-4000-8000-000000000003'
const HELD_A = 'a8100000-0000-4000-8000-000000000001'
const PAY_A = 'a8200000-0000-4000-8000-000000000001'
const REFUND_A = 'a8300000-0000-4000-8000-000000000001'
const MOV_A = 'a9000000-0000-4000-8000-000000000001'
const MOV_XFER_OUT = 'a9000000-0000-4000-8000-000000000002'
const MOV_XFER_IN = 'a9000000-0000-4000-8000-000000000003'
const MOV_XFER_CANCEL_OUT = 'a9000000-0000-4000-8000-000000000004'
const MOV_XFER_CANCEL_IN = 'a9000000-0000-4000-8000-000000000005'
const PO_A = 'aa000000-0000-4000-8000-000000000001'
const PURCH_A = 'ab000000-0000-4000-8000-000000000001'
const PURCH_RET_A = 'ab000000-0000-4000-8000-000000000002'
const WO_A = 'ac000000-0000-4000-8000-000000000001'
const REST_A = 'ad000000-0000-4000-8000-000000000001'
const APPT_A = 'ae000000-0000-4000-8000-000000000001'
const APPT_CHILD_A = 'ae000000-0000-4000-8000-000000000002'
const APPT_GRANDCHILD_A = 'ae000000-0000-4000-8000-000000000003'
const DAYEND_A = 'af000000-0000-4000-8000-000000000001'
const XFER_A = 'af100000-0000-4000-8000-000000000001'
const XFER_CANCELLED_A = 'af100000-0000-4000-8000-000000000002'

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
     VALUES ($1, $4, $6, 'Alpha Main', 'MAIN', true, true),
            ($2, $4, $6, 'Alpha Second', 'BR2', false, true),
            ($3, $5, $7, 'Beta Main', 'MAIN', true, true)`,
    [BR_A, BR_A2, BR_B, TENANT_A, TENANT_B, ACT_A, ACT_B]
  )
  await pglite.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name)
     VALUES ($1, $2, 'cashier@example.com', 'hash', 'Cashier A')`,
    [USER_A, TENANT_A]
  )
  await pglite.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, branch_id)
     VALUES ($1, $4, 'WH1', 'WH1', $6),
            ($2, $4, 'WH2', 'WH2', $7),
            ($3, $5, 'WHB1', 'WHB1', $8)`,
    [WH_A1, WH_A2, WH_B1, TENANT_A, TENANT_B, BR_A, BR_A2, BR_B]
  )
  await pglite.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id)
     VALUES ($1, $4, 'Reg 1', 'POS1', $5, $7),
            ($2, $4, 'Reg 2', 'POS2', $6, $8),
            ($3, $4, 'Reg NoWH', 'POS3', NULL, NULL)`,
    [PROF_A, PROF_A2, PROF_NOWH, TENANT_A, WH_A1, WH_A2, BR_A, BR_A2]
  )
  await pglite.query(
    `INSERT INTO items (id, tenant_id, name) VALUES ($1, $2, 'Widget')`,
    [ITEM_A, TENANT_A]
  )
  await pglite.query(
    `INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $2, 'Acme Supply')`,
    [SUP_A, TENANT_A]
  )

  // Operational rows seeded BEFORE 0143 across two branches (BR_A default, BR_A2 secondary)
  await pglite.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, status)
     VALUES ($1, $3, 'OPEN-1', $4, $6, $7, 'closed'),
            ($2, $3, 'OPEN-2', $5, $6, $8, 'closed')`,
    [OPEN_A, OPEN_A2, TENANT_A, PROF_A, PROF_A2, USER_A, WH_A1, WH_A2]
  )
  await pglite.query(
    `INSERT INTO pos_closing_entries (id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time)
     VALUES ($1, $3, 'CLOSE-1', $4, $6, $8, now()),
            ($2, $3, 'CLOSE-2', $5, $7, $8, now())`,
    [CLOSE_A, CLOSE_A2, TENANT_A, OPEN_A, OPEN_A2, PROF_A, PROF_A2, USER_A]
  )
  await pglite.query(
    `INSERT INTO work_orders (id, tenant_id, order_no, warehouse_id, total)
     VALUES ($1, $2, 'WO-1', $3, '150.000')`,
    [WO_A, TENANT_A, WH_A2]
  )
  await pglite.query(
    `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, work_order_id, subtotal, total, status)
     VALUES ($1, $4, 'INV-1', $5, $7, NULL, '100.000', '100.000', 'completed'),
            ($2, $4, 'RET-1', $6, $8, NULL, '-50.000', '-50.000', 'completed'),
            ($3, $4, 'INV-WO-1', NULL, NULL, $9, '150.000', '150.000', 'completed')`,
    [SALE_ORIG_A, SALE_RET_A, SALE_WO_A2, TENANT_A, WH_A1, WH_A2, OPEN_A, OPEN_A2, WO_A]
  )
  await pglite.query(
    `UPDATE work_orders SET sale_id = $1 WHERE id = $2`,
    [SALE_WO_A2, WO_A]
  )
  await pglite.query(
    `UPDATE sales SET is_return = true, return_against = $1 WHERE id = $2`,
    [SALE_ORIG_A, SALE_RET_A]
  )
  await pglite.query(
    `INSERT INTO held_sales (id, tenant_id, hold_number, warehouse_id, cart_items, subtotal)
     VALUES ($1, $2, 'HOLD-1', $3, '[]'::jsonb, '25.000')`,
    [HELD_A, TENANT_A, WH_A2]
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
    `INSERT INTO stock_transfers (id, tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, status)
     VALUES ($1, $3, 'XFER-1', $4, $5, 'completed'),
            ($2, $3, 'XFER-2', $4, $5, 'cancelled')`,
    [XFER_A, XFER_CANCELLED_A, TENANT_A, WH_A1, WH_A2]
  )
  await pglite.query(
    `INSERT INTO stock_movements (id, tenant_id, warehouse_id, item_id, type, quantity, reference_type, reference_id)
     VALUES ($1, $6, $7, $8, 'in', '10.000', 'purchase', NULL),
            ($2, $6, NULL, $8, 'out', '4.000', 'stock_transfer', $9),
            ($3, $6, NULL, $8, 'in', '4.000', 'stock_transfer', $9),
            ($4, $6, NULL, $8, 'out', '2.000', 'stock_transfer_cancelled', $10),
            ($5, $6, NULL, $8, 'in', '2.000', 'stock_transfer_cancelled', $10)`,
    [
      MOV_A,
      MOV_XFER_OUT,
      MOV_XFER_IN,
      MOV_XFER_CANCEL_OUT,
      MOV_XFER_CANCEL_IN,
      TENANT_A,
      WH_A1,
      ITEM_A,
      XFER_A,
      XFER_CANCELLED_A,
    ]
  )
  await pglite.query(
    `INSERT INTO purchase_orders (id, tenant_id, order_no, supplier_id, warehouse_id, total)
     VALUES ($1, $2, 'PO-1', $3, $4, '200.000')`,
    [PO_A, TENANT_A, SUP_A, WH_A2]
  )
  await pglite.query(
    `INSERT INTO purchases (id, tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, total)
     VALUES ($1, $3, 'PUR-1', $4, $5, NULL, '200.000'),
            ($2, $3, 'PUR-RET-1', NULL, $5, NULL, '-50.000')`,
    [PURCH_A, PURCH_RET_A, TENANT_A, PO_A, SUP_A]
  )
  await pglite.query(
    `UPDATE purchases SET is_return = true, return_against = $1 WHERE id = $2`,
    [PURCH_A, PURCH_RET_A]
  )
  await pglite.query(
    `INSERT INTO restaurant_orders (id, tenant_id, order_no, sale_id, total)
     VALUES ($1, $2, 'RO-1', $3, '45.000')`,
    [REST_A, TENANT_A, SALE_ORIG_A]
  )
  await pglite.query(
    `INSERT INTO appointments (id, tenant_id, scheduled_date, scheduled_time, work_order_id, recurrence_pattern, parent_appointment_id)
     VALUES ($1, $4, '2026-12-01', '10:00:00', $5, 'weekly', NULL),
            ($2, $4, '2026-12-08', '10:00:00', NULL, 'weekly', $1),
            ($3, $4, '2026-12-15', '10:00:00', NULL, 'weekly', $2)`,
    [APPT_A, APPT_CHILD_A, APPT_GRANDCHILD_A, TENANT_A, WO_A]
  )
  await pglite.query(
    `INSERT INTO day_end_sessions (id, tenant_id, session_date, opening_cash)
     VALUES ($1, $2, '2026-12-01', '500.000')`,
    [DAYEND_A, TENANT_A]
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

    it('backfills every required stamp of the mixed pre-0143 rows across branches, sets original_branch_id from origin sale, and rerun changes nothing', async () => {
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
        profiles: number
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
          (SELECT count(*)::int FROM stock_transfers) AS xfers,
          (SELECT count(*)::int FROM pos_profiles) AS profiles
      `)
      expect(counts.rows[0]).toEqual({
        openings: 2,
        closings: 2,
        sales: 3,
        held: 1,
        payments: 1,
        refunds: 1,
        movements: 5,
        pos: 1,
        purchases: 2,
        wos: 1,
        ros: 1,
        appts: 3,
        dayends: 1,
        xfers: 2,
        profiles: 3,
      })

      // Every required stamp is filled with one of TENANT_A's branches and matches exact attribution rules.
      const optionalParents = new Set([
        'sales.original_branch_id',
        'held_sales.pos_opening_entry_id',
      ])
      for (const { table, column } of EXPECTED_COLUMNS) {
        const key = `${table}.${column}`
        const res = await pglite.query<{ total: number; filled: number; wrong: number }>(
          `SELECT count(*)::int AS total,
                  count("${column}")::int AS filled,
                  count(*) FILTER (WHERE "${column}" IS NOT NULL AND "${column}" NOT IN ($1, $2))::int AS wrong
             FROM "${table}"`,
          [BR_A, BR_A2]
        )
        expect(res.rows[0].total).toBeGreaterThan(0)
        expect(res.rows[0].wrong).toBe(0)
        if (optionalParents.has(key)) {
          expect(res.rows[0].filled).toBeLessThanOrEqual(res.rows[0].total)
        } else {
          expect(res.rows[0].filled).toBe(res.rows[0].total)
        }
      }

      // Warehouse-less profile takes default branch BR_A.
      const profRes = await pglite.query<{ id: string; branch_id: string }>(
        `SELECT id, branch_id FROM pos_profiles ORDER BY id`
      )
      expect(profRes.rows).toEqual([
        { id: PROF_A, branch_id: BR_A },
        { id: PROF_A2, branch_id: BR_A2 },
        { id: PROF_NOWH, branch_id: BR_A },
      ])

      // Closings equal their openings; return on BR_A2 carries original_branch_id = BR_A from SALE_ORIG_A;
      // work-order invoice without warehouse inherits WO_A's warehouse branch BR_A2;
      // refund on return sale carries BR_A2 (return sale's branch, not original sale's branch).
      const saleRows = await pglite.query<{
        id: string
        branch_id: string
        original_branch_id: string | null
      }>(`SELECT id, branch_id, original_branch_id FROM sales ORDER BY id`)
      expect(saleRows.rows).toEqual([
        { id: SALE_ORIG_A, branch_id: BR_A, original_branch_id: null },
        { id: SALE_RET_A, branch_id: BR_A2, original_branch_id: BR_A },
        { id: SALE_WO_A2, branch_id: BR_A2, original_branch_id: null },
      ])

      const childChecks = await pglite.query<{
        pay_branch: string
        refund_branch: string
        close1_branch: string
        close2_branch: string
        held_branch: string
        held_opening: string | null
        wo_branch: string
        ro_branch: string
        po_branch: string
        purch_branch: string
        dayend_branch: string
      }>(`
        SELECT
          (SELECT branch_id FROM payments WHERE id = '${PAY_A}') AS pay_branch,
          (SELECT branch_id FROM refunds WHERE id = '${REFUND_A}') AS refund_branch,
          (SELECT branch_id FROM pos_closing_entries WHERE id = '${CLOSE_A}') AS close1_branch,
          (SELECT branch_id FROM pos_closing_entries WHERE id = '${CLOSE_A2}') AS close2_branch,
          (SELECT branch_id FROM held_sales WHERE id = '${HELD_A}') AS held_branch,
          (SELECT pos_opening_entry_id FROM held_sales WHERE id = '${HELD_A}') AS held_opening,
          (SELECT branch_id FROM work_orders WHERE id = '${WO_A}') AS wo_branch,
          (SELECT branch_id FROM restaurant_orders WHERE id = '${REST_A}') AS ro_branch,
          (SELECT branch_id FROM purchase_orders WHERE id = '${PO_A}') AS po_branch,
          (SELECT branch_id FROM purchases WHERE id = '${PURCH_A}') AS purch_branch,
          (SELECT branch_id FROM day_end_sessions WHERE id = '${DAYEND_A}') AS dayend_branch
      `)
      expect(childChecks.rows[0]).toEqual({
        pay_branch: BR_A,
        refund_branch: BR_A2,
        close1_branch: BR_A,
        close2_branch: BR_A2,
        held_branch: BR_A2,
        held_opening: null,
        wo_branch: BR_A2,
        ro_branch: BR_A,
        po_branch: BR_A2,
        purch_branch: BR_A2,
        dayend_branch: BR_A,
      })
      // The purchase return's branch is checked in its own test below.

      // Parent appointment takes WO_A's branch BR_A2 (recurring children are checked in their own test below).
      const apptRows = await pglite.query<{ id: string; branch_id: string }>(
        `SELECT id, branch_id FROM appointments WHERE id = $1`,
        [APPT_A]
      )
      expect(apptRows.rows).toEqual([{ id: APPT_A, branch_id: BR_A2 }])

      // Transfers & warehouse-less transfer movements (active + cancelled legs).
      const xferRows = await pglite.query<{
        id: string
        from_branch_id: string
        to_branch_id: string
      }>(`SELECT id, from_branch_id, to_branch_id FROM stock_transfers ORDER BY id`)
      expect(xferRows.rows).toEqual([
        { id: XFER_A, from_branch_id: BR_A, to_branch_id: BR_A2 },
        { id: XFER_CANCELLED_A, from_branch_id: BR_A, to_branch_id: BR_A2 },
      ])
      const movRows = await pglite.query<{ id: string; branch_id: string }>(
        `SELECT id, branch_id FROM stock_movements ORDER BY id`
      )
      expect(movRows.rows).toEqual([
        { id: MOV_A, branch_id: BR_A },
        { id: MOV_XFER_OUT, branch_id: BR_A },
        { id: MOV_XFER_IN, branch_id: BR_A2 },
        { id: MOV_XFER_CANCEL_OUT, branch_id: BR_A2 },
        { id: MOV_XFER_CANCEL_IN, branch_id: BR_A },
      ])

      // Re-running the backfill + preflight statements from 0143 changes zero rows.
      const raw0143 = fs.readFileSync(path.join(DRIZZLE_DIR, `${MIGRATION_TAG}.sql`), 'utf8')
      const startIdx = raw0143.indexOf('UPDATE "warehouses"')
      const endIdx = raw0143.indexOf('-- 8. The contract:')
      expect(startIdx).toBeGreaterThan(0)
      expect(endIdx).toBeGreaterThan(startIdx)
      const rerunStmts = raw0143
        .slice(startIdx, endIdx)
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      const touchedTables = Array.from(new Set(EXPECTED_COLUMNS.map((c) => c.table)))
      const readSnapshot = async () => {
        const snap: Record<string, unknown[]> = {}
        for (const t of touchedTables) {
          const r = await pglite.query(`SELECT * FROM "${t}" ORDER BY id`)
          snap[t] = r.rows
        }
        return snap
      }
      const beforeRerun = await readSnapshot()
      await pglite.exec('BEGIN')
      try {
        for (const stmt of rerunStmts) {
          if (stmt.trimStart().startsWith('DO ')) {
            await pglite.exec(stmt)
          } else {
            const res = await pglite.query(stmt)
            expect(res.affectedRows ?? 0).toBe(0)
          }
        }
        await pglite.exec('COMMIT')
      } catch (err) {
        await pglite.exec('ROLLBACK')
        throw err
      }
      const afterRerun = await readSnapshot()
      expect(afterRerun).toEqual(beforeRerun)
    })

    // A purchase return without a stock location copies its original purchase's branch before the default step.
    it('backfills a warehouse-less purchase return from its original purchase branch rather than tenant default', async () => {
      const res = await pglite.query<{ branch_id: string }>(
        `SELECT branch_id FROM purchases WHERE id = $1`,
        [PURCH_RET_A]
      )
      expect(res.rows[0].branch_id).toBe(BR_A2)
    })

    // Recurring child appointments without a work order copy their parent's branch before the default step.
    it('backfills recurring child appointments from their parent appointment branch rather than tenant default', async () => {
      const apptRows = await pglite.query<{ id: string; branch_id: string }>(
        `SELECT id, branch_id FROM appointments ORDER BY id`
      )
      expect(apptRows.rows).toEqual([
        { id: APPT_A, branch_id: BR_A2 },
        { id: APPT_CHILD_A, branch_id: BR_A2 },
        { id: APPT_GRANDCHILD_A, branch_id: BR_A2 },
      ])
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

        // Target a single row whose own branch matches the accepted branch so parent-triple
        // FKs stay satisfied while exercising the branch FK itself.
        const rowTargetByTable: Record<string, { id: string; ownBranch: string }> = {
          pos_opening_entries: { id: OPEN_A, ownBranch: BR_A },
          pos_closing_entries: { id: CLOSE_A, ownBranch: BR_A },
          sales: { id: SALE_ORIG_A, ownBranch: BR_A },
          held_sales: { id: HELD_A, ownBranch: BR_A2 },
          payments: { id: PAY_A, ownBranch: BR_A },
          refunds: { id: REFUND_A, ownBranch: BR_A2 },
        }
        const target =
          column === 'original_branch_id'
            ? { id: SALE_RET_A, ownBranch: BR_A }
            : rowTargetByTable[table]
        const where = target ? 'tenant_id = $2 AND id = $3' : 'tenant_id = $2'
        const foreignParams = target ? [BR_B, TENANT_A, target.id] : [BR_B, TENANT_A]
        const ownParams = target
          ? [target.ownBranch, TENANT_A, target.id]
          : [BR_A, TENANT_A]

        // Reject branch of TENANT_B on a TENANT_A row via direct SQL.
        await pglite.exec('BEGIN')
        try {
          const updateForeign = pglite.query(
            `UPDATE "${table}" SET "${column}" = $1 WHERE ${where}`,
            foreignParams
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
            ownParams
          )
          expect(res.affectedRows).toBeGreaterThan(0)
        } finally {
          await pglite.exec('ROLLBACK')
        }
      }
    )

    test.each([
      { table: 'pos_opening_entries', sql: `INSERT INTO pos_opening_entries (tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id) VALUES ('${TENANT_A}', 'OPEN-NULL', '${PROF_A}', '${USER_A}', '${WH_A1}', NULL)` },
      { table: 'pos_closing_entries', sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, branch_id) VALUES ('${TENANT_A}', 'CLOSE-NULL', '${OPEN_A}', '${PROF_A}', '${USER_A}', now(), NULL)` },
      { table: 'sales', sql: `INSERT INTO sales (tenant_id, invoice_no, subtotal, total, branch_id) VALUES ('${TENANT_A}', 'INV-NULL', '10.000', '10.000', NULL)` },
      { table: 'held_sales', sql: `INSERT INTO held_sales (tenant_id, hold_number, cart_items, subtotal, branch_id) VALUES ('${TENANT_A}', 'HOLD-NULL', '[]'::jsonb, '10.000', NULL)` },
      { table: 'payments', sql: `INSERT INTO payments (tenant_id, sale_id, amount, method, branch_id) VALUES ('${TENANT_A}', '${SALE_ORIG_A}', '10.000', 'cash', NULL)` },
      { table: 'refunds', sql: `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, amount, method, branch_id) VALUES ('${TENANT_A}', '${SALE_RET_A}', '${SALE_ORIG_A}', '10.000', 'cash', NULL)` },
      { table: 'stock_movements', sql: `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, type, quantity, branch_id) VALUES ('${TENANT_A}', '${WH_A1}', '${ITEM_A}', 'in', '1.000', NULL)` },
      { table: 'purchase_orders', sql: `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id) VALUES ('${TENANT_A}', 'PO-NULL', '${SUP_A}', '${WH_A1}', NULL)` },
      { table: 'purchases', sql: `INSERT INTO purchases (tenant_id, purchase_no, supplier_id, warehouse_id, branch_id) VALUES ('${TENANT_A}', 'PUR-NULL', '${SUP_A}', '${WH_A1}', NULL)` },
      { table: 'work_orders', sql: `INSERT INTO work_orders (tenant_id, order_no, warehouse_id, branch_id) VALUES ('${TENANT_A}', 'WO-NULL', '${WH_A1}', NULL)` },
      { table: 'restaurant_orders', sql: `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id) VALUES ('${TENANT_A}', 'RO-NULL', NULL)` },
      { table: 'appointments', sql: `INSERT INTO appointments (tenant_id, scheduled_date, scheduled_time, branch_id) VALUES ('${TENANT_A}', '2026-12-01', '11:00:00', NULL)` },
      { table: 'day_end_sessions', sql: `INSERT INTO day_end_sessions (tenant_id, session_date, opening_cash, branch_id) VALUES ('${TENANT_A}', '2026-12-02', '0.000', NULL)` },
      { table: 'stock_transfers.from_branch_id', sql: `INSERT INTO stock_transfers (tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id) VALUES ('${TENANT_A}', 'XF-NULL1', '${WH_A1}', '${WH_A2}', NULL, '${BR_A2}')` },
      { table: 'stock_transfers.to_branch_id', sql: `INSERT INTO stock_transfers (tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id) VALUES ('${TENANT_A}', 'XF-NULL2', '${WH_A1}', '${WH_A2}', '${BR_A}', NULL)` },
    ])(
      'direct SQL INSERT with NULL branch stamp on $table fails NOT NULL after 0143',
      async ({ sql }) => {
        await pglite.exec('BEGIN')
        try {
          await expect(pglite.query(sql)).rejects.toMatchObject({ code: '23502' })
        } finally {
          await pglite.exec('ROLLBACK')
        }
      }
    )

    it('enforces parent-triple FKs: payment branch mismatch fails, return A->B succeeds, refund A on return of B fails', async () => {
      // Payment stamped with BR_A2 on SALE_ORIG_A (which is stamped BR_A) fails triple FK
      await pglite.exec('BEGIN')
      try {
        await expect(
          pglite.query(
            `INSERT INTO payments (tenant_id, sale_id, amount, method, branch_id)
             VALUES ($1, $2, '10.000', 'cash', $3)`,
            [TENANT_A, SALE_ORIG_A, BR_A2]
          )
        ).rejects.toMatchObject({ code: '23503', constraint: 'payments_tenant_id_branch_id_sale_id_fkey' })
      } finally {
        await pglite.exec('ROLLBACK')
      }

      // Cross-branch return A -> B succeeds and refund stamped A on return sale of B fails triple FK
      const crossRetId = 'a8000000-0000-4000-8000-000000000099'
      await pglite.exec('BEGIN')
      try {
        await expect(
          pglite.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, is_return, return_against, branch_id, original_branch_id, subtotal, total, status)
             VALUES ($1, $2, 'RET-AB', $3, $4, true, $5, $6, $7, '-10.000', '-10.000', 'completed')`,
            [crossRetId, TENANT_A, WH_A2, OPEN_A2, SALE_ORIG_A, BR_A2, BR_A]
          )
        ).resolves.toBeDefined()

        await expect(
          pglite.query(
            `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, amount, method, branch_id)
             VALUES ($1, $2, $3, '10.000', 'cash', $4)`,
            [TENANT_A, crossRetId, SALE_ORIG_A, BR_A]
          )
        ).rejects.toMatchObject({ code: '23503', constraint: 'refunds_tenant_id_branch_id_sale_id_fkey' })
      } finally {
        await pglite.exec('ROLLBACK')
      }
    })
  })

  describe('preflight aborts and rolls back the whole 0143 migration on conflicts', () => {
    it('aborts and rolls back when a sale opening entry and warehouse sit on different branches', async () => {
      const badDb = await createDbAt0142()
      const conflictSaleId = 'a8000000-0000-4000-8000-0000000000dd'
      try {
        await seedPre0143Data(badDb)
        await badDb.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, subtotal, total, status)
           VALUES ($1, $2, 'INV-CONFLICT', $3, $4, '50.000', '50.000', 'completed')`,
          [conflictSaleId, TENANT_A, WH_A2, OPEN_A]
        )

        let caughtError: Error | null = null
        try {
          await applyStatements(badDb, statementsOf(MIGRATION_TAG))
        } catch (err) {
          caughtError = err as Error
        }
        expect(caughtError).not.toBeNull()
        expect(caughtError!.message).toContain('SALE_EVIDENCE_CONFLICT')
        expect(caughtError!.message).toContain(TENANT_A)
        expect(caughtError!.message).toContain(conflictSaleId)

        // Whole file rolled back: sales.branch_id was NOT added
        const colCheck = await badDb.query(
          `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales' AND column_name = 'branch_id'`
        )
        expect(colCheck.rows).toHaveLength(0)
      } finally {
        await badDb.close()
      }
    }, 240_000)

    it('aborts and rolls back when a payment points to a sale of another tenant/branch', async () => {
      const badDb = await createDbAt0142()
      const foreignSaleId = 'b8000000-0000-4000-8000-000000000001'
      const badPayId = 'a8200000-0000-4000-8000-0000000000dd'
      try {
        await seedPre0143Data(badDb)
        await badDb.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, subtotal, total, status)
           VALUES ($1, $2, 'INV-B1', $3, '30.000', '30.000', 'completed')`,
          [foreignSaleId, TENANT_B, WH_B1]
        )
        await badDb.query(
          `INSERT INTO payments (id, tenant_id, sale_id, amount, method)
           VALUES ($1, $2, $3, '30.000', 'cash')`,
          [badPayId, TENANT_A, foreignSaleId]
        )

        let caughtError: Error | null = null
        try {
          await applyStatements(badDb, statementsOf(MIGRATION_TAG))
        } catch (err) {
          caughtError = err as Error
        }
        expect(caughtError).not.toBeNull()
        expect(caughtError!.message).toContain('payments')
        expect(caughtError!.message).toContain(TENANT_A)
        expect(caughtError!.message).toContain(badPayId)

        const colCheck = await badDb.query(
          `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'branch_id'`
        )
        expect(colCheck.rows).toHaveLength(0)
      } finally {
        await badDb.close()
      }
    }, 240_000)

    it('aborts preflight with CHILD_PARENT_MISMATCH when a payment stamp disagrees with its sale stamp', async () => {
      const badDb = await createDbAt0142()
      const badPayId = 'a8200000-0000-4000-8000-0000000000ee'
      try {
        await seedPre0143Data(badDb)
        const stmts = statementsOf(MIGRATION_TAG)
        const preflightIdx = stmts.findIndex((s) => s.includes('$branch_contract$'))
        expect(preflightIdx).toBeGreaterThan(0)

        // Apply expansion + backfill (before preflight), then inject a mismatched pre-contract payment stamp
        await applyStatements(badDb, stmts.slice(0, preflightIdx))
        await badDb.query(
          `INSERT INTO payments (id, tenant_id, sale_id, amount, method, branch_id)
           VALUES ($1, $2, $3, '15.000', 'cash', $4)`,
          [badPayId, TENANT_A, SALE_ORIG_A, BR_A2]
        )

        let caughtError: Error | null = null
        try {
          await applyStatements(badDb, stmts.slice(preflightIdx))
        } catch (err) {
          caughtError = err as Error
        }
        expect(caughtError).not.toBeNull()
        expect(caughtError!.message).toContain('CHILD_PARENT_MISMATCH')
        expect(caughtError!.message).toContain('payments')
        expect(caughtError!.message).toContain(TENANT_A)
        expect(caughtError!.message).toContain(badPayId)
      } finally {
        await badDb.close()
      }
    }, 240_000)

    it('aborts and rolls back when a profile points to another tenant warehouse', async () => {
      const badDb = await createDbAt0142()
      const badProfId = 'a4000000-0000-4000-8000-0000000000dd'
      try {
        await seedPre0143Data(badDb)
        await badDb.query(
          `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id)
           VALUES ($1, $2, 'Foreign WH Reg', 'POS-BAD', $3, NULL)`,
          [badProfId, TENANT_A, WH_B1]
        )

        let caughtError: Error | null = null
        try {
          await applyStatements(badDb, statementsOf(MIGRATION_TAG))
        } catch (err) {
          caughtError = err as Error
        }
        expect(caughtError).not.toBeNull()
        expect(caughtError!.message).toContain('pos_profiles')
        expect(caughtError!.message).toContain(TENANT_A)
        expect(caughtError!.message).toContain(badProfId)

        const colCheck = await badDb.query(
          `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales' AND column_name = 'branch_id'`
        )
        expect(colCheck.rows).toHaveLength(0)
      } finally {
        await badDb.close()
      }
    }, 240_000)

    it('resolves vehicle sale history from vehicle inventory warehouse and pairs work_order <-> sale linked only via work_orders.sale_id', async () => {
      const db = await createDbAt0142()
      const vehInvId = 'a8500000-0000-4000-8000-000000000001'
      const vehSaleDetailId = 'a8510000-0000-4000-8000-000000000001'
      const vehSaleId = 'a8000000-0000-4000-8000-0000000000a1'
      const woOnlySaleId = 'a8000000-0000-4000-8000-0000000000a2'
      const woOnlyId = 'ac000000-0000-4000-8000-0000000000a2'
      const woFromSaleId = 'ac000000-0000-4000-8000-0000000000a3'
      const saleForWoFromSaleId = 'a8000000-0000-4000-8000-0000000000a3'
      try {
        await seedPre0143Data(db)
        await db.query(
          `INSERT INTO vehicle_inventory (id, tenant_id, warehouse_id) VALUES ($1, $2, $3)`,
          [vehInvId, TENANT_A, WH_A2]
        )
        await db.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, work_order_id, subtotal, total, status)
           VALUES ($1, $4, 'INV-VEH-1', NULL, NULL, NULL, '5000.000', '5000.000', 'completed'),
                  ($2, $4, 'INV-WO-ONLY-1', NULL, NULL, NULL, '200.000', '200.000', 'completed'),
                  ($3, $4, 'INV-WO-ONLY-2', $5, NULL, NULL, '250.000', '250.000', 'completed')`,
          [vehSaleId, woOnlySaleId, saleForWoFromSaleId, TENANT_A, WH_A2]
        )
        await db.query(
          `INSERT INTO vehicle_sale_details (id, tenant_id, sale_id, vehicle_inventory_id)
           VALUES ($1, $2, $3, $4)`,
          [vehSaleDetailId, TENANT_A, vehSaleId, vehInvId]
        )
        await db.query(
          `INSERT INTO work_orders (id, tenant_id, order_no, warehouse_id, sale_id, total)
           VALUES ($1, $3, 'WO-LINK-1', $4, $5, '200.000'),
                  ($2, $3, 'WO-LINK-2', NULL, $6, '250.000')`,
          [woOnlyId, woFromSaleId, TENANT_A, WH_A2, woOnlySaleId, saleForWoFromSaleId]
        )

        await applyStatements(db, statementsOf(MIGRATION_TAG))

        const res = await db.query<{ id: string; branch_id: string }>(
          `SELECT id, branch_id FROM sales WHERE id IN ($1, $2, $3) ORDER BY id`,
          [vehSaleId, woOnlySaleId, saleForWoFromSaleId]
        )
        expect(res.rows).toEqual([
          { id: vehSaleId, branch_id: BR_A2 },
          { id: woOnlySaleId, branch_id: BR_A2 },
          { id: saleForWoFromSaleId, branch_id: BR_A2 },
        ])

        const woRes = await db.query<{ id: string; branch_id: string }>(
          `SELECT id, branch_id FROM work_orders WHERE id IN ($1, $2) ORDER BY id`,
          [woOnlyId, woFromSaleId]
        )
        expect(woRes.rows).toEqual([
          { id: woOnlyId, branch_id: BR_A2 },
          { id: woFromSaleId, branch_id: BR_A2 },
        ])
      } finally {
        await db.close()
      }
    }, 240_000)

    it('falls the mutually linked sale <-> restaurant order and sale <-> work order pairs together to the default branch when no side has independent evidence', async () => {
      const db = await createDbAt0142()
      const restaurantOrderId = 'ad000000-0000-4000-8000-0000000000b1'
      const restaurantSaleId = 'ad000000-0000-4000-8000-0000000000b2'
      const workOrderId = 'ad000000-0000-4000-8000-0000000000b3'
      const workOrderSaleId = 'ad000000-0000-4000-8000-0000000000b4'
      try {
        await seedPre0143Data(db)

        // A completed restaurant order and the invoice that closed it: neither
        // side has a shift, a stock location, a sales order or a vehicle.
        await db.query(
          `INSERT INTO restaurant_orders (id, tenant_id, order_no, status, subtotal, total)
           VALUES ($1, $2, 'RO-PAIR-1', 'completed', '90.000', '90.000')`,
          [restaurantOrderId, TENANT_A]
        )
        await db.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, restaurant_order_id, subtotal, total, status)
           VALUES ($1, $2, 'INV-RO-PAIR-1', $3, '90.000', '90.000', 'completed')`,
          [restaurantSaleId, TENANT_A, restaurantOrderId]
        )
        await db.query(
          `UPDATE restaurant_orders SET sale_id = $1 WHERE id = $2`,
          [restaurantSaleId, restaurantOrderId]
        )

        // A service work order that was invoiced without a stock location.
        await db.query(
          `INSERT INTO work_orders (id, tenant_id, order_no, subtotal, total)
           VALUES ($1, $2, 'WO-PAIR-1', '60.000', '60.000')`,
          [workOrderId, TENANT_A]
        )
        await db.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, work_order_id, subtotal, total, status)
           VALUES ($1, $2, 'INV-WO-PAIR-1', $3, '60.000', '60.000', 'completed')`,
          [workOrderSaleId, TENANT_A, workOrderId]
        )
        await db.query(
          `UPDATE work_orders SET sale_id = $1 WHERE id = $2`,
          [workOrderSaleId, workOrderId]
        )

        await applyStatements(db, statementsOf(MIGRATION_TAG))

        // Both pairs fall TOGETHER to the default branch of the tenant.
        const saleRes = await db.query<{ id: string; branch_id: string }>(
          `SELECT id, branch_id FROM sales WHERE id IN ($1, $2) ORDER BY id`,
          [restaurantSaleId, workOrderSaleId]
        )
        expect(saleRes.rows).toEqual([
          { id: restaurantSaleId, branch_id: BR_A },
          { id: workOrderSaleId, branch_id: BR_A },
        ])

        const orderRes = await db.query<{ id: string; branch_id: string }>(
          `SELECT id, branch_id FROM restaurant_orders WHERE id = $1`,
          [restaurantOrderId]
        )
        expect(orderRes.rows).toEqual([{ id: restaurantOrderId, branch_id: BR_A }])

        const woRes = await db.query<{ id: string; branch_id: string }>(
          `SELECT id, branch_id FROM work_orders WHERE id = $1`,
          [workOrderId]
        )
        expect(woRes.rows).toEqual([{ id: workOrderId, branch_id: BR_A }])
      } finally {
        await db.close()
      }
    }, 240_000)

    test.each([
      {
        label: 'warehouse-less vehicle falls back to active default branch',
        vehicleWarehouseId: null as string | null,
        expectedBranchId: BR_A,
      },
      {
        label: 'vehicle with warehouse on non-default branch stamps that branch',
        vehicleWarehouseId: WH_A2 as string | null,
        expectedBranchId: BR_A2,
      },
    ])(
      'backfills vehicle sale and its payment: $label',
      async ({ vehicleWarehouseId, expectedBranchId }) => {
        const db = await createDbAt0142()
        const vehInvId = 'a8500000-0000-4000-8000-0000000000c1'
        const vehSaleId = 'a8000000-0000-4000-8000-0000000000c1'
        const vehSaleDetailId = 'a8510000-0000-4000-8000-0000000000c1'
        const vehPayId = 'a8200000-0000-4000-8000-0000000000c1'
        try {
          await seedPre0143Data(db)
          await db.query(
            `INSERT INTO vehicle_inventory (id, tenant_id, warehouse_id) VALUES ($1, $2, $3)`,
            [vehInvId, TENANT_A, vehicleWarehouseId]
          )
          await db.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, subtotal, total, status)
             VALUES ($1, $2, 'INV-VEH-REG', NULL, NULL, '4000.000', '4000.000', 'completed')`,
            [vehSaleId, TENANT_A]
          )
          await db.query(
            `INSERT INTO vehicle_sale_details (id, tenant_id, sale_id, vehicle_inventory_id)
             VALUES ($1, $2, $3, $4)`,
            [vehSaleDetailId, TENANT_A, vehSaleId, vehInvId]
          )
          await db.query(
            `INSERT INTO payments (id, tenant_id, sale_id, amount, method)
             VALUES ($1, $2, $3, '4000.000', 'cash')`,
            [vehPayId, TENANT_A, vehSaleId]
          )

          await applyStatements(db, statementsOf(MIGRATION_TAG))

          const res = await db.query<{ sale_branch: string; pay_branch: string }>(
            `SELECT s.branch_id AS sale_branch, p.branch_id AS pay_branch
               FROM sales s
               JOIN payments p ON p.tenant_id = s.tenant_id AND p.sale_id = s.id
              WHERE s.id = $1 AND p.id = $2`,
            [vehSaleId, vehPayId]
          )
          expect(res.rows).toEqual([
            { sale_branch: expectedBranchId, pay_branch: expectedBranchId },
          ])
        } finally {
          await db.close()
        }
      },
      240_000
    )

    it('backfills original_branch_id on a return against a service work-order invoice and installs the origin CHECK', async () => {
      const db = await createDbAt0142()
      const svcWoId = 'ac000000-0000-4000-8000-0000000000c2'
      const svcSaleId = 'a8000000-0000-4000-8000-0000000000c2'
      const svcRetSaleId = 'a8000000-0000-4000-8000-0000000000c3'
      try {
        await seedPre0143Data(db)
        await db.query(
          `INSERT INTO work_orders (id, tenant_id, order_no, warehouse_id, total)
           VALUES ($1, $2, 'WO-SVC-RET', NULL, '120.000')`,
          [svcWoId, TENANT_A]
        )
        await db.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, pos_opening_entry_id, work_order_id, subtotal, total, status)
           VALUES ($1, $3, 'INV-SVC-1', NULL, NULL, $4, '120.000', '120.000', 'completed'),
                  ($2, $3, 'RET-SVC-1', $5, NULL, NULL, '-120.000', '-120.000', 'completed')`,
          [svcSaleId, svcRetSaleId, TENANT_A, svcWoId, WH_A2]
        )
        await db.query(
          `UPDATE work_orders SET sale_id = $1 WHERE id = $2`,
          [svcSaleId, svcWoId]
        )
        await db.query(
          `UPDATE sales SET is_return = true, return_against = $1 WHERE id = $2`,
          [svcSaleId, svcRetSaleId]
        )

        await applyStatements(db, statementsOf(MIGRATION_TAG))

        const saleRes = await db.query<{
          id: string
          branch_id: string
          original_branch_id: string | null
        }>(
          `SELECT id, branch_id, original_branch_id FROM sales WHERE id IN ($1, $2) ORDER BY id`,
          [svcSaleId, svcRetSaleId]
        )
        expect(saleRes.rows).toEqual([
          { id: svcSaleId, branch_id: BR_A, original_branch_id: null },
          { id: svcRetSaleId, branch_id: BR_A2, original_branch_id: BR_A },
        ])

        const checkRes = await db.query<{ conname: string }>(
          `SELECT c.conname
             FROM pg_constraint c
             JOIN pg_class t ON t.oid = c.conrelid
             JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public'
              AND t.relname = 'sales'
              AND c.conname = 'sales_origin_branch_and_return_together_check'
              AND c.contype = 'c'`
        )
        expect(checkRes.rows).toEqual([{ conname: 'sales_origin_branch_and_return_together_check' }])
      } finally {
        await db.close()
      }
    }, 240_000)

    it('stamps a warehouse-less work order with NULL sale_id from the sale linked via sales.work_order_id without WORK_ORDER_SALE_BRANCH_MISMATCH', async () => {
      const db = await createDbAt0142()
      const oneWayWoId = 'ac000000-0000-4000-8000-0000000000c4'
      const oneWaySaleId = 'a8000000-0000-4000-8000-0000000000c4'
      try {
        await seedPre0143Data(db)
        await db.query(
          `INSERT INTO work_orders (id, tenant_id, order_no, warehouse_id, sale_id, total)
           VALUES ($1, $2, 'WO-ONEWAY-1', NULL, NULL, '175.000')`,
          [oneWayWoId, TENANT_A]
        )
        await db.query(
          `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, work_order_id, subtotal, total, status)
           VALUES ($1, $2, 'INV-ONEWAY-1', $3, $4, '175.000', '175.000', 'completed')`,
          [oneWaySaleId, TENANT_A, WH_A2, oneWayWoId]
        )

        await applyStatements(db, statementsOf(MIGRATION_TAG))

        const woRes = await db.query<{ branch_id: string }>(
          `SELECT branch_id FROM work_orders WHERE id = $1`,
          [oneWayWoId]
        )
        const saleRes = await db.query<{ branch_id: string }>(
          `SELECT branch_id FROM sales WHERE id = $1`,
          [oneWaySaleId]
        )
        expect(woRes.rows).toEqual([{ branch_id: BR_A2 }])
        expect(saleRes.rows).toEqual([{ branch_id: BR_A2 }])
      } finally {
        await db.close()
      }
    }, 240_000)

    const PREFLIGHT_ABORT_CASES: Array<{
      name: string
      expectedReason: string
      expectedTable: string
      targetRowId: string
      inject: (db: PGliteType) => Promise<void>
    }> = [
      {
        name: 'sale pos_opening_entry_id pointing to another tenant row',
        expectedReason: 'FOREIGN_OR_DANGLING_LINK',
        expectedTable: 'sales.pos_opening_entry_id',
        targetRowId: 'a8000000-0000-4000-8000-0000000000f1',
        inject: async (db) => {
          const userB = 'b2000000-0000-4000-8000-000000000001'
          const profB = 'b4000000-0000-4000-8000-000000000001'
          const openB = 'b7000000-0000-4000-8000-000000000001'
          await db.query(
            `INSERT INTO users (id, tenant_id, email, password_hash, full_name) VALUES ($1, $2, 'b@example.com', 'h', 'User B')`,
            [userB, TENANT_B]
          )
          await db.query(
            `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id) VALUES ($1, $2, 'Reg B', 'POSB', $3, $4)`,
            [profB, TENANT_B, WH_B1, BR_B]
          )
          await db.query(
            `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, status) VALUES ($1, $2, 'OPEN-B1', $3, $4, $5, 'open')`,
            [openB, TENANT_B, profB, userB, WH_B1]
          )
          await db.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, pos_opening_entry_id, subtotal, total, status)
             VALUES ($1, $2, 'INV-FOPEN', $3, '10.000', '10.000', 'completed')`,
            ['a8000000-0000-4000-8000-0000000000f1', TENANT_A, openB]
          )
        },
      },
      {
        name: 'sale warehouse_id pointing to another tenant row',
        expectedReason: 'FOREIGN_OR_DANGLING_LINK',
        expectedTable: 'sales.warehouse_id',
        targetRowId: 'a8000000-0000-4000-8000-0000000000f2',
        inject: async (db) => {
          await db.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, subtotal, total, status)
             VALUES ($1, $2, 'INV-FWH', $3, '10.000', '10.000', 'completed')`,
            ['a8000000-0000-4000-8000-0000000000f2', TENANT_A, WH_B1]
          )
        },
      },
      {
        name: 'purchase with dangling purchase_order_id',
        expectedReason: 'FOREIGN_OR_DANGLING_LINK',
        expectedTable: 'purchases.purchase_order_id',
        targetRowId: 'ab000000-0000-4000-8000-0000000000f3',
        inject: async (db) => {
          await db.query(
            `INSERT INTO purchases (id, tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, total)
             VALUES ($1, $2, 'PUR-DANGLE', '99999999-9999-4999-8999-999999999999', $3, $4, '50.000')`,
            ['ab000000-0000-4000-8000-0000000000f3', TENANT_A, SUP_A, WH_A1]
          )
        },
      },
      {
        name: 'work order linked to a sale in another branch',
        expectedReason: 'WORK_ORDER_SALE_BRANCH_MISMATCH',
        expectedTable: 'work_orders',
        targetRowId: 'ac000000-0000-4000-8000-0000000000f4',
        inject: async (db) => {
          const saleOtherBr = 'a8000000-0000-4000-8000-0000000000f4'
          await db.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, pos_opening_entry_id, subtotal, total, status)
             VALUES ($1, $2, 'INV-BR1', $3, '80.000', '80.000', 'completed')`,
            [saleOtherBr, TENANT_A, OPEN_A]
          )
          await db.query(
            `INSERT INTO work_orders (id, tenant_id, order_no, warehouse_id, sale_id, total)
             VALUES ($1, $2, 'WO-OTHER-BR', $3, $4, '80.000')`,
            ['ac000000-0000-4000-8000-0000000000f4', TENANT_A, WH_A2, saleOtherBr]
          )
        },
      },
      {
        name: 'refund whose original_sale_id != return return_against',
        expectedReason: 'REFUND_ORIGIN_MISMATCH',
        expectedTable: 'refunds',
        targetRowId: 'a8300000-0000-4000-8000-0000000000f5',
        inject: async (db) => {
          const otherOrigSale = 'a8000000-0000-4000-8000-0000000000f5'
          await db.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, subtotal, total, status)
             VALUES ($1, $2, 'INV-OTHER', $3, '40.000', '40.000', 'completed')`,
            [otherOrigSale, TENANT_A, WH_A1]
          )
          await db.query(
            `INSERT INTO refunds (id, tenant_id, sale_id, original_sale_id, amount, method)
             VALUES ($1, $2, $3, $4, '20.000', 'cash')`,
            ['a8300000-0000-4000-8000-0000000000f5', TENANT_A, SALE_RET_A, otherOrigSale]
          )
        },
      },
      {
        name: 'open shift whose warehouse != its profile warehouse',
        expectedReason: 'OPENING_WAREHOUSE_MISMATCH',
        expectedTable: 'pos_opening_entries',
        targetRowId: 'a7000000-0000-4000-8000-0000000000f6',
        inject: async (db) => {
          const whA1Alt = 'a3000000-0000-4000-8000-0000000000f6'
          await db.query(
            `INSERT INTO warehouses (id, tenant_id, name, code, branch_id) VALUES ($1, $2, 'WH1-ALT', 'WH1B', $3)`,
            [whA1Alt, TENANT_A, BR_A]
          )
          await db.query(
            `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, status)
             VALUES ($1, $2, 'OPEN-MISMATCH', $3, $4, $5, 'open')`,
            ['a7000000-0000-4000-8000-0000000000f6', TENANT_A, PROF_A, USER_A, whA1Alt]
          )
        },
      },
      {
        name: 'tenant whose default branch is inactive',
        expectedReason: 'NO_ACTIVE_DEFAULT',
        expectedTable: 'day_end_sessions',
        targetRowId: DAYEND_A,
        inject: async (db) => {
          await db.query(
            `UPDATE branches SET is_active = false WHERE id = $1 AND tenant_id = $2`,
            [BR_A, TENANT_A]
          )
        },
      },
      {
        name: 'vehicle_inventory warehouse_id pointing to another tenant row',
        expectedReason: 'FOREIGN_OR_DANGLING_LINK',
        expectedTable: 'vehicle_inventory.warehouse_id',
        targetRowId: 'a8500000-0000-4000-8000-0000000000f7',
        inject: async (db) => {
          const vehInvId = 'a8500000-0000-4000-8000-0000000000f7'
          const vehSaleId = 'a8000000-0000-4000-8000-0000000000f7'
          const vehDetailId = 'a8510000-0000-4000-8000-0000000000f7'
          await db.query(
            `INSERT INTO vehicle_inventory (id, tenant_id, warehouse_id) VALUES ($1, $2, $3)`,
            [vehInvId, TENANT_A, WH_B1]
          )
          await db.query(
            `INSERT INTO sales (id, tenant_id, invoice_no, warehouse_id, subtotal, total, status)
             VALUES ($1, $2, 'INV-VEH-FWH', NULL, '3000.000', '3000.000', 'completed')`,
            [vehSaleId, TENANT_A]
          )
          await db.query(
            `INSERT INTO vehicle_sale_details (id, tenant_id, sale_id, vehicle_inventory_id)
             VALUES ($1, $2, $3, $4)`,
            [vehDetailId, TENANT_A, vehSaleId, vehInvId]
          )
        },
      },
    ]

    test.each(PREFLIGHT_ABORT_CASES)(
      'aborts preflight and rolls back whole 0143 migration for $name',
      async ({ expectedReason, expectedTable, targetRowId, inject }) => {
        const badDb = await createDbAt0142()
        try {
          await seedPre0143Data(badDb)
          await inject(badDb)

          let caughtError: Error | null = null
          try {
            await applyStatements(badDb, statementsOf(MIGRATION_TAG))
          } catch (err) {
            caughtError = err as Error
          }
          expect(caughtError).not.toBeNull()
          expect(caughtError!.message).toContain('Station 1.8 branch contract preflight failed')
          expect(caughtError!.message).toContain(expectedReason)
          expect(caughtError!.message).toContain(expectedTable)
          expect(caughtError!.message).toContain(TENANT_A)
          expect(caughtError!.message).toContain(targetRowId)

          // Whole migration transaction rolled back: branch_id was not added
          const colCheck = await badDb.query(
            `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales' AND column_name = 'branch_id'`
          )
          expect(colCheck.rows).toHaveLength(0)
        } finally {
          await badDb.close()
        }
      },
      240_000
    )
  })
})
