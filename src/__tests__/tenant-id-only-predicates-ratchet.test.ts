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

const ID_ONLY = /(?:\.where\(\s*|\bwhere:\s*)eq\(\s*([A-Za-z_]\w*)\.id\s*,/g

function countIdOnly(text: string): number {
  return [...text.matchAll(ID_ONLY)].filter((m) => TENANT_TABLES.has(m[1])).length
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

  if (process.env.UPDATE_T105_BASELINE === '1') {
    fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true })
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + '\n')
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Record<string, number>

  it('sees the tenant tables of the schema', () => {
    expect(TENANT_TABLES.has('items')).toBe(true)
    expect(TENANT_TABLES.has('tenants')).toBe(false)
  })

  it('no file gains an id-only predicate on a tenant table', () => {
    const grown = Object.entries(current)
      .filter(([file, n]) => n > (baseline[file] ?? 0))
      .map(([file, n]) => `${file}: ${baseline[file] ?? 0} -> ${n} (add eq(<table>.tenantId, tenantId) to the new predicate)`)
    expect(grown).toEqual([])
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
  })
})
