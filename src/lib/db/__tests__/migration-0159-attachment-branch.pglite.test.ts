/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.4): migration 0159_attachment_branch_scope.
 *
 * The migration adds the branch of the document an attachment belongs to:
 *
 *   - the column `files.branch_id` with the foreign key to
 *     `branches(tenant_id, id)`;
 *   - the index `idx_files_tenant_branch` and the index
 *     `idx_files_tenant_attached`;
 *   - the backfill of the five branch-parented types (purchase,
 *     purchase-order, work_order, inspection, estimate);
 *   - the private flag of the same five types.
 *
 * A row whose parent cannot be resolved keeps a NULL branch: the row is
 * company-only until a human resolves it, and the resolver of section 2.3
 * never answers it as a row of no branch.
 *
 * The test also pins the place of the migration in the journal: it applies
 * after 0158_salon_automatic_commission, its index is contiguous, and its
 * `when` is greater than the `when` of every earlier entry.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const MIGRATION_TAG = '0159_attachment_branch_scope'

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACT = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const BRANCH_B = '33333333-3333-4333-8333-333333333332'
const WH_A = '44444444-4444-4444-8444-444444444441'
const WH_B = '44444444-4444-4444-8444-444444444442'
const SUPPLIER = '55555555-5555-4555-8555-555555555551'
const VEHICLE = '66666666-6666-4666-8666-666666666661'

const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const PURCHASE_B = 'a1000000-0000-4000-8000-000000000002'
const PO_A = 'a2000000-0000-4000-8000-000000000001'
const PO_B = 'a2000000-0000-4000-8000-000000000002'
const WO_A = 'a3000000-0000-4000-8000-000000000001'
const WO_B = 'a3000000-0000-4000-8000-000000000002'
const INSPECTION_A = 'a4000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'a5000000-0000-4000-8000-000000000001'
const ESTIMATE_NO_WAREHOUSE = 'a5000000-0000-4000-8000-000000000002'

const FILE_PURCHASE_A = 'b1000000-0000-4000-8000-000000000001'
const FILE_PURCHASE_B = 'b1000000-0000-4000-8000-000000000002'
const FILE_PO_A = 'b2000000-0000-4000-8000-000000000001'
const FILE_PO_B = 'b2000000-0000-4000-8000-000000000002'
const FILE_WO_A = 'b3000000-0000-4000-8000-000000000001'
const FILE_INSPECTION_A = 'b4000000-0000-4000-8000-000000000001'
const FILE_ESTIMATE_A = 'b5000000-0000-4000-8000-000000000001'
const FILE_ESTIMATE_NO_WAREHOUSE = 'b5000000-0000-4000-8000-000000000002'
const FILE_REQUISITION = 'b6000000-0000-4000-8000-000000000001'
const FILE_VEHICLE_TYPE = 'b7000000-0000-4000-8000-000000000001'

interface JournalEntry {
  idx: number
  version: string
  when: number
  tag: string
  breakpoints: boolean
}

function readJournal(): JournalEntry[] {
  const journalPath = path.join(process.cwd(), 'drizzle', 'meta', '_journal.json')
  const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as { entries: JournalEntry[] }
  return journal.entries
}

