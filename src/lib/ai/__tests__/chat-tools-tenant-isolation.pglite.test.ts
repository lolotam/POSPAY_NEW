/** @jest-environment node */

/**
 * WSR-012b: every data tool of the AI chat filters the company explicitly; it
 * never relies on row-level security alone (CLAUDE.md, WSR-012).
 *
 * The tools run on a connection that BYPASSES row-level security, so a
 * missing filter cannot be hidden by it. Two checks:
 *
 *   1. every statement a tool sends filters each company table it reads with
 *      "<table>"."tenant_id" bound to the company of the caller;
 *   2. with rows of two companies in the core tables, no tool answers with a
 *      row of the other company.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { getTableColumns, getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type Recorded = { text: string; values: unknown[] }
const recorded: Recorded[] = []

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(), authWithCompany: jest.fn() }))

import { withoutTenant } from '@/lib/db'
import { chatTools } from '@/lib/ai/chat-tools'

const TENANT_A = '11111111-1111-4111-8111-0000000012a1'
const TENANT_B = '11111111-1111-4111-8111-0000000012b2'
const MARK = 'LEAK-B'
/** A search term both companies match: the answer must carry the row of A and never the row of B. */
const TOKEN = 'WSR012B'
const CUSTOMER_A = '00000000-0000-4000-8000-0000000012a3'
const CUSTOMER_B = '00000000-0000-4000-8000-0000000012b3'

/** The SQL names of every table that carries a tenant_id column. */
const TENANT_TABLES = new Set(
  (Object.values(schema) as unknown[])
    .filter((value: unknown): value is PgTable => is(value, PgTable))
    .filter((table) => Object.values(getTableColumns(table)).some((column) => column.name === 'tenant_id'))
    .map((table) => getTableName(table))
)

/** The tables a statement reads (FROM / JOIN), quoted or not. */
function tablesOf(text: string): string[] {
  return [...text.matchAll(/\b(?:from|join)\s+"?([a-z_][a-z0-9_]*)"?/gi)].map((m) => m[1])
}

/**
 * True when the statement filters the table by tenant_id bound to the company.
 * The table a query reads FROM must be filtered in a WHERE that follows it:
 * the same condition in the ON of a LEFT JOIN would keep every row of the base
 * table (round 1 review, P2). A joined table may be filtered in its ON.
 */
function filtersTenant(statement: Recorded, table: string, tenantId: string): boolean {
  const pattern = new RegExp(`"${table}"\\."tenant_id"\\s*=\\s*\\$(\\d+)`, 'g')
  const from = new RegExp(`\\bfrom\\s+"?${table}"?(?![a-z0-9_])`, 'gi')
  const fromAt = [...statement.text.matchAll(from)].map((m) => m.index ?? 0)
  return [...statement.text.matchAll(pattern)].some((m) => {
    if (statement.values[Number(m[1]) - 1] !== tenantId) return false
    if (fromAt.length === 0) return true
    // Read FROM: a WHERE must stand between the nearest FROM before it and the condition.
    const start = Math.max(...fromAt.filter((at) => at < (m.index ?? 0)), -1)
    return start >= 0 && /\bwhere\b/i.test(statement.text.slice(start, m.index))
  })
}

function paramsFor(tenantId: string): Record<string, string> {
  return {
    tenantId,
    query: TOKEN, // the search tools search for a term the rows of both companies carry
    businessType: 'retail',
    userRole: 'owner',
    companyName: 'Company A',
    plan: 'basic',
    currency: 'KWD',
  }
}

async function runTool(name: string): Promise<{ output: string; statements: Recorded[] }> {
  const tool = chatTools.find((candidate) => candidate.name === name)!
  const from = recorded.length
  const output = await withoutTenant((db) =>
    tool.execute({ mode: 'company' }, db as unknown as Parameters<typeof tool.execute>[1], paramsFor(TENANT_A))
  )
  return { output, statements: recorded.slice(from) }
}

describe('AI chat tools filter the company explicitly (WSR-012b, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const base = pgliteAsPool(pglite)
    const record = (client: { query: (...args: unknown[]) => Promise<unknown> }) => {
      const query = client.query.bind(client)
      client.query = async (...args: unknown[]) => {
        const [first, second] = args as [string | { text: string; values?: unknown[] }, unknown[] | undefined]
        const text = typeof first === 'string' ? first : first.text
        const values = second ?? (typeof first === 'object' ? first.values : undefined) ?? []
        recorded.push({ text, values })
        return query(...args)
      }
      return client
    }
    testPool = {
      ...base,
      connect: async () => record((await base.connect()) as never),
    } as ReturnType<typeof pgliteAsPool>

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Company A', slug: 'wsr012b-a', email: 'a@wsr012b.test' },
        { id: TENANT_B, name: `${MARK} Company`, slug: 'wsr012b-b', email: 'b@wsr012b.test' },
      ])
      await tx.insert(schema.customers).values([
        { id: CUSTOMER_A, tenantId: TENANT_A, name: `${TOKEN} Customer A` },
        { id: CUSTOMER_B, tenantId: TENANT_B, name: `${TOKEN} ${MARK} customer` },
      ])
      await tx.insert(schema.items).values([
        { tenantId: TENANT_A, name: `${TOKEN} Item A`, sellingPrice: '1.000' },
        { tenantId: TENANT_B, name: `${TOKEN} ${MARK} item`, sellingPrice: '987.654' },
      ])
      // An active program of A, so the loyalty tool runs its second query
      // (the transactions) instead of stopping at "no active program".
      await tx.insert(schema.loyaltyPrograms).values([
        { tenantId: TENANT_A, name: 'Program A', status: 'active' },
        { tenantId: TENANT_B, name: `${MARK} program`, status: 'active' },
      ])
      await tx.insert(schema.loyaltyTransactions).values([
        { tenantId: TENANT_A, customerId: CUSTOMER_A, type: 'earn', points: 5, balanceAfter: 5 },
        { tenantId: TENANT_B, customerId: CUSTOMER_B, type: 'earn', points: 98765, balanceAfter: 98765 },
      ])
      await tx.insert(schema.suppliers).values([
        { tenantId: TENANT_A, name: 'Supplier A' },
        { tenantId: TENANT_B, name: `${MARK} supplier` },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  const dataTools = chatTools.map((tool) => tool.name)

  it.each(dataTools)('%s filters every company table it reads by the company of the caller', async (name) => {
    const { statements } = await runTool(name)

    const missing = statements.flatMap((statement) =>
      tablesOf(statement.text)
        .filter((table) => TENANT_TABLES.has(table))
        .filter((table) => !filtersTenant(statement, table, TENANT_A))
        .map((table) => `${table} in: ${statement.text.slice(0, 160)}`)
    )
    expect(missing).toEqual([])
  })

  it.each(dataTools)('%s answers no row of another company', async (name) => {
    const { output } = await runTool(name)

    expect(output).not.toContain(MARK)
    expect(output).not.toContain('987.654')
  })

  it.each([
    ['search_items', 'Item A'],
    ['search_customers', 'Customer A'],
  ])('%s answers the row of the caller (the checks above are not vacuous)', async (name, rowOfA) => {
    const { output } = await runTool(name)

    expect(output).toContain(rowOfA)
    expect(output).not.toContain(MARK)
  })

  it('the loyalty tool reaches its second query and reads only the points of the caller', async () => {
    const { output, statements } = await runTool('get_loyalty_summary')

    expect(statements.some((statement) => tablesOf(statement.text).includes('loyalty_transactions'))).toBe(true)
    expect(output).not.toContain('98765')
  })

})
