/** @jest-environment node */

/**
 * Every column declared in src/lib/db/schema.ts must match the nullability
 * of the corresponding column in the migrated PostgreSQL catalog
 * (`information_schema.columns.is_nullable`).
 *
 * Stage B updated the database via migration 0135 (owner decision A) to match
 * the 47 `.notNull()` columns already declared in schema.ts, using the drift
 * inventory in docs/pospay/specs/snapshot-repair-drift.txt so `npm run db:generate`
 * stays clean.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { isTable } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

interface CatalogColumnRow {
  table_name: string
  column_name: string
  is_nullable: 'YES' | 'NO'
}

let pglite: PGliteType

describe('schema.ts column nullability parity (PGlite catalog)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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

    // Station 4.5 keeps its migration unnumbered: the draft of the spec is
    // applied by hand on top of the journaled migrations, so the catalog the
    // tests read has to carry it too.
    await applySalon45Draft(pglite)
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('matches information_schema.columns.is_nullable for every column in schema.ts', async () => {
    const res = await pglite.query<CatalogColumnRow>(`
      SELECT c.table_name, c.column_name, c.is_nullable
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
      WHERE c.table_schema = 'public'
        AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name, c.ordinal_position
    `)

    const catalogColumns = new Map<string, CatalogColumnRow>()
    for (const row of res.rows) {
      catalogColumns.set(`${row.table_name}.${row.column_name}`, row)
    }

    const missingInCatalog: string[] = []
    const nullabilityMismatches: string[] = []
    const schemaKeys = new Set<string>()

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)

      for (const col of cfg.columns) {
        const key = `${cfg.name}.${col.name}`
        schemaKeys.add(key)

        const catalogCol = catalogColumns.get(key)
        if (!catalogCol) {
          missingInCatalog.push(key)
          continue
        }

        const dbNotNull = catalogCol.is_nullable === 'NO'
        if (col.notNull !== dbNotNull) {
          nullabilityMismatches.push(
            `${key}: notNull mismatch (schema.ts notNull=${col.notNull}, catalog is_nullable=${catalogCol.is_nullable})`
          )
        }
      }
    }

    const unexpectedDbOnlyColumns: string[] = []
    for (const row of res.rows) {
      const key = `${row.table_name}.${row.column_name}`
      if (!schemaKeys.has(key)) {
        unexpectedDbOnlyColumns.push(key)
      }
    }

    expect(missingInCatalog).toEqual([])
    expect(nullabilityMismatches).toEqual([])
    expect(unexpectedDbOnlyColumns).toEqual([])
  })
})
