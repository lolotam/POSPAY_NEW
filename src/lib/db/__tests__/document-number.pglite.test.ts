/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'

describe('nextDocumentNumber (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'DocNum Tenant A',
        slug: 'docnum-tenant-a',
        email: 'a@example.com',
      },
      {
        id: TENANT_B_ID,
        name: 'DocNum Tenant B',
        slug: 'docnum-tenant-b',
        email: 'b@example.com',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    await testDb.delete(schema.purchaseRequisitions)
    await testDb.delete(schema.workOrders)
  })

  test.each<{
    scenario: string
    prefix: string
    seedRows: Array<{ tenantId: string; requisitionNo: string }>
    expected: string
  }>([
    {
      scenario: 'empty table returns prefix plus 1 left-padded to series pad',
      prefix: 'X-',
      seedRows: [],
      expected: 'X-001',
    },
    {
      scenario: 'numeric max beyond pad width returns 1001 instead of sticking at 999',
      prefix: 'X-',
      seedRows: [
        { tenantId: TENANT_A_ID, requisitionNo: 'X-999' },
        { tenantId: TENANT_A_ID, requisitionNo: 'X-1000' },
      ],
      expected: 'X-1001',
    },
    {
      scenario: 'rows of another tenant are ignored',
      prefix: 'X-',
      seedRows: [
        { tenantId: TENANT_B_ID, requisitionNo: 'X-050' },
        { tenantId: TENANT_A_ID, requisitionNo: 'X-002' },
      ],
      expected: 'X-003',
    },
    {
      scenario: 'non-numeric suffixes are ignored',
      prefix: 'X-',
      seedRows: [
        { tenantId: TENANT_A_ID, requisitionNo: 'X-ABC' },
        { tenantId: TENANT_A_ID, requisitionNo: 'X-12a' },
        { tenantId: TENANT_A_ID, requisitionNo: 'X-004' },
      ],
      expected: 'X-005',
    },
    {
      scenario: 'prefix containing underscore and percent is treated literally not as wildcard',
      prefix: 'A_B%-',
      seedRows: [
        { tenantId: TENANT_A_ID, requisitionNo: 'AXB12-009' },
        { tenantId: TENANT_A_ID, requisitionNo: 'AXB%-009' },
      ],
      expected: 'A_B%-001',
    },
    {
      scenario: 'rows with a different prefix are ignored',
      prefix: 'X-',
      seedRows: [{ tenantId: TENANT_A_ID, requisitionNo: 'Y-900' }],
      expected: 'X-001',
    },
  ])('$scenario', async ({ prefix, seedRows, expected }) => {
    if (seedRows.length > 0) {
      await testDb.insert(schema.purchaseRequisitions).values(seedRows)
    }

    const next = await testDb.transaction((tx) =>
      nextDocumentNumber(tx as never, TENANT_A_ID, DOCUMENT_SERIES.purchaseRequisition, prefix)
    )

    expect(next).toBe(expected)
  })

  it('series without built-in prefix called without prefix argument rejects with needs a prefix', async () => {
    await expect(
      testDb.transaction((tx) =>
        nextDocumentNumber(tx as never, TENANT_A_ID, DOCUMENT_SERIES.purchaseRequisition)
      )
    ).rejects.toThrow(/needs a prefix/)
  })

  it('series with built-in prefix works when prefix argument is omitted', async () => {
    await testDb.insert(schema.workOrders).values({
      tenantId: TENANT_A_ID,
      orderNo: 'WO-000001',
    })

    const next = await testDb.transaction((tx) =>
      nextDocumentNumber(tx as never, TENANT_A_ID, DOCUMENT_SERIES.workOrder)
    )

    expect(next).toBe('WO-000002')
  })
})
