/** @jest-environment node */

/**
 * T105 (WSR-012 family): a query that picks a row of a tenant table by its id
 * alone, without tenant_id in the same predicate, leans on RLS only. This
 * ratchet counts those predicates per file against a frozen baseline: a file
 * may not gain one, and a file that loses some must lower its baseline, so the
 * count only goes down while the batches of T105 add the tenant to them.
 *
 * Counted: a WHERE whose whole argument is eq(<table>.id, <value>), written
 * as .where(eq(...)) or where: eq(...), on a table of the schema that has a
 * tenant_id column. Blind spots: a predicate built in a variable, an id-only
 * condition inside and(...) with no tenant, and raw SQL are not seen.
 *
 * Update the baseline after a batch:
 *   UPDATE_T105_BASELINE=1 npx jest src/__tests__/tenant-id-only-predicates-ratchet.test.ts
 */

import fs from 'node:fs'
import path from 'node:path'
import { getTableColumns, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'

const ROOT = path.join(__dirname, '..')
const BASELINE_PATH = path.join(__dirname, 'fixtures', 't105-id-only-baseline.json')

/** The export names of the schema tables that carry a tenant_id column. */
const TENANT_TABLES = new Set(
  Object.entries(schema as Record<string, unknown>)
    .filter(([, value]: [string, unknown]) => is(value, PgTable))
    .filter(([, value]) => Object.values(getTableColumns(value as PgTable)).some((column) => column.name === 'tenant_id'))
    .map(([name]) => name)
)

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

const ID_ONLY = /(?:\.where\s*\(\s*|\bwhere\s*:\s*)eq\(\s*([A-Za-z_]\w*)\.id\s*,/g

/** The source without its comments: a predicate in a comment is not a query. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

/** Local names of the schema imports of a file: `items as itemsTable` maps itemsTable to items. */
function schemaAliases(text: string): Map<string, string> {
  const aliases = new Map<string, string>()
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@\/lib\/db\/schema['"]/g)) {
    for (const part of m[1].split(',')) {
      const [exported, local] = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)
      if (exported && local) aliases.set(local.trim(), exported.trim())
    }
  }
  return aliases
}

function countIdOnly(source: string): number {
  const text = withoutComments(source)
  const aliases = schemaAliases(text)
  return [...text.matchAll(ID_ONLY)]
    .filter((m) => TENANT_TABLES.has(aliases.get(m[1]) ?? m[1]))
    .length
}

function currentCounts(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const file of [...sourceFiles(path.join(ROOT, 'app', 'api')), ...sourceFiles(path.join(ROOT, 'lib'))]) {
    const n = countIdOnly(fs.readFileSync(file, 'utf8'))
    if (n > 0) counts[path.relative(ROOT, file).replace(/\\/g, '/')] = n
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
}

describe('T105: id-only predicates on tenant tables only go down', () => {
  const current = currentCounts()
  const stored = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Record<string, number>
  const grownFrom = (base: Record<string, number>) => Object.entries(current)
    .filter(([file, n]) => n > (base[file] ?? 0))
    .map(([file, n]) => `${file}: ${base[file] ?? 0} -> ${n} (add eq(<table>.tenantId, tenantId) to the new predicate)`)

  // The update only lowers: growth against the stored baseline is never
  // written, so a batch cannot hide a new predicate in one file behind the
  // ones it removed in another (PR #253 review, P2).
  const updating = process.env.UPDATE_T105_BASELINE === '1' && grownFrom(stored).length === 0
  if (updating) fs.writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + '\n')
  const baseline = updating ? current : stored

  it('scopes void lines, loyalty and both stock locks even with compound predicates', () => {
    const file = 'app/api/sales/[id]/route.ts'
    expect(stored[file]).toBeUndefined()
    const put = withoutComments(fs.readFileSync(path.join(ROOT, file), 'utf8')).split('export async function PUT')[1]
    const source = put.replace(/\s/g, '')
    for (const table of ['saleItems', 'warehouseStock']) {
      const stock = table === 'warehouseStock'
      const marker = stock ? '.from(warehouseStock).where(' : `query.${table}.findMany({where:`
      const reads = source.split(marker).slice(1)
      expect(reads).toHaveLength(stock ? 2 : 1)
      for (const read of reads) {
        const predicate = read.split(stock ? '.for(' : /,with:|\}\)/)[0]
        expect(predicate).toContain(`eq(${table}.tenantId,session.user.tenantId)`)
      }
    }

    // The loyalty reversal of the void moved into the shared helper (PR #339):
    // its read carries the tenant of the invoice it reverses.
    const loyaltyFile = 'lib/accounting/void-sale-loyalty.ts'
    expect(stored[loyaltyFile]).toBeUndefined()
    const loyalty = withoutComments(fs.readFileSync(path.join(ROOT, loyaltyFile), 'utf8')).replace(/\s/g, '')
    const loyaltyReads = loyalty.split('.from(loyaltyTransactions).where(').slice(1)
    expect(loyaltyReads).toHaveLength(1)
    expect(loyaltyReads[0].split('.orderBy(')[0]).toContain('eq(loyaltyTransactions.tenantId,sale.tenantId)')
  })

  it('sees the tenant tables of the schema', () => {
    expect(TENANT_TABLES.has('items')).toBe(true)
    expect(TENANT_TABLES.has('tenants')).toBe(false)
  })

  it('no file gains an id-only predicate on a tenant table', () => {
    expect(grownFrom(stored)).toEqual([])
  })

  it('the baseline follows every file that lost some (lower it)', () => {
    const shrunk = Object.entries(baseline)
      .filter(([file, n]) => (current[file] ?? 0) < n)
      .map(([file, n]) => `${file}: baseline ${n}, now ${current[file] ?? 0} (run with UPDATE_T105_BASELINE=1)`)
    expect(shrunk).toEqual([])
  })

  it('counts the predicate forms it guards', () => {
    expect(countIdOnly('db.select().from(items).where(eq(items.id, id))')).toBe(1)
    expect(countIdOnly('db.query.items.findFirst({ where: eq(items.id, id) })')).toBe(1)
    expect(countIdOnly('.where(\n  eq(items.id, id),\n)')).toBe(1)
    expect(countIdOnly('.where(and(eq(items.id, id), eq(items.tenantId, t)))')).toBe(0)
    expect(countIdOnly('.where(eq(tenants.id, id))')).toBe(0)
    expect(countIdOnly(".where (eq(items.id, id))")).toBe(1)
    expect(countIdOnly("import { items as itemsTable } from '@/lib/db/schema'\n.where(eq(itemsTable.id, id))")).toBe(1)
    expect(countIdOnly('// .where(eq(items.id, id))')).toBe(0)
  })
})
