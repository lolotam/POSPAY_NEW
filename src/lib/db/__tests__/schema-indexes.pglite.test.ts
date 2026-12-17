/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Every non-primary-key index and unique constraint created by migrations 0000-0132
 * must be declared in src/lib/db/schema.ts with a matching definition:
 * - kind (UNIQUE constraint vs unique index vs plain index)
 * - access method (e.g. btree, gin)
 * - column/expression list and order
 * - sort direction (ASC/DESC) and NULLS order (NULLS FIRST/LAST)
 * - partial index WHERE predicate
 *
 * Stage A aligned schema.ts with all database-only indexes/unique constraints from
 * docs/pospay/specs/snapshot-repair-drift.txt so `npm run db:generate` stays clean.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { is, isTable, SQL } from 'drizzle-orm'
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'


type ObjectKind = 'unique_constraint' | 'unique_index' | 'index'
type SortOrder = 'asc' | 'desc'
type NullsOrder = 'first' | 'last'

interface NormalizedColumnSpec {
  expr: string
  order: SortOrder | null
  nulls: NullsOrder | null
}

interface NormalizedDefinition {
  table: string
  name: string
  kind: ObjectKind
  method: string
  columns: NormalizedColumnSpec[]
  where: string | null
  nullsNotDistinct: boolean
}

interface DbCatalogRow {
  table_name: string
  index_name: string
  is_unique: boolean
  nulls_not_distinct: boolean
  method: string
  can_order: boolean
  where_expr: string | null
  indexdef: string | null
  constraint_type: string | null
  key_cols: Array<{
    pos: number
    def: string
    opt: number
  }>
}

interface DbUniqueConstraintOnlyRow {
  table_name: string
  constraint_name: string
  nulls_not_distinct: boolean
  cols: string[]
}

/**
 * Split a SQL fragment into segments outside/inside single-quoted string literals
 * so normalization transforms SQL syntax without altering string literal contents.
 */
function mapOutsideSingleQuotes(input: string, transform: (chunk: string) => string): string {
  let out = ''
  let i = 0
  let plainStart = 0

  while (i < input.length) {
    if (input[i] === "'") {
      if (i > plainStart) {
        out += transform(input.slice(plainStart, i))
      }
      let end = i + 1
      while (end < input.length) {
        if (input[end] === "'" && input[end + 1] === "'") {
          end += 2
          continue
        }
        if (input[end] === "'") {
          end += 1
          break
        }
        end += 1
      }
      out += input.slice(i, end)
      i = end
      plainStart = i
    } else {
      i += 1
    }
  }

  if (plainStart < input.length) {
    out += transform(input.slice(plainStart))
  }

  return out
}

function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0
  let inSingleQuote = false

  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i]
    if (ch === "'") {
      if (inSingleQuote && str[i + 1] === "'") {
        i += 1
        continue
      }
      inSingleQuote = !inSingleQuote
      continue
    }
    if (inSingleQuote) continue
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function stripOuterParens(expr: string): string {
  let s = expr.trim()
  while (s.startsWith('(') && s.endsWith(')')) {
    if (findMatchingParen(s, 0) === s.length - 1) {
      s = s.slice(1, -1).trim()
    } else {
      break
    }
  }
  return s
}

/**
 * Unwrap parentheses that wrap atomic values `(col)` or simple binary/null comparisons
 * inside conjunctions, while preserving function call parens `fn(...)` and `OR` grouping.
 */
function stripRedundantGroupingParens(expr: string): string {
  let current = stripOuterParens(expr)
  let changed = true

  while (changed) {
    changed = false
    let out = ''
    let i = 0
    let inSingleQuote = false

    while (i < current.length) {
      const ch = current[i]
      if (ch === "'") {
        if (inSingleQuote && current[i + 1] === "'") {
          out += "''"
          i += 2
          continue
        }
        inSingleQuote = !inSingleQuote
        out += ch
        i += 1
        continue
      }
      if (!inSingleQuote && ch === '(') {
        const prev = i > 0 ? current[i - 1] : ''
        const isFunctionCall = /[a-z0-9_]/i.test(prev)
        const closeIdx = findMatchingParen(current, i)
        if (!isFunctionCall && closeIdx !== -1) {
          const inner = current.slice(i + 1, closeIdx).trim()
          const isAtomic = /^[a-z_][a-z0-9_]*$/.test(inner) || /^'(?:[^']|'')*'$/.test(inner) || /^-?\d+(?:\.\d+)?$/.test(inner)
          const isSimplePredicate =
            !/\b(?:and|or)\b/i.test(inner) &&
            (/\bis\s+(?:not\s+)?null$/i.test(inner) || /<>|=|<=|>=|<|>/.test(inner))
          if (isAtomic || isSimplePredicate) {
            out += inner
            i = closeIdx + 1
            changed = true
            continue
          }
        }
      }
      out += ch
      i += 1
    }

    current = stripOuterParens(out.replace(/\s+/g, ' ').trim())
  }

  return current
}