describe('Station 1.9c.iv: migration 0159_attachment_branch_scope (PGlite)', () => {
  let pglite: PGliteType
  const journal = readJournal()

  beforeAll(async () => {
    pglite = new PGlite()
    const drizzleDir = path.join(process.cwd(), 'drizzle')

    // Every migration of the journal, in the order of the journal, except the
    // one under test: the rows are seeded between them.
    for (const entry of journal) {
      if (entry.tag === MIGRATION_TAG) continue
      const statements = fs
        .readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      for (const statement of statements) {
        await pglite.exec(statement)
      }
    }

    await pglite.query(
      "INSERT INTO tenants (id, name, slug, email) VALUES ($1, 'Mig 0155 Co', 'mig0155-co', 'mig@test.com')",
      [TENANT]
    )
    await pglite.query(
      "INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES ($1, $2, 'Main', 'auto_service', true, true)",
      [ACT, TENANT]
    )
    await pglite.query(
      "INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES ($1, $3, $4, 'Branch A', 'BR-A', true, true), ($2, $3, $4, 'Branch B', 'BR-B', false, true)",
      [BRANCH_A, BRANCH_B, TENANT, ACT]
    )
    await pglite.query(
      "INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES ($1, $3, $4, 'WH A', 'WH-A', true, true), ($2, $3, $5, 'WH B', 'WH-B', false, true)",
      [WH_A, WH_B, TENANT, BRANCH_A, BRANCH_B]
    )
    await pglite.query(
      "INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $2, 'Supplier 1')",
      [SUPPLIER, TENANT]
    )
    await pglite.query(
      "INSERT INTO vehicles (id, tenant_id, make, model, license_plate) VALUES ($1, $2, 'Toyota', 'Corolla', 'TEST-1')",
      [VEHICLE, TENANT]
    )

    // Two branches, two documents of every branch-parented type.
    await pglite.query(
      "INSERT INTO purchases (id, tenant_id, purchase_no, branch_id, is_return) VALUES ($1, $3, 'PI-000001', $4, false), ($2, $3, 'PI-000002', $5, false)",
      [PURCHASE_A, PURCHASE_B, TENANT, BRANCH_A, BRANCH_B]
    )
    await pglite.query(
      "INSERT INTO purchase_orders (id, tenant_id, order_no, supplier_id, warehouse_id, branch_id) VALUES ($1, $3, 'PO-000001', $4, $5, $6), ($2, $3, 'PO-000002', $4, $7, $8)",
      [PO_A, PO_B, TENANT, SUPPLIER, WH_A, BRANCH_A, WH_B, BRANCH_B]
    )
    await pglite.query(
      "INSERT INTO work_orders (id, tenant_id, order_no, branch_id) VALUES ($1, $3, 'WO-000001', $4), ($2, $3, 'WO-000002', $5)",
      [WO_A, WO_B, TENANT, BRANCH_A, BRANCH_B]
    )
    await pglite.query(
      "INSERT INTO vehicle_inspections (id, tenant_id, work_order_id, vehicle_id) VALUES ($1, $2, $3, $4)",
      [INSPECTION_A, TENANT, WO_A, VEHICLE]
    )
    await pglite.query(
      "INSERT INTO insurance_estimates (id, tenant_id, estimate_no, warehouse_id) VALUES ($1, $3, 'EST-000001', $4), ($2, $3, 'EST-000002', NULL)",
      [ESTIMATE_A, ESTIMATE_NO_WAREHOUSE, TENANT, WH_A]
    )

    // The attachments, written before the migration: no branch stamp at all.
    await pglite.query(
      "INSERT INTO files (id, tenant_id, file_name, file_url, file_size, file_type, is_private, attached_to_type, attached_to_id) VALUES ($1, $9, 'purchase-a.png', 'https://cdn.example.com/mig0155-co/ab/purchase-a.png', 1024, 'image/png', false, 'purchase', $10), ($2, $9, 'purchase-b.png', 'https://cdn.example.com/mig0155-co/ab/purchase-b.png', 1024, 'image/png', false, 'purchase', $11), ($3, $9, 'po-a.png', 'https://cdn.example.com/mig0155-co/ab/po-a.png', 1024, 'image/png', false, 'purchase-order', $12), ($4, $9, 'po-b.png', 'https://cdn.example.com/mig0155-co/ab/po-b.png', 1024, 'image/png', false, 'purchase-order', $13), ($5, $9, 'wo-a.png', 'https://cdn.example.com/mig0155-co/ab/wo-a.png', 1024, 'image/png', false, 'work_order', $14), ($6, $9, 'inspection-a.png', 'https://cdn.example.com/mig0155-co/ab/inspection-a.png', 1024, 'image/png', false, 'inspection', $15), ($7, $9, 'estimate-a.png', 'https://cdn.example.com/mig0155-co/ab/estimate-a.png', 1024, 'image/png', false, 'estimate', $16), ($8, $9, 'estimate-no-warehouse.png', 'https://cdn.example.com/mig0155-co/ab/estimate-no-warehouse.png', 1024, 'image/png', false, 'estimate', $17), ($18, $9, 'requisition.pdf', 'https://cdn.example.com/mig0155-co/ab/requisition.pdf', 1024, 'application/pdf', false, 'purchase-requisition', NULL), ($19, $9, 'diagram.png', 'https://cdn.example.com/mig0155-co/ab/diagram.png', 1024, 'image/png', false, 'vehicle-type', NULL)",
      [
        FILE_PURCHASE_A, FILE_PURCHASE_B, FILE_PO_A, FILE_PO_B, FILE_WO_A,
        FILE_INSPECTION_A, FILE_ESTIMATE_A, FILE_ESTIMATE_NO_WAREHOUSE,
        TENANT,
        PURCHASE_A, PURCHASE_B, PO_A, PO_B, WO_A, INSPECTION_A, ESTIMATE_A,
        ESTIMATE_NO_WAREHOUSE,
        FILE_REQUISITION, FILE_VEHICLE_TYPE,
      ]
    )

    // Now the migration under test.
    const statements = fs
      .readFileSync(path.join(drizzleDir, `${MIGRATION_TAG}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const statement of statements) {
      await pglite.exec(statement)
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('is journaled after 0158_salon_automatic_commission, with a contiguous index and a greater when', () => {
    const index = journal.findIndex((entry) => entry.tag === MIGRATION_TAG)
    expect(index).toBeGreaterThan(-1)

    const entry = journal[index]
    const previous = journal[index - 1]

    // The migration of the language of the accounts is the one before it: the
    // branch of this worktree was rebased on main after 0154.
    expect(previous.tag).toBe('0158_salon_automatic_commission')
    expect(entry.idx).toBe(previous.idx + 1)
    expect(entry.when).toBeGreaterThan(previous.when)

    // The when of every earlier entry is smaller.
    for (const earlier of journal.slice(0, index)) {
      expect(entry.when).toBeGreaterThan(earlier.when)
    }

    // The migration under test is not the last one of the journal any more:
    // a later station appends its own entries, and every entry that follows
    // keeps the order of the journal (the same rule migrations-integrity
    // applies to the whole file).
    for (const [offset, later] of journal.slice(index + 1).entries()) {
      expect(later.idx).toBe(entry.idx + offset + 1)
      expect(later.when).toBeGreaterThan(entry.when)
    }
  })

  it('adds the column, the foreign key and the two indexes', async () => {
    const column = await pglite.query<{ column_name: string; data_type: string; is_nullable: string }>(
      "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'files' AND column_name = 'branch_id'"
    )
    expect(column.rows).toHaveLength(1)
    expect(column.rows[0].data_type).toBe('uuid')
    expect(column.rows[0].is_nullable).toBe('YES')

    const constraint = await pglite.query<{
      conname: string
      contype: string
      columns: string[]
      referenced_table: string
      referenced_columns: string[]
    }>(
      "SELECT con.conname AS conname, con.contype::text AS contype, (SELECT array_agg(att.attname ORDER BY att.attname) FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum) AS columns, c2.relname AS referenced_table, (SELECT array_agg(att2.attname ORDER BY att2.attname) FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute att2 ON att2.attrelid = con.confrelid AND att2.attnum = k.attnum) AS referenced_columns FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_class c2 ON c2.oid = con.confrelid WHERE con.conname = 'files_tenant_branch_fk'"
    )
    expect(constraint.rows).toHaveLength(1)
    expect(constraint.rows[0].contype).toBe('f')
    expect(constraint.rows[0].referenced_table).toBe('branches')
    expect([...constraint.rows[0].columns].sort()).toEqual(['branch_id', 'tenant_id'])
    expect([...constraint.rows[0].referenced_columns].sort()).toEqual(['id', 'tenant_id'])

    const indexes = await pglite.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'files'"
    )
    const names = new Set(indexes.rows.map((row) => row.indexname))
    expect(names.has('idx_files_tenant_branch')).toBe(true)
    expect(names.has('idx_files_tenant_attached')).toBe(true)
  })

  it('adds the private copy, its verified date, the durable link mark and the private copy of a legacy photo', async () => {
    const columns = await pglite.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
      "SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE (table_name = 'files' AND column_name IN ('private_file_url', 'private_copied_at', 'linked_from_file_id', 'link_source_branch_id')) OR (table_name = 'inspection_photos' AND column_name IN ('private_photo_url', 'private_copied_at'))"
    )
    const byColumn = new Map(columns.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]))

    expect(byColumn.get('files.private_file_url')?.data_type).toBe('text')
    expect(byColumn.get('files.private_file_url')?.is_nullable).toBe('YES')
    expect(byColumn.get('files.private_copied_at')?.data_type).toBe('timestamp without time zone')
    expect(byColumn.get('files.linked_from_file_id')?.data_type).toBe('uuid')
    expect(byColumn.get('files.linked_from_file_id')?.is_nullable).toBe('YES')
    expect(byColumn.get('files.link_source_branch_id')?.data_type).toBe('uuid')
    expect(byColumn.get('inspection_photos.private_photo_url')?.data_type).toBe('text')
    expect(byColumn.get('inspection_photos.private_copied_at')?.data_type).toBe('timestamp without time zone')

    // The mark of a link carries NO foreign key (review round 3, finding 2):
    // `ON DELETE SET NULL` erased it when the source was deleted, and the
    // linked row then followed the branch of the estimate it was linked to.
    const link = await pglite.query<{ conname: string }>(
      "SELECT con.conname AS conname FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN unnest(con.conkey) AS k(attnum) ON true JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum WHERE c.relname = 'files' AND con.contype = 'f' AND att.attname = 'linked_from_file_id'"
    )
    expect(link.rows).toEqual([])

    // Every row written before the migration keeps a NULL private copy, no date
    // of copy and no link mark: the copy script fills them.
    const rows = await pglite.query<{
      private_file_url: string | null
      private_copied_at: string | null
      linked_from_file_id: string | null
      link_source_branch_id: string | null
    }>(
      "SELECT private_file_url, private_copied_at, linked_from_file_id, link_source_branch_id FROM files"
    )
    expect(rows.rows.length).toBeGreaterThan(0)
    for (const row of rows.rows) {
      expect(row.private_file_url).toBeNull()
      expect(row.private_copied_at).toBeNull()
      expect(row.linked_from_file_id).toBeNull()
      expect(row.link_source_branch_id).toBeNull()
    }
  })

  it('backfills the branch of the five branch-parented types', async () => {
    const res = await pglite.query<{ id: string; branch_id: string | null }>(
      "SELECT id, branch_id FROM files ORDER BY id"
    )
    const branchOf = new Map<string, string | null>(
      res.rows.map((row) => [row.id, row.branch_id])
    )

    expect(branchOf.get(FILE_PURCHASE_A)).toBe(BRANCH_A)
    expect(branchOf.get(FILE_PURCHASE_B)).toBe(BRANCH_B)
    expect(branchOf.get(FILE_PO_A)).toBe(BRANCH_A)
    expect(branchOf.get(FILE_PO_B)).toBe(BRANCH_B)
    expect(branchOf.get(FILE_WO_A)).toBe(BRANCH_A)
    expect(branchOf.get(FILE_INSPECTION_A)).toBe(BRANCH_A)
    expect(branchOf.get(FILE_ESTIMATE_A)).toBe(BRANCH_A)
  })

  it('leaves a row whose parent cannot be resolved without a branch', async () => {
    const res = await pglite.query<{ branch_id: string | null }>(
      "SELECT branch_id FROM files WHERE id = $1",
      [FILE_ESTIMATE_NO_WAREHOUSE]
    )
    expect(res.rows[0].branch_id).toBeNull()
  })

  it('does not stamp the rows of the other families', async () => {
    const res = await pglite.query<{ id: string; branch_id: string | null }>(
      "SELECT id, branch_id FROM files WHERE id = ANY($1::uuid[]) ORDER BY id",
      [[FILE_REQUISITION, FILE_VEHICLE_TYPE]]
    )
    expect(res.rows).toHaveLength(2)
    for (const row of res.rows) {
      expect(row.branch_id).toBeNull()
    }
  })

  it('flips the private flag of the five types only', async () => {
    const res = await pglite.query<{ attached_to_type: string; is_private: boolean }>(
      "SELECT attached_to_type, is_private FROM files ORDER BY attached_to_type"
    )
    const byType = new Map<string, boolean>(
      res.rows.map((row) => [row.attached_to_type, row.is_private])
    )

    for (const type of ['purchase', 'purchase-order', 'work_order', 'inspection', 'estimate']) {
      expect(byType.get(type)).toBe(true)
    }
    // The company-only family and the master data keep the public flag.
    expect(byType.get('purchase-requisition')).toBe(false)
    expect(byType.get('vehicle-type')).toBe(false)
  })

  it('keeps the mark of a link and the scope of its source when the source is deleted', async () => {
    const FILE_LINK = 'b8000000-0000-4000-8000-000000000001'
    await pglite.query(
      "INSERT INTO files (id, tenant_id, file_name, file_url, file_size, file_type, is_private, attached_to_type, attached_to_id, branch_id, linked_from_file_id) VALUES ($1, $2, 'link.png', 'https://cdn.example.com/mig0155-co/ab/link.png', 1024, 'image/png', true, 'estimate', $3, $4, $5)",
      [FILE_LINK, TENANT, ESTIMATE_A, BRANCH_A, FILE_PURCHASE_B]
    )
    await pglite.query(
      'UPDATE files SET link_source_branch_id = $1 WHERE id = $2',
      [BRANCH_A, FILE_LINK]
    )

    await pglite.query('DELETE FROM files WHERE id = $1', [FILE_PURCHASE_B])

    const row = await pglite.query<{ linked_from_file_id: string | null; link_source_branch_id: string | null }>(
      'SELECT linked_from_file_id, link_source_branch_id FROM files WHERE id = $1',
      [FILE_LINK]
    )
    expect(row.rows[0].linked_from_file_id).toBe(FILE_PURCHASE_B)
    expect(row.rows[0].link_source_branch_id).toBe(BRANCH_A)
  })
})
