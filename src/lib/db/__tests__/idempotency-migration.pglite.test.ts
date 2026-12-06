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
const MIGRATION_TAG = '0140_sale_idempotency_and_document_counters'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333333'
const VALID_HASH = 'a'.repeat(64)

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function applyMigration(pglite: PGliteType, tag: string): Promise<void> {
  await pglite.exec('BEGIN')
  try {
    for (const piece of statementsOf(tag)) {
      await pglite.exec(piece)
    }
    await pglite.exec('COMMIT')
  } catch (err) {
    await pglite.exec('ROLLBACK')
    throw err
  }
}

describe('migration 0140: idempotency_keys, document_counters, and sales unique invoice index (PGlite)', () => {
  it('applies all journaled migrations from an empty database and creates the 0140 objects', async () => {
    const freshDb = await createMigratedPglite()
    try {
      const regRes = await freshDb.query<{
        idempotency_keys: string | null
        document_counters: string | null
        sales_uidx: string | null
      }>(`
        SELECT
          to_regclass('public.idempotency_keys')::text AS idempotency_keys,
          to_regclass('public.document_counters')::text AS document_counters,
          to_regclass('public.sales_tenant_invoice_no_uidx')::text AS sales_uidx
      `)

      expect(regRes.rows[0]).toEqual({
        idempotency_keys: 'idempotency_keys',
        document_counters: 'document_counters',
        sales_uidx: 'sales_tenant_invoice_no_uidx',
      })
    } finally {
      await freshDb.close()
    }
  }, 240_000)

  describe('upgrade path from 0139 to 0140', () => {
    let pglite: PGliteType

    beforeAll(async () => {
      pglite = new PGlite()
      const journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8')) as {
        entries: Array<{ tag: string }>
      }
      const tags = journal.entries.map((e) => e.tag)
      const index = tags.indexOf(MIGRATION_TAG)
      expect(index).toBeGreaterThan(0)

      for (const tag of tags.slice(0, index)) {
        await applyMigration(pglite, tag)
      }

      await pglite.query(
        `INSERT INTO tenants (id, name, slug, email)
         VALUES ($1, 'Migration Tenant A', 'mig-0140-a', 'a@example.com'),
                ($2, 'Migration Tenant B', 'mig-0140-b', 'b@example.com')`,
        [TENANT_A, TENANT_B]
      )
    }, 240_000)

    afterAll(async () => {
      if (pglite) await pglite.close()
    })

    it('aborts migration 0140 when a tenant already has duplicate (tenant_id, invoice_no)', async () => {
      await pglite.query(
        `INSERT INTO sales (tenant_id, invoice_no) VALUES ($1, 'INV-000001'), ($1, 'INV-000001')`,
        [TENANT_A]
      )

      try {
        await expect(applyMigration(pglite, MIGRATION_TAG)).rejects.toThrow(
          /Duplicate \(tenant_id, invoice_no\)/
        )
      } finally {
        await pglite.query(`DELETE FROM sales WHERE tenant_id = $1`, [TENANT_A])
      }
    })

    it('aborts migration 0140 when an invoice number has more than 18 digits', async () => {
      await pglite.query(
        `INSERT INTO sales (tenant_id, invoice_no) VALUES ($1, 'INV-1234567890123456789')`,
        [TENANT_A]
      )

      try {
        await expect(applyMigration(pglite, MIGRATION_TAG)).rejects.toThrow(/more than 18 digits/)
      } finally {
        await pglite.query(`DELETE FROM sales WHERE tenant_id = $1`, [TENANT_A])
      }
    })

    it('seeds INV, RTN, and VS counters from existing sales and ignores non-matching prefixes', async () => {
      await pglite.query(
        `INSERT INTO sales (tenant_id, invoice_no)
         VALUES ($1, 'INV-000007'),
                ($1, 'RTN-000002'),
                ($1, 'VS-000003'),
                ($1, 'INV-000003'),
                ($1, 'X-12')`,
        [TENANT_A]
      )

      await applyMigration(pglite, MIGRATION_TAG)

      const countersRes = await pglite.query<{ series: string; last_value: string }>(
        `SELECT series, last_value::text
         FROM document_counters
         WHERE tenant_id = $1
         ORDER BY series`,
        [TENANT_A]
      )

      expect(countersRes.rows).toEqual([
        { series: 'INV', last_value: '7' },
        { series: 'RTN', last_value: '2' },
        { series: 'VS', last_value: '3' },
      ])
    })

    it('enforces sales_tenant_invoice_no_uidx within one tenant while allowing the same invoice_no in another tenant', async () => {
      await expect(
        pglite.query(`INSERT INTO sales (tenant_id, invoice_no) VALUES ($1, 'INV-000007')`, [
          TENANT_A,
        ])
      ).rejects.toMatchObject({ code: '23505' })

      await expect(
        pglite.query(`INSERT INTO sales (tenant_id, invoice_no) VALUES ($1, 'INV-000007')`, [
          TENANT_B,
        ])
      ).resolves.toBeDefined()
    })

    test.each([
      {
        scenario: 'done row with NULL response_status violates status-response check constraint',
        key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        status: 'done',
        responseStatus: null,
        responseBody: '{"ok":true}',
      },
      {
        scenario: 'in_progress row with non-NULL response_body violates status-response check constraint',
        key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        status: 'in_progress',
        responseStatus: null,
        responseBody: '{"ok":true}',
      },
    ])('rejects invalid idempotency_keys row: $scenario', async ({ key, status, responseStatus, responseBody }) => {
      await expect(
        pglite.query(
          `INSERT INTO idempotency_keys (tenant_id, scope, key, user_id, request_hash, status, response_status, response_body)
           VALUES ($1, 'sale.create', $2, $3, $4, $5, $6, $7::jsonb)`,
          [TENANT_A, key, USER_A, VALID_HASH, status, responseStatus, responseBody]
        )
      ).rejects.toMatchObject({ code: '23514' })
    })

    it('accepts valid in_progress and done rows in idempotency_keys', async () => {
      await pglite.query(
        `INSERT INTO idempotency_keys (tenant_id, scope, key, user_id, request_hash, status, response_status, response_body)
         VALUES ($1, 'sale.create', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', $2, $3, 'in_progress', NULL, NULL),
                ($1, 'sale.create', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', $2, $3, 'done', 201, '{"id":"s1"}'::jsonb)`,
        [TENANT_A, USER_A, VALID_HASH]
      )

      const res = await pglite.query<{
        status: string
        response_status: number | null
        response_body: unknown
      }>(
        `SELECT status, response_status, response_body
         FROM idempotency_keys
         WHERE tenant_id = $1
         ORDER BY key`,
        [TENANT_A]
      )

      expect(res.rows).toEqual([
        { status: 'in_progress', response_status: null, response_body: null },
        { status: 'done', response_status: 201, response_body: { id: 's1' } },
      ])
    })
  })
})