/**
 * Normalize SQL expressions/predicates across Drizzle `sqlToQuery` and PostgreSQL `pg_get_expr`/`pg_get_indexdef`:
 * - collapse whitespace and lowercase SQL keywords/identifiers outside single quotes
 * - remove table qualification for `tableName`
 * - remove double quotes around simple identifiers
 * - canonicalize `!=` to `<>` and strip PostgreSQL implicit `::text` / `::regconfig` casts
 * - strip redundant grouping parentheses
 */
function normalizeSqlExpression(rawSql: string, tableName: string): string {
  const escapedTable = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const tablePrefixRe = new RegExp(`(?:"${escapedTable}"|\\b${escapedTable})\\.`, 'gi')

  let normalized = mapOutsideSingleQuotes(rawSql, (chunk) =>
    chunk
      .replace(tablePrefixRe, '')
      .replace(/"([a-z_][a-z0-9_]*)"/gi, '$1')
      .replace(/!=/g, '<>')
      .replace(/::(?:character varying|varchar|regconfig|text)\b/gi, '')
      .replace(/\s+/g, ' ')
      .toLowerCase()
  )

  normalized = mapOutsideSingleQuotes(normalized, (chunk) =>
    chunk
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s*,\s*/g, ', ')
  ).trim()

  // Remove spaces immediately before `)` or after `(` that sit adjacent to string literals
  normalized = normalized.replace(/\(\s+'/g, "('").replace(/'\s+\)/g, "')").replace(/\s*,\s*'/g, ", '")

  return stripRedundantGroupingParens(normalized)
}

function formatDiffSummary(
  table: string,
  name: string,
  field: string,
  expectedSchema: unknown,
  actualDb: unknown,
  indexdef?: string | null
): string {
  const suffix = indexdef ? ` [pg indexdef: ${indexdef}]` : ''
  return `${table}.${name} (${field}): schema=${JSON.stringify(expectedSchema)} vs db=${JSON.stringify(actualDb)}${suffix}`
}

import { expectedExclusionInventory, readExclusionInventory } from '../test-support/service-appointment-exclusions'

let pglite: PGliteType

