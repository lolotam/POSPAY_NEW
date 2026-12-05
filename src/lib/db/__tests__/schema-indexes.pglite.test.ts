/** @jest-environment node */

/**
 * Every non-primary-key index and unique constraint created by migrations 0000-0131
 * must be declared in src/lib/db/schema.ts with the same name and unique flag.
 *
 * Stage A aligned schema.ts with all database-only indexes/unique constraints from
 * docs/pospay/specs/snapshot-repair-drift.txt so `npm run db:generate` stays clean.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { isTable } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

// Tables that exist in migrations but are not yet declared in schema.ts (deferred to later stages).
const DEFERRED_DB_ONLY_TABLES = new Set(['rate_limit_attempts'])

type DbIndexRow = {
  table_name: string
  index_name: string
  is_unique: boolean
}

type DbUniqueConstraintRow = {
  table_name: string
  constraint_name: string
}

let pglite: PGliteType

describe('schema.ts index & unique constraint parity (PGlite catalog)', () => {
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
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  function collectSchemaIndexesByTable(): Map<string, Map<string, boolean>> {
    const byTable = new Map<string, Map<string, boolean>>()

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)
      const declared = new Map<string, boolean>()

      for (const idx of cfg.indexes) {
        if (idx.config.name) {
          declared.set(idx.config.name, idx.config.unique)
        }
      }

      for (const uq of cfg.uniqueConstraints) {
        if (uq.name) {
          declared.set(uq.name, true)
        }
      }

      for (const col of cfg.columns) {
        if (col.isUnique) {
          const name = col.uniqueName ?? `${cfg.name}_${col.name}_unique`
          declared.set(name, true)
        }
      }

      byTable.set(cfg.name, declared)
    }

    return byTable
  }

  it('declares every non-primary-key index and unique constraint from the migrated database', async () => {
    const schemaByTable = collectSchemaIndexesByTable()

    for (const deferredTable of DEFERRED_DB_ONLY_TABLES) {
      expect(schemaByTable.has(deferredTable)).toBe(false)
    }

    const idxRes = await pglite.query<DbIndexRow>(`
      SELECT
        t.relname AS table_name,
        i.relname AS index_name,
        ix.indisunique AS is_unique
      FROM pg_index ix
      JOIN pg_class i ON i.oid = ix.indexrelid
      JOIN pg_class t ON t.oid = ix.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relkind = 'r'
        AND NOT ix.indisprimary
      ORDER BY t.relname, i.relname
    `)

    const uqRes = await pglite.query<DbUniqueConstraintRow>(`
      SELECT
        t.relname AS table_name,
        c.conname AS constraint_name
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relkind = 'r'
        AND c.contype = 'u'
      ORDER BY t.relname, c.conname
    `)

    const missingInSchema: Array<{ table: string; name: string; unique: boolean }> = []
    const uniqueFlagMismatches: Array<{
      table: string
      name: string
      dbUnique: boolean
      schemaUnique: boolean
    }> = []
    const seenDbNamesByTable = new Map<string, Set<string>>()

    const dbObjects: Array<{ table: string; name: string; unique: boolean }> = idxRes.rows.map(
      (r) => ({ table: r.table_name, name: r.index_name, unique: r.is_unique })
    )
    const indexKeySet = new Set(dbObjects.map((o) => `${o.table}.${o.name}`))
    for (const uq of uqRes.rows) {
      if (!indexKeySet.has(`${uq.table_name}.${uq.constraint_name}`)) {
        dbObjects.push({ table: uq.table_name, name: uq.constraint_name, unique: true })
      }
    }

    for (const obj of dbObjects) {
      if (DEFERRED_DB_ONLY_TABLES.has(obj.table)) continue

      if (!seenDbNamesByTable.has(obj.table)) {
        seenDbNamesByTable.set(obj.table, new Set())
      }
      seenDbNamesByTable.get(obj.table)!.add(obj.name)

      const declared = schemaByTable.get(obj.table)
      if (!declared || !declared.has(obj.name)) {
        missingInSchema.push(obj)
        continue
      }

      const schemaUnique = declared.get(obj.name)!
      if (schemaUnique !== obj.unique) {
        uniqueFlagMismatches.push({
          table: obj.table,
          name: obj.name,
          dbUnique: obj.unique,
          schemaUnique,
        })
      }
    }

    const extraInSchema: Array<{ table: string; name: string; unique: boolean }> = []
    for (const [table, declared] of schemaByTable.entries()) {
      const dbNames = seenDbNamesByTable.get(table)
      for (const [name, unique] of declared.entries()) {
        if (!dbNames || !dbNames.has(name)) {
          extraInSchema.push({ table, name, unique })
        }
      }
    }

    expect(missingInSchema).toEqual([])
    expect(uniqueFlagMismatches).toEqual([])
    expect(extraInSchema).toEqual([])
  })
})
