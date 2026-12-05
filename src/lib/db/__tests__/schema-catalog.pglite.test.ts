/** @jest-environment node */

/**
 * Full catalog parity guard between src/lib/db/schema.ts and the migrated
 * PostgreSQL catalog in PGlite (migrations 0000..latest).
 *
 * Stage C completed the alignment of schema.ts and the database (with migration
 * 0137 for accounts.date_format). This test fails whenever schema.ts and the
 * migrated catalog diverge on:
 * - table or column existence
 * - column data type or GENERATED ALWAYS AS expression
 * - column default expression
 * - enum existence, values, or value ordering
 * - foreign key columns, target table/columns, onDelete action, or constraint name
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { is, isTable, SQL } from 'drizzle-orm'
import { getTableConfig, isPgEnum, PgDialect, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

// Stage C FKs that must match their exact catalog constraint name with no legacy fallback.
const STAGE_C_EXPLICIT_FK_KEYS = new Set([
  'account_tenants(custom_role_id)->custom_roles(id)',
  'employee_profiles(salary_structure_id)->salary_structures(id)',
  'files(folder_id)->files(id)',
  'files(latest_version_id)->files(id)',
  'files(original_file_id)->files(id)',
  'payment_deposits(pending_company_id)->pending_companies(id)',
  'restaurant_tables(current_order_id)->restaurant_orders(id)',
  'restaurant_tables(table_group_id)->table_groups(id)',
  'sales(restaurant_order_id)->restaurant_orders(id)',
  'insurance_estimate_attachments(estimate_id)->insurance_estimates(id)',
  'tenant_usage(tenant_id)->tenants(id)',
  'pos_closing_entries(cancelled_by)->users(id)',
  'pos_opening_entries(cancelled_by)->users(id)',
])

// Single pre-existing SQL FK whose truncated name omitted `id` before `_fkey`.
const LEGACY_CUSTOM_FK_NAMES = new Map<string, { schemaName: string; dbName: string }>([
  [
    'accounting_settings(default_employer_contribution_account_id)->chart_of_accounts(id)',
    {
      schemaName: 'accounting_settings_default_employer_contribution_account_id_chart_of_accounts_id_fk',
      dbName: 'accounting_settings_default_employer_contribution_account__fkey',
    },
  ],
])

interface DbColumnRow {
  table_name: string
  column_name: string
  db_type: string
  db_default: string | null
  generated: string
}

interface DbEnumRow {
  typname: string
  labels: string[]
}

interface DbFkRow {
  table_name: string
  constraint_name: string
  cols_from: string[]
  table_to: string
  cols_to: string[]
  on_delete: string
}

function normalizePgType(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^character varying(\(\d+\))?$/, 'varchar$1')
    .replace(/^timestamp without time zone$/, 'timestamp')
    .replace(/^timestamp with time zone$/, 'timestamptz')
    .replace(/^time without time zone$/, 'time')
    .replace(/^time with time zone$/, 'timetz')
    .replace(/^numeric\((\d+),\s*(\d+)\)$/, 'numeric($1,$2)')
    .replace(/^double precision$/, 'float8')
    .trim()
}

function normalizeSqlExpr(raw: string): string {
  let s = raw
    .replace(
      /::(?:character varying|varchar|text|uuid\[\]|text\[\]|jsonb|numeric|integer|bigint|regconfig|[a-z_]+_status|[a-z_]+_type|[a-z_]+_action|[a-z_]+_tier|plan|tenant_status|business_type|user_role|payment_method)\b/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim()

  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0
    let balanced = true
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth += 1
      else if (s[i] === ')') {
        depth -= 1
        if (depth === 0 && i < s.length - 1) {
          balanced = false
          break
        }
      }
    }
    if (balanced) s = s.slice(1, -1).trim()
    else break
  }

  return s.toLowerCase()
}

function normalizeSchemaDefault(col: PgColumn, dialect: PgDialect): string | null {
  if (col.generated) {
    const genAs = typeof col.generated.as === 'function' ? (col.generated.as as () => SQL)() : col.generated.as
    const expr = is(genAs, SQL) ? dialect.sqlToQuery(genAs).sql : String(genAs)
    return `generated:${col.generated.type}:${normalizeSqlExpr(expr)}`
  }
  if (!col.hasDefault) return null
  if (col.default === undefined) {
    return col.defaultFn ? 'runtime_only_default_fn' : null
  }
  if (is(col.default, SQL)) {
    return normalizeSqlExpr(dialect.sqlToQuery(col.default).sql)
  }
  if (Array.isArray(col.default)) {
    if (col.columnType === 'PgJsonb' || col.columnType === 'PgJson') {
      return JSON.stringify(col.default)
    }
    return `{${col.default.join(',')}}`
  }
  if (typeof col.default === 'object' && col.default !== null) {
    return JSON.stringify(col.default)
  }
  if (typeof col.default === 'boolean' || typeof col.default === 'number') {
    return String(col.default)
  }
  return String(col.default)
}

function normalizeDbDefault(dbDefault: string | null, generated: string, col: PgColumn): string | null {
  if (generated === 's') {
    return `generated:always:${normalizeSqlExpr(dbDefault ?? '')}`
  }
  if (dbDefault === null) return null
  let s = dbDefault.trim()
  s = s.replace(/::[a-z_][a-z0-9_ ]*(\[\])?$/i, '').trim()
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'")
  }
  if (col.columnType === 'PgNumeric') {
    return s
  }
  return normalizeSqlExpr(dbDefault)
}

function isAllowedLegacyFkName(
  fkKey: string,
  table: string,
  colsFrom: string[],
  tableTo: string,
  colsTo: string[],
  schemaName: string,
  dbName: string
): boolean {
  if (STAGE_C_EXPLICIT_FK_KEYS.has(fkKey)) {
    return false
  }
  const drizzleAutoName = `${table}_${colsFrom.join('_')}_${tableTo}_${colsTo.join('_')}_fk`
  if (schemaName !== drizzleAutoName) {
    return false
  }
  const custom = LEGACY_CUSTOM_FK_NAMES.get(fkKey)
  if (custom && custom.schemaName === schemaName && custom.dbName === dbName) {
    return true
  }
  if (dbName === `${table}_${colsFrom.join('_')}_fkey`) {
    return true
  }
  if (drizzleAutoName.length > 63 && dbName === drizzleAutoName.slice(0, 63)) {
    return true
  }
  if (dbName === `${table}_${colsFrom.join('_')}_fk`) {
    return true
  }
  return false
}

let pglite: PGliteType

describe('schema.ts full catalog parity (PGlite catalog)', () => {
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

  it('matches table and column existence between schema.ts and catalog', async () => {
    const tablesRes = await pglite.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `)
    const dbTables = new Set(tablesRes.rows.map((r) => r.table_name))

    const colsRes = await pglite.query<{ table_name: string; column_name: string }>(`
      SELECT c.relname AS table_name, a.attname AS column_name
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum
    `)
    const dbColumns = new Set(colsRes.rows.map((r) => `${r.table_name}.${r.column_name}`))

    const schemaTables = new Set<string>()
    const schemaColumns = new Set<string>()
    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)
      schemaTables.add(cfg.name)
      for (const col of cfg.columns) {
        schemaColumns.add(`${cfg.name}.${col.name}`)
      }
    }

    const tablesOnlyInSchema = [...schemaTables].filter((t) => !dbTables.has(t)).sort()
    const tablesOnlyInCatalog = [...dbTables].filter((t) => !schemaTables.has(t)).sort()
    const columnsOnlyInSchema = [...schemaColumns].filter((c) => !dbColumns.has(c)).sort()
    const columnsOnlyInCatalog = [...dbColumns].filter((c) => !schemaColumns.has(c)).sort()

    expect(tablesOnlyInSchema).toEqual([])
    expect(tablesOnlyInCatalog).toEqual([])
    expect(columnsOnlyInSchema).toEqual([])
    expect(columnsOnlyInCatalog).toEqual([])
  })

  it('matches column types and defaults (including generated columns) between schema.ts and catalog', async () => {
    const dialect = new PgDialect()
    const colsRes = await pglite.query<DbColumnRow>(`
      SELECT
        c.relname AS table_name,
        a.attname AS column_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS db_type,
        pg_get_expr(d.adbin, d.adrelid) AS db_default,
        a.attgenerated AS generated
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum
    `)

    const dbColMap = new Map<string, DbColumnRow>()
    for (const row of colsRes.rows) {
      dbColMap.set(`${row.table_name}.${row.column_name}`, row)
    }

    const typeMismatches: string[] = []
    const defaultMismatches: string[] = []

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)

      for (const col of cfg.columns) {
        const key = `${cfg.name}.${col.name}`
        const dbCol = dbColMap.get(key)
        if (!dbCol) continue

        const schemaType = normalizePgType(col.getSQLType())
        const dbType = normalizePgType(dbCol.db_type)
        if (schemaType !== dbType) {
          typeMismatches.push(`${key}: type schema=${schemaType} vs db=${dbType}`)
        }

        const schemaDefault = normalizeSchemaDefault(col, dialect)
        const dbDefault = normalizeDbDefault(dbCol.db_default, dbCol.generated, col)
        if (schemaDefault !== dbDefault) {
          defaultMismatches.push(
            `${key}: default schema=${JSON.stringify(schemaDefault)} vs db=${JSON.stringify(dbDefault)} (raw db=${JSON.stringify(dbCol.db_default)})`
          )
        }
      }
    }

    expect(typeMismatches).toEqual([])
    expect(defaultMismatches).toEqual([])
  })

  it('matches PostgreSQL enum names, values, and ordering between schema.ts and catalog', async () => {
    const schemaEnums = new Map<string, string[]>()
    for (const exported of Object.values(schema)) {
      if (isPgEnum(exported)) {
        schemaEnums.set(exported.enumName, [...exported.enumValues])
      }
    }

    const enumsRes = await pglite.query<DbEnumRow>(`
      SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public'
      GROUP BY t.typname
      ORDER BY t.typname
    `)
    const dbEnums = new Map(enumsRes.rows.map((r) => [r.typname, r.labels]))

    const enumsOnlyInSchema = [...schemaEnums.keys()].filter((k) => !dbEnums.has(k)).sort()
    const enumsOnlyInCatalog = [...dbEnums.keys()].filter((k) => !schemaEnums.has(k)).sort()
    const enumValueMismatches: string[] = []

    for (const [name, schemaValues] of schemaEnums.entries()) {
      const dbValues = dbEnums.get(name)
      if (!dbValues) continue
      if (JSON.stringify(schemaValues) !== JSON.stringify(dbValues)) {
        enumValueMismatches.push(
          `${name}: schema=${JSON.stringify(schemaValues)} vs db=${JSON.stringify(dbValues)}`
        )
      }
    }

    expect(enumsOnlyInSchema).toEqual([])
    expect(enumsOnlyInCatalog).toEqual([])
    expect(enumValueMismatches).toEqual([])
  })

  it('matches foreign keys (columns, target, onDelete, name) between schema.ts and catalog', async () => {
    const dbFksRes = await pglite.query<DbFkRow>(`
      SELECT
        cl.relname AS table_name,
        c.conname AS constraint_name,
        ARRAY(
          SELECT a.attname
          FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, pos)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
          ORDER BY k.pos
        ) AS cols_from,
        fcl.relname AS table_to,
        ARRAY(
          SELECT a.attname
          FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, pos)
          JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
          ORDER BY k.pos
        ) AS cols_to,
        CASE c.confdeltype
          WHEN 'a' THEN 'no action'
          WHEN 'r' THEN 'restrict'
          WHEN 'c' THEN 'cascade'
          WHEN 'n' THEN 'set null'
          WHEN 'd' THEN 'set default'
        END AS on_delete
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = cl.relnamespace
      JOIN pg_class fcl ON fcl.oid = c.confrelid
      WHERE n.nspname = 'public' AND c.contype = 'f'
      ORDER BY cl.relname, c.conname
    `)

    const dbByTable = new Map<string, DbFkRow[]>()
    for (const row of dbFksRes.rows) {
      if (!dbByTable.has(row.table_name)) dbByTable.set(row.table_name, [])
      dbByTable.get(row.table_name)!.push(row)
    }

    const fksMissingInCatalog: string[] = []
    const fksExtraInCatalog: string[] = []
    const onDeleteMismatches: string[] = []
    const nameMismatches: string[] = []

    const matchedDbByTable = new Map<string, Set<number>>()

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)
      const dbFks = dbByTable.get(cfg.name) ?? []
      if (!matchedDbByTable.has(cfg.name)) matchedDbByTable.set(cfg.name, new Set())
      const usedDb = matchedDbByTable.get(cfg.name)!

      for (const fk of cfg.foreignKeys) {
        const ref = fk.reference()
        const colsFrom = ref.columns.map((c) => c.name)
        const tableTo = getTableConfig(ref.foreignTable as PgTable).name
        const colsTo = ref.foreignColumns.map((c) => c.name)
        const schemaOnDelete = (fk.onDelete ?? 'no action').toLowerCase()
        const schemaName = fk.getName()
        const fkKey = `${cfg.name}(${colsFrom.join(',')})->${tableTo}(${colsTo.join(',')})`

        const idx = dbFks.findIndex(
          (d, i) =>
            !usedDb.has(i) &&
            d.cols_from.join(',') === colsFrom.join(',') &&
            d.table_to === tableTo &&
            d.cols_to.join(',') === colsTo.join(',')
        )
        if (idx === -1) {
          fksMissingInCatalog.push(`${fkKey} [name=${schemaName}, onDelete=${schemaOnDelete}]`)
          continue
        }

        usedDb.add(idx)
        const dbFk = dbFks[idx]

        if (schemaOnDelete !== dbFk.on_delete) {
          onDeleteMismatches.push(
            `${fkKey}: onDelete schema=${schemaOnDelete} vs db=${dbFk.on_delete}`
          )
        }

        if (
          schemaName !== dbFk.constraint_name &&
          !isAllowedLegacyFkName(
            fkKey,
            cfg.name,
            colsFrom,
            tableTo,
            colsTo,
            schemaName,
            dbFk.constraint_name
          )
        ) {
          nameMismatches.push(
            `${fkKey}: name schema=${schemaName} vs db=${dbFk.constraint_name}`
          )
        }
      }
    }

    for (const [tableName, dbFks] of dbByTable.entries()) {
      const used = matchedDbByTable.get(tableName)
      dbFks.forEach((d, idx) => {
        if (!used || !used.has(idx)) {
          fksExtraInCatalog.push(
            `${tableName}(${d.cols_from.join(',')})->${d.table_to}(${d.cols_to.join(',')}) [name=${d.constraint_name}, onDelete=${d.on_delete}]`
          )
        }
      })
    }

    expect(fksMissingInCatalog).toEqual([])
    expect(fksExtraInCatalog).toEqual([])
    expect(onDeleteMismatches).toEqual([])
    expect(nameMismatches).toEqual([])
  })
})