describe('schema.ts index & unique constraint parity (PGlite catalog)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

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

  it('matches the complete public exclusion and implicit GiST index inventory', async () => {
    expect(await readExclusionInventory(pglite)).toEqual(expectedExclusionInventory)
  })

  function collectSchemaDefinitionsByTable(): Map<string, Map<string, NormalizedDefinition>> {
    const dialect = new PgDialect()
    const byTable = new Map<string, Map<string, NormalizedDefinition>>()

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)
      const declared = new Map<string, NormalizedDefinition>()

      for (const idx of cfg.indexes) {
        if (!idx.config.name) continue
        const method = (idx.config.method ?? 'btree').toLowerCase()
        const canOrder = method === 'btree'

        const columns: NormalizedColumnSpec[] = idx.config.columns.map((col) => {
          if (is(col, SQL)) {
            return {
              expr: normalizeSqlExpression(dialect.sqlToQuery(col).sql, cfg.name),
              order: canOrder ? 'asc' : null,
              nulls: canOrder ? 'last' : null,
            }
          }
          const idxCfg = (col as { indexConfig?: { order?: SortOrder; nulls?: NullsOrder } }).indexConfig
          return {
            expr: normalizeSqlExpression((col as { name: string }).name, cfg.name),
            order: canOrder ? (idxCfg?.order ?? 'asc') : null,
            nulls: canOrder ? (idxCfg?.nulls ?? 'last') : null,
          }
        })

        declared.set(idx.config.name, {
          table: cfg.name,
          name: idx.config.name,
          kind: idx.config.unique ? 'unique_index' : 'index',
          method,
          columns,
          where: idx.config.where ? normalizeSqlExpression(dialect.sqlToQuery(idx.config.where).sql, cfg.name) : null,
          nullsNotDistinct: false,
        })
      }

      for (const uq of cfg.uniqueConstraints) {
        if (!uq.name) continue
        declared.set(uq.name, {
          table: cfg.name,
          name: uq.name,
          kind: 'unique_constraint',
          method: 'btree',
          columns: uq.columns.map((col) => ({
            expr: normalizeSqlExpression(col.name, cfg.name),
            order: 'asc',
            nulls: 'last',
          })),
          where: null,
          nullsNotDistinct: Boolean(uq.nullsNotDistinct),
        })
      }

      for (const col of cfg.columns) {
        if (col.isUnique) {
          const name = col.uniqueName ?? `${cfg.name}_${col.name}_unique`
          declared.set(name, {
            table: cfg.name,
            name,
            kind: 'unique_constraint',
            method: 'btree',
            columns: [
              {
                expr: normalizeSqlExpression(col.name, cfg.name),
                order: 'asc',
                nulls: 'last',
              },
            ],
            where: null,
            nullsNotDistinct: col.uniqueType === 'not distinct',
          })
        }
      }

      byTable.set(cfg.name, declared)
    }

    return byTable
  }

  async function compareOrdinaryIndexes() {
    const schemaByTable = collectSchemaDefinitionsByTable()

    const idxRes = await pglite.query<DbCatalogRow>(`
      SELECT
        t.relname AS table_name,
        i.relname AS index_name,
        ix.indisunique AS is_unique,
        ix.indnullsnotdistinct AS nulls_not_distinct,
        am.amname AS method,
        pg_indexam_has_property(am.oid, 'can_order') AS can_order,
        pg_get_expr(ix.indpred, ix.indrelid) AS where_expr,
        pi.indexdef,
        c.contype::text AS constraint_type,
        (
          SELECT json_agg(
            json_build_object(
              'pos', k.pos,
              'def', pg_get_indexdef(ix.indexrelid, k.pos::int, true),
              'opt', ix.indoption[k.pos - 1]
            ) ORDER BY k.pos
          )
          FROM unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, pos)
        ) AS key_cols
      FROM pg_index ix
      JOIN pg_class i ON i.oid = ix.indexrelid
      JOIN pg_class t ON t.oid = ix.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_am am ON am.oid = i.relam
      LEFT JOIN pg_indexes pi
        ON pi.schemaname = n.nspname
        AND pi.tablename = t.relname
        AND pi.indexname = i.relname
      -- Only the unique constraint itself classifies the index. A foreign key may
      -- reuse a unique index as its supporting index (conindid points at it), and
      -- that second pg_constraint row would otherwise report the same index a
      -- second time with the wrong kind (migration 0142).
      LEFT JOIN pg_constraint c ON c.conindid = ix.indexrelid AND c.contype = 'u'
      WHERE n.nspname = 'public'
        AND t.relkind = 'r'
        AND NOT ix.indisprimary
        AND NOT ix.indisexclusion
      ORDER BY t.relname, i.relname
    `)

    const uqRes = await pglite.query<DbUniqueConstraintOnlyRow>(`
      SELECT
        t.relname AS table_name,
        c.conname AS constraint_name,
        false AS nulls_not_distinct,
        ARRAY(
          SELECT a.attname
          FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, pos)
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
          ORDER BY k.pos
        ) AS cols
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relkind = 'r'
        AND c.contype = 'u'
      ORDER BY t.relname, c.conname
    `)

    const dbObjects: Array<{ def: NormalizedDefinition; indexdef: string | null }> = idxRes.rows.map((r) => {
      const kind: ObjectKind =
        r.constraint_type === 'u' ? 'unique_constraint' : r.is_unique ? 'unique_index' : 'index'

      const columns: NormalizedColumnSpec[] = (r.key_cols ?? []).map((k) => ({
        expr: normalizeSqlExpression(k.def, r.table_name),
        order: r.can_order ? ((k.opt & 1) !== 0 ? 'desc' : 'asc') : null,
        nulls: r.can_order ? ((k.opt & 2) !== 0 ? 'first' : 'last') : null,
      }))

      return {
        def: {
          table: r.table_name,
          name: r.index_name,
          kind,
          method: r.method.toLowerCase(),
          columns,
          where: r.where_expr ? normalizeSqlExpression(r.where_expr, r.table_name) : null,
          nullsNotDistinct: Boolean(r.nulls_not_distinct),
        },
        indexdef: r.indexdef,
      }
    })

    const indexKeySet = new Set(dbObjects.map((o) => `${o.def.table}.${o.def.name}`))
    for (const uq of uqRes.rows) {
      if (!indexKeySet.has(`${uq.table_name}.${uq.constraint_name}`)) {
        dbObjects.push({
          def: {
            table: uq.table_name,
            name: uq.constraint_name,
            kind: 'unique_constraint',
            method: 'btree',
            columns: uq.cols.map((c) => ({
              expr: normalizeSqlExpression(c, uq.table_name),
              order: 'asc',
              nulls: 'last',
            })),
            where: null,
            nullsNotDistinct: Boolean(uq.nulls_not_distinct),
          },
          indexdef: null,
        })
      }
    }

    const missingInSchema: Array<{ table: string; name: string; kind: ObjectKind }> = []
    const definitionMismatches: string[] = []
    const seenDbNamesByTable = new Map<string, Set<string>>()

    for (const { def: dbDef, indexdef } of dbObjects) {
      if (!seenDbNamesByTable.has(dbDef.table)) {
        seenDbNamesByTable.set(dbDef.table, new Set())
      }
      seenDbNamesByTable.get(dbDef.table)!.add(dbDef.name)

      const declared = schemaByTable.get(dbDef.table)
      const schemaDef = declared?.get(dbDef.name)
      if (!schemaDef) {
        missingInSchema.push({ table: dbDef.table, name: dbDef.name, kind: dbDef.kind })
        continue
      }

      if (schemaDef.kind !== dbDef.kind) {
        definitionMismatches.push(
          formatDiffSummary(dbDef.table, dbDef.name, 'kind', schemaDef.kind, dbDef.kind, indexdef)
        )
      }

      if (schemaDef.method !== dbDef.method) {
        definitionMismatches.push(
          formatDiffSummary(dbDef.table, dbDef.name, 'method', schemaDef.method, dbDef.method, indexdef)
        )
      }

      if (schemaDef.nullsNotDistinct !== dbDef.nullsNotDistinct) {
        definitionMismatches.push(
          formatDiffSummary(
            dbDef.table,
            dbDef.name,
            'nullsNotDistinct',
            schemaDef.nullsNotDistinct,
            dbDef.nullsNotDistinct,
            indexdef
          )
        )
      }

      if (JSON.stringify(schemaDef.columns) !== JSON.stringify(dbDef.columns)) {
        definitionMismatches.push(
          formatDiffSummary(dbDef.table, dbDef.name, 'columns', schemaDef.columns, dbDef.columns, indexdef)
        )
      }

      if (schemaDef.where !== dbDef.where) {
        definitionMismatches.push(
          formatDiffSummary(dbDef.table, dbDef.name, 'where', schemaDef.where, dbDef.where, indexdef)
        )
      }
    }

    const extraInSchema: Array<{ table: string; name: string; kind: ObjectKind }> = []
    for (const [table, declared] of schemaByTable.entries()) {
      const dbNames = seenDbNamesByTable.get(table)
      for (const [name, def] of declared.entries()) {
        if (!dbNames || !dbNames.has(name)) {
          extraInSchema.push({ table, name, kind: def.kind })
        }
      }
    }

    return { missingInSchema, definitionMismatches, extraInSchema }
  }

  it('declares every non-primary-key ordinary index and unique constraint with matching definition', async () => {
    expect(await compareOrdinaryIndexes()).toEqual({
      missingInSchema: [], definitionMismatches: [], extraInSchema: [],
    })
  })

  it('detects a new undeclared ordinary index without changing exclusion parity', async () => {
    await pglite.exec('BEGIN')
    try {
      await pglite.exec('CREATE INDEX unexpected_service_appointment_idx ON service_appointments (tenant_id)')
      const comparison = await compareOrdinaryIndexes()
      expect(comparison.missingInSchema).toEqual([
        { table: 'service_appointments', name: 'unexpected_service_appointment_idx', kind: 'index' },
      ])
      expect(await readExclusionInventory(pglite)).toEqual(expectedExclusionInventory)
    } finally {
      await pglite.exec('ROLLBACK')
    }
    expect((await compareOrdinaryIndexes()).missingInSchema).toEqual([])
  })
})
